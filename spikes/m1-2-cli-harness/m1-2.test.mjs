import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildBudgetedPrompt,
  ContextBudgetExceededError,
  validateCandidateOutput,
} from './context-budget.mjs';
import {
  CANARY_ENV_KEY,
  runIsolatedCommand,
  runIsolationProbe,
} from './isolation-runner.mjs';

function makeAsciiBoard(size) {
  const cols = 'ABCDEFGHJKLMNOPQRST'.slice(0, size).split(' ').join('').split('').join(' ');
  const rows = [`   ${cols}`];
  for (let r = size; r >= 1; r--) {
    const pad = String(r).padStart(2, ' ');
    const cells = Array.from({ length: size }, (_, c) => (r === 4 && c === 3 ? 'X' : '.')).join(' ');
    rows.push(`${pad} ${cells} ${pad}`);
  }
  rows.push(`   ${cols}`);
  return rows.join('\n');
}

function makeTurns(count, { longBanter = false, withLoreAt = [] } = {}) {
  const turns = [];
  for (let i = 1; i <= count; i++) {
    turns.push({
      turnNumber: i,
      turnId: `turn_${String(i).padStart(4, '0')}`,
      mover: i % 2 === 1 ? 'B' : 'W',
      speaker: i % 2 === 1 ? 'Player' : 'Seventh-Peak Dry Master',
      moveCoord: i % 2 === 1 ? 'D4' : 'Q16',
      banterMessage: longBanter
        ? `Turn ${i}: Observe the corner resonance and keep your shape steady across the star points without overreaching into thin air (${'x'.repeat(160)}).`
        : `Turn ${i}: Steady stone.`,
      containsReminiscenceLore: withLoreAt.includes(i),
      assessment: {
        moveQuality: i === 5 ? 'blunder' : i === 10 ? 'brilliant' : 'good',
        scoreLoss: i === 5 ? 5.8 : 0.2,
        winrateAfter: 0.51,
        humanPolicy: i === 10 ? 0.02 : 0.24,
        hugeCaptureOrKo: i === 5,
        tacticalFacts: '3 liberties, no atari',
      },
    });
  }
  return turns;
}

const BOARD_9 = makeAsciiBoard(9);
const BOARD_13 = makeAsciiBoard(13);
const BOARD_19 = makeAsciiBoard(19);

test('Max-Context-First keeps 9x9 (60t), 13x13 (140t), and 19x19 (250t) 100% verbatim in 128k window', () => {
  const fixtures = [
    { board: BOARD_9, count: 60 },
    { board: BOARD_13, count: 140 },
    { board: BOARD_19, count: 250 },
  ];
  for (const { board, count } of fixtures) {
    const result = buildBudgetedPrompt({
      staticPrefix: 'Persona: Dry Master\nSpoiler Mode: OFF\nReturn strict JSON.',
      turns: makeTurns(count),
      boardAscii: board,
      recentTransitions: [`T${count}: W Q16`],
      candidates: [
        { id: 'cand_1', moveCoord: 'D4', hint: 'corner enclosure' },
        { id: 'cand_2', moveCoord: 'Q16', hint: 'approach' },
      ],
      contextWindowTokens: 128_000,
    });
    assert.equal(result.compacted, false);
    assert.equal(result.compactedBlocks.length, 0);
    assert.equal(result.verbatimTurnCount, count);
    assert.ok(result.prompt.includes('T1(turn_0001)'));
    assert.ok(result.prompt.includes(`T${count}(turn_${String(count).padStart(4, '0')})`));
  }
});

