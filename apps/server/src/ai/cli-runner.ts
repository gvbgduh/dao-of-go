import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface IsolatedCommandResult {
  readonly pid: number | null;
  readonly spawnMs: number;
  readonly firstOutputMs: number | null;
  readonly totalMs: number;
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly spawnError: string | null;
  readonly timedOutReason: string | null;
  readonly killed: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutBytes: number;
  readonly stderrBytes: number;
}

export interface ExecutableIdentity {
  readonly binaryPath: string;
  readonly realPath: string;
  readonly fingerprint: string;
}

export async function resolveExecutableIdentity(
  names: readonly string[],
  extraDirs: readonly string[] = [],
): Promise<ExecutableIdentity | null> {
  const tryCandidate = async (candidate: string): Promise<ExecutableIdentity | null> => {
    try {
      await fs.access(candidate, fs.constants.X_OK);
      const realPath = await fs.realpath(candidate);
      const stat = await fs.stat(realPath);
      if (!stat.isFile()) return null;
      return {
        binaryPath: candidate,
        realPath,
        fingerprint: `${stat.dev}:${stat.ino}:${stat.size}:${Math.trunc(stat.mtimeMs)}`,
      };
    } catch {
      return null;
    }
  };

  for (const name of names) {
    if (path.isAbsolute(name)) {
      const hit = await tryCandidate(name);
      if (hit) return hit;
    }
  }
  const pathEntries = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const dirs = [...extraDirs, ...pathEntries];
  for (const dir of dirs) {
    for (const name of names) {
      if (path.isAbsolute(name)) continue;
      const hit = await tryCandidate(path.join(dir, name));
      if (hit) return hit;
    }
  }
  return null;
}

export async function resolveBinaryPath(
  names: readonly string[],
  extraDirs: readonly string[] = [],
): Promise<string | null> {
  const identity = await resolveExecutableIdentity(names, extraDirs);
  return identity?.binaryPath ?? null;
}

export function buildMinimalSubprocessEnv(
  tmpDir: string,
  allowedAuthVars: readonly string[] = [],
  sourceEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = {
    PATH: sourceEnv.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: sourceEnv.HOME ?? os.homedir(),
    USER: sourceEnv.USER ?? 'user',
    LANG: sourceEnv.LANG ?? 'C.UTF-8',
    TERM: 'dumb',
    TMPDIR: tmpDir,
    TMP: tmpDir,
    TEMP: tmpDir,
  };
  for (const key of allowedAuthVars) {
    const val = sourceEnv[key];
    if (val) {
      env[key] = val;
    }
  }
  return env;
}

export async function killDetachedProcessGroup(pid: number | undefined, graceMs = 200): Promise<void> {
  if (!pid || pid <= 0) return;
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    return;
  }
  await new Promise((r) => setTimeout(r, graceMs));
  try {
    process.kill(-pid, 0);
    process.kill(-pid, 'SIGKILL');
  } catch {
    // already exited
  }
}

