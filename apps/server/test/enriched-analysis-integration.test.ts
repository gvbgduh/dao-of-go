import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRulesConfig, GoGameSession } from '@dao-of-go/go-core';
import type { KataGoSupervisor } from '@dao-of-go/go-core/katago';
import { loadCuratedRosterFromDisk } from '../src/ai/fellow-daoists-bridge.js';
import { AiOrchestrator } from '../src/ai/orchestrator.js';
import type { AiProvider } from '../src/ai/types.js';
import { GameService } from '../src/http/game-service.js';
import { SseHub } from '../src/http/sse-hub.js';
import { IdempotencyMismatchError, RevisionConflictError } from '../src/repository/types.js';
import { SqliteGameRepository } from '../src/repository/sqlite-repository.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

function makeMockKataGo(overrides?: {
  onAnalyze?: () => Promise<unknown> | unknown;
}) {
  let analyzeCalls = 0;
  let probeCalls = 0;
  const mock = {
    isGpuBackend: () => true,
    async analyzePosition() {
      analyzeCalls += 1;
      if (overrides?.onAnalyze) return overrides.onAnalyze();
      return {
        rootInfo: { visits: 120, winrate: 0.55, scoreLead: 1.5 },
        moveInfos: [
          { move: 'F5', visits: 80, winrate: 0.55, scoreLead: 1.5, order: 0, pv: ['F5', 'G5'] },
          { move: 'C3', visits: 30, winrate: 0.5, scoreLead: 0.2, order: 1, pv: ['C3'] },
        ],
        ownership: new Array<number>(81).fill(0),
      };
    },
    async analyzeAndSampleTurn(input: {
      parentSession: GoGameSession;
      session: GoGameSession;
      gameRevision: number;
      playerMove: { gtpCoord: string };
    }) {
      analyzeCalls += 2;
      const before = {
        rootInfo: { visits: 120, winrate: 0.5, scoreLead: 0.0 },
        moveInfos: [{ move: 'E5', visits: 90, winrate: 0.5, scoreLead: 0.0, order: 0, pv: ['E5', 'D5'] }],
        ownership: new Array<number>(81).fill(0),
      };
      const after = {
        rootInfo: { visits: 120, winrate: 0.52, scoreLead: 0.5 },
        moveInfos: [{ move: 'D5', visits: 90, winrate: 0.52, scoreLead: 0.5, order: 0, pv: ['D5', 'E6'] }],
        ownership: new Array<number>(81).fill(0),
      };
      const cand = {
        candidateId: 'cand_1',
        gtpCoord: 'D5',
        sgfCoord: 'de',
        vertex: [3, 4] as const,
        isPass: false,
        gameRevision: input.gameRevision,
        humanPolicy: 0.45,
        prior: 0.4,
        winrate: 0.52,
        scoreLead: 0.5,
        pv: ['D5', 'E6'],
        styleTag: 'human_sl_sampled' as const,
      };
      return {
        playerAssessment: {
          assessorTier: 'katago_dual' as const,
          engineMode: 'katago_human_sl' as const,
          humanSLProfile: 'rank_10k' as const,
          moveQuality: 'good' as const,
          unknownReason: null,
          winrateBefore: 0.5,
          winrateAfter: 0.52,
          scoreLeadBefore: 0,
          scoreLeadAfter: 0.5,
          scoreLoss: 0.0,
          humanPolicy: 0.35,
          playedMoveVisits: 90,
          topPlayerAlternatives: [{ gtpCoord: input.playerMove.gtpCoord, scoreLead: 0.5, winrate: 0.52, pv: ['E5', 'D5'] }],
          tacticalFacts: {
            capturedStones: 0,
            isSelfAtari: false,
            isKoCapture: false,
            adjacentAtariCount: 0,
            libertiesAfter: 4,
            summary: '4 liberties',
          },
        },
        aiSelection: {
          chosenMove: cand,
          candidates: [cand],
          samplingSource: 'human_sl_policy' as const,
        },
        beforePlayerSnapshot: before,
        aiMoveAssessmentSnapshot: after,
      };
    },
    async probeCandidateMoves() {
      probeCalls += 1;
      return {
        rootInfo: { visits: 40, winrate: 0.48, scoreLead: -0.5 },
        moveInfos: [{ move: 'E6', visits: 40, winrate: 0.48, scoreLead: -0.5, order: 0, pv: ['E6'] }],
      };
    },
    async ponderPosition() {},
  };
  return {
    mock: mock as unknown as KataGoSupervisor,
    getCounts: () => ({ analyzeCalls, probeCalls }),
    resetCounts: () => {
      analyzeCalls = 0;
      probeCalls = 0;
    },
  };
}

