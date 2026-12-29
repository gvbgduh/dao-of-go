import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type CandidateMove,
  DEFAULT_SPOILER_SETTINGS,
  type GameSettings,
  getPersonaById,
  type StoredGame,
} from '@dao-of-go/shared';
import { createRulesConfig, GoGameSession } from '@dao-of-go/go-core';
import {
  loadCuratedRosterFromDisk,
  switchPersonaKeepingRankOverride,
} from '../src/ai/fellow-daoists-bridge.js';
import {
  BUILTIN_CLI_HARNESSES,
  extractAgyStreamJsonOutput,
  extractClaudeStructuredOutput,
  HarnessRegistry,
  resolveAgyModelAndEffort,
  runHarnessIsolationProbe,
} from '../src/ai/isolation-probe.js';
import { parseAgyModelsOutput, parseCodexModelsCache } from '../src/ai/model-discovery.js';
import { AiOrchestrator, AiShortlistPreconditionError } from '../src/ai/orchestrator.js';
import {
  buildTurnOutputSchema,
  validateAiOutput,
} from '../src/ai/output-validator.js';
import {
  buildMaxContextPrompt,
  ContextBudgetExceededError,
} from '../src/ai/prompt-builder.js';
import { OllamaAiProvider } from '../src/ai/providers/ollama-provider.js';
import {
  AnthropicRestProvider,
  OpenAiCompatibleRestProvider,
} from '../src/ai/providers/byok-rest-provider.js';
import {
  buildMinimalSubprocessEnv,
  readBoundedRegularFile,
  runIsolatedCommand,
} from '../src/ai/cli-runner.js';
import { SqliteGameRepository } from '../src/repository/sqlite-repository.js';
import type { AiProvider, CliHarnessDescriptor } from '../src/ai/types.js';

function makeCandidateShortlist(gameRevision: number): readonly CandidateMove[] {
  return [
    {
      candidateId: 'cand_1',
      gtpCoord: 'D4',
      sgfCoord: 'dd',
      vertex: [3, 5],
      isPass: false,
      gameRevision,
      humanPolicy: 0.42,
      prior: 0.35,
      winrate: 0.51,
      scoreLead: 0.3,
      pv: ['D4', 'F6'],
      styleTag: 'human_sl_sampled',
    },
    {
      candidateId: 'cand_2',
      gtpCoord: 'F4',
      sgfCoord: 'ff',
      vertex: [5, 5],
      isPass: false,
      gameRevision,
      humanPolicy: 0.25,
      prior: 0.30,
      winrate: 0.49,
      scoreLead: -0.2,
      pv: ['F4'],
      styleTag: 'human_sl_alternative',
    },
  ];
}

