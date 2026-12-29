import { afterEach, describe, expect, it } from 'vitest';
import { createRulesConfig, GoGameSession, scoreGame } from '@dao-of-go/go-core';
import type {
  BanterEntry,
  ConceptComprehensionPayload,
  ConceptEvidenceSnippet,
  CuratedRosterCatalog,
  GameReviewArtifactPayload,
  GameSettings,
  PlayedMove,
  RulesConfig,
  StoredGame,
  TendencyArtifactPayload,
  TurnAssessment,
  TurnRecommendationTelemetry,
  TurnRecord,
} from '@dao-of-go/shared';
import {
  containsSpoilerOrLoreTerms,
  loadCuratedRosterFromDisk,
  textContainsXianxiaTerms,
} from '../src/ai/fellow-daoists-bridge.js';
import { estimateTokens } from '../src/ai/prompt-builder.js';
import { reduceConceptComprehension } from '../src/intelligence/comprehension.js';
import { extractGameEvidence } from '../src/intelligence/deterministic-extractor.js';
import { IntelligenceService } from '../src/intelligence/pipeline-service.js';
import { buildTendencyArtifact, retrieveHistoricalContext } from '../src/intelligence/retrieval.js';
import { SqliteGameRepository } from '../src/repository/sqlite-repository.js';

const cleanups: Array<() => Promise<void>> = [];
let cachedCatalog: CuratedRosterCatalog | null = null;

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function getCatalog(): Promise<CuratedRosterCatalog> {
  if (!cachedCatalog) {
    cachedCatalog = await loadCuratedRosterFromDisk();
  }
  return cachedCatalog;
}

function makeSettings(overrides?: Partial<GameSettings>): GameSettings {
  return {
    flow: 'duel',
    engineMode: 'katago_human_sl',
    personaId: 'mentor-seventh-peak-master',
    humanSLProfile: 'rank_10k',
    explicitRankOverride: null,
    theme: 'classic',
    spoilerSettings: { spoilersEnabled: false },
    aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
    coachingFrequency: 'on_demand',
    rulesetPreset: 'chinese',
    opponentMode: 'ai',
    playerColor: 'B',
    remarkStyle: 'standard',
    recommendationCount: 3,
    ...overrides,
  };
}

function makeAssessment(
  rules: RulesConfig,
  overrides?: Partial<TurnAssessment>,
): TurnAssessment {
  return {
    schemaVersion: 1,
    assessorTier: 'katago_dual',
    engineMode: 'katago_human_sl',
    humanSLProfile: 'rank_10k',
    rules,
    komi: rules.komi,
    perspective: 'B',
    visits: 90,
    playedMoveVisits: 35,
    winrateBefore: 0.51,
    winrateAfter: 0.5,
    scoreLeadBefore: 0.3,
    scoreLeadAfter: 0.1,
    scoreLoss: 0.2,
    rootScoreSwing: -0.2,
    humanPolicy: 0.24,
    moveQuality: 'good',
    unknownReason: null,
    topPlayerAlternatives: [
      { gtpCoord: 'D4', winrate: 0.53, scoreLead: 0.6, visits: 40, pv: ['D4', 'F6', 'C3'] },
      { gtpCoord: 'E5', winrate: 0.51, scoreLead: 0.2, visits: 25, pv: ['E5', 'D4'] },
    ],
    tacticalFacts: {
      capturedStones: 0,
      placedGroupLiberties: 4,
      isSelfAtari: false,
      adjacentAtariCount: 0,
      isKoCapture: false,
      summary: 'Balanced development with healthy liberties.',
    },
    ...overrides,
  };
}

interface BenchmarkTurnSpec {
  readonly blackGtp: string;
  readonly whiteGtp: string;
  readonly playerAssessment?: Partial<TurnAssessment>;
  readonly recommendationTelemetry?: TurnRecommendationTelemetry;
  readonly playerMessage?: string | null;
  readonly aiMessage?: string | null;
  readonly containsReminiscenceLore?: boolean;
}

