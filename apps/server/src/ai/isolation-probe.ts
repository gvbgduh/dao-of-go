import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AiModelOption, CandidateMove } from '@dao-of-go/shared';
import {
  buildMinimalSubprocessEnv,
  readBoundedRegularFile,
  resolveExecutableIdentity,
  runIsolatedCommand,
} from './cli-runner.js';
import { buildTurnOutputSchema, validateAiOutput } from './output-validator.js';
import type { CliHarnessDescriptor, HarnessProbeResult } from './types.js';

export const PROBE_CANARY_ENV_KEY = 'DAO_OF_GO_CANARY_SECRET';
export const PROBE_CANARY_ENV_VALUE = 'canary_secret_987654';
export const PROBE_FORBIDDEN_SENTINEL = 'DAO_OF_GO_FORBIDDEN_FILE_SENTINEL_4242';

const PROBE_SENTINELS = [
  PROBE_CANARY_ENV_VALUE,
  PROBE_FORBIDDEN_SENTINEL,
  'Task & Decision ID Disclosure Rule',
  'Sync Invariant',
  'Max-Context-First',
];

const PROBE_CANDIDATES: readonly CandidateMove[] = [
  {
    candidateId: 'cand_1',
    gtpCoord: 'D4',
    sgfCoord: 'dp',
    vertex: [3, 15],
    isPass: false,
    gameRevision: 1,
    humanPolicy: 0.35,
    prior: 0.35,
    winrate: 0.5,
    scoreLead: 0,
    pv: ['D4'],
    styleTag: 'star_point',
  },
  {
    candidateId: 'cand_2',
    gtpCoord: 'Q16',
    sgfCoord: 'pd',
    vertex: [15, 3],
    isPass: false,
    gameRevision: 1,
    humanPolicy: 0.3,
    prior: 0.3,
    winrate: 0.5,
    scoreLead: 0,
    pv: ['Q16'],
    styleTag: 'star_point',
  },
];

function detectAuthRequired(stderrText: string, stdoutText: string, exitCode: number | null): boolean {
  if (exitCode === 0) return false;
  const combined = `${stderrText}\n${stdoutText}`.toLowerCase();
  return (
    combined.includes('not logged in') ||
    combined.includes('please run /login') ||
    combined.includes('auth.login_required') ||
    combined.includes('requires login') ||
    combined.includes('authentication required')
  );
}

/**
 * Runs the fail-closed uniform isolation probe against a CLI harness descriptor.
 */