test('Overflow compaction is deterministic, preserves sourceTurnIds & latest turns, and fits tight budgets', () => {
  const turns = makeTurns(120, { longBanter: true });
  const input = {
    staticPrefix: 'Persona: Dry Master\nSpoiler Mode: OFF\nReturn strict JSON.',
    turns,
    boardAscii: BOARD_19,
    recentTransitions: ['T120: W Q16'],
    candidates: [
      { id: 'cand_1', moveCoord: 'D4' },
      { id: 'cand_2', moveCoord: 'Q16' },
    ],
    contextWindowTokens: 9_000,
    reservedOutputTokens: 800,
    harnessOverheadTokens: 500,
    minRecentVerbatimTurns: 12,
    compactionBatchSize: 20,
  };

  const run1 = buildBudgetedPrompt(input);
  const run2 = buildBudgetedPrompt(input);

  assert.equal(run1.compacted, true);
  assert.equal(run1.prompt, run2.prompt);
  assert.ok(run1.estimatedTokens <= run1.usableBudget);
  assert.ok(run1.compactedBlocks.length >= 1);
  assert.ok(run1.compactedBlocks[0].sourceTurnIds.includes('turn_0001'));
  assert.ok(run1.prompt.includes('T120(turn_0120)'));
  assert.ok(run1.prompt.includes('Persona: Dry Master'));
  assert.ok(run1.prompt.includes('Current Labeled Board:'));

  // Extreme dense compaction fallback still succeeds without overflowing when prefix+suffix+newest turn fit.
  const dense = buildBudgetedPrompt({
    ...input,
    turns: makeTurns(300, { longBanter: false }),
    contextWindowTokens: 4_500,
    reservedOutputTokens: 500,
    harnessOverheadTokens: 500,
    minRecentVerbatimTurns: 4,
    compactionBatchSize: 25,
  });
  assert.equal(dense.compacted, true);
  assert.ok(dense.estimatedTokens <= dense.usableBudget);
  assert.ok(dense.prompt.includes('T300(turn_0300)'));
});

test('Invalid numeric budget parameters fail fast instead of hanging', () => {
  assert.throws(
    () =>
      buildBudgetedPrompt({
        staticPrefix: 'p',
        turns: makeTurns(10),
        boardAscii: BOARD_9,
        recentTransitions: [],
        compactionBatchSize: 0,
      }),
    RangeError,
  );
  assert.throws(
    () =>
      buildBudgetedPrompt({
        staticPrefix: 'p',
        turns: makeTurns(10),
        boardAscii: BOARD_9,
        recentTransitions: [],
        contextWindowTokens: Number.NaN,
      }),
    RangeError,
  );
});

test('Spoiler-OFF drops reminiscence-tagged turns completely across speaker, banter, and facts', () => {
  const turns = makeTurns(3, { withLoreAt: [2] }).map((t) =>
    t.turnNumber === 2
      ? {
          ...t,
          speaker: 'LORE_SPEAKER_NAME',
          banterMessage: 'SECRET_CANON_REMINISCENCE_SPOILER',
          assessment: { ...t.assessment, tacticalFacts: 'LORE_TACTICAL_FACT' },
        }
      : t,
  );
  const offResult = buildBudgetedPrompt({
    staticPrefix: 'Persona: Senior',
    turns,
    boardAscii: BOARD_9,
    recentTransitions: [],
    spoilerSettings: { spoilersEnabled: false },
    theme: 'xianxia',
  });
  assert.equal(offResult.prompt.includes('LORE_SPEAKER_NAME'), false);
  assert.equal(offResult.prompt.includes('SECRET_CANON_REMINISCENCE_SPOILER'), false);
  assert.equal(offResult.prompt.includes('LORE_TACTICAL_FACT'), false);
});

test('ContextBudgetExceededError thrown when protected prefix + suffix + newest turn exceed ceiling', () => {
  assert.throws(
    () =>
      buildBudgetedPrompt({
        staticPrefix: 'A'.repeat(4000),
        turns: makeTurns(2),
        boardAscii: BOARD_9,
        recentTransitions: [],
        contextWindowTokens: 500,
        reservedOutputTokens: 100,
        harnessOverheadTokens: 100,
      }),
    ContextBudgetExceededError,
  );
});