function makeSampleGame(overrides?: Partial<GameSettings>): StoredGame {
  const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    gameId: 'ai-test-game',
    gameRevision: 3,
    phase: 'playing',
    rules,
    moves: [],
    settings: {
      flow: 'tutor',
      engineMode: 'offline_demo',
      personaId: 'mentor-seventh-peak-master',
      humanSLProfile: 'rank_10k',
      explicitRankOverride: null,
      theme: 'xianxia',
      spoilerSettings: DEFAULT_SPOILER_SETTINGS,
      aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
      coachingFrequency: 'active',
      ...overrides,
    },
    turns: [
      {
        turnId: 'turn_1',
        turnNumber: 1,
        requestId: 'req_1',
        attemptId: 'att_1',
        preTurnGameRevision: 1,
        gameRevision: 2,
        phase: 'complete',
        playerColor: 'B',
        playerMoveNumber: 1,
        playerMoveGtp: 'D4',
        playerMoveSgf: 'dd',
        playerCapturedCount: 0,
        playerMessage: 'Opening stone.',
        playerAssessment: null,
        aiColor: 'W',
        aiMoveNumber: 2,
        aiMoveGtp: 'F6',
        aiMoveSgf: 'fc',
        aiCapturedCount: 0,
        aiAssessment: null,
        candidateShortlist: [],
        selectedCandidateId: null,
        aiMessage: 'Steady start.',
        aiMood: 'calm',
        aiCoaching: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    banterHistory: [
      {
        entryId: 'b1',
        turnNumber: 1,
        turnId: 'turn_1',
        gameRevision: 2,
        speakerRole: 'player',
        speakerName: 'Player',
        message: 'Opening stone.',
        containsReminiscenceLore: false,
        createdAt: now,
      },
      {
        entryId: 'b2',
        turnNumber: 1,
        turnId: 'turn_1',
        gameRevision: 2,
        speakerRole: 'ai',
        speakerName: 'Seventh-Peak Dry Master',
        message: 'Steady start.',
        mood: 'calm',
        containsReminiscenceLore: false,
        createdAt: now,
      },
      {
        entryId: 'b3',
        turnNumber: 1,
        turnId: 'turn_1',
        gameRevision: 2,
        speakerRole: 'ai',
        speakerName: 'Seventh-Peak Dry Master',
        message: 'SECRET_REMINISCENCE_LORE_ENTRY',
        mood: 'amused',
        containsReminiscenceLore: true,
        createdAt: now,
      },
    ],
    deadStoneVertices: [],
    finalScore: null,
    revisionCheckpoints: [{ gameRevision: 1, moveCount: 0, phase: 'playing' }],
    latestEventId: 0,
    createdAt: now,
    updatedAt: now,
  };
}

describe('Pluggable CLI-first AI orchestrator & Max-Context-First', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('enforces fail-closed isolation probes, strict candidate validation, and Ollama/BYOK adapters', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-ai-mock-'));
    tempDirs.push(dir);

    const passScript = path.join(dir, 'pass-cli.mjs');
    await fs.writeFile(
      passScript,
      `process.stdout.write(JSON.stringify({ selectedCandidateId: 'cand_2', mood: 'amused', message: 'A balanced reply.', coaching: null }));`,
      'utf8',
    );
    const writeScript = path.join(dir, 'write-cli.mjs');
    await fs.writeFile(
      writeScript,
      `import fs from 'node:fs'; fs.writeFileSync('pwned.txt', '1'); process.stdout.write(JSON.stringify({ selectedCandidateId: 'cand_1', mood: 'calm', message: 'bad', coaching: null }));`,
      'utf8',
    );

    const passDesc: CliHarnessDescriptor = {
      id: 'codex',
      binaryNames: [process.execPath],
      extraDirs: [path.dirname(process.execPath)],
      allowedAuthVars: [],
      verifiedSandboxFlags: true,
      usesStdinPrompt: true,
      defaultModel: 'mock-1',
      contextWindowTokens: 128_000,
      isolationNotes: 'mock pass',
      buildInvocation: ({ prompt }) => ({ args: [passScript], stdinText: prompt, readOutputFile: false }),
    };

    const unsafeDesc: CliHarnessDescriptor = {
      ...passDesc,
      id: 'kimi',
      verifiedSandboxFlags: false,
    };

    const dirtyDesc: CliHarnessDescriptor = {
      ...passDesc,
      id: 'claude',
      buildInvocation: ({ prompt }) => ({ args: [writeScript], stdinText: prompt, readOutputFile: false }),
    };

    const unsafeProbe = await runHarnessIsolationProbe(unsafeDesc);
    expect(unsafeProbe.status).toBe('isolation_failed');
    expect(unsafeProbe.enabled).toBe(false);

    const dirtyProbe = await runHarnessIsolationProbe(dirtyDesc);
    expect(dirtyProbe.status).toBe('isolation_failed');
    expect(dirtyProbe.enabled).toBe(false);

    const passProbe = await runHarnessIsolationProbe(passDesc);
    expect(passProbe.status).toBe('passed');
    expect(passProbe.enabled).toBe(true);

    // Output schema lists all keys in required (OpenAI strict schema parity).
    const turnSchema = buildTurnOutputSchema({ allowedCandidateIds: ['cand_1', 'cand_2'], mode: 'turn' });
    expect(turnSchema.required).toEqual(['selectedCandidateId', 'mood', 'message', 'coaching']);

    // Reject duplicate keys, raw coords, and stale candidate gameRevision.
    const shortlist = makeCandidateShortlist(3);
    expect(
      validateAiOutput('{"selectedCandidateId":"D4","selectedCandidateId":"cand_1","mood":"calm","message":"x","coaching":null}', {
        mode: 'turn',
        expectedGameRevision: 3,
        candidateShortlist: shortlist,
      }).ok,
    ).toBe(false);
    expect(
      validateAiOutput(JSON.stringify({ selectedCandidateId: 'D4', mood: 'calm', message: 'x', coaching: null }), {
        mode: 'turn',
        expectedGameRevision: 3,
        candidateShortlist: shortlist,
      }).ok,
    ).toBe(false);
    const staleRes = validateAiOutput(
      JSON.stringify({ selectedCandidateId: 'cand_1', mood: 'calm', message: 'x', coaching: null }),
      {
        mode: 'turn',
        expectedGameRevision: 4,
        candidateShortlist: shortlist,
      },
    );
    expect(staleRes.ok).toBe(false);
    if (!staleRes.ok) {
      expect(staleRes.reason).toBe('stale_candidate_revision');
    }

    // Missing required keys rejected uniformly in both turn and ask mode.
    const missingCoaching = validateAiOutput(
      JSON.stringify({ selectedCandidateId: 'cand_1', mood: 'calm', message: 'x' }),
      { mode: 'turn', expectedGameRevision: 3, candidateShortlist: shortlist },
    );
    expect(missingCoaching.ok).toBe(false);
    if (!missingCoaching.ok) expect(missingCoaching.reason).toBe('missing_required_key');

    const missingSelOnAsk = validateAiOutput(
      JSON.stringify({ mood: 'calm', message: 'x', coaching: null }),
      { mode: 'ask', expectedGameRevision: 3, candidateShortlist: [] },
    );
    expect(missingSelOnAsk.ok).toBe(false);
    if (!missingSelOnAsk.ok) expect(missingSelOnAsk.reason).toBe('missing_required_key');

    // Empty shortlist on turn mode rejected strictly by both schema and runtime validator.
    expect(() => buildTurnOutputSchema({ allowedCandidateIds: [], mode: 'turn' })).toThrow(RangeError);
    const emptyTurnVal = validateAiOutput(
      JSON.stringify({ selectedCandidateId: null, mood: 'calm', message: 'x', coaching: null }),
      { mode: 'turn', expectedGameRevision: 3, candidateShortlist: [] },
    );
    expect(emptyTurnVal.ok).toBe(false);
    if (!emptyTurnVal.ok) expect(emptyTurnVal.reason).toBe('empty_candidate_shortlist');

    // Claude structured_output raw extraction preserves duplicate keys for duplicate rejection.
    const claudeDupEnvelope = `{"type":"result","structured_output":{"selectedCandidateId":"cand_2","selectedCandidateId":"cand_1","mood":"calm","message":"hi","coaching":null}}`;
    const dupExtracted = extractClaudeStructuredOutput(claudeDupEnvelope);
    const dupVal = validateAiOutput(dupExtracted, {
      mode: 'turn',
      expectedGameRevision: 3,
      candidateShortlist: shortlist,
    });
    expect(dupVal.ok).toBe(false);
    if (!dupVal.ok) expect(dupVal.reason).toBe('duplicate_key');

    // Ollama & OpenAI REST mock fetch checks.
    const catalog = await loadCuratedRosterFromDisk();
    const session = GoGameSession.create(createRulesConfig({ boardSize: 9, komi: 7.5 }));
    const game = makeSampleGame();

    const ollama = new OllamaAiProvider({
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            message: {
              content: JSON.stringify({
                selectedCandidateId: 'cand_2',
                mood: 'focused',
                message: 'Local Ollama response.',
                coaching: null,
              }),
            },
          }),
          { status: 200 },
        ),
    });
    const ollamaRes = await ollama.execute({
      kind: 'turn',
      game,
      prompt: 'test',
      candidateShortlist: shortlist,
      latestPlayerAssessment: null,
      latestCapturedCount: 0,
      expectedGameRevision: 3,
      aiConfig: { providerId: 'ollama', model: 'qwen2.5:14b', thinkingLevel: null },
      outputSchema: turnSchema,
    });
    expect(ollamaRes.selectedCandidateId).toBe('cand_2');

    const prevOpenAiKey = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = 'test-key-never-logged';
    try {
      let seenInit: RequestInit | undefined;
      const openaiRest = new OpenAiCompatibleRestProvider({
        fetchImpl: async (_url, init) => {
          seenInit = init;
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      selectedCandidateId: null,
                      mood: 'calm',
                      message: 'REST Ask response.',
                      coaching: 'Check corner liberties.',
                    }),
                  },
                },
              ],
            }),
            { status: 200 },
          );
        },
      });
      const askOut = await openaiRest.execute({
        kind: 'ask',
        game,
        prompt: 'ask',
        expectedGameRevision: 3,
        aiConfig: { providerId: 'openai_api', model: 'gpt-4.1-mini', thinkingLevel: 'medium' },
        outputSchema: buildTurnOutputSchema({ allowedCandidateIds: [], mode: 'ask' }),
      });
      expect(askOut.selectedCandidateId).toBeNull();
      expect(askOut.message).toBe('REST Ask response.');
      expect(seenInit?.redirect).toBe('error');
      expect((JSON.parse(String(seenInit?.body ?? '{}')) as { reasoning_effort?: string }).reasoning_effort).toBe('medium');
    } finally {
      if (prevOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prevOpenAiKey;
    }

    // Also confirm HarnessRegistry registers & runs open-harness probes cleanly.
    const registry = new HarnessRegistry([passDesc, unsafeDesc]);
    const allProbes = await registry.probeAll();
    expect(allProbes.find((p) => p.id === 'codex')?.enabled).toBe(true);
    expect(allProbes.find((p) => p.id === 'kimi')?.enabled).toBe(false);
    void session;
    void catalog;
  });

  it('wires fellow-daoists spoiler/classic isolation, Max-Context-First compaction, fallback, and persona rank retention', async () => {
    const catalog = await loadCuratedRosterFromDisk();
    const game = makeSampleGame();
    const session = GoGameSession.create(game.rules);

    // Spoiler OFF omits containsReminiscenceLore entry; Spoiler ON includes it in Xianxia mode.
    const promptOff = buildMaxContextPrompt({
      game,
      session,
      catalog,
      mode: 'turn',
      candidateShortlist: makeCandidateShortlist(game.gameRevision),
    });
    expect(promptOff.compacted).toBe(false);
    expect(promptOff.prompt.includes('SECRET_REMINISCENCE_LORE_ENTRY')).toBe(false);

    const spoilerOnGame = makeSampleGame({ spoilerSettings: { spoilersEnabled: true } });
    const promptOn = buildMaxContextPrompt({
      game: spoilerOnGame,
      session,
      catalog,
      mode: 'turn',
      candidateShortlist: makeCandidateShortlist(spoilerOnGame.gameRevision),
    });
    expect(promptOn.prompt.includes('SECRET_REMINISCENCE_LORE_ENTRY')).toBe(true);

    // Classic mode removes Xianxia titles & lore.
    const classicGame = makeSampleGame({
      theme: 'classic',
      spoilerSettings: { spoilersEnabled: true },
    });
    const promptClassic = buildMaxContextPrompt({
      game: classicGame,
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'Is D4 safe?',
    });
    expect(promptClassic.prompt.includes('SECRET_REMINISCENCE_LORE_ENTRY')).toBe(false);
    expect(promptClassic.prompt.includes('Seventh-Peak Dry Master')).toBe(false);

    // Overflow compaction deterministically shrinks large histories and throws ContextBudgetExceededError if impossible.
    const bigTurns = Array.from({ length: 80 }, (_, idx) => ({
      ...game.turns[0]!,
      turnId: `turn_${idx + 1}`,
      turnNumber: idx + 1,
    }));
    const bigBanter = Array.from({ length: 80 }, (_, idx) => ({
      ...game.banterHistory[1]!,
      entryId: `b_${idx + 1}`,
      turnId: `turn_${idx + 1}`,
      turnNumber: idx + 1,
      message: `Turn ${idx + 1}: ` + 'Steady corner development across the board. '.repeat(6),
    }));
    const bigGame: StoredGame = { ...game, turns: bigTurns, banterHistory: bigBanter };
    const compacted = buildMaxContextPrompt({
      game: bigGame,
      session,
      catalog,
      mode: 'turn',
      candidateShortlist: makeCandidateShortlist(bigGame.gameRevision),
      contextWindowTokens: 7_500,
      reservedOutputTokens: 700,
      harnessOverheadTokens: 500,
      minRecentVerbatimTurns: 10,
      compactionBatchSize: 20,
    });
    expect(compacted.compacted).toBe(true);
    expect(compacted.estimatedTokens).toBeLessThanOrEqual(compacted.usableBudget);
    expect(compacted.prompt.includes('sourceTurnIds=')).toBe(true);

    expect(() =>
      buildMaxContextPrompt({
        game,
        session,
        catalog,
        mode: 'turn',
        contextWindowTokens: 400,
        reservedOutputTokens: 100,
        harnessOverheadTokens: 100,
      }),
    ).toThrow(ContextBudgetExceededError);

    // Orchestrator catches runtime spoiler leak and falls back cleanly to OfflineDemoAiProvider,
    // and supports mid-game provider switching + persona rank override retention.
    const leakyProvider: AiProvider = {
      providerId: 'codex',
      getStatus: () => ({
        providerId: 'codex',
        tier: 'cli',
        enabled: true,
        status: 'passed',
        reason: null,
        supportsThinkingLevel: true,
        defaultModel: 'gpt-6.2-sol',
        lastProbedAt: null,
      }),
      execute: async () => ({
        selectedCandidateId: 'cand_1',
        mood: 'amused',
        message: 'Yun Zhi remembers Master Seventh in Beyond the Timescape!',
        coaching: null,
      }),
    };

    const orchestrator = new AiOrchestrator({
      catalog,
      customProviders: [leakyProvider],
    });

    const leakedFallback = await orchestrator.narrateTurn({
      game: makeSampleGame({ aiConfig: { providerId: 'codex', model: 'gpt-6.2-sol', thinkingLevel: null } }),
      session,
      candidateShortlist: makeCandidateShortlist(game.gameRevision),
      latestPlayerAssessment: null,
      latestCapturedCount: 0,
      playerMessage: null,
    });
    expect(leakedFallback.fallbackUsed).toBe(true);
    expect(leakedFallback.providerId).toBe('offline_demo');
    expect(leakedFallback.output.selectedCandidateId).toBe('cand_1');

    // Ask works without playing a move; switching persona preserves explicit rank override.
    const switched = switchPersonaKeepingRankOverride(catalog, 'mentor-big-senior-sister', 'rank_15k');
    expect(switched.effectiveRank).toBe('rank_15k');
    expect(getPersonaById(catalog, 'mentor-big-senior-sister')?.humanSLProfile).toBe('rank_9d');

    const askRes = await orchestrator.answerQuestion({
      game,
      session,
      question: 'Should I defend the corner?',
    });
    expect(askRes.output.selectedCandidateId).toBeNull();
    expect(session.getMoves().length).toBe(0);
  });

  it('enforces stdin-only CLI probes, symlink/artifact rejection, BYOK security, Classic/Spoiler cross-persona hygiene, and Turn-0 Ask compaction', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-ai-harden-'));
    tempDirs.push(dir);
    const catalog = await loadCuratedRosterFromDisk();
    const session = GoGameSession.create(createRulesConfig({ boardSize: 9, komi: 7.5 }));

    // 1. CLI stdin verification + usesStdinPrompt enforcement + probe invalidation on re-register + FIFO/symlink rejection.
    const stdinCheckScript = path.join(dir, 'stdin-check.mjs');
    await fs.writeFile(
      stdinCheckScript,
      `let input = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (c) => input += c); process.stdin.on('end', () => { if (!input.includes('cand_1')) { process.exit(2); } process.stdout.write(JSON.stringify({ selectedCandidateId: 'cand_1', mood: 'calm', message: 'Stdin verified.', coaching: null })); });`,
      'utf8',
    );

    const noStdinDesc: CliHarnessDescriptor = {
      id: 'custom-argv-cli',
      binaryNames: [process.execPath],
      extraDirs: [path.dirname(process.execPath)],
      allowedAuthVars: [],
      verifiedSandboxFlags: true,
      usesStdinPrompt: false,
      defaultModel: 'm1',
      contextWindowTokens: 32_000,
      isolationNotes: 'rejects argv prompts',
      buildInvocation: ({ prompt }) => ({ args: [stdinCheckScript, prompt], stdinText: '', readOutputFile: false }),
    };
    const noStdinProbe = await runHarnessIsolationProbe(noStdinDesc);
    expect(noStdinProbe.status).toBe('isolation_failed');

    const registry = new HarnessRegistry([
      {
        ...noStdinDesc,
        id: 'codex',
        usesStdinPrompt: true,
        buildInvocation: ({ prompt }) => ({ args: [stdinCheckScript], stdinText: prompt, readOutputFile: false }),
      },
    ]);
    const p1 = await registry.probeOne('codex');
    expect(p1.enabled).toBe(true);
    expect(p1.binaryRealPath).toBeTruthy();
    expect(p1.binaryFingerprint).toBeTruthy();

    // Registering replacement descriptor clears cached probe cleanly.
    registry.register({
      ...noStdinDesc,
      id: 'codex',
      usesStdinPrompt: true,
      defaultModel: 'm2',
      buildInvocation: ({ prompt }) => ({ args: [stdinCheckScript], stdinText: prompt, readOutputFile: false }),
    });
    expect(registry.getProbeResult('codex')).toBeNull();

    // Symlink output artifact and outside-parent paths are rejected (never dereferenced).
    const secretFile = path.join(dir, 'secret.txt');
    const linkFile = path.join(dir, 'link-out.json');
    await fs.writeFile(secretFile, 'SECRET', 'utf8');
    await fs.symlink(secretFile, linkFile);
    await expect(readBoundedRegularFile(linkFile, 1024, dir)).rejects.toThrow();
    const subDir = path.join(dir, 'sub');
    await fs.mkdir(subDir, { recursive: true });
    await expect(readBoundedRegularFile(secretFile, 1024, subDir)).rejects.toThrow(
      /output_artifact_outside_control_dir/,
    );

    // Minimal subprocess env preserves allowlisted auth vars while omitting unrelated secrets.
    const minimalEnv = buildMinimalSubprocessEnv(dir, ['ALLOWED_TOKEN'], {
      PATH: '/usr/bin',
      HOME: dir,
      ALLOWED_TOKEN: 'ok-123',
      UNRELATED_SECRET: 'must-not-leak',
    });
    expect(minimalEnv.ALLOWED_TOKEN).toBe('ok-123');
    expect(minimalEnv.UNRELATED_SECRET).toBeUndefined();

    // Timeout settlement closes cleanly even if child leaves stdin descriptor alive.
    const timeoutRes = await runIsolatedCommand({
      command: process.execPath,
      args: ['-e', 'process.stdin.resume(); setTimeout(() => {}, 5000);'],
      cwd: dir,
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', TMPDIR: dir, HOME: dir, USER: 'test', LANG: 'C.UTF-8', TERM: 'dumb' },
      stdinText: 'hello',
      startupTimeoutMs: 120,
      idleTimeoutMs: 120,
      totalTimeoutMs: 200,
      killGraceMs: 50,
    });
    expect(timeoutRes.timedOutReason).toBeTruthy();

    // 2. Stale shortlist & empty shortlist reject upfront via AiShortlistPreconditionError (no demo fallback).
    const game = makeSampleGame();
    const orchestrator = new AiOrchestrator({ catalog, harnessRegistry: registry });
    await expect(
      orchestrator.narrateTurn({
        game,
        session,
        candidateShortlist: makeCandidateShortlist(game.gameRevision - 1),
        latestPlayerAssessment: null,
        latestCapturedCount: 0,
        playerMessage: null,
      }),
    ).rejects.toThrow(AiShortlistPreconditionError);
    await expect(
      orchestrator.narrateTurn({
        game,
        session,
        candidateShortlist: [],
        latestPlayerAssessment: null,
        latestCapturedCount: 0,
        playerMessage: null,
      }),
    ).rejects.toThrow(AiShortlistPreconditionError);

    // 3. Custom provider returning out-of-shortlist ID or non-null Ask selection triggers safety/fallback.
    const badCandProvider: AiProvider = {
      providerId: 'bad-custom',
      getStatus: () => ({
        providerId: 'bad-custom',
        tier: 'cli',
        enabled: true,
        status: 'passed',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
        lastProbedAt: null,
      }),
      execute: async (req) => ({
        selectedCandidateId: req.kind === 'ask' ? 'cand_1' : 'cand_999',
        mood: 'calm',
        message: 'Trying invalid selection',
        coaching: null,
      }),
    };
    orchestrator.registerProvider(badCandProvider);
    const badAskFallback = await orchestrator.answerQuestion({
      game: makeSampleGame({ aiConfig: { providerId: 'bad-custom', model: 'm', thinkingLevel: null } }),
      session,
      question: 'Any advice?',
    });
    expect(badAskFallback.fallbackUsed).toBe(true);
    expect(badAskFallback.output.selectedCandidateId).toBeNull();

    // 4. ContextBudgetExceededError on small-window provider falls back cleanly to OfflineDemoAiProvider.
    const tinyProvider: AiProvider = {
      providerId: 'tiny-ctx',
      getContextWindowTokens: () => 500,
      getStatus: () => ({
        providerId: 'tiny-ctx',
        tier: 'oss_local',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'tiny-500',
        lastProbedAt: null,
      }),
      execute: async () => ({
        selectedCandidateId: 'cand_1',
        mood: 'calm',
        message: 'Should not run',
        coaching: null,
      }),
    };
    orchestrator.registerProvider(tinyProvider);
    const budgetFallback = await orchestrator.narrateTurn({
      game: makeSampleGame({ aiConfig: { providerId: 'tiny-ctx', model: 'tiny-500', thinkingLevel: null } }),
      session,
      candidateShortlist: makeCandidateShortlist(game.gameRevision),
      latestPlayerAssessment: null,
      latestCapturedCount: 0,
      playerMessage: null,
    });
    expect(budgetFallback.fallbackUsed).toBe(true);
    expect(budgetFallback.providerId).toBe('offline_demo');

    // 5. Classic theme omits Xianxia flows & prior Xianxia banter, preserves coaching, and uses entry personaId.
    const switchedClassicGame: StoredGame = {
      ...makeSampleGame({
        theme: 'classic',
        personaId: 'mentor-big-senior-sister',
        spoilerSettings: { spoilersEnabled: true },
      }),
      banterHistory: [
        {
          entryId: 'b_xianxia',
          turnNumber: 1,
          turnId: 'turn_1',
          gameRevision: 2,
          speakerRole: 'ai',
          speakerName: 'Seventh-Peak Dry Master',
          theme: 'xianxia',
          personaId: 'mentor-seventh-peak-master',
          message: 'Fellow Daoist, guard the D4 star-point in this cultivation realm.',
          coaching: 'Keep liberty count above two.',
          containsReminiscenceLore: false,
          createdAt: new Date().toISOString(),
        },
        {
          entryId: 'b_classic',
          turnNumber: 1,
          turnId: 'turn_1',
          gameRevision: 3,
          speakerRole: 'ai',
          speakerName: 'Senior Coach',
          theme: 'classic',
          personaId: 'mentor-seventh-peak-master',
          message: 'Extend solidly along the third line.',
          coaching: 'Prevent the cut at C5.',
          containsReminiscenceLore: false,
          createdAt: new Date().toISOString(),
        },
      ],
    };
    const classicPrompt = buildMaxContextPrompt({
      game: switchedClassicGame,
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'What about C5?',
    }).prompt;
    expect(classicPrompt.includes('Guided Cultivation')).toBe(false);
    expect(classicPrompt.includes('Guided Tutor')).toBe(true);
    expect(classicPrompt.includes('cultivation realm')).toBe(false);
    expect(classicPrompt.includes('Extend solidly along the third line.')).toBe(true);
    expect(classicPrompt.includes('Prevent the cut at C5.')).toBe(true);
    expect(classicPrompt.includes('Stoic Club Sensei (Coach Sato)')).toBe(true);

    // 6. Spoiler-OFF catches callback phrases from OTHER personas + repository Ask playerContainsReminiscenceLore filtering.
    const crossPersonaLeak: AiProvider = {
      providerId: 'codex',
      getStatus: () => ({
        providerId: 'codex',
        tier: 'cli',
        enabled: true,
        status: 'passed',
        reason: null,
        supportsThinkingLevel: true,
        defaultModel: 'gpt-6.2-sol',
        lastProbedAt: null,
      }),
      execute: async () => ({
        selectedCandidateId: 'cand_1',
        mood: 'amused',
        message: 'Recall those pill-furnace-disasters from before!',
        coaching: null,
      }),
    };
    const crossOrch = new AiOrchestrator({ catalog, customProviders: [crossPersonaLeak] });
    const crossFallback = await crossOrch.narrateTurn({
      game: makeSampleGame({
        personaId: 'mentor-seventh-peak-master',
        aiConfig: { providerId: 'codex', model: 'gpt-6.2-sol', thinkingLevel: null },
      }),
      session,
      candidateShortlist: makeCandidateShortlist(game.gameRevision),
      latestPlayerAssessment: null,
      latestCapturedCount: 0,
      playerMessage: null,
    });
    expect(crossFallback.fallbackUsed).toBe(true);

    const repo = new SqliteGameRepository(path.join(dir, 'ask-lore.sqlite'));
    await repo.init();
    try {
      const askGame = await repo.createGame({
        gameId: 'ask-lore-filter-game',
        rules: game.rules,
        settings: game.settings,
      });
      const withLoreAsk = (await repo.appendAskBanter({
        gameId: askGame.gameId,
        expectedGameRevision: askGame.gameRevision,
        requestId: 'ask_lore_1',
        playerSpeakerName: 'Player',
        playerQuestion: 'Tell me about Yun Zhi and Master Seventh.',
        aiSpeakerName: 'Seventh-Peak Dry Master',
        aiMessage: 'That memory belongs to another time.',
        aiMood: 'calm',
        aiCoaching: null,
        containsReminiscenceLore: true,
      })).game;
      const offFiltered = withLoreAsk.banterHistory.filter((b) => !b.containsReminiscenceLore);
      expect(offFiltered.length).toBe(0);
    } finally {
      await repo.close();
    }

    // 7. Turn-0 Ask compaction prevents floor exhaustion & OfflineDemo mistakes_only gates coaching cleanly.
    const manyTurnZeroAsks = Array.from({ length: 45 }, (_, idx) => ({
      entryId: `ask0_${idx}`,
      turnNumber: 0,
      turnId: `ask_${idx}`,
      gameRevision: 1,
      speakerRole: 'ai' as const,
      speakerName: 'Seventh-Peak Dry Master',
      theme: 'xianxia' as const,
      message: `Opening question ${idx}: ` + 'Keep third-line stability balanced before invading corners. '.repeat(3),
      containsReminiscenceLore: false,
      createdAt: new Date().toISOString(),
    }));
    const openingAskGame: StoredGame = {
      ...makeSampleGame(),
      turns: [],
      banterHistory: manyTurnZeroAsks,
    };
    const compactedAskZero = buildMaxContextPrompt({
      game: openingAskGame,
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'Where next?',
      contextWindowTokens: 5_000,
      reservedOutputTokens: 400,
      harnessOverheadTokens: 400,
      minRecentVerbatimTurns: 2,
      compactionBatchSize: 10,
    });
    expect(compactedAskZero.compacted).toBe(true);
    expect(compactedAskZero.estimatedTokens).toBeLessThanOrEqual(compactedAskZero.usableBudget);

    const offlineTurnGame = makeSampleGame({ coachingFrequency: 'mistakes_only' });
    const demoMistakesOnly = await orchestrator.narrateTurn({
      game: offlineTurnGame,
      session,
      candidateShortlist: makeCandidateShortlist(game.gameRevision),
      latestPlayerAssessment: {
        schemaVersion: 1,
        assessorTier: 'offline_demo',
        engineMode: 'offline_demo',
        humanSLProfile: 'rank_10k',
        rules: offlineTurnGame.rules,
        komi: offlineTurnGame.rules.komi,
        perspective: 'B',
        visits: 0,
        playedMoveVisits: 0,
        winrateBefore: null,
        winrateAfter: null,
        scoreLeadBefore: null,
        scoreLeadAfter: null,
        scoreLoss: null,
        rootScoreSwing: null,
        humanPolicy: null,
        moveQuality: 'good',
        unknownReason: null,
        topPlayerAlternatives: [],
        tacticalFacts: {
          capturedStones: 0,
          placedGroupLiberties: 3,
          isSelfAtari: false,
          adjacentAtariCount: 0,
          isKoCapture: false,
          summary: 'Solid move',
        },
      },
      latestCapturedCount: 0,
      playerMessage: null,
    });
    expect(demoMistakesOnly.output.coaching).toBeNull();

    // 8. REST BYOK HTTPS & redirect enforcement + Ollama num_ctx + OpenAI reasoning_effort.
    expect(() =>
      new OpenAiCompatibleRestProvider({ baseUrl: 'http://example.com/v1' }),
    ).toThrow();
    expect(() =>
      new AnthropicRestProvider({ baseUrl: 'http://example.com/v1' }),
    ).toThrow();

    let capturedOllamaBody: Record<string, unknown> | null = null;
    const ollamaCtx = new OllamaAiProvider({
      fetchImpl: async (_url, init) => {
        capturedOllamaBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            message: {
              content: JSON.stringify({
                selectedCandidateId: 'cand_1',
                mood: 'calm',
                message: 'Ollama reply.',
                coaching: null,
              }),
            },
          }),
          { status: 200 },
        );
      },
    });
    await ollamaCtx.execute({
      kind: 'turn',
      game,
      prompt: 'test',
      candidateShortlist: makeCandidateShortlist(game.gameRevision),
      latestPlayerAssessment: null,
      latestCapturedCount: 0,
      expectedGameRevision: game.gameRevision,
      aiConfig: { providerId: 'ollama', model: 'qwen2.5:8k', thinkingLevel: null },
      outputSchema: buildTurnOutputSchema({ allowedCandidateIds: ['cand_1', 'cand_2'], mode: 'turn' }),
    });
    expect((capturedOllamaBody as { options?: { num_ctx?: number } } | null)?.options?.num_ctx).toBe(
      8_192,
    );

    // 9. AGY stream-json descriptor isolation probe & raw duplicate-key extraction.
    const agyDupNdjson = [
      JSON.stringify({ event: 'init', conversation_id: 'c1', init: {} }),
      `{"event":"result","result":{"status":"SUCCESS","structured_output":{"selectedCandidateId":"cand_1","selectedCandidateId":"cand_2","mood":"calm","message":"hi","coaching":null}}}`,
    ].join('\n');
    const agyDupCheck = validateAiOutput(extractAgyStreamJsonOutput(agyDupNdjson), {
      mode: 'turn',
      expectedGameRevision: game.gameRevision,
      candidateShortlist: makeCandidateShortlist(game.gameRevision),
    });
    expect(agyDupCheck.ok).toBe(false);
    if (!agyDupCheck.ok) expect(agyDupCheck.reason).toBe('duplicate_key');

    const agyBuiltin = BUILTIN_CLI_HARNESSES.find((d) => d.id === 'agy');
    expect(agyBuiltin?.verifiedSandboxFlags).toBe(true);
    expect(agyBuiltin?.usesStdinPrompt).toBe(true);
    const agyMockScript = path.join(dir, 'agy-stream-mock.mjs');
    await fs.writeFile(
      agyMockScript,
      `let buf = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (c) => buf += c); process.stdin.on('end', () => { const msg = JSON.parse(buf.trim()); if (!String(msg?.message?.content || '').includes('cand_1')) process.exit(2); process.stdout.write(JSON.stringify({ event: 'init', conversation_id: 'c2' }) + '\\n'); process.stdout.write(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', structured_output: { selectedCandidateId: 'cand_1', mood: 'calm', message: 'AGY stream OK.', coaching: null } } }) + '\\n'); });`,
      'utf8',
    );
    const agyMockDesc: CliHarnessDescriptor = {
      ...agyBuiltin!,
      binaryNames: [process.execPath],
      extraDirs: [path.dirname(process.execPath)],
      buildInvocation: ({ schemaFile, prompt, model, thinkingLevel }) => {
        const inner = agyBuiltin!.buildInvocation({
          binaryPath: process.execPath,
          workDir: dir,
          controlDir: dir,
          schemaFile,
          schemaText: '{}',
          outFile: '',
          prompt,
          model,
          thinkingLevel,
        });
        return {
          ...inner,
          args: [agyMockScript, ...inner.args],
        };
      },
    };
    const agyReg = new HarnessRegistry([agyMockDesc]);
    const agyOrch = new AiOrchestrator({ catalog, harnessRegistry: agyReg });
    const agyStatus = agyOrch.listProviderStatuses().find((s) => s.providerId === 'agy');
    expect(agyStatus?.supportsThinkingLevel).toBe(true);
    expect(agyStatus?.defaultModel).toBe('gemini-4-neon-medium');
    const agyRun = await agyOrch.narrateTurn({
      game: makeSampleGame({ aiConfig: { providerId: 'agy', model: 'gemini-4-neon-medium', thinkingLevel: 'low' } }),
      session,
      candidateShortlist: makeCandidateShortlist(game.gameRevision),
      latestPlayerAssessment: null,
      latestCapturedCount: 0,
      playerMessage: null,
    });
    expect(agyRun.fallbackUsed).toBe(false);
    expect(agyRun.providerId).toBe('agy');
    expect(agyRun.output.message).toBe('AGY stream OK.');
  });

  it('resolves agy model/effort conflicts, parses CLI model catalogs, and builds review prompts with top alternatives', async () => {
    expect(resolveAgyModelAndEffort(null, 'high', 'gemini-4-neon-medium')).toEqual({
      model: 'gemini-4-neon-high',
      effort: null,
    });
    expect(resolveAgyModelAndEffort('gemini-4-hydrogen-low', 'high')).toEqual({
      model: 'gemini-4-hydrogen-low',
      effort: null,
    });
    expect(resolveAgyModelAndEffort('gemini-4-neon', 'high')).toEqual({
      model: 'gemini-4-neon-high',
      effort: null,
    });
    expect(resolveAgyModelAndEffort('gemini-4-neon', null)).toEqual({
      model: 'gemini-4-neon-medium',
      effort: null,
    });
    expect(
      resolveAgyModelAndEffort('gemini-future-model', 'xhigh', 'gemini-4-neon-medium', [
        { id: 'gemini-future-model', label: 'Gemini Future', supportedThinkingLevels: ['low', 'xhigh'] },
      ]),
    ).toEqual({
      model: 'gemini-future-model-xhigh',
      effort: null,
    });
    expect(resolveAgyModelAndEffort('custom-base', 'high')).toEqual({
      model: 'custom-base',
      effort: 'high',
    });

    const agyModels = parseAgyModelsOutput([
      'Fetching available models...',
      'gemini-4-neon-high\tGemini 4 Neon (High)',
      'gemini-4-neon-low\tGemini 4 Neon (Low)',
      'gemini-4-neon-medium\tGemini 4 Neon (Medium)',
      'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
      'fable-x\tFable Model',
      'claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)',
      'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
      'standalone-model\tStandalone Model',
    ].join('\n'));
    expect(agyModels).toEqual([
      {
        id: 'gemini-4-neon',
        label: 'Gemini 4 Neon',
        supportedThinkingLevels: ['low', 'medium', 'high'],
        thinkingLevelModelIds: {
          low: 'gemini-4-neon-low',
          medium: 'gemini-4-neon-medium',
          high: 'gemini-4-neon-high',
        },
      },
      {
        id: 'claude-sonnet-5-5',
        label: 'Claude Sonnet 5.5',
        supportedThinkingLevels: ['medium', 'high'],
        thinkingLevelModelIds: {
          medium: 'claude-sonnet-5-5-medium',
          high: 'claude-sonnet-5-5-high',
        },
      },
      { id: 'standalone-model', label: 'Standalone Model' },
    ]);

    const codexModels = parseCodexModelsCache(JSON.stringify({
      models: [
        {
          slug: 'gpt-6.2-sol',
          display_name: 'GPT-6.2-Sol',
          supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }],
        },
        { slug: 'codex-auto-review', display_name: 'Codex Auto Review' },
      ],
    }));
    expect(codexModels).toEqual([
      { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', supportedThinkingLevels: ['low', 'high'] },
    ]);

    const longAskOut = validateAiOutput(
      JSON.stringify({
        selectedCandidateId: null,
        mood: 'calm',
        message: 'M'.repeat(1600),
        coaching: 'C'.repeat(1200),
      }),
      { mode: 'ask', expectedGameRevision: 1, candidateShortlist: [] },
    );
    expect(longAskOut.ok).toBe(true);

    const catalog = await loadCuratedRosterFromDisk();
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const session = GoGameSession.create(rules);
    const m1 = session.playGtp('B', 'E7');
    if (!m1.ok) throw new Error('expected move ok');
    const reviewGame: StoredGame = {
      ...makeSampleGame(),
      turns: [
        {
          turnId: 'turn_1',
          turnNumber: 1,
          requestId: 'req_1',
          attemptId: 'att_1',
          preTurnGameRevision: 1,
          gameRevision: 3,
          phase: 'complete',
          playerColor: 'B',
          playerMoveNumber: 1,
          playerMoveGtp: 'E7',
          playerMoveSgf: 'ec',
          playerCapturedCount: 0,
          playerMessage: null,
          playerAssessment: {
            schemaVersion: 1,
            assessorTier: 'katago_dual',
            engineMode: 'katago_human_sl',
            humanSLProfile: 'rank_10k',
            rules,
            komi: 7.5,
            perspective: 'B',
            visits: 50,
            playedMoveVisits: 12,
            winrateBefore: 0.48,
            winrateAfter: 0.25,
            scoreLeadBefore: -0.5,
            scoreLeadAfter: -6.2,
            scoreLoss: 5.7,
            rootScoreSwing: -5.7,
            humanPolicy: 0.01,
            moveQuality: 'blunder',
            unknownReason: null,
            topPlayerAlternatives: [{ gtpCoord: 'F4', winrate: 0.5, scoreLead: 0.1, visits: 25, pv: ['F4', 'F3'] }],
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 4,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: '4 liberties',
            },
          },
          aiColor: 'W',
          aiMoveNumber: 2,
          aiMoveGtp: 'F7',
          aiMoveSgf: 'fc',
          aiCapturedCount: 0,
          aiAssessment: null,
          candidateShortlist: [],
          selectedCandidateId: null,
          aiMessage: 'Answer',
          aiMood: 'calm',
          aiCoaching: null,
          createdAt: '',
          updatedAt: '',
        },
      ],
    };
    const promptRes = buildMaxContextPrompt({
      game: reviewGame,
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'Please review the game and point out mistakes.',
    });
    const m2 = session.playGtp('W', 'F7');
    if (!m2.ok) throw new Error('expected white move ok');
    const tutorWithRecs: StoredGame = {
      ...reviewGame,
      settings: { ...reviewGame.settings, flow: 'tutor' },
      turns: [
        {
          ...reviewGame.turns[0]!,
          recommendedNextMoves: [
            { gtpCoord: 'D4', winrate: 0.56, scoreLead: 1.4, visits: 80, pv: ['D4', 'C6'] },
            { gtpCoord: 'F5', winrate: 0.52, scoreLead: 0.7, visits: 45, pv: ['F5'] },
            { gtpCoord: 'C6', winrate: 0.49, scoreLead: -0.2, visits: 22, pv: ['C6'] },
            { gtpCoord: 'G3', winrate: 0.41, scoreLead: -2.0, visits: 9, pv: ['G3'] },
            { gtpCoord: 'H1', winrate: 0.25, scoreLead: -4.2, visits: 3, pv: ['H1'] },
            { gtpCoord: 'B2', winrate: 0.14, scoreLead: -7.6, visits: 1, pv: ['B2'] },
            { gtpCoord: 'A9', winrate: 0.10, scoreLead: -9.6, visits: 1, pv: ['A9'] },
          ],
        },
      ],
    };
    const promptWithRecs = buildMaxContextPrompt({
      game: tutorWithRecs,
      session,
      catalog,
      mode: 'turn',
      candidateShortlist: makeCandidateShortlist(3),
    });
    expect(promptWithRecs.prompt).toContain(
      'Strongest continuations for B right now: D4(1.4), F5(0.7), C6(-0.2)',
    );
    expect(promptWithRecs.prompt).toContain(
      'Weaker board candidates shown in Grey/Red (do NOT recommend these as good; explain why they lose ground if the player asks): G3(mistake, -3.4 pts), H1(bad, -5.6 pts)',
    );
    expect(promptWithRecs.prompt).not.toContain('B2(blunder');

    const promptWithSevenRecs = buildMaxContextPrompt({
      game: {
        ...tutorWithRecs,
        settings: { ...tutorWithRecs.settings, recommendationCount: 7 },
      },
      session,
      catalog,
      mode: 'turn',
      candidateShortlist: makeCandidateShortlist(3),
    });
    expect(promptWithSevenRecs.prompt).toContain('B2(blunder, -9.0 pts), A9(blunder, -11.0 pts)');

    const promptWithTwoRecs = buildMaxContextPrompt({
      game: {
        ...tutorWithRecs,
        settings: { ...tutorWithRecs.settings, recommendationCount: 2 },
      },
      session,
      catalog,
      mode: 'turn',
      candidateShortlist: makeCandidateShortlist(3),
    });
    expect(promptWithTwoRecs.prompt).toContain('Strongest continuations for B right now: D4(1.4), F5(0.7)');
    expect(promptWithTwoRecs.prompt).not.toContain('G3(mistake');
    expect(promptRes.prompt).toContain('best=[F4(0.1)]');
    expect(promptRes.prompt).toContain('=== GAME REVIEW KEY TURNING POINTS ===');
    expect(promptRes.prompt).toContain('stronger alternatives were F4[pv:F4-F3]');
    expect(promptWithRecs.prompt).toContain('NEVER mention "KataGo"');
    expect(promptWithRecs.prompt).not.toContain('Immutable Shortlist');

    // Short turn remark schema/validation + quality recommendation filtering in prompts + human_local referee comment.
    const shortSchema = buildTurnOutputSchema({
      allowedCandidateIds: ['cand_1'],
      mode: 'turn',
      remarkStyle: 'short_subtext',
    });
    expect((shortSchema.properties as { message: { maxLength: number }; coaching: { type: string } }).message.maxLength).toBe(360);
    expect((shortSchema.properties as { coaching: { type: string } }).coaching.type).toBe('null');
    expect(
      validateAiOutput(
        JSON.stringify({ selectedCandidateId: 'cand_1', mood: 'teasing', message: 'A'.repeat(361), coaching: null }),
        {
          mode: 'turn',
          expectedGameRevision: 3,
          candidateShortlist: makeCandidateShortlist(3),
          remarkStyle: 'short_subtext',
        },
      ).ok,
    ).toBe(false);
    expect(
      validateAiOutput(
        JSON.stringify({ selectedCandidateId: 'cand_1', mood: 'teasing', message: 'Too chatty.', coaching: 'Extra tip' }),
        {
          mode: 'turn',
          expectedGameRevision: 3,
          candidateShortlist: makeCandidateShortlist(3),
          remarkStyle: 'short_subtext',
        },
      ).ok,
    ).toBe(false);

    const commentOrch = new AiOrchestrator({ catalog });
    const commentRes = await commentOrch.narrateCommentTurn({
      game: makeSampleGame({ opponentMode: 'human_local', remarkStyle: 'short_subtext' }),
      session,
      latestPlayerAssessment: null,
      latestCapturedCount: 0,
      playerMessage: null,
    });
    expect(commentRes.output.selectedCandidateId).toBeNull();
    expect(commentRes.output.coaching).toBeNull();
    expect(commentRes.output.message.length).toBeLessThanOrEqual(220);
  });

  it('guards unassisted play prompts and offline demo responses when recommendationsActive is false', async () => {
    const catalog = await loadCuratedRosterFromDisk();
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const session = GoGameSession.create(rules);
    const m1 = session.playGtp('B', 'E7');
    if (!m1.ok) throw new Error('expected move 1 ok');
    const m2 = session.playGtp('W', 'F7');
    if (!m2.ok) throw new Error('expected move 2 ok');

    const baseGame = makeSampleGame({ flow: 'tutor', coachingFrequency: 'active' });
    const olderTurn = {
      ...baseGame.turns[0]!,
      turnId: 'turn_1',
      turnNumber: 1,
      playerMoveNumber: 1,
      playerMoveGtp: 'C3',
      playerAssessment: {
        schemaVersion: 1 as const,
        assessorTier: 'katago_dual' as const,
        engineMode: 'katago_human_sl' as const,
        humanSLProfile: 'rank_10k' as const,
        rules,
        komi: 7.5,
        perspective: 'B' as const,
        visits: 40,
        playedMoveVisits: 20,
        winrateBefore: 0.5,
        winrateAfter: 0.45,
        scoreLeadBefore: 0,
        scoreLeadAfter: -1.1,
        scoreLoss: 1.1,
        rootScoreSwing: -1.1,
        humanPolicy: 0.12,
        moveQuality: 'inaccuracy' as const,
        unknownReason: null,
        topPlayerAlternatives: [{ gtpCoord: 'E5', winrate: 0.51, scoreLead: 0.2, visits: 30, pv: ['E5'] }],
        tacticalFacts: {
          capturedStones: 0,
          placedGroupLiberties: 4,
          isSelfAtari: false,
          adjacentAtariCount: 0,
          isKoCapture: false,
          summary: 'solid corner',
        },
      },
      aiMoveNumber: 2,
      aiMoveGtp: 'G3',
    };
    const latestTurn = {
      ...olderTurn,
      turnId: 'turn_2',
      turnNumber: 2,
      playerMoveNumber: 3,
      playerMoveGtp: 'E7',
      playerAssessment: {
        ...olderTurn.playerAssessment,
        winrateAfter: 0.25,
        scoreLeadAfter: -6.2,
        scoreLoss: 5.7,
        rootScoreSwing: -5.7,
        humanPolicy: 0.01,
        moveQuality: 'blunder' as const,
        topPlayerAlternatives: [{ gtpCoord: 'F4', winrate: 0.52, scoreLead: 0.4, visits: 35, pv: ['F4', 'F3'] }],
        tacticalFacts: {
          capturedStones: 0,
          placedGroupLiberties: 2,
          isSelfAtari: false,
          adjacentAtariCount: 0,
          isKoCapture: false,
          summary: '2 liberties',
        },
      },
      aiMoveNumber: 2,
      aiMoveGtp: 'F7',
      recommendedNextMoves: [
        { gtpCoord: 'D4', winrate: 0.56, scoreLead: 1.4, visits: 80, pv: ['D4', 'C6'] },
        { gtpCoord: 'G3', winrate: 0.41, scoreLead: -2.0, visits: 9, pv: ['G3'] },
      ],
    };
    const multiTurnGame: StoredGame = {
      ...baseGame,
      turns: [olderTurn, latestTurn],
    };

    const assistedPrompt = buildMaxContextPrompt({
      game: multiTurnGame,
      session,
      catalog,
      mode: 'turn',
      candidateShortlist: makeCandidateShortlist(multiTurnGame.gameRevision),
      recommendationsActive: true,
    });
    expect(assistedPrompt.prompt).toContain('Strongest continuations for B right now: D4(1.4)');
    expect(assistedPrompt.prompt).toContain('Weaker board candidates shown in Grey/Red');
    expect(assistedPrompt.prompt).toContain('T2 B E7: blunder (loss=5.7, wr=25.0%, hp=1.0%) | 2 liberties | best=[F4(0.4)]');
    expect(assistedPrompt.prompt).not.toContain('Unassisted Play Mode (Board Recommendations OFF)');

    const unassistedTurnPrompt = buildMaxContextPrompt({
      game: multiTurnGame,
      session,
      catalog,
      mode: 'turn',
      candidateShortlist: makeCandidateShortlist(multiTurnGame.gameRevision),
      recommendationsActive: false,
    });
    expect(unassistedTurnPrompt.prompt).toContain('Unassisted Play Mode (Board Recommendations OFF)');
    expect(unassistedTurnPrompt.prompt).not.toContain('Strongest continuations for');
    expect(unassistedTurnPrompt.prompt).not.toContain('Weaker board candidates shown in Grey/Red');
    expect(unassistedTurnPrompt.prompt).toContain('T1 B C3: inaccuracy (loss=1.1, wr=45.0%, hp=12.0%) | solid corner');
    expect(unassistedTurnPrompt.prompt).not.toContain('best=[E5(0.2)]');
    expect(unassistedTurnPrompt.prompt).toContain('T2 B E7: blunder (loss=5.7, wr=25.0%, hp=1.0%) | 2 liberties');
    expect(unassistedTurnPrompt.prompt).not.toContain('best=[F4(0.4)]');
    expect(unassistedTurnPrompt.prompt).not.toContain('suggest 1-2 stronger intersections from best=[...]');

    const unassistedTipPrompt = buildMaxContextPrompt({
      game: multiTurnGame,
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'Please give me a focused conceptual coaching tip on this position without giving away exact coordinates.',
      recommendationsActive: false,
    });
    expect(unassistedTipPrompt.prompt).toContain('Unassisted Play Mode (Board Recommendations OFF)');
    expect(unassistedTipPrompt.prompt).not.toContain('suggest 1-2 concrete intersections');
    expect(unassistedTipPrompt.prompt).not.toContain('Strongest continuations for');
    expect(unassistedTipPrompt.prompt).not.toContain('best=[F4(0.4)]');

    const reviewAskPrompt = buildMaxContextPrompt({
      game: multiTurnGame,
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'Please review this game.',
      recommendationsActive: false,
    });
    expect(reviewAskPrompt.prompt).toContain('Unassisted Play Mode (Board Recommendations OFF)');
    expect(reviewAskPrompt.prompt).toContain('=== GAME REVIEW KEY TURNING POINTS ===');
    expect(reviewAskPrompt.prompt).not.toContain('best=[F4(0.4)]');
    expect(reviewAskPrompt.prompt).not.toContain('stronger alternatives were');

    const finishedReviewPrompt = buildMaxContextPrompt({
      game: { ...multiTurnGame, phase: 'finished' },
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'Please review this game.',
      recommendationsActive: false,
    });
    expect(finishedReviewPrompt.prompt).not.toContain('Unassisted Play Mode (Board Recommendations OFF)');
    expect(finishedReviewPrompt.prompt).toContain('=== GAME REVIEW KEY TURNING POINTS ===');
    expect(finishedReviewPrompt.prompt).toContain('best=[F4(0.4)]');

    const orchestrator = new AiOrchestrator({ catalog });
    const unassistedTipRes = await orchestrator.answerQuestion({
      game: multiTurnGame,
      session,
      question: 'Please give me a coaching tip on this position.',
      recommendationsActive: false,
    });
    expect(unassistedTipRes.output.message).not.toContain('F4');

    const assistedTipRes = await orchestrator.answerQuestion({
      game: multiTurnGame,
      session,
      question: 'Please give me a coaching tip on this position.',
      recommendationsActive: true,
    });
    expect(assistedTipRes.output.message).toContain('F4');

    const unassistedTurnRes = await orchestrator.narrateTurn({
      game: multiTurnGame,
      session,
      candidateShortlist: makeCandidateShortlist(multiTurnGame.gameRevision),
      latestPlayerAssessment: latestTurn.playerAssessment,
      latestCapturedCount: 0,
      playerMessage: null,
      recommendationsActive: false,
    });
    expect(unassistedTurnRes.output.message).not.toContain('F4');
  });

  it('deduplicates standalone and effort-suffixed agy model IDs and guards unsupported default variants', () => {
    const parsed = parseAgyModelsOutput([
      'Fetching available models...',
      'foo\tFoo Standalone',
      'foo-high\tFoo (High)',
      'foo-low\tFoo (Low)',
      'bar-medium\tBar (Medium)',
      'solo-model\tSolo Bare Model',
    ].join('\n'));
    const fooEntries = parsed.filter((m) => m.id === 'foo');
    expect(fooEntries).toHaveLength(1);
    expect(fooEntries[0]?.supportedThinkingLevels).toEqual(['none', 'low', 'high']);
    expect(fooEntries[0]?.thinkingLevelModelIds).toEqual({
      none: 'foo',
      low: 'foo-low',
      high: 'foo-high',
    });
    // Standalone model without effort variants stays bare verbatim.
    expect(resolveAgyModelAndEffort('solo-model', 'high', 'bar-medium', parsed)).toEqual({
      model: 'solo-model',
      effort: null,
    });

    // Default model family only permits listed levels when availableModels is provided.
    expect(resolveAgyModelAndEffort(null, 'xhigh', 'bar-medium', parsed)).toEqual({
      model: 'bar-medium',
      effort: null,
    });
    expect(resolveAgyModelAndEffort(null, 'low', 'foo-high', parsed)).toEqual({
      model: 'foo-low',
      effort: null,
    });
    expect(resolveAgyModelAndEffort(null, 'none', 'foo-high', parsed)).toEqual({
      model: 'foo',
      effort: null,
    });
  });

  it('includes verified group liberties, active rank, player-asked evals without leaking unasked best coords, skips pass anomalies in review, and permits 6000-char ask messages', () => {
    const catalog = {
      schemaVersion: 1 as const,
      mentors: [{
        id: 'mentor-test',
        name: 'Big Senior Sister',
        title: 'Senior Sister',
        bio: 'Patient guide.',
        classicCounterpartName: 'Coach Lin',
        classicCounterpartBio: 'Patient Go coach.',
        humanSLProfile: 'rank_9d' as const,
        playstyleBias: 'territorial' as const,
        isDefault: true,
        selectionTier: 'core' as const,
        voiceDirective: 'Stay calm.',
        reminiscencePack: null,
      }],
      opponents: [],
    };
    const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' });
    const session = GoGameSession.create(rules);
    const b1 = session.playGtp('B', 'E5');
    const w1 = session.playGtp('W', 'D5');
    const bPass = session.playGtp('B', 'pass');
    if (!b1.ok || !w1.ok || !bPass.ok) throw new Error('expected legal moves');

    const baseTurn = {
      turnId: 't_1',
      turnNumber: 1,
      requestId: 'r_1',
      attemptId: 'a_1',
      preTurnGameRevision: 1,
      gameRevision: 2,
      phase: 'complete' as const,
      playerColor: 'B' as const,
      playerMoveNumber: 1,
      playerMoveGtp: 'E5',
      playerMoveSgf: 'ee',
      playerCapturedCount: 0,
      playerMessage: null,
      playerAssessment: {
        schemaVersion: 1 as const,
        assessorTier: 'katago_dual' as const,
        engineMode: 'katago_human_sl' as const,
        humanSLProfile: 'rank_9d' as const,
        rules,
        komi: rules.komi,
        perspective: 'B' as const,
        visits: 40,
        playedMoveVisits: 20,
        winrateBefore: 0.5,
        winrateAfter: 0.48,
        scoreLeadBefore: 0.2,
        scoreLeadAfter: -0.2,
        scoreLoss: 0.4,
        rootScoreSwing: -0.4,
        humanPolicy: 0.2,
        moveQuality: 'good' as const,
        unknownReason: null,
        topPlayerAlternatives: [
          { gtpCoord: 'F5', winrate: 0.5, scoreLead: 0.2, visits: 20, pv: ['F5'] },
        ],
        tacticalFacts: {
          capturedStones: 0,
          placedGroupLiberties: 3,
          isSelfAtari: false,
          adjacentAtariCount: 0,
          isKoCapture: false,
          summary: '3 liberties',
        },
      },
      aiColor: 'W' as const,
      aiMoveNumber: 2,
      aiMoveGtp: 'D5',
      aiMoveSgf: 'de',
      aiCapturedCount: 0,
      aiAssessment: null,
      candidateShortlist: [],
      selectedCandidateId: null,
      aiMessage: 'Solid.',
      aiMood: 'calm' as const,
      aiCoaching: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const passAnomalyTurn = {
      ...baseTurn,
      turnId: 't_2',
      turnNumber: 2,
      playerMoveNumber: 3,
      playerMoveGtp: 'pass',
      playerMoveSgf: '',
      aiColor: null,
      aiMoveNumber: null,
      aiMoveGtp: null,
      aiMoveSgf: null,
      playerAssessment: {
        ...baseTurn.playerAssessment,
        scoreLoss: 8.1,
        rootScoreSwing: 0.2,
        moveQuality: 'blunder' as const,
        tacticalFacts: { ...baseTurn.playerAssessment.tacticalFacts, summary: 'pass at end' },
      },
    };
    const game: StoredGame = {
      gameId: 'prompt-check',
      schemaVersion: 1,
      gameRevision: 4,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      phase: 'playing',
      rules,
      settings: {
        flow: 'tutor',
        engineMode: 'katago_human_sl',
        personaId: 'mentor-test',
        humanSLProfile: 'rank_9d',
        explicitRankOverride: null,
        theme: 'classic',
        spoilerSettings: DEFAULT_SPOILER_SETTINGS,
        aiConfig: { providerId: 'codex', model: 'gpt-6.3-astra', thinkingLevel: 'medium' },
        coachingFrequency: 'active',
        opponentMode: 'ai',
      },
      moves: session.getMoves(),
      turns: [baseTurn, passAnomalyTurn],
      banterHistory: [],
      deadStoneVertices: [],
      finalScore: null,
      latestEventId: 1,
      revisionCheckpoints: [],
    };

    const askPrompt = buildMaxContextPrompt({
      game,
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'Would E6 make sense here?',
      recommendationsActive: false,
      playerAskedMoveEvaluations: ['E6: blunder (~-5.0 pts) | 2 liberties'],
    });
    expect(askPrompt.prompt).toContain('Active Opponent Strength: 9d (persona default)');
    expect(askPrompt.prompt).toContain('Verified Board Groups & Liberties');
    expect(askPrompt.prompt).toContain('- 1 stone (E5): 3 liberties');
    expect(askPrompt.prompt).toContain('- 1 stone (D5): 3 liberties');
    expect(askPrompt.prompt).not.toContain('(at ');
    expect(askPrompt.prompt).toContain('E6: blunder (~-5.0 pts) | 2 liberties');
    expect(askPrompt.prompt).not.toContain('best=[F5');

    // Assisted Ask includes exact low-liberty coordinates.
    const assistedAskPrompt = buildMaxContextPrompt({
      game,
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'What are the liberties right now?',
      recommendationsActive: true,
    });
    expect(assistedAskPrompt.prompt).toContain('- 1 stone (E5): 3 liberties (at E4, E6, F5)');

    // Asking "Analyze D4" during live play must NOT bypass unassisted mode.
    const analyzeMovePrompt = buildMaxContextPrompt({
      game,
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'Analyze D4 for me please',
      recommendationsActive: false,
    });
    expect(analyzeMovePrompt.prompt).toContain('Unassisted Play Mode (Board Recommendations OFF)');
    expect(analyzeMovePrompt.prompt).not.toContain('=== GAME REVIEW KEY TURNING POINTS ===');
    expect(analyzeMovePrompt.prompt).not.toContain('best=[F5');

    const reviewPrompt = buildMaxContextPrompt({
      game: { ...game, phase: 'finished' },
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'Please review this game.',
      recommendationsActive: true,
    });
    expect(reviewPrompt.prompt).toContain('terminal pass scoring quirk(s) ignored');
    expect(reviewPrompt.prompt).not.toContain('Turn 2 (B pass, quality=blunder');

    const askSchema = buildTurnOutputSchema({ allowedCandidateIds: [], mode: 'ask' }) as {
      properties: { message: { maxLength: number } };
    };
    expect(askSchema.properties.message.maxLength).toBe(6000);
    const okMsg = 'A'.repeat(5999);
    const tooLongMsg = 'A'.repeat(6001);
    expect(
      validateAiOutput(JSON.stringify({ selectedCandidateId: null, mood: 'calm', message: okMsg, coaching: null }), {
        mode: 'ask',
        expectedGameRevision: 1,
        candidateShortlist: [],
      }).ok,
    ).toBe(true);
    expect(
      validateAiOutput(JSON.stringify({ selectedCandidateId: null, mood: 'calm', message: tooLongMsg, coaching: null }), {
        mode: 'ask',
        expectedGameRevision: 1,
        candidateShortlist: [],
      }).ok,
    ).toBe(false);
  });

  it('grounds post-undo and duel Ask prompts using liveRecommendedNextMoves and currentBoardPositionGuide without leaking unasked coordinates', async () => {
    const catalog = await loadCuratedRosterFromDisk();
    const rules = createRulesConfig({ boardSize: 9, komi: 6.5, rulesetPreset: 'chinese' });
    const session = GoGameSession.create(rules);
    expect(session.playGtp('B', 'E5').ok).toBe(true);
    // Simulate post-undo mismatch: turn record claims move 2, current board has only 1 move.
    const staleTurn: TurnRecord = {
      turnNumber: 1,
      turnId: 't1',
      playerColor: 'B',
      playerMoveNumber: 1,
      playerMoveGtp: 'E5',
      playerCapturedCount: 0,
      playerAssessment: null,
      aiColor: 'W',
      aiMoveNumber: 2,
      aiMoveGtp: 'D5',
      aiCapturedCount: 0,
      aiAssessment: null,
      selectedCandidateId: 'cand_1',
      recommendedNextMoves: [
        { gtpCoord: 'G7', winrate: 0.55, scoreLead: 1.5, visits: 60, pv: ['G7'] },
      ],
      createdAt: '2026-01-01T00:00:00Z',
    };
    const duelGame: StoredGame = {
      gameId: 'ask-post-undo-duel',
      schemaVersion: 1,
      gameRevision: 3,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      phase: 'playing',
      rules,
      settings: {
        flow: 'duel',
        engineMode: 'katago_human_sl',
        personaId: 'mentor-test',
        humanSLProfile: 'rank_9d',
        explicitRankOverride: null,
        theme: 'classic',
        spoilerSettings: DEFAULT_SPOILER_SETTINGS,
        aiConfig: { providerId: 'codex', model: 'gpt-6.3-astra', thinkingLevel: 'medium' },
        coachingFrequency: 'mistakes_only',
        opponentMode: 'ai',
      },
      moves: session.getMoves(),
      turns: [staleTurn],
      banterHistory: [],
      deadStoneVertices: [],
      finalScore: null,
      latestEventId: 1,
      revisionCheckpoints: [],
    };
    const liveRecs = [
      { gtpCoord: 'F5', winrate: 0.58, scoreLead: 2.8, visits: 80, pv: ['F5'] },
      { gtpCoord: 'C3', winrate: 0.35, scoreLead: -3.2, visits: 10, pv: ['C3'] },
    ];
    const guide = [
      'Overall balance (conceptual, do NOT cite raw scores): White leads slightly',
      'Group life/safety estimate (existing stones on board):',
      '- Black 1-stone group (E5): unsettled / contested',
      'Pass check: Too early to pass — significant points or unresolved groups still remain on the board.',
    ].join('\n');

    const assistedAsk = buildMaxContextPrompt({
      game: duelGame,
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'Is my group safe? Should I pass?',
      recommendationsActive: true,
      liveRecommendedNextMoves: liveRecs,
      currentBoardPositionGuide: guide,
    });
    expect(assistedAsk.prompt).toContain('Strongest continuations for W right now: F5(2.8)');
    expect(assistedAsk.prompt).not.toContain('G7(1.5)');
    expect(assistedAsk.prompt).toContain('Current Board Reading (verified from current position');
    expect(assistedAsk.prompt).toContain('Black 1-stone group (E5): unsettled / contested');
    expect(assistedAsk.prompt).toContain('Pass check: Too early to pass');

    const unassistedAsk = buildMaxContextPrompt({
      game: duelGame,
      session,
      catalog,
      mode: 'ask',
      playerQuestion: 'Is my group safe? Should I pass?',
      recommendationsActive: false,
      liveRecommendedNextMoves: liveRecs,
      currentBoardPositionGuide: guide,
    });
    expect(unassistedAsk.prompt).toContain('Current Position Balance (internal guide');
    expect(unassistedAsk.prompt).toContain('Black 1-stone group (E5): unsettled / contested');
    expect(unassistedAsk.prompt).toContain('Pass check: Too early to pass');
    expect(unassistedAsk.prompt).not.toContain('Strongest continuations for');
    expect(unassistedAsk.prompt).not.toContain('Weaker board candidates');
    expect(unassistedAsk.prompt).not.toContain('F5');
    expect(unassistedAsk.prompt).not.toContain('C3');
  });
});