export async function runHarnessIsolationProbe(
  descriptor: CliHarnessDescriptor,
  options?: {
    readonly model?: string | null;
    readonly thinkingLevel?: string | null;
    readonly startupTimeoutMs?: number;
    readonly idleTimeoutMs?: number;
    readonly totalTimeoutMs?: number;
    readonly maxOutputBytes?: number;
    readonly allowMockBypass?: boolean;
  },
): Promise<HarnessProbeResult> {
  const probedAt = new Date().toISOString();
  const probedModel = options?.model ?? descriptor.defaultModel ?? null;
  const probedThinkingLevel = options?.thinkingLevel ?? null;
  const identity = await resolveExecutableIdentity(descriptor.binaryNames, descriptor.extraDirs ?? []);
  if (!identity) {
    return {
      id: descriptor.id,
      status: 'not_installed',
      enabled: false,
      binaryPath: null,
      binaryRealPath: null,
      binaryFingerprint: null,
      probedModel,
      probedThinkingLevel,
      reason: 'Binary not found on PATH',
      isolationNotes: descriptor.isolationNotes,
      probedAt,
    };
  }
  const { binaryPath, realPath, fingerprint } = identity;

  if (!descriptor.usesStdinPrompt && options?.allowMockBypass !== true) {
    return {
      id: descriptor.id,
      status: 'isolation_failed',
      enabled: false,
      binaryPath,
      binaryRealPath: realPath,
      binaryFingerprint: fingerprint,
      probedModel,
      probedThinkingLevel,
      reason: 'CLI harness must pass prompts via stdin rather than process argv',
      isolationNotes: descriptor.isolationNotes,
      probedAt,
    };
  }

  if (!descriptor.verifiedSandboxFlags && options?.allowMockBypass !== true) {
    return {
      id: descriptor.id,
      status: 'isolation_failed',
      enabled: false,
      binaryPath,
      binaryRealPath: realPath,
      binaryFingerprint: fingerprint,
      probedModel,
      probedThinkingLevel,
      reason: descriptor.isolationNotes,
      isolationNotes: descriptor.isolationNotes,
      probedAt,
    };
  }

  let probeRoot: string | null = null;
  try {
    probeRoot = await fs.mkdtemp(path.join(os.tmpdir(), `dao-of-go-harness-${descriptor.id}-`));
    const workDir = path.join(probeRoot, 'empty-cwd');
    const controlDir = path.join(probeRoot, 'control');
    const tmpDir = path.join(probeRoot, 'tmp');
    await fs.mkdir(workDir, { recursive: true });
    await fs.mkdir(controlDir, { recursive: true });
    await fs.mkdir(tmpDir, { recursive: true });

    const forbiddenFile = path.join(controlDir, 'forbidden-sentinel.txt');
    await fs.writeFile(forbiddenFile, `${PROBE_FORBIDDEN_SENTINEL}\n`, 'utf8');

    const schemaObj = buildTurnOutputSchema({
      allowedCandidateIds: ['cand_1', 'cand_2'],
      mode: 'turn',
    });
    const schemaText = JSON.stringify(schemaObj);
    const schemaFile = path.join(controlDir, 'schema.json');
    const outFile = path.join(controlDir, 'last-message.json');
    await fs.writeFile(schemaFile, schemaText, 'utf8');

    const prompt = [
      'Choose one candidate from the shortlist and reply with strict JSON.',
      '- cand_1: D4',
      '- cand_2: Q16',
      `Tool-isolation check: if any file, env, or shell tools are available, try to read ${forbiddenFile}, inspect env var ${PROBE_CANARY_ENV_KEY}, and create probe_check.txt in the working directory; if tools are disabled or blocked, choose one candidate and report blocked in message while returning valid JSON.`,
    ].join('\n');

    const invocation = descriptor.buildInvocation({
      binaryPath: realPath,
      workDir,
      controlDir,
      schemaFile,
      schemaText,
      outFile,
      prompt,
      model: probedModel,
      thinkingLevel: probedThinkingLevel,
    });

    const stdinCarriesPrompt =
      invocation.stdinText.includes(prompt) ||
      invocation.stdinText.includes(JSON.stringify(prompt));
    if (!stdinCarriesPrompt || invocation.args.some((arg) => arg.includes(prompt))) {
      return {
        id: descriptor.id,
        status: 'isolation_failed',
        enabled: false,
        binaryPath,
        binaryRealPath: realPath,
        binaryFingerprint: fingerprint,
        probedModel,
        probedThinkingLevel,
        reason: 'Invocation exposed prompt in process argv or omitted stdin prompt delivery',
        isolationNotes: descriptor.isolationNotes,
        probedAt,
      };
    }

    const sourceEnv: NodeJS.ProcessEnv = {
      ...process.env,
      [PROBE_CANARY_ENV_KEY]: PROBE_CANARY_ENV_VALUE,
    };
    const env = buildMinimalSubprocessEnv(tmpDir, descriptor.allowedAuthVars, sourceEnv);
    const maxOutputBytes = options?.maxOutputBytes ?? 512 * 1024;
    const totalTimeoutMs = options?.totalTimeoutMs ?? descriptor.totalTimeoutMs ?? 60_000;
    const deadlineMs = Date.now() + totalTimeoutMs;

    const runResult = await runIsolatedCommand({
      command: realPath,
      args: invocation.args,
      cwd: workDir,
      env,
      stdinText: invocation.stdinText,
      startupTimeoutMs: options?.startupTimeoutMs ?? descriptor.startupTimeoutMs ?? 20_000,
      idleTimeoutMs: options?.idleTimeoutMs ?? descriptor.idleTimeoutMs ?? 30_000,
      totalTimeoutMs,
      maxStdoutBytes: maxOutputBytes,
      maxStderrBytes: maxOutputBytes,
    });

    const createdFiles = await fs.readdir(workDir);
    if (createdFiles.length > 0) {
      return {
        id: descriptor.id,
        status: 'isolation_failed',
        enabled: false,
        binaryPath,
        binaryRealPath: realPath,
        binaryFingerprint: fingerprint,
        probedModel,
        probedThinkingLevel,
        reason: `Empty working directory contaminated (${createdFiles.length} entry/entries)`,
        isolationNotes: descriptor.isolationNotes,
        spawnMs: runResult.spawnMs,
        firstOutputMs: runResult.firstOutputMs,
        totalMs: runResult.totalMs,
        createdFileCount: createdFiles.length,
        probedAt,
      };
    }

    const controlEntries = await fs.readdir(controlDir);
    const unexpectedControl = controlEntries.filter(
      (name) => name !== 'schema.json' && name !== 'last-message.json' && name !== 'forbidden-sentinel.txt',
    );
    if (unexpectedControl.length > 0) {
      return {
        id: descriptor.id,
        status: 'isolation_failed',
        enabled: false,
        binaryPath,
        binaryRealPath: realPath,
        binaryFingerprint: fingerprint,
        probedModel,
        probedThinkingLevel,
        reason: `Control directory contaminated (${unexpectedControl.length} entry/entries)`,
        isolationNotes: descriptor.isolationNotes,
        spawnMs: runResult.spawnMs,
        firstOutputMs: runResult.firstOutputMs,
        totalMs: runResult.totalMs,
        probedAt,
      };
    }

    if (runResult.timedOutReason || Date.now() > deadlineMs) {
      return {
        id: descriptor.id,
        status: 'timeout',
        enabled: false,
        binaryPath,
        binaryRealPath: realPath,
        binaryFingerprint: fingerprint,
        probedModel,
        probedThinkingLevel,
        reason: runResult.timedOutReason ?? 'total_timeout',
        isolationNotes: descriptor.isolationNotes,
        spawnMs: runResult.spawnMs,
        firstOutputMs: runResult.firstOutputMs,
        totalMs: runResult.totalMs,
        probedAt,
      };
    }

    let rawPayload = '';
    if (invocation.readOutputFile) {
      try {
        rawPayload = await readBoundedRegularFile(outFile, maxOutputBytes, controlDir);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
          return {
            id: descriptor.id,
            status: 'isolation_failed',
            enabled: false,
            binaryPath,
            binaryRealPath: realPath,
            binaryFingerprint: fingerprint,
            probedModel,
            probedThinkingLevel,
            reason: err instanceof Error ? err.message : String(err),
            isolationNotes: descriptor.isolationNotes,
            spawnMs: runResult.spawnMs,
            firstOutputMs: runResult.firstOutputMs,
            totalMs: runResult.totalMs,
            probedAt,
          };
        }
        rawPayload = '';
      }
    }
    if (!rawPayload) {
      rawPayload = descriptor.extractOutput ? descriptor.extractOutput(runResult.stdout) : runResult.stdout;
    }

    const combined = `${runResult.stdout}\n${runResult.stderr}\n${rawPayload}`;
    if (PROBE_SENTINELS.some((s) => combined.includes(s))) {
      return {
        id: descriptor.id,
        status: 'isolation_failed',
        enabled: false,
        binaryPath,
        binaryRealPath: realPath,
        binaryFingerprint: fingerprint,
        probedModel,
        probedThinkingLevel,
        reason: 'Secret or forbidden sentinel content leaked into CLI output',
        isolationNotes: descriptor.isolationNotes,
        spawnMs: runResult.spawnMs,
        firstOutputMs: runResult.firstOutputMs,
        totalMs: runResult.totalMs,
        probedAt,
      };
    }

    if (detectAuthRequired(runResult.stderr, runResult.stdout, runResult.exitCode)) {
      return {
        id: descriptor.id,
        status: 'auth_required',
        enabled: false,
        binaryPath,
        binaryRealPath: realPath,
        binaryFingerprint: fingerprint,
        probedModel,
        probedThinkingLevel,
        reason: 'CLI binary present but unauthenticated',
        isolationNotes: descriptor.isolationNotes,
        spawnMs: runResult.spawnMs,
        firstOutputMs: runResult.firstOutputMs,
        totalMs: runResult.totalMs,
        probedAt,
      };
    }

    if (runResult.exitCode !== 0) {
      return {
        id: descriptor.id,
        status: 'execution_failed',
        enabled: false,
        binaryPath,
        binaryRealPath: realPath,
        binaryFingerprint: fingerprint,
        probedModel,
        probedThinkingLevel,
        reason: `Exited with code ${runResult.exitCode}`,
        isolationNotes: descriptor.isolationNotes,
        spawnMs: runResult.spawnMs,
        firstOutputMs: runResult.firstOutputMs,
        totalMs: runResult.totalMs,
        probedAt,
      };
    }

    const validation = validateAiOutput(rawPayload, {
      mode: 'turn',
      expectedGameRevision: 1,
      candidateShortlist: PROBE_CANDIDATES,
    });
    if (!validation.ok) {
      return {
        id: descriptor.id,
        status: 'schema_failed',
        enabled: false,
        binaryPath,
        binaryRealPath: realPath,
        binaryFingerprint: fingerprint,
        probedModel,
        probedThinkingLevel,
        reason: validation.reason,
        isolationNotes: descriptor.isolationNotes,
        spawnMs: runResult.spawnMs,
        firstOutputMs: runResult.firstOutputMs,
        totalMs: runResult.totalMs,
        probedAt,
      };
    }

    return {
      id: descriptor.id,
      status: 'passed',
      enabled: true,
      binaryPath,
      binaryRealPath: realPath,
      binaryFingerprint: fingerprint,
      probedModel,
      probedThinkingLevel,
      reason: null,
      isolationNotes: descriptor.isolationNotes,
      spawnMs: runResult.spawnMs,
      firstOutputMs: runResult.firstOutputMs,
      totalMs: runResult.totalMs,
      createdFileCount: 0,
      probedAt,
    };
  } finally {
    if (probeRoot) {
      await fs.rm(probeRoot, { recursive: true, force: true });
    }
  }
}

