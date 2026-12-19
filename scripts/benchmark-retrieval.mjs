import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = (relPath) => path.resolve(root, relPath);

const requiredDist = [
  'packages/go-core/dist/index.js',
  'packages/shared/dist/index.js',
  'apps/server/dist/repository/sqlite-repository.js',
  'apps/server/dist/intelligence/index.js',
  'apps/server/dist/ai/fellow-daoists-bridge.js',
  'apps/server/dist/ai/prompt-builder.js',
];

for (const rel of requiredDist) {
  const ok = await fs.access(local(rel)).then(() => true, () => false);
  if (!ok) {
    console.error(`Missing build output "${rel}". Run "npm run build" first.`);
    process.exit(1);
  }
}

const { createRulesConfig, GoGameSession, oppositeColor, scoreGame } = await import(
  '../packages/go-core/dist/index.js'
);
const { DEFAULT_SPOILER_SETTINGS } = await import('../packages/shared/dist/index.js');
const { SqliteGameRepository } = await import('../apps/server/dist/repository/sqlite-repository.js');
const { IntelligenceService, retrieveHistoricalContext } = await import(
  '../apps/server/dist/intelligence/index.js'
);
const { loadCuratedRosterFromDisk } = await import('../apps/server/dist/ai/fellow-daoists-bridge.js');
const { estimateTokens } = await import('../apps/server/dist/ai/prompt-builder.js');

const PERSONA_ID = 'mentor-seventh-peak-master';