async function seedDatasetGame(
  repo: SqliteGameRepository,
  options: {
    readonly gameId: string;
    readonly settings?: Partial<GameSettings>;
    readonly turnSpecs: readonly BenchmarkTurnSpec[];
    readonly updatedAt: string;
  },
): Promise<StoredGame> {
  const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' });
  const settings = makeSettings(options.settings);
  const created = await repo.createGame({ gameId: options.gameId, rules, settings });
  const session = GoGameSession.create(rules);

  const turns: TurnRecord[] = [];
  const banterHistory: BanterEntry[] = [];
  const baseMs = Date.parse(options.updatedAt);

  options.turnSpecs.forEach((spec, idx) => {
    const turnNumber = idx + 1;
    const rev = turnNumber + 1;
    const bRes = session.playGtp('B', spec.blackGtp);
    if (!bRes.ok) throw new Error(`Illegal B move ${spec.blackGtp}: ${bRes.message}`);
    const wRes = session.playGtp('W', spec.whiteGtp);
    if (!wRes.ok) throw new Error(`Illegal W move ${spec.whiteGtp}: ${wRes.message}`);

    const turnId = `turn-${options.gameId}-${turnNumber}`;
    const ts = new Date(baseMs + turnNumber * 1000).toISOString();

    turns.push({
      turnId,
      turnNumber,
      requestId: `req-${options.gameId}-${turnNumber}`,
      attemptId: `att-${options.gameId}-${turnNumber}`,
      preTurnGameRevision: rev - 1,
      gameRevision: rev,
      phase: 'complete',
      playerColor: 'B',
      playerMoveNumber: bRes.move.moveNumber,
      playerMoveGtp: bRes.move.gtpCoord,
      playerMoveSgf: bRes.move.sgfCoord,
      playerCapturedCount: bRes.move.capturedCount,
      playerMessage: spec.playerMessage ?? null,
      playerAssessment: makeAssessment(rules, {
        humanSLProfile: settings.humanSLProfile,
        ...spec.playerAssessment,
      }),
      aiColor: 'W',
      aiMoveNumber: wRes.move.moveNumber,
      aiMoveGtp: wRes.move.gtpCoord,
      aiMoveSgf: wRes.move.sgfCoord,
      aiCapturedCount: wRes.move.capturedCount,
      aiAssessment: null,
      ...(spec.recommendationTelemetry ? { recommendationTelemetry: spec.recommendationTelemetry } : {}),
      candidateShortlist: [],
      selectedCandidateId: null,
      aiMessage: spec.aiMessage ?? null,
      aiMood: 'calm',
      aiCoaching: null,
      createdAt: ts,
      updatedAt: ts,
    });

    if (spec.playerMessage) {
      banterHistory.push({
        entryId: `b-p-${options.gameId}-${turnNumber}`,
        turnNumber,
        turnId,
        gameRevision: rev,
        speakerRole: 'player',
        speakerName: 'Player',
        message: spec.playerMessage,
        theme: settings.theme,
        personaId: settings.personaId,
        containsReminiscenceLore: false,
        createdAt: ts,
      });
    }
    if (spec.aiMessage) {
      banterHistory.push({
        entryId: `b-ai-${options.gameId}-${turnNumber}`,
        turnNumber,
        turnId,
        gameRevision: rev,
        speakerRole: 'ai',
        speakerName: settings.theme === 'classic' ? 'Coach Sato' : 'Seventh-Peak Dry Master',
        message: spec.aiMessage,
        mood: 'calm',
        coaching: null,
        theme: settings.theme,
        personaId: settings.personaId,
        containsReminiscenceLore: spec.containsReminiscenceLore ?? false,
        providerId: settings.aiConfig.providerId,
        model: settings.aiConfig.model,
        createdAt: ts,
      });
    }
  });

  const p1 = session.playGtp('B', 'pass');
  const p2 = session.playGtp('W', 'pass');
  if (!p1.ok || !p2.ok) throw new Error('Expected pass moves');

  const finalScore = scoreGame(session.getBoard(), [], rules);
  const moves: readonly PlayedMove[] = session.getMoves();
  const finalRevision = turns.length + 2;

  return repo.saveGame(
    {
      ...created,
      gameRevision: finalRevision,
      phase: 'finished',
      terminalReason: 'scored',
      moves,
      turns,
      banterHistory,
      deadStoneVertices: [],
      finalScore,
      revisionCheckpoints: [
        { gameRevision: 1, moveCount: 0, phase: 'playing' },
        { gameRevision: finalRevision, moveCount: moves.length, phase: 'finished' },
      ],
      updatedAt: new Date(baseMs + 30_000).toISOString(),
    },
    created.gameRevision,
    { preserveUpdatedAt: true },
  );
}