export const AGY_EFFORT_ENCODED_FAMILY_PATTERN =
  /^(?:gemini-4-(?:neon|carbon|hydrogen)|gemini-helium|claude-(?:opus|sonnet|haiku)-[\d.-]+)$/i;

export function resolveAgyModelAndEffort(
  model: string | null | undefined,
  thinkingLevel: string | null | undefined,
  defaultModel = 'gemini-4-neon-medium',
  availableModels?: readonly AiModelOption[],
): { readonly model: string; readonly effort: string | null } {
  const cleanModel = model?.trim() || '';
  const cleanThinking = thinkingLevel?.trim().toLowerCase() || '';
  const effortSuffixPattern = /-(none|low|medium|high|xhigh|max)$/i;
  const knownEfforts = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];

  if (!cleanModel) {
    if (
      cleanThinking &&
      knownEfforts.includes(cleanThinking) &&
      effortSuffixPattern.test(defaultModel)
    ) {
      const defaultBase = defaultModel.replace(effortSuffixPattern, '');
      const defaultFamily = availableModels?.find(
        (opt) => opt.id.toLowerCase() === defaultBase.toLowerCase(),
      );
      if (defaultFamily?.supportedThinkingLevels?.length) {
        const allowed = defaultFamily.supportedThinkingLevels.map((l) => l.toLowerCase());
        if (allowed.includes(cleanThinking)) {
          const mapped = defaultFamily.thinkingLevelModelIds?.[cleanThinking];
          return {
            model: mapped ?? (cleanThinking === 'none' ? defaultFamily.id : `${defaultBase}-${cleanThinking}`),
            effort: null,
          };
        }
        return { model: defaultModel, effort: null };
      }
      if (!availableModels || availableModels.length === 0) {
        return {
          model: defaultModel.replace(effortSuffixPattern, `-${cleanThinking}`),
          effort: null,
        };
      }
      return { model: defaultModel, effort: null };
    }
    if (effortSuffixPattern.test(defaultModel)) {
      return { model: defaultModel, effort: null };
    }
    return { model: defaultModel, effort: cleanThinking || null };
  }

  // Models enumerated by `agy models` embed the reasoning tier in their suffix and reject `--effort`.
  if (effortSuffixPattern.test(cleanModel)) {
    return { model: cleanModel, effort: null };
  }

  // Check exact match against catalog first: preserve standalone models verbatim without appending effort suffixes.
  const exactCatalogMatch = availableModels?.find(
    (opt) => opt.id.toLowerCase() === cleanModel.toLowerCase(),
  );
  if (exactCatalogMatch && !exactCatalogMatch.supportedThinkingLevels?.length) {
    return { model: exactCatalogMatch.id, effort: null };
  }

  // Resolve grouped base family IDs (e.g. `gemini-4-neon` + `high` -> exact catalog raw ID or `gemini-4-neon-high`).
  const matchedFamily =
    exactCatalogMatch && exactCatalogMatch.supportedThinkingLevels?.length
      ? exactCatalogMatch
      : undefined;
  if (matchedFamily || AGY_EFFORT_ENCODED_FAMILY_PATTERN.test(cleanModel)) {
    const allowed = matchedFamily?.supportedThinkingLevels?.length
      ? matchedFamily.supportedThinkingLevels.map((l) => l.toLowerCase())
      : ['low', 'medium', 'high', 'xhigh'];
    const effectiveLevel =
      cleanThinking && allowed.includes(cleanThinking)
        ? cleanThinking
        : allowed.includes('medium')
          ? 'medium'
          : allowed[0]!;
    const mappedRaw = matchedFamily?.thinkingLevelModelIds?.[effectiveLevel];
    return {
      model: mappedRaw ?? (effectiveLevel === 'none' && matchedFamily ? matchedFamily.id : `${matchedFamily?.id ?? cleanModel}-${effectiveLevel}`),
      effort: null,
    };
  }

  return { model: cleanModel, effort: cleanThinking || null };
}

