import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  createRulesConfig,
  GoGameSession,
  IncompatibleRulesWarningError,
  OfflineDemoEngineAdapter,
  sampleHumanSLMove,
} from '../src/index.js';
import {
  KataGoQueryCancelledError,
  KataGoSupervisor,
  renderKataGoAnalysisConfig,
  type KataGoProcessTransport,
} from '../src/engine/katago-supervisor.js';

class MockKataGoChild extends EventEmitter implements KataGoProcessTransport {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly received: Array<Record<string, unknown>> = [];
  private buffer = '';

  constructor(
    private readonly onMessage: (msg: Record<string, unknown>, child: MockKataGoChild) => void,
  ) {
    super();
    this.stdin.setEncoding('utf8');
    this.stdin.on('data', (chunk: string) => {
      this.buffer += chunk;
      let idx = this.buffer.indexOf('\n');
      while (idx >= 0) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (line) {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          this.received.push(parsed);
          this.onMessage(parsed, this);
        }
        idx = this.buffer.indexOf('\n');
      }
    });
  }

  emitSplitStdout(jsonText: string, chunkSize = 7): void {
    const full = `${jsonText}\n`;
    for (let i = 0; i < full.length; i += chunkSize) {
      this.stdout.write(full.slice(i, i + chunkSize));
    }
  }

  kill(): boolean {
    this.emit('close', 0, null);
    return true;
  }
}