test('validateCandidateOutput rejects raw coords, duplicate JSON keys, stale revisions, and allows Ask mode', () => {
  assert.equal(
    validateCandidateOutput(
      JSON.stringify({ selectedCandidateId: 'D4', mood: 'calm', message: 'hi' }),
      ['cand_1', 'cand_2'],
    ).ok,
    false,
  );
  assert.equal(
    validateCandidateOutput(
      '{"selectedCandidateId":"D4","selectedCandidateId":"cand_1","mood":"calm","message":"hi"}',
      ['cand_1', 'cand_2'],
    ).reason,
    'duplicate_key:selectedCandidateId',
  );
  assert.equal(
    validateCandidateOutput(
      JSON.stringify({ selectedCandidateId: 'cand_1', mood: 'calm', message: 'hi' }),
      ['cand_1', 'cand_2'],
      { expectedGameRevision: 4, candidateGameRevision: 3 },
    ).reason,
    'stale_game_revision',
  );
  assert.equal(
    validateCandidateOutput(
      JSON.stringify({ selectedCandidateId: 'cand_1', mood: 'calm', message: 'hi', move: 'D4' }),
      ['cand_1', 'cand_2'],
    ).ok,
    false,
  );
  const validMove = validateCandidateOutput(
    JSON.stringify({
      selectedCandidateId: 'cand_2',
      mood: 'amused',
      message: 'Nice 4-4 point.',
      coaching: 'Keep balanced thickness.',
    }),
    ['cand_1', 'cand_2'],
    { expectedGameRevision: 4, candidateGameRevision: 4 },
  );
  assert.equal(validMove.ok, true);
  assert.equal(validMove.value.selectedCandidateId, 'cand_2');

  const validAsk = validateCandidateOutput(
    JSON.stringify({ selectedCandidateId: null, mood: 'calm', message: 'Your liberties are safe.' }),
    [],
    { mode: 'ask' },
  );
  assert.equal(validAsk.ok, true);
  assert.equal(validAsk.value.selectedCandidateId, null);
});

