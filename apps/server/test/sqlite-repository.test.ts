import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { GameSettings } from '@dao-of-go/shared';
import { createRulesConfig, GoGameSession, scoreGame } from '@dao-of-go/go-core';
import { parseSgfToGame } from '@dao-of-go/go-core/sgf';
import { createConfiguredServer } from '../src/index.js';
import { JsonFileGameRepository } from '../src/repository/json-file-repository.js';
import { migrateJsonGamesToSqlite } from '../src/repository/migrate.js';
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
  const asked = await other.appendAskBanter(ask);
  expect(asked.gameRevision).toBe(5);
  expect(await other.appendAskBanter(ask)).toEqual(asked);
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