export async function readBoundedRegularFile(
  filePath: string,
  maxBytes: number,
  expectedParentDir?: string,
): Promise<string> {
  if (expectedParentDir !== undefined) {
    const resolvedDir = path.resolve(expectedParentDir);
    if (path.dirname(path.resolve(filePath)) !== resolvedDir) {
      throw new Error('output_artifact_outside_control_dir');
    }
    const dirStat = await fs.lstat(resolvedDir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new Error('output_artifact_invalid_parent_dir');
    }
  }

  const fh = await fs.open(
    filePath,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const stat = await fh.stat();
    if (!stat.isFile()) {
      throw new Error('output_artifact_not_regular_file');
    }
    if (stat.size > maxBytes) {
      throw new Error('output_artifact_exceeds_size_limit');
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const chunkBuf = Buffer.allocUnsafe(Math.min(maxBytes + 1, 65_536));
    while (true) {
      const { bytesRead } = await fh.read(chunkBuf, 0, chunkBuf.length, totalBytes);
      if (bytesRead === 0) break;
      totalBytes += bytesRead;
      if (totalBytes > maxBytes) {
        throw new Error('output_artifact_exceeds_size_limit');
      }
      chunks.push(Buffer.from(chunkBuf.subarray(0, bytesRead)));
    }
    return Buffer.concat(chunks, totalBytes).toString('utf8');
  } finally {
    await fh.close();
  }
}

export async function runIsolatedCommand(options: {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly stdinText?: string;
  readonly startupTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
  readonly totalTimeoutMs?: number;
  readonly killGraceMs?: number;
  readonly maxStdoutBytes?: number;
  readonly maxStderrBytes?: number;
}): Promise<IsolatedCommandResult> {
  const startupTimeoutMs = options.startupTimeoutMs ?? 20_000;
  const idleTimeoutMs = options.idleTimeoutMs ?? 30_000;
  const totalTimeoutMs = options.totalTimeoutMs ?? 60_000;
  const killGraceMs = options.killGraceMs ?? 200;
  const maxStdoutBytes = options.maxStdoutBytes ?? 512 * 1024;
  const maxStderrBytes = options.maxStderrBytes ?? 512 * 1024;

  const startedAt = Date.now();
  let firstOutputAt: number | null = null;
  let timedOutReason: string | null = null;
  let killed = false;

  const child = spawn(options.command, [...options.args], {
    cwd: options.cwd,
    env: options.env,
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const spawnMs = Date.now() - startedAt;
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;

  let startupTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let totalTimer: ReturnType<typeof setTimeout> | null = null;
  let forceSettleTimer: ReturnType<typeof setTimeout> | null = null;
  let settled = false;

  const clearTimers = () => {
    if (startupTimer) clearTimeout(startupTimer);
    if (idleTimer) clearTimeout(idleTimer);
    if (totalTimer) clearTimeout(totalTimer);
    if (forceSettleTimer) clearTimeout(forceSettleTimer);
    startupTimer = null;
    idleTimer = null;
    totalTimer = null;
    forceSettleTimer = null;
  };

  let resolveExit!: (info: {
    readonly code: number | null;
    readonly signal: NodeJS.Signals | null;
    readonly spawnError: string | null;
  }) => void;
  const exitPromise = new Promise<{
    readonly code: number | null;
    readonly signal: NodeJS.Signals | null;
    readonly spawnError: string | null;
  }>((resolve) => {
    resolveExit = resolve;
  });

  const finishOnce = async (info: {
    readonly code: number | null;
    readonly signal: NodeJS.Signals | null;
    readonly spawnError: string | null;
  }) => {
    if (settled) return;
    settled = true;
    clearTimers();
    await killDetachedProcessGroup(child.pid, killGraceMs);
    child.stdin?.destroy();
    child.stdout?.destroy();
    child.stderr?.destroy();
    resolveExit(info);
  };

  const triggerKill = (reason: string) => {
    if (timedOutReason) return;
    timedOutReason = reason;
    killed = true;
    clearTimers();
    void killDetachedProcessGroup(child.pid, killGraceMs).then(() => {
      if (!settled) {
        void finishOnce({ code: null, signal: 'SIGKILL', spawnError: null });
      }
    });
    forceSettleTimer = setTimeout(() => {
      void finishOnce({ code: null, signal: 'SIGKILL', spawnError: null });
    }, killGraceMs + 250);
  };

  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => triggerKill('idle_timeout'), idleTimeoutMs);
  };

  const markActivity = () => {
    if (firstOutputAt === null) {
      firstOutputAt = Date.now();
      if (startupTimer) {
        clearTimeout(startupTimer);
        startupTimer = null;
      }
    }
    if (!timedOutReason) {
      resetIdleTimer();
    }
  };

  startupTimer = setTimeout(() => triggerKill('startup_timeout'), startupTimeoutMs);
  totalTimer = setTimeout(() => triggerKill('total_timeout'), totalTimeoutMs);
  resetIdleTimer();

  child.stdout?.on('data', (chunk: Buffer) => {
    markActivity();
    if (stdoutBytes + chunk.length <= maxStdoutBytes) {
      stdoutChunks.push(chunk);
      stdoutBytes += chunk.length;
    } else {
      const remaining = Math.max(0, maxStdoutBytes - stdoutBytes);
      if (remaining > 0) {
        stdoutChunks.push(chunk.subarray(0, remaining));
        stdoutBytes += remaining;
      }
      triggerKill('stdout_limit_exceeded');
    }
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    markActivity();
    if (stderrBytes + chunk.length <= maxStderrBytes) {
      stderrChunks.push(chunk);
      stderrBytes += chunk.length;
    } else {
      const remaining = Math.max(0, maxStderrBytes - stderrBytes);
      if (remaining > 0) {
        stderrChunks.push(chunk.subarray(0, remaining));
        stderrBytes += remaining;
      }
    }
  });

  child.stdin?.on('error', () => {
    // ignore early EPIPE
  });
  if (options.stdinText) {
    child.stdin?.write(options.stdinText);
  }
  child.stdin?.end();

  child.on('error', (err) => {
    void finishOnce({ code: null, signal: null, spawnError: err.message });
  });
  child.on('close', (code, signal) => {
    void finishOnce({ code, signal, spawnError: null });
  });

  const exitInfo = await exitPromise;

  return {
    pid: child.pid ?? null,
    spawnMs,
    firstOutputMs: firstOutputAt === null ? null : firstOutputAt - startedAt,
    totalMs: Date.now() - startedAt,
    exitCode: exitInfo.code,
    signal: exitInfo.signal,
    spawnError: exitInfo.spawnError,
    timedOutReason,
    killed,
    stdout: Buffer.concat(stdoutChunks).toString('utf8'),
    stderr: Buffer.concat(stderrChunks).toString('utf8'),
    stdoutBytes,
    stderrBytes,
  };
}