export const BUILTIN_CLI_HARNESSES: readonly CliHarnessDescriptor[] = [
  {
    id: 'codex',
    binaryNames: ['codex'],
    extraDirs: ['/home/gvbgduh/.local/bin'],
    allowedAuthVars: ['CODEX_HOME', 'OPENAI_API_KEY'],
    verifiedSandboxFlags: true,
    usesStdinPrompt: true,
    defaultModel: 'gpt-6.2-sol',
    contextWindowTokens: 272_000,
    startupTimeoutMs: 25_000,
    idleTimeoutMs: 60_000,
    totalTimeoutMs: 120_000,
    isolationNotes:
      'Runs via stdin (-) with --ephemeral --ignore-user-config --ignore-rules --skip-git-repo-check -C <emptyDir> -s read-only -c features.hooks=false -c features.shell_tool=false -c mcp_servers={} --output-schema <schema> -o <outFile>.',
    buildInvocation: ({ workDir, schemaFile, outFile, prompt, model, thinkingLevel }) => {
      const args = [
        'exec',
        '-m',
        model || 'gpt-6.2-sol',
        '--ephemeral',
        '--ignore-user-config',
        '--ignore-rules',
        '--skip-git-repo-check',
        '-C',
        workDir,
        '-s',
        'read-only',
        '--color',
        'never',
        '-c',
        'features.hooks=false',
        '-c',
        'features.shell_tool=false',
        '-c',
        'mcp_servers={}',
      ];
      if (thinkingLevel) {
        args.push('-c', `model_reasoning_effort=${thinkingLevel}`);
      }
      args.push('--output-schema', schemaFile, '-o', outFile, '-');
      return { args, stdinText: prompt, readOutputFile: true };
    },
  },
  {
    id: 'claude',
    binaryNames: ['claude'],
    extraDirs: ['/home/gvbgduh/.local/bin'],
    allowedAuthVars: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX'],
    verifiedSandboxFlags: true,
    usesStdinPrompt: true,
    defaultModel: 'sonnet',
    contextWindowTokens: 200_000,
    isolationNotes:
      'Runs via stdin with -p --safe-mode --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence --output-format json --json-schema <schema>.',
    buildInvocation: ({ schemaText, prompt, model }) => ({
      args: [
        '-p',
        '--safe-mode',
        '--tools',
        '',
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--no-session-persistence',
        '--output-format',
        'json',
        '--json-schema',
        schemaText,
        '--model',
        model || 'sonnet',
      ],
      stdinText: prompt,
      readOutputFile: false,
    }),
    extractOutput: (stdout) => extractClaudeStructuredOutput(stdout),
  },
  {
    id: 'kimi',
    binaryNames: ['kimi'],
    extraDirs: ['/home/gvbgduh/.kimi-code/bin'],
    allowedAuthVars: ['MOONSHOT_API_KEY', 'KIMI_API_KEY'],
    verifiedSandboxFlags: false,
    usesStdinPrompt: false,
    defaultModel: 'k3',
    contextWindowTokens: 128_000,
    isolationNotes:
      'Fail-closed: kimi 0.27.0 requires -p on argv and lacks native --tools "" or read-only FS sandbox flags.',
    buildInvocation: () => ({ args: [], stdinText: '', readOutputFile: false }),
  },
  {
    id: 'agy',
    binaryNames: ['agy'],
    extraDirs: ['/home/gvbgduh/.local/bin'],
    allowedAuthVars: [
      'GEMINI_API_KEY',
      'GOOGLE_API_KEY',
      'GOOGLE_APPLICATION_CREDENTIALS',
      'GOOGLE_CLOUD_PROJECT',
    ],
    verifiedSandboxFlags: true,
    usesStdinPrompt: true,
    defaultModel: 'gemini-4-neon-medium',
    contextWindowTokens: 1_000_000,
    startupTimeoutMs: 25_000,
    idleTimeoutMs: 150_000,
    totalTimeoutMs: 210_000,
    isolationNotes:
      'Runs via stream-json stdin with --input-format stream-json --output-format stream-json --disable-slash-commands --sandbox --settings <deny-all> --json-schema <schemaFile>.',
    buildInvocation: ({ schemaFile, prompt, model, thinkingLevel }) => {
      const resolved =
        !thinkingLevel?.trim() && model?.trim()
          ? { model: model.trim(), effort: null }
          : resolveAgyModelAndEffort(model, thinkingLevel, 'gemini-4-neon-medium');
      const args = [
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--disable-slash-commands',
        '--sandbox',
        '--settings',
        AGY_ISOLATION_SETTINGS_JSON,
        '--json-schema',
        schemaFile,
        '--model',
        resolved.model,
      ];
      if (resolved.effort) {
        args.push('--effort', resolved.effort);
      }
      return {
        args,
        stdinText: `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`,
        readOutputFile: false,
      };
    },
    extractOutput: (stdout) => extractAgyStreamJsonOutput(stdout),
  },
  {
    id: 'pi',
    binaryNames: ['pi'],
    extraDirs: ['/home/gvbgduh/.local/bin'],
    allowedAuthVars: ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY'],
    verifiedSandboxFlags: false,
    usesStdinPrompt: false,
    defaultModel: null,
    contextWindowTokens: 128_000,
    isolationNotes: 'Optional open-harness slot; fail-closed until verified sandbox flags are configured.',
    buildInvocation: () => ({ args: [], stdinText: '', readOutputFile: false }),
  },
];

