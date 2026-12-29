import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRulesConfig, GoGameSession, gtpToVertex, scoreGame } from '@dao-of-go/go-core';
import type {
  ArtifactCategory,
  BanterEntry,
  ConceptComprehensionPayload,
  CuratedRosterCatalog,
  GameSettings,
  PlayedMove,
  RulesConfig,
  StoredGame,
  TurnAssessment,
  TurnRecommendationTelemetry,
  TurnRecord,
} from '@dao-of-go/shared';
import {
  containsSpoilerOrLoreTerms,
  loadCuratedRosterFromDisk,
  textContainsXianxiaTerms,
} from '../src/ai/fellow-daoists-bridge.js';
import { GO_CONCEPT_IDS } from '@dao-of-go/shared';
import type { AiOrchestrator } from '../src/ai/orchestrator.js';
import {
  buildExercisePositionKey,
  evaluateComprehensionResponse,
  generateComprehensionExercise,
  reduceConceptComprehension,
  SYMMETRY_TRANSFORMS,
  transformGtpCoords,
  transformMoves,
  transformRules,
} from '../src/intelligence/comprehension.js';
import {
  classifyMoveConcepts,
  computeGameplayFingerprint,
  detectBoardShapePatterns,
  detectBoardShapeSignal,
  detectJournalSaveIntent,
  extractGameEvidence,
  isBoilerplateReviewPrompt,
  isPassScoringAnomaly,
  isPrivateHistorySharingAllowed,
  matchesExerciseGameplayFingerprint,
  projectClassicPersonaNames,
} from '../src/intelligence/deterministic-extractor.js';
import { NOVEL_POSITIONS } from '../src/intelligence/novel-positions.js';
import {
  applyPersonaMemoryMutation,
  reducePersonaMemories,
  selectMemoriesForPrompt,
} from '../src/intelligence/persona-memory.js';
import { IntelligenceService } from '../src/intelligence/pipeline-service.js';
import {
  buildLongitudinalProgressReview,
  buildTendencyArtifact,
} from '../src/intelligence/retrieval.js';
import { SqliteGameRepository } from '../src/repository/sqlite-repository.js';

const ALL_ARTIFACT_CATEGORIES: readonly ArtifactCategory[] = [
  'game_review',
  'journal_candidate',
  'concept',
  'tendency',
  'persona_memory',
  'context_pack',
  'perception_delta',
];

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
    visits: 80,
    playedMoveVisits: 32,
    winrateBefore: 0.51,
    winrateAfter: 0.5,
    scoreLeadBefore: 0.4,
    scoreLeadAfter: 0.2,
    scoreLoss: 0.2,
    rootScoreSwing: -0.2,
    humanPolicy: 0.25,
    moveQuality: 'good',
    unknownReason: null,
    topPlayerAlternatives: [
      { gtpCoord: 'D4', winrate: 0.52, scoreLead: 0.5, visits: 45, pv: ['D4', 'F6'] },
      { gtpCoord: 'E5', winrate: 0.51, scoreLead: 0.1, visits: 20, pv: ['E5', 'D4'] },
    ],
    tacticalFacts: {
      capturedStones: 0,
      placedGroupLiberties: 4,
      isSelfAtari: false,
      adjacentAtariCount: 0,
      isKoCapture: false,
      summary: 'Calm stone extension preserving balanced liberties.',
    },
    ...overrides,
  };
}

interface SyntheticTurnSpec {
  readonly blackGtp: string;
  readonly whiteGtp: string;
  readonly playerAssessment?: Partial<TurnAssessment>;
  readonly recommendationTelemetry?: TurnRecommendationTelemetry;
  readonly recommendedNextMoves?: TurnRecord['recommendedNextMoves'];
  readonly playerMessage?: string | null;
  readonly aiMessage?: string | null;
  readonly containsReminiscenceLore?: boolean;
}

