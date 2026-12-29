import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import type { GameSettings, StoredGame, TurnAssessment } from '@dao-of-go/shared';
import { createRulesConfig, GoGameSession, scoreGame } from '@dao-of-go/go-core';
import { parseSgfToGame } from '@dao-of-go/go-core/sgf';
import { createConfiguredServer } from '../src/index.js';
import { JsonFileGameRepository } from '../src/repository/json-file-repository.js';
import {
  applyOwnerLegacyRecommendationBackfill,
  migrateJsonGamesToSqlite,
} from '../src/repository/migrate.js';
import { SqliteGameRepository } from '../src/repository/sqlite-repository.js';
import { IdempotencyMismatchError, RevisionConflictError, SupersededAttemptError } from '../src/repository/types.js';

const settings: GameSettings = {
  flow: 'duel', engineMode: 'offline_demo', personaId: 'club-rival', humanSLProfile: 'rank_10k',
  explicitRankOverride: null, theme: 'classic', spoilerSettings: { spoilersEnabled: false },
  aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
  coachingFrequency: 'on_demand', rulesetPreset: 'japanese',
};
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-go-sqlite-test-'));
  cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, 'games.sqlite');
  const open = () => {
    const repo = new SqliteGameRepository(dbPath);
    cleanups.push(() => repo.close());
    return repo;
  };
  return { dbPath, jsonDataDir: path.join(dir, 'json'), open };
}

it('persists staged turns, fences superseded workers and protects revisions across connections', async () => {
  const { open } = await fixture();
  const repo = open();
  const other = open();
  await repo.init();
  const gameId = 'staged';
  const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'japanese' });
  const created = await repo.createGame({ gameId, settings, rules });
  expect(await other.loadGame(gameId)).toEqual(created);

  const session = GoGameSession.create(rules);
  const player = session.playGtp('B', 'D4');
  const ai = session.playGtp('W', 'F6');
  if (!player.ok || !ai.ok) throw new Error('Expected legal opening moves');
  const turnInput = {
    gameId, expectedGameRevision: 1, requestId: 'turn-1', attemptId: 'first',
    playerColor: 'B', playerMove: player.move, nextPhaseAfterPlayer: 'playing', playerMessage: 'How is D4?',
  } as const;
  const started = await repo.createOrResumeTurn(turnInput);
  expect(started).toMatchObject({ idempotentHit: false, game: { gameRevision: 2 } });
  await repo.close();
  const resumed = await other.createOrResumeTurn({ ...turnInput, attemptId: 'second' });
  expect(resumed).toMatchObject({ idempotentHit: true, turn: { attemptId: 'second' } });
  await expect(other.createOrResumeTurn({ ...turnInput, playerMessage: 'Changed request' }))
    .rejects.toBeInstanceOf(IdempotencyMismatchError);

  const engine = {
    gameId, turnId: started.turn.turnId, attemptId: 'second', expectedGameRevision: 2,
    playerAssessment: null, aiColor: 'W', aiMove: ai.move, nextPhaseAfterAi: 'playing',
    aiAssessment: null, candidateShortlist: [],
  } as const;
  await expect(other.commitEngineTurnResult({ ...engine, attemptId: 'first' }))
    .rejects.toBeInstanceOf(SupersededAttemptError);
  expect((await other.commitEngineTurnResult(engine)).gameRevision).toBe(3);
  const narration = {
    gameId, turnId: started.turn.turnId, attemptId: 'second', expectedGameRevision: 3,
    selectedCandidateId: null, aiMood: 'calm', aiCoaching: null, aiMessage: 'Balanced play.',
    speakerName: 'Club Rival', playerSpeakerName: 'Player', containsReminiscenceLore: false,
    providerId: 'offline_demo', model: null,
  } as const;
  await expect(other.completeTurnNarration({ ...narration, attemptId: 'first' }))
    .rejects.toBeInstanceOf(SupersededAttemptError);
  const completedResult = await other.completeTurnNarration(narration);
  expect(completedResult.committed).toBe(true);
  const completed = completedResult.game;
  expect(completed).toMatchObject({ gameRevision: 4, moves: [player.move, ai.move] });
  expect(await other.completeTurnNarration(narration)).toEqual({ game: completed, committed: false });

  const ask = {
    gameId, expectedGameRevision: 4, requestId: 'ask-1', playerSpeakerName: 'Player',
    playerQuestion: 'Why F6?', aiSpeakerName: 'Club Rival', aiMessage: 'To approach the corner.',
    aiMood: 'calm', aiCoaching: null, containsReminiscenceLore: false,
  } as const;
  const askedRes = await other.appendAskBanter(ask);
  const asked = askedRes.game;
  expect(askedRes.committed).toBe(true);
  expect(asked.gameRevision).toBe(5);
  expect(await other.appendAskBanter(ask)).toEqual({ game: asked, committed: false });
  await expect(other.appendAskBanter({ ...ask, playerQuestion: 'Changed question' }))
    .rejects.toBeInstanceOf(IdempotencyMismatchError);
  const race = await Promise.allSettled([
    repo.updateSettings({ gameId, expectedGameRevision: 5, patch: { coachingFrequency: 'active' } }),
    other.updateSettings({ gameId, expectedGameRevision: 5, patch: { coachingFrequency: 'mistakes_only' } }),
  ]);
  expect(race.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
  expect(race.find(({ status }) => status === 'rejected')).toMatchObject({
    reason: expect.any(RevisionConflictError),
  });

  await Promise.all([repo.recordLatestEventId(gameId, 19), other.recordLatestEventId(gameId, 17)]);
  const undone = await other.undoToRevision({ gameId, expectedGameRevision: 6, targetRevision: 4 });
  expect(undone).toMatchObject({ gameRevision: 7, latestEventId: 19, banterHistory: completed.banterHistory });
  expect(parseSgfToGame(await repo.exportSgf(gameId))).toMatchObject({ rules, moves: completed.moves });
  expect((await repo.undoToMoveCount({ gameId, expectedGameRevision: 7, targetMoveCount: 1 })).moves)
    .toEqual([player.move]);
});