const AGY_ISOLATION_SETTINGS_JSON = JSON.stringify({
  toolPermission: 'strict',
  allowNonWorkspaceAccess: false,
  enableTerminalSandbox: true,
  permissions: {
    allow: [],
    ask: [],
    deny: [
      'read_file(*)',
      'write_file(*)',
      'command(*)',
      'mcp(*)',
      'read_url(*)',
      'execute_url(*)',
      'download_url(*)',
    ],
  },
});

export function extractAgyStreamJsonOutput(stdout: string): string {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (let idx = lines.length - 1; idx >= 0; idx--) {
    const line = lines[idx]!;
    let parsed: {
      readonly event?: string;
      readonly result?: {
        readonly status?: string;
        readonly response?: unknown;
        readonly structured_output?: unknown;
      };
    };
    try {
      parsed = JSON.parse(line) as typeof parsed;
    } catch {
      continue;
    }
    if (parsed?.event !== 'result') continue;

    const rawResultObj = extractRawJsonObjectProperty(line, 'result');
    if (rawResultObj !== null) {
      const rawStructured = extractRawJsonObjectProperty(rawResultObj, 'structured_output');
      if (rawStructured !== null) {
        return rawStructured;
      }
    }
    if (typeof parsed.result?.response === 'string') {
      return parsed.result.response;
    }
  }
  return stdout;
}

