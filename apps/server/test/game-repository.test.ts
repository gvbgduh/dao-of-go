import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SPOILER_SETTINGS, type GameSettings } from '@dao-of-go/shared';
import { createRulesConfig, GoGameSession } from '@dao-of-go/go-core';
import { parseSgfToGame } from '@dao-of-go/go-core/sgf';
import { JsonFileGameRepository } from '../src/repository/json-file-repository.js';
import {
  GameNotFoundError,
  IdempotencyMismatchError,
  InvalidGameIdError,
  RevisionConflictError,
  SupersededAttemptError,
} from '../src/repository/types.js';

const DEFAULT_SETTINGS: GameSettings = {
  flow: 'tutor',
  engineMode: 'offline_demo',
  personaId: 'mentor-seventh-peak-master',
  humanSLProfile: 'rank_10k',
  explicitRankOverride: null,
  theme: 'xianxia',
  spoilerSettings: DEFAULT_SPOILER_SETTINGS,
  aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
  coachingFrequency: 'active',
};

describe('JsonFileGameRepository (WSL ext4 atomic JSON + CAS)', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function makeRepo() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-repo-'));
    tempDirs.push(dir);
    const repo = new JsonFileGameRepository(dir);
    await repo.init();
    return { dir, repo };
  }

  it('cleans orphaned repo temp files on init, blocks symlinks/invalid gameIds, and survives reopening across staged crash boundaries', async () => {
    const { dir, repo } = await makeRepo();
    await fs.writeFile(path.join(dir, '.dao-go-repo.game-1.9999.dead.tmp'), '{"corrupt":', 'utf8');

    const repo2 = new JsonFileGameRepository(dir);
    await repo2.init();
    const afterCleanup = await fs.readdir(dir);
    expect(afterCleanup.some((n) => n.endsWith('.tmp'))).toBe(false);

    await expect(repo2.loadGame('../etc/passwd')).rejects.toBeInstanceOf(InvalidGameIdError);

    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const created = await repo.createGame({ gameId: 'game-1', rules, settings: DEFAULT_SETTINGS });
    expect(created.gameRevision).toBe(1);

    const session = GoGameSession.create(rules);
    const p1 = session.playGtp('B', 'D4');
    if (!p1.ok) throw new Error('expected ok');

    const started = await repo.createOrResumeTurn({
      gameId: 'game-1',
      expectedGameRevision: 1,
      requestId: 'req-1',
      attemptId: 'att-1',
      playerColor: 'B',
      playerMove: p1.move,
      nextPhaseAfterPlayer: 'playing',
      playerMessage: 'How is D4?',
    });
    expect(started.idempotentHit).toBe(false);
    expect(started.game.gameRevision).toBe(2);

    // Reopen fresh repository instance (simulating server restart) & resume with new attemptId!
    const reopened = new JsonFileGameRepository(dir);
    const resumed = await reopened.createOrResumeTurn({
      gameId: 'game-1',
      expectedGameRevision: 1,
      requestId: 'req-1',
      attemptId: 'att-2',
      playerColor: 'B',
      playerMove: p1.move,
      nextPhaseAfterPlayer: 'playing',
      playerMessage: 'How is D4?',
    });
    expect(resumed.idempotentHit).toBe(true);
    expect(resumed.turn.attemptId).toBe('att-2');

    // Old worker with superseded attemptId MUST be fenced!
    const aiPlay = session.playGtp('W', 'F6');
    if (!aiPlay.ok) throw new Error('expected ok');

    await expect(
      reopened.commitEngineTurnResult({
        gameId: 'game-1',
        turnId: started.turn.turnId,
        attemptId: 'att-1',
        expectedGameRevision: 2,
        playerAssessment: null,
        aiColor: 'W',
        aiMove: aiPlay.move,
        nextPhaseAfterAi: 'playing',
        aiAssessment: null,
        candidateShortlist: [],
      }),
    ).rejects.toBeInstanceOf(SupersededAttemptError);

    // Active attempt att-2 succeeds cleanly.
    const afterEngine = await reopened.commitEngineTurnResult({
      gameId: 'game-1',
      turnId: started.turn.turnId,
      attemptId: 'att-2',
      expectedGameRevision: 2,
      playerAssessment: null,
      aiColor: 'W',
      aiMove: aiPlay.move,
      nextPhaseAfterAi: 'playing',
      aiAssessment: null,
      candidateShortlist: [],
    });
    expect(afterEngine.gameRevision).toBe(3);

    // Reusing requestId with different payload rejects loudly.
    const pAlt = GoGameSession.create(rules).playGtp('B', 'E5');
    if (!pAlt.ok) throw new Error('expected ok');
    await expect(
      reopened.createOrResumeTurn({
        gameId: 'game-1',
        expectedGameRevision: 1,
        requestId: 'req-1',
        attemptId: 'att-3',
        playerColor: 'B',
        playerMove: pAlt.move,
        nextPhaseAfterPlayer: 'playing',
        playerMessage: 'How is D4?',
      }),
    ).rejects.toBeInstanceOf(IdempotencyMismatchError);

    const completedResult = await reopened.completeTurnNarration({
      gameId: 'game-1',
      turnId: started.turn.turnId,
      attemptId: 'att-2',
      expectedGameRevision: 3,
      selectedCandidateId: null,
      aiMessage: 'Solid star point.',
      aiMood: 'calm',
      aiCoaching: 'Develop toward the center.',
      speakerName: 'Seventh-Peak Dry Master',
      playerSpeakerName: 'Player',
      containsReminiscenceLore: false,
    });
    expect(completedResult.committed).toBe(true);
    const completed = completedResult.game;
    expect(completed.gameRevision).toBe(4);
    expect(completed.moves.length).toBe(2);

    const completedReplay = await reopened.completeTurnNarration({
      gameId: 'game-1',
      turnId: started.turn.turnId,
      attemptId: 'att-2',
      expectedGameRevision: 3,
      selectedCandidateId: null,
      aiMessage: 'Solid star point.',
      aiMood: 'calm',
      aiCoaching: 'Develop toward the center.',
      speakerName: 'Seventh-Peak Dry Master',
      playerSpeakerName: 'Player',
      containsReminiscenceLore: false,
    });
    expect(completedReplay.committed).toBe(false);
    expect(completedReplay.game).toEqual(completed);

    // Ask idempotency & mismatch check + saveGame monotonic cursor preservation.
    const afterAskRes = await reopened.appendAskBanter({
      gameId: 'game-1',
      expectedGameRevision: 4,
      requestId: 'ask-1',
      playerSpeakerName: 'Player',
      playerQuestion: 'Why F6?',
      aiSpeakerName: 'Master',
      aiMessage: 'Symmetric balance.',
      aiMood: 'calm',
      aiCoaching: null,
      containsReminiscenceLore: false,
    });
    expect(afterAskRes.committed).toBe(true);
    expect(afterAskRes.game.gameRevision).toBe(5);
    await expect(
      reopened.appendAskBanter({
        gameId: 'game-1',
        expectedGameRevision: 4,
        requestId: 'ask-1',
        playerSpeakerName: 'Player',
        playerQuestion: 'CHANGED QUESTION?',
        aiSpeakerName: 'Master',
        aiMessage: 'x',
        aiMood: 'calm',
        aiCoaching: null,
        containsReminiscenceLore: false,
      }),
    ).rejects.toBeInstanceOf(IdempotencyMismatchError);

    const staleSnap = await reopened.loadGame('game-1');
    await reopened.recordLatestEventId('game-1', 15);
    const saved = await reopened.saveGame(staleSnap, 5);
    expect(saved.latestEventId).toBe(15);

    const sgfText = await reopened.exportSgf('game-1');
    const parsed = parseSgfToGame(sgfText);
    expect(parsed.moves.map((m) => [m.color, m.gtpCoord])).toEqual([
      ['B', 'D4'],
      ['W', 'F6'],
    ]);
  });

  it('supports partial undo, undoToRevision preserving scoring/banter boundaries, and fault-injected rename cleanup', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-repo-undo-'));
    tempDirs.push(dir);

    let failNextRename = false;
    const repo = new JsonFileGameRepository(dir, {
      rename: async (oldPath, newPath) => {
        if (failNextRename) {
          failNextRename = false;
          throw new Error('Injected rename EIO');
        }
        await fs.rename(oldPath, newPath);
      },
    });
    await repo.init();

    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    await repo.createGame({ gameId: 'undo-game', rules, settings: DEFAULT_SETTINGS });

    const s = GoGameSession.create(rules);
    const m1 = s.playGtp('B', 'D4');
    const m2 = s.playGtp('W', 'F6');
    const m3 = s.playGtp('B', 'pass');
    const m4 = s.playGtp('W', 'pass');
    if (!m1.ok || !m2.ok || !m3.ok || !m4.ok) throw new Error('expected ok');

    // Turn 1 (B D4, W F6)
    const t1 = await repo.createOrResumeTurn({
      gameId: 'undo-game',
      expectedGameRevision: 1,
      requestId: 'req-t1',
      attemptId: 'a1',
      playerColor: 'B',
      playerMove: m1.move,
      nextPhaseAfterPlayer: 'playing',
      playerMessage: 'Turn 1',
    });
    await repo.commitEngineTurnResult({
      gameId: 'undo-game',
      turnId: t1.turn.turnId,
      attemptId: 'a1',
      expectedGameRevision: 2,
      playerAssessment: null,
      aiColor: 'W',
      aiMove: m2.move,
      nextPhaseAfterAi: 'playing',
      aiAssessment: null,
      candidateShortlist: [],
    });
    const rev4Result = await repo.completeTurnNarration({
      gameId: 'undo-game',
      turnId: t1.turn.turnId,
      attemptId: 'a1',
      expectedGameRevision: 3,
      selectedCandidateId: null,
      aiMessage: 'AI turn 1',
      aiMood: 'calm',
      aiCoaching: null,
      speakerName: 'Master',
      playerSpeakerName: 'Player',
      containsReminiscenceLore: false,
    });
    expect(rev4Result.committed).toBe(true);
    const rev4 = rev4Result.game;
    expect(rev4.gameRevision).toBe(4);

    // Ask at turn 1 (rev 5)
    const rev5Res = await repo.appendAskBanter({
      gameId: 'undo-game',
      expectedGameRevision: 4,
      requestId: 'ask-t1',
      playerSpeakerName: 'Player',
      playerQuestion: 'Question at rev 5',
      aiSpeakerName: 'Master',
      aiMessage: 'Answer at rev 5',
      aiMood: 'calm',
      aiCoaching: null,
      containsReminiscenceLore: false,
    });
    const rev5 = rev5Res.game;
    expect(rev5.gameRevision).toBe(5);

    // Turn 2: consecutive passes enter 'scoring' at rev 7 -> complete at rev 8
    const t2 = await repo.createOrResumeTurn({
      gameId: 'undo-game',
      expectedGameRevision: 5,
      requestId: 'req-t2',
      attemptId: 'a2',
      playerColor: 'B',
      playerMove: m3.move,
      nextPhaseAfterPlayer: 'playing',
      playerMessage: null,
    });
    await repo.commitEngineTurnResult({
      gameId: 'undo-game',
      turnId: t2.turn.turnId,
      attemptId: 'a2',
      expectedGameRevision: 6,
      playerAssessment: null,
      aiColor: 'W',
      aiMove: m4.move,
      nextPhaseAfterAi: 'scoring',
      aiAssessment: null,
      candidateShortlist: [],
    });
    const rev8Result = await repo.completeTurnNarration({
      gameId: 'undo-game',
      turnId: t2.turn.turnId,
      attemptId: 'a2',
      expectedGameRevision: 7,
      selectedCandidateId: null,
      aiMessage: 'Both passed -> scoring.',
      aiMood: 'calm',
      aiCoaching: null,
      speakerName: 'Master',
      playerSpeakerName: 'Player',
      containsReminiscenceLore: false,
    });
    expect(rev8Result.committed).toBe(true);
    const rev8 = rev8Result.game;
    expect(rev8.phase).toBe('scoring');

    // Rename failure must clean up .tmp file and leave repository healthy at rev 8!
    failNextRename = true;
    await expect(
      repo.undoToRevision({ gameId: 'undo-game', expectedGameRevision: 8, targetRevision: 4 }),
    ).rejects.toThrow('Injected rename EIO');
    const leftoverFiles = await fs.readdir(dir);
    expect(leftoverFiles.some((f) => f.endsWith('.tmp'))).toBe(false);

    // undoToRevision(4) prunes turn 2 AND the rev 5 Ask entry cleanly!
    const rev9 = await repo.undoToRevision({
      gameId: 'undo-game',
      expectedGameRevision: 8,
      targetRevision: 4,
    });
    expect(rev9.gameRevision).toBe(9);
    expect(rev9.moves.length).toBe(2);
    expect(rev9.turns.length).toBe(1);
    expect(rev9.banterHistory.some((b) => b.message.includes('Question at rev 5'))).toBe(false);

    // Partial undo to move 1 retains playerMoveNumber=1 on turn 1 while stripping W F6 and AI banter.
    const rev10 = await repo.undoToMoveCount({
      gameId: 'undo-game',
      expectedGameRevision: 9,
      targetMoveCount: 1,
    });
    expect(rev10.gameRevision).toBe(10);
    expect(rev10.moves.map((m) => m.gtpCoord)).toEqual(['D4']);
    expect(rev10.turns.length).toBe(1);
    expect(rev10.turns[0]?.aiMoveGtp).toBeNull();
    expect(rev10.banterHistory.every((b) => b.speakerRole === 'player')).toBe(true);
  });

  it('rejects concurrent CAS races and verifies data/games/*.json is gitignored', async () => {
    const { repo } = await makeRepo();
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    await repo.createGame({ gameId: 'race-game', rules, settings: DEFAULT_SETTINGS });

    const s = GoGameSession.create(rules);
    const m1 = s.playGtp('B', 'D4');
    if (!m1.ok) throw new Error('expected ok');

    const [r1, r2] = await Promise.allSettled([
      repo.createOrResumeTurn({
        gameId: 'race-game',
        expectedGameRevision: 1,
        requestId: 'tab-a',
        attemptId: 'a1',
        playerColor: 'B',
        playerMove: m1.move,
        nextPhaseAfterPlayer: 'playing',
        playerMessage: null,
      }),
      repo.createOrResumeTurn({
        gameId: 'race-game',
        expectedGameRevision: 1,
        requestId: 'tab-b',
        attemptId: 'b1',
        playerColor: 'B',
        playerMove: m1.move,
        nextPhaseAfterPlayer: 'playing',
        playerMessage: null,
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    if (rejected[0]?.status === 'rejected') {
      expect(rejected[0].reason).toBeInstanceOf(RevisionConflictError);
    }

    const out = execFileSync('git', ['check-ignore', 'data/games/test.json'], {
      cwd: path.resolve(process.cwd(), '../..').endsWith('dao-of-go')
        ? path.resolve(process.cwd(), '../..')
        : process.cwd(),
      encoding: 'utf8',
    });
    expect(out.trim()).toBe('data/games/test.json');

    await repo.deleteGame('race-game');
    await expect(repo.loadGame('race-game')).rejects.toThrow(GameNotFoundError);
    await expect(repo.deleteGame('race-game')).rejects.toThrow(GameNotFoundError);
  });

  it('persists human_local settings, silent commentator turns, half-move undo, and Black/White SGF', async () => {
    const { repo } = await makeRepo();
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const created = await repo.createGame({
      gameId: 'local-2p',
      rules,
      settings: {
        ...DEFAULT_SETTINGS,
        opponentMode: 'human_local',
        remarkStyle: 'short_subtext',
      },
    });
    expect(created.settings.opponentMode).toBe('human_local');
    expect(created.settings.remarkStyle).toBe('short_subtext');

    const session = GoGameSession.create(rules);
    const m1 = session.playGtp('B', 'D4');
    if (!m1.ok) throw new Error('expected ok');

    const t1 = await repo.createOrResumeTurn({
      gameId: 'local-2p',
      expectedGameRevision: 1,
      requestId: 'req-b1',
      attemptId: 'att-b1',
      playerColor: 'B',
      playerMove: m1.move,
      nextPhaseAfterPlayer: 'playing',
      playerMessage: null,
    });
    await repo.commitEngineTurnResult({
      gameId: 'local-2p',
      turnId: t1.turn.turnId,
      attemptId: 'att-b1',
      expectedGameRevision: t1.game.gameRevision,
      playerAssessment: null,
      aiColor: null,
      aiMove: null,
      nextPhaseAfterAi: 'playing',
      aiAssessment: null,
      candidateShortlist: [],
    });
    const afterT1 = await repo.completeTurnNarration({
      gameId: 'local-2p',
      turnId: t1.turn.turnId,
      attemptId: 'att-b1',
      expectedGameRevision: t1.game.gameRevision + 1,
      selectedCandidateId: null,
      aiMessage: 'Quietly staking the star point.',
      aiMood: 'calm',
      aiCoaching: null,
      speakerName: 'Seventh-Peak Dry Master',
      playerSpeakerName: 'Black',
      containsReminiscenceLore: false,
    });
    expect(afterT1.game.banterHistory).toHaveLength(1);

    const m2 = session.playGtp('W', 'F6');
    if (!m2.ok) throw new Error('expected ok');
    const t2 = await repo.createOrResumeTurn({
      gameId: 'local-2p',
      expectedGameRevision: afterT1.game.gameRevision,
      requestId: 'req-w1',
      attemptId: 'att-w1',
      playerColor: 'W',
      playerMove: m2.move,
      nextPhaseAfterPlayer: 'playing',
      playerMessage: null,
    });
    await repo.commitEngineTurnResult({
      gameId: 'local-2p',
      turnId: t2.turn.turnId,
      attemptId: 'att-w1',
      expectedGameRevision: t2.game.gameRevision,
      playerAssessment: null,
      aiColor: null,
      aiMove: null,
      nextPhaseAfterAi: 'playing',
      aiAssessment: null,
      candidateShortlist: [],
    });
    const afterT2 = await repo.completeTurnNarration({
      gameId: 'local-2p',
      turnId: t2.turn.turnId,
      attemptId: 'att-w1',
      expectedGameRevision: t2.game.gameRevision + 1,
      selectedCandidateId: null,
      aiMessage: null,
      aiMood: null,
      aiCoaching: null,
      speakerName: 'Seventh-Peak Dry Master',
      playerSpeakerName: 'White',
      containsReminiscenceLore: false,
    });
    expect(afterT2.game.turns[1]?.phase).toBe('complete');
    expect(afterT2.game.turns[1]?.aiMessage).toBeNull();
    expect(afterT2.game.banterHistory).toHaveLength(1);

    const summaries = await repo.listGames();
    expect(summaries.find((g) => g.gameId === 'local-2p')?.opponentMode).toBe('human_local');
    const sgf = await repo.exportSgf('local-2p');
    expect(sgf).toContain('PB[Black]');
    expect(sgf).toContain('PW[White]');

    // Half-move undo removes White's Turn 2 while keeping Black's Turn 1 referee remark intact.
    const undone = await repo.undoToMoveCount({
      gameId: 'local-2p',
      expectedGameRevision: afterT2.game.gameRevision,
      targetMoveCount: 1,
    });
    expect(undone.moves.map((m) => m.gtpCoord)).toEqual(['D4']);
    expect(undone.turns).toHaveLength(1);
    expect(undone.turns[0]?.aiMessage).toBe('Quietly staking the star point.');
    expect(undone.banterHistory).toHaveLength(1);
  });
});