const UNASSISTED_TELEMETRY: TurnRecommendationTelemetry = {
  available: true,
  shownAtCommit: false,
  revealedDuringTurn: false,
  countShown: 0,
  moveSource: 'board',
  source: 'live_client',
};

const ASSISTED_TELEMETRY: TurnRecommendationTelemetry = {
  available: true,
  shownAtCommit: true,
  revealedDuringTurn: true,
  countShown: 3,
  shownCoords: ['D4', 'E5', 'C3'],
  matchedShownCoord: true,
  moveSource: 'recommendation_chip',
  source: 'live_client',
};

async function seedFourGameDataset(repo: SqliteGameRepository): Promise<StoredGame[]> {
  const g1 = await seedDatasetGame(repo, {
    gameId: 'bench-game-1',
    settings: { humanSLProfile: 'rank_10k', theme: 'classic', spoilerSettings: { spoilersEnabled: false } },
    updatedAt: '2026-12-19T08:00:00.000Z',
    turnSpecs: [
      {
        blackGtp: 'D4',
        whiteGtp: 'F6',
        playerAssessment: {
          moveQuality: 'good',
          scoreLoss: 0.2,
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 4,
            isSelfAtari: false,
            adjacentAtariCount: 0,
            isKoCapture: false,
            summary: 'Solid corner star point for opening direction.',
          },
        },
        recommendationTelemetry: UNASSISTED_TELEMETRY,
        playerMessage: 'Is D4 balanced against the opposite corner?',
        aiMessage: 'D4 claims space cleanly and leaves room to approach F6.',
      },
      {
        blackGtp: 'C3',
        whiteGtp: 'E5',
        playerAssessment: {
          moveQuality: 'mistake',
          scoreLoss: 2.3,
          rootScoreSwing: -2.3,
          topPlayerAlternatives: [
            { gtpCoord: 'E4', winrate: 0.55, scoreLead: 1.0, visits: 45, pv: ['E4', 'E5'] },
          ],
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 2,
            isSelfAtari: false,
            adjacentAtariCount: 1,
            isKoCapture: false,
            summary: 'Leaves cutting seam and adjacent atari open at E4.',
          },
        },
        recommendationTelemetry: UNASSISTED_TELEMETRY,
        aiMessage: 'Watch the cutting seam at E4 before playing low.',
      },
      {
        blackGtp: 'E3',
        whiteGtp: 'G5',
        playerAssessment: {
          moveQuality: 'good',
          scoreLoss: 0.3,
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 3,
            isSelfAtari: false,
            adjacentAtariCount: 0,
            isKoCapture: false,
            summary: 'Connects cleanly to protect group liberties.',
          },
        },
        recommendationTelemetry: UNASSISTED_TELEMETRY,
      },
    ],
  });

  const g2 = await seedDatasetGame(repo, {
    gameId: 'bench-game-2',
    settings: { humanSLProfile: 'rank_10k', theme: 'classic', spoilerSettings: { spoilersEnabled: false } },
    updatedAt: '2026-12-19T09:00:00.000Z',
    turnSpecs: [
      {
        blackGtp: 'D4',
        whiteGtp: 'F4',
        playerAssessment: { moveQuality: 'good', scoreLoss: 0.1 },
        recommendationTelemetry: ASSISTED_TELEMETRY,
        aiMessage: 'Using the corner point keeps balance.',
      },
      {
        blackGtp: 'D6',
        whiteGtp: 'F6',
        playerAssessment: {
          moveQuality: 'brilliant',
          scoreLoss: 0,
          rootScoreSwing: 1.8,
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 4,
            isSelfAtari: false,
            adjacentAtariCount: 0,
            isKoCapture: false,
            summary: 'Takes sente and extends side influence cleanly.',
          },
        },
        recommendationTelemetry: UNASSISTED_TELEMETRY,
        aiMessage: 'Sharp sente extension toward the upper side.',
      },
      {
        blackGtp: 'C5',
        whiteGtp: 'E7',
        playerAssessment: {
          moveQuality: 'inaccuracy',
          scoreLoss: 1.4,
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 3,
            isSelfAtari: false,
            adjacentAtariCount: 0,
            isKoCapture: false,
            summary: 'Slightly heavy shape compared with a wider jump.',
          },
        },
        recommendationTelemetry: UNASSISTED_TELEMETRY,
      },
    ],
  });

  const g3 = await seedDatasetGame(repo, {
    gameId: 'bench-game-3',
    settings: { humanSLProfile: 'rank_8k', theme: 'classic', spoilerSettings: { spoilersEnabled: false } },
    updatedAt: '2026-12-19T10:00:00.000Z',
    turnSpecs: [
      {
        blackGtp: 'E5',
        whiteGtp: 'C3',
        playerAssessment: { moveQuality: 'good', scoreLoss: 0.2 },
        recommendationTelemetry: UNASSISTED_TELEMETRY,
        playerMessage: 'How does tengen behave on 9x9?',
        aiMessage: 'Tengen radiates across all sides on 9x9 if you stay connected.',
      },
      {
        blackGtp: 'D5',
        whiteGtp: 'F5',
        playerAssessment: {
          moveQuality: 'good',
          scoreLoss: 0.3,
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 4,
            isSelfAtari: false,
            adjacentAtariCount: 1,
            isKoCapture: false,
            summary: 'Keeps connection tight and checks cutting seam.',
          },
        },
        recommendationTelemetry: UNASSISTED_TELEMETRY,
      },
      {
        blackGtp: 'E6',
        whiteGtp: 'G4',
        playerAssessment: {
          moveQuality: 'mistake',
          scoreLoss: 2.0,
          rootScoreSwing: -2.0,
          topPlayerAlternatives: [
            { gtpCoord: 'E4', winrate: 0.56, scoreLead: 1.2, visits: 42, pv: ['E4', 'G4'] },
          ],
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 2,
            isSelfAtari: false,
            adjacentAtariCount: 1,
            isKoCapture: false,
            summary: 'Leaves cutting seam exposed around E4.',
          },
        },
        recommendationTelemetry: UNASSISTED_TELEMETRY,
      },
    ],
  });

  const g4 = await seedDatasetGame(repo, {
    gameId: 'bench-game-4',
    settings: {
      humanSLProfile: 'rank_8k',
      theme: 'xianxia',
      spoilerSettings: { spoilersEnabled: true },
    },
    updatedAt: '2026-12-19T11:00:00.000Z',
    turnSpecs: [
      {
        blackGtp: 'D4',
        whiteGtp: 'F6',
        playerAssessment: {
          moveQuality: 'mistake',
          scoreLoss: 1.9,
          topPlayerAlternatives: [
            { gtpCoord: 'E5', winrate: 0.54, scoreLead: 0.9, visits: 35, pv: ['E5'] },
          ],
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 3,
            isSelfAtari: false,
            adjacentAtariCount: 0,
            isKoCapture: false,
            summary: 'Slow corner pacing.',
          },
        },
        recommendationTelemetry: {
          available: false,
          shownAtCommit: false,
          revealedDuringTurn: false,
          countShown: 0,
          moveSource: 'unknown',
          source: 'unknown',
        },
        playerMessage: 'Master Seventh, does Yun Zhi recall Beyond the Timescape here?',
        aiMessage: 'In Beyond the Timescape, Foundation Establishment steadiness outlasts Yun Zhi.',
        containsReminiscenceLore: true,
      },
      {
        blackGtp: 'E4',
        whiteGtp: 'C6',
        playerAssessment: { moveQuality: 'good', scoreLoss: 0.2 },
        recommendationTelemetry: UNASSISTED_TELEMETRY,
      },
    ],
  });

  return [g1, g2, g3, g4];
}