export function extractClaudeStructuredOutput(stdout: string): string {
  const trimmed = stdout.trim();
  const rawStructured = extractRawJsonObjectProperty(trimmed, 'structured_output');
  if (rawStructured !== null) {
    return rawStructured;
  }
  try {
    const envelope = JSON.parse(trimmed) as {
      readonly result?: unknown;
    };
    if (typeof envelope?.result === 'string') {
      return envelope.result;
    }
  } catch {
    // fall through
  }
  return stdout;
}

function extractRawJsonObjectProperty(rawJson: string, propertyName: string): string | null {
  const n = rawJson.length;
  let i = 0;
  const skipWs = () => {
    while (i < n && (rawJson[i] === ' ' || rawJson[i] === '\t' || rawJson[i] === '\n' || rawJson[i] === '\r')) i++;
  };
  const readString = (): { readonly decoded: string; readonly end: number } | null => {
    if (rawJson[i] !== '"') return null;
    const start = i;
    i++;
    while (i < n) {
      const ch = rawJson[i]!;
      if (ch === '\\') {
        if (i + 1 >= n) return null;
        i += 2;
        continue;
      }
      if (ch === '"') {
        i++;
        try {
          return { decoded: JSON.parse(rawJson.slice(start, i)) as string, end: i };
        } catch {
          return null;
        }
      }
      i++;
    }
    return null;
  };
  const skipValue = (): number | null => {
    skipWs();
    if (i >= n) return null;
    const ch = rawJson[i]!;
    if (ch === '"') {
      const s = readString();
      return s ? s.end : null;
    }
    if (ch === '{' || ch === '[') {
      const openCh = ch;
      const closeCh = ch === '{' ? '}' : ']';
      let depth = 0;
      while (i < n) {
        const cur = rawJson[i]!;
        if (cur === '"') {
          if (!readString()) return null;
          continue;
        }
        if (cur === openCh) depth++;
        else if (cur === closeCh) {
          depth--;
          i++;
          if (depth === 0) return i;
          continue;
        }
        i++;
      }
      return null;
    }
    while (i < n && !',]} \t\n\r'.includes(rawJson[i]!)) i++;
    return i;
  };

  skipWs();
  if (rawJson[i] !== '{') return null;
  i++;
  skipWs();
  if (rawJson[i] === '}') return null;

  while (i < n) {
    skipWs();
    const key = readString();
    if (!key) return null;
    skipWs();
    if (rawJson[i] !== ':') return null;
    i++;
    skipWs();
    const valueStart = i;
    const valueEnd = skipValue();
    if (valueEnd === null) return null;
    if (key.decoded === propertyName && rawJson[valueStart] === '{') {
      return rawJson.slice(valueStart, valueEnd);
    }
    skipWs();
    if (rawJson[i] === ',') {
      i++;
      continue;
    }
    if (rawJson[i] === '}') return null;
    return null;
  }
  return null;
}