describe('enriched analysis integration (SQLite, GameService & Orchestrator)', () => {
  it('persists explicit enrichedAnalysis=false across unrelated patches and SQLite reopen', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-enriched-sql-'));
    const dbPath = path.join(dir, 'test.sqlite');
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));

    const repo1 = new SqliteGameRepository(dbPath);
    await repo1.init();
    const catalog = await loadCuratedRosterFromDisk();
    const svc1 = new GameService({
      repo: repo1,
      orchestrator: new AiOrchestrator({ catalog }),
      catalog,
      sseHub: new SseHub({ maxBufferSize: 32, keepaliveIntervalMs: 10_000 }),
    });

    const def = await svc1.createGame({ gameId: 'g_def', boardSize: 9, flow: 'tutor', engineMode: 'offline_demo' });
    expect(def.settings.enrichedAnalysis).toBe(true);

    const off = await svc1.createGame({
      gameId: 'g_off',
      boardSize: 9,
      flow: 'tutor',
      engineMode: 'offline_demo',
      enrichedAnalysis: false,
    });
    expect(off.settings.enrichedAnalysis).toBe(false);

    // Unrelated patch must preserve explicit false!
    const patched = await svc1.updateSettings('g_off', {
      expectedGameRevision: off.gameRevision,
      remarkStyle: 'short_subtext',
    });
    expect(patched.settings.enrichedAnalysis).toBe(false);
    await repo1.close();

    // Reopen fresh SQLite connection and confirm false survived.
    const repo2 = new SqliteGameRepository(dbPath);
    await repo2.init();
    cleanups.push(() => repo2.close());
    const reloaded = await repo2.loadGame('g_off');
    expect(reloaded.settings.enrichedAnalysis).toBe(false);
    expect(reloaded.settings.remarkStyle).toBe('short_subtext');
  });

  it('adds zero extra engine/LLM calls and keeps candidate selection identical on ordinary playTurn', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-enriched-parity-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const repo = new SqliteGameRepository(path.join(dir, 'test.sqlite'));
    await repo.init();
    cleanups.push(() => repo.close());
    const catalog = await loadCuratedRosterFromDisk();

    let llmCalls = 0;
    const fakeProvider: AiProvider = {
      providerId: 'openai_api',
      getStatus: () => ({
        providerId: 'openai_api',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
        lastProbedAt: null,
      }),
      async execute() {
        llmCalls += 1;
        return { selectedCandidateId: 'cand_1', mood: 'calm', message: 'Nice move.', coaching: null };
      },
    };
    const kata = makeMockKataGo();
    const svc = new GameService({
      repo,
      orchestrator: new AiOrchestrator({ catalog, customProviders: [fakeProvider] }),
      catalog,
      sseHub: new SseHub({ maxBufferSize: 32, keepaliveIntervalMs: 10_000 }),
      kataGo: kata.mock,
    });

    const gOn = await svc.createGame({
      gameId: 'g_on',
      boardSize: 9,
      flow: 'tutor',
      engineMode: 'katago_human_sl',
      enrichedAnalysis: true,
      aiConfig: { providerId: 'openai_api', model: 'm', thinkingLevel: null },
    });
    const rOn = await svc.playTurn('g_on', {
      expectedGameRevision: gOn.gameRevision,
      requestId: 't1',
      move: 'E5',
    });
    const countsOn = kata.getCounts();
    const llmOn = llmCalls;

    kata.resetCounts();
    llmCalls = 0;

    const gOff = await svc.createGame({
      gameId: 'g_off',
      boardSize: 9,
      flow: 'tutor',
      engineMode: 'katago_human_sl',
      enrichedAnalysis: false,
      aiConfig: { providerId: 'openai_api', model: 'm', thinkingLevel: null },
    });
    const rOff = await svc.playTurn('g_off', {
      expectedGameRevision: gOff.gameRevision,
      requestId: 't1',
      move: 'E5',
    });
    const countsOff = kata.getCounts();
    expect(countsOn).toEqual(countsOff);
    expect(llmOn).toBe(1);
    expect(llmCalls).toBe(1);
    expect(rOn.turn.selectedCandidateId).toBe(rOff.turn.selectedCandidateId);
    expect(rOn.turn.aiMoveGtp).toBe(rOff.turn.aiMoveGtp);
  });

  it('keeps duplicate Ask idempotent and rejects stale answers when game mutates during analysis', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-enriched-races-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const repo = new SqliteGameRepository(path.join(dir, 'test.sqlite'));
    await repo.init();
    cleanups.push(() => repo.close());
    const catalog = await loadCuratedRosterFromDisk();

    let mutateDuringAnalyze: (() => Promise<void>) | null = null;
    const kata = makeMockKataGo({
      onAnalyze: async () => {
        if (mutateDuringAnalyze) {
          const fn = mutateDuringAnalyze;
          mutateDuringAnalyze = null;
          await fn();
        }
        return {
          rootInfo: { visits: 120, winrate: 0.55, scoreLead: 1.5 },
          moveInfos: [{ move: 'F5', visits: 80, winrate: 0.55, scoreLead: 1.5, order: 0, pv: ['F5'] }],
          ownership: new Array<number>(81).fill(0),
        };
      },
    });
    const svc = new GameService({
      repo,
      orchestrator: new AiOrchestrator({ catalog }),
      catalog,
      sseHub: new SseHub({ maxBufferSize: 32, keepaliveIntervalMs: 10_000 }),
      kataGo: kata.mock,
    });

    const created = await svc.createGame({
      gameId: 'g_race',
      boardSize: 9,
      flow: 'tutor',
      engineMode: 'katago_human_sl',
    });

    // Duplicate Ask commits once.
    const a1 = await svc.askQuestion('g_race', {
      expectedGameRevision: created.gameRevision,
      requestId: 'dup_ask',
      question: 'Any tips?',
      recommendationsActive: true,
    });
    const a2 = await svc.askQuestion('g_race', {
      expectedGameRevision: created.gameRevision,
      requestId: 'dup_ask',
      question: 'Any tips?',
      recommendationsActive: true,
    });
    expect(a1.idempotentHit).toBe(false);
    expect(a2.idempotentHit).toBe(true);
    expect(a2.snapshot.gameRevision).toBe(a1.snapshot.gameRevision);

    // Settings change during in-flight analysis rejects stale answer!
    mutateDuringAnalyze = async () => {
      await svc.updateSettings('g_race', {
        expectedGameRevision: a1.snapshot.gameRevision,
        enrichedAnalysis: false,
      });
    };
    await expect(
      svc.askQuestion('g_race', {
        expectedGameRevision: a1.snapshot.gameRevision,
        requestId: 'stale_settings',
        question: 'Why F5?',
        recommendationsActive: true,
      }),
    ).rejects.toBeInstanceOf(RevisionConflictError);

    // Undo / revision advance during in-flight analysis rejects stale answer!
    const latest = await svc.getSnapshot('g_race');
    const played = await svc.playTurn('g_race', {
      expectedGameRevision: latest.gameRevision,
      requestId: 'p1',
      move: 'E5',
    });
    mutateDuringAnalyze = async () => {
      await svc.undoTurn('g_race', {
        expectedGameRevision: played.snapshot.gameRevision,
        targetMoveCount: 0,
      });
    };
    await expect(
      svc.askQuestion('g_race', {
        expectedGameRevision: played.snapshot.gameRevision,
        requestId: 'stale_undo',
        question: 'Why F5?',
        recommendationsActive: true,
      }),
    ).rejects.toBeInstanceOf(RevisionConflictError);
  });

  it('triggers 1 bounded retry on unassisted leak and falls back safely while preserving selectedCandidateId', async () => {
    const catalog = await loadCuratedRosterFromDisk();
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const session = GoGameSession.create(rules);
    session.playGtp('B', 'E5');

    let attempts = 0;
    const leakyOnce: AiProvider = {
      providerId: 'openai_api',
      getStatus: () => ({
        providerId: 'openai_api',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
        lastProbedAt: null,
      }),
      async execute(req) {
        attempts += 1;
        return {
          selectedCandidateId: req.kind === 'turn' ? 'cand_1' : null,
          mood: 'calm',
          message: attempts === 1 ? 'Try F6 next.' : 'Guard your weak stones in the center.',
          coaching: null,
        };
      },
    };
    const alwaysLeaky: AiProvider = {
      providerId: 'anthropic_api',
      getStatus: () => ({
        providerId: 'anthropic_api',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
        lastProbedAt: null,
      }),
      async execute() {
        return {
          selectedCandidateId: 'cand_2',
          mood: 'focused',
          message: 'Play H8 immediately.',
          coaching: null,
        };
      },
      async executeJson() {
        return JSON.stringify({ query: 'compareAlternatives', moves: ['G7'], variation: [], moveNumber: null });
      },
    };

    const orch = new AiOrchestrator({ catalog, customProviders: [leakyOnce, alwaysLeaky] });
    const gameBase = {
      schemaVersion: 1 as const,
      gameId: 'leak_test',
      gameRevision: 1,
      latestEventId: 1,
      phase: 'playing' as const,
      rules,
      moves: session.getMoves(),
      turns: [],
      banterHistory: [],
      settings: {
        flow: 'tutor' as const,
        opponentMode: 'ai' as const,
        engineMode: 'katago_human_sl' as const,
        personaId: 'mentor_default',
        humanSLProfile: 'rank_10k' as const,
        explicitRankOverride: null,
        theme: 'classic' as const,
        spoilerSettings: { spoilersEnabled: false },
        aiConfig: { providerId: 'openai_api' as const, model: 'm', thinkingLevel: null },
        coachingFrequency: 'active' as const,
        enrichedAnalysis: true,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const retryRes = await orch.answerQuestion({
      game: gameBase,
      session,
      question: 'What should I think about?',
      recommendationsActive: false,
      unassistedGuard: { session },
    });
    expect(attempts).toBe(2);
    expect(retryRes.fallbackUsed).toBe(false);
    expect(retryRes.output.message).toContain('Guard your weak stones');

    const turnFallback = await orch.narrateTurn({
      game: { ...gameBase, settings: { ...gameBase.settings, aiConfig: { providerId: 'anthropic_api', model: 'm', thinkingLevel: null } } },
      session,
      candidateShortlist: [
        { candidateId: 'cand_1', gtpCoord: 'D5', sgfCoord: 'de', vertex: [3, 4], isPass: false, gameRevision: 1, humanPolicy: 0.4, prior: 0.4, winrate: 0.5, scoreLead: 0, pv: [], styleTag: 'human_sl_sampled' },
        { candidateId: 'cand_2', gtpCoord: 'F5', sgfCoord: 'fe', vertex: [5, 4], isPass: false, gameRevision: 1, humanPolicy: 0.3, prior: 0.3, winrate: 0.5, scoreLead: 0, pv: [], styleTag: 'engine_strong' },
      ],
      latestPlayerAssessment: null,
      latestCapturedCount: 0,
      playerMessage: null,
      recommendationsActive: false,
      unassistedGuard: { session },
    });
    expect(turnFallback.fallbackUsed).toBe(true);
    expect(turnFallback.output.selectedCandidateId).toBe('cand_2'); // Preserved!
    expect(turnFallback.output.message).not.toContain('H8');

    // Schema validator accepts union ['integer','null'], enum, maxItems cleanly.
    const planned = await orch.planBrokerQuery({
      aiConfig: { providerId: 'anthropic_api', model: 'm', thinkingLevel: null },
      prompt: 'plan',
    });
    expect(planned).toEqual({ kind: 'compareAlternatives', moves: ['G7'] });

    // offline_demo returns null without throwing.
    const offlinePlan = await orch.planBrokerQuery({
      aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
      prompt: 'plan',
    });
    expect(offlinePlan).toBeNull();
  });

  it('keeps pending turn resume idempotent, keeps active-play review unassisted, and projects earlier assisted banter safely', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-enriched-proj-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const repo = new SqliteGameRepository(path.join(dir, 'test.sqlite'));
    await repo.init();
    cleanups.push(() => repo.close());
    const catalog = await loadCuratedRosterFromDisk();
    const prompts: string[] = [];
    const probeProvider: AiProvider = {
      providerId: 'openai_api',
      getStatus: () => ({
        providerId: 'openai_api',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
        lastProbedAt: null,
      }),
      async execute(req) {
        prompts.push(req.prompt);
        const isFirstAsk = prompts.length === 1;
        return {
          selectedCandidateId: null,
          mood: 'calm',
          message: isFirstAsk
            ? 'Try watching F6 next turn.'
            : 'Focus on weak group liberties in the center.',
          coaching: null,
        };
      },
    };
    const kata = makeMockKataGo();
    const svc = new GameService({
      repo,
      orchestrator: new AiOrchestrator({ catalog, customProviders: [probeProvider] }),
      catalog,
      sseHub: new SseHub({ maxBufferSize: 32, keepaliveIntervalMs: 10_000 }),
      kataGo: kata.mock,
    });

    const created = await svc.createGame({
      gameId: 'g_proj',
      boardSize: 9,
      flow: 'tutor',
      engineMode: 'katago_human_sl',
      aiConfig: { providerId: 'openai_api', model: 'm', thinkingLevel: null },
    });

    // Assisted Ask embeds an empty-coord suggestion (F6) into banterHistory.
    const assistedAsk = await svc.askQuestion('g_proj', {
      expectedGameRevision: created.gameRevision,
      requestId: 'a_assisted',
      question: 'What looks nice?',
      recommendationsActive: true,
    });
    expect(assistedAsk.snapshot.eligibleBanterHistory.some((b) => b.message.includes('F6'))).toBe(true);

    // Subsequent unassisted mid-game review Ask masks F6 in prompt while preserving stored history verbatim.
    await svc.askQuestion('g_proj', {
      expectedGameRevision: assistedAsk.snapshot.gameRevision,
      requestId: 'a_review_unassisted',
      question: 'Please review my game so far.',
      recommendationsActive: false,
    });
    const lastPrompt = prompts.at(-1) ?? '';
    expect(lastPrompt).toContain('Unassisted Play Mode (Board Recommendations OFF)');
    expect(lastPrompt).toContain('[earlier intersection hidden]');
    expect(lastPrompt).not.toContain('Try watching F6 next turn.');

    const storedAfter = await repo.loadGame('g_proj');
    expect(storedAfter.banterHistory.some((b) => b.message.includes('F6'))).toBe(true);

    // Pending narration_pending turn resume is idempotent (no duplicate turns or banter).
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const sim = GoGameSession.create(rules);
    const mv = sim.playGtp('B', 'E5');
    if (!mv.ok) throw new Error('expected E5 legal');
    const started = await repo.createOrResumeTurn({
      gameId: 'g_proj',
      expectedGameRevision: storedAfter.gameRevision,
      requestId: 'resume_req',
      attemptId: 'att_resume',
      playerColor: 'B',
      playerMove: mv.move,
      nextPhaseAfterPlayer: 'playing',
    });
    const aiMv = sim.playGtp('W', 'D5');
    if (!aiMv.ok) throw new Error('expected D5 legal');
    const committed = await repo.commitEngineTurnResult({
      gameId: 'g_proj',
      turnId: started.turn.turnId,
      attemptId: 'att_resume',
      expectedGameRevision: started.game.gameRevision,
      playerAssessment: null,
      aiColor: 'W',
      aiMove: aiMv.move,
      nextPhaseAfterAi: 'playing',
      aiAssessment: null,
      candidateShortlist: [],
    });
    const resumed1 = await svc.playTurn('g_proj', {
      expectedGameRevision: committed.gameRevision,
      requestId: 'resume_req',
      move: 'E5',
    });
    const resumed2 = await svc.playTurn('g_proj', {
      expectedGameRevision: resumed1.snapshot.gameRevision,
      requestId: 'resume_req',
      move: 'E5',
    });
    expect(resumed2.idempotentHit).toBe(true);
    expect(resumed2.snapshot.turns.length).toBe(1);
  });

  it('deduplicates concurrent Ask requests at barrier (1 write, 1 SSE event) and rejects disclosure-mode mismatch', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-enriched-conc-ask-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const repo = new SqliteGameRepository(path.join(dir, 'test.sqlite'));
    await repo.init();
    cleanups.push(() => repo.close());
    const catalog = await loadCuratedRosterFromDisk();

    let bothEntered = 0;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    let llmSeq = 0;
    const provider: AiProvider = {
      providerId: 'openai_api',
      getStatus: () => ({
        providerId: 'openai_api',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
        lastProbedAt: null,
      }),
      async execute() {
        const myNum = ++llmSeq;
        bothEntered += 1;
        if (bothEntered === 2) releaseBarrier();
        await barrier;
        return {
          selectedCandidateId: null,
          mood: 'calm',
          message: `Canonical reply #${myNum}.`,
          coaching: null,
        };
      },
    };
    const sseHub = new SseHub({ maxBufferSize: 32, keepaliveIntervalMs: 10_000 });
    const dispatchSpy = vi.spyOn(sseHub, 'dispatchReservedEvent');
    const svc = new GameService({
      repo,
      orchestrator: new AiOrchestrator({ catalog, customProviders: [provider] }),
      catalog,
      sseHub,
    });

    const created = await svc.createGame({
      gameId: 'g_conc',
      boardSize: 9,
      flow: 'tutor',
      engineMode: 'offline_demo',
      aiConfig: { providerId: 'openai_api', model: 'm', thinkingLevel: null },
    });

    const [r1, r2] = await Promise.all([
      svc.askQuestion('g_conc', {
        expectedGameRevision: created.gameRevision,
        requestId: 'same_req',
        question: 'Any opening tips?',
        recommendationsActive: true,
      }),
      svc.askQuestion('g_conc', {
        expectedGameRevision: created.gameRevision,
        requestId: 'same_req',
        question: 'Any opening tips?',
        recommendationsActive: true,
      }),
    ]);

    expect([r1.idempotentHit, r2.idempotentHit].sort()).toEqual([false, true]);
    expect(r1.result.output.message).toBe(r2.result.output.message);
    const askEvents = dispatchSpy.mock.calls.filter((call) => call[3] === 'ask_completed');
    expect(askEvents).toHaveLength(1);
    const loaded = await repo.loadGame('g_conc');
    expect(loaded.banterHistory.filter((b) => b.turnId === 'ask_same_req')).toHaveLength(2); // 1 player + 1 ai

    // Reusing same requestId with opposite recommendationsActive must throw IdempotencyMismatchError.
    await expect(
      svc.askQuestion('g_conc', {
        expectedGameRevision: created.gameRevision,
        requestId: 'same_req',
        question: 'Any opening tips?',
        recommendationsActive: false,
      }),
    ).rejects.toBeInstanceOf(IdempotencyMismatchError);
  });

  it('drops stale narration SSE events when undo happens during paused turn narration', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-enriched-undo-narr-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const repo = new SqliteGameRepository(path.join(dir, 'test.sqlite'));
    await repo.init();
    cleanups.push(() => repo.close());
    const catalog = await loadCuratedRosterFromDisk();

    let markEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    let releaseNarration!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseNarration = resolve;
    });
    const slowProvider: AiProvider = {
      providerId: 'openai_api',
      getStatus: () => ({
        providerId: 'openai_api',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
        lastProbedAt: null,
      }),
      async execute(req) {
        markEntered();
        await gate;
        return {
          selectedCandidateId: req.kind === 'turn' ? 'cand_1' : null,
          mood: 'calm',
          message: 'Stale narration message.',
          coaching: null,
        };
      },
    };
    const sseHub = new SseHub({ maxBufferSize: 32, keepaliveIntervalMs: 10_000 });
    const dispatchSpy = vi.spyOn(sseHub, 'dispatchReservedEvent');
    const kata = makeMockKataGo();
    const svc = new GameService({
      repo,
      orchestrator: new AiOrchestrator({ catalog, customProviders: [slowProvider] }),
      catalog,
      sseHub,
      kataGo: kata.mock,
    });

    const created = await svc.createGame({
      gameId: 'g_undo_race',
      boardSize: 9,
      flow: 'tutor',
      opponentMode: 'human_local',
      engineMode: 'offline_demo',
      coachingFrequency: 'active',
      aiConfig: { providerId: 'openai_api', model: 'm', thinkingLevel: null },
    });

    const turnPromise = svc.playTurn('g_undo_race', {
      expectedGameRevision: created.gameRevision,
      requestId: 'slow_t1',
      move: 'E5',
    });
    await entered;

    const mid = await repo.loadGame('g_undo_race');
    expect(mid.turns[0]?.phase).toBe('narration_pending');
    await svc.undoTurn('g_undo_race', {
      expectedGameRevision: mid.gameRevision,
      targetMoveCount: 0,
    });
    releaseNarration();
    await turnPromise.catch(() => {});

    const staleCompleted = dispatchSpy.mock.calls.filter((call) => call[3] === 'turn_completed');
    expect(staleCompleted).toHaveLength(0);
    const after = await repo.loadGame('g_undo_race');
    expect(after.moves).toHaveLength(0);
  });

  it('masks captured and undone empty coords across undo headers, raw player messages, and review summary in unassisted Ask', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-enriched-undo-mask-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const repo = new SqliteGameRepository(path.join(dir, 'test.sqlite'));
    await repo.init();
    cleanups.push(() => repo.close());
    const catalog = await loadCuratedRosterFromDisk();

    const prompts: string[] = [];
    const provider: AiProvider = {
      providerId: 'openai_api',
      getStatus: () => ({
        providerId: 'openai_api',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
        lastProbedAt: null,
      }),
      async execute(req) {
        prompts.push(req.prompt);
        return {
          selectedCandidateId: null,
          mood: 'calm',
          message: 'Keep your groups connected and count liberties.',
          coaching: null,
        };
      },
    };
    const svc = new GameService({
      repo,
      orchestrator: new AiOrchestrator({ catalog, customProviders: [provider] }),
      catalog,
      sseHub: new SseHub({ maxBufferSize: 32, keepaliveIntervalMs: 10_000 }),
    });

    let rev = (
      await svc.createGame({
        gameId: 'g_mask',
        boardSize: 9,
        flow: 'tutor',
        opponentMode: 'human_local',
        engineMode: 'offline_demo',
        coachingFrequency: 'off',
        aiConfig: { providerId: 'openai_api', model: 'm', thinkingLevel: null },
      })
    ).gameRevision;

    // Capture Black A9 with White B9 + A8, attaching raw coord notes in playerMessage.
    const seq: Array<[string, string]> = [
      ['A9', 'Starting corner at A9'],
      ['B9', 'Surrounding near A9'],
      ['E5', 'Center move'],
      ['A8', 'Capturing A9 now'],
    ];
    for (let i = 0; i < seq.length; i += 1) {
      const [move, message] = seq[i]!;
      const res = await svc.playTurn('g_mask', {
        expectedGameRevision: rev,
        requestId: `m_${i}`,
        move,
        message,
      });
      rev = res.snapshot.gameRevision;
    }

    // Undo back to move 2 (E5, B9, A8 are all now empty; A9 stays occupied? Undo to 0 clears everything).
    const undone = await svc.undoTurn('g_mask', {
      expectedGameRevision: rev,
      targetMoveCount: 0,
    });

    await svc.askQuestion('g_mask', {
      expectedGameRevision: undone.gameRevision,
      requestId: 'rev_unassisted',
      question: 'Please review my game so far.',
      recommendationsActive: false,
    });
    const lastPrompt = prompts.at(-1) ?? '';
    expect(lastPrompt).toContain('Unassisted Play Mode (Board Recommendations OFF)');
    expect(lastPrompt).not.toContain('Starting corner at A9');
    expect(lastPrompt).not.toContain('Capturing A9 now');
    expect(lastPrompt).not.toContain('A9');
  });

  it('enforces executeStructuredJson schema boundaries across null, integer, deep enum, omitted type, array, and number bounds', async () => {
    const catalog = await loadCuratedRosterFromDisk();
    let payload = '{}';
    const provider: AiProvider = {
      providerId: 'schema_mock',
      getStatus: () => ({
        providerId: 'schema_mock',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
      }),
      execute: async () => {
        throw new Error('not expected');
      },
      executeJson: async () => payload,
    };
    const orch = new AiOrchestrator({ catalog, customProviders: [provider] });
    const aiConfig = { providerId: 'schema_mock' as const, model: 'm', thinkingLevel: null };

    const cases: Array<{
      readonly name: string;
      readonly schema: Record<string, unknown>;
      readonly raw: string;
      readonly ok: boolean;
    }> = [
      { name: 'null allowed', schema: { type: ['integer', 'null'] }, raw: 'null', ok: true },
      { name: 'null disallowed', schema: { type: 'integer' }, raw: 'null', ok: false },
      { name: 'fraction rejected for integer', schema: { type: 'integer' }, raw: '1.5', ok: false },
      { name: 'integer accepted', schema: { type: 'integer' }, raw: '2', ok: true },
      { name: 'structural enum match', schema: { enum: [{ a: 1, b: [2] }] }, raw: '{"b":[2],"a":1}', ok: true },
      { name: 'structural enum mismatch', schema: { enum: [{ a: 1, b: [2] }] }, raw: '{"a":1,"b":[3]}', ok: false },
      { name: 'omitted type array minItems fail', schema: { minItems: 2 }, raw: '[1]', ok: false },
      { name: 'omitted type array maxItems fail', schema: { maxItems: 1 }, raw: '[1,2]', ok: false },
      { name: 'omitted type number minimum fail', schema: { minimum: 5 }, raw: '4', ok: false },
      { name: 'omitted type number maximum fail', schema: { maximum: 5 }, raw: '6', ok: false },
      { name: 'omitted type number bounds pass', schema: { minimum: 1, maximum: 5 }, raw: '3', ok: true },
    ];

    for (const c of cases) {
      payload = c.raw;
      const res = await orch.executeStructuredJson({
        aiConfig,
        prompt: 'test',
        outputSchema: c.schema,
        parse: (parsed) => parsed,
      });
      expect(res.ok, c.name).toBe(c.ok);
    }
  });
});