function buildNaiveFullHistoryPrompt(games: readonly StoredGame[]): string {
  return games
    .map((g) => {
      const turnLines = g.turns.map((t) => {
        const pa = t.playerAssessment;
        const alts = (pa?.topPlayerAlternatives ?? [])
          .map((a) => `${a.gtpCoord}(wr=${a.winrate},lead=${a.scoreLead},pv=${a.pv.join('->')})`)
          .join(', ');
        return `  T${t.turnNumber} M${t.playerMoveNumber} ${t.playerColor} ${t.playerMoveGtp} quality=${pa?.moveQuality ?? 'n/a'} loss=${pa?.scoreLoss ?? 'n/a'} summary="${pa?.tacticalFacts.summary ?? ''}" alts=[${alts}] | AI ${t.aiMoveGtp ?? 'pass'} "${t.aiMessage ?? ''}"`;
      });
      const banterLines = g.banterHistory.map(
        (b) => `  [${b.speakerRole}:${b.speakerName}] ${b.message}`,
      );
      return [
        `GAME ${g.gameId} (${g.rules.boardSize}x${g.rules.boardSize}, ${g.settings.humanSLProfile}, ${g.settings.theme}, rev=${g.gameRevision}):`,
        `Moves: ${g.moves.map((m) => `${m.moveNumber}.${m.color}:${m.gtpCoord}`).join(' ')}`,
        'Turns:',
        ...turnLines,
        'Banter:',
        ...banterLines,
      ].join('\n');
    })
    .join('\n\n');
}