describe('KataGo + Human-SL supervisor, policy sampler & OfflineDemoEngineAdapter', () => {
  it('samples Human-SL policy including pass slot filtered through legality without moveInfos[0] fallback', () => {
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const session = GoGameSession.create(rules);
    session.playGtp('B', 'E5'); // [4,4] now occupied!

    // Give humanPolicy huge weight on occupied [4,4] (illegal!) and positive weight on [3,3] (D6) and pass slot (81).
    const humanPolicy = new Array<number>(82).fill(0);
    humanPolicy[4 * 9 + 4] = 0.90; // illegal occupied spot!
    humanPolicy[3 * 9 + 3] = 0.04; // D6
    humanPolicy[81] = 0.06;        // pass slot!

    const pickStone = sampleHumanSLMove({
      session,
      mover: 'W',
      gameRevision: 7,
      humanPolicy,
      moveInfos: [{ move: 'C3', visits: 200, winrate: 0.49, scoreLead: -0.2, order: 0 }],
      randomFn: () => 0.1, // falls in [0, 0.04) -> D6 (never occupied E5, never C3)
    });
    expect(pickStone.samplingSource).toBe('human_sl_policy');
    expect(pickStone.chosenMove.gtpCoord).toBe('D6');
    expect(pickStone.chosenMove.gameRevision).toBe(7);

    const pickPass = sampleHumanSLMove({
      session,
      mover: 'W',
      gameRevision: 7,
      humanPolicy,
      moveInfos: [{ move: 'C3', visits: 200, winrate: 0.49, scoreLead: -0.2, order: 0 }],
      randomFn: () => 0.95, // falls in pass slot 81!
    });
    expect(pickPass.samplingSource).toBe('human_sl_policy');
    expect(pickPass.chosenMove.isPass).toBe(true);
    expect(pickPass.chosenMove.gtpCoord).toBe('pass');
  });

  it('handles split JSON chunks, stderr floods, ponder cache, allowMoves, terminate+noResults, and crash generation bump', async () => {
    expect(renderKataGoAnalysisConfig()).toContain('reportAnalysisWinratesAs = BLACK');

    let childInstance!: MockKataGoChild;
    let spawnCount = 0;

    const supervisor = new KataGoSupervisor({
      modelPath: 'std.bin.gz',
      humanModelPath: 'human.bin.gz',
      queryTimeoutMs: 2_000,
      warmupTimeoutMs: 2_000,
      spawnProcess: () => {
        spawnCount++;
        childInstance = new MockKataGoChild((msg, child) => {
          // Simulate heavy stderr flood during queries to ensure continuous drain avoids deadlock.
          child.stderr.write('KataGo tuning log line...\n'.repeat(20));

          if (msg.action === 'terminate') {
            child.emitSplitStdout(
              JSON.stringify({ id: msg.id, action: 'terminate', terminateId: msg.terminateId }),
            );
            // Emit late final noResults for the terminated query ID (must be safely ignored).
            child.emitSplitStdout(
              JSON.stringify({ id: msg.terminateId, noResults: true, isDuringSearch: false }),
            );
            return;
          }

          const id = String(msg.id);
          const turnNumber = Array.isArray(msg.moves) ? msg.moves.length : 0;
          if (id.startsWith('warmup_')) {
            const hpWarm = new Array<number>(82).fill(0);
            hpWarm[40] = 1.0;
            child.emitSplitStdout(
              JSON.stringify({
                id,
                turnNumber,
                isDuringSearch: false,
                rootInfo: { visits: 1, winrate: 0.5, scoreLead: 0 },
                moveInfos: [],
                humanPolicy: hpWarm,
              }),
            );
            return;
          }

          if (id.includes('warn_test')) {
            child.emitSplitStdout(
              JSON.stringify({ id, turnNumber, warning: 'Rule mismatch warning' }),
            );
            return;
          }

          if (Array.isArray(msg.allowMoves)) {
            const targetMove = ((msg.allowMoves[0] as { moves: string[] }).moves[0]) ?? 'D4';
            child.emitSplitStdout(
              JSON.stringify({
                id,
                turnNumber,
                isDuringSearch: false,
                rootInfo: { visits: 40, winrate: 0.45, scoreLead: -1.5 },
                moveInfos: [
                  { move: targetMove, visits: 40, winrate: 0.45, scoreLead: -1.5, order: 0 },
                ],
              }),
            );
            return;
          }

          if (msg.holdOpen) {
            return;
          }

          // Normal analysis reply with humanPolicy included!
          const hp = new Array<number>(82).fill(0);
          hp[5 * 9 + 5] = 0.7; // F4
          hp[3 * 9 + 3] = 0.3; // D6
          child.emitSplitStdout(
            JSON.stringify({
              id,
              turnNumber,
              isDuringSearch: false,
              rootInfo: { visits: 150, winrate: 0.55, scoreLead: 1.2 },
              moveInfos: [
                { move: 'E5', visits: 110, winrate: 0.58, scoreLead: 2.0, order: 0, pv: ['E5', 'D4'] },
                { move: 'D4', visits: 35, winrate: 0.52, scoreLead: 0.5, order: 1, pv: ['D4'] },
              ],
              humanPolicy: hp,
            }),
          );
        });
        return childInstance;
      },
    });

    await supervisor.start();
    expect(supervisor.isReady()).toBe(true);
    expect(supervisor.getDaemonGeneration()).toBe(1);
    expect(supervisor.getRecentStderr().length).toBeGreaterThan(0);

    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const parentSession = GoGameSession.create(rules);
    const childSession = GoGameSession.replayFromPrefix(rules, []);
    // Play C3 (unsampled in mock moveInfos!) so supervisor triggers allowMoves query!
    const playRes = childSession.playGtp('B', 'C3');
    expect(playRes.ok).toBe(true);
    if (!playRes.ok) throw new Error('expected ok');

    // Verify speculative ponder populates cache.
    await supervisor.ponderPosition(parentSession, 'B', 'katago_human_sl', 'rank_15k', 150);
    expect(supervisor.getPonderCacheSize()).toBe(1);

    const turnOut = await supervisor.analyzeAndSampleTurn({
      session: childSession,
      parentSession,
      playerMove: playRes.move,
      playerMover: 'B',
      engineMode: 'katago_human_sl',
      humanSLProfile: 'rank_15k',
      gameRevision: 3,
      tacticalFacts: playRes.tacticalFacts,
      maxVisits: 150,
      randomFn: () => 0.1,
    });

    // Check explicit allowMoves was queried for unsampled C3!
    expect(childInstance.received.some((m) => Array.isArray(m.allowMoves))).toBe(true);
    expect(turnOut.playerAssessment.playedMoveVisits).toBe(40);
    expect(turnOut.playerAssessment.scoreLoss).toBeCloseTo(3.5); // 2.0 best - (-1.5) played
    expect(turnOut.aiSelection.samplingSource).toBe('human_sl_policy');
    expect(['F4', 'D6']).toContain(turnOut.aiSelection.chosenMove.gtpCoord);

    // Check explicit rules JSON & includePolicy: true were sent.
    const sentQuery = childInstance.received.find((m) => Array.isArray(m.moves) && !String(m.id).startsWith('warmup_'));
    expect(sentQuery?.includePolicy).toBe(true);
    expect(sentQuery?.rules).toEqual({
      ko: 'POSITIONAL',
      scoring: 'AREA',
      suicide: false,
      tax: 'NONE',
      hasButton: false,
      friendlyPassOk: true,
      whiteHandicapBonus: '0',
    });

    // Simulate cancelling a real in-flight query -> promise MUST reject immediately instead of hanging!
    const internalSend = (supervisor as unknown as {
      sendRawQuery: (p: Record<string, unknown> & { id: string }, t: number) => Promise<unknown>;
    }).sendRawQuery.bind(supervisor);

    const inflight = internalSend({ id: 'inflight_cancel_1', holdOpen: true }, 0);
    await new Promise((r) => setImmediate(r));
    await supervisor.terminateQuery('inflight_cancel_1');
    await expect(inflight).rejects.toBeInstanceOf(KataGoQueryCancelledError);
    expect(childInstance.received.some((m) => m.action === 'terminate')).toBe(true);

    // Verify incompatible rule warnings fail closed.
    await expect(internalSend({ id: 'warn_test_1' }, 0)).rejects.toBeInstanceOf(
      IncompatibleRulesWarningError,
    );

    // Simulate unexpected daemon crash -> generation bumps on restart.
    childInstance.emit('close', 1, 'SIGKILL');
    await new Promise((r) => setTimeout(r, 10));
    expect(supervisor.isReady()).toBe(false);

    await supervisor.start();
    expect(spawnCount).toBe(2);
    expect(supervisor.getDaemonGeneration()).toBe(2);
    await supervisor.shutdown();
  });

  it('OfflineDemoEngineAdapter produces legal moves and offline_demo unknown quality', () => {
    const adapter = new OfflineDemoEngineAdapter();
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const session = GoGameSession.create(rules);
    const play = session.playGtp('B', 'D4');
    expect(play.ok).toBe(true);
    if (!play.ok) throw new Error('expected ok');

    const selection = adapter.selectCandidateShortlist(session, 'W', 2);
    expect(selection.candidates).toHaveLength(6);
    expect(selection.candidates.every((c) => Boolean(c.tacticalFacts?.summary))).toBe(true);
    expect(selection.chosenMove.gameRevision).toBe(2);
    expect(session.validateVertex('W', selection.chosenMove.vertex)).toBeNull();

    const assessment = adapter.assessMove(session, 'B', 'rank_15k', play.tacticalFacts);
    expect(assessment.moveQuality).toBeNull();
    expect(assessment.unknownReason).toBe('offline_demo');
  });

  it('issues dedicated allowMoves queries capped at visits without policy/ownership for thin bestMove and absent playedMove', async () => {
    const allowMeta: Array<{ move: string; maxVisits: unknown; includePolicy: unknown; includeOwnership: unknown }> = [];
    const supervisor = new KataGoSupervisor({
      modelPath: 'std.bin.gz',
      humanModelPath: 'human.bin.gz',
      queryTimeoutMs: 2_000,
      warmupTimeoutMs: 2_000,
      maxVisits: 25,
      spawnProcess: () => {
        const child = new MockKataGoChild((msg, c) => {
          const id = String(msg.id);
          const turnNumber = Array.isArray(msg.moves) ? msg.moves.length : 0;
          if (id.startsWith('warmup_')) {
            const hpWarm = new Array<number>(82).fill(0);
            hpWarm[40] = 1;
            c.emitSplitStdout(JSON.stringify({
              id, turnNumber, isDuringSearch: false,
              rootInfo: { visits: 1, winrate: 0.5, scoreLead: 0 },
              moveInfos: [], humanPolicy: hpWarm,
            }));
            return;
          }
          if (Array.isArray(msg.allowMoves)) {
            const move = ((msg.allowMoves[0] as { moves: string[] }).moves[0]) ?? 'D4';
            allowMeta.push({
              move,
              maxVisits: msg.maxVisits,
              includePolicy: msg.includePolicy,
              includeOwnership: msg.includeOwnership,
            });
            const scoreLead = move === 'G7' ? 3.5 : -1.0;
            c.emitSplitStdout(JSON.stringify({
              id, turnNumber, isDuringSearch: false,
              rootInfo: { visits: Number(msg.maxVisits), winrate: 0.55, scoreLead },
              moveInfos: [{ move, visits: Number(msg.maxVisits), winrate: 0.55, scoreLead, order: 0 }],
            }));
            return;
          }
          const hp = new Array<number>(82).fill(0);
          hp[30] = 1; // D6 (unoccupied after B E5)
          c.emitSplitStdout(JSON.stringify({
            id, turnNumber, isDuringSearch: false,
            rootInfo: { visits: 25, winrate: 0.6, scoreLead: 3.2 },
            moveInfos: [{ move: 'G7', visits: 11, winrate: 0.6, scoreLead: 3.2, order: 0 }],
            humanPolicy: hp,
          }));
        });
        return child;
      },
    });
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const parentSession = GoGameSession.create(rules);
    const childSession = GoGameSession.replayFromPrefix(rules, []);
    const play = childSession.playGtp('B', 'C3');
    if (!play.ok) throw new Error('expected legal move');
    const out = await supervisor.analyzeAndSampleTurn({
      parentSession,
      session: childSession,
      playerMove: play.move,
      playerMover: 'B',
      engineMode: 'katago_human_sl',
      humanSLProfile: 'rank_15k',
      gameRevision: 2,
      tacticalFacts: play.tacticalFacts,
      maxVisits: 25,
      randomFn: () => 0.1,
    });
    expect(allowMeta).toEqual([
      { move: 'G7', maxVisits: 25, includePolicy: false, includeOwnership: false },
      { move: 'C3', maxVisits: 25, includePolicy: false, includeOwnership: false },
    ]);
    expect(out.playerAssessment.unknownReason).toBeNull();
    expect(out.playerAssessment.moveQuality).toBe('blunder');
    expect(out.playerAssessment.scoreLoss).toBeCloseTo(4.5);
    await supervisor.shutdown();
  });

  it('builds a generic 6-candidate menu preserving natural rank sample at cand_1 plus engine_strong options and tacticalFacts', () => {
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const session = GoGameSession.create(rules);
    session.playGtp('B', 'B9');
    session.playGtp('W', 'E5');
    session.playGtp('B', 'C9');

    // A9 [0,0] is a 1-liberty self-atari; Human-SL gives it 85% weight -> natural cand_1 MUST remain A9 (zero guardrails!).
    const hp = new Array<number>(82).fill(0);
    hp[0] = 0.85;           // A9 (self-atari)
    hp[4 * 9 + 6] = 0.06;   // G5
    hp[3 * 9 + 3] = 0.04;   // D6
    hp[5 * 9 + 5] = 0.03;   // F4
    hp[2 * 9 + 2] = 0.02;   // C7

    const picked = sampleHumanSLMove({
      session,
      mover: 'W',
      gameRevision: 4,
      humanPolicy: hp,
      moveInfos: [
        { move: 'G7', visits: 50, winrate: 0.55, scoreLead: -2.0, order: 0 },
        { move: 'C3', visits: 40, winrate: 0.52, scoreLead: -1.5, order: 1 },
        { move: 'G5', visits: 20, winrate: 0.50, scoreLead: 0.0, order: 2 },
      ],
      randomFn: () => 0.01,
    });

    expect(picked.candidates).toHaveLength(6);
    expect(picked.chosenMove.gtpCoord).toBe('A9');
    expect(picked.candidates[0]?.styleTag).toBe('human_sl_sampled');
    expect(picked.candidates[0]?.tacticalFacts?.isSelfAtari).toBe(true);
    expect(picked.candidates.slice(1, 4).map((c) => c.styleTag)).toEqual([
      'human_sl_alternative',
      'human_sl_alternative',
      'human_sl_alternative',
    ]);
    expect(picked.candidates.slice(4, 6).map((c) => c.gtpCoord)).toEqual(['G7', 'C3']);
    expect(picked.candidates.slice(4, 6).map((c) => c.styleTag)).toEqual([
      'engine_strong',
      'engine_strong',
    ]);
    for (const c of picked.candidates) {
      expect(c.tacticalFacts?.summary).toBeTruthy();
    }

    // Even when top engine moves overlap highest-weight Human-SL alternatives, engine_strong stays reserved!
    const overlapPick = sampleHumanSLMove({
      session,
      mover: 'W',
      gameRevision: 4,
      humanPolicy: hp,
      moveInfos: [
        { move: 'G5', visits: 60, winrate: 0.55, scoreLead: -1.0, order: 0 },
        { move: 'D6', visits: 50, winrate: 0.53, scoreLead: -1.2, order: 1 },
      ],
      randomFn: () => 0.01,
    });
    expect(overlapPick.candidates.filter((c) => c.styleTag === 'engine_strong').map((c) => c.gtpCoord)).toEqual([
      'G5',
      'D6',
    ]);
  });

  it('coalesces concurrent cold analyzePosition calls for the same key into one engine query', async () => {
    let queryCount = 0;
    const supervisor = new KataGoSupervisor({
      modelPath: '/fake/model.bin.gz',
      queryTimeoutMs: 2_000,
      warmupTimeoutMs: 2_000,
      spawnProcess: () =>
        new MockKataGoChild((msg, child) => {
          const id = String(msg.id ?? '');
          if (id.startsWith('warmup_')) {
            child.emitSplitStdout(
              JSON.stringify({
                id,
                turnNumber: 0,
                isDuringSearch: false,
                rootInfo: { visits: 1, winrate: 0.5, scoreLead: 0 },
                moveInfos: [],
              }),
            );
            return;
          }
          queryCount += 1;
          setTimeout(() => {
            child.emitSplitStdout(
              JSON.stringify({
                id,
                turnNumber: 0,
                isDuringSearch: false,
                rootInfo: { visits: 20, winrate: 0.52, scoreLead: 0.4 },
                moveInfos: [{ move: 'E5', visits: 20, winrate: 0.52, scoreLead: 0.4, order: 0 }],
              }),
            );
          }, 25);
        }),
    });
    try {
      const rules = createRulesConfig({ boardSize: 9, komi: 6.5 });
      const session = GoGameSession.create(rules);
      const [a, b] = await Promise.all([
        supervisor.analyzePosition(session, 'B', 'katago_standard', 'rank_9d', 20),
        supervisor.analyzePosition(session, 'B', 'katago_standard', 'rank_9d', 20),
      ]);
      expect(queryCount).toBe(1);
      expect(a).toEqual(b);
    } finally {
      await supervisor.shutdown();
    }
  });

  it('forwards humanSLRootExploreProbWeightless only for human-SL mode and isolates ponderCache keys', async () => {
    const received: Array<Record<string, unknown>> = [];
    const supervisor = new KataGoSupervisor({
      modelPath: '/fake/model.bin.gz',
      humanModelPath: '/fake/human.bin.gz',
      queryTimeoutMs: 2_000,
      warmupTimeoutMs: 2_000,
      spawnProcess: () =>
        new MockKataGoChild((msg, child) => {
          const id = String(msg.id ?? '');
          if (!id.startsWith('warmup_')) {
            received.push(msg);
          }
          const hp = new Array<number>(82).fill(0);
          hp[30] = 1; // D6 (unoccupied after B E5)
          child.emitSplitStdout(
            JSON.stringify({
              id,
              turnNumber: Array.isArray(msg.moves) ? msg.moves.length : 0,
              isDuringSearch: false,
              rootInfo: { visits: 20, winrate: 0.5, scoreLead: 0 },
              moveInfos: [{ move: 'E5', visits: 20, winrate: 0.5, scoreLead: 0, order: 0 }],
              humanPolicy: hp,
            }),
          );
        }),
    });
    try {
      const rules = createRulesConfig({ boardSize: 9, komi: 6.5 });
      const session = GoGameSession.create(rules);
      await supervisor.analyzePosition(session, 'B', 'katago_human_sl', 'rank_18k', 20);
      await supervisor.analyzePosition(session, 'B', 'katago_human_sl', 'rank_18k', 20, undefined, {
        humanSLRootExploreProbWeightless: 0.5,
      });
      await supervisor.analyzePosition(session, 'B', 'katago_standard', 'rank_18k', 20, undefined, {
        humanSLRootExploreProbWeightless: 0.5,
      });
      expect(received).toHaveLength(3);
      expect((received[0]!.overrideSettings as Record<string, unknown>).humanSLRootExploreProbWeightless).toBeUndefined();
      expect((received[1]!.overrideSettings as Record<string, unknown>).humanSLRootExploreProbWeightless).toBe(0.5);
      expect((received[2]!.overrideSettings as Record<string, unknown>).humanSLRootExploreProbWeightless).toBeUndefined();
    } finally {
      await supervisor.shutdown();
    }
  });

  it('keeps beforeAnalysis on match humanSLProfile while applying afterHumanSLProfile and explore only to afterAnalysis', async () => {
    const received: Array<{ readonly profile: unknown; readonly explore: unknown }> = [];
    const supervisor = new KataGoSupervisor({
      modelPath: '/fake/model.bin.gz',
      humanModelPath: '/fake/human.bin.gz',
      queryTimeoutMs: 2_000,
      warmupTimeoutMs: 2_000,
      spawnProcess: () =>
        new MockKataGoChild((msg, child) => {
          const id = String(msg.id ?? '');
          if (!id.startsWith('warmup_')) {
            const ov = (msg.overrideSettings ?? {}) as Record<string, unknown>;
            received.push({
              profile: ov.humanSLProfile,
              explore: ov.humanSLRootExploreProbWeightless,
            });
          }
          const hp = new Array<number>(82).fill(0);
          hp[30] = 1; // D6 (unoccupied after B E5)
          child.emitSplitStdout(
            JSON.stringify({
              id,
              turnNumber: Array.isArray(msg.moves) ? msg.moves.length : 0,
              isDuringSearch: false,
              rootInfo: { visits: 20, winrate: 0.5, scoreLead: 0 },
              moveInfos: [{ move: 'E5', visits: 20, winrate: 0.5, scoreLead: 0, order: 0 }],
              humanPolicy: hp,
            }),
          );
        }),
    });
    try {
      const rules = createRulesConfig({ boardSize: 9, komi: 6.5 });
      const parentSession = GoGameSession.create(rules);
      const afterSession = GoGameSession.create(rules);
      const playRes = afterSession.playGtp('B', 'E5');
      if (!playRes.ok) throw new Error('Expected legal E5');
      const output = await supervisor.analyzeAndSampleTurn({
        parentSession,
        session: afterSession,
        playerMover: 'B',
        playerMove: playRes.move,
        tacticalFacts: playRes.tacticalFacts,
        engineMode: 'katago_human_sl',
        humanSLProfile: 'rank_10k',
        afterHumanSLProfile: 'rank_18k',
        humanSLRootExploreProbWeightless: 0.5,
        gameRevision: 2,
        maxVisits: 20,
      });
      expect(output.playerAssessment.humanSLProfile).toBe('rank_10k');
      expect(received[0]).toEqual({ profile: 'rank_10k', explore: undefined });
      expect(received[1]).toEqual({ profile: 'rank_18k', explore: 0.5 });
    } finally {
      await supervisor.shutdown();
    }
  });

  it('runs Stage 2 brilliant verification probes on played move and shallow runner-up when low humanPolicy move leads', async () => {
    const probedMoves: Array<{ readonly move: string; readonly maxVisits: unknown }> = [];
    const supervisor = new KataGoSupervisor({
      modelPath: '/fake/model.bin.gz',
      humanModelPath: '/fake/human.bin.gz',
      queryTimeoutMs: 2_000,
      warmupTimeoutMs: 2_000,
      maxVisits: 120,
      spawnProcess: () =>
        new MockKataGoChild((msg, child) => {
          const id = String(msg.id ?? '');
          const turnNumber = Array.isArray(msg.moves) ? msg.moves.length : 0;
          if (id.startsWith('warmup_')) {
            const hpWarm = new Array<number>(82).fill(0);
            hpWarm[40] = 1;
            child.emitSplitStdout(JSON.stringify({
              id, turnNumber, isDuringSearch: false,
              rootInfo: { visits: 1, winrate: 0.5, scoreLead: 0 },
              moveInfos: [], humanPolicy: hpWarm,
            }));
            return;
          }
          if (Array.isArray(msg.allowMoves)) {
            const target = ((msg.allowMoves[0] as { moves: string[] }).moves[0]) ?? '';
            probedMoves.push({ move: target, maxVisits: msg.maxVisits });
            const scoreLead = target === 'E5' ? 3.2 : -0.4;
            child.emitSplitStdout(JSON.stringify({
              id, turnNumber, isDuringSearch: false,
              rootInfo: { visits: Number(msg.maxVisits), winrate: 0.55, scoreLead },
              moveInfos: [{ move: target, visits: Number(msg.maxVisits), winrate: 0.55, scoreLead, order: 0 }],
            }));
            return;
          }
          const hp = new Array<number>(82).fill(0.01);
          hp[4 * 9 + 4] = 0.01;
          hp[3 * 9 + 3] = 0.5;
          child.emitSplitStdout(JSON.stringify({
            id, turnNumber, isDuringSearch: false,
            rootInfo: { visits: 120, winrate: 0.51, scoreLead: 0.2 },
            moveInfos: [
              { move: 'E5', visits: 30, winrate: 0.61, scoreLead: 3.0, order: 0 },
              { move: 'D4', visits: 10, winrate: 0.48, scoreLead: -0.5, order: 1 },
            ],
            humanPolicy: hp,
          }));
        }),
    });
    try {
      const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
      const parentSession = GoGameSession.create(rules);
      const childSession = GoGameSession.create(rules);
      const playRes = childSession.playGtp('B', 'E5');
      if (!playRes.ok) throw new Error('expected legal E5');
      const output = await supervisor.analyzeAndSampleTurn({
        parentSession,
        session: childSession,
        playerMover: 'B',
        playerMove: playRes.move,
        tacticalFacts: playRes.tacticalFacts,
        engineMode: 'katago_human_sl',
        humanSLProfile: 'rank_10k',
        gameRevision: 2,
        maxVisits: 120,
        randomFn: () => 0.1,
      });
      expect(probedMoves).toEqual([
        { move: 'E5', maxVisits: 80 },
        { move: 'D4', maxVisits: 50 },
      ]);
      expect(output.playerAssessment.moveQuality).toBe('brilliant');
      expect(output.playerAssessment.playedMoveVisits).toBe(80);
      expect(output.beforePlayerSnapshot?.rootInfo?.visits).toBe(120);
      expect(output.aiMoveAssessmentSnapshot?.rootInfo?.visits).toBe(120);

      // Constrained probeCandidateMoves MUST NOT pollute ponderCache used by analyzePosition.
      const beforeCacheSize = supervisor.getPonderCacheSize();
      const probed = await supervisor.probeCandidateMoves({
        session: childSession,
        mover: 'W',
        engineMode: 'katago_human_sl',
        humanSLProfile: 'rank_10k',
        candidateMoves: ['C3'],
        maxVisits: 40,
      });
      expect(probed).not.toBeNull();
      expect(supervisor.getPonderCacheSize()).toBe(beforeCacheSize);
    } finally {
      await supervisor.shutdown();
    }
  });

  it('reports GPU vs CPU backends accurately via isGpuBackend()', () => {
    const mk = (backend?: 'cuda' | 'opencl' | 'metal' | 'tensorrt' | 'eigen' | 'eigenavx2') =>
      new KataGoSupervisor({ modelPath: 'std.bin.gz', backend });
    expect(mk('cuda').isGpuBackend()).toBe(true);
    expect(mk('opencl').isGpuBackend()).toBe(true);
    expect(mk('metal').isGpuBackend()).toBe(true);
    expect(mk('tensorrt').isGpuBackend()).toBe(true);
    expect(mk('eigen').isGpuBackend()).toBe(false);
    expect(mk('eigenavx2').isGpuBackend()).toBe(false);
    expect(mk(undefined).isGpuBackend()).toBe(false);
  });
});