it('migrates complete JSON game state, verifies reruns, and preserves scoring and SGF', async () => {
  const { dbPath, jsonDataDir, open } = await fixture();
  const source = new JsonFileGameRepository(jsonDataDir);
  const gameId = 'final';
  const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'japanese' });
  const created = await source.createGame({ gameId, rules, settings });
  const session = GoGameSession.create(rules);
  session.playGtp('B', 'D4');
  session.playGtp('W', 'pass');
  session.playGtp('B', 'pass');
  const scoring = await source.saveGame({ ...created, moves: session.getMoves(), phase: 'scoring' }, 1);
  await source.recordLatestEventId(gameId, 9);
  const inFlightWrite = path.join(jsonDataDir, '.dao-go-repo.final.123.active.tmp');
  await fs.writeFile(inFlightWrite, 'temporary source data');
  const input = { jsonDataDir, sqliteDbPath: dbPath };
  expect(await migrateJsonGamesToSqlite(input)).toEqual({ migrated: 1, skipped: 0, total: 1 });
  expect(await migrateJsonGamesToSqlite(input)).toEqual({ migrated: 0, skipped: 1, total: 1 });
  expect(await fs.readFile(inFlightWrite, 'utf8')).toBe('temporary source data');

  const repo = open();
  expect(await repo.loadGame(gameId)).toEqual(await source.loadGame(gameId));
  expect(await repo.listGames()).toEqual(await source.listGames());
  const marked = await repo.updateScoring({
    gameId, expectedGameRevision: scoring.gameRevision, action: 'set_dead_stones', deadStoneVertices: [[3, 5]],
  });
  const finalScore = scoreGame(session.getBoard(), marked.deadStoneVertices, rules);
  const final = await repo.updateScoring({
    gameId, expectedGameRevision: marked.gameRevision, action: 'finalize', finalScore,
  });
  expect(final).toMatchObject({ phase: 'finished', finalScore, latestEventId: 9 });
  expect(await repo.exportSgf(gameId)).toContain('RE[W+7.5]');
  expect((await repo.listGames()).find((g) => g.gameId === gameId)?.status).toBe('lost');

  const whitePlayerRules = createRulesConfig({ boardSize: 9, handicap: 3, rulesetPreset: 'japanese' });
  const whiteWon = await repo.createGame({
    gameId: 'white-won',
    rules: whitePlayerRules,
    settings: { ...settings, playerColor: 'W' },
  });
  await repo.saveGame({ ...whiteWon, phase: 'scoring' }, whiteWon.gameRevision);
  await repo.updateScoring({
    gameId: 'white-won',
    expectedGameRevision: whiteWon.gameRevision + 1,
    action: 'finalize',
    finalScore: { ...finalScore, rules: whitePlayerRules, winner: 'W' },
  });
  expect((await repo.listGames()).find((g) => g.gameId === 'white-won')?.status).toBe('won');
  expect(await repo.exportSgf('white-won')).toContain('PW[Player]');
  await expect(migrateJsonGamesToSqlite(input)).rejects.toThrow('different data');
  expect(await repo.loadGame(gameId)).toEqual(final);

  const localGame = await repo.createGame({
    gameId: 'sqlite-local-2p',
    rules,
    settings: { ...settings, opponentMode: 'human_local', remarkStyle: 'short_subtext' },
  });
  expect(localGame.settings.opponentMode).toBe('human_local');
  expect(localGame.settings.remarkStyle).toBe('short_subtext');
  const s2 = GoGameSession.create(rules);
  const b1 = s2.playGtp('B', 'C3');
  if (!b1.ok) throw new Error('expected legal move');
  const startedLocal = await repo.createOrResumeTurn({
    gameId: 'sqlite-local-2p',
    expectedGameRevision: localGame.gameRevision,
    requestId: 'local-req-1',
    attemptId: 'local-att-1',
    playerColor: 'B',
    playerMove: b1.move,
    nextPhaseAfterPlayer: 'playing',
    playerMessage: null,
  });
  const afterEng = await repo.commitEngineTurnResult({
    gameId: 'sqlite-local-2p',
    turnId: startedLocal.turn.turnId,
    attemptId: 'local-att-1',
    expectedGameRevision: startedLocal.game.gameRevision,
    playerAssessment: null,
    aiColor: null,
    aiMove: null,
    nextPhaseAfterAi: 'playing',
    aiAssessment: null,
    candidateShortlist: [],
  });
  const afterSilent = await repo.completeTurnNarration({
    gameId: 'sqlite-local-2p',
    turnId: startedLocal.turn.turnId,
    attemptId: 'local-att-1',
    expectedGameRevision: afterEng.gameRevision,
    selectedCandidateId: null,
    aiMessage: null,
    aiMood: null,
    aiCoaching: null,
    speakerName: 'Club Rival',
    playerSpeakerName: 'Black',
    containsReminiscenceLore: false,
  });
  expect(afterSilent.game.banterHistory).toHaveLength(0);
  expect((await repo.listGames()).find((g) => g.gameId === 'sqlite-local-2p')?.opponentMode).toBe('human_local');
  const localSgf = await repo.exportSgf('sqlite-local-2p');
  expect(localSgf).toContain('PB[Black]');
  expect(localSgf).toContain('PW[White]');
});

it('selects SQLite at server bootstrap with the configured or default database path', async () => {
  const { dbPath, jsonDataDir } = await fixture();
  vi.stubEnv('DAO_OF_GO_STORAGE', 'sqlite');
  vi.stubEnv('DAO_OF_GO_SQLITE_PATH', dbPath);
  const configured = await createConfiguredServer({ dataDir: jsonDataDir, kataGo: null, staticDir: null });
  try {
    const created = await configured.gameService.createGame({ gameId: 'bootstrap' });
    expect(created.gameRevision).toBe(1);
    expect(configured.gameService.repo).toBeInstanceOf(SqliteGameRepository);
    expect((await fs.stat(dbPath)).isFile()).toBe(true);
    await configured.gameService.repo.deleteGame('bootstrap');
    await expect(configured.gameService.repo.loadGame('bootstrap')).rejects.toThrow(/not found/i);
  } finally {
    await configured.close();
  }
  vi.stubEnv('DAO_OF_GO_SQLITE_PATH', undefined);
  const defaults = await createConfiguredServer({ dataDir: jsonDataDir, kataGo: null, staticDir: null });
  try {
    expect(defaults.gameService.repo).toMatchObject({
      dbPath: path.resolve(jsonDataDir, '..', 'dao-of-go.sqlite'),
    });
  } finally {
    await defaults.close();
  }
});