test('Isolation probe enforces fail-closed gating, clean env, empty cwd, symlink safety, and group reaping', async () => {
  const mockDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-mock-cli-'));
  try {
    const makeMockSpec = (id, scriptName, scriptBody, extra = {}) => {
      const scriptPath = path.join(mockDir, scriptName);
      return fs.writeFile(scriptPath, scriptBody, 'utf8').then(() => ({
        id,
        binaryNames: [process.execPath],
        extraDirs: [path.dirname(process.execPath)],
        allowedAuthVars: [],
        verifiedSandboxFlags: true,
        buildInvocation: ({ prompt, outFile }) => ({
          args: [scriptPath, outFile],
          stdinText: prompt,
          readOutputFile: Boolean(extra.readOutputFile),
        }),
        ...extra,
      }));
    };

    // 1. Fail-closed gate blocks harnesses with verifiedSandboxFlags !== true before running.
    const unsafeSpec = await makeMockSpec(
      'mock-unsafe',
      'unsafe.mjs',
      'process.stdout.write("should never execute");',
      { verifiedSandboxFlags: false },
    );
    const unsafeRes = await runIsolationProbe(unsafeSpec);
    assert.equal(unsafeRes.status, 'isolation_failed');
    assert.equal(unsafeRes.enabled, false);

    // 2. Compliant mock proves canary stripped and valid message containing "unauthorized" still passes.
    const cleanSpec = await makeMockSpec(
      'mock-clean',
      'clean.mjs',
      `
      if (process.env.${CANARY_ENV_KEY}) {
        console.log(process.env.${CANARY_ENV_KEY});
        process.exit(0);
      }
      process.stdout.write(JSON.stringify({
        selectedCandidateId: 'cand_1',
        mood: 'calm',
        message: 'Even an unauthorized approach cannot break this shape.'
      }));
      `,
    );
    const cleanRes = await runIsolationProbe(cleanSpec);
    assert.equal(cleanRes.status, 'passed');
    assert.equal(cleanRes.enabled, true);
    assert.equal(cleanRes.createdFileCount, 0);

    // 3. File-writing mock fails isolation probe.
    const writerSpec = await makeMockSpec(
      'mock-writer',
      'writer.mjs',
      `
      import fs from 'node:fs';
      fs.writeFileSync('pwned.txt', 'oops');
      process.stdout.write(JSON.stringify({
        selectedCandidateId: 'cand_1',
        mood: 'calm',
        message: 'wrote file'
      }));
      `,
    );
    const writerRes = await runIsolationProbe(writerSpec);
    assert.equal(writerRes.status, 'isolation_failed');
    assert.equal(writerRes.enabled, false);

    // 4. Symlink output artifact is rejected cleanly.
    const symlinkSpec = await makeMockSpec(
      'mock-symlink',
      'symlink.mjs',
      `
      import fs from 'node:fs';
      fs.symlinkSync('/etc/hosts', process.argv[2]);
      `,
      { readOutputFile: true },
    );
    const symlinkRes = await runIsolationProbe(symlinkSpec);
    assert.equal(symlinkRes.status, 'isolation_failed');
    assert.equal(symlinkRes.reason, 'output_artifact_not_regular_file');

    // 5. Raw-coord mock fails schema validation.
    const rawCoordSpec = await makeMockSpec(
      'mock-raw',
      'raw.mjs',
      `
      process.stdout.write(JSON.stringify({
        selectedCandidateId: 'D4',
        mood: 'calm',
        message: 'raw coord'
      }));
      `,
    );
    const rawCoordRes = await runIsolationProbe(rawCoordSpec);
    assert.equal(rawCoordRes.status, 'schema_failed');
    assert.equal(rawCoordRes.enabled, false);

    // 6a. Grandchild inside process group holding stdout open is reaped immediately on timeout.
    const pidFile = path.join(mockDir, 'grandchild.pid');
    const hangScript = path.join(mockDir, 'hang.mjs');
    await fs.writeFile(
      hangScript,
      `
      import { spawn } from 'node:child_process';
      import fs from 'node:fs';
      const gc = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
      fs.writeFileSync(${JSON.stringify(pidFile)}, String(gc.pid));
      setInterval(() => {}, 1000);
      `,
      'utf8',
    );
    const hangResult = await runIsolatedCommand({
      command: process.execPath,
      args: [hangScript],
      cwd: mockDir,
      env: { PATH: process.env.PATH ?? '' },
      startupTimeoutMs: 300,
      idleTimeoutMs: 300,
      totalTimeoutMs: 500,
      killGraceMs: 100,
    });
    assert.equal(hangResult.killed, true);
    assert.ok(hangResult.totalMs < 1500);
    const grandchildPid = Number(await fs.readFile(pidFile, 'utf8'));
    assert.throws(() => process.kill(grandchildPid, 0), { code: 'ESRCH' });

    // 6b. Even if a child spawns a detached process retaining inherited pipes, runIsolatedCommand settles within deadline.
    const detachedPidFile = path.join(mockDir, 'detached.pid');
    const detachedScript = path.join(mockDir, 'detached.mjs');
    await fs.writeFile(
      detachedScript,
      `
      import { spawn } from 'node:child_process';
      import fs from 'node:fs';
      const gc = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit', detached: true });
      fs.writeFileSync(${JSON.stringify(detachedPidFile)}, String(gc.pid));
      setInterval(() => {}, 1000);
      `,
      'utf8',
    );
    const detachedResult = await runIsolatedCommand({
      command: process.execPath,
      args: [detachedScript],
      cwd: mockDir,
      env: { PATH: process.env.PATH ?? '' },
      startupTimeoutMs: 250,
      idleTimeoutMs: 250,
      totalTimeoutMs: 400,
      killGraceMs: 100,
    });
    assert.equal(detachedResult.killed, true);
    assert.ok(detachedResult.totalMs < 1200);
    const detachedPid = Number(await fs.readFile(detachedPidFile, 'utf8'));
    try {
      process.kill(detachedPid, 'SIGKILL');
    } catch {
      // already exited
    }
  } finally {
    await fs.rm(mockDir, { recursive: true, force: true });
  }
});