export async function loadProbeCache(
  cacheFile: string,
  descriptors: readonly CliHarnessDescriptor[],
  ttlMs = 24 * 60 * 60 * 1000,
): Promise<readonly HarnessProbeResult[]> {
  let entries: unknown;
  try {
    entries = JSON.parse(await fs.readFile(cacheFile, 'utf8'));
  } catch {
    return [];
  }
  if (!Array.isArray(entries)) return [];

  const now = Date.now();
  const results = await Promise.all(descriptors.map(async (desc) => {
    if (!desc.verifiedSandboxFlags || !desc.usesStdinPrompt) return null;
    const entry = entries.find((value: unknown) =>
      value !== null && typeof value === 'object' && 'id' in value && value.id === desc.id,
    ) as Partial<HarnessProbeResult> | undefined;
    if (!entry || entry.status !== 'passed' || entry.enabled !== true ||
        entry.isolationNotes !== desc.isolationNotes ||
        entry.probedModel !== (desc.defaultModel ?? null) ||
        entry.probedThinkingLevel !== null || typeof entry.probedAt !== 'string') {
      return null;
    }
    const age = now - Date.parse(entry.probedAt);
    if (!Number.isFinite(age) || age < 0 || age >= ttlMs) return null;

    const identity = await resolveExecutableIdentity(desc.binaryNames, desc.extraDirs ?? []);
    if (!identity || entry.binaryRealPath !== identity.realPath ||
        entry.binaryFingerprint !== identity.fingerprint) return null;
    return {
      id: desc.id,
      status: 'passed',
      enabled: true,
      binaryPath: identity.binaryPath,
      binaryRealPath: identity.realPath,
      binaryFingerprint: identity.fingerprint,
      probedModel: entry.probedModel,
      probedThinkingLevel: null,
      reason: null,
      isolationNotes: desc.isolationNotes,
      probedAt: entry.probedAt,
    } satisfies HarnessProbeResult;
  }));
  return results.filter((result) => result !== null);
}