function makeRichAssessment(rules: ReturnType<typeof createRulesConfig>, overrides?: Partial<TurnAssessment>): TurnAssessment {
  return {
    schemaVersion: 1,
    assessorTier: 'katago_dual',
    engineMode: 'katago_human_sl',
    humanSLProfile: 'rank_10k',
    rules,
    komi: rules.komi,
    perspective: 'B',
    visits: 60,
    playedMoveVisits: 24,
    winrateBefore: 0.51,
    winrateAfter: 0.49,
    scoreLeadBefore: 0.3,
    scoreLeadAfter: -0.2,
    scoreLoss: 0.5,
    rootScoreSwing: -0.5,
    humanPolicy: 0.18,
    moveQuality: 'good',
    unknownReason: null,
    topPlayerAlternatives: [
      { gtpCoord: 'D4', winrate: 0.52, scoreLead: 0.4, visits: 30, pv: ['D4', 'Q16'] },
    ],
    tacticalFacts: {
      capturedStones: 0,
      placedGroupLiberties: 4,
      isSelfAtari: false,
      adjacentAtariCount: 1,
      isKoCapture: false,
      summary: 'Calm extension with adjacent atari pressure.',
    },
    ...overrides,
  };
}

it('round-trips StoredGame losslessly, strips duplicated rules in game_turns, and upgrades legacy v1 DBs', async () => {
  const { dbPath, jsonDataDir, open } = await fixture();
  const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' });
  const session = GoGameSession.create(rules);
  const m1 = session.playGtp('B', 'D4');
  const m2 = session.playGtp('W', 'F6');
  const m3 = session.playGtp('B', 'pass');
  if (!m1.ok || !m2.ok || !m3.ok) throw new Error('Expected legal moves');

  const jsonRepo = new JsonFileGameRepository(jsonDataDir);
  await jsonRepo.createGame({
    gameId: 'json-telemetry',
    rules,
    settings: { ...settings, remarkStyle: 'short_subtext', recommendationCount: 4 },
  });
  const telemetry = {
    available: true,
    shownAtCommit: true,
    revealedDuringTurn: true,
    countShown: 2,
    shownCoords: ['D4', 'E5'],
    matchedShownCoord: true,
    moveSource: 'recommendation_chip',
    source: 'live_client',
  } as const;
  const jsonTurnResult = await jsonRepo.createOrResumeTurn({
    gameId: 'json-telemetry',
    expectedGameRevision: 1,
    requestId: 'req-json-1',
    attemptId: 'att-json-1',
    playerColor: 'B',
    playerMove: m1.move,
    nextPhaseAfterPlayer: 'playing',
    playerMessage: 'Checking chip move',
    recommendationTelemetry: telemetry,
  });
  expect(jsonTurnResult.turn.recommendationTelemetry).toEqual(telemetry);

  const richGame: StoredGame = {
    schemaVersion: 1,
    gameId: 'rich-roundtrip',
    gameRevision: 4,
    phase: 'finished',
    terminalReason: 'resigned',
    rules,
    moves: [m1.move, m2.move, m3.move],
    settings: {
      ...settings,
      spoilerSettings: { ...settings.spoilerSettings, spoilerRevealNote: 'nested-ok' } as GameSettings['spoilerSettings'],
      aiConfig: { ...settings.aiConfig, customEndpointTag: 'local-v1' } as GameSettings['aiConfig'],
      rulesetPreset: 'chinese',
      proceduralPersona: null,
      opponentMode: 'ai',
      playerColor: 'B',
      remarkStyle: 'standard',
      recommendationCount: 5,
    },
    turns: [
      {
        turnId: 'turn-rich-1',
        turnNumber: 1,
        requestId: 'req-1',
        attemptId: 'att-1',
        preTurnGameRevision: 1,
        gameRevision: 4,
        phase: 'complete',
        playerColor: 'B',
        playerMoveNumber: m1.move.moveNumber,
        playerMoveGtp: m1.move.gtpCoord,
        playerMoveSgf: m1.move.sgfCoord,
        playerCapturedCount: m1.move.capturedCount,
        playerMessage: 'Opening star point',
        playerAssessment: makeRichAssessment(rules, { moveQuality: 'brilliant', scoreLoss: 0 }),
        aiColor: 'W',
        aiMoveNumber: m2.move.moveNumber,
        aiMoveGtp: m2.move.gtpCoord,
        aiMoveSgf: m2.move.sgfCoord,
        aiCapturedCount: m2.move.capturedCount,
        aiAssessment: makeRichAssessment(rules, { perspective: 'W', moveQuality: 'good' }),
        recommendedNextMoves: [
          { gtpCoord: 'E5', winrate: 0.51, scoreLead: 0.2, visits: 20, pv: ['E5'] },
        ],
        recommendationTelemetry: {
          available: true,
          shownAtCommit: false,
          revealedDuringTurn: true,
          countShown: 1,
          shownCoords: ['D4'],
          matchedShownCoord: null,
          moveSource: 'board',
          source: 'live_client',
        },
        candidateShortlist: [
          {
            candidateId: 'cand-1',
            gtpCoord: 'F6',
            sgfCoord: 'ff',
            vertex: [5, 3],
            isPass: false,
            gameRevision: 2,
            humanPolicy: 0.25,
            prior: 0.22,
            winrate: 0.49,
            scoreLead: -0.1,
            pv: ['F6', 'C4'],
            styleTag: 'balanced',
          },
        ],
        selectedCandidateId: 'cand-1',
        aiMessage: 'Solid opening.',
        aiMood: 'calm',
        aiCoaching: null,
        fallbackUsed: false,
        fallbackReason: null,
        createdAt: '2026-12-19T00:00:00.000Z',
        updatedAt: '2026-12-19T00:01:00.000Z',
      },
    ],
    banterHistory: [
      {
        entryId: 'b-player',
        turnNumber: 1,
        turnId: 'turn-rich-1',
        gameRevision: 4,
        speakerRole: 'player',
        speakerName: 'Player',
        message: 'Opening star point',
        theme: 'classic',
        personaId: 'club-rival',
        containsReminiscenceLore: false,
        createdAt: '2026-12-19T00:01:00.000Z',
      },
      {
        entryId: 'b-ai',
        turnNumber: 1,
        turnId: 'turn-rich-1',
        gameRevision: 4,
        speakerRole: 'ai',
        speakerName: 'Club Rival',
        message: 'Solid opening.',
        mood: 'calm',
        coaching: null,
        theme: 'classic',
        personaId: 'club-rival',
        containsReminiscenceLore: true,
        providerId: 'offline_demo',
        model: null,
        fallbackUsed: false,
        fallbackReason: null,
        createdAt: '2026-12-19T00:01:00.000Z',
      },
    ],
    deadStoneVertices: [],
    finalScore: null,
    revisionCheckpoints: [
      { gameRevision: 1, moveCount: 0, phase: 'playing' },
      { gameRevision: 4, moveCount: 3, phase: 'finished' },
    ],
    latestEventId: 12,
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:02:00.000Z',
  };

  // Seed legacy v1 2-column SQLite database first, then verify automatic v2 upgrade.
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    CREATE TABLE games (
      game_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL
    ) STRICT;
  `);
  legacyDb.prepare('INSERT INTO games (game_id, payload) VALUES (?, ?)').run(richGame.gameId, JSON.stringify(richGame));
  legacyDb.close();

  const repo = open();
  await repo.init();
  const loaded = await repo.loadGame(richGame.gameId);
  expect(isDeepStrictEqual(loaded, richGame)).toBe(true);

  // Verify relational tables, stripped assessment rules, and FKs directly on disk.
  const inspectDb = new DatabaseSync(dbPath, { readOnly: true });
  try {
    expect(
      inspectDb.prepare("SELECT 1 FROM sqlite_master WHERE name = 'games_legacy_v1'").get(),
    ).toBeUndefined();

    const turnRow = inspectDb
      .prepare('SELECT player_move_quality, rec_shown_at_commit, player_assessment_detail_json, ai_assessment_detail_json FROM game_turns WHERE game_id = ?')
      .get(richGame.gameId) as Record<string, unknown>;
    expect(turnRow.player_move_quality).toBe('brilliant');
    expect(turnRow.rec_shown_at_commit).toBe(0);
    expect(JSON.parse(String(turnRow.player_assessment_detail_json))).not.toHaveProperty('rules');
    expect(JSON.parse(String(turnRow.ai_assessment_detail_json))).not.toHaveProperty('rules');

    const loreBanter = inspectDb
      .prepare('SELECT entry_id FROM banter_entries WHERE persona_id = ? AND theme = ? AND contains_reminiscence_lore = 1')
      .all('club-rival', 'classic') as Array<{ entry_id: string }>;
    expect(loreBanter.map((r) => r.entry_id)).toEqual(['b-ai']);
  } finally {
    inspectDb.close();
  }

  // Test cascade delete removes moves, turns, and banter entries cleanly and bumps change_generation.
  const genBeforeDelete = await repo.getChangeGeneration();
  await repo.deleteGame(richGame.gameId);
  expect(await repo.getChangeGeneration()).toBe(genBeforeDelete + 1);
  const reportAfterDelete = await repo.checkIntegrity('full');
  expect(reportAfterDelete.ok).toBe(true);
  expect(reportAfterDelete.counts).toMatchObject({
    games: 0,
    moves: 0,
    turns: 0,
    banterEntries: 0,
  });
});

it('supports artifacts/FTS, journal entries, background jobs, backup runs, integrity checks, and online snapshots', async () => {
  const { dbPath, open } = await fixture();
  const repo = open();
  await repo.init();

  // Artifacts + heads + FTS + rollback
  const art1 = await repo.publishArtifact({
    category: 'concept',
    scopeKey: 'tactical:atari',
    gameId: 'g1',
    gameRev: 4,
    confidence: 0.85,
    summary: 'Recognize double atari traps in corner joseki',
    payload: JSON.stringify({ principle: 'Check cutting liberties before extending' }),
    dependencies: [{ sourceGameId: 'g1', sourceGameRev: 4 }],
  });
  expect(art1.version).toBe(1);
  expect(art1.parentVersion).toBeNull();

  const art2 = await repo.publishArtifact({
    category: 'concept',
    scopeKey: 'tactical:atari',
    gameId: 'g1',
    gameRev: 8,
    confidence: 0.92,
    spoilerEligible: true,
    summary: 'Updated double atari and ladder breaker note',
    payload: JSON.stringify({ principle: 'Verify ladder before cutting' }),
  });
  expect(art2.version).toBe(2);
  expect(art2.parentVersion).toBe(1);
  expect((await repo.getArtifactHead('concept', 'tactical:atari'))?.artifactId).toBe(art2.artifactId);

  const ftsHits = await repo.searchArtifactsFts('ladder');
  expect(ftsHits.map((a) => a.artifactId)).toEqual([art2.artifactId]);
  expect(await repo.searchArtifactsFts('ladder', { spoilerEligible: false })).toEqual([]);

  // Single-character Han/CJK ideographs (e.g., 劫) and short 2-char Go terms (ko) both match cleanly in FTS5
  const koArt = await repo.publishArtifact({
    category: 'concept',
    scopeKey: 'ko_tactics:test',
    gameId: 'g1',
    gameRev: 9,
    summary: 'ko 劫 tactics note',
    payload: '{}',
  });
  expect((await repo.searchArtifactsFts('ko', { scopeKey: 'ko_tactics:test' })).map((a) => a.artifactId)).toEqual([
    koArt.artifactId,
  ]);
  expect((await repo.searchArtifactsFts('劫', { scopeKey: 'ko_tactics:test' })).map((a) => a.artifactId)).toEqual([
    koArt.artifactId,
  ]);

  const rolledBack = await repo.rollbackArtifactHead('concept', 'tactical:atari');
  expect(rolledBack.version).toBe(1);
  expect(rolledBack.artifactId).toBe(art1.artifactId);

  // Journal entries
  const j1 = await repo.upsertJournalEntry({
    entryId: 'journal-1',
    gameId: 'g1',
    moveNo: 12,
    sourceArtifactId: art1.artifactId,
    conceptTags: ['atari', 'shape'],
    boardSnapshot: '...',
    relevantDialogue: 'Watch the cut.',
    playerNote: 'I forgot to check the ladder.',
    mentorReflection: 'Read one move deeper at the cutting point.',
    confirmedByPlayer: true,
    theme: 'xianxia',
    spoilerEligible: false,
  });
  expect(j1.conceptTags).toEqual(['atari', 'shape']);
  await repo.upsertJournalEntry({
    ...j1,
    playerNote: 'Updated note',
    updatedAt: '2026-12-19T05:00:00.000Z',
  });
  expect((await repo.listJournalEntries({ gameId: 'g1', confirmedOnly: true }))[0]?.playerNote).toBe('Updated note');
  expect(await repo.deleteJournalEntry('journal-1')).toBe(true);
  expect(await repo.deleteJournalEntry('journal-1')).toBe(false);
  await expect(repo.patchJournalEntry('journal-1', { playerNote: 'Must fail' })).rejects.toThrow(/not found/i);

  // Background jobs
  const enq1 = await repo.enqueueJob({
    idempotencyKey: 'review:g1:4',
    kind: 'game_review',
    gameId: 'g1',
    gameRev: 4,
    maxAttempts: 2,
    runAfter: '2026-12-19T00:00:00.000Z',
    payload: JSON.stringify({ gameId: 'g1' }),
  });
  const enq2 = await repo.enqueueJob({
    idempotencyKey: 'review:g1:4',
    kind: 'game_review',
  });
  expect(enq1.created).toBe(true);
  expect(enq2.created).toBe(false);
  expect(enq2.job.jobId).toBe(enq1.job.jobId);

  const leased1 = await repo.leaseNextJob({
    kinds: ['game_review'],
    nowIso: '2026-12-19T00:01:00.000Z',
    leaseDurationMs: 10_000,
  });
  expect(leased1?.attempts).toBe(1);
  expect(leased1?.status).toBe('running');
  expect(typeof leased1?.leaseToken).toBe('string');

  await expect(repo.completeJob(leased1!.jobId, 'wrong-lease-token')).rejects.toThrow('Job lease lost');

  const retried = await repo.failJob(leased1!.jobId, 'temporary timeout', {
    nowIso: '2026-12-19T00:01:05.000Z',
    retryDelayMs: 5_000,
    leaseToken: leased1!.leaseToken,
  });
  expect(retried.status).toBe('pending');
  expect(await repo.leaseNextJob({ nowIso: '2026-12-19T00:01:06.000Z' })).toBeNull();

  const leased2 = await repo.leaseNextJob({ nowIso: '2026-12-19T00:01:11.000Z' });
  expect(leased2?.attempts).toBe(2);
  const completedJob = await repo.completeJob(leased2!.jobId, {
    leaseToken: leased2!.leaseToken,
    nowIso: '2026-12-19T00:01:15.000Z',
  });
  expect(completedJob.status).toBe('completed');

  // Expired lease on final attempt is automatically marked failed by leaseNextJob
  const enqExpire = await repo.enqueueJob({
    idempotencyKey: 'expire:1',
    kind: 'concept',
    maxAttempts: 1,
    runAfter: '2026-12-19T00:00:00.000Z',
  });
  const leasedExpire = await repo.leaseNextJob({
    kinds: ['concept'],
    nowIso: '2026-12-19T00:02:00.000Z',
    leaseDurationMs: 1_000,
  });
  expect(leasedExpire?.jobId).toBe(enqExpire.job.jobId);
  // Expired lease token is rejected even BEFORE leaseNextJob runs cleanup
  await expect(
    repo.completeJob(enqExpire.job.jobId, {
      leaseToken: leasedExpire!.leaseToken,
      nowIso: '2026-12-19T00:02:02.000Z',
    }),
  ).rejects.toThrow('Job lease lost');
  expect(await repo.leaseNextJob({ kinds: ['concept'], nowIso: '2026-12-19T00:02:05.000Z' })).toBeNull();
  await expect(repo.completeJob(enqExpire.job.jobId, leasedExpire!.leaseToken)).rejects.toThrow('Job lease lost');

  // Exhausted job failJob marks failed
  const enqFail = await repo.enqueueJob({
    idempotencyKey: 'fail:1',
    kind: 'concept',
    maxAttempts: 1,
    runAfter: '2026-12-19T00:00:00.000Z',
  });
  const leasedFail = await repo.leaseNextJob({ nowIso: '2026-12-19T00:03:00.000Z' });
  const terminalFail = await repo.failJob(leasedFail!.jobId, 'fatal', {
    nowIso: '2026-12-19T00:03:01.000Z',
    leaseToken: leasedFail!.leaseToken,
  });
  expect(enqFail.job.jobId).toBe(leasedFail?.jobId);
  expect(terminalFail.status).toBe('failed');

  // Backup runs + pending changes
  expect(await repo.hasPendingChangesSince(null)).toBe(true);
  expect(await repo.hasPendingChangesSince('2099-01-01T00:00:00.000Z')).toBe(false);
  expect(await repo.hasPendingChangesSince('2000-01-01T00:00:00.000Z')).toBe(true);

  const genAtRun1 = await repo.getChangeGeneration();
  await repo.createBackupRun({ runId: 'run-1', trigger: 'manual', startedAt: '2026-12-19T01:00:00.000Z' });
  await repo.finishBackupRun({
    runId: 'run-1',
    status: 'completed',
    finishedAt: '2026-12-19T01:00:05.000Z',
    snapshotSha256: 'abc123',
    integrityOk: true,
    gamesCount: 0,
    turnsCount: 0,
    artifactsCount: 2,
    journalCount: 0,
    dbBytes: 4096,
    changeGeneration: genAtRun1,
    commitSha: 'deadbeef',
    error: null,
  });
  await repo.createBackupRun({ runId: 'run-2', trigger: 'scheduled', startedAt: '2026-12-19T02:00:00.000Z' });
  await repo.finishBackupRun({
    runId: 'run-2',
    status: 'failed',
    finishedAt: '2026-12-19T02:00:05.000Z',
    snapshotSha256: null,
    integrityOk: false,
    gamesCount: 0,
    turnsCount: 0,
    artifactsCount: 2,
    journalCount: 0,
    dbBytes: null,
    commitSha: null,
    error: 'push failed',
  });
  await repo.createBackupRun({ runId: 'run-3', trigger: 'scheduled', startedAt: '2026-12-19T03:00:00.000Z' });
  await repo.finishBackupRun({
    runId: 'run-3',
    status: 'failed',
    finishedAt: '2026-12-19T03:00:05.000Z',
    snapshotSha256: null,
    integrityOk: false,
    gamesCount: 0,
    turnsCount: 0,
    artifactsCount: 2,
    journalCount: 0,
    dbBytes: null,
    commitSha: null,
    error: 'push failed again',
  });

  expect((await repo.getLatestBackupRun())?.runId).toBe('run-3');
  expect((await repo.getLastSuccessfulBackupRun())?.runId).toBe('run-1');
  expect((await repo.getLastSuccessfulBackupRun())?.changeGeneration).toBe(genAtRun1);
  expect(await repo.countConsecutiveFailedBackupRuns()).toBe(2);
  expect((await repo.listBackupRuns(2)).map((r) => r.runId)).toEqual(['run-3', 'run-2']);

  // Deleting a journal entry bumps change_generation and triggers hasPendingChangesSince(run1.finishedAt)
  await repo.upsertJournalEntry({
    entryId: 'journal-del-test',
    gameId: null,
    moveNo: null,
    sourceArtifactId: null,
    conceptTags: [],
    boardSnapshot: null,
    relevantDialogue: null,
    playerNote: 'To delete',
    mentorReflection: null,
    confirmedByPlayer: false,
    theme: 'classic',
    spoilerEligible: false,
    createdAt: '2026-12-19T00:30:00.000Z',
    updatedAt: '2026-12-19T00:30:00.000Z',
  });
  await repo.deleteJournalEntry('journal-del-test');
  expect(await repo.hasPendingChangesSince('2026-12-19T01:00:05.000Z')).toBe(true);

  // Integrity + online snapshot
  const quick = await repo.checkIntegrity('quick');
  const full = await repo.checkIntegrity('full');
  expect(quick.ok).toBe(true);
  expect(full.ok).toBe(true);
  expect(full.schemaVersion).toBe(2);
  expect(full.foreignKeyErrors).toBe(0);
  expect(full.dbBytes).toBeGreaterThan(0);
  expect(full.counts).toMatchObject({
    artifacts: 3,
    artifactHeads: 2,
    jobs: 3,
    backupRuns: 3,
  });

  const snapshotPath = path.join(path.dirname(dbPath), 'snapshots', 'backup.sqlite');
  await repo.createOnlineSnapshot(snapshotPath);
  const snapDb = new DatabaseSync(snapshotPath, { readOnly: true });
  try {
    expect(snapDb.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    expect(snapDb.prepare('SELECT COUNT(*) AS c FROM artifacts').get()).toEqual({ c: 3 });
  } finally {
    snapDb.close();
  }
});

it('applies owner legacy recommendation telemetry backfill accurately during migration', async () => {
  const { dbPath, jsonDataDir, open } = await fixture();
  const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' });
  const source = new JsonFileGameRepository(jsonDataDir);

  const noRecGame = await source.createGame({
    gameId: 'game_930892e5-ecb5-4232-a31d-5cddb2238c78',
    rules,
    settings,
  });
  const s1 = GoGameSession.create(rules);
  const m1 = s1.playGtp('B', 'C3');
  if (!m1.ok) throw new Error('expected legal move');
  await source.createOrResumeTurn({
    gameId: noRecGame.gameId,
    expectedGameRevision: 1,
    requestId: 'nr-1',
    attemptId: 'nr-a1',
    playerColor: 'B',
    playerMove: m1.move,
    nextPhaseAfterPlayer: 'playing',
    playerMessage: null,
  });

  const withRecGame = await source.createGame({
    gameId: 'game_0f846cd8-7785-49c1-b908-c55cb7bd6c47',
    rules,
    settings: { ...settings, recommendationCount: 2 },
  });
  const s2 = GoGameSession.create(rules);
  const p1 = s2.playGtp('B', 'D4');
  const a1 = s2.playGtp('W', 'F6');
  const p2 = s2.playGtp('B', 'E4');
  if (!p1.ok || !a1.ok || !p2.ok) throw new Error('expected legal moves');
  const t1 = await source.createOrResumeTurn({
    gameId: withRecGame.gameId,
    expectedGameRevision: 1,
    requestId: 'wr-1',
    attemptId: 'wr-a1',
    playerColor: 'B',
    playerMove: p1.move,
    nextPhaseAfterPlayer: 'playing',
    playerMessage: null,
  });
  const afterEng1 = await source.commitEngineTurnResult({
    gameId: withRecGame.gameId,
    turnId: t1.turn.turnId,
    attemptId: 'wr-a1',
    expectedGameRevision: t1.game.gameRevision,
    playerAssessment: null,
    aiColor: 'W',
    aiMove: a1.move,
    nextPhaseAfterAi: 'playing',
    aiAssessment: null,
    recommendedNextMoves: [
      { gtpCoord: 'E4', winrate: 0.52, scoreLead: 0.3, visits: 25, pv: ['E4'] },
      { gtpCoord: 'E3', winrate: 0.51, scoreLead: 0.2, visits: 20, pv: ['E3'] },
      { gtpCoord: 'F4', winrate: 0.50, scoreLead: 0.1, visits: 15, pv: ['F4'] },
    ],
    candidateShortlist: [],
  });
  const afterNar1 = await source.completeTurnNarration({
    gameId: withRecGame.gameId,
    turnId: t1.turn.turnId,
    attemptId: 'wr-a1',
    expectedGameRevision: afterEng1.gameRevision,
    selectedCandidateId: null,
    aiMessage: 'Nice.',
    aiMood: 'calm',
    aiCoaching: null,
    speakerName: 'Club Rival',
    playerSpeakerName: 'Player',
    containsReminiscenceLore: false,
  });
  await source.createOrResumeTurn({
    gameId: withRecGame.gameId,
    expectedGameRevision: afterNar1.game.gameRevision,
    requestId: 'wr-2',
    attemptId: 'wr-a2',
    playerColor: 'B',
    playerMove: p2.move,
    nextPhaseAfterPlayer: 'playing',
    playerMessage: null,
  });

  const normalGame = await source.createGame({
    gameId: 'unrelated-game',
    rules,
    settings,
  });
  expect(applyOwnerLegacyRecommendationBackfill(normalGame)).toBe(normalGame);

  const migration = await migrateJsonGamesToSqlite({
    jsonDataDir,
    sqliteDbPath: dbPath,
    transformGame: applyOwnerLegacyRecommendationBackfill,
  });
  expect(migration).toEqual({ migrated: 3, skipped: 0, total: 3 });

  const repo = open();
  const migratedNoRec = await repo.loadGame(noRecGame.gameId);
  expect(migratedNoRec.turns[0]?.recommendationTelemetry).toEqual({
    available: false,
    shownAtCommit: false,
    revealedDuringTurn: false,
    countShown: 0,
    shownCoords: [],
    matchedShownCoord: null,
    moveSource: 'unknown',
    source: 'owner_backfill',
  });

  const migratedWithRec = await repo.loadGame(withRecGame.gameId);
  expect(migratedWithRec.turns[0]?.recommendationTelemetry).toBeUndefined();
  expect(migratedWithRec.turns[1]?.recommendationTelemetry).toEqual({
    available: true,
    shownAtCommit: true,
    revealedDuringTurn: true,
    countShown: 2,
    shownCoords: ['E4', 'E3'],
    matchedShownCoord: true,
    moveSource: 'unknown',
    source: 'owner_backfill',
  });

  // Existing live_client telemetry is never overwritten by applyOwnerLegacyRecommendationBackfill
  const liveTelemetry = {
    available: true,
    shownAtCommit: true,
    revealedDuringTurn: true,
    countShown: 1,
    shownCoords: ['Q16'],
    matchedShownCoord: false,
    moveSource: 'board',
    source: 'live_client',
  } as const;
  const withLive = {
    ...migratedWithRec,
    turns: migratedWithRec.turns.map((t, idx) =>
      idx === 1 ? { ...t, recommendationTelemetry: liveTelemetry } : t,
    ),
  };
  expect(applyOwnerLegacyRecommendationBackfill(withLive).turns[1]?.recommendationTelemetry).toEqual(
    liveTelemetry,
  );

  // JSON source files remain untouched (no recommendationTelemetry added to source JSON)
  expect((await source.loadGame(withRecGame.gameId)).turns[1]?.recommendationTelemetry).toBeUndefined();
});

it('persists undo_events with verbatim banter, analysis-grade undoneTurns, and candidateSelectionTelemetry, and upgrades existing v2 DBs cleanly', async () => {
  const { dbPath, open } = await fixture();

  // First create a real v2 DB, then simulate an older v2 DB lacking undo_events and candidate_selection_telemetry_json.
  const seedRepo = new SqliteGameRepository(dbPath);
  await seedRepo.init();
  await seedRepo.close();
  const preDb = new DatabaseSync(dbPath);
  preDb.exec(`
    DROP TABLE undo_events;
    CREATE TABLE game_turns_old (
      game_id TEXT NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
      turn_id TEXT NOT NULL, seq INTEGER NOT NULL, turn_number INTEGER NOT NULL,
      request_id TEXT NOT NULL, attempt_id TEXT NOT NULL, pre_turn_revision INTEGER NOT NULL,
      game_revision INTEGER NOT NULL, phase TEXT NOT NULL, player_color TEXT NOT NULL,
      player_move_number INTEGER NOT NULL, player_move_gtp TEXT NOT NULL, player_move_sgf TEXT NOT NULL,
      player_captured_count INTEGER NOT NULL, player_message TEXT, ai_color TEXT, ai_move_number INTEGER,
      ai_move_gtp TEXT, ai_move_sgf TEXT, ai_captured_count INTEGER NOT NULL DEFAULT 0,
      selected_candidate_id TEXT, ai_message TEXT, ai_mood TEXT, ai_coaching TEXT,
      fallback_used INTEGER, fallback_reason TEXT, player_move_quality TEXT, player_score_loss REAL,
      player_winrate_before REAL, player_winrate_after REAL, player_score_lead_before REAL,
      player_score_lead_after REAL, player_root_score_swing REAL, player_human_policy REAL,
      player_visits INTEGER, player_move_visits INTEGER, player_is_self_atari INTEGER,
      player_is_ko_capture INTEGER, player_adjacent_atari_count INTEGER, player_unknown_reason TEXT,
      rec_available INTEGER, rec_shown_at_commit INTEGER, rec_revealed_during_turn INTEGER,
      rec_count_shown INTEGER, rec_matched_shown_coord INTEGER, rec_move_source TEXT,
      rec_telemetry_source TEXT, rec_shown_coords_json TEXT, player_assessment_detail_json TEXT,
      ai_assessment_detail_json TEXT, recommended_next_moves_json TEXT,
      candidate_shortlist_json TEXT NOT NULL DEFAULT '[]', null_fields_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(game_id, turn_id)
    ) STRICT;
    DROP TABLE game_turns;
    ALTER TABLE game_turns_old RENAME TO game_turns;
  `);
  preDb.close();

  const repo = open();
  await repo.init();

  const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
  const created = await repo.createGame({
    gameId: 'undo-events-sqlite',
    rules,
    settings: { ...settings, flow: 'tutor' },
  });

  const s = GoGameSession.create(rules);
  const b1 = s.playGtp('B', 'D4');
  const w1 = s.playGtp('W', 'F6');
  if (!b1.ok || !w1.ok) throw new Error('expected legal moves');

  const t1 = await repo.createOrResumeTurn({
    gameId: created.gameId,
    expectedGameRevision: created.gameRevision,
    requestId: 'ue-1',
    attemptId: 'ue-a1',
    playerColor: 'B',
    playerMove: b1.move,
    nextPhaseAfterPlayer: 'playing',
    playerMessage: 'Try a sharper move next time.',
  });
  const selTelemetry = {
    shownCandidateIds: ['cand_1', 'cand_2'],
    shownCoords: ['F6', 'C3'],
    shownStyleTags: ['human_sl_sampled', 'engine_strong'],
    defaultCandidateId: 'cand_1',
    defaultCoord: 'F6',
    pickedCandidateId: 'cand_1',
    pickedCoord: 'F6',
    pickedIndex: 0,
    pickedStyleTag: 'human_sl_sampled',
    pickedNonDefault: false,
    pickedStrongCandidate: false,
    avoidedRecentlyUndone: false,
    recentlyUndoneCoords: [],
    undoContextCount: 0,
    fallbackUsed: false,
  };
  const eng = await repo.commitEngineTurnResult({
    gameId: created.gameId,
    turnId: t1.turn.turnId,
    attemptId: 'ue-a1',
    expectedGameRevision: t1.game.gameRevision,
    playerAssessment: null,
    aiColor: 'W',
    aiMove: w1.move,
    nextPhaseAfterAi: 'playing',
    aiAssessment: null,
    candidateShortlist: [],
    candidateSelectionTelemetry: selTelemetry,
  });
  const done = await repo.completeTurnNarration({
    gameId: created.gameId,
    turnId: t1.turn.turnId,
    attemptId: 'ue-a1',
    expectedGameRevision: eng.gameRevision,
    selectedCandidateId: 'cand_1',
    aiMessage: 'I played F6.',
    aiMood: 'calm',
    aiCoaching: null,
    speakerName: 'Mentor',
    playerSpeakerName: 'Player',
    containsReminiscenceLore: false,
  });
  expect(done.game.turns[0]?.candidateSelectionTelemetry).toEqual(selTelemetry);

  const undone = await repo.undoToMoveCount({
    gameId: created.gameId,
    expectedGameRevision: done.game.gameRevision,
    targetMoveCount: 0,
  });
  expect(undone.moves).toHaveLength(0);
  expect(undone.undoneBranches).toHaveLength(1);
  const branch = undone.undoneBranches![0]!;
  expect(branch.fromMoveCount).toBe(2);
  expect(branch.toMoveCount).toBe(0);
  expect(branch.undoneMoves.map((m) => m.gtpCoord)).toEqual(['D4', 'F6']);
  expect(branch.undoneTurns).toHaveLength(1);
  expect(branch.undoneTurns[0]?.playerMoveGtp).toBe('D4');
  expect(branch.undoneTurns[0]?.aiMoveGtp).toBe('F6');
  expect(branch.undoneTurns[0]?.candidateSelectionTelemetry).toEqual(selTelemetry);
  expect(branch.undoneBanter.map((b) => b.message)).toEqual([
    'Try a sharper move next time.',
    'I played F6.',
  ]);

  const reopened = open();
  await reopened.init();
  const reloaded = await reopened.loadGame(created.gameId);
  expect(reloaded.undoneBranches).toEqual(undone.undoneBranches);

  const rawDb = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const schemaRow = rawDb.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number };
    expect(schemaRow.v).toBe(2);
    const undoRow = rawDb
      .prepare('SELECT undone_move_count, undone_turn_count, undone_banter_count FROM undo_events WHERE game_id = ?')
      .get(created.gameId) as { undone_move_count: number; undone_turn_count: number; undone_banter_count: number };
    expect(undoRow).toEqual({ undone_move_count: 2, undone_turn_count: 1, undone_banter_count: 2 });
  } finally {
    rawDb.close();
  }

  // Explicit empty undoneBranches: [] round-trips losslessly.
  const emptySaved = await reopened.saveGame(
    { ...reloaded, undoneBranches: [] },
    reloaded.gameRevision,
  );
  expect(emptySaved.undoneBranches).toEqual([]);
  expect((await reopened.loadGame(created.gameId)).undoneBranches).toEqual([]);
});

it('exposes aiProviderId, aiModel, and aiThinkingLevel in listGames with non-fallback banter fallback', async () => {
  const { jsonDataDir, open } = await fixture();
  const repo = open();
  await repo.init();
  const jsonRepo = new JsonFileGameRepository(jsonDataDir);
  const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' });

  const explicitSettings: GameSettings = {
    ...settings,
    aiConfig: { providerId: 'codex', model: 'gpt-6.3-astra', thinkingLevel: 'medium' },
  };
  await repo.createGame({ gameId: 'model-explicit', rules, settings: explicitSettings });
  await jsonRepo.createGame({ gameId: 'model-explicit', rules, settings: explicitSettings });

  const fallbackSettings: GameSettings = {
    ...settings,
    aiConfig: { providerId: 'agy', model: null, thinkingLevel: 'high' },
  };
  const gSql = await repo.createGame({ gameId: 'model-banter', rules, settings: fallbackSettings });
  const gJson = await jsonRepo.createGame({ gameId: 'model-banter', rules, settings: fallbackSettings });
  const banter = [
    {
      entryId: 'b_real',
      turnNumber: 1,
      turnId: 't_1',
      gameRevision: 2,
      speakerRole: 'ai' as const,
      speakerName: 'Club Rival',
      message: 'Real reply.',
      containsReminiscenceLore: false,
      providerId: 'agy' as const,
      model: 'gemini-4-neon-high',
      fallbackUsed: false,
      createdAt: '2026-01-01T00:00:01Z',
    },
    {
      entryId: 'b_fb',
      turnNumber: 2,
      turnId: 't_2',
      gameRevision: 3,
      speakerRole: 'ai' as const,
      speakerName: 'Club Rival',
      message: 'Fallback reply.',
      containsReminiscenceLore: false,
      providerId: 'offline_demo' as const,
      model: 'scripted-demo-v1',
      fallbackUsed: true,
      createdAt: '2026-01-01T00:00:02Z',
    },
  ];
  await repo.saveGame({ ...gSql, banterHistory: banter }, gSql.gameRevision);
  await jsonRepo.saveGame({ ...gJson, banterHistory: banter }, gJson.gameRevision);

  const sqlList = await repo.listGames();
  const jsonList = await jsonRepo.listGames();
  expect(sqlList.find((g) => g.gameId === 'model-explicit')).toMatchObject({
    aiProviderId: 'codex',
    aiModel: 'gpt-6.3-astra',
    aiThinkingLevel: 'medium',
  });
  expect(sqlList.find((g) => g.gameId === 'model-banter')).toMatchObject({
    aiProviderId: 'agy',
    aiModel: 'gemini-4-neon-high',
    aiThinkingLevel: 'high',
  });
  expect(jsonList.find((g) => g.gameId === 'model-explicit')).toMatchObject({
    aiProviderId: 'codex',
    aiModel: 'gpt-6.3-astra',
    aiThinkingLevel: 'medium',
  });
  expect(jsonList.find((g) => g.gameId === 'model-banter')).toMatchObject({
    aiProviderId: 'agy',
    aiModel: 'gemini-4-neon-high',
    aiThinkingLevel: 'high',
  });
});

it('upgrades legacy v1 SQLite rows with remarkStyle="off" without failing verification', async () => {
  const { dbPath, open } = await fixture();
  const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' });
  const legacyGame = {
    schemaVersion: 1 as const,
    gameId: 'legacy-v1-remark-off',
    gameRevision: 1,
    phase: 'playing' as const,
    rules,
    moves: [],
    settings: {
      ...settings,
      coachingFrequency: 'mistakes_only' as const,
      remarkStyle: 'off' as unknown as GameSettings['remarkStyle'],
    },
    turns: [],
    banterHistory: [],
    deadStoneVertices: [],
    finalScore: null,
    revisionCheckpoints: [{ gameRevision: 1, moveCount: 0, phase: 'playing' as const }],
    latestEventId: 0,
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
  };

  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    CREATE TABLE games (
      game_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL
    ) STRICT;
  `);
  legacyDb
    .prepare('INSERT INTO games (game_id, payload) VALUES (?, ?)')
    .run(legacyGame.gameId, JSON.stringify(legacyGame));
  legacyDb.close();

  const repo = open();
  await repo.init();
  const loaded = await repo.loadGame(legacyGame.gameId);
  expect(loaded.settings.coachingFrequency).toBe('off');
  expect(loaded.settings.remarkStyle).toBe('standard');
});