async function seedFinishedSyntheticGame(
  repo: SqliteGameRepository,
  options: {
    readonly gameId: string;
    readonly settings?: Partial<GameSettings>;
    readonly turnSpecs?: readonly SyntheticTurnSpec[];
    readonly updatedAt?: string;
    readonly winnerOverride?: 'B' | 'W' | 'Draw';
  },
): Promise<StoredGame> {
  const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' });
  const settings = makeSettings(options.settings);
  const created = await repo.createGame({
    gameId: options.gameId,
    rules,
    settings,
  });

  const session = GoGameSession.create(rules);
  const specs: readonly SyntheticTurnSpec[] = options.turnSpecs ?? [
    {
      blackGtp: 'D4',
      whiteGtp: 'F6',
      playerAssessment: {
        moveQuality: 'brilliant',
        scoreLoss: 0,
        rootScoreSwing: 0.8,
        topPlayerAlternatives: [
          { gtpCoord: 'D4', winrate: 0.54, scoreLead: 0.8, visits: 50, pv: ['D4', 'F6'] },
        ],
        tacticalFacts: {
          capturedStones: 0,
          placedGroupLiberties: 4,
          isSelfAtari: false,
          adjacentAtariCount: 0,
          isKoCapture: false,
          summary: 'Strong corner-side anchor controlling opening direction.',
        },
      },
      recommendationTelemetry: {
        available: true,
        shownAtCommit: false,
        revealedDuringTurn: false,
        countShown: 0,
        moveSource: 'board',
        source: 'live_client',
      },
      playerMessage: 'Should I take the star point or approach earlier?',
      aiMessage: 'D4 anchors the corner cleanly before probing the side.',
    },
    {
      blackGtp: 'C3',
      whiteGtp: 'E5',
      playerAssessment: {
        moveQuality: 'mistake',
        scoreLoss: 2.4,
        rootScoreSwing: -2.4,
        topPlayerAlternatives: [
          { gtpCoord: 'E4', winrate: 0.55, scoreLead: 1.1, visits: 48, pv: ['E4', 'E5'] },
          { gtpCoord: 'F4', winrate: 0.53, scoreLead: 0.6, visits: 30, pv: ['F4', 'E5'] },
        ],
        tacticalFacts: {
          capturedStones: 0,
          placedGroupLiberties: 2,
          isSelfAtari: false,
          adjacentAtariCount: 1,
          isKoCapture: false,
          summary: 'Leaves cutting seam and adjacent atari pressure unaddressed.',
        },
      },
      recommendationTelemetry: {
        available: true,
        shownAtCommit: false,
        revealedDuringTurn: false,
        countShown: 0,
        moveSource: 'board',
        source: 'live_client',
      },
      playerMessage: null,
      aiMessage: 'Watch the cutting seam near E4 before defending the corner.',
    },
    {
      blackGtp: 'E3',
      whiteGtp: 'G5',
      playerAssessment: {
        moveQuality: 'good',
        scoreLoss: 0.2,
        topPlayerAlternatives: [
          { gtpCoord: 'E3', winrate: 0.5, scoreLead: 0.1, visits: 38, pv: ['E3', 'G5'] },
        ],
        tacticalFacts: {
          capturedStones: 0,
          placedGroupLiberties: 3,
          isSelfAtari: false,
          adjacentAtariCount: 0,
          isKoCapture: false,
          summary: 'Solid connection stabilizing group liberties.',
        },
      },
      recommendationTelemetry: {
        available: true,
        shownAtCommit: false,
        revealedDuringTurn: false,
        countShown: 0,
        moveSource: 'board',
        source: 'live_client',
      },
      playerMessage: null,
      aiMessage: 'Good connection, your center stones breathe freely now.',
    },
  ];

  const turns: TurnRecord[] = [];
  const banterHistory: BanterEntry[] = [];
  const baseMs = Date.parse(options.updatedAt ?? '2026-12-19T10:00:00.000Z');

  specs.forEach((spec, idx) => {
    const turnNumber = idx + 1;
    const rev = 1;
    const bRes = session.playGtp('B', spec.blackGtp);
    if (!bRes.ok) {
      throw new Error(`Illegal synthetic black move ${spec.blackGtp} in ${options.gameId}: ${bRes.message}`);
    }
    const wRes = session.playGtp('W', spec.whiteGtp);
    if (!wRes.ok) {
      throw new Error(`Illegal synthetic white move ${spec.whiteGtp} in ${options.gameId}: ${wRes.message}`);
    }

    const turnId = `turn-${options.gameId}-${turnNumber}`;
    const ts = new Date(baseMs + turnNumber * 1000).toISOString();
    const assessment = makeAssessment(rules, spec.playerAssessment);

    turns.push({
      turnId,
      turnNumber,
      requestId: `req-${options.gameId}-${turnNumber}`,
      attemptId: `att-${options.gameId}-${turnNumber}`,
      preTurnGameRevision: 0,
      gameRevision: rev,
      phase: 'complete',
      playerColor: 'B',
      playerMoveNumber: bRes.move.moveNumber,
      playerMoveGtp: bRes.move.gtpCoord,
      playerMoveSgf: bRes.move.sgfCoord,
      playerCapturedCount: bRes.move.capturedCount,
      playerMessage: spec.playerMessage ?? null,
      playerAssessment: assessment,
      aiColor: 'W',
      aiMoveNumber: wRes.move.moveNumber,
      aiMoveGtp: wRes.move.gtpCoord,
      aiMoveSgf: wRes.move.sgfCoord,
      aiCapturedCount: wRes.move.capturedCount,
      aiAssessment: null,
      ...(spec.recommendedNextMoves ? { recommendedNextMoves: spec.recommendedNextMoves } : {}),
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
        entryId: `banter-p-${options.gameId}-${turnNumber}`,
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
        entryId: `banter-ai-${options.gameId}-${turnNumber}`,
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

  const pass1 = session.playGtp('B', 'pass');
  const pass2 = session.playGtp('W', 'pass');
  if (!pass1.ok || !pass2.ok) {
    throw new Error(`Expected pass moves to transition ${options.gameId} to scoring`);
  }
  const rawScore = scoreGame(session.getBoard(), [], rules);
  const finalScore = options.winnerOverride
    ? {
        ...rawScore,
        winner: options.winnerOverride,
        margin: options.winnerOverride === 'Draw' ? 0 : Math.max(2.5, rawScore.margin || 2.5),
      }
    : rawScore;
  const allMoves: readonly PlayedMove[] = session.getMoves();
  const finalRevision = turns.length + 2;
  const finishedAt = options.updatedAt ?? new Date(baseMs + 30_000).toISOString();

  const savedRevision = created.gameRevision + 1;
  return repo.saveGame(
    {
      ...created,
      gameRevision: savedRevision,
      phase: 'finished',
      terminalReason: 'scored',
      moves: allMoves,
      turns,
      banterHistory,
      deadStoneVertices: [],
      finalScore,
      revisionCheckpoints: [
        { gameRevision: 1, moveCount: 0, phase: 'playing' },
        { gameRevision: savedRevision, moveCount: allMoves.length, phase: 'finished' },
      ],
      updatedAt: finishedAt,
    },
    created.gameRevision,
    { preserveUpdatedAt: Boolean(options.updatedAt) },
  );
}

async function createMemoryFixture(options?: {
  readonly orchestrator?: AiOrchestrator;
  readonly autoStartWorker?: boolean;
  readonly postGameAskDebounceMs?: number;
}) {
  const catalog = await getCatalog();
  const repo = new SqliteGameRepository(':memory:');
  await repo.init();
  const service = new IntelligenceService({
    repo,
    catalog,
    orchestrator: options?.orchestrator,
    autoStartWorker: options?.autoStartWorker ?? false,
    ...(options?.postGameAskDebounceMs !== undefined
      ? { postGameAskDebounceMs: options.postGameAskDebounceMs }
      : {}),
  });
  cleanups.push(async () => {
    await service.close();
    await repo.close();
  });
  return { repo, catalog, service };
}

describe('M9 Intelligence Pipeline', () => {
  it('runs MAP/REDUCE on a finished game and publishes all 7 ArtifactCategory heads', async () => {
    const { repo, service } = await createMemoryFixture();
    const game = await seedFinishedSyntheticGame(repo, { gameId: 'm9-full-map-reduce' });

    const job = await service.enqueuePostGameReview(game.gameId, game.gameRevision);
    expect(job.status).toBe('pending');

    const processed = await service.processAllPendingJobs();
    expect(processed).toBe(1);

    const heads = await repo.listArtifactHeads();
    const categories = new Set(heads.map((h) => h.category));
    for (const cat of ALL_ARTIFACT_CATEGORIES) {
      expect(categories.has(cat)).toBe(true);
    }

    const status = await service.getGameReviewStatus(game.gameId);
    expect(status.status).toBe('ready');
    expect(status.review?.gameId).toBe(game.gameId);
    expect(status.review?.gameRevision).toBe(game.gameRevision);
    expect(status.review?.turningPoints.length).toBeGreaterThan(0);
    expect(status.review?.strongMoments.length).toBeGreaterThan(0);
    expect(status.candidates.length).toBeGreaterThan(0);
    expect(status.perceptionDelta?.changes.some((c) => c.category === 'game_review' && c.action === 'created')).toBe(true);

    const overview = await service.getOverview();
    expect(overview.reviewedGamesCount).toBe(1);
    expect(overview.pendingJobsCount).toBe(0);
    expect(overview.failedJobsCount).toBe(0);
    expect(overview.tendency?.gamesAnalyzed).toBe(1);
    expect(overview.concepts.length).toBeGreaterThan(0);
  });

  it('enforces idempotency, explicit noop on unchanged revisions, and bounded catchUpStaleReviews', async () => {
    const { repo, service } = await createMemoryFixture();
    const g1 = await seedFinishedSyntheticGame(repo, { gameId: 'idem-1' });
    const g2 = await seedFinishedSyntheticGame(repo, { gameId: 'idem-2' });
    const g3 = await seedFinishedSyntheticGame(repo, { gameId: 'idem-3' });
    const g4 = await seedFinishedSyntheticGame(repo, { gameId: 'idem-4' });

    const firstEnq = await service.enqueuePostGameReview(g1.gameId, g1.gameRevision);
    const secondEnq = await service.enqueuePostGameReview(g1.gameId, g1.gameRevision);
    expect(secondEnq.jobId).toBe(firstEnq.jobId);

    expect(await service.processAllPendingJobs()).toBe(1);
    expect(await service.processAllPendingJobs()).toBe(0);

    const openingHeadBefore = await repo.getArtifactHead('concept', 'concept:opening_direction');
    const openingArtBefore = await repo.getArtifact(openingHeadBefore!.artifactId);
    const openingPayloadBefore = JSON.parse(openingArtBefore!.payload) as ConceptComprehensionPayload;

    // Even if the completed job is manually requeued for the same revision, runPostGameReviewJob is an explicit noop.
    await repo.requeueJob(firstEnq.jobId);
    expect(await service.processAllPendingJobs()).toBe(1);

    const openingHeadAfter = await repo.getArtifactHead('concept', 'concept:opening_direction');
    const openingArtAfter = await repo.getArtifact(openingHeadAfter!.artifactId);
    const openingPayloadAfter = JSON.parse(openingArtAfter!.payload) as ConceptComprehensionPayload;

    expect(openingHeadAfter?.version).toBe(openingHeadBefore?.version);
    expect(openingPayloadAfter.unassistedSamples).toBe(openingPayloadBefore.unassistedSamples);
    expect(openingPayloadAfter.distinctGameIds).toEqual(openingPayloadBefore.distinctGameIds);

    // Bounded catchUpStaleReviews({ maxGames: 2 }) processes at most 2 stale games per pass.
    const batch1 = await service.catchUpStaleReviews({ maxGames: 2 });
    expect(batch1).toBe(2);
    expect(await service.processAllPendingJobs()).toBe(2);

    const batch2 = await service.catchUpStaleReviews({ maxGames: 2 });
    expect(batch2).toBe(1);
    expect(await service.processAllPendingJobs()).toBe(1);

    expect(await service.catchUpStaleReviews({ maxGames: 2 })).toBe(0);
    expect((await service.getGameReviewStatus(g2.gameId)).status).toBe('ready');
    expect((await service.getGameReviewStatus(g3.gameId)).status).toBe('ready');
    expect((await service.getGameReviewStatus(g4.gameId)).status).toBe('ready');
  });

  it('keeps assisted, unassisted, and unknown-telemetry evidence strictly separated (Issues #2 & #3)', async () => {
    const { repo, service } = await createMemoryFixture();

    const assistedSpecs: readonly SyntheticTurnSpec[] = [
      {
        blackGtp: 'D4',
        whiteGtp: 'F6',
        playerAssessment: { moveQuality: 'good', scoreLoss: 0.1 },
        recommendationTelemetry: {
          available: true,
          shownAtCommit: true,
          revealedDuringTurn: true,
          countShown: 3,
          shownCoords: ['D4', 'E5', 'C4'],
          matchedShownCoord: true,
          moveSource: 'recommendation_chip',
          source: 'live_client',
        },
      },
      {
        blackGtp: 'C3',
        whiteGtp: 'E5',
        playerAssessment: { moveQuality: 'good', scoreLoss: 0.1 },
        recommendationTelemetry: {
          available: true,
          shownAtCommit: true,
          revealedDuringTurn: true,
          countShown: 3,
          shownCoords: ['C3', 'E4'],
          matchedShownCoord: true,
          moveSource: 'recommendation_chip',
          source: 'live_client',
        },
      },
    ];

    for (const id of ['assisted-1', 'assisted-2', 'assisted-3']) {
      const g = await seedFinishedSyntheticGame(repo, { gameId: id, turnSpecs: assistedSpecs });
      await service.enqueuePostGameReview(g.gameId, g.gameRevision);
    }
    await service.processAllPendingJobs();

    const assistedOnlyConceptHead = await repo.getArtifactHead('concept', 'concept:opening_direction');
    const assistedOnlyConcept = JSON.parse(
      (await repo.getArtifact(assistedOnlyConceptHead!.artifactId))!.payload,
    ) as ConceptComprehensionPayload;
    expect(assistedOnlyConcept.assistedSamples).toBe(6);
    expect(assistedOnlyConcept.unassistedSamples).toBe(0);
    expect(assistedOnlyConcept.unassistedSoundRate).toBeNull();
    expect(assistedOnlyConcept.assistedSoundRate).toBe(1);
    expect(assistedOnlyConcept.stage).toBe('recognition');

    // Legacy game with unknown/missing telemetry matching recommendedNextMoves must stay unknown (never inferred accepted).
    const legacyUnknownGame = await seedFinishedSyntheticGame(repo, {
      gameId: 'legacy-unknown-1',
      turnSpecs: [
        {
          blackGtp: 'D4',
          whiteGtp: 'F6',
          playerAssessment: { moveQuality: 'good', scoreLoss: 0.1 },
          recommendedNextMoves: [
            { gtpCoord: 'D4', winrate: 0.55, scoreLead: 0.5, visits: 40, pv: ['D4'] },
          ],
          recommendationTelemetry: {
            available: false,
            shownAtCommit: false,
            revealedDuringTurn: false,
            countShown: 0,
            moveSource: 'unknown',
            source: 'unknown',
          },
        },
        {
          blackGtp: 'C3',
          whiteGtp: 'E5',
          playerAssessment: { moveQuality: 'good', scoreLoss: 0.1 },
          recommendedNextMoves: [
            { gtpCoord: 'C3', winrate: 0.54, scoreLead: 0.4, visits: 40, pv: ['C3'] },
          ],
          // Omitted telemetry completely
        },
      ],
    });
    await service.enqueuePostGameReview(legacyUnknownGame.gameId, legacyUnknownGame.gameRevision);
    await service.processAllPendingJobs();

    const legacyReview = (await service.getGameReviewStatus(legacyUnknownGame.gameId)).review!;
    expect(legacyReview.recommendationMetrics.unknownTurns).toBe(2);
    expect(legacyReview.recommendationMetrics.assistedTurns).toBe(0);
    expect(legacyReview.recommendationMetrics.unassistedTurns).toBe(0);
    expect(legacyReview.recommendationMetrics.explicitAcceptedTurns).toBe(0);

    const afterUnknownConcept = JSON.parse(
      (await repo.getArtifact((await repo.getArtifactHead('concept', 'concept:opening_direction'))!.artifactId))!.payload,
    ) as ConceptComprehensionPayload;
    expect(afterUnknownConcept.unknownRecSamples).toBe(2);
    expect(afterUnknownConcept.unassistedSamples).toBe(0);
    expect(afterUnknownConcept.stage).toBe('recognition');

    // Now play unassisted games across distinct games -> advances unassistedSamples & unlocks discovery / transfer.
    const unassistedSpecs: readonly SyntheticTurnSpec[] = [
      {
        blackGtp: 'D4',
        whiteGtp: 'F6',
        playerAssessment: { moveQuality: 'good', scoreLoss: 0.1 },
        recommendationTelemetry: {
          available: true,
          shownAtCommit: false,
          revealedDuringTurn: false,
          countShown: 0,
          moveSource: 'board',
          source: 'live_client',
        },
      },
      {
        blackGtp: 'C3',
        whiteGtp: 'E5',
        playerAssessment: { moveQuality: 'brilliant', scoreLoss: 0 },
        recommendationTelemetry: {
          available: true,
          shownAtCommit: false,
          revealedDuringTurn: false,
          countShown: 0,
          moveSource: 'board',
          source: 'live_client',
        },
      },
    ];

    for (const id of ['unassisted-1', 'unassisted-2']) {
      const g = await seedFinishedSyntheticGame(repo, { gameId: id, turnSpecs: unassistedSpecs });
      await service.enqueuePostGameReview(g.gameId, g.gameRevision);
    }
    await service.processAllPendingJobs();

    const discoveryConcept = JSON.parse(
      (await repo.getArtifact((await repo.getArtifactHead('concept', 'concept:opening_direction'))!.artifactId))!.payload,
    ) as ConceptComprehensionPayload;
    expect(discoveryConcept.unassistedSamples).toBe(4);
    expect(discoveryConcept.unassistedSoundRate).toBe(1);
    expect(discoveryConcept.stage).toBe('transfer');
  });

  it('strictly isolates theme and D8 Spoiler Mode memories and retrieval context', async () => {
    const { repo, catalog, service } = await createMemoryFixture();

    const spoilerGame = await seedFinishedSyntheticGame(repo, {
      gameId: 'spoiler-xianxia-1',
      settings: {
        theme: 'xianxia',
        spoilerSettings: { spoilersEnabled: true },
        personaId: 'mentor-seventh-peak-master',
      },
      turnSpecs: [
        {
          blackGtp: 'D4',
          whiteGtp: 'F6',
          playerAssessment: {
            moveQuality: 'mistake',
            scoreLoss: 2.8,
            topPlayerAlternatives: [
              { gtpCoord: 'E5', winrate: 0.55, scoreLead: 1.2, visits: 40, pv: ['E5'] },
            ],
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 3,
              isSelfAtari: false,
              adjacentAtariCount: 1,
              isKoCapture: false,
              summary: 'Opening shape drift.',
            },
          },
          playerMessage: 'Master Seventh, does Yun Zhi mention Beyond the Timescape here?',
          aiMessage: 'In Beyond the Timescape, Foundation Establishment patience matters like Yun Zhi taught.',
          containsReminiscenceLore: true,
        },
      ],
    });

    await service.enqueuePostGameReview(spoilerGame.gameId, spoilerGame.gameRevision);
    await service.processAllPendingJobs();

    const spoilerMemories = await service.getPersonaMemories('mentor-seventh-peak-master', 'xianxia', true);
    expect(spoilerMemories.spoilersEnabled).toBe(true);
    expect(spoilerMemories.payload?.memories.length).toBeGreaterThan(0);

    // D8 OFF under xianxia or any Classic call must never surface spoiler-gated memories.
    const safeXianxiaMemories = await service.getPersonaMemories('mentor-seventh-peak-master', 'xianxia', false);
    expect(safeXianxiaMemories.spoilersEnabled).toBe(false);
    expect(safeXianxiaMemories.payload).toBeNull();

    const classicMemories = await service.getPersonaMemories('mentor-seventh-peak-master', 'classic', true);
    expect(classicMemories.spoilersEnabled).toBe(false);
    expect(classicMemories.payload).toBeNull();

    // Also verify FTS / retrieval under spoilersEnabled: false and theme: 'classic' never leaks spoiler or xianxia text.
    const { retrieveHistoricalContext } = await import('../src/intelligence/retrieval.js');
    const safeRetrieval = await retrieveHistoricalContext({
      repo,
      catalog,
      personaId: 'mentor-seventh-peak-master',
      theme: 'xianxia',
      spoilersEnabled: false,
      queryText: 'Timescape Yun Zhi Foundation Establishment',
    });
    expect(containsSpoilerOrLoreTerms(safeRetrieval.text, catalog)).toBe(false);
    expect(safeRetrieval.text).not.toContain('Yun Zhi');
    expect(safeRetrieval.text).not.toContain('Timescape');

    const classicRetrieval = await retrieveHistoricalContext({
      repo,
      catalog,
      personaId: 'mentor-seventh-peak-master',
      theme: 'classic',
      spoilersEnabled: true,
      queryText: 'Timescape Yun Zhi Foundation Establishment',
    });
    expect(containsSpoilerOrLoreTerms(classicRetrieval.text, catalog)).toBe(false);
    expect(textContainsXianxiaTerms(classicRetrieval.text)).toBe(false);
    expect(classicRetrieval.text).not.toContain('Seventh-Peak');
    expect(classicRetrieval.text).not.toContain('Foundation Establishment');
  });

  it('recovers from expired worker leases and transitions failing jobs through retry backoff to failed and retryGameReview', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-go-m9-lease-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const dbPath = path.join(dir, 'm9.sqlite');

    const catalog = await getCatalog();
    const repo = new SqliteGameRepository(dbPath);
    await repo.init();
    cleanups.push(() => repo.close());

    // Part A: Lease expiration crash recovery
    const gLease = await seedFinishedSyntheticGame(repo, { gameId: 'lease-recovery-game' });
    const serviceA = new IntelligenceService({ repo, catalog, autoStartWorker: false });
    cleanups.push(() => serviceA.close());

    const enqueuedLease = await serviceA.enqueuePostGameReview(gLease.gameId, gLease.gameRevision);
    const t0Ms = Date.now() + 1_000;
    const t0 = new Date(t0Ms).toISOString();
    const crashedLease = await repo.leaseNextJob({
      kinds: ['post_game_review'],
      nowIso: t0,
      leaseDurationMs: 1,
    });
    expect(crashedLease?.jobId).toBe(enqueuedLease.jobId);
    expect(crashedLease?.attempts).toBe(1);
    expect(crashedLease?.status).toBe('running');

    // Another worker wakes after lease expiration and finishes the job cleanly.
    const tLater = new Date(t0Ms + 5_000).toISOString();
    const recovered = await serviceA.processNextJob({ nowIso: tLater });
    expect(recovered).toBe(true);
    expect((await serviceA.getGameReviewStatus(gLease.gameId)).status).toBe('ready');
    await expect(
      repo.completeJob(enqueuedLease.jobId, { leaseToken: crashedLease!.leaseToken }),
    ).rejects.toThrow(/lease lost/i);

    // Part B: Failing job -> retry backoff -> failed after maxAttempts -> retryGameReview
    let shouldFail = true;
    const flakyOrchestrator = {
      executeStructuredJson: async () => {
        if (shouldFail) {
          throw new Error('Synthetic provider outage');
        }
        return {
          ok: true as const,
          data: { mentorSummary: 'Recovered mentor review summary.' },
          providerId: 'openai_api',
          model: 'test-model',
          latencyMs: 5,
          leakageWarning: null,
        };
      },
    } as unknown as AiOrchestrator;

    const serviceFlaky = new IntelligenceService({
      repo,
      catalog,
      orchestrator: flakyOrchestrator,
      autoStartWorker: false,
    });
    cleanups.push(() => serviceFlaky.close());

    const gFail = await seedFinishedSyntheticGame(repo, {
      gameId: 'retry-fail-game',
      settings: {
        aiConfig: { providerId: 'openai_api', model: 'test-model', thinkingLevel: null },
      },
    });
    const failJob = await serviceFlaky.enqueuePostGameReview(gFail.gameId, gFail.gameRevision);

    // Attempt 1 fails -> pending with backoff
    expect(await serviceFlaky.processNextJob()).toBe(true);
    let currentJob = await repo.getLatestJobForGame(gFail.gameId, 'post_game_review');
    expect(currentJob?.jobId).toBe(failJob.jobId);
    expect(currentJob?.status).toBe('pending');
    expect(currentJob?.attempts).toBe(1);

    // Immediate poll respects backoff window
    expect(await serviceFlaky.processNextJob()).toBe(false);

    // Attempt 2 after backoff fails -> pending with longer backoff
    const afterAttempt1Backoff = new Date(Date.now() + 15_000).toISOString();
    expect(await serviceFlaky.processNextJob({ nowIso: afterAttempt1Backoff })).toBe(true);
    currentJob = await repo.getLatestJobForGame(gFail.gameId, 'post_game_review');
    expect(currentJob?.status).toBe('pending');
    expect(currentJob?.attempts).toBe(2);

    // Attempt 3 (maxAttempts = 3) fails -> terminal failed
    const afterAttempt2Backoff = new Date(Date.now() + 60_000).toISOString();
    expect(await serviceFlaky.processNextJob({ nowIso: afterAttempt2Backoff })).toBe(true);
    currentJob = await repo.getLatestJobForGame(gFail.gameId, 'post_game_review');
    expect(currentJob?.status).toBe('failed');
    expect(currentJob?.attempts).toBe(3);
    expect(currentJob?.error).toContain('Synthetic provider outage');
    expect((await serviceFlaky.getGameReviewStatus(gFail.gameId)).status).toBe('failed');

    // Fix orchestrator and invoke retryGameReview
    shouldFail = false;
    const retriedStatus = await serviceFlaky.retryGameReview(gFail.gameId);
    expect(retriedStatus.status).toBe('pending');
    expect(await serviceFlaky.processAllPendingJobs()).toBe(1);

    const readyStatus = await serviceFlaky.getGameReviewStatus(gFail.gameId);
    expect(readyStatus.status).toBe('ready');
    expect(readyStatus.review?.mentorSummary).toBe('Recovered mentor review summary.');
    expect(readyStatus.review?.llmSynthesized).toBe(true);
  });

  it('invalidates derived rollups on undo and detaches heads on delete while preserving player journal entries', async () => {
    const { repo, service } = await createMemoryFixture();
    const g1 = await seedFinishedSyntheticGame(repo, { gameId: 'inv-game-1' });
    const g2 = await seedFinishedSyntheticGame(repo, {
      gameId: 'inv-game-2',
      turnSpecs: [
        {
          blackGtp: 'D4',
          whiteGtp: 'F6',
          playerAssessment: {
            moveQuality: 'good',
            scoreLoss: 0.1,
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 4,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: 'UniqueKestrelMarker calm opening.',
            },
          },
          recommendationTelemetry: {
            available: true,
            shownAtCommit: false,
            revealedDuringTurn: false,
            countShown: 0,
            moveSource: 'board',
            source: 'live_client',
          },
          aiMessage: 'UniqueKestrelMarker steady development.',
        },
      ],
    });

    await service.enqueuePostGameReview(g1.gameId, g1.gameRevision);
    await service.enqueuePostGameReview(g2.gameId, g2.gameRevision);
    await service.processAllPendingJobs();

    // Confirm a player journal entry tied to g2 before deletion.
    const confirmedJournal = await service.createJournalEntry({
      gameId: g2.gameId,
      moveNo: 1,
      conceptTags: ['opening_direction'],
      playerNote: 'Keep D4 balanced against F6.',
      confirmedByPlayer: true,
      theme: 'classic',
      spoilerEligible: false,
    });

    // Undo g1 back to playing phase and enqueue a pending job that must be cancelled.
    await repo.undoToMoveCount({
      gameId: g1.gameId,
      expectedGameRevision: g1.gameRevision,
      targetMoveCount: 2,
    });
    await service.enqueuePostGameReview(g1.gameId, g1.gameRevision + 1, 'pending_before_undo');
    await service.handleGameInvalidation(g1.gameId, 'undo');

    const g1Status = await service.getGameReviewStatus(g1.gameId);
    expect(g1Status.status).toBe('stale');
    expect(g1Status.job?.status).toBe('cancelled');

    const overviewAfterUndo = await service.getOverview();
    expect(overviewAfterUndo.tendency?.gamesAnalyzed).toBe(1);
    expect(overviewAfterUndo.tendency?.gameIds).toEqual([g2.gameId]);

    // Verify FTS finds g2 before deletion via its review head (note: FTS indexes summary/scopeKey/category).
    // Publish or verify game_review head exists for g2, then delete g2.
    expect(await repo.getArtifactHead('game_review', `game:${g2.gameId}`)).not.toBeNull();

    await repo.deleteGame(g2.gameId);
    await service.handleGameInvalidation(g2.gameId, 'deleted');

    expect(await repo.getArtifactHead('game_review', `game:${g2.gameId}`)).toBeNull();
    expect(await repo.getArtifactHead('journal_candidate', `game:${g2.gameId}`)).toBeNull();
    expect(await repo.getArtifactHead('perception_delta', `game:${g2.gameId}`)).toBeNull();

    const ftsAfterDelete = await repo.searchArtifactsFts(g2.gameId, { headsOnly: true });
    expect(ftsAfterDelete.some((a) => a.gameId === g2.gameId && a.category === 'game_review')).toBe(false);

    const overviewAfterDelete = await service.getOverview();
    expect(overviewAfterDelete.tendency?.gamesAnalyzed).toBe(0);
    expect(overviewAfterDelete.tendency?.gameIds).toEqual([]);

    // Player-confirmed journal_entries remain preserved after game deletion.
    const preserved = await repo.getJournalEntry(confirmedJournal.entryId);
    expect(preserved).not.toBeNull();
    expect(preserved?.confirmedByPlayer).toBe(true);
    expect(preserved?.playerNote).toBe('Keep D4 balanced against F6.');
    expect((await service.listJournal({ gameId: g2.gameId })).entries.map((e) => e.entryId)).toEqual([
      confirmedJournal.entryId,
    ]);
  });

  it('supports journal candidate promotion, journal CRUD, and deterministic comprehension exercises with factual claim checks', async () => {
    const { repo, service } = await createMemoryFixture();
    const game = await seedFinishedSyntheticGame(repo, { gameId: 'journal-ex-game' });

    await service.enqueuePostGameReview(game.gameId, game.gameRevision);
    await service.processAllPendingJobs();

    const status = await service.getGameReviewStatus(game.gameId);
    const candidate = status.candidates[0];
    expect(candidate).toBeDefined();

    // Promote candidate -> player journal entry
    const promoted = await service.createJournalEntry({
      gameId: game.gameId,
      moveNo: candidate!.moveNumber,
      candidateId: candidate!.candidateId,
      conceptTags: candidate!.conceptTags,
      boardSnapshot: candidate!.boardSnapshot,
      relevantDialogue: candidate!.relevantDialogue,
      playerNote: 'I rushed C3 instead of checking the seam at E4.',
      mentorReflection: candidate!.suggestedReflection,
      confirmedByPlayer: true,
      theme: 'classic',
      spoilerEligible: false,
    });

    const afterPromote = await service.getGameReviewStatus(game.gameId);
    const updatedCand = afterPromote.candidates.find((c) => c.candidateId === candidate!.candidateId);
    expect(updatedCand?.promotedEntryId).toBe(promoted.entryId);

    // Edit and delete journal entry
    const edited = await service.updateJournalEntry(promoted.entryId, {
      playerNote: 'Verified: E4 connects before F6 pushes.',
    });
    expect(edited.playerNote).toBe('Verified: E4 connects before F6 pushes.');
    expect(await service.deleteJournalEntry(promoted.entryId)).toBe(true);
    expect((await service.listJournal({ gameId: game.gameId })).entries).toHaveLength(0);

    // Generate & evaluate comprehension exercise (deterministic offline)
    const exercise = await service.generateExercise({
      gameId: game.gameId,
      conceptId: 'connection_cut',
      kind: 'explanation',
    });
    expect(exercise).not.toBeNull();
    expect(exercise!.expectedSoundCoords).toContain('E4');

    const soundEval = await service.evaluateExercise({
      exercise: exercise!,
      selectedCoord: 'E4',
      explanationText: 'Maybe E4 protects the cutting seam and connects our stones cleanly.',
    });
    expect(soundEval.soundChoice).toBe(true);
    expect(soundEval.factualErrors).toEqual([]);
    expect(soundEval.uncertaintyAcknowledged).toBe(true);
    expect(soundEval.awardedEvidenceType).toBe('explanation');

    // Re-submitting the same exerciseId does NOT double-award evidence.
    const dupEval = await service.evaluateExercise({
      exercise: exercise!,
      selectedCoord: 'E4',
      explanationText: 'Perhaps E4 protects the cutting seam and connects our stones cleanly.',
    });
    expect(dupEval.awardedEvidenceType).toBeNull();

    // Factual claim check catches illegal/occupied move claims (D4 is already occupied before move 3)
    const bogusEval = await service.evaluateExercise({
      exercise: exercise!,
      selectedCoord: 'D4',
      explanationText: 'Play D4 to capture the white group immediately.',
    });
    expect(bogusEval.soundChoice).toBe(false);
    expect(bogusEval.factualErrors.length).toBeGreaterThan(0);
    expect(bogusEval.awardedEvidenceType).toBeNull();
  });

  it('supports persona memory edit, suppress, restore, delete, and disable across subsequent games', async () => {
    const { repo, service } = await createMemoryFixture();
    const g1 = await seedFinishedSyntheticGame(repo, { gameId: 'mem-game-1' });

    await service.enqueuePostGameReview(g1.gameId, g1.gameRevision);
    await service.processAllPendingJobs();

    const initial = await service.getPersonaMemories('mentor-seventh-peak-master', 'classic', false);
    expect(initial.payload).not.toBeNull();
    expect(initial.payload!.memories.length).toBeGreaterThanOrEqual(2);

    const firstMem = initial.payload!.memories[0]!;
    const secondMem = initial.payload!.memories[1]!;

    // Edit first memory, suppress second memory
    await service.updatePersonaMemory('mentor-seventh-peak-master', {
      theme: 'classic',
      spoilersEnabled: false,
      editMemory: { memoryId: firstMem.memoryId, summary: 'Player edited memory summary.' },
      suppressMemoryId: secondMem.memoryId,
    });

    const afterEdit = await service.getPersonaMemories('mentor-seventh-peak-master', 'classic', false);
    expect(afterEdit.payload!.memories.find((m) => m.memoryId === firstMem.memoryId)).toMatchObject({
      summary: 'Player edited memory summary.',
      editedByPlayer: true,
    });
    expect(afterEdit.payload!.memories.find((m) => m.memoryId === secondMem.memoryId)?.suppressed).toBe(true);

    // Re-running/processing a new game preserves editedByPlayer and suppressed flags
    const g2 = await seedFinishedSyntheticGame(repo, { gameId: 'mem-game-2' });
    await service.enqueuePostGameReview(g2.gameId, g2.gameRevision);
    await service.processAllPendingJobs();

    const afterG2 = await service.getPersonaMemories('mentor-seventh-peak-master', 'classic', false);
    expect(afterG2.payload!.memories.find((m) => m.memoryId === firstMem.memoryId)).toMatchObject({
      summary: 'Player edited memory summary.',
      editedByPlayer: true,
    });
    expect(afterG2.payload!.memories.find((m) => m.memoryId === secondMem.memoryId)?.suppressed).toBe(true);

    // Restore then delete second memory
    await service.updatePersonaMemory('mentor-seventh-peak-master', {
      theme: 'classic',
      spoilersEnabled: false,
      restoreMemoryId: secondMem.memoryId,
    });
    const afterRestore = await service.getPersonaMemories('mentor-seventh-peak-master', 'classic', false);
    expect(afterRestore.payload!.memories.find((m) => m.memoryId === secondMem.memoryId)?.suppressed).toBe(false);

    await service.updatePersonaMemory('mentor-seventh-peak-master', {
      theme: 'classic',
      spoilersEnabled: false,
      deleteMemoryId: secondMem.memoryId,
    });
    const afterDelete = await service.getPersonaMemories('mentor-seventh-peak-master', 'classic', false);
    expect(afterDelete.payload!.memories.some((m) => m.memoryId === secondMem.memoryId)).toBe(false);

    // Disable persona memory -> subsequent games must not add any new memories
    const countBeforeDisable = afterDelete.payload!.memories.length;
    await service.updatePersonaMemory('mentor-seventh-peak-master', {
      theme: 'classic',
      spoilersEnabled: false,
      disabled: true,
    });

    const g3 = await seedFinishedSyntheticGame(repo, { gameId: 'mem-game-3' });
    await service.enqueuePostGameReview(g3.gameId, g3.gameRevision);
    await service.processAllPendingJobs();

    const afterDisableG3 = await service.getPersonaMemories('mentor-seventh-peak-master', 'classic', false);
    expect(afterDisableG3.payload!.disabled).toBe(true);
    expect(afterDisableG3.payload!.memories).toHaveLength(countBeforeDisable);
    expect(afterDisableG3.payload!.memories.some((m) => m.sourceGameId === g3.gameId)).toBe(false);
  });

  it('produces a clean-game journal candidate fallback on smooth wins without turning points or <=0.4 strong moments', async () => {
    const { repo, service } = await createMemoryFixture();
    const smoothGame = await seedFinishedSyntheticGame(repo, {
      gameId: 'clean-win-fallback-game',
      winnerOverride: 'B',
      settings: { theme: 'classic', spoilerSettings: { spoilersEnabled: false } },
      turnSpecs: [
        {
          blackGtp: 'D4',
          whiteGtp: 'F6',
          playerAssessment: {
            moveQuality: 'good',
            scoreLoss: 0.7,
            rootScoreSwing: 0.1,
            topPlayerAlternatives: [
              { gtpCoord: 'C6', winrate: 0.53, scoreLead: 0.9, visits: 40, pv: ['C6', 'F6'] },
            ],
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 4,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: 'Balanced opening corner anchor.',
            },
          },
          aiMessage: 'Solid opening anchor at D4.',
        },
        {
          blackGtp: 'F4',
          whiteGtp: 'D6',
          playerAssessment: {
            moveQuality: 'good',
            scoreLoss: 0.55,
            rootScoreSwing: 0.2,
            topPlayerAlternatives: [
              { gtpCoord: 'F4', winrate: 0.54, scoreLead: 1.0, visits: 45, pv: ['F4', 'D6'] },
            ],
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 4,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: 'Clean side extension keeping both corners steady.',
            },
          },
          aiMessage: 'Cultivation Daoist says F4 seals your Qi.',
        },
      ],
    });

    await service.enqueuePostGameReview(smoothGame.gameId, smoothGame.gameRevision);
    await service.processAllPendingJobs();

    const status = await service.getGameReviewStatus(smoothGame.gameId);
    expect(status.status).toBe('ready');
    expect(status.review?.turningPoints).toHaveLength(0);
    expect(status.review?.strongMoments).toHaveLength(0);
    expect(status.candidates).toHaveLength(2);

    const cand = status.candidates[0]!;
    expect(cand.moveNumber).toBe(3);
    expect(cand.coord).toBe('F4');
    expect(cand.engineEvidence).toContain('Clean game highlight');
    expect(cand.engineEvidence).toContain('loss 0.6');
    expect(cand.suggestedReflection).toContain('Steady game takeaway');
    expect(cand.boardSnapshot).toContain('"boardSize":9');
    expect(textContainsXianxiaTerms(cand.relevantDialogue)).toBe(false);
    expect(textContainsXianxiaTerms(cand.suggestedReflection)).toBe(false);
    expect(cand.suggestedReflection).not.toMatch(/\b[a-z]+_[a-z]+\b/);
    expect(containsSpoilerOrLoreTerms(cand.relevantDialogue, await getCatalog())).toBe(false);

    // Also confirm unevaluated offline-demo turns still fall back cleanly
    const unevaluatedGame = await seedFinishedSyntheticGame(repo, {
      gameId: 'clean-win-unevaluated-game',
      winnerOverride: 'B',
      settings: { theme: 'classic', spoilerSettings: { spoilersEnabled: false } },
      turnSpecs: [
        {
          blackGtp: 'E5',
          whiteGtp: 'D4',
          playerAssessment: {
            moveQuality: null,
            scoreLoss: null,
            unknownReason: 'offline_demo',
            topPlayerAlternatives: [],
          },
          aiMessage: 'A steady opening exchange in the center.',
        },
      ],
    });
    await service.enqueuePostGameReview(unevaluatedGame.gameId, unevaluatedGame.gameRevision);
    await service.processAllPendingJobs();

    const unevalStatus = await service.getGameReviewStatus(unevaluatedGame.gameId);
    expect(unevalStatus.candidates).toHaveLength(1);
    expect(unevalStatus.candidates[0]!.coord).toBe('E5');
    expect(unevalStatus.candidates[0]!.engineEvidence).toContain('Clean game highlight');
  });

  it('produces rich multi-angle journal drafts on losses (turning points + bright spot + Q&A + loss_review) and filters LLM polish safely', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-go-m9-loss-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const dbPath = path.join(dir, 'm9-loss.sqlite');
    const catalog = await getCatalog();
    const repo = new SqliteGameRepository(dbPath);
    await repo.init();
    cleanups.push(() => repo.close());

    const mockOrch = {
      executeStructuredJson: async () => ({
        ok: true as const,
        providerId: 'openai_api',
        model: 'mock-polish',
        latencyMs: 5,
        rawText: '{}',
        data: {
          mentorSummary: 'Focused review of the 9x9 loss.',
          candidateReflections: [
            {
              candidateId: 'cand_loss-rich-game_m3',
              reflection: 'Notice how E4 held the center seam before the corner fight escalated.',
            },
            {
              candidateId: 'cand_loss-rich-game_m1',
              reflection: 'Bad polish mentioning illegal K5 on 9x9 and Cultivation Qi.',
            },
          ],
        },
      }),
    } as unknown as AiOrchestrator;

    const service = new IntelligenceService({
      repo,
      catalog,
      orchestrator: mockOrch,
      autoStartWorker: false,
    });
    cleanups.push(() => service.close());

    // 1. Loss with 2 turning points + 1 strong moment + 1 Q&A highlight -> 4 rich candidates
    const lossRichGame = await seedFinishedSyntheticGame(repo, {
      gameId: 'loss-rich-game',
      winnerOverride: 'W',
      settings: {
        theme: 'classic',
        spoilerSettings: { spoilersEnabled: false },
        aiConfig: { providerId: 'openai_api', model: 'mock-polish', thinkingLevel: null },
      },
      turnSpecs: [
        {
          blackGtp: 'D4',
          whiteGtp: 'F6',
          playerAssessment: {
            moveQuality: 'brilliant',
            scoreLoss: 0,
            rootScoreSwing: 0.9,
            topPlayerAlternatives: [
              { gtpCoord: 'D4', winrate: 0.55, scoreLead: 0.9, visits: 50, pv: ['D4', 'F6'] },
            ],
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 4,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: 'Strong corner-side foundation.',
            },
          },
          recommendationTelemetry: {
            available: true,
            shownAtCommit: false,
            revealedDuringTurn: false,
            countShown: 0,
            moveSource: 'board',
            source: 'live_client',
          },
          aiMessage: 'Cultivation Daoist qi note stays filtered in Classic mode.',
        },
        {
          blackGtp: 'C3',
          whiteGtp: 'E5',
          playerAssessment: {
            moveQuality: 'mistake',
            scoreLoss: 2.6,
            rootScoreSwing: -2.6,
            topPlayerAlternatives: [
              { gtpCoord: 'E4', winrate: 0.56, scoreLead: 1.2, visits: 55, pv: ['E4', 'E5'] },
            ],
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 2,
              isSelfAtari: false,
              adjacentAtariCount: 1,
              isKoCapture: false,
              summary: 'Left cutting point near E4 exposed.',
            },
          },
          aiMessage: 'E4 kept your center connected before stepping down.',
        },
        {
          blackGtp: 'G4',
          whiteGtp: 'D6',
          playerAssessment: {
            moveQuality: 'mistake',
            scoreLoss: 1.8,
            rootScoreSwing: -1.8,
            topPlayerAlternatives: [
              { gtpCoord: 'C5', winrate: 0.51, scoreLead: 0.2, visits: 40, pv: ['C5', 'D6'] },
            ],
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 3,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: 'Allowed White to press the left side uncontested.',
            },
          },
          aiMessage: 'Check C5 before tenukiing.',
        },
        {
          blackGtp: 'E3',
          whiteGtp: 'G5',
          playerAssessment: {
            moveQuality: 'good',
            scoreLoss: 0.5,
            topPlayerAlternatives: [
              { gtpCoord: 'E3', winrate: 0.45, scoreLead: -1.2, visits: 35, pv: ['E3', 'G5'] },
            ],
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 4,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: 'Stayed calm after asking why.',
            },
          },
          playerMessage: 'Did E3 fix my lower shape or was C5 still bigger?',
          aiMessage: 'E3 repaired the lower seam cleanly; try comparing C5 earlier too.',
        },
      ],
    });
    await service.enqueuePostGameReview(lossRichGame.gameId, lossRichGame.gameRevision);
    await service.processAllPendingJobs();

    const lossRichStatus = await service.getGameReviewStatus(lossRichGame.gameId);
    expect(lossRichStatus.candidates).toHaveLength(4);
    expect(lossRichStatus.candidates.some((c) => c.suggestedReflection.includes('Bright spot despite the'))).toBe(true);
    expect(lossRichStatus.candidates.some((c) => c.engineEvidence.includes('Q&A highlight'))).toBe(true);
    // Clean LLM candidate reflection accepted for m3, unsafe K5/Xianxia polish rejected for m1
    const m3 = lossRichStatus.candidates.find((c) => c.moveNumber === 3)!;
    const m1 = lossRichStatus.candidates.find((c) => c.moveNumber === 1)!;
    expect(m3.suggestedReflection).toBe('Notice how E4 held the center seam before the corner fight escalated.');
    expect(m1.suggestedReflection).not.toContain('K5');
    expect(m1.suggestedReflection).toContain('Unassisted');
    for (const c of lossRichStatus.candidates) {
      expect(textContainsXianxiaTerms(c.suggestedReflection)).toBe(false);
      expect(textContainsXianxiaTerms(c.relevantDialogue)).toBe(false);
      expect(c.suggestedReflection).not.toMatch(/\b[a-z]+_[a-z]+\b/);
    }

    // 2. Smooth/unassessed loss with zero turning points -> emits fallback=loss_review
    const smoothLossGame = await seedFinishedSyntheticGame(repo, {
      gameId: 'loss-smooth-fallback-game',
      winnerOverride: 'W',
      settings: { theme: 'classic', spoilerSettings: { spoilersEnabled: false } },
      turnSpecs: [
        {
          blackGtp: 'D4',
          whiteGtp: 'F6',
          playerAssessment: {
            moveQuality: 'good',
            scoreLoss: 0.45,
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 4,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: 'Opening drift on the fourth line.',
            },
          },
          aiMessage: 'Steady opening.',
        },
        {
          blackGtp: 'F4',
          whiteGtp: 'C6',
          playerAssessment: {
            moveQuality: 'good',
            scoreLoss: 0.55,
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 4,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: 'Slightly thin expansion after komi pressure.',
            },
          },
          aiMessage: 'Keep counting territory carefully.',
        },
      ],
    });
    await service.enqueuePostGameReview(smoothLossGame.gameId, smoothLossGame.gameRevision);
    await service.processAllPendingJobs();

    const smoothLossStatus = await service.getGameReviewStatus(smoothLossGame.gameId);
    expect(smoothLossStatus.candidates).toHaveLength(2);
    expect(smoothLossStatus.candidates[0]!.engineEvidence).toContain('Loss review highlight');
    expect(smoothLossStatus.candidates[0]!.suggestedReflection).toContain('Loss takeaway');
    expect(smoothLossStatus.candidates[0]!.suggestedReflection).not.toMatch(/\b[a-z]+_[a-z]+\b/);
  });

  it('preserves Go legality across all dihedral symmetry transforms and validates all NOVEL_POSITIONS across all 10 concepts', async () => {
    expect(NOVEL_POSITIONS.length).toBeGreaterThanOrEqual(12);
    const coveredConcepts = new Set(NOVEL_POSITIONS.map((p) => p.conceptId));
    for (const conceptId of GO_CONCEPT_IDS) {
      expect(coveredConcepts.has(conceptId)).toBe(true);
    }
    const contextualCount = NOVEL_POSITIONS.filter((p) =>
      p.preferredKinds.includes('contextual_mastery'),
    ).length;
    expect(contextualCount).toBeGreaterThanOrEqual(2);

    for (const entry of NOVEL_POSITIONS) {
      const promptText = `${entry.prompt}\n${entry.explanationPrompt}`.toUpperCase();
      for (const secretCoord of [...entry.expectedSoundCoords, ...entry.playableCoords]) {
        const re = new RegExp(`\\b${secretCoord.toUpperCase()}\\b`);
        expect(promptText).not.toMatch(re);
      }

      for (const transform of SYMMETRY_TRANSFORMS) {
        const tRules = transformRules(entry.rules, transform);
        const tMoves = transformMoves(entry.moves, entry.boardSize, transform);
        const tExpected = transformGtpCoords(entry.expectedSoundCoords, entry.boardSize, transform);
        const tPlayable = transformGtpCoords(entry.playableCoords, entry.boardSize, transform);
        expect(tExpected.length).toBe(entry.expectedSoundCoords.length);

        const session = GoGameSession.replayFromPrefix(tRules, tMoves, { targetPhase: 'playing' });
        const turn = session.getCurrentTurn();
        for (const coord of [...tExpected, ...tPlayable]) {
          const check = GoGameSession.replayFromPrefix(tRules, tMoves, { targetPhase: 'playing' }).playGtp(
            turn,
            coord,
          );
          expect(check.ok).toBe(true);
        }
      }
    }

    const koEntry = NOVEL_POSITIONS.find((p) => p.id === 'ko_tactics_active_threat')!;
    for (const threatCoord of koEntry.expectedSoundCoords) {
      const threatSession = GoGameSession.replayFromPrefix(koEntry.rules, koEntry.moves, {
        targetPhase: 'playing',
      });
      const res = threatSession.playGtp('B', threatCoord);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.tacticalFacts.adjacentAtariCount).toBeGreaterThanOrEqual(1);
      }
    }

    // Verify setup stones (initialStones) also transform cleanly
    const handicapRules = createRulesConfig({
      boardSize: 9,
      rulesetPreset: 'chinese',
      initialStones: [{ color: 'B', vertex: gtpToVertex('C3', 9)! }],
    });
    const rotated = transformRules(handicapRules, 'rot90');
    expect(rotated.initialStones[0]!.vertex).toEqual([2, 2]);
    const flipped = transformRules(handicapRules, 'flip_h');
    expect(flipped.initialStones[0]!.vertex).toEqual([6, 6]);
  });

  it('generates all 5 exercise kinds, rotates non-repeating positions, grades quality bands/counterfactuals, and rejects hallucinated LLM feedback', async () => {
    const { repo, service } = await createMemoryFixture();
    const richGame = await seedFinishedSyntheticGame(repo, {
      gameId: 'comp-rich-rotation-game',
      winnerOverride: 'B',
      turnSpecs: [
        {
          blackGtp: 'C3',
          whiteGtp: 'G6',
          playerAssessment: {
            evaluated: true,
            source: 'katago_human_sl',
            winrate: 0.44,
            scoreLead: -1.6,
            scoreLoss: 2.2,
            bestMoveGtp: 'D4',
            bestWinrate: 0.56,
            bestScoreLead: 0.6,
            topPlayerAlternatives: [
              { gtpCoord: 'D4', winrate: 0.56, scoreLead: 0.6, visits: 90, pv: ['D4'] },
              { gtpCoord: 'D6', winrate: 0.51, scoreLead: -0.9, visits: 50, pv: ['D6'] },
            ],
            moveQuality: 'mistake',
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 3,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: 'Opening direction left the wide fourth line open.',
            },
          },
          aiMessage: 'Look at fourth-line direction.',
        },
        {
          blackGtp: 'E3',
          whiteGtp: 'G4',
          playerAssessment: {
            evaluated: true,
            source: 'katago_human_sl',
            winrate: 0.46,
            scoreLead: -1.1,
            scoreLoss: 1.5,
            bestMoveGtp: 'F5',
            bestWinrate: 0.55,
            bestScoreLead: 0.4,
            topPlayerAlternatives: [
              { gtpCoord: 'F5', winrate: 0.55, scoreLead: 0.4, visits: 90, pv: ['F5'] },
              { gtpCoord: 'E5', winrate: 0.5, scoreLead: -1.0, visits: 45, pv: ['E5'] },
            ],
            moveQuality: 'inaccuracy',
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 4,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: 'Lower extension missed central influence.',
            },
          },
          aiMessage: 'Consider influence vs territory.',
        },
      ],
    });
    expect(richGame.phase).toBe('finished');

    const transfer1 = await service.generateExercise({ kind: 'transfer', excludeKeys: [] });
    expect(transfer1?.kind).toBe('transfer');
    expect(transfer1?.origin).toBe('transformed_game');
    expect(transfer1?.symmetryTransform).not.toBe('identity');
    expect(transfer1?.predictionBeforeReveal).toBe(true);

    const key1 = buildExercisePositionKey(transfer1!.sourceGameId, transfer1!.sourceMoveNumber);
    const transfer2 = await service.generateExercise({ kind: 'transfer', excludeKeys: [key1] });
    expect(transfer2).not.toBeNull();
    expect(transfer2?.origin).toBe('transformed_game');
    expect(buildExercisePositionKey(transfer2!.sourceGameId, transfer2!.sourceMoveNumber)).not.toBe(key1);

    const key2 = buildExercisePositionKey(transfer2!.sourceGameId, transfer2!.sourceMoveNumber);
    const transferNovel = await service.generateExercise({
      kind: 'transfer',
      excludeKeys: [key1, key2],
    });
    expect(transferNovel?.origin).toBe('synthetic_corpus');
    expect(transferNovel?.sourceGameId.startsWith('novel:')).toBe(true);

    const recognition = generateComprehensionExercise([richGame], { kind: 'recognition' });
    const explanation = generateComprehensionExercise([richGame], {
      kind: 'explanation',
      excludeKeys: recognition
        ? [buildExercisePositionKey(recognition.sourceGameId, recognition.sourceMoveNumber)]
        : [],
    });
    const discovery = generateComprehensionExercise([richGame], { kind: 'discovery' });
    const contextual = await service.generateExercise({ kind: 'contextual_mastery' });

    expect(recognition?.kind).toBe('recognition');
    expect(explanation?.kind).toBe('explanation');
    expect(discovery?.kind).toBe('discovery');
    expect(discovery?.predictionBeforeReveal).toBe(true);
    expect(discovery?.revealSummary).toBeTruthy();
    expect(discovery?.prompt).not.toContain(richGame.turns[0]!.playerMoveGtp);

    expect(contextual?.kind).toBe('contextual_mastery');
    expect(contextual?.origin).toBe('synthetic_corpus');
    expect(contextual?.predictionBeforeReveal).toBe(true);

    // Selecting contextual_mastery with a specific concept must preserve that conceptId
    const cutContextual = await service.generateExercise({
      conceptId: 'connection_cut',
      kind: 'contextual_mastery',
    });
    expect(cutContextual?.conceptId).toBe('connection_cut');

    // Picking a sound move without substantive reasoning ("I guessed") must NOT earn contextual_mastery
    const tenukiExercise = generateComprehensionExercise([], {
      conceptId: 'initiative_sente',
      kind: 'contextual_mastery',
    })!;
    const guessEval = await evaluateComprehensionResponse({
      exercise: tenukiExercise,
      selectedCoord: 'E6',
      explanationText: 'I guessed.',
    });
    expect(guessEval.soundChoice).toBe(true);
    expect(guessEval.awardedEvidenceType).toBeNull();

    // Grade strong / playable / questionable / illegal + comparedAlternatives + uncertaintyAcknowledged
    const cutExercise = generateComprehensionExercise([], {
      conceptId: 'connection_cut',
      kind: 'transfer',
    })!;
    expect(cutExercise.sourceGameId).toBe('novel:connection_cut_wedge');

    const strongEval = await evaluateComprehensionResponse({
      exercise: cutExercise,
      selectedCoord: 'E6',
      explanationText:
        'E6 cuts cleanly instead of connecting passively at D5; maybe White pushes back, depending on the seam.',
    });
    expect(strongEval.moveQualityBand).toBe('strong');
    expect(strongEval.soundChoice).toBe(true);
    expect(strongEval.comparedAlternatives).toBe(true);
    expect(strongEval.uncertaintyAcknowledged).toBe(true);
    expect(strongEval.revealedContext).toBeTruthy();

    const strongFlatEval = await evaluateComprehensionResponse({
      exercise: cutExercise,
      selectedCoord: 'E6',
      explanationText: 'Cut.',
    });
    expect(strongEval.conceptualAlignment).toBeGreaterThan(strongFlatEval.conceptualAlignment);

    const playableEval = await evaluateComprehensionResponse({
      exercise: cutExercise,
      selectedCoord: 'D5',
      explanationText: 'Connects solidly in good shape rather than wedging immediately.',
    });
    expect(playableEval.moveQualityBand).toBe('playable');
    expect(playableEval.soundChoice).toBe(true);

    const questionableEval = await evaluateComprehensionResponse({
      exercise: cutExercise,
      selectedCoord: 'A1',
      explanationText: 'Corner move.',
    });
    expect(questionableEval.moveQualityBand).toBe('questionable');
    expect(questionableEval.soundChoice).toBe(false);

    const koExercise = generateComprehensionExercise([], {
      conceptId: 'ko_tactics',
      kind: 'transfer',
    })!;
    const illegalKoEval = await evaluateComprehensionResponse({
      exercise: koExercise,
      selectedCoord: 'C2',
      explanationText: 'Recapture the ko immediately.',
    });
    expect(illegalKoEval.moveQualityBand).toBe('illegal');
    expect(illegalKoEval.factualErrors.length).toBeGreaterThan(0);
    expect(illegalKoEval.awardedEvidenceType).toBeNull();

    // Hallucinated LLM feedback contradicting board state must be discarded by verifyBoardClaims
    const hallucinatingOrchestrator = {
      executeStructuredJson: async () => ({
        ok: true as const,
        providerId: 'openai_api',
        model: 'mock-hallucinator',
        latencyMs: 5,
        rawText: '{}',
        data: {
          feedback: 'A1 is occupied by a White stone and D5 is already occupied.',
        },
        leakageWarning: null,
      }),
    } as unknown as AiOrchestrator;

    const guardedEval = await evaluateComprehensionResponse({
      exercise: cutExercise,
      selectedCoord: 'E6',
      explanationText: 'E6 cuts the one-space jump instead of D5.',
      orchestrator: hallucinatingOrchestrator,
      aiConfig: { providerId: 'openai_api', model: 'mock-hallucinator', thinkingLevel: null },
    });
    expect(guardedEval.feedback).not.toContain('A1 is occupied');
    expect(guardedEval.feedback).toContain('Strong choice');
  });

  it('tracks novel:* idempotency, survives real-game delete without inflating distinctGameIds, and gates contextual_mastery', async () => {
    const { repo, service } = await createMemoryFixture();
    const game = await seedFinishedSyntheticGame(repo, {
      gameId: 'comp-inval-real-game',
      winnerOverride: 'B',
      turnSpecs: [
        {
          blackGtp: 'C4',
          whiteGtp: 'G6',
          playerAssessment: {
            evaluated: true,
            source: 'katago_human_sl',
            winrate: 0.45,
            scoreLead: -1.4,
            scoreLoss: 1.8,
            bestMoveGtp: 'D6',
            bestWinrate: 0.55,
            bestScoreLead: 0.4,
            topPlayerAlternatives: [{ gtpCoord: 'D6', winrate: 0.55, scoreLead: 0.4, visits: 90, pv: ['D6'] }],
            moveQuality: 'inaccuracy',
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 4,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: 'Opening direction check.',
            },
          },
          aiMessage: 'Look for wide side direction.',
        },
      ],
    });
    await service.enqueuePostGameReview(game.gameId, game.gameRevision);
    await service.processAllPendingJobs();

    // Generate real-game exercise + novel transfer exercise for opening_direction
    const realEx = await service.generateExercise({
      conceptId: 'opening_direction',
      gameId: game.gameId,
      kind: 'explanation',
    });
    expect(realEx?.sourceGameId).toBe(game.gameId);
    const realEval = await service.evaluateIssuedExercise({
      exerciseId: realEx!.exerciseId,
      selectedCoord: 'D6',
      explanationText: 'D6 keeps open corner and wide side direction better than C4.',
    });
    expect(realEval.awardedEvidenceType).toBe('explanation');

    const novelEx = await service.generateExercise({
      conceptId: 'opening_direction',
      kind: 'transfer',
      excludeKeys: [buildExercisePositionKey(realEx!.sourceGameId, realEx!.sourceMoveNumber)],
    });
    expect(novelEx?.sourceGameId).toBe('novel:opening_direction_wide_side');
    const novelEval1 = await service.evaluateIssuedExercise({
      exerciseId: novelEx!.exerciseId,
      selectedCoord: 'E3',
      explanationText: 'E3 opens the wide bottom side instead of overconcentrating at C5.',
    });
    expect(novelEval1.awardedEvidenceType).toBe('transfer');

    // Re-submitting the same novel exercise is single-award idempotent
    const novelEval2 = await service.evaluateIssuedExercise({
      exerciseId: novelEx!.exerciseId,
      selectedCoord: 'E3',
      explanationText: 'E3 opens the wide bottom side instead of overconcentrating at C5.',
    });
    expect(novelEval2.awardedEvidenceType).toBeNull();

    // Delete the real game and trigger invalidation: real exercise drops, novel:* survives, distinctGameIds is empty
    await repo.deleteGame(game.gameId);
    await service.handleGameInvalidation(game.gameId, 'deleted');

    const overviewAfterDelete = await service.getOverview();
    const openingPayload = overviewAfterDelete.concepts.find(
      (c) => c.conceptId === 'opening_direction',
    );
    expect(openingPayload).toBeDefined();
    expect(openingPayload!.distinctGameIds).toEqual([]);
    expect(openingPayload!.transferEvidenceCount).toBe(1);
    expect(openingPayload!.awardedExercises?.map((a) => a.sourceGameId)).toEqual([
      'novel:opening_direction_wide_side',
    ]);

    // Contextual mastery requires transfer or contextual evidence even with >=3 games & >=6 unassisted sound samples
    let stageAcc: ConceptComprehensionPayload | null = null;
    for (let idx = 1; idx <= 3; idx += 1) {
      stageAcc = reduceConceptComprehension(stageAcc, {
        gameId: `stage-g${idx}`,
        observation: {
          conceptId: 'initiative_sente',
          observations: 2,
          soundCount: 2,
          slipCount: 0,
          unassistedObservations: 2,
          unassistedSoundCount: 2,
          assistedObservations: 0,
          assistedSoundCount: 0,
          exampleMoveNumbers: [3, 5],
        },
        evidenceSnippets: [],
        explanationEvidenceDelta: idx === 1 ? 1 : 0,
      }).next;
    }
    expect(stageAcc!.stage).toBe('transfer');
    const promoted = reduceConceptComprehension(stageAcc, {
      gameId: 'novel:contextual_tenuki_bigger_board',
      observation: {
        conceptId: 'initiative_sente',
        observations: 0,
        soundCount: 0,
        slipCount: 0,
        unassistedObservations: 0,
        unassistedSoundCount: 0,
        assistedObservations: 0,
        assistedSoundCount: 0,
        exampleMoveNumbers: [9],
      },
      evidenceSnippets: [],
      contextualEvidenceDelta: 1,
    }).next;
    expect(promoted.distinctGameIds).toHaveLength(3);
    expect(promoted.contextualEvidenceCount).toBe(1);
    expect(promoted.stage).toBe('contextual_mastery');

    // Overview must never leak Xianxia/lore explanation notes saved under classic concept artifacts
    const leakTestEx = await service.generateExercise({
      conceptId: 'initiative_sente',
      kind: 'contextual_mastery',
    });
    const leakEval = await service.evaluateIssuedExercise({
      exerciseId: leakTestEx!.exerciseId,
      selectedCoord: 'E6',
      explanationText:
        'Tenuki to E6 instead of H3 just like Seventh-Peak Dry Master Dao of Qi cultivation!',
    });
    expect(leakEval.awardedEvidenceType).toBe('contextual_mastery');
    const overviewAfterLeak = await service.getOverview();
    const senteArt = overviewAfterLeak.concepts.find((c) => c.conceptId === 'initiative_sente');
    const latestNote = senteArt?.recentEvidence[senteArt.recentEvidence.length - 1]?.note ?? '';
    expect(textContainsXianxiaTerms(latestNote)).toBe(false);
    expect(containsSpoilerOrLoreTerms(latestNote, (await getCatalog()))).toBe(false);
  });

  it('extracts undoStats cleanly when a game has registered undoneBranches and non-default AI picks', async () => {
    const { repo } = await createMemoryFixture();
    const baseGame = await seedFinishedSyntheticGame(repo, { gameId: 'undo-stats-game' });
    const withUndo: StoredGame = {
      ...baseGame,
      turns: baseGame.turns.map((t, idx) =>
        idx === 0
          ? {
              ...t,
              candidateSelectionTelemetry: {
                shownCandidateIds: ['cand_1', 'cand_2'],
                shownCoords: ['F6', 'C3'],
                shownStyleTags: ['human_sl_sampled', 'engine_strong'],
                defaultCandidateId: 'cand_1',
                defaultCoord: 'F6',
                pickedCandidateId: 'cand_2',
                pickedCoord: 'C3',
                pickedIndex: 1,
                pickedStyleTag: 'engine_strong',
                pickedNonDefault: true,
                pickedStrongCandidate: true,
                avoidedRecentlyUndone: true,
                recentlyUndoneCoords: ['F6'],
                undoContextCount: 1,
                fallbackUsed: false,
              },
            }
          : t,
      ),
      undoneBranches: [
        {
          undoId: 'undo_1',
          undoneAt: '2026-12-25T00:00:00.000Z',
          fromRevision: 4,
          toRevision: 5,
          fromMoveCount: 2,
          toMoveCount: 0,
          undoneMoves: [
            { moveNumber: 1, color: 'B', gtpCoord: 'D4', capturedCount: 0 },
            { moveNumber: 2, color: 'W', gtpCoord: 'F6', capturedCount: 0 },
          ],
          undoneTurns: [
            {
              turnId: 'turn_old_1',
              turnNumber: 1,
              playerColor: 'B',
              playerMoveNumber: 1,
              playerMoveGtp: 'D4',
              playerMessage: 'Try again.',
              playerMoveQuality: 'good',
              playerScoreLoss: 0.2,
              playerTacticalSummary: '4 liberties',
              aiColor: 'W',
              aiMoveNumber: 2,
              aiMoveGtp: 'F6',
              aiTacticalSummary: '4 liberties',
              selectedCandidateId: 'cand_1',
              pickedNonDefault: false,
            },
          ],
          undoneBanter: [],
        },
      ],
    };
    const extracted = extractGameEvidence(withUndo, await getCatalog());
    expect(extracted.undoStats).toEqual({
      undoCount: 1,
      undoneTurnCount: 1,
      nonDefaultAiPickCount: 1,
    });
    expect(extracted.deterministicSummary).toContain('Undo/steering: 1 takeback(s) (1 undone turn(s)), 1 non-default AI pick(s).');
  });

  it('keeps concept classification outcome-independent and free of routine-liberty inflation', () => {
    const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' });
    const makeTurn = (overrides: Partial<TurnRecord>, assessmentOverrides?: Partial<TurnAssessment>): TurnRecord => ({
      turnId: 't1',
      turnNumber: 1,
      requestId: 'r1',
      attemptId: 'a1',
      preTurnGameRevision: 1,
      gameRevision: 2,
      phase: 'complete',
      playerColor: 'B',
      playerMoveNumber: 15,
      playerMoveGtp: 'E5',
      playerMoveSgf: 'ee',
      playerCapturedCount: 0,
      playerMessage: null,
      playerAssessment: makeAssessment(rules, assessmentOverrides),
      aiColor: 'W',
      aiMoveNumber: 16,
      aiMoveGtp: 'D5',
      aiMoveSgf: 'dd',
      aiCapturedCount: 0,
      aiAssessment: null,
      candidateShortlist: [],
      selectedCandidateId: null,
      aiMessage: null,
      aiMood: 'calm',
      aiCoaching: null,
      createdAt: '2026-12-25T00:00:00.000Z',
      updatedAt: '2026-12-25T00:00:00.000Z',
      ...overrides,
    });

    // Routine 4-liberty midgame move must NOT trigger liberties_atari.
    const routine = classifyMoveConcepts({
      boardSize: 9,
      moveNumber: 15,
      turn: makeTurn(
        { playerMoveGtp: 'E5', playerMoveNumber: 15 },
        {
          moveQuality: 'good',
          scoreLoss: 0.1,
          rootScoreSwing: 0,
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 4,
            isSelfAtari: false,
            adjacentAtariCount: 0,
            isKoCapture: false,
            summary: '4 liberties',
          },
        },
      ),
      prevOpponentGtp: 'D5',
    });
    expect(routine).not.toContain('liberties_atari');
    expect(routine).not.toContain('shape_efficiency');
    expect(routine).not.toContain('initiative_sente');

    // Poor move with large swing and no shape/tenuki signal must NOT be biased into shape_efficiency/initiative_sente.
    const plainBlunder = classifyMoveConcepts({
      boardSize: 9,
      moveNumber: 15,
      turn: makeTurn(
        { playerMoveGtp: 'E5', playerMoveNumber: 15 },
        {
          moveQuality: 'blunder',
          scoreLoss: 6.0,
          rootScoreSwing: -6.0,
          topPlayerAlternatives: [{ gtpCoord: 'E6', winrate: 0.7, scoreLead: 4.0, visits: 40, pv: ['E6'] }],
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 4,
            isSelfAtari: false,
            adjacentAtariCount: 0,
            isKoCapture: false,
            summary: '4 liberties',
          },
        },
      ),
      prevOpponentGtp: 'D5',
    });
    expect(plainBlunder).not.toContain('shape_efficiency');
    expect(plainBlunder).not.toContain('initiative_sente');
    expect(plainBlunder).not.toContain('territory_influence');
    expect(plainBlunder).not.toContain('liberties_atari');

    // Geometric tenuki (sound move far from previous opponent move) triggers initiative_sente.
    const soundTenuki = classifyMoveConcepts({
      boardSize: 9,
      moveNumber: 15,
      turn: makeTurn(
        { playerMoveGtp: 'H8', playerMoveNumber: 15 },
        {
          moveQuality: 'good',
          scoreLoss: 0.0,
          rootScoreSwing: 0.1,
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 3,
            isSelfAtari: false,
            adjacentAtariCount: 0,
            isKoCapture: false,
            summary: '3 liberties',
          },
        },
      ),
      prevOpponentGtp: 'B2',
    });
    expect(soundTenuki).toContain('initiative_sente');

    // Local response when top alternative was far away also triggers initiative_sente.
    const missedTenuki = classifyMoveConcepts({
      boardSize: 9,
      moveNumber: 15,
      turn: makeTurn(
        { playerMoveGtp: 'B3', playerMoveNumber: 15 },
        {
          moveQuality: 'inaccuracy',
          scoreLoss: 1.8,
          rootScoreSwing: -1.8,
          topPlayerAlternatives: [{ gtpCoord: 'H8', winrate: 0.7, scoreLead: 3.0, visits: 40, pv: ['H8'] }],
          tacticalFacts: {
            capturedStones: 0,
            placedGroupLiberties: 3,
            isSelfAtari: false,
            adjacentAtariCount: 0,
            isKoCapture: false,
            summary: '3 liberties',
          },
        },
      ),
      prevOpponentGtp: 'B2',
    });
    expect(missedTenuki).toContain('initiative_sente');
  });

  it('reports accurate unassistedGamesCount, human-readable labels, and min sample floors in tendencies', () => {
    const baseReview = (
      gameId: string,
      unassistedTurns: number,
      assistedTurns: number,
      observations: ConceptObservationList,
    ) => ({
      gameId,
      gameRevision: 10,
      boardSize: 9 as const,
      rulesetPreset: 'chinese' as const,
      personaId: 'mentor-seventh-peak-master',
      humanSLProfile: 'rank_18k' as const,
      theme: 'classic' as const,
      terminalReason: 'scored',
      finalResultLabel: 'B+5.5',
      recommendationMetrics: {
        totalTurns: unassistedTurns + assistedTurns,
        evaluatedTurns: unassistedTurns + assistedTurns,
        assistedTurns,
        unassistedTurns,
        unknownTurns: 0,
        explicitAcceptedTurns: 0,
        independentSoundTurns: Math.floor(unassistedTurns / 2),
        avgScoreLossAssisted: assistedTurns > 0 ? 0.5 : null,
        avgScoreLossUnassisted: unassistedTurns > 0 ? 1.5 : null,
      },
      turningPoints: [],
      strongMoments: [],
      conceptObservations: observations,
      mentorSummary: 'Summary',
      llmSynthesized: false,
      modelMeta: null,
      promptVersion: 'm9-pipeline-v1',
    });
    type ConceptObservationList = Parameters<typeof buildTendencyArtifact>[0][number]['conceptObservations'];

    const res = buildTendencyArtifact(
      [
        baseReview('g1', 10, 0, [
          {
            conceptId: 'shape_efficiency',
            observations: 1,
            soundCount: 0,
            slipCount: 1,
            unassistedObservations: 1,
            unassistedSoundCount: 0,
            assistedObservations: 0,
            assistedSoundCount: 0,
            exampleMoveNumbers: [12],
          },
          {
            conceptId: 'initiative_sente',
            observations: 4,
            soundCount: 1,
            slipCount: 3,
            unassistedObservations: 4,
            unassistedSoundCount: 1,
            assistedObservations: 0,
            assistedSoundCount: 0,
            exampleMoveNumbers: [14, 16, 18, 20],
          },
        ]),
        baseReview('g2', 0, 12, []),
      ],
      null,
    ).payload;

    expect(res.unassistedGamesCount).toBe(1);
    expect(res.independentDecisionTrend).toContain('1 of 2 reviewed games');
    expect(res.recurringMistakeConcepts).toEqual(['initiative_sente']);
    expect(res.recurringMistakeConcepts).not.toContain('shape_efficiency');
    expect(res.narrativeSummary).toContain('Initiative (Sente) & Tenuki');
    expect(res.narrativeSummary).not.toContain('initiative_sente');
  });

  it('streamlines post-game Ask chats into analysis without stale status, extra boilerplate LLM calls, or concept double-counting', async () => {
    const capturedPrompts: string[] = [];
    const prevShareEnv = process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
    let llmCalls = 0;
    const fakeOrchestrator = {
      executeStructuredJson: async (args: { readonly prompt: string }) => {
        llmCalls += 1;
        capturedPrompts.push(args.prompt);
        return {
          ok: true as const,
          providerId: 'codex' as const,
          model: 'synthetic-model',
          latencyMs: 5,
          fallbackUsed: false,
          fallbackReason: null,
          data: {
            mentorSummary: args.prompt.includes('Post-game player reflections')
              ? 'Balanced classic game; your note about simplifying once ahead shows practical judgment.'
              : 'Initial classic game review summary.',
            candidateReflections: [
              {
                candidateId: 'cand_postgame-chat-game_postgame',
                reflection: 'Remember to compare urgency before abandoning a group.',
              },
            ],
          },
        };
      },
    } as unknown as AiOrchestrator;

    const { repo, service } = await createMemoryFixture({
      orchestrator: fakeOrchestrator,
      autoStartWorker: false,
      postGameAskDebounceMs: 0,
    });
    const baseGame = await seedFinishedSyntheticGame(repo, {
      gameId: 'postgame-chat-game',
      settings: {
        theme: 'classic',
        aiConfig: { providerId: 'codex', model: 'synthetic-model', thinkingLevel: null },
      },
    });
    // Ensure consent starts OFF to verify reflections are not sent externally without consent.
    delete process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
    try {

    // Initial post-scoring review
    await service.enqueuePostGameReview(baseGame.gameId, baseGame.gameRevision, 'game_finalized');
    await service.processAllPendingJobs();
    expect(llmCalls).toBe(1);

    const initialOverview = await service.getOverview();
    const initialConcepts = new Map(
      initialOverview.concepts.map((c) => [c.conceptId, c.unassistedSamples]),
    );
    const initialReview = await service.getGameReviewStatus(baseGame.gameId);
    expect(initialReview.status).toBe('ready');
    expect(initialReview.reflectionSyncStatus).toBe('synced');
    expect(initialReview.review?.gameplayFingerprint).toBe(computeGameplayFingerprint(baseGame));

    // Issue an exercise anchored to this game before post-game chats
    const ex = await service.generateExercise({
      gameId: baseGame.gameId,
      conceptId: 'connection_cut',
      kind: 'explanation',
      theme: 'classic',
    });
    expect(ex).not.toBeNull();

    // Exchange 1: boilerplate structured review Ask (must NOT trigger redundant LLM call)
    expect(isBoilerplateReviewPrompt('Please give me a structured review of this game: summarize the overall flow.')).toBe(true);
    const afterAsk1 = (await repo.appendAskBanter({
      gameId: baseGame.gameId,
      expectedGameRevision: baseGame.gameRevision,
      requestId: 'ask-boilerplate-1',
      playerSpeakerName: 'Player',
      playerQuestion: 'Please give me a structured review of this game: summarize the overall flow.',
      aiSpeakerName: 'Coach Sato',
      aiMessage: 'Here is a structured review of the match.',
      aiMood: 'calm',
      aiCoaching: null,
      containsReminiscenceLore: false,
      playerContainsReminiscenceLore: false,
      theme: 'classic',
      personaId: baseGame.settings.personaId,
      providerId: 'offline_demo',
      model: null,
    })).game;
    expect(computeGameplayFingerprint(afterAsk1)).toBe(computeGameplayFingerprint(baseGame));

    await service.schedulePostGameDiscussionRefresh(afterAsk1.gameId, afterAsk1.gameRevision, {
      hasSubstantiveReflection: false,
    });
    const statusDuringAsk1 = await service.getGameReviewStatus(baseGame.gameId);
    expect(statusDuringAsk1.status).toBe('ready');
    expect(statusDuringAsk1.reflectionSyncStatus).toBe('updating');
    const listStatusesDuringAsk1 = await service.getReviewStatusesForGames(await repo.listGames());
    expect(listStatusesDuringAsk1.get(baseGame.gameId)).toBe('ready');

    await service.processAllPendingJobs();
    expect(llmCalls).toBe(1); // skipped redundant LLM call on boilerplate Ask!

    // Exchanges 2 & 3: substantive player reflections (coalesce pending job for rev+1 when rev+2 arrives)
    const afterAsk2 = (await repo.appendAskBanter({
      gameId: baseGame.gameId,
      expectedGameRevision: afterAsk1.gameRevision,
      requestId: 'ask-refl-2',
      playerSpeakerName: 'Player',
      playerQuestion: 'I sacrificed near C3 because I wanted to simplify and protect the corner.',
      aiSpeakerName: 'Coach Sato',
      aiMessage: 'Simplifying makes sense once you verify the remaining margin.',
      aiMood: 'calm',
      aiCoaching: null,
      containsReminiscenceLore: false,
      playerContainsReminiscenceLore: false,
      theme: 'classic',
      personaId: baseGame.settings.personaId,
      providerId: 'offline_demo',
      model: null,
    })).game;
    await service.schedulePostGameDiscussionRefresh(afterAsk2.gameId, afterAsk2.gameRevision, {
      hasSubstantiveReflection: true,
    });
    const afterAsk3 = (await repo.appendAskBanter({
      gameId: baseGame.gameId,
      expectedGameRevision: afterAsk2.gameRevision,
      requestId: 'ask-refl-3',
      playerSpeakerName: 'Player',
      playerQuestion: 'Honestly I was guessing the score, and next game I will check urgency first.',
      aiSpeakerName: 'Coach Sato',
      aiMessage: 'Checking urgency before answering locally is a great habit.',
      aiMood: 'calm',
      aiCoaching: null,
      containsReminiscenceLore: false,
      playerContainsReminiscenceLore: false,
      theme: 'classic',
      personaId: baseGame.settings.personaId,
      providerId: 'offline_demo',
      model: null,
    })).game;
    await service.schedulePostGameDiscussionRefresh(afterAsk3.gameId, afterAsk3.gameRevision, {
      hasSubstantiveReflection: true,
    });

    // Superseded pending job for ask2 should be cancelled
    const jobs = await repo.listJobs({ gameId: baseGame.gameId, kind: 'post_game_review' });
    expect(jobs.find((j) => j.gameRev === afterAsk2.gameRevision)?.status).toBe('cancelled');

    // Progress Review must still include this game while reflection sync is pending
    const progDuringSync = await service.generateProgressReview({
      gameIds: [baseGame.gameId],
      theme: 'classic',
      spoilersEnabled: false,
    });
    expect(progDuringSync.gamesCovered).toBe(1);

    // Active exercise must NOT be invalidated by post-game Ask chats
    const evalRes = await service.evaluateIssuedExercise({
      exerciseId: ex!.exerciseId,
      selectedCoord: ex!.candidateOptions?.[0] ?? null,
      explanationText:
        'Check the cutting seam, connect weak stones, and verify adjacent liberties and atari before answering locally.',
    });
    expect(evalRes.exerciseId).toBe(ex!.exerciseId);
    expect(evalRes.awardedEvidenceType).toBe('explanation');

    // Process coalesced reflection job with external sharing DISABLED first -> must NOT send reflection text.
    await service.processAllPendingJobs();
    expect(llmCalls).toBe(1);
    expect(capturedPrompts.some((p) => p.includes('Post-game player reflections'))).toBe(false);

    // Enable external sharing, add one more reflection (ask4), and confirm LLM weaves it cleanly.
    process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM = 'true';
    const afterAsk3WithConsent = (await repo.appendAskBanter({
      gameId: baseGame.gameId,
      expectedGameRevision: afterAsk3.gameRevision,
      requestId: 'ask-refl-3b',
      playerSpeakerName: 'Player',
      playerQuestion: 'I want to practice noticing bigger moves before answering locally.',
      aiSpeakerName: 'Coach Sato',
      aiMessage: 'Good focus for next match.',
      aiMood: 'calm',
      aiCoaching: null,
      containsReminiscenceLore: false,
      playerContainsReminiscenceLore: false,
      theme: 'classic',
      personaId: baseGame.settings.personaId,
      providerId: 'offline_demo',
      model: null,
    })).game;
    await service.schedulePostGameDiscussionRefresh(
      afterAsk3WithConsent.gameId,
      afterAsk3WithConsent.gameRevision,
      { hasSubstantiveReflection: true },
    );
    await service.processAllPendingJobs();
    expect(llmCalls).toBe(2);
    expect(capturedPrompts.some((p) => p.includes('Post-game player reflections'))).toBe(true);

    const updatedStatus = await service.getGameReviewStatus(baseGame.gameId);
    expect(updatedStatus.status).toBe('ready');
    expect(updatedStatus.reflectionSyncStatus).toBe('synced');
    expect(updatedStatus.review?.postGameDiscussion?.exchangeCount).toBe(4);
    expect(updatedStatus.review?.postGameDiscussion?.playerReflections).toHaveLength(3);
    expect(updatedStatus.review?.mentorSummary).toContain('simplifying once ahead');
    expect(
      updatedStatus.candidates.some((c) => c.candidateId === `cand_${baseGame.gameId}_postgame`),
    ).toBe(true);

    // Awarded exercise evidence MUST survive post-game chat refresh AND unrelated game deletion rebuild!
    const otherGame = await seedFinishedSyntheticGame(repo, { gameId: 'unrelated-temp-game' });
    await service.enqueuePostGameReview(otherGame.gameId, otherGame.gameRevision, 'game_finalized');
    await service.processAllPendingJobs();
    const beforeDeleteAward = await service.getOverview();
    const exConceptId = ex!.conceptId;
    const beforeExplCount =
      beforeDeleteAward.concepts.find((c) => c.conceptId === exConceptId)?.explanationEvidenceCount ?? 0;
    expect(beforeExplCount).toBeGreaterThanOrEqual(1);
    await repo.deleteGame(otherGame.gameId);
    await service.handleGameInvalidation(otherGame.gameId, 'deleted');
    const afterDeleteAward = await service.getOverview();
    expect(
      afterDeleteAward.concepts.find((c) => c.conceptId === exConceptId)?.explanationEvidenceCount,
    ).toBe(beforeExplCount);

    // Concept counts MUST NOT double-count after post-game chat refresh
    const afterOverview = afterDeleteAward;
    for (const [conceptId, countBefore] of initialConcepts.entries()) {
      const afterC = afterOverview.concepts.find((c) => c.conceptId === conceptId);
      expect(afterC?.unassistedSamples).toBeGreaterThanOrEqual(countBefore);
    }

    // Persona memories capture the post-game reflection
    const memResp = await service.getPersonaMemories(
      baseGame.settings.personaId,
      'classic',
      false,
    );
    expect(
      memResp.payload?.memories.some((m) => m.memoryId === `mem_${baseGame.gameId}_postgame_reflection`),
    ).toBe(true);

    // Promote post-game candidate, then add one more reflection -> promotedEntryId must be preserved
    const postCand = updatedStatus.candidates.find(
      (c) => c.candidateId === `cand_${baseGame.gameId}_postgame`,
    )!;
    const saved = await service.createJournalEntry({
      gameId: baseGame.gameId,
      moveNo: postCand.moveNumber,
      candidateId: postCand.candidateId,
      conceptTags: postCand.conceptTags,
      playerNote: 'Check urgency before answering locally.',
      confirmedByPlayer: true,
      theme: 'classic',
      spoilerEligible: false,
    });
    const afterAsk4 = (await repo.appendAskBanter({
      gameId: baseGame.gameId,
      expectedGameRevision: afterAsk3WithConsent.gameRevision,
      requestId: 'ask-refl-4',
      playerSpeakerName: 'Player',
      playerQuestion: 'Also want to remember to count territory roughly near the endgame.',
      aiSpeakerName: 'Coach Sato',
      aiMessage: 'Broad ahead/close/behind checks are plenty to start.',
      aiMood: 'calm',
      aiCoaching: null,
      containsReminiscenceLore: false,
      playerContainsReminiscenceLore: false,
      theme: 'classic',
      personaId: baseGame.settings.personaId,
      providerId: 'offline_demo',
      model: null,
    })).game;
    await service.schedulePostGameDiscussionRefresh(afterAsk4.gameId, afterAsk4.gameRevision, {
      hasSubstantiveReflection: true,
    });
    await service.processAllPendingJobs();
    const listAfterAsk4 = await service.listJournal({ gameId: baseGame.gameId, theme: 'classic' });
    expect(
      (listAfterAsk4.candidates ?? []).some((c) => c.candidateId === postCand.candidateId),
    ).toBe(false);
    expect(listAfterAsk4.entries.some((e) => e.entryId === saved.entryId)).toBe(true);

    // Classic/Spoiler projection scrubs Xianxia/lore text inside postGameDiscussion reflections
    const spoilerAsk = (await repo.appendAskBanter({
      gameId: baseGame.gameId,
      expectedGameRevision: afterAsk4.gameRevision,
      requestId: 'ask-lore-5',
      playerSpeakerName: 'Player',
      playerQuestion: 'Seventh-Peak Dry Master reminded me of Dao of Qi cultivation.',
      aiSpeakerName: 'Coach Sato',
      aiMessage: 'Focus on board urgency and liberties.',
      aiMood: 'calm',
      aiCoaching: null,
      containsReminiscenceLore: true,
      playerContainsReminiscenceLore: true,
      theme: 'xianxia',
      personaId: baseGame.settings.personaId,
      providerId: 'offline_demo',
      model: null,
    })).game;
    await service.schedulePostGameDiscussionRefresh(spoilerAsk.gameId, spoilerAsk.gameRevision, {
      hasSubstantiveReflection: true,
    });
    await service.processAllPendingJobs();
    const classicView = await service.getGameReviewStatus(baseGame.gameId, {
      theme: 'classic',
      spoilersEnabled: false,
    });
    for (const r of classicView.review?.postGameDiscussion?.playerReflections ?? []) {
      expect(textContainsXianxiaTerms(r.playerMessage)).toBe(false);
    }

    // Genuine leased-worker interleaving: lease rev N, enqueue rev N+1 while running, complete N, then N+1 runs cleanly.
    const revBeforeRunning = spoilerAsk.gameRevision;
    const askN = (await repo.appendAskBanter({
      gameId: baseGame.gameId,
      expectedGameRevision: revBeforeRunning,
      requestId: 'ask-leased-n',
      playerSpeakerName: 'Player',
      playerQuestion: 'First follow-up while worker is about to run.',
      aiSpeakerName: 'Coach Sato',
      aiMessage: 'Noted first follow-up.',
      aiMood: 'calm',
      aiCoaching: null,
      containsReminiscenceLore: false,
      playerContainsReminiscenceLore: false,
      theme: 'classic',
      personaId: baseGame.settings.personaId,
      providerId: 'offline_demo',
      model: null,
    })).game;
    await service.schedulePostGameDiscussionRefresh(askN.gameId, askN.gameRevision, {
      hasSubstantiveReflection: true,
    });
    const leasedN = await repo.leaseNextJob({ kinds: ['post_game_review'] });
    expect(leasedN?.gameRev).toBe(askN.gameRevision);

    const askN1 = (await repo.appendAskBanter({
      gameId: baseGame.gameId,
      expectedGameRevision: askN.gameRevision,
      requestId: 'ask-leased-n1',
      playerSpeakerName: 'Player',
      playerQuestion: 'Second follow-up arriving while prior job is leased.',
      aiSpeakerName: 'Coach Sato',
      aiMessage: 'Noted second follow-up.',
      aiMood: 'calm',
      aiCoaching: null,
      containsReminiscenceLore: false,
      playerContainsReminiscenceLore: false,
      theme: 'classic',
      personaId: baseGame.settings.personaId,
      providerId: 'offline_demo',
      model: null,
    })).game;
    await service.schedulePostGameDiscussionRefresh(askN1.gameId, askN1.gameRevision, {
      hasSubstantiveReflection: true,
    });
    // Late out-of-order schedule for older rev N must NOT hide or supersede rev N+1.
    await service.schedulePostGameDiscussionRefresh(askN.gameId, askN.gameRevision - 1, {
      hasSubstantiveReflection: true,
    });
    const latestJobCheck = await repo.getLatestJobForGame(baseGame.gameId, 'post_game_review');
    expect(latestJobCheck?.gameRev).toBe(askN1.gameRevision);

    await repo.completeJob(leasedN!.jobId, { leaseToken: leasedN!.leaseToken });
    await service.processAllPendingJobs();
    const afterRunningStatus = await service.getGameReviewStatus(baseGame.gameId);
    expect(afterRunningStatus.status).toBe('ready');
    expect(afterRunningStatus.review?.postGameDiscussion?.latestAskRevision).toBe(
      askN1.gameRevision,
    );

    // Changing gameplay (e.g. modifying a turn's move quality / tacticalFacts / telemetry)
    // changes gameplayFingerprint and cleanly recomputes concepts without double-counting.
    const currentStored = await repo.loadGame(baseGame.gameId);
    const tacticalEdited: StoredGame = {
      ...currentStored,
      turns: currentStored.turns.map((t, i) =>
        i === 0 && t.playerAssessment
          ? {
              ...t,
              playerAssessment: {
                ...t.playerAssessment,
                tacticalFacts: {
                  ...t.playerAssessment.tacticalFacts,
                  summary: 'Updated tiger shape summary.',
                },
              },
            }
          : t,
      ),
    };
    expect(computeGameplayFingerprint(tacticalEdited)).not.toBe(
      computeGameplayFingerprint(currentStored),
    );
    const telemetryEdited: StoredGame = {
      ...currentStored,
      turns: currentStored.turns.map((t, i) =>
        i === 0 && t.recommendationTelemetry
          ? {
              ...t,
              recommendationTelemetry: {
                ...t.recommendationTelemetry,
                matchedShownCoord: true,
                moveSource: 'recommendation_chip',
              },
            }
          : t,
      ),
    };
    expect(computeGameplayFingerprint(telemetryEdited)).not.toBe(
      computeGameplayFingerprint(currentStored),
    );

    const countBeforeChange = (await service.getOverview()).concepts.find(
      (c) => c.conceptId === 'opening_direction',
    )?.unassistedSamples ?? 0;
    const modifiedGame = await repo.saveGame(
      {
        ...currentStored,
        gameRevision: currentStored.gameRevision + 1,
        turns: currentStored.turns.map((t, i) =>
          i === 0 && t.playerAssessment
            ? {
                ...t,
                playerAssessment: {
                  ...t.playerAssessment,
                  moveQuality: 'good',
                  scoreLoss: 0.4,
                },
              }
            : t,
        ),
      },
      currentStored.gameRevision,
    );
    expect(computeGameplayFingerprint(modifiedGame)).not.toBe(
      computeGameplayFingerprint(currentStored),
    );
    const staleStatus = await service.getGameReviewStatus(modifiedGame.gameId);
    expect(staleStatus.status).toBe('stale');
    const staleListStatus = await service.getReviewStatusesForGames(await repo.listGames());
    expect(staleListStatus.get(modifiedGame.gameId)).toBe('stale');
    await service.enqueuePostGameReview(modifiedGame.gameId, modifiedGame.gameRevision, 'catch_up');
    await service.processAllPendingJobs();
    const countAfterChange = (await service.getOverview()).concepts.find(
      (c) => c.conceptId === 'opening_direction',
    )?.unassistedSamples ?? 0;
    expect(countAfterChange).toBe(countBeforeChange);
    } finally {
      if (prevShareEnv === undefined) {
        delete process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
      } else {
        process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM = prevShareEnv;
      }
    }
  });

  it('excludes scoring-phase Ask questions from postGameDiscussion while including post-finalize reflections', async () => {
    const { repo, service } = await createMemoryFixture();
    const baseGame = await seedFinishedSyntheticGame(repo, { gameId: 'scoring-vs-postgame-ask' });
    const withScoringAndPost: StoredGame = {
      ...baseGame,
      revisionCheckpoints: [
        { gameRevision: 1, moveCount: 0, phase: 'playing' },
        { gameRevision: 2, moveCount: baseGame.moves.length, phase: 'scoring' },
        { gameRevision: 4, moveCount: baseGame.moves.length, phase: 'finished' },
      ],
      banterHistory: [
        ...baseGame.banterHistory,
        {
          entryId: 'b_scoring_ask',
          turnNumber: baseGame.turns.length,
          turnId: 'ask_during_scoring',
          gameRevision: 3,
          speakerRole: 'player',
          speakerName: 'Player',
          message: 'Are these two stones dead during scoring?',
          theme: 'classic',
          personaId: baseGame.settings.personaId,
          containsReminiscenceLore: false,
          createdAt: '2026-12-25T00:01:00.000Z',
        },
        {
          entryId: 'b_post_ask',
          turnNumber: baseGame.turns.length,
          turnId: 'ask_after_finish',
          gameRevision: 5,
          speakerRole: 'player',
          speakerName: 'Player',
          message: 'Next time I will check whole-board urgency earlier.',
          theme: 'classic',
          personaId: baseGame.settings.personaId,
          containsReminiscenceLore: false,
          createdAt: '2026-12-25T00:02:00.000Z',
        },
      ],
    };
    const extracted = extractGameEvidence(withScoringAndPost, await getCatalog());
    expect(extracted.postGameDiscussion?.exchangeCount).toBe(1);
    expect(extracted.postGameDiscussion?.playerReflections.map((r) => r.askTurnId)).toEqual([
      'ask_after_finish',
    ]);
    await service.close();
  });

  it('guards terminal pass scoring anomalies from distorting averages or turning into slips', async () => {
    const { repo, service } = await createMemoryFixture();
    const seeded = await seedFinishedSyntheticGame(repo, {
      gameId: 'pass-anomaly-guard',
      turnSpecs: [
        {
          blackGtp: 'E5',
          whiteGtp: 'C3',
          playerAssessment: {
            moveQuality: 'good',
            scoreLoss: 0.2,
            rootScoreSwing: -0.2,
            scoreLeadAfter: 17.8,
          },
          recommendationTelemetry: {
            available: false,
            shownAtCommit: false,
            revealedDuringTurn: false,
            countShown: 0,
            moveSource: 'board',
            source: 'live_client',
          },
        },
        {
          blackGtp: 'G7',
          whiteGtp: 'F7',
          playerAssessment: {
            moveQuality: 'blunder',
            scoreLoss: 9.617,
            rootScoreSwing: -0.16,
            scoreLeadBefore: 17.83,
            scoreLeadAfter: 17.67,
            topPlayerAlternatives: [
              { gtpCoord: 'J9', winrate: 0.99, scoreLead: 17.88, visits: 13, pv: ['J9', 'pass'] },
            ],
          },
          recommendationTelemetry: {
            available: false,
            shownAtCommit: false,
            revealedDuringTurn: false,
            countShown: 0,
            moveSource: 'board',
            source: 'live_client',
          },
        },
      ],
    });
    const baseGame: StoredGame = {
      ...seeded,
      turns: seeded.turns.map((t, idx) =>
        idx === 1 ? { ...t, playerMoveGtp: 'pass', aiMoveGtp: 'pass' } : t,
      ),
    };
    expect(isPassScoringAnomaly(baseGame.turns[1]!)).toBe(true);
    expect(isPassScoringAnomaly(baseGame.turns[0]!)).toBe(false);
    // Midgame pass with -1.4 swing must NOT be relabeled as a scoring anomaly.
    const midgamePass = {
      ...baseGame.turns[1]!,
      playerAssessment: {
        ...baseGame.turns[1]!.playerAssessment!,
        scoreLoss: 3.0,
        rootScoreSwing: -1.4,
      },
    };
    expect(
      isPassScoringAnomaly(midgamePass, { endgamePhaseStart: 10, isLastTurn: false }),
    ).toBe(false);

    // Decided closing pass with massive Tromp-Taylor dead-stone penalty and minor NN noise must only match when enteredScoring=true.
    const decidedClosingPass = {
      ...baseGame.turns[1]!,
      aiMoveGtp: null,
      playerAssessment: {
        ...baseGame.turns[1]!.playerAssessment!,
        winrateBefore: 0.999999999,
        winrateAfter: 0.999999991,
        scoreLoss: 45.212,
        rootScoreSwing: -2.724,
      },
    };
    expect(isPassScoringAnomaly(decidedClosingPass, { isLastTurn: true, enteredScoring: true })).toBe(true);
    expect(isPassScoringAnomaly(decidedClosingPass, { isLastTurn: true, enteredScoring: false })).toBe(false);
    expect(isPassScoringAnomaly(decidedClosingPass, { isLastTurn: true })).toBe(false);
    expect(
      isPassScoringAnomaly(
        {
          ...decidedClosingPass,
          playerAssessment: { ...decidedClosingPass.playerAssessment, winrateAfter: 0.55 },
        },
        { isLastTurn: true, enteredScoring: true },
      ),
    ).toBe(false);

    const extracted = extractGameEvidence(baseGame, await getCatalog());
    expect(extracted.coachingDigest.passAnomalyCount).toBe(1);
    expect(extracted.recommendationMetrics.avgScoreLossUnassisted).toBe(0.18);
    expect(extracted.turningPoints).toHaveLength(0);
    expect(extracted.turnEvidences[1]?.moveQuality).toBe('good');
    expect(extracted.turnEvidences[1]?.scoreLoss).toBe(0.16);
    await service.close();
  });

  it('extracts coachingDigest with phaseArc, urgency clusters, undo hotspots, Classic scrubbing, and human-readable candidate evidence', async () => {
    const { repo, service } = await createMemoryFixture();
    const baseGame = await seedFinishedSyntheticGame(repo, {
      gameId: 'coaching-digest-test',
      settings: { theme: 'classic', spoilerSettings: { spoilersEnabled: false } },
      turnSpecs: [
        {
          blackGtp: 'E5',
          whiteGtp: 'C3',
          playerAssessment: {
            moveQuality: 'good',
            scoreLoss: 0.0,
            rootScoreSwing: 0.5,
            scoreLeadAfter: 12.4,
            topPlayerAlternatives: [{ gtpCoord: 'E5', winrate: 0.7, scoreLead: 12.4, visits: 40, pv: ['E5'] }],
          },
          recommendationTelemetry: {
            available: false,
            shownAtCommit: false,
            revealedDuringTurn: false,
            countShown: 0,
            moveSource: 'board',
            source: 'live_client',
          },
        },
        {
          blackGtp: 'H8',
          whiteGtp: 'G7',
          playerAssessment: {
            moveQuality: 'mistake',
            scoreLoss: 4.5,
            rootScoreSwing: -4.5,
            scoreLeadAfter: 7.9,
            topPlayerAlternatives: [{ gtpCoord: 'D1', winrate: 0.65, scoreLead: 12.4, visits: 40, pv: ['D1'] }],
          },
          recommendationTelemetry: {
            available: false,
            shownAtCommit: false,
            revealedDuringTurn: false,
            countShown: 0,
            moveSource: 'board',
            source: 'live_client',
          },
        },
        {
          blackGtp: 'G8',
          whiteGtp: 'F7',
          playerAssessment: {
            moveQuality: 'mistake',
            scoreLoss: 4.2,
            rootScoreSwing: -4.2,
            scoreLeadAfter: 3.7,
            topPlayerAlternatives: [{ gtpCoord: 'D1', winrate: 0.6, scoreLead: 7.9, visits: 40, pv: ['D1'] }],
          },
          recommendationTelemetry: {
            available: false,
            shownAtCommit: false,
            revealedDuringTurn: false,
            countShown: 0,
            moveSource: 'board',
            source: 'live_client',
          },
        },
      ],
    });
    const withVoicesAndUndos: StoredGame = {
      ...baseGame,
      undoneBranches: [
        {
          undoId: 'u1',
          undoneAt: '2026-12-25T00:00:00.000Z',
          fromRevision: 4,
          toRevision: 3,
          fromMoveCount: 3,
          toMoveCount: 2,
          undoneMoves: [],
          undoneTurns: [],
          undoneBanter: [],
        },
        {
          undoId: 'u2',
          undoneAt: '2026-12-25T00:00:10.000Z',
          fromRevision: 5,
          toRevision: 3,
          fromMoveCount: 3,
          toMoveCount: 2,
          undoneMoves: [],
          undoneTurns: [],
          undoneBanter: [],
        },
      ],
      banterHistory: [
        ...baseGame.banterHistory,
        {
          entryId: 'voice_clean',
          turnNumber: 3,
          turnId: 'ask_v1',
          gameRevision: baseGame.gameRevision,
          speakerRole: 'player',
          speakerName: 'Player',
          message: 'I noticed I missed an urgent move elsewhere on the board twice.',
          theme: 'classic',
          personaId: baseGame.settings.personaId,
          containsReminiscenceLore: false,
          createdAt: '2026-12-25T00:01:00.000Z',
        },
        {
          entryId: 'voice_xianxia',
          turnNumber: 3,
          turnId: 'ask_v2',
          gameRevision: baseGame.gameRevision,
          speakerRole: 'player',
          speakerName: 'Player',
          message: 'My qi foundation dao realm cultivation trembled before the tribulation!',
          theme: 'xianxia',
          personaId: baseGame.settings.personaId,
          containsReminiscenceLore: false,
          createdAt: '2026-12-25T00:01:30.000Z',
        },
      ],
    };

    const extracted = extractGameEvidence(withVoicesAndUndos, await getCatalog());
    const d = extracted.coachingDigest;
    expect(d.peakLead).toEqual({ moveNumber: 1, scoreLead: 12.4 });
    expect(d.urgencyClusterCount).toBe(2);
    expect(d.undoHotspots).toEqual([{ moveNumber: 3, undoCount: 2 }]);
    expect(d.nextGameCue).toBe(
      'Before answering locally, pause and check if another area on the board is more urgent.',
    );
    expect(d.playerVoiceHighlights.some((v) => v.includes('urgent move elsewhere'))).toBe(true);
    expect(d.playerVoiceHighlights.some((v) => v.includes('cultivation'))).toBe(false);
    expect(d.phaseArc.opening.turns + d.phaseArc.middle.turns + d.phaseArc.endgame.turns).toBe(3);

    for (const cand of extracted.journalCandidates) {
      expect(cand.engineEvidence).not.toMatch(
        /post_game_reflection|qa_highlight|fallback=loss_review|fallback=clean_game|scoreLoss=|topAlt=/,
      );
    }
    await service.close();
  });

  it('upgrades outdated reviews via catchUpStaleReviews(preserveLlmSummaries) with zero LLM calls and preserves summaries, promotions, and exercises', async () => {
    let llmCalls = 0;
    const mockOrchestrator = {
      executeStructuredJson: async () => {
        llmCalls += 1;
        return {
          ok: true,
          data: {
            mentorSummary: 'Custom LLM summary from initial run.',
            candidateReflections: [],
          },
          providerId: 'codex',
          model: 'gpt-6.3-astra',
        };
      },
    } as unknown as AiOrchestrator;

    const { repo, service } = await createMemoryFixture({ orchestrator: mockOrchestrator });
    const game = await seedFinishedSyntheticGame(repo, {
      gameId: 'digest-upgrade-preserve',
      settings: {
        aiConfig: { providerId: 'codex', model: 'gpt-6.3-astra', thinkingLevel: null },
      },
    });
    await service.enqueuePostGameReview(game.gameId, game.gameRevision, 'game_finalized');
    await service.processAllPendingJobs();
    expect(llmCalls).toBe(1);

    // Promote first candidate and dismiss nothing; award an exercise under an older fingerprint.
    const initialStatus = await service.getGameReviewStatus(game.gameId);
    const firstCand = initialStatus.candidates[0]!;
    const promotedEntry = await service.createJournalEntry({
      gameId: game.gameId,
      moveNo: firstCand.moveNumber,
      candidateId: firstCand.candidateId,
      conceptTags: firstCand.conceptTags,
      playerNote: 'My saved discovery note.',
      confirmedByPlayer: true,
    });
    const secondCand = initialStatus.candidates[1];
    if (secondCand) {
      await service.dismissJournalCandidate(game.gameId, secondCand.candidateId);
    }

    const ex = await service.generateExercise({
      conceptId: 'connection_cut',
      kind: 'explanation',
    });
    expect(ex).not.toBeNull();
    const evalRes = await service.evaluateIssuedExercise({
      exerciseId: ex!.exerciseId,
      selectedCoord: ex!.candidateOptions?.[0] ?? null,
      explanationText:
        'Connecting keeps the group linked and prevents the opponent from cutting the stones apart into weak shapes.',
    });
    expect(evalRes.awardedEvidenceType).toBe('explanation');

    // Simulate a legacy v2 artifact missing coachingDigest and using an outdated fingerprint.
    const revHead = (await repo.getArtifactHead('game_review', `game:${game.gameId}`))!;
    const revArt = (await repo.getArtifact(revHead.artifactId))!;
    const revPayload = JSON.parse(revArt.payload) as Record<string, unknown>;
    delete revPayload.coachingDigest;
    revPayload.gameplayFingerprint = 'legacy-v2-fp';
    await repo.publishArtifact({
      category: 'game_review',
      scopeKey: `game:${game.gameId}`,
      gameId: game.gameId,
      gameRev: game.gameRevision,
      confidence: revArt.confidence,
      coverage: revArt.coverage,
      modelMeta: revArt.modelMeta,
      theme: revArt.theme,
      spoilerEligible: revArt.spoilerEligible,
      summary: revArt.summary,
      payload: JSON.stringify(revPayload),
      dependencies: [{ sourceGameId: game.gameId, sourceGameRev: game.gameRevision }],
      expectedHeadVersion: revHead.version,
    });

    const enqueued = await service.catchUpStaleReviews({
      maxGames: 10,
      refreshOutdatedExtractors: true,
      preserveLlmSummaries: true,
    });
    expect(enqueued).toBe(1);
    await service.processAllPendingJobs();
    expect(llmCalls).toBe(1);

    const upgraded = await service.getGameReviewStatus(game.gameId);
    expect(upgraded.review?.coachingDigest).toBeDefined();
    expect(upgraded.review?.mentorSummary).toBe('Custom LLM summary from initial run.');
    expect(upgraded.review?.llmSynthesized).toBe(true);
    expect(
      upgraded.candidates.find((c) => c.candidateId === firstCand.candidateId)?.promotedEntryId,
    ).toBe(promotedEntry.entryId);
    if (secondCand) {
      expect(upgraded.candidates.some((c) => c.candidateId === secondCand.candidateId)).toBe(false);
    }
    const connConcept = (await service.getOverview()).concepts.find(
      (c) => c.conceptId === 'connection_cut',
    );
    expect(connConcept?.explanationEvidenceCount ?? 0).toBeGreaterThanOrEqual(1);
    await service.close();
  });

  it('builds longitudinal progress reviews from coachingDigest without raw fallback and respects external-LLM consent', async () => {
    const prevEnv = process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
    let capturedPrompt = '';
    const mockOrchestrator = {
      executeStructuredJson: async (args: { readonly prompt: string }) => {
        capturedPrompt = args.prompt;
        return {
          ok: true,
          data: {
            summary: 'Compact digest synthesis.',
            uncertaintyNote: 'Based on compact precomputed digests.',
          },
          providerId: 'codex',
          model: 'gpt-6.3-astra',
        };
      },
    } as unknown as AiOrchestrator;

    try {
      delete process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
      const { repo, service } = await createMemoryFixture({ orchestrator: mockOrchestrator });
      const g = await seedFinishedSyntheticGame(repo, {
        gameId: 'progress-digest-consent',
        turnSpecs: [
          {
            blackGtp: 'E5',
            whiteGtp: 'C3',
            playerMessage: 'Private reflection phrase about feeling calm without hints today.',
            playerAssessment: { moveQuality: 'good', scoreLoss: 0.0, scoreLeadAfter: 5.5 },
            recommendationTelemetry: {
              available: false,
              shownAtCommit: false,
              revealedDuringTurn: false,
              countShown: 0,
              moveSource: 'board',
              source: 'live_client',
            },
          },
        ],
      });
      await service.enqueuePostGameReview(g.gameId, g.gameRevision, 'game_finalized');
      await service.processAllPendingJobs();

      const resNoConsent = await buildLongitudinalProgressReview({
        repo,
        catalog: await getCatalog(),
        orchestrator: mockOrchestrator,
        aiConfig: { providerId: 'codex', model: 'gpt-6.3-astra', thinkingLevel: null },
        request: { useLlm: true, theme: 'classic', spoilersEnabled: false },
      });
      expect(resNoConsent.retrievalStats.tierUsed).toBe('structured_heads');
      expect(resNoConsent.llmSynthesized).toBe(true);
      expect(capturedPrompt).toContain('Compact game digests:');
      expect(capturedPrompt).toContain('peak=+5.5@M1');
      expect(capturedPrompt).not.toContain('feeling calm without hints today');

      process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM = 'true';
      await buildLongitudinalProgressReview({
        repo,
        catalog: await getCatalog(),
        orchestrator: mockOrchestrator,
        aiConfig: { providerId: 'codex', model: 'gpt-6.3-astra', thinkingLevel: null },
        request: { useLlm: true, theme: 'classic', spoilersEnabled: false },
      });
      expect(capturedPrompt).toContain('feeling calm without hints today');
      await service.close();
    } finally {
      if (prevEnv === undefined) {
        delete process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
      } else {
        process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM = prevEnv;
      }
    }
  });

  it('enforces loopback-only ollama privacy, legacy exercise fingerprint matching, Classic digest masking, and updatedAt ordering', async () => {
    const prevOllama = process.env.OLLAMA_BASE_URL;
    const prevShare = process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
    try {
      delete process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
      process.env.OLLAMA_BASE_URL = 'https://remote-ollama.example.com';
      expect(isPrivateHistorySharingAllowed('ollama_local')).toBe(false);
      process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
      expect(isPrivateHistorySharingAllowed('ollama_local')).toBe(true);
      expect(isPrivateHistorySharingAllowed('codex')).toBe(false);
    } finally {
      if (prevOllama === undefined) delete process.env.OLLAMA_BASE_URL;
      else process.env.OLLAMA_BASE_URL = prevOllama;
      if (prevShare === undefined) delete process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
      else process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM = prevShare;
    }

    const { repo, service } = await createMemoryFixture();
    const older = await seedFinishedSyntheticGame(repo, {
      gameId: 'order-older-classic',
      updatedAt: '2026-12-20T00:00:00.000Z',
      turnSpecs: [
        {
          blackGtp: 'E5',
          whiteGtp: 'C3',
          playerAssessment: { moveQuality: 'good', scoreLoss: 0.1, scoreLeadAfter: 2.0 },
        },
      ],
    });
    const newer = await seedFinishedSyntheticGame(repo, {
      gameId: 'order-newer-xianxia',
      updatedAt: '2026-12-25T00:00:00.000Z',
      settings: { theme: 'xianxia', spoilerSettings: { spoilersEnabled: false } },
      turnSpecs: [
        {
          blackGtp: 'D4',
          whiteGtp: 'F6',
          playerMessage: 'My qi foundation resonated strongly during that fight.',
          playerAssessment: { moveQuality: 'brilliant', scoreLoss: 0.0, scoreLeadAfter: 9.0 },
        },
      ],
    });
    // Legacy v2 fingerprint matches unchanged board, rejects changed board.
    const legacyV2Fp = computeGameplayFingerprint(older, 'm9-extractor-v2');
    expect(matchesExerciseGameplayFingerprint(older, legacyV2Fp)).toBe(true);
    const altered: StoredGame = { ...older, deadStoneVertices: [[0, 0]] };
    expect(matchesExerciseGameplayFingerprint(altered, legacyV2Fp)).toBe(false);

    await service.enqueuePostGameReview(older.gameId, older.gameRevision, 'game_finalized');
    await service.enqueuePostGameReview(newer.gameId, newer.gameRevision, 'game_finalized');
    await service.processAllPendingJobs();

    // Passing older first must still pick newer by updatedAt, and Classic must show clean Go digest facts while masking Xianxia-jargon prose.
    const rev = await buildLongitudinalProgressReview({
      repo,
      catalog: await getCatalog(),
      request: { gameIds: [older.gameId, newer.gameId], theme: 'classic', spoilersEnabled: false },
    });
    expect(rev.summary).not.toMatch(/qi foundation|cultivation/i);
    expect(rev.summary).toContain('Move 1 (D4)');

    // Classic getGameReviewStatus keeps clean deterministic Go summary + highlight/key decision without Xianxia terms.
    const classicNewer = await service.getGameReviewStatus(newer.gameId, {
      theme: 'classic',
      spoilersEnabled: false,
    });
    expect(classicNewer.review?.mentorSummary).toContain('Highlight:');
    expect(classicNewer.review?.mentorSummary).not.toMatch(/qi foundation|cultivation|Seventh-Peak/i);

    // Classic listJournal keeps clean Go notes created in Xianxia and projects curated persona names cleanly.
    const cleanNote = await service.createJournalEntry({
      gameId: newer.gameId,
      moveNo: 1,
      conceptTags: ['initiative_sente'],
      boardSnapshot: '9×9 vs Seventh-Peak Dry Master (20k) · Move #1 (D4)',
      playerNote: 'Pause before answering locally and check urgency elsewhere.',
      confirmedByPlayer: true,
      theme: 'xianxia',
      spoilerEligible: false,
    });
    const classicList = await service.listJournal({ theme: 'classic', spoilersEnabled: false });
    const projectedEntry = classicList.entries.find((e) => e.entryId === cleanNote.entryId);
    expect(projectedEntry).toBeDefined();
    expect(projectedEntry?.boardSnapshot).not.toContain('Seventh-Peak');
    expect(projectedEntry?.boardSnapshot).toContain('Coach Sato');
    expect(projectedEntry?.playerNoteProjected).toBeUndefined();

    // Case-insensitive persona projection prefers the matching persona ID and marks projected player notes read-only.
    const cat = await getCatalog();
    const projCase = projectClassicPersonaNames(
      'Played against old monster of the nine serenities today.',
      cat,
    );
    expect(projCase.toLowerCase()).not.toContain('nine serenities');
    const noteWithPersona = await service.createJournalEntry({
      gameId: newer.gameId,
      moveNo: 1,
      conceptTags: ['initiative_sente'],
      playerNote: 'Beat Seventh-Peak Dry Master without hints.',
      confirmedByPlayer: true,
      theme: 'xianxia',
      spoilerEligible: false,
    });
    const projectedPersonaNote = (await service.listJournal({ theme: 'classic', spoilersEnabled: false })).entries.find(
      (e) => e.entryId === noteWithPersona.entryId,
    );
    expect(projectedPersonaNote?.playerNote).toContain('Coach Sato');
    expect(projectedPersonaNote?.playerNoteProjected).toBe(true);

    // Spoiler-eligible review artifact suppresses playerReflections and voice highlights when spoilers are OFF.
    const revHead = (await repo.getArtifactHead('game_review', `game:${newer.gameId}`))!;
    const revArt = (await repo.getArtifact(revHead.artifactId))!;
    const revPayload = JSON.parse(revArt.payload) as Record<string, unknown>;
    revPayload.postGameDiscussion = {
      exchangeCount: 1,
      playerReflections: [
        {
          askTurnId: 'spoiler_ask_1',
          createdAt: '2026-12-25T00:00:00.000Z',
          playerMessage: 'A plain-wording plot note with no denylist keyword.',
          aiReplyExcerpt: null,
          mentionedCoords: [],
        },
      ],
    };
    await repo.publishArtifact({
      category: 'game_review',
      scopeKey: `game:${newer.gameId}`,
      gameId: newer.gameId,
      gameRev: newer.gameRevision,
      confidence: revArt.confidence,
      coverage: revArt.coverage,
      modelMeta: revArt.modelMeta,
      theme: 'xianxia',
      spoilerEligible: true,
      summary: revArt.summary,
      payload: JSON.stringify(revPayload),
      dependencies: [{ sourceGameId: newer.gameId, sourceGameRev: newer.gameRevision }],
      expectedHeadVersion: revHead.version,
    });
    const blockedSpoilerView = await service.getGameReviewStatus(newer.gameId, {
      theme: 'xianxia',
      spoilersEnabled: false,
    });
    expect(blockedSpoilerView.review?.postGameDiscussion?.playerReflections).toEqual([]);
    expect(blockedSpoilerView.review?.coachingDigest?.playerVoiceHighlights).toEqual([]);
    await service.close();
  });

  it('scopes getPromptContext for Tutor vs partner-isolated Daoist Duel vs null on human_local', async () => {
    const { repo, service } = await createMemoryFixture();
    const partnerA = 'mentor-seventh-peak-master';
    const partnerB = 'opponent-alchemy-grandmaster';

    const gameA = await seedFinishedSyntheticGame(repo, {
      gameId: 'scope-game-a',
      settings: { personaId: partnerA, theme: 'classic', flow: 'duel' },
      turnSpecs: [
        {
          blackGtp: 'E5',
          whiteGtp: 'C3',
          playerMessage: 'Partner A tactical exchange about keeping liberties flexible.',
          playerAssessment: { moveQuality: 'good', scoreLoss: 0.2 },
        },
      ],
    });
    const gameB = await seedFinishedSyntheticGame(repo, {
      gameId: 'scope-game-b',
      settings: { personaId: partnerB, theme: 'classic', flow: 'duel' },
      turnSpecs: [
        {
          blackGtp: 'D4',
          whiteGtp: 'F6',
          playerMessage: 'Partner B private memory token zebra_secret_42.',
          playerAssessment: { moveQuality: 'mistake', scoreLoss: 3.5 },
        },
      ],
    });
    await service.enqueuePostGameReview(gameA.gameId, gameA.gameRevision, 'game_finalized');
    await service.enqueuePostGameReview(gameB.gameId, gameB.gameRevision, 'game_finalized');
    await service.processAllPendingJobs();

    // Confirmed Xianxia-origin clean Go journal note must reach Classic Tutor, NEVER Duel.
    await service.createJournalEntry({
      gameId: gameA.gameId,
      moveNo: 1,
      conceptTags: ['initiative_sente'],
      playerNote: 'Tutor-only habit note: check whole-board urgency before answering locally.',
      confirmedByPlayer: true,
      theme: 'xianxia',
      spoilerEligible: false,
    });

    const tutorGame: StoredGame = {
      ...gameA,
      settings: { ...gameA.settings, flow: 'tutor', opponentMode: 'ai', personaId: partnerA },
    };
    const tutorCtx = await service.getPromptContext(tutorGame, 'urgency liberties', {
      includePrivateNotes: true,
    });
    expect(tutorCtx).not.toBeNull();
    expect(tutorCtx).toContain('Tendencies:');
    expect(tutorCtx).toContain('Concept progress:');
    expect(tutorCtx).toContain('Tutor-only habit note');

    const tutorNoPrivate = await service.getPromptContext(tutorGame, 'urgency liberties', {
      includePrivateNotes: false,
    });
    expect(tutorNoPrivate).not.toBeNull();
    expect(tutorNoPrivate).not.toContain('Tutor-only habit note');
    expect(tutorNoPrivate).not.toContain('Shared persona callbacks:');

    const duelAGame: StoredGame = {
      ...gameA,
      settings: { ...gameA.settings, flow: 'duel', opponentMode: 'ai', personaId: partnerA },
    };
    const duelACtx = await service.getPromptContext(duelAGame, 'zebra_secret_42 liberties', {
      includePrivateNotes: true,
    });
    expect(duelACtx).not.toBeNull();
    expect(duelACtx).not.toContain('Tendencies:');
    expect(duelACtx).not.toContain('Concept progress:');
    expect(duelACtx).not.toContain('Tutor-only habit note');
    expect(duelACtx).not.toContain('zebra_secret_42');
    expect(duelACtx).toContain('Shared persona callbacks:');

    const localGame: StoredGame = {
      ...gameA,
      settings: { ...gameA.settings, opponentMode: 'human_local' },
    };
    expect(await service.getPromptContext(localGame, 'anything', { includePrivateNotes: true })).toBeNull();
    await service.close();
  });

  it('detects geometric shape_efficiency signals independent of move outcome', () => {
    const blank = (): (-1 | 0 | 1)[][] =>
      Array.from({ length: 9 }, () => Array.from({ length: 9 }, () => 0 as const));

    // Empty triangle: B at D5(3,4), E5(4,4), D4(3,5); E4(4,5) empty
    const tri = blank();
    tri[4]![3] = 1;
    tri[4]![4] = 1;
    tri[5]![3] = 1;
    expect(
      detectBoardShapeSignal({
        boardSize: 9,
        signMapAfter: tri,
        gtpCoord: 'D4',
        color: 'B',
        capturedCount: 0,
        inMidgame: false,
      }),
    ).toBe(true);
    // Capture filling a 2x2 block is not flagged as an empty triangle
    expect(
      detectBoardShapeSignal({
        boardSize: 9,
        signMapAfter: tri,
        gtpCoord: 'D4',
        color: 'B',
        capturedCount: 1,
        inMidgame: false,
      }),
    ).toBe(false);

    // Tiger's mouth around interior E5(4,4): B at D5(3,4), F5(5,4), E6(4,3)
    const tiger = blank();
    tiger[4]![3] = 1;
    tiger[4]![5] = 1;
    tiger[3]![4] = 1;
    expect(
      detectBoardShapeSignal({
        boardSize: 9,
        signMapAfter: tiger,
        gtpCoord: 'F5',
        color: 'B',
        capturedCount: 0,
        inMidgame: false,
      }),
    ).toBe(true);

    // Bamboo joint: horizontal 3x2 [B, 0, B] on rows 4 & 5 (cols D,E,F)
    const bamboo = blank();
    bamboo[4]![3] = 1;
    bamboo[4]![5] = 1;
    bamboo[5]![3] = 1;
    bamboo[5]![5] = 1;
    expect(
      detectBoardShapeSignal({
        boardSize: 9,
        signMapAfter: bamboo,
        gtpCoord: 'F4',
        color: 'B',
        capturedCount: 0,
        inMidgame: false,
      }),
    ).toBe(true);

    // Contact hane (midgame): B at E5(4,4) touches W at D5(3,4) with diagonal friendly D4(3,5)
    const hane = blank();
    hane[4]![4] = 1;
    hane[4]![3] = -1;
    hane[5]![3] = 1;
    expect(
      detectBoardShapeSignal({
        boardSize: 9,
        signMapAfter: hane,
        gtpCoord: 'E5',
        color: 'B',
        capturedCount: 0,
        inMidgame: true,
      }),
    ).toBe(true);
    expect(
      detectBoardShapeSignal({
        boardSize: 9,
        signMapAfter: hane,
        gtpCoord: 'E5',
        color: 'B',
        capturedCount: 0,
        inMidgame: false,
      }),
    ).toBe(false);

    // Isolated stone must NOT trigger shape_efficiency
    const solo = blank();
    solo[4]![4] = 1;
    expect(
      detectBoardShapeSignal({
        boardSize: 9,
        signMapAfter: solo,
        gtpCoord: 'E5',
        color: 'B',
        capturedCount: 0,
        inMidgame: true,
      }),
    ).toBe(false);

    expect(
      detectBoardShapeSignal({
        boardSize: 9,
        signMapAfter: solo,
        gtpCoord: 'Z99',
        color: 'B',
        capturedCount: 0,
        inMidgame: true,
      }),
    ).toBe(false);

    // Outcome independence: good vs blunder with identical shape produce identical shape_efficiency tag
    const makeTurn = (moveQuality: 'good' | 'blunder', scoreLoss: number): TurnRecord => ({
      turnId: 't_shape',
      turnNumber: 1,
      requestId: 'r1',
      attemptId: 'a1',
      preTurnGameRevision: 0,
      gameRevision: 1,
      phase: 'complete',
      playerColor: 'B',
      playerMoveNumber: 12,
      playerMoveGtp: 'D4',
      playerMoveSgf: 'df',
      playerCapturedCount: 0,
      playerMessage: null,
      playerAssessment: {
        schemaVersion: 1,
        assessorTier: 'katago_dual',
        engineMode: 'katago_human_sl',
        humanSLProfile: 'rank_18k',
        rules: createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' }),
        komi: 7.5,
        perspective: 'B',
        visits: 40,
        playedMoveVisits: 20,
        winrateBefore: 0.5,
        winrateAfter: 0.5,
        scoreLeadBefore: 0,
        scoreLeadAfter: 0,
        scoreLoss,
        rootScoreSwing: -scoreLoss,
        humanPolicy: 0.2,
        moveQuality,
        unknownReason: null,
        topPlayerAlternatives: [],
        tacticalFacts: {
          capturedStones: 0,
          placedGroupLiberties: 3,
          adjacentAtariCount: 0,
          isSelfAtari: false,
          isKoCapture: false,
          summary: 'Standard move',
        },
      },
      aiColor: 'W',
      aiMoveNumber: 13,
      aiMoveGtp: 'G7',
      aiMoveSgf: 'gc',
      aiCapturedCount: 0,
      aiAssessment: null,
      candidateShortlist: [],
      selectedCandidateId: null,
      aiMessage: 'ok',
      aiMood: 'calm',
      aiCoaching: null,
      providerId: 'offline_demo',
      model: null,
      createdAt: '2026-12-26T00:00:00.000Z',
    });

    expect(
      classifyMoveConcepts({
        boardSize: 9,
        moveNumber: 12,
        turn: makeTurn('good', 0.1),
        signMapAfter: tri,
      }),
    ).toContain('shape_efficiency');
    expect(
      classifyMoveConcepts({
        boardSize: 9,
        moveNumber: 12,
        turn: makeTurn('blunder', 8.0),
        signMapAfter: tri,
      }),
    ).toContain('shape_efficiency');
  });

  it('tracks cross-difficulty provenance, clean grammar, and clean whyChanged strings', () => {
    const first = reduceConceptComprehension(null, {
      gameId: 'game_11111111-1111-1111-1111-111111111111',
      observation: {
        conceptId: 'sacrifice_trade',
        observations: 1,
        soundCount: 1,
        slipCount: 0,
        unassistedObservations: 1,
        unassistedSoundCount: 1,
        assistedObservations: 0,
        assistedSoundCount: 0,
        exampleMoveNumbers: [15],
      },
      evidenceSnippets: [],
      humanSLProfile: 'rank_20k',
      observedAt: '2026-12-20T00:00:00.000Z',
    }).next;

    expect(first.distinctDifficulties).toEqual(['rank_20k']);
    expect(first.unassistedDifficulties).toEqual(['rank_20k']);
    expect(first.firstObservedAt).toBe('2026-12-20T00:00:00.000Z');
    expect(first.lastObservedAt).toBe('2026-12-20T00:00:00.000Z');
    expect(first.qualitativeSummary).toContain('(1 sample)');
    expect(first.qualitativeSummary).not.toContain('1 samples');
    expect(first.whyChanged).not.toMatch(/game_[0-9a-f-]{8,}/i);
    expect(first.whyChanged).not.toContain('sacrifice_trade');

    const second = reduceConceptComprehension(first, {
      gameId: 'game_22222222-2222-2222-2222-222222222222',
      observation: {
        conceptId: 'sacrifice_trade',
        observations: 2,
        soundCount: 2,
        slipCount: 0,
        unassistedObservations: 2,
        unassistedSoundCount: 2,
        assistedObservations: 0,
        assistedSoundCount: 0,
        exampleMoveNumbers: [19, 21],
      },
      evidenceSnippets: [],
      humanSLProfile: 'rank_18k',
      observedAt: '2026-12-25T00:00:00.000Z',
    }).next;

    expect(second.distinctDifficulties).toEqual(['rank_18k', 'rank_20k']);
    expect(second.unassistedDifficulties).toEqual(['rank_18k', 'rank_20k']);
    expect(second.firstObservedAt).toBe('2026-12-20T00:00:00.000Z');
    expect(second.lastObservedAt).toBe('2026-12-25T00:00:00.000Z');
    expect(second.qualitativeSummary).toContain('2 strength tiers');
    expect(second.qualitativeSummary).toContain('3 samples');
    expect(second.stage).toBe('discovery');
    expect(second.whyChanged).not.toMatch(/game_[0-9a-f-]{8,}/i);

    const explanationOnly = reduceConceptComprehension(null, {
      gameId: 'game_33333333-3333-3333-3333-333333333333',
      observation: {
        conceptId: 'connection_cut',
        observations: 2,
        soundCount: 2,
        slipCount: 0,
        unassistedObservations: 2,
        unassistedSoundCount: 2,
        assistedObservations: 0,
        assistedSoundCount: 0,
        exampleMoveNumbers: [9, 11],
      },
      evidenceSnippets: [],
      humanSLProfile: 'rank_20k',
      observedAt: '2026-12-25T00:00:00.000Z',
    }).next;
    expect(explanationOnly.stage).toBe('explanation');
    expect(explanationOnly.qualitativeSummary).toContain(
      'add an optional reflection to verify your reasoning.',
    );

    // Out-of-order older game must NOT evict newer recentEvidence, and per-turn difficulty overrides settings rank.
    const newer = reduceConceptComprehension(null, {
      gameId: 'game_44444444-4444-4444-4444-444444444444',
      observation: {
        conceptId: 'liberties_atari',
        observations: 2,
        soundCount: 2,
        slipCount: 0,
        unassistedObservations: 2,
        unassistedSoundCount: 2,
        assistedObservations: 0,
        assistedSoundCount: 0,
        exampleMoveNumbers: [10, 12],
      },
      evidenceSnippets: Array.from({ length: 8 }, (_, idx) => ({
        gameId: 'game_44444444-4444-4444-4444-444444444444',
        moveNumber: 10 + idx,
        coord: 'D4',
        assisted: false,
        evaluated: true,
        sound: true,
        kind: 'play' as const,
        note: `new-${idx}`,
      })),
      distinctDifficulties: ['rank_15k', 'rank_18k'],
      unassistedDifficulties: ['rank_15k'],
      observedAt: '2026-12-26T00:00:00.000Z',
    }).next;
    expect(newer.distinctDifficulties).toEqual(['rank_15k', 'rank_18k']);
    expect(newer.unassistedDifficulties).toEqual(['rank_15k']);

    const afterOlder = reduceConceptComprehension(newer, {
      gameId: 'game_55555555-5555-5555-5555-555555555555',
      observation: {
        conceptId: 'liberties_atari',
        observations: 1,
        soundCount: 0,
        slipCount: 1,
        unassistedObservations: 1,
        unassistedSoundCount: 0,
        assistedObservations: 0,
        assistedSoundCount: 0,
        exampleMoveNumbers: [5],
      },
      evidenceSnippets: [
        {
          gameId: 'game_55555555-5555-5555-5555-555555555555',
          moveNumber: 5,
          coord: 'E5',
          assisted: false,
          evaluated: true,
          sound: false,
          kind: 'play',
          note: 'old-late-review',
        },
      ],
      distinctDifficulties: ['rank_20k'],
      unassistedDifficulties: ['rank_20k'],
      observedAt: '2026-12-01T00:00:00.000Z',
    }).next;
    expect(afterOlder.recentEvidence.map((e) => e.note)).not.toContain('old-late-review');
    expect(afterOlder.recentEvidence[7]?.note).toBe('new-7');
    expect(afterOlder.firstObservedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(afterOlder.lastObservedAt).toBe('2026-12-26T00:00:00.000Z');
    expect(afterOlder.distinctDifficulties).toEqual(['rank_15k', 'rank_18k', 'rank_20k']);
    expect(afterOlder.unassistedDifficulties).toEqual(['rank_15k', 'rank_20k']);
  });

  it('sorts recognition options, skips pass anomalies, tailors prompts, and stratifies >8 games', async () => {
    const { repo, service } = await createMemoryFixture();

    // Create 10 finished games across 3 strength tiers so >8 stratification is exercised.
    const profiles = ['rank_20k', 'rank_18k', 'rank_15k'] as const;
    let earliestGameId = '';
    for (let i = 0; i < 10; i += 1) {
      const profile = profiles[i % profiles.length]!;
      const g = await seedFinishedSyntheticGame(repo, {
        gameId: `strat-game-${i}`,
        updatedAt: `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
        settings: { theme: 'classic', humanSLProfile: profile },
        turnSpecs: [
          {
            blackGtp: i === 0 ? 'G7' : 'D4',
            whiteGtp: 'F6',
            playerAssessment: {
              moveQuality: i === 0 ? 'blunder' : 'good',
              scoreLoss: i === 0 ? 12 : 0.3,
              topPlayerAlternatives: [
                { gtpCoord: 'E5', winrate: 0.6, scoreLead: 3.0, visits: 40, pv: ['E5'] },
                { gtpCoord: 'C5', winrate: 0.58, scoreLead: 2.5, visits: 30, pv: ['C5'] },
                { gtpCoord: 'G3', winrate: 0.5, scoreLead: 0.5, visits: 20, pv: ['G3'] },
              ],
            },
          },
        ],
      });
      if (i === 0) earliestGameId = g.gameId;
    }

    // Earliest game (rank_20k, outside newest-8 slice) has the highest-swing move and must be reachable.
    const stratifiedEx = await service.generateExercise({
      conceptId: 'opening_direction',
      kind: 'recognition',
    });
    expect(stratifiedEx).not.toBeNull();
    expect(stratifiedEx!.sourceGameId).toBe(earliestGameId);
    const opts = stratifiedEx!.candidateOptions ?? [];
    expect(opts.length).toBeGreaterThanOrEqual(2);
    expect(opts).toEqual([...opts].sort((a, b) => a.localeCompare(b)));
    expect(stratifiedEx!.explanationPrompt).toContain('open corner or wide side');

    // Pass scoring anomaly turn must never be selected for an exercise.
    const passGame = await seedFinishedSyntheticGame(repo, {
      gameId: 'pass-anom-ex-game',
      updatedAt: '2026-12-20T00:00:00.000Z',
      settings: { theme: 'classic', humanSLProfile: 'rank_20k' },
      turnSpecs: [
        {
          blackGtp: 'D4',
          whiteGtp: 'F6',
          playerAssessment: { moveQuality: 'good', scoreLoss: 0.1 },
        },
      ],
    });
    const lastTurn = passGame.turns[passGame.turns.length - 1]!;
    const mutatedPassGame: StoredGame = {
      ...passGame,
      turns: [
        ...passGame.turns.slice(0, -1),
        {
          ...lastTurn,
          playerMoveGtp: 'pass',
          playerAssessment: {
            ...lastTurn.playerAssessment!,
            scoreLoss: 9.6,
            rootScoreSwing: -0.15,
            moveQuality: 'blunder',
            topPlayerAlternatives: [
              { gtpCoord: 'E5', winrate: 0.6, scoreLead: 10.0, visits: 40, pv: ['E5'] },
            ],
          },
        },
      ],
    };
    const passEx = generateComprehensionExercise([mutatedPassGame], {
      gameId: passGame.gameId,
      conceptId: 'endgame_counting',
      kind: 'explanation',
    });
    // Must fall back to novel corpus instead of using the anomalous pass turn.
    if (passEx) {
      expect(passEx.sourceGameId.startsWith('novel:')).toBe(true);
    }

    await service.close();
  });

  it('gates optional exercise LLM feedback behind private history sharing consent', async () => {
    const prevFlag = process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
    let llmCalls = 0;
    const fakeOrchestrator = {
      async executeStructuredJson() {
        llmCalls += 1;
        return {
          ok: true as const,
          providerId: 'codex' as const,
          model: 'test-model',
          data: { feedback: 'Clear reasoning about the cutting seam and liberties.' },
        };
      },
    } as unknown as AiOrchestrator;

    const ex = generateComprehensionExercise([], {
      conceptId: 'initiative_sente',
      kind: 'contextual_mastery',
      theme: 'classic',
    });
    expect(ex).not.toBeNull();

    try {
      delete process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
      await evaluateComprehensionResponse({
        exercise: ex!,
        selectedCoord: 'E6',
        explanationText: 'Tenuki to E6 instead of H3 keeps initiative on the wide board.',
        orchestrator: fakeOrchestrator,
        aiConfig: { providerId: 'codex', model: null, thinkingLevel: null },
        theme: 'classic',
      });
      expect(llmCalls).toBe(0);

      process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM = 'true';
      await evaluateComprehensionResponse({
        exercise: ex!,
        selectedCoord: 'E6',
        explanationText: 'Tenuki to E6 instead of H3 keeps initiative on the wide board.',
        orchestrator: fakeOrchestrator,
        aiConfig: { providerId: 'codex', model: null, thinkingLevel: null },
        theme: 'classic',
      });
      expect(llmCalls).toBe(1);
    } finally {
      if (prevFlag === undefined) {
        delete process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM;
      } else {
        process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM = prevFlag;
      }
    }
  });

  it('prunes superseded auto-generated persona memories while preserving edits, suppressions, and tombstones', () => {
    const scope = { personaId: 'mentor-seventh-peak-master', theme: 'xianxia' as const, spoilerEligible: false };
    const initial = reducePersonaMemories(
      null,
      {
        gameId: 'game_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        personaDisplayName: 'Seventh-Peak Dry Master',
        moments: [
          {
            memoryId: 'mem_g1_old_ms',
            sourceGameId: 'game_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            moveNumber: 1,
            kind: 'milestone',
            factVsFiction: 'grounded_event',
            summary: 'Old opening milestone.',
            createdAt: '2026-12-20T00:00:00.000Z',
          },
          {
            memoryId: 'mem_g1_edited',
            sourceGameId: 'game_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            moveNumber: 5,
            kind: 'turning_point',
            factVsFiction: 'grounded_event',
            summary: 'Player-edited note.',
            editedByPlayer: true,
            createdAt: '2026-12-20T00:01:00.000Z',
          },
          {
            memoryId: 'mem_g1_supp',
            sourceGameId: 'game_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            moveNumber: 9,
            kind: 'question',
            factVsFiction: 'grounded_event',
            summary: 'Suppressed question.',
            suppressed: true,
            createdAt: '2026-12-20T00:02:00.000Z',
          },
        ],
      },
      scope,
    );
    expect(initial.changed).toBe(true);
    expect(initial.whyChanged).not.toMatch(/game_[0-9a-f-]{8,}/i);
    expect(initial.whyChanged).not.toContain('mentor-seventh-peak-master');

    const withLastSurfaced = {
      ...initial.next,
      suppressedMemoryIds: ['mem_g1_supp'],
      deletedMemoryIds: ['mem_g1_deleted'],
      lastSurfacedMemoryIds: ['mem_g1_old_ms', 'mem_g1_edited'],
    };

    const reextracted = reducePersonaMemories(
      withLastSurfaced,
      {
        gameId: 'game_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        personaDisplayName: 'Seventh-Peak Dry Master',
        moments: [
          {
            memoryId: 'mem_g1_new_ms',
            sourceGameId: 'game_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            moveNumber: 19,
            kind: 'milestone',
            factVsFiction: 'grounded_event',
            summary: 'New sharper milestone at move 19.',
            createdAt: '2026-12-20T00:03:00.000Z',
          },
          {
            memoryId: 'mem_g1_deleted',
            sourceGameId: 'game_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            moveNumber: 21,
            kind: 'milestone',
            factVsFiction: 'grounded_event',
            summary: 'Deleted item must stay deleted.',
            createdAt: '2026-12-20T00:04:00.000Z',
          },
        ],
      },
      scope,
    );
    const ids = reextracted.next.memories.map((m) => m.memoryId);
    expect(ids).toContain('mem_g1_new_ms');
    expect(ids).toContain('mem_g1_edited');
    expect(ids).toContain('mem_g1_supp');
    expect(ids).not.toContain('mem_g1_old_ms');
    expect(ids).not.toContain('mem_g1_deleted');
    expect(reextracted.next.lastSurfacedMemoryIds).toEqual(['mem_g1_edited']);
    expect(reextracted.whyChanged).not.toMatch(/game_[0-9a-f-]{8,}/i);
  });

  it('selects persona memories by topic relevance, rotation freshness, and diversity', () => {
    const picked = selectMemoriesForPrompt(
      {
        personaId: 'mentor-seventh-peak-master',
        theme: 'classic',
        spoilerEligible: false,
        disabled: false,
        relationshipSummary: 'Test',
        lastSurfacedMemoryIds: ['m_old_surfaced'],
        memories: [
          {
            memoryId: 'm_old_surfaced',
            sourceGameId: 'g1',
            moveNumber: 5,
            kind: 'turning_point',
            factVsFiction: 'grounded_event',
            summary: 'Discussed ladder reading in corner.',
            createdAt: '2026-12-01T00:00:00.000Z',
          },
          {
            memoryId: 'm_ko_topic',
            sourceGameId: 'g2',
            moveNumber: 15,
            kind: 'question',
            factVsFiction: 'grounded_event',
            summary: 'Player asked about ko threats on the top side.',
            createdAt: '2026-12-02T00:00:00.000Z',
          },
          {
            memoryId: 'm_ms_same_g2',
            sourceGameId: 'g2',
            moveNumber: 20,
            kind: 'milestone',
            factVsFiction: 'grounded_event',
            summary: 'Clean move in g2.',
            createdAt: '2026-12-03T00:00:00.000Z',
          },
          {
            memoryId: 'm_callback_g3',
            sourceGameId: 'g3',
            moveNumber: 30,
            kind: 'banter_callback',
            factVsFiction: 'grounded_event',
            summary: 'Shared laugh after saving the central stones.',
            createdAt: '2026-12-04T00:00:00.000Z',
          },
        ],
      },
      2,
      'How should I find a ko threat?',
    );
    expect(picked.memoryIds[0]).toBe('m_ko_topic');
    expect(picked.memoryIds[1]).toBe('m_callback_g3');
    expect(picked.memoryIds).not.toContain('m_old_surfaced');

    // Word boundary check: "cut" must NOT match "cute", and two Han characters must not override rotation.
    const cjkAndBoundary = selectMemoriesForPrompt(
      {
        personaId: 'mentor-seventh-peak-master',
        theme: 'xianxia',
        spoilerEligible: false,
        disabled: false,
        relationshipSummary: 'Test',
        lastSurfacedMemoryIds: ['m_cjk_old'],
        memories: [
          {
            memoryId: 'm_cjk_old',
            sourceGameId: 'g1',
            moveNumber: 1,
            kind: 'turning_point',
            factVsFiction: 'grounded_event',
            summary: '討論死亡與生活以及cute石形。',
            createdAt: '2026-12-01T00:00:00.000Z',
          },
          {
            memoryId: 'm_fresh',
            sourceGameId: 'g2',
            moveNumber: 2,
            kind: 'milestone',
            factVsFiction: 'grounded_event',
            summary: 'Quiet clean move on the side.',
            createdAt: '2026-12-02T00:00:00.000Z',
          },
        ],
      },
      1,
      '死活 cut',
    );
    expect(cjkAndBoundary.memoryIds).toEqual(['m_fresh']);

    // 24-item cap must NEVER evict player-edited or suppressed items.
    const capScope = { personaId: 'mentor-seventh-peak-master', theme: 'classic' as const, spoilerEligible: false };
    const many = Array.from({ length: 26 }, (_, idx) => ({
      memoryId: `mem_auto_${idx}`,
      sourceGameId: `g_${idx}`,
      moveNumber: 1,
      kind: 'milestone' as const,
      factVsFiction: 'grounded_event' as const,
      summary: `Auto memory ${idx}`,
      createdAt: `2026-12-${String(Math.min(28, idx + 1)).padStart(2, '0')}T00:${String(idx).padStart(2, '0')}:00.000Z`,
    }));
    const capped = reducePersonaMemories(
      {
        personaId: capScope.personaId,
        theme: 'classic',
        spoilerEligible: false,
        disabled: false,
        relationshipSummary: 'Test',
        lastSurfacedMemoryIds: [],
        memories: [
          {
            memoryId: 'mem_old_edit',
            sourceGameId: 'g_old',
            moveNumber: 1,
            kind: 'turning_point',
            factVsFiction: 'grounded_event',
            summary: 'Keep my edit forever.',
            editedByPlayer: true,
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            memoryId: 'mem_old_supp',
            sourceGameId: 'g_old2',
            moveNumber: 2,
            kind: 'question',
            factVsFiction: 'grounded_event',
            summary: 'Keep restorable suppression.',
            suppressed: true,
            createdAt: '2026-01-02T00:00:00.000Z',
          },
        ],
        suppressedMemoryIds: ['mem_old_supp'],
      },
      { gameId: 'g_batch', personaDisplayName: 'Coach Sato', moments: many },
      capScope,
    );
    const cappedIds = capped.next.memories.map((m) => m.memoryId);
    expect(cappedIds).toContain('mem_old_edit');
    expect(cappedIds).toContain('mem_old_supp');
    expect(capped.next.memories).toHaveLength(24);
  });

  it('uses display names and prunes stale lastSurfacedMemoryIds on memory mutation and invalidation', async () => {
    const scope = { personaId: 'mentor-seventh-peak-master', theme: 'classic' as const, spoilerEligible: false };
    const mutated = applyPersonaMemoryMutation(
      {
        personaId: scope.personaId,
        theme: scope.theme,
        spoilerEligible: false,
        disabled: false,
        relationshipSummary: '1 active memory item',
        lastSurfacedMemoryIds: ['m1', 'm2'],
        memories: [
          {
            memoryId: 'm1',
            sourceGameId: 'g1',
            moveNumber: 1,
            kind: 'milestone',
            factVsFiction: 'grounded_event',
            summary: 'First stone.',
            createdAt: '2026-12-01T00:00:00.000Z',
          },
          {
            memoryId: 'm2',
            sourceGameId: 'g1',
            moveNumber: 5,
            kind: 'turning_point',
            factVsFiction: 'grounded_event',
            summary: 'Turning point.',
            createdAt: '2026-12-02T00:00:00.000Z',
          },
        ],
      },
      scope,
      { suppressMemoryId: 'm1' },
      'Coach Sato',
    );
    expect(mutated.relationshipSummary).toContain('Coach Sato');
    expect(mutated.relationshipSummary).not.toContain('mentor-seventh-peak-master');
    expect(mutated.lastSurfacedMemoryIds).toEqual(['m2']);

    const { repo, service } = await createMemoryFixture();
    const g1 = await seedFinishedSyntheticGame(repo, {
      gameId: 'inv-mem-g1',
      settings: { personaId: 'mentor-seventh-peak-master', theme: 'classic' },
    });
    await service.enqueuePostGameReview(g1.gameId, g1.gameRevision, 'game_finalized');
    await service.processAllPendingJobs();
    await repo.deleteGame(g1.gameId);
    await service.handleGameInvalidation(g1.gameId, 'deleted');
    const afterDel = await service.getPersonaMemories('mentor-seventh-peak-master', 'classic', false);
    expect(afterDel.payload?.memories).toEqual([]);
    expect(afterDel.payload?.lastSurfacedMemoryIds).toEqual([]);
    expect(afterDel.payload?.relationshipSummary).not.toContain('mentor-seventh-peak-master');
    await service.close();
  });

  it('schedules journal_updated backups on CRUD, rejects empty note updates, projects Classic role names, and CAS-retries promotions', async () => {
    const repo = new SqliteGameRepository(':memory:');
    await repo.init();
    const catalog = await getCatalog();
    const triggers: string[] = [];
    const fakeBackup = {
      scheduleBackup(trigger: string) {
        triggers.push(trigger);
      },
    } as unknown as import('../src/backup/backup-service.js').BackupService;

    const service = new IntelligenceService({ repo, catalog, backupService: fakeBackup });

    // Seed a game with Big Senior Sister (mentor vs opponent share display names across roles).
    const mentorGame = await seedFinishedSyntheticGame(repo, {
      gameId: 'jrn-role-game',
      settings: { personaId: 'mentor-big-senior-sister', theme: 'xianxia' },
    });
    await service.enqueuePostGameReview(mentorGame.gameId, mentorGame.gameRevision, 'game_finalized');
    await service.processAllPendingJobs();

    // CRUD triggers backup + empty note update rejected
    const created = await service.createJournalEntry({
      gameId: mentorGame.gameId,
      moveNo: 1,
      conceptTags: ['opening_direction'],
      playerNote: 'Big Senior Sister pointed out the wide corner.',
      confirmedByPlayer: true,
      theme: 'xianxia',
      spoilerEligible: false,
    });
    expect(triggers).toEqual(['journal_updated']);

    await expect(service.updateJournalEntry(created.entryId, { playerNote: '   ' })).rejects.toThrow(
      /non-empty/i,
    );
    await service.updateJournalEntry(created.entryId, {
      conceptTags: ['opening_direction', 'initiative_sente'],
    });
    expect(triggers).toEqual(['journal_updated', 'journal_updated']);

    // Classic listJournal projects persona names using preferredPersonaId from the linked game
    const classicList = await service.listJournal({ theme: 'classic', spoilersEnabled: false });
    const projected = classicList.entries.find((e) => e.entryId === created.entryId);
    expect(projected).toBeDefined();
    expect(projected!.playerNote).not.toContain('Big Senior Sister');
    expect(projected!.playerNoteProjected).toBe(true);

    // Promote first candidate while a sibling candidate was concurrently dismissed on the head
    const status = await service.getGameReviewStatus(mentorGame.gameId);
    const cands = status.candidates;
    if (cands.length >= 2) {
      await service.dismissJournalCandidate(mentorGame.gameId, cands[1]!.candidateId);
      const origPublish = repo.publishArtifact.bind(repo);
      let injectedConflict = false;
      repo.publishArtifact = async (input) => {
        if (!injectedConflict && input.category === 'journal_candidate' && input.expectedHeadVersion !== undefined) {
          injectedConflict = true;
          const head = await repo.getArtifactHead('journal_candidate', `game:${mentorGame.gameId}`);
          const art = head ? await repo.getArtifact(head.artifactId) : null;
          if (head && art) {
            await origPublish({
              category: 'journal_candidate',
              scopeKey: `game:${mentorGame.gameId}`,
              gameId: mentorGame.gameId,
              gameRev: art.gameRev,
              theme: art.theme,
              spoilerEligible: art.spoilerEligible,
              modelMeta: 'test',
              summary: 'concurrent bump',
              payload: art.payload,
              dependencies: [{ sourceGameId: mentorGame.gameId, sourceGameRev: art.gameRev ?? 1 }],
              expectedHeadVersion: head.version,
            });
          }
        }
        return origPublish(input);
      };
      const promoted = await service.createJournalEntry({
        gameId: mentorGame.gameId,
        moveNo: cands[0]!.moveNumber,
        candidateId: cands[0]!.candidateId,
        conceptTags: cands[0]!.conceptTags,
        playerNote: 'Promoted under concurrent head bump.',
        confirmedByPlayer: true,
      });
      repo.publishArtifact = origPublish;
      expect(injectedConflict).toBe(true);
      const afterHead = await repo.getArtifactHead('journal_candidate', `game:${mentorGame.gameId}`);
      const afterArt = afterHead ? await repo.getArtifact(afterHead.artifactId) : null;
      const afterPayload = JSON.parse(afterArt!.payload) as {
        candidates: Array<{ candidateId: string; promotedEntryId?: string | null; dismissed?: boolean }>;
      };
      expect(
        afterPayload.candidates.find((c) => c.candidateId === cands[0]!.candidateId)?.promotedEntryId,
      ).toBe(promoted.entryId);
      expect(
        afterPayload.candidates.find((c) => c.candidateId === cands[1]!.candidateId)?.dismissed,
      ).toBe(true);
      await expect(
        service.createJournalEntry({
          gameId: mentorGame.gameId,
          moveNo: cands[0]!.moveNumber,
          candidateId: cands[0]!.candidateId,
          conceptTags: cands[0]!.conceptTags,
          playerNote: 'Duplicate promotion must fail.',
          confirmedByPlayer: true,
        }),
      ).rejects.toThrow(/already promoted/i);
    }

    const deleted = await service.deleteJournalEntry(created.entryId);
    expect(deleted).toBe(true);
    expect(triggers.at(-1)).toBe('journal_updated');
    await service.close();
  });

  it('detects ponnuki, kosumi, and snapback patterns, chat-to-journal intent, and auto-saves explicit journal requests idempotently', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-go-patterns-'));
    try {
      const dbPath = path.join(dir, 'patterns.sqlite');
      const repo = new SqliteGameRepository(dbPath);
      await repo.init();
      const catalog = await loadCuratedRosterFromDisk();
      const service = new IntelligenceService({ repo, catalog, autoStartWorker: false });

      // 1. detectJournalSaveIntent checks
      expect(detectJournalSaveIntent('This previous response from you should go into the journal')).toEqual({
        matched: true,
        target: 'previous_ai',
      });
      expect(detectJournalSaveIntent('Please save this explanation to my journal')).toEqual({
        matched: true,
        target: 'current_exchange',
      });
      expect(detectJournalSaveIntent("Don't put this in the journal please")).toEqual({
        matched: false,
        target: 'current_exchange',
      });

      // 2. detectBoardShapePatterns: ponnuki + kosumi
      const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' });
      const pSess = GoGameSession.create(rules);
      for (const [color, coord] of [
        ['B', 'E6'],
        ['W', 'E5'],
        ['B', 'D5'],
        ['W', 'C3'],
        ['B', 'E4'],
        ['W', 'G7'],
      ] as const) {
        const res = pSess.playGtp(color, coord);
        if (!res.ok) throw new Error(`Expected legal setup move ${color} ${coord}`);
      }
      const beforePonnuki = pSess.getSignMap();
      const capRes = pSess.playGtp('B', 'F5');
      if (!capRes.ok) throw new Error('Expected legal ponnuki capture');
      expect(capRes.move.capturedCount).toBe(1);
      expect(capRes.tacticalFacts.summary).toContain('ponnuki');
      expect(
        detectBoardShapePatterns({
          boardSize: 9,
          signMapBefore: beforePonnuki,
          signMapAfter: pSess.getSignMap(),
          gtpCoord: 'F5',
          color: 'B',
          capturedCount: capRes.move.capturedCount,
          inMidgame: true,
        }),
      ).toContain('ponnuki');

      const kSess = GoGameSession.create(rules);
      for (const [color, coord] of [
        ['B', 'D5'],
        ['W', 'C5'],
        ['B', 'D3'],
        ['W', 'F5'],
        ['B', 'E3'],
        ['W', 'C4'],
      ] as const) {
        const res = kSess.playGtp(color, coord);
        if (!res.ok) throw new Error(`Expected legal kosumi setup ${color} ${coord}`);
      }
      const beforeKosumi = kSess.getSignMap();
      const kosRes = kSess.playGtp('B', 'E6');
      if (!kosRes.ok) throw new Error('Expected legal kosumi move');
      expect(
        detectBoardShapePatterns({
          boardSize: 9,
          signMapBefore: beforeKosumi,
          signMapAfter: kSess.getSignMap(),
          gtpCoord: 'E6',
          color: 'B',
          capturedCount: 0,
          inMidgame: true,
        }),
      ).toContain('kosumi');

      // 3. extractGameEvidence captures ponnuki + snapback + explicitJournalRequests + notablePatterns on review
      const created = await repo.createGame({
        gameId: 'pattern-auto-save',
        rules,
        settings: {
          flow: 'tutor',
          engineMode: 'offline_demo',
          personaId: catalog.mentors[0]!.id,
          humanSLProfile: 'rank_18k',
          explicitRankOverride: 'rank_18k',
          theme: 'classic',
          spoilerSettings: { spoilersEnabled: false },
          aiConfig: { providerId: 'codex', model: 'gpt-6.3-astra', thinkingLevel: 'medium' },
          coachingFrequency: 'active',
        },
      });
      const turns: TurnRecord[] = pSess.getMoves()
        .filter((m) => m.color === 'B')
        .map((m, i) => ({
          turnId: `t_${i + 1}`,
          turnNumber: i + 1,
          requestId: `req_${i + 1}`,
          attemptId: `att_${i + 1}`,
          preTurnGameRevision: i + 1,
          gameRevision: i + 2,
          phase: 'complete' as const,
          playerColor: 'B' as const,
          playerMoveNumber: m.moveNumber,
          playerMoveGtp: m.gtpCoord,
          playerMoveSgf: m.sgfCoord,
          playerCapturedCount: m.capturedCount,
          playerMessage: null,
          playerAssessment: {
            schemaVersion: 1 as const,
            assessorTier: 'katago_dual' as const,
            engineMode: 'katago_human_sl' as const,
            humanSLProfile: 'rank_18k' as const,
            rules,
            komi: rules.komi,
            perspective: 'B' as const,
            visits: 40,
            playedMoveVisits: 20,
            winrateBefore: 0.5,
            winrateAfter: 0.55,
            scoreLeadBefore: 0,
            scoreLeadAfter: 1.5,
            scoreLoss: 0.2,
            rootScoreSwing: 1.5,
            humanPolicy: 0.25,
            moveQuality: 'good' as const,
            unknownReason: null,
            topPlayerAlternatives: [],
            tacticalFacts: {
              capturedStones: m.capturedCount,
              placedGroupLiberties: i === 3 ? 1 : 4,
              isSelfAtari: i === 3,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: i === 3 ? 'Captured one stone in a snapback trade.' : 'Clean move.',
            },
          },
          aiColor: i < 3 ? ('W' as const) : null,
          aiMoveNumber: i < 3 ? m.moveNumber + 1 : null,
          aiMoveGtp: i < 3 ? pSess.getMoves()[m.moveNumber]?.gtpCoord ?? null : null,
          aiMoveSgf: i < 3 ? pSess.getMoves()[m.moveNumber]?.sgfCoord ?? null : null,
          aiCapturedCount: i === 3 ? 2 : 0,
          aiAssessment: null,
          candidateShortlist: [],
          selectedCandidateId: null,
          aiMessage: null,
          aiMood: 'calm' as const,
          aiCoaching: null,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        }));

      const banterHistory: BanterEntry[] = [
        {
          entryId: 'b_ai_1',
          turnNumber: 4,
          turnId: 'ask_1',
          gameRevision: 6,
          speakerRole: 'ai',
          speakerName: 'Mentor',
          message: 'A ponnuki diamond around E5 and a kosumi diagonal radiate strong shape.',
          containsReminiscenceLore: false,
          theme: 'classic',
          createdAt: '2026-01-01T00:01:00Z',
        },
        {
          entryId: 'b_pl_2',
          turnNumber: 4,
          turnId: 'ask_2',
          gameRevision: 7,
          speakerRole: 'player',
          speakerName: 'Player',
          message: 'This previous response from you should go into the journal',
          containsReminiscenceLore: false,
          theme: 'classic',
          createdAt: '2026-01-01T00:02:00Z',
        },
      ];

      const finishedGame = await repo.saveGame(
        {
          ...created,
          phase: 'finished',
          gameRevision: 8,
          moves: pSess.getMoves(),
          turns,
          banterHistory,
        },
        created.gameRevision,
      );

      const evidence = extractGameEvidence(finishedGame, catalog);
      expect(evidence.notablePatterns.map((p) => p.patternId)).toContain('ponnuki');
      expect(evidence.notablePatterns.map((p) => p.patternId)).toContain('snapback');
      expect(evidence.explicitJournalRequests).toHaveLength(1);
      expect(evidence.explicitJournalRequests[0]?.sourceArtifactId).toBe(
        `chat_save:${finishedGame.gameId}:b_ai_1`,
      );
      expect(evidence.explicitJournalRequests[0]?.spoilerEligible).toBe(false);

      // Idempotent autoSaveJournalFromChat
      const firstSave = await service.autoSaveJournalFromChat({
        game: finishedGame,
        triggerMessage: banterHistory[1]!.message,
        triggerEntryId: 'b_pl_2',
      });
      const secondSave = await service.autoSaveJournalFromChat({
        game: finishedGame,
        triggerMessage: banterHistory[1]!.message,
        triggerEntryId: 'b_pl_2',
      });
      expect(firstSave).not.toBeNull();
      expect(firstSave?.entryId).toMatch(/^jrn_chat_[0-9a-f]{24}$/);
      expect(secondSave?.entryId).toBe(firstSave?.entryId);
      expect((await repo.listJournalEntries({ gameId: finishedGame.gameId })).length).toBe(1);

      // Classic mode must reject auto-saving a xianxia-tagged reply even without banned keywords
      const xianxiaTaggedGame: StoredGame = {
        ...finishedGame,
        banterHistory: [
          { ...banterHistory[0]!, entryId: 'b_ai_x', theme: 'xianxia', message: 'A simple shape note.' },
          { ...banterHistory[1]!, entryId: 'b_pl_x', theme: 'classic' },
        ],
      };
      expect(
        await service.autoSaveJournalFromChat({
          game: xianxiaTaggedGame,
          triggerMessage: banterHistory[1]!.message,
          triggerEntryId: 'b_pl_x',
        }),
      ).toBeNull();

      // Post-game review job publishes notablePatterns & does not duplicate the journal entry
      await service.enqueuePostGameReview(finishedGame.gameId, finishedGame.gameRevision, 'test');
      await service.processAllPendingJobs(4);
      const revStatus = await service.getGameReviewStatus(finishedGame.gameId);
      expect(revStatus.review?.notablePatterns?.map((p) => p.patternId)).toContain('ponnuki');
      expect((await repo.listJournalEntries({ gameId: finishedGame.gameId })).length).toBe(1);

      await service.close();
      await repo.close();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('includes opponent strength in post-game review synthesis prompt', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-review-rank-'));
    try {
      const repo = new SqliteGameRepository(path.join(dir, 'test.sqlite'));
      await repo.init();
      const catalog = await loadCuratedRosterFromDisk();
      const capturedPrompts: string[] = [];
      const fakeOrchestrator = {
        async executeStructuredJson(input: { readonly prompt: string }) {
          capturedPrompts.push(input.prompt);
          return {
            ok: true as const,
            providerId: 'codex' as const,
            model: 'test-model',
            data: { mentorSummary: 'Sharp game against a 9d teacher.', candidateReflections: [] },
          };
        },
      } as unknown as AiOrchestrator;
      const service = new IntelligenceService({
        repo,
        catalog,
        orchestrator: fakeOrchestrator,
        autoStartWorker: false,
      });

      const rules = createRulesConfig({ boardSize: 9, komi: 6.5, rulesetPreset: 'chinese' });
      const baseGame = await repo.createGame({
        gameId: 'review-rank-game',
        rules,
        settings: {
          flow: 'tutor',
          engineMode: 'katago_human_sl',
          personaId: 'mentor-seventh-peak-master',
          humanSLProfile: 'rank_9d',
          explicitRankOverride: null,
          theme: 'classic',
          spoilerSettings: { spoilersEnabled: false },
          aiConfig: { providerId: 'codex', model: 'test-model', thinkingLevel: null },
          coachingFrequency: 'active',
          opponentMode: 'ai',
        },
      });
      const session = GoGameSession.create(rules);
      const m1 = session.playGtp('B', 'E5');
      if (!m1.ok) throw new Error('expected E5 legal');
      const turnRes = await repo.createOrResumeTurn({
        gameId: baseGame.gameId,
        expectedGameRevision: baseGame.gameRevision,
        requestId: 'r1',
        attemptId: 'a1',
        playerColor: 'B',
        playerMove: m1.move,
        nextPhaseAfterPlayer: 'playing',
      });
      const finished = await repo.saveGame(
        {
          ...turnRes.game,
          phase: 'finished',
          gameRevision: turnRes.game.gameRevision + 1,
        },
        turnRes.game.gameRevision,
      );
      await service.enqueuePostGameReview(finished.gameId, finished.gameRevision, 'test');
      await service.processAllPendingJobs(4);
      expect(capturedPrompts.length).toBe(1);
      expect(capturedPrompts[0]).toContain('Opponent & strength:');
      expect(capturedPrompts[0]).toContain('(9d Human-SL)');

      // Non-Human-SL games must NOT be labeled with a calibrated rank
      const stdGame = await repo.createGame({
        gameId: 'review-std-game',
        rules,
        settings: {
          flow: 'tutor',
          engineMode: 'katago_standard',
          personaId: 'mentor-seventh-peak-master',
          humanSLProfile: 'rank_9d',
          explicitRankOverride: null,
          theme: 'classic',
          spoilerSettings: { spoilersEnabled: false },
          aiConfig: { providerId: 'codex', model: 'test-model', thinkingLevel: null },
          coachingFrequency: 'active',
          opponentMode: 'ai',
        },
      });
      const stdTurn = await repo.createOrResumeTurn({
        gameId: stdGame.gameId,
        expectedGameRevision: stdGame.gameRevision,
        requestId: 'rs1',
        attemptId: 'as1',
        playerColor: 'B',
        playerMove: m1.move,
        nextPhaseAfterPlayer: 'playing',
      });
      const stdFinished = await repo.saveGame(
        {
          ...stdTurn.game,
          phase: 'finished',
          gameRevision: stdTurn.game.gameRevision + 1,
        },
        stdTurn.game.gameRevision,
      );
      await service.enqueuePostGameReview(stdFinished.gameId, stdFinished.gameRevision, 'test');
      await service.processAllPendingJobs(4);
      expect(capturedPrompts.length).toBe(2);
      expect(capturedPrompts[1]).toContain('(KataGo Standard)');
      expect(capturedPrompts[1]).not.toContain('9d');

      await service.close();
      await repo.close();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('credits replayed AI snapback recaptures to the exact recapture move and rejects non-snapback multi-stone recaptures', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-snap-extract-'));
    try {
      const repo = new SqliteGameRepository(path.join(dir, 'test.sqlite'));
      await repo.init();
      const catalog = await loadCuratedRosterFromDisk();

      // 1) AI (White) springs the throw-in snapback: B E9 (captures W F9?) -> actually W throws in at F9, B captures 1 at E9, W snaps back 5 at F9.
      const aiSnapRules = createRulesConfig({
        boardSize: 9,
        komi: 6.5,
        initialPlayer: 'W',
        initialStones: [
          { color: 'B', vertex: [3, 0] }, // D9
          { color: 'B', vertex: [3, 1] }, // D8
          { color: 'B', vertex: [4, 1] }, // E8
          { color: 'B', vertex: [5, 1] }, // F8
          { color: 'B', vertex: [6, 0] }, // G9
          { color: 'B', vertex: [7, 0] }, // H9
          { color: 'B', vertex: [7, 1] }, // H8
          { color: 'W', vertex: [2, 0] }, // C9
          { color: 'W', vertex: [2, 1] }, // C8
          { color: 'W', vertex: [3, 2] }, // D7
          { color: 'W', vertex: [4, 2] }, // E7
          { color: 'W', vertex: [5, 2] }, // F7
          { color: 'W', vertex: [6, 1] }, // G8
        ],
      });
      const sess = GoGameSession.create(aiSnapRules);
      const wThrow = sess.playGtp('W', 'F9');
      const bCap = sess.playGtp('B', 'E9');
      const wSnap = sess.playGtp('W', 'F9');
      if (!wThrow.ok || !bCap.ok || !wSnap.ok) throw new Error('expected legal AI snapback sequence');
      const moves = sess.getMoves();
      const created = await repo.createGame({
        gameId: 'ai-snapback-exact',
        rules: aiSnapRules,
        settings: {
          flow: 'tutor',
          engineMode: 'katago_human_sl',
          personaId: 'mentor-seventh-peak-master',
          humanSLProfile: 'rank_9d',
          explicitRankOverride: null,
          theme: 'classic',
          spoilerSettings: { spoilersEnabled: false },
          aiConfig: { providerId: 'codex', model: 'test-model', thinkingLevel: null },
          coachingFrequency: 'active',
          opponentMode: 'ai',
        },
      });
      const aiSnapGame: StoredGame = {
        ...created,
        phase: 'finished',
        gameRevision: 4,
        moves,
        turns: [
          {
            turnId: 't_ai_snap',
            turnNumber: 1,
            gameRevision: 3,
            phase: 'complete',
            playerColor: 'B',
            playerMoveNumber: bCap.move.moveNumber,
            playerMoveGtp: bCap.move.gtpCoord,
            playerMoveSgf: bCap.move.sgfCoord,
            playerCapturedCount: bCap.move.capturedCount,
            playerMessage: null,
            playerAssessment: null,
            aiColor: 'W',
            aiMoveNumber: wSnap.move.moveNumber,
            aiMoveGtp: wSnap.move.gtpCoord,
            aiMoveSgf: wSnap.move.sgfCoord,
            aiCapturedCount: wSnap.move.capturedCount,
            aiAssessment: null,
            candidateShortlist: [],
            selectedCandidateId: null,
            aiMessage: null,
            aiMood: null,
            aiCoaching: null,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
      };
      const aiEv = extractGameEvidence(aiSnapGame, catalog);
      const snapHighlight = aiEv.notablePatterns.find((p) => p.patternId === 'snapback');
      expect(snapHighlight).toBeDefined();
      expect(snapHighlight?.moveNumbers).toEqual([wSnap.move.moveNumber]); // Move 3, NOT player's Move 2!
      expect(snapHighlight?.coords).toEqual(['F9']); // NOT player's E9!

      // 2) Self-atari 1-stone capture followed by AI capturing >=2 stones in a NON-snapback must NOT report snapback.
      const nonSnapRules = createRulesConfig({
        boardSize: 9,
        komi: 6.5,
        initialPlayer: 'B',
        initialStones: [
          { color: 'W', vertex: [0, 0] }, // A9 (1 stone with 1 lib B9 if surrounded)
          { color: 'B', vertex: [0, 1] }, // A8 (1 lib B8 if W surrounds)
          { color: 'B', vertex: [0, 2] }, // A7
          { color: 'W', vertex: [1, 1] }, // B8
          { color: 'W', vertex: [1, 2] }, // B7
          { color: 'W', vertex: [0, 3] }, // A6
        ],
      });
      const nsSess = GoGameSession.create(nonSnapRules);
      const bPlay = nsSess.playGtp('B', 'B9'); // captures W A9, leaving B9 with 1 lib at A9 (Wait: B A8-A7 has lib A9? No, B A8-A7-B9 not connected! Let's capture B A8-A7 via W A9!)
      if (!bPlay.ok) throw new Error('expected legal B B9');
      const wTakeChain = nsSess.playGtp('W', 'A9'); // wait: B9 is captured? No, A8-A7 has 1 lib A9, W A9 captures 2 B stones (A8, A7) without removing B B9!
      if (!wTakeChain.ok) throw new Error('expected legal W A9');
      const nsGame: StoredGame = {
        ...created,
        gameId: 'non-snapback-false-pos',
        rules: nonSnapRules,
        phase: 'finished',
        gameRevision: 4,
        moves: nsSess.getMoves(),
        turns: [
          {
            turnId: 't_ns',
            turnNumber: 1,
            gameRevision: 3,
            phase: 'complete',
            playerColor: 'B',
            playerMoveNumber: bPlay.move.moveNumber,
            playerMoveGtp: bPlay.move.gtpCoord,
            playerMoveSgf: bPlay.move.sgfCoord,
            playerCapturedCount: bPlay.move.capturedCount,
            playerMessage: null,
            playerAssessment: {
              assessorTier: 'katago_human_sl',
              engineMode: 'katago_human_sl',
              humanSLProfile: 'rank_9d',
              rules: nonSnapRules,
              komi: nonSnapRules.komi,
              perspective: 'B',
              visits: 20,
              playedMoveVisits: 20,
              winrateBefore: 0.5,
              winrateAfter: 0.4,
              scoreLeadBefore: 0,
              scoreLeadAfter: -2,
              scoreLoss: 2,
              rootScoreSwing: -2,
              humanPolicy: 0.2,
              moveQuality: 'inaccuracy',
              unknownReason: null,
              topPlayerAlternatives: [],
              tacticalFacts: {
                capturedStones: 1,
                placedGroupLiberties: 1,
                isSelfAtari: true,
                adjacentAtariCount: 0,
                isKoCapture: false,
                summary: '1 liberty, captured 1, self-atari',
              },
            },
            aiColor: 'W',
            aiMoveNumber: wTakeChain.move.moveNumber,
            aiMoveGtp: wTakeChain.move.gtpCoord,
            aiMoveSgf: wTakeChain.move.sgfCoord,
            aiCapturedCount: wTakeChain.move.capturedCount,
            aiAssessment: null,
            candidateShortlist: [],
            selectedCandidateId: null,
            aiMessage: null,
            aiMood: null,
            aiCoaching: null,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
      };
      const nsEv = extractGameEvidence(nsGame, catalog);
      expect(nsEv.notablePatterns.map((p) => p.patternId)).not.toContain('snapback');

      await repo.close();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