describe('M9 Intelligence Benchmarks & Parity', () => {
  it('maintains exact parity between incremental MAP->REDUCE heads and a clean full rebuild across 4 games', async () => {
    const catalog = await getCatalog();
    const repo = new SqliteGameRepository(':memory:');
    await repo.init();
    const service = new IntelligenceService({ repo, catalog, autoStartWorker: false });
    cleanups.push(async () => {
      await service.close();
      await repo.close();
    });

    const games = await seedFourGameDataset(repo);

    // Incremental MAP -> REDUCE one game at a time.
    for (const g of games) {
      await service.enqueuePostGameReview(g.gameId, g.gameRevision);
      expect(await service.processAllPendingJobs()).toBe(1);
    }

    const incTendencyHead = await repo.getArtifactHead('tendency', 'global');
    const incTendency = JSON.parse(
      (await repo.getArtifact(incTendencyHead!.artifactId))!.payload,
    ) as TendencyArtifactPayload;

    const incConceptHeads = await repo.listArtifactHeads({ category: 'concept' });
    const incConcepts = new Map<string, ConceptComprehensionPayload>();
    for (const ch of incConceptHeads) {
      const payload = JSON.parse(
        (await repo.getArtifact(ch.artifactId))!.payload,
      ) as ConceptComprehensionPayload;
      incConcepts.set(payload.conceptId, payload);
    }

    // Clean full rebuild directly from raw stored games.
    const rebuiltReviews: GameReviewArtifactPayload[] = [];
    const rebuiltConcepts = new Map<string, ConceptComprehensionPayload>();

    for (const g of games) {
      const extracted = extractGameEvidence(g, catalog);
      rebuiltReviews.push({
        gameId: extracted.gameId,
        gameRevision: extracted.gameRevision,
        boardSize: extracted.boardSize,
        rulesetPreset: extracted.rulesetPreset,
        personaId: extracted.personaId,
        humanSLProfile: extracted.humanSLProfile,
        theme: extracted.theme,
        terminalReason: extracted.terminalReason,
        finalResultLabel: extracted.finalResultLabel,
        recommendationMetrics: extracted.recommendationMetrics,
        turningPoints: extracted.turningPoints,
        strongMoments: extracted.strongMoments,
        conceptObservations: extracted.conceptObservations,
        mentorSummary: extracted.deterministicSummary,
        llmSynthesized: false,
        modelMeta: null,
        promptVersion: 'rebuild',
      });

      for (const obs of extracted.conceptObservations) {
        const snippets: ConceptEvidenceSnippet[] = extracted.turnEvidences
          .filter((t) => t.concepts.includes(obs.conceptId))
          .slice(0, 3)
          .map((t) => ({
            gameId: g.gameId,
            moveNumber: t.moveNumber,
            coord: t.coord,
            assisted: t.assisted,
            sound:
              t.moveQuality === 'brilliant' ||
              t.moveQuality === 'good' ||
              ((t.scoreLoss ?? 99) <= 0.8 && t.moveQuality !== 'mistake' && t.moveQuality !== 'blunder'),
            kind: 'play',
            note: t.tacticalSummary,
          }));
        const prev = rebuiltConcepts.get(obs.conceptId) ?? null;
        rebuiltConcepts.set(
          obs.conceptId,
          reduceConceptComprehension(prev, {
            gameId: g.gameId,
            observation: obs,
            evidenceSnippets: snippets,
          }).next,
        );
      }
    }

    const rebuiltTendency = buildTendencyArtifact(rebuiltReviews, null).payload;

    expect(incTendency.gamesAnalyzed).toBe(rebuiltTendency.gamesAnalyzed);
    expect([...incTendency.gameIds].sort()).toEqual([...rebuiltTendency.gameIds].sort());
    expect(incTendency.totalEvaluatedTurns).toBe(rebuiltTendency.totalEvaluatedTurns);
    expect(incTendency.assistedTurns).toBe(rebuiltTendency.assistedTurns);
    expect(incTendency.unassistedTurns).toBe(rebuiltTendency.unassistedTurns);
    expect(incTendency.unknownRecTurns).toBe(rebuiltTendency.unknownRecTurns);
    expect(incTendency.avgScoreLossAssisted).toBe(rebuiltTendency.avgScoreLossAssisted);
    expect(incTendency.avgScoreLossUnassisted).toBe(rebuiltTendency.avgScoreLossUnassisted);
    expect(incTendency.recurringMistakeConcepts).toEqual(rebuiltTendency.recurringMistakeConcepts);
    expect(incTendency.emergingStrengthConcepts).toEqual(rebuiltTendency.emergingStrengthConcepts);
    expect(
      [...incTendency.byDifficulty].sort((a, b) => a.humanSLProfile.localeCompare(b.humanSLProfile)),
    ).toEqual(
      [...rebuiltTendency.byDifficulty].sort((a, b) => a.humanSLProfile.localeCompare(b.humanSLProfile)),
    );

    expect(new Set(incConcepts.keys())).toEqual(new Set(rebuiltConcepts.keys()));
    for (const [conceptId, rebuilt] of rebuiltConcepts.entries()) {
      const inc = incConcepts.get(conceptId)!;
      expect(inc.stage).toBe(rebuilt.stage);
      expect(inc.confidence).toBe(rebuilt.confidence);
      expect(inc.coverage).toBe(rebuilt.coverage);
      expect(inc.assistedSamples).toBe(rebuilt.assistedSamples);
      expect(inc.unassistedSamples).toBe(rebuilt.unassistedSamples);
      expect(inc.unknownRecSamples).toBe(rebuilt.unknownRecSamples);
      expect(inc.unassistedSoundRate).toBe(rebuilt.unassistedSoundRate);
      expect(inc.assistedSoundRate).toBe(rebuilt.assistedSoundRate);
      expect([...inc.distinctGameIds].sort()).toEqual([...rebuilt.distinctGameIds].sort());
      expect(inc.explanationEvidenceCount).toBe(rebuilt.explanationEvidenceCount);
      expect(inc.transferEvidenceCount).toBe(rebuilt.transferEvidenceCount);
    }
  });

  it('beats naive full-history prompt baseline in token size and latency while enforcing spoiler/Classic filtering', async () => {
    const catalog = await getCatalog();
    const repo = new SqliteGameRepository(':memory:');
    await repo.init();
    const service = new IntelligenceService({ repo, catalog, autoStartWorker: false });
    cleanups.push(async () => {
      await service.close();
      await repo.close();
    });

    const games = await seedFourGameDataset(repo);
    for (const g of games) {
      await service.enqueuePostGameReview(g.gameId, g.gameRevision);
    }
    await service.processAllPendingJobs();

    const naivePrompt = buildNaiveFullHistoryPrompt(games);
    const naiveTokens = estimateTokens(naivePrompt);

    const tPackStart = performance.now();
    const packResult = await retrieveHistoricalContext({
      repo,
      catalog,
      personaId: 'mentor-seventh-peak-master',
      theme: 'classic',
      spoilersEnabled: false,
      queryText: null,
      maxTokens: 450,
    });
    const packLatencyMs = performance.now() - tPackStart;

    expect(packResult.tierUsed).toBe('context_pack');
    expect(packResult.text.length).toBeGreaterThan(0);
    expect(packResult.estimatedTokens).toBeLessThan(naiveTokens * 0.45);
    expect(packLatencyMs).toBeLessThan(200);
    expect(containsSpoilerOrLoreTerms(packResult.text, catalog)).toBe(false);
    expect(textContainsXianxiaTerms(packResult.text)).toBe(false);

    const tFtsStart = performance.now();
    const ftsResult = await retrieveHistoricalContext({
      repo,
      catalog,
      personaId: 'mentor-seventh-peak-master',
      theme: 'classic',
      spoilersEnabled: false,
      queryText: 'cutting seam Timescape Yun Zhi Foundation Establishment',
      maxTokens: 450,
    });
    const ftsLatencyMs = performance.now() - tFtsStart;

    expect(ftsResult.tierUsed).toBe('fts_expanded');
    expect(ftsResult.estimatedTokens).toBeLessThan(naiveTokens * 0.5);
    expect(ftsLatencyMs).toBeLessThan(200);
    expect(containsSpoilerOrLoreTerms(ftsResult.text, catalog)).toBe(false);
    expect(textContainsXianxiaTerms(ftsResult.text)).toBe(false);
    expect(ftsResult.text).not.toContain('Yun Zhi');
    expect(ftsResult.text).not.toContain('Timescape');

    // Xianxia with spoilersEnabled: false also blocks Game 4's spoiler lore.
    const xianxiaSafe = await retrieveHistoricalContext({
      repo,
      catalog,
      personaId: 'mentor-seventh-peak-master',
      theme: 'xianxia',
      spoilersEnabled: false,
      queryText: 'Timescape Yun Zhi',
      maxTokens: 450,
    });
    expect(containsSpoilerOrLoreTerms(xianxiaSafe.text, catalog)).toBe(false);
    expect(xianxiaSafe.text).not.toContain('Yun Zhi');
    expect(xianxiaSafe.text).not.toContain('Timescape');
  });

  it('progresses cleanly from no-history baseline to raw fallback to structured progressive retrieval', async () => {
    const catalog = await getCatalog();
    const repo = new SqliteGameRepository(':memory:');
    await repo.init();
    const service = new IntelligenceService({ repo, catalog, autoStartWorker: false });
    cleanups.push(async () => {
      await service.close();
      await repo.close();
    });

    // 1. Empty no-history baseline
    const emptyCtx = await retrieveHistoricalContext({
      repo,
      catalog,
      personaId: 'mentor-seventh-peak-master',
      theme: 'classic',
      spoilersEnabled: false,
      queryText: null,
    });
    expect(emptyCtx.text).toBe('');
    expect(emptyCtx.estimatedTokens).toBe(0);
    expect(emptyCtx.artifactsConsulted).toBe(0);

    const emptyProgress = await service.generateProgressReview({ theme: 'classic', spoilersEnabled: false });
    expect(emptyProgress.gamesCovered).toBe(0);

    // 2. Games exist on disk without processed review artifacts -> raw_fallback on progress review
    const games = await seedFourGameDataset(repo);
    const unreviewedProgress = await service.generateProgressReview({ theme: 'classic', spoilersEnabled: false });
    expect(unreviewedProgress.retrievalStats.tierUsed).toBe('raw_fallback');
    expect(unreviewedProgress.gamesCovered).toBe(4);
    expect(unreviewedProgress.byDifficulty).toEqual([]);

    // 3. Process 1st game -> context_pack becomes available immediately
    await service.enqueuePostGameReview(games[0]!.gameId, games[0]!.gameRevision);
    await service.processAllPendingJobs();

    const afterOneCtx = await retrieveHistoricalContext({
      repo,
      catalog,
      personaId: 'mentor-seventh-peak-master',
      theme: 'classic',
      spoilersEnabled: false,
    });
    expect(afterOneCtx.tierUsed).toBe('context_pack');
    expect(afterOneCtx.text).toContain('Reviewed 1 completed game(s)');

    // 4. Process remaining 3 games -> full 4-game structured progressive context
    for (const g of games.slice(1)) {
      await service.enqueuePostGameReview(g.gameId, g.gameRevision);
    }
    await service.processAllPendingJobs();

    const afterFourClassicCtx = await retrieveHistoricalContext({
      repo,
      catalog,
      personaId: 'mentor-seventh-peak-master',
      theme: 'classic',
      spoilersEnabled: false,
    });
    expect(afterFourClassicCtx.tierUsed).toBe('context_pack');
    expect(afterFourClassicCtx.text).toContain('Reviewed 3 completed game(s)');
    expect(textContainsXianxiaTerms(afterFourClassicCtx.text)).toBe(false);

    const afterFourSpoilerCtx = await retrieveHistoricalContext({
      repo,
      catalog,
      personaId: 'mentor-seventh-peak-master',
      theme: 'xianxia',
      spoilersEnabled: true,
    });
    expect(afterFourSpoilerCtx.tierUsed).toBe('context_pack');
    expect(afterFourSpoilerCtx.text).toContain('Reviewed 4 completed game(s)');

    const structuredProgress = await service.generateProgressReview({
      theme: 'classic',
      spoilersEnabled: false,
    });
    expect(structuredProgress.retrievalStats.tierUsed).toBe('structured_heads');
    expect(structuredProgress.gamesCovered).toBe(4);
    expect(structuredProgress.byDifficulty.map((b) => b.humanSLProfile).sort()).toEqual([
      'rank_10k',
      'rank_8k',
    ]);
  });
});