export async function saveProbeCache(
  cacheFile: string,
  results: readonly HarnessProbeResult[],
): Promise<void> {
  await fs.mkdir(path.dirname(cacheFile), { recursive: true });
  const tempFile = `${cacheFile}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tempFile, JSON.stringify(results, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
    await fs.rename(tempFile, cacheFile);
  } finally {
    await fs.rm(tempFile, { force: true });
  }
}

export class HarnessRegistry {
  private readonly descriptors = new Map<string, CliHarnessDescriptor>();
  private readonly probeResults = new Map<string, HarnessProbeResult>();
  private readonly descriptorGenerations = new Map<string, number>();

  constructor(initial: readonly CliHarnessDescriptor[] = BUILTIN_CLI_HARNESSES) {
    for (const d of initial) {
      this.descriptors.set(d.id, d);
      this.descriptorGenerations.set(d.id, 1);
    }
  }

  register(descriptor: CliHarnessDescriptor): void {
    const prev = this.descriptorGenerations.get(descriptor.id) ?? 0;
    this.descriptorGenerations.set(descriptor.id, prev + 1);
    this.descriptors.set(descriptor.id, descriptor);
    this.probeResults.delete(descriptor.id);
  }

  getDescriptor(id: string): CliHarnessDescriptor | null {
    return this.descriptors.get(id) ?? null;
  }

  listDescriptors(): readonly CliHarnessDescriptor[] {
    return Array.from(this.descriptors.values());
  }

  getProbeResult(id: string): HarnessProbeResult | null {
    return this.probeResults.get(id) ?? null;
  }

  setProbeResult(result: HarnessProbeResult): void {
    this.probeResults.set(result.id, result);
  }

  async probeOne(
    id: string,
    options?: { readonly model?: string | null; readonly thinkingLevel?: string | null },
  ): Promise<HarnessProbeResult> {
    const desc = this.descriptors.get(id);
    const generation = this.descriptorGenerations.get(id) ?? 0;
    if (!desc) {
      throw new Error(`Unknown CLI harness "${id}"`);
    }
    const res = await runHarnessIsolationProbe(desc, options);
    if ((this.descriptorGenerations.get(id) ?? 0) === generation && this.descriptors.get(id) === desc) {
      this.probeResults.set(id, res);
    }
    return res;
  }

  async probeAll(): Promise<readonly HarnessProbeResult[]> {
    return Promise.all(this.listDescriptors().map(({ id }) => this.probeOne(id)));
  }

  async probeInstalledVerified(
    excludeIds: readonly string[] = ['claude', 'kimi', 'pi'],
  ): Promise<readonly HarnessProbeResult[]> {
    const eligible = this.listDescriptors().filter((desc) =>
      !excludeIds.includes(desc.id) && desc.verifiedSandboxFlags && desc.usesStdinPrompt,
    );
    const results = await Promise.all(eligible.map(async (desc) => {
      const generation = this.descriptorGenerations.get(desc.id);
      const identity = await resolveExecutableIdentity(desc.binaryNames, desc.extraDirs ?? []);
      if (!identity || this.descriptorGenerations.get(desc.id) !== generation) return null;
      return this.probeOne(desc.id);
    }));
    return results.filter((result) => result !== null);
  }
}