function buildSyntheticFinishedGame({
  gameId,
  timestamp,
  humanSLProfile,
  coordPairs,
  telemetryModes,
  qualities,
  questionText,
}) {
  const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' });
  const session = GoGameSession.create(rules);
  const turns = [];
  const banterHistory = [];
  let turnNumber = 0;

  for (let i = 0; i < coordPairs.length; i += 1) {
    const [bCoord, wCoord] = coordPairs[i];
    const bRes = session.playGtp('B', bCoord);
    if (!bRes.ok) {
      throw new Error(`${gameId} illegal B move ${bCoord}: ${bRes.message}`);
    }
    const wRes = session.playGtp('W', wCoord);
    if (!wRes.ok) {
      throw new Error(`${gameId} illegal W move ${wCoord}: ${wRes.message}`);
    }

    turnNumber += 1;
    const mode = telemetryModes[i % telemetryModes.length];
    const quality = qualities[i % qualities.length];
    const scoreLoss =
      quality === 'brilliant' ? 0.0 : quality === 'good' ? 0.3 : quality === 'inaccuracy' ? 1.2 : 2.6;

    const recommendationTelemetry =
      mode === 'assisted'
        ? {
            available: true,
            shownAtCommit: true,
            revealedDuringTurn: false,
            countShown: 3,
            shownCoords: [bCoord, 'E5', 'C5'],
            matchedShownCoord: true,
            moveSource: 'recommendation_chip',
            source: 'live_client',
          }
        : mode === 'unassisted'
          ? {
              available: false,
              shownAtCommit: false,
              revealedDuringTurn: false,
              countShown: 0,
              moveSource: 'board',
              source: 'live_client',
            }
          : {
              available: false,
              shownAtCommit: false,
              revealedDuringTurn: false,
              countShown: 0,
              moveSource: 'unknown',
              source: 'unknown',
            };

    const playerAssessment = {
      schemaVersion: 1,
      assessorTier: 'katago_dual',
      engineMode: 'katago_human_sl',
      humanSLProfile,
      rules,
      komi: rules.komi,
      perspective: 'B',
      visits: 120,
      playedMoveVisits: 60,
      winrateBefore: 0.52,
      winrateAfter: quality === 'mistake' ? 0.38 : 0.54,
      scoreLeadBefore: 0.4,
      scoreLeadAfter: quality === 'mistake' ? -2.2 : 0.1,
      scoreLoss,
      rootScoreSwing: quality === 'mistake' ? -2.6 : 0.4,
      humanPolicy: 0.32,
      moveQuality: quality,
      unknownReason: null,
      topPlayerAlternatives: [
        {
          gtpCoord: bCoord,
          winrate: 0.55,
          scoreLead: 0.6,
          visits: 80,
          pv: [bCoord, wCoord],
        },
      ],
      tacticalFacts: bRes.tacticalFacts,
    };

    const turnId = `${gameId}_t${turnNumber}`;
    turns.push({
      turnId,
      turnNumber,
      requestId: `req_${turnId}`,
      attemptId: `att_${turnId}`,
      preTurnGameRevision: turnNumber * 2 - 1,
      gameRevision: turnNumber * 2,
      phase: 'complete',
      playerColor: 'B',
      playerMoveNumber: bRes.move.moveNumber,
      playerMoveGtp: bRes.move.gtpCoord,
      playerMoveSgf: bRes.move.sgfCoord,
      playerCapturedCount: bRes.move.capturedCount,
      playerMessage: i === 1 ? questionText : null,
      playerAssessment,
      aiColor: 'W',
      aiMoveNumber: wRes.move.moveNumber,
      aiMoveGtp: wRes.move.gtpCoord,
      aiMoveSgf: wRes.move.sgfCoord,
      aiCapturedCount: wRes.move.capturedCount,
      aiAssessment: null,
      recommendationTelemetry,
      candidateShortlist: [],
      selectedCandidateId: null,
      aiMessage: `Move ${wRes.move.moveNumber} answered locally at ${wRes.move.gtpCoord}.`,
      aiMood: 'calm',
      aiCoaching:
        quality === 'mistake'
          ? `Check group liberties and cutting seams before answering around ${bRes.move.gtpCoord}.`
          : null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    if (i === 1) {
      banterHistory.push({
        entryId: `${gameId}_b_player`,
        turnNumber,
        turnId,
        gameRevision: turnNumber * 2,
        speakerRole: 'player',
        speakerName: 'Player',
        message: questionText,
        containsReminiscenceLore: false,
        createdAt: timestamp,
      });
    }
    banterHistory.push({
      entryId: `${gameId}_b_ai_${turnNumber}`,
      turnNumber,
      turnId,
      gameRevision: turnNumber * 2,
      speakerRole: 'ai',
      speakerName: 'Coach Sato',
      message: `Local exchange ${bRes.move.gtpCoord}-${wRes.move.gtpCoord} shifts corner liberties.`,
      mood: 'calm',
      containsReminiscenceLore: false,
      theme: 'classic',
      personaId: PERSONA_ID,
      createdAt: timestamp,
    });
  }

  // Pass twice cleanly to finish game
  session.playGtp('B', 'pass');
  session.playGtp('W', 'pass');
  const finalScore = scoreGame(session.getBoard(), [], rules);
  session.setPhase('finished');

  return {
    schemaVersion: 1,
    gameId,
    gameRevision: coordPairs.length * 2 + 2,
    phase: 'finished',
    terminalReason: 'scored',
    rules,
    moves: session.getMoves(),
    settings: {
      rulesetPreset: 'chinese',
      opponentMode: 'ai',
      playerColor: 'B',
      flow: 'tutor',
      engineMode: 'katago_human_sl',
      personaId: PERSONA_ID,
      humanSLProfile,
      explicitRankOverride: null,
      theme: 'classic',
      spoilerSettings: DEFAULT_SPOILER_SETTINGS,
      aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
      coachingFrequency: 'active',
    },
    turns,
    banterHistory,
    deadStoneVertices: [],
    finalScore,
    revisionCheckpoints: [{ gameRevision: coordPairs.length * 2 + 2, moveCount: session.getMoves().length, phase: 'finished' }],
    latestEventId: 10,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

const syntheticGames = [
  buildSyntheticFinishedGame({
    gameId: 'bench_game_1',
    timestamp: '2026-12-01T10:00:00.000Z',
    humanSLProfile: 'rank_10k',
    coordPairs: [
      ['E5', 'C3'],
      ['G6', 'C7'],
      ['D4', 'D3'],
      ['E3', 'E4'],
      ['F4', 'D5'],
      ['C4', 'C5'],
    ],
    telemetryModes: ['unassisted', 'unassisted', 'unassisted'],
    qualities: ['good', 'mistake', 'good'],
    questionText: 'Should I connect my liberties around D4 or counter-cut?',
  }),
  buildSyntheticFinishedGame({
    gameId: 'bench_game_2',
    timestamp: '2026-12-02T10:00:00.000Z',
    humanSLProfile: 'rank_10k',
    coordPairs: [
      ['C3', 'G7'],
      ['G3', 'C7'],
      ['E5', 'D5'],
      ['E4', 'D4'],
      ['F5', 'D6'],
      ['E6', 'C5'],
    ],
    telemetryModes: ['assisted', 'assisted', 'assisted'],
    qualities: ['good', 'brilliant', 'good'],
    questionText: 'Does following the corner enclosure keep sente?',
  }),
  buildSyntheticFinishedGame({
    gameId: 'bench_game_3',
    timestamp: '2026-12-03T10:00:00.000Z',
    humanSLProfile: 'rank_8k',
    coordPairs: [
      ['D4', 'F6'],
      ['F4', 'C6'],
      ['D6', 'E7'],
      ['C5', 'B5'],
      ['C4', 'B4'],
      ['D5', 'C3'],
    ],
    telemetryModes: ['unassisted', 'assisted', 'unassisted'],
    qualities: ['good', 'inaccuracy', 'mistake'],
    questionText: 'Why did my connection seam fail on the left side?',
  }),
  buildSyntheticFinishedGame({
    gameId: 'bench_game_4',
    timestamp: '2026-12-04T10:00:00.000Z',
    humanSLProfile: 'rank_8k',
    coordPairs: [
      ['G4', 'C6'],
      ['C4', 'G6'],
      ['E3', 'E7'],
      ['E5', 'D5'],
      ['F5', 'D6'],
      ['E6', 'F4'],
    ],
    telemetryModes: ['unknown', 'unassisted', 'unknown'],
    qualities: ['good', 'good', 'mistake'],
    questionText: 'How should I balance territory vs center influence?',
  }),
];

async function snapshotConceptsAndTendency(repo) {
  const heads = await repo.listArtifactHeads();
  const concepts = {};
  let tendency = null;
  for (const h of heads) {
    const art = await repo.getArtifact(h.artifactId);
    if (!art) continue;
    const payload = JSON.parse(art.payload);
    if (h.category === 'concept') {
      concepts[h.scopeKey] = payload;
    } else if (h.category === 'tendency' && h.scopeKey === 'global') {
      tendency = payload;
    }
  }
  return { concepts, tendency };
}

function buildRawFullHistoryPromptBaseline(games) {
  const lines = [];
  for (const g of games) {
    lines.push(`=== Game ${g.gameId} (${g.settings.humanSLProfile}, ${g.moves.length} moves) ===`);
    for (const t of g.turns) {
      const rt = t.recommendationTelemetry;
      const recState = rt?.source === 'unknown' ? 'unknown' : rt?.shownAtCommit ? 'assisted' : 'unassisted';
      lines.push(
        `T${t.turnNumber} B:${t.playerMoveGtp} W:${t.aiMoveGtp} [${recState}] q=${t.playerAssessment?.moveQuality ?? 'n/a'} loss=${t.playerAssessment?.scoreLoss ?? 'n/a'} facts="${t.playerAssessment?.tacticalFacts.summary ?? ''}"`,
      );
    }
    for (const b of g.banterHistory) {
      lines.push(`${b.speakerName}: ${b.message}`);
    }
  }
  return lines.join('\n');
}

function computeRecall(text, expectedMarkers) {
  if (!text) return 0;
  const lower = text.toLowerCase();
  const hits = expectedMarkers.filter((m) => lower.includes(m.toLowerCase())).length;
  return Number((hits / expectedMarkers.length).toFixed(3));
}

const catalog = await loadCuratedRosterFromDisk();

// 1. Incremental pipeline across 4 games (one game processed per step)
const incrementalRepo = new SqliteGameRepository(':memory:');
await incrementalRepo.init();
const incrementalService = new IntelligenceService({
  repo: incrementalRepo,
  catalog,
  autoStartWorker: false,
});

const incrementalJobStart = performance.now();
let incrementalJobsProcessed = 0;
for (const g of syntheticGames) {
  await incrementalRepo.importGame(g);
  await incrementalService.enqueuePostGameReview(g.gameId, g.gameRevision, 'benchmark_incremental');
  incrementalJobsProcessed += await incrementalService.processAllPendingJobs(10);
}
const incrementalPipelineMs = Number((performance.now() - incrementalJobStart).toFixed(3));

// 2. Clean full rebuild on fresh isolated :memory: repository (enqueue all games at once, then drain)
const rebuildRepo = new SqliteGameRepository(':memory:');
await rebuildRepo.init();
const rebuildService = new IntelligenceService({
  repo: rebuildRepo,
  catalog,
  autoStartWorker: false,
});

const rebuildStart = performance.now();
for (const g of syntheticGames) {
  await rebuildRepo.importGame(g);
  await rebuildService.enqueuePostGameReview(g.gameId, g.gameRevision, 'benchmark_rebuild');
}
const rebuildJobsProcessed = await rebuildService.processAllPendingJobs(10);
const rebuildPipelineMs = Number((performance.now() - rebuildStart).toFixed(3));

// 2b. Clean full rebuild via catchUpStaleReviews (verifies order-independent stage & sample parity)
const catchUpRepo = new SqliteGameRepository(':memory:');
await catchUpRepo.init();
const catchUpService = new IntelligenceService({
  repo: catchUpRepo,
  catalog,
  autoStartWorker: false,
});
for (const g of syntheticGames) {
  await catchUpRepo.importGame(g);
}
await catchUpService.catchUpStaleReviews({ maxGames: 10 });
await catchUpService.processAllPendingJobs(10);

const incSnapshot = await snapshotConceptsAndTendency(incrementalRepo);
const rebSnapshot = await snapshotConceptsAndTendency(rebuildRepo);
const catchUpSnapshot = await snapshotConceptsAndTendency(catchUpRepo);

const conceptParityDetails = Object.keys(incSnapshot.concepts)
  .sort()
  .map((key) => {
    const a = incSnapshot.concepts[key];
    const b = rebSnapshot.concepts[key];
    const c = catchUpSnapshot.concepts[key];
    const stageMatch = Boolean(a && b && c && a.stage === b.stage && a.stage === c.stage);
    const samplesMatch = Boolean(
      a &&
        b &&
        c &&
        a.unassistedSamples === b.unassistedSamples &&
        a.assistedSamples === b.assistedSamples &&
        a.unknownRecSamples === b.unknownRecSamples &&
        a.unassistedSamples === c.unassistedSamples &&
        a.assistedSamples === c.assistedSamples &&
        a.unknownRecSamples === c.unknownRecSamples,
    );
    const deepEqual = isDeepStrictEqual(a, b);
    return { scopeKey: key, stageMatch, samplesMatch, deepEqual };
  });

const tendencyDeepEqual = isDeepStrictEqual(incSnapshot.tendency, rebSnapshot.tendency);
const parityPassed =
  Object.keys(incSnapshot.concepts).length === Object.keys(rebSnapshot.concepts).length &&
  Object.keys(incSnapshot.concepts).length === Object.keys(catchUpSnapshot.concepts).length &&
  conceptParityDetails.every((c) => c.stageMatch && c.samplesMatch && c.deepEqual) &&
  tendencyDeepEqual;

// 3. Retrieval benchmarks: incremental context_pack vs FTS query vs no-history vs raw full-history
const expectedMarkers = ['4', 'unassisted', 'assisted', 'Concept progress', 'Shared persona callbacks'];

const tPack0 = performance.now();
const packRetrieval = await retrieveHistoricalContext({
  repo: incrementalRepo,
  catalog,
  personaId: PERSONA_ID,
  theme: 'classic',
  spoilersEnabled: false,
  maxTokens: 480,
});
const packLatencyMs = Number((performance.now() - tPack0).toFixed(3));

const tFts0 = performance.now();
const ftsRetrieval = await retrieveHistoricalContext({
  repo: incrementalRepo,
  catalog,
  personaId: PERSONA_ID,
  theme: 'classic',
  spoilersEnabled: false,
  queryText: 'liberties cutting seams unassisted',
  maxTokens: 700,
});
const ftsLatencyMs = Number((performance.now() - tFts0).toFixed(3));

// No-history baseline
const emptyRepo = new SqliteGameRepository(':memory:');
await emptyRepo.init();
const tEmpty0 = performance.now();
const emptyRetrieval = await retrieveHistoricalContext({
  repo: emptyRepo,
  catalog,
  personaId: PERSONA_ID,
  theme: 'classic',
  spoilersEnabled: false,
  queryText: 'liberties cutting seams',
  maxTokens: 480,
});
const emptyLatencyMs = Number((performance.now() - tEmpty0).toFixed(3));

// Full-history raw prompt baseline
const tRaw0 = performance.now();
const allGamesLoaded = await Promise.all(
  syntheticGames.map((g) => incrementalRepo.loadGame(g.gameId)),
);
const rawPromptText = buildRawFullHistoryPromptBaseline(allGamesLoaded);
const rawLatencyMs = Number((performance.now() - tRaw0).toFixed(3));
const rawTokens = estimateTokens(rawPromptText);

const report = {
  benchmarkAt: new Date().toISOString(),
  gamesCount: syntheticGames.length,
  incrementalPipeline: {
    jobsProcessed: incrementalJobsProcessed,
    elapsedMs: incrementalPipelineMs,
  },
  cleanFullRebuild: {
    jobsProcessed: rebuildJobsProcessed,
    elapsedMs: rebuildPipelineMs,
  },
  parity: {
    passed: parityPassed,
    tendencyDeepEqual,
    conceptCount: conceptParityDetails.length,
    conceptsAllDeepEqual: conceptParityDetails.every((c) => c.deepEqual),
    concepts: conceptParityDetails,
  },
  retrievalBenchmarks: {
    incrementalContextPack: {
      tierUsed: packRetrieval.tierUsed,
      latencyMs: packLatencyMs,
      estimatedTokens: packRetrieval.estimatedTokens,
      artifactsConsulted: packRetrieval.artifactsConsulted,
      recall: computeRecall(packRetrieval.text, expectedMarkers),
    },
    incrementalFtsExpanded: {
      tierUsed: ftsRetrieval.tierUsed,
      latencyMs: ftsLatencyMs,
      estimatedTokens: ftsRetrieval.estimatedTokens,
      artifactsConsulted: ftsRetrieval.artifactsConsulted,
      recall: computeRecall(ftsRetrieval.text, [...expectedMarkers, 'Relevant past records']),
    },
    noHistoryBaseline: {
      tierUsed: emptyRetrieval.tierUsed,
      latencyMs: emptyLatencyMs,
      estimatedTokens: emptyRetrieval.estimatedTokens,
      artifactsConsulted: emptyRetrieval.artifactsConsulted,
      recall: computeRecall(emptyRetrieval.text, expectedMarkers),
    },
    fullHistoryRawPromptBaseline: {
      latencyMs: rawLatencyMs,
      estimatedTokens: rawTokens,
      recall: computeRecall(rawPromptText, ['bench_game_1', 'bench_game_2', 'bench_game_3', 'bench_game_4']),
      tokenReductionPct: Number(
        (((rawTokens - packRetrieval.estimatedTokens) / Math.max(1, rawTokens)) * 100).toFixed(1),
      ),
    },
  },
};

await Promise.all([
  incrementalRepo.close(),
  rebuildRepo.close(),
  catchUpRepo.close(),
  emptyRepo.close(),
]);

console.log(JSON.stringify(report, null, 2));

if (!parityPassed) {
  console.error('Incremental vs clean full rebuild parity check failed.');
  process.exitCode = 1;
}
