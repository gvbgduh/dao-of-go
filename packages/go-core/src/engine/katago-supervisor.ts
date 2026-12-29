import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { EventEmitter } from 'node:events';
import type { Readable, Writable } from 'node:stream';
import { promisify } from 'node:util';
import type {
  EngineMode,
  HumanSLProfile,
  PlayedMove,
  StoneColor,
  TacticalFacts,
  TurnAssessment,
} from '@dao-of-go/shared';
import { GoGameSession } from '../game.js';
import {
  assertNoIncompatibleKataGoWarnings,
  createRulesConfig,
  toKataGoInitialStones,
  toKataGoMoves,
  toKataGoRulesJson,
} from '../rules.js';
import { evaluateSettledClosingPassScore } from '../scoring.js';
import {
  BRILLIANT_CONTESTED_WINRATE_MAX,
  BRILLIANT_CONTESTED_WINRATE_MIN,
  BRILLIANT_MAX_HUMAN_POLICY,
  BRILLIANT_MIN_ROOT_VISITS,
  buildTurnAssessment,
  COMPARABLE_VISIT_RATIO,
  convertBlackScoreLeadToPerspective,
  convertBlackWinrateToPerspective,
  extractPolicyForMove,
  getBrilliantVisitFloors,
  MIN_ASSESSMENT_VISITS,
  type KataGoAnalysisResultRaw,
  type KataGoMoveInfoRaw,
} from './assessment.js';
import { sampleHumanSLMove, type SampledHumanSLResult } from './human-sl-sampler.js';

const execFileAsync = promisify(execFile);

export interface KataGoProcessTransport extends EventEmitter {
  readonly pid?: number;
  readonly stdin: Writable | null;
  readonly stdout: Readable | null;
  readonly stderr: Readable | null;
  kill(signal?: NodeJS.Signals | number): boolean;
}

export interface KataGoEnvironmentProbe {
  readonly binaryPath: string | null;
  readonly hasNvidiaGpu: boolean;
  readonly gpuName: string | null;
  readonly gpuVramMiB: number | null;
  readonly gpuComputeCap: string | null;
  readonly gpuDriverVersion: string | null;
  readonly hasWslCudaDriver: boolean;
  readonly hasCudaLibs: boolean;
  readonly hasCudnnLibs: boolean;
  readonly hasNvrtcLibs: boolean;
  readonly localLibraryDir: string | null;
  readonly recommendedBackend: 'cuda' | 'metal' | 'opencl' | 'eigenavx2' | 'eigen' | 'unavailable';
  readonly skipReason: string | null;
  readonly recommendedConfig: {
    readonly nnMaxBatchSize: number;
    readonly nnCacheSizePowerOfTwo: number;
    readonly numSearchThreads: number;
  };
}

const IS_WIN32 = process.platform === 'win32';
const IS_DARWIN = process.platform === 'darwin';

const NVIDIA_SMI_CANDIDATES = IS_WIN32
  ? [
      'nvidia-smi.exe',
      'nvidia-smi',
      'C:\\Windows\\System32\\nvidia-smi.exe',
      'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe',
    ]
  : ['nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi', '/usr/bin/nvidia-smi'];

async function fileExistsReadable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

async function fileExistsExecutable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, IS_WIN32 ? fs.constants.R_OK : fs.constants.X_OK);
    return (await fs.stat(filePath)).isFile();
  } catch {
    return false;
  }
}

async function queryNvidiaGpu(): Promise<{
  readonly hasNvidiaGpu: boolean;
  readonly gpuName: string | null;
  readonly gpuVramMiB: number | null;
  readonly gpuComputeCap: string | null;
  readonly gpuDriverVersion: string | null;
}> {
  if (IS_DARWIN) {
    return {
      hasNvidiaGpu: false,
      gpuName: null,
      gpuVramMiB: null,
      gpuComputeCap: null,
      driverVersion: null,
    } as unknown as {
      readonly hasNvidiaGpu: boolean;
      readonly gpuName: string | null;
      readonly gpuVramMiB: number | null;
      readonly gpuComputeCap: string | null;
      readonly gpuDriverVersion: string | null;
    };
  }
  for (const bin of NVIDIA_SMI_CANDIDATES) {
    try {
      const { stdout } = await execFileAsync(
        bin,
        ['--query-gpu=name,memory.total,compute_cap,driver_version', '--format=csv,noheader,nounits'],
        { timeout: 5_000, ...(IS_WIN32 ? { windowsHide: true } : {}) },
      );
      const firstLine = stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (!lineCheck(firstLine)) continue;
      const [nameRaw, vramRaw, capRaw, driverRaw] = firstLine.split(',').map((s) => s.trim());
      const vramParsed = vramRaw ? Number.parseInt(vramRaw, 10) : NaN;
      return {
        hasNvidiaGpu: Boolean(nameRaw),
        gpuName: nameRaw || null,
        gpuVramMiB: Number.isFinite(vramParsed) && vramParsed > 0 ? vramParsed : null,
        gpuComputeCap: capRaw || null,
        gpuDriverVersion: driverRaw || null,
      };
    } catch {
      // Try next candidate.
    }
  }
  return {
    hasNvidiaGpu: false,
    gpuName: null,
    gpuVramMiB: null,
    gpuComputeCap: null,
    gpuDriverVersion: null,
  };
}

function lineCheck(line: string | undefined): line is string {
  return typeof line === 'string' && line.length > 0;
}

export async function detectKataGoEnvironment(options?: {
  readonly localLibDir?: string;
}): Promise<KataGoEnvironmentProbe> {
  if (IS_DARWIN) {
    let binaryPath: string | null = null;
    for (const candidate of ['/opt/homebrew/bin/katago', '/usr/local/bin/katago']) {
      if (await fileExistsExecutable(candidate)) {
        binaryPath = candidate;
        break;
      }
    }
    if (!binaryPath) {
      try {
        const { stdout } = await execFileAsync('which', ['katago'], { timeout: 5_000 });
        const found = stdout.trim() || null;
        if (found && (await fileExistsExecutable(found))) binaryPath = found;
      } catch {
        binaryPath = null;
      }
    }
    let recommendedBackend: KataGoEnvironmentProbe['recommendedBackend'] = 'unavailable';
    if (binaryPath) {
      try {
        const { stdout } = await execFileAsync(binaryPath, ['version'], { timeout: 5_000 });
        if (/metal/i.test(stdout)) recommendedBackend = 'metal';
        else if (/opencl/i.test(stdout)) recommendedBackend = 'opencl';
        else recommendedBackend = 'eigen';
      } catch {
        recommendedBackend = 'metal';
      }
    }
    const isGpu = recommendedBackend === 'metal' || recommendedBackend === 'opencl';
    return {
      binaryPath,
      hasNvidiaGpu: false,
      gpuName: recommendedBackend === 'metal' ? 'Apple Metal' : null,
      gpuVramMiB: null,
      gpuComputeCap: null,
      gpuDriverVersion: null,
      hasWslCudaDriver: false,
      hasCudaLibs: false,
      hasCudnnLibs: false,
      hasNvrtcLibs: false,
      localLibraryDir: null,
      recommendedBackend,
      skipReason: binaryPath ? null : 'KataGo binary not found (install via Homebrew: brew install katago)',
      recommendedConfig: isGpu
        ? { nnMaxBatchSize: 16, nnCacheSizePowerOfTwo: 18, numSearchThreads: 8 }
        : { nnMaxBatchSize: 8, nnCacheSizePowerOfTwo: 16, numSearchThreads: 4 },
    };
  }

  if (IS_WIN32) {
    let binaryPath: string | null = null;
    try {
      const { stdout } = await execFileAsync('where.exe', ['katago'], { timeout: 5_000, windowsHide: true });
      const first = stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? null;
      if (first && (await fileExistsExecutable(first))) binaryPath = first;
    } catch {
      binaryPath = null;
    }
    const gpu = await queryNvidiaGpu();
    const recommendedBackend: KataGoEnvironmentProbe['recommendedBackend'] = binaryPath
      ? gpu.hasNvidiaGpu
        ? 'opencl'
        : 'eigenavx2'
      : gpu.hasNvidiaGpu
        ? 'opencl'
        : 'unavailable';
    const isGpu = recommendedBackend === 'opencl';
    return {
      binaryPath,
      hasNvidiaGpu: gpu.hasNvidiaGpu,
      gpuName: gpu.gpuName,
      gpuVramMiB: gpu.gpuVramMiB,
      gpuComputeCap: gpu.gpuComputeCap,
      gpuDriverVersion: gpu.gpuDriverVersion,
      hasWslCudaDriver: false,
      hasCudaLibs: false,
      hasCudnnLibs: false,
      hasNvrtcLibs: false,
      localLibraryDir: null,
      recommendedBackend,
      skipReason: gpu.hasNvidiaGpu ? null : 'No NVIDIA GPU detected via nvidia-smi (OpenCL or CPU eigenavx2 can still run)',
      recommendedConfig: isGpu
        ? { nnMaxBatchSize: 16, nnCacheSizePowerOfTwo: 18, numSearchThreads: 8 }
        : { nnMaxBatchSize: 8, nnCacheSizePowerOfTwo: 16, numSearchThreads: 4 },
    };
  }

  let binaryPath: string | null = null;
  try {
    const { stdout } = await execFileAsync('which', ['katago']);
    binaryPath = stdout.trim() || null;
  } catch {
    binaryPath = null;
  }

  const gpu = await queryNvidiaGpu();
  const hasWslCudaDriver = await fileExistsReadable('/usr/lib/wsl/lib/libcuda.so.1');

  let ldconfigOut = '';
  try {
    const { stdout } = await execFileAsync('ldconfig', ['-p'], { timeout: 5_000 });
    ldconfigOut = stdout;
  } catch {
    ldconfigOut = '';
  }

  let localLibs: string[] = [];
  let localLibraryDir: string | null = null;
  const candidateLibDir = options?.localLibDir ?? path.resolve(process.cwd(), 'data/katago/lib');
  try {
    const entries = await fs.readdir(candidateLibDir);
    localLibs = entries;
    if (entries.length > 0) localLibraryDir = candidateLibDir;
  } catch {
    localLibs = [];
    localLibraryDir = null;
  }

  const hasLib = (pattern: RegExp): boolean =>
    pattern.test(ldconfigOut) || localLibs.some((name) => pattern.test(name));

  const hasDriverLib = hasWslCudaDriver || hasLib(/libcuda\.so\.1/i);
  const hasCudaLibs = hasLib(/libcublas\.so\.12/i);
  const hasCudnnLibs = hasLib(/libcudnn\.so\.9/i);
  const hasNvrtcLibs = hasLib(/libnvrtc\.so\.12/i);
  const canUseCuda = gpu.hasNvidiaGpu && hasDriverLib && hasCudaLibs && hasCudnnLibs && hasNvrtcLibs;

  let skipReason: string | null = null;
  if (!gpu.hasNvidiaGpu) {
    skipReason = 'No NVIDIA GPU detected via nvidia-smi';
  } else if (!hasDriverLib) {
    skipReason = 'Missing NVIDIA CUDA driver library (libcuda.so.1)';
  } else if (!canUseCuda) {
    const missing: string[] = [];
    if (!hasCudaLibs) missing.push('libcublas.so.12');
    if (!hasCudnnLibs) missing.push('libcudnn.so.9');
    if (!hasNvrtcLibs) missing.push('libnvrtc.so.12');
    skipReason = `Missing CUDA runtime libs: ${missing.join(', ')} (run ./install.sh --upgrade-gpu)`;
  }

  const recommendedBackend: KataGoEnvironmentProbe['recommendedBackend'] = !binaryPath && !localLibraryDir
    ? (canUseCuda ? 'cuda' : 'unavailable')
    : canUseCuda
      ? 'cuda'
      : 'eigenavx2';

  return {
    binaryPath,
    hasNvidiaGpu: gpu.hasNvidiaGpu,
    gpuName: gpu.gpuName,
    gpuVramMiB: gpu.gpuVramMiB,
    gpuComputeCap: gpu.gpuComputeCap,
    gpuDriverVersion: gpu.gpuDriverVersion,
    hasWslCudaDriver,
    hasCudaLibs,
    hasCudnnLibs,
    hasNvrtcLibs,
    localLibraryDir,
    recommendedBackend,
    skipReason,
    recommendedConfig: canUseCuda
      ? { nnMaxBatchSize: 16, nnCacheSizePowerOfTwo: 18, numSearchThreads: 8 }
      : { nnMaxBatchSize: 8, nnCacheSizePowerOfTwo: 16, numSearchThreads: 4 },
  };
}

export function renderKataGoAnalysisConfig(options?: {
  readonly nnMaxBatchSize?: number;
  readonly nnCacheSizePowerOfTwo?: number;
  readonly numSearchThreads?: number;
}): string {
  const nnMaxBatchSize = options?.nnMaxBatchSize ?? 16;
  const nnCacheSizePowerOfTwo = options?.nnCacheSizePowerOfTwo ?? 18;
  const numSearchThreads = options?.numSearchThreads ?? 4;
  return [
    '# Auto-generated by @dao-of-go/go-core KataGoSupervisor',
    'logToStderr = true',
    'reportAnalysisWinratesAs = BLACK',
    'numAnalysisThreads = 1',
    `numSearchThreads = ${numSearchThreads}`,
    `nnMaxBatchSize = ${nnMaxBatchSize}`,
    `nnCacheSizePowerOfTwo = ${nnCacheSizePowerOfTwo}`,
    'nnRandomize = true',
    '',
  ].join('\n');
}

export class KataGoSupervisorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KataGoSupervisorError';
  }
}

export class KataGoQueryCancelledError extends KataGoSupervisorError {
  readonly queryId: string;

  constructor(queryId: string, reason = 'cancelled') {
    super(`KataGo query ${queryId} ${reason}`);
    this.name = 'KataGoQueryCancelledError';
    this.queryId = queryId;
  }
}

export interface KataGoRuntimeInfo {
  readonly backend: string | null;
  readonly binaryPath: string | null;
  readonly maxVisits: number;
  readonly libraryPaths: readonly string[];
  readonly ready: boolean;
  readonly warmupDurationMs: number | null;
}

export interface KataGoSupervisorOptions {
  readonly backend?: string;
  readonly libraryPaths?: readonly string[];
  readonly katagoPath?: string;
  readonly modelPath?: string;
  readonly humanModelPath?: string | null;
  readonly configPath?: string;
  readonly maxVisits?: number;
  readonly maxLineLengthBytes?: number;
  readonly maxPendingQueries?: number;
  readonly maxPonderCacheEntries?: number;
  readonly queryTimeoutMs?: number;
  readonly warmupTimeoutMs?: number;
  readonly nnMaxBatchSize?: number;
  readonly nnCacheSizePowerOfTwo?: number;
  readonly numSearchThreads?: number;
  readonly spawnProcess?: (args: readonly string[]) => KataGoProcessTransport;
  readonly modelVersionSignature?: string;
}

interface PendingQuery {
  readonly queryId: string;
  readonly daemonGeneration: number;
  readonly turnNumber: number;
  readonly resolve: (res: KataGoAnalysisResultRaw) => void;
  readonly reject: (err: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  cancelled: boolean;
}

export interface AnalyzeAndSampleTurnInput {
  readonly session: GoGameSession;
  readonly playerMove: PlayedMove;
  readonly playerMover: StoneColor;
  readonly parentSession: GoGameSession;
  readonly engineMode: Exclude<EngineMode, 'offline_demo'>;
  readonly humanSLProfile: HumanSLProfile;
  readonly afterHumanSLProfile?: HumanSLProfile;
  readonly gameRevision: number;
  readonly tacticalFacts: TacticalFacts;
  readonly maxVisits?: number;
  readonly randomFn?: () => number;
  readonly humanSLRootExploreProbWeightless?: number;
}

export interface AnalyzeAndSampleTurnOutput {
  readonly playerAssessment: TurnAssessment;
  readonly aiSelection: SampledHumanSLResult | null;
  readonly beforePlayerSnapshot?: KataGoAnalysisResultRaw | null;
  readonly aiMoveAssessmentSnapshot: KataGoAnalysisResultRaw | null;
}

const activeKataGoPids = new Set<number>();
let processExitHookAttached = false;

function ensureGlobalExitReaper(): void {
  if (processExitHookAttached) return;
  processExitHookAttached = true;
  process.once('exit', () => {
    for (const pid of activeKataGoPids) {
      if (IS_WIN32) {
        let terminated = false;
        try {
          const res = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
            timeout: 5_000,
          });
          terminated = !res.error && res.status === 0;
        } catch {
          terminated = false;
        }
        if (!terminated) {
          try {
            process.kill(pid, 'SIGKILL');
          } catch {
            // ignore
          }
        }
      } else {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          try {
            process.kill(pid, 'SIGKILL');
          } catch {
            // ignore
          }
        }
      }
    }
    activeKataGoPids.clear();
  });
}

function killTransportGroupSync(proc: KataGoProcessTransport): void {
  const pid = proc.pid;
  if (pid && pid > 0) {
    activeKataGoPids.delete(pid);
    if (IS_WIN32) {
      let terminated = false;
      try {
        const res = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
          timeout: 5_000,
        });
        terminated = !res.error && res.status === 0;
      } catch {
        terminated = false;
      }
      if (terminated) return;
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
        return;
      } catch {
        // fall through to proc.kill
      }
    }
  }
  try {
    proc.kill('SIGTERM');
  } catch {
    // ignore
  }
}

async function killTransportGroup(proc: KataGoProcessTransport): Promise<void> {
  const pid = proc.pid;
  if (pid && pid > 0) {
    activeKataGoPids.delete(pid);
    if (IS_WIN32) {
      try {
        await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          timeout: 5_000,
        });
        return;
      } catch {
        // fall through
      }
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
        await new Promise((r) => setTimeout(r, 150));
        try {
          process.kill(-pid, 0);
          process.kill(-pid, 'SIGKILL');
        } catch {
          // exited
        }
        return;
      } catch {
        // fall back
      }
    }
  }
  try {
    proc.kill('SIGKILL');
  } catch {
    // ignore
  }
}

export class KataGoSupervisor {
  private readonly options: KataGoSupervisorOptions;
  private proc: KataGoProcessTransport | null = null;
  private generatedConfigDir: string | null = null;
  private daemonGeneration = 0;
  private nextQuerySeq = 1;
  private ready = false;
  private startingPromise: Promise<void> | null = null;
  private stdoutLineBuffer = '';
  private stderrRing: string[] = [];
  private readonly pending = new Map<string, PendingQuery>();
  private readonly terminatedIds = new Set<string>();
  private readonly ponderCache = new Map<string, KataGoAnalysisResultRaw>();
  private readonly inFlightAnalyses = new Map<string, Promise<KataGoAnalysisResultRaw>>();
  private writeQueue: Promise<void> = Promise.resolve();
  private lastConfigFingerprint = '';
  private readonly maxLineLengthBytes: number;
  private readonly maxPendingQueries: number;
  private readonly maxPonderCacheEntries: number;
  private readonly queryTimeoutMs: number;
  private readonly warmupTimeoutMs: number;
  private warmupDurationMs: number | null = null;

  constructor(options: KataGoSupervisorOptions) {
    this.options = options;
    this.maxLineLengthBytes = options.maxLineLengthBytes ?? 2 * 1024 * 1024;
    this.maxPendingQueries = options.maxPendingQueries ?? 32;
    this.maxPonderCacheEntries = options.maxPonderCacheEntries ?? 128;
    this.queryTimeoutMs = options.queryTimeoutMs ?? 20_000;
    this.warmupTimeoutMs = options.warmupTimeoutMs ?? 30_000;
  }

  getDaemonGeneration(): number {
    return this.daemonGeneration;
  }

  isReady(): boolean {
    return this.ready && this.proc !== null;
  }

  isGpuBackend(): boolean {
    return (
      this.options.backend === 'cuda' ||
      this.options.backend === 'opencl' ||
      this.options.backend === 'metal' ||
      this.options.backend === 'tensorrt'
    );
  }

  getRuntimeInfo(): KataGoRuntimeInfo {
    return {
      backend: this.options.backend ?? null,
      binaryPath: this.options.katagoPath ?? null,
      maxVisits: this.options.maxVisits ?? 120,
      libraryPaths: this.options.libraryPaths ?? [],
      ready: this.isReady(),
      warmupDurationMs: this.warmupDurationMs,
    };
  }

  async measureWarmThroughput(visits = 60): Promise<{
    readonly visitsPerSec: number;
    readonly elapsedMs: number;
    readonly rootVisits: number;
  }> {
    await this.start();
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const session = GoGameSession.create(rules);
    const engineMode: Exclude<EngineMode, 'offline_demo'> = this.options.humanModelPath
      ? 'katago_human_sl'
      : 'katago_standard';
    const startMs = Date.now();
    const res = await this.analyzePosition(session, 'B', engineMode, 'rank_10k', visits);
    const elapsedMs = Math.max(1, Date.now() - startMs);
    const rootVisits = res.rootInfo?.visits ?? visits;
    return {
      visitsPerSec: Number(((rootVisits * 1000) / elapsedMs).toFixed(1)),
      elapsedMs,
      rootVisits,
    };
  }

  getRecentStderr(): readonly string[] {
    return this.stderrRing.slice();
  }

  getPonderCacheSize(): number {
    return this.ponderCache.size;
  }

  private computeConfigFingerprint(configContents: string): string {
    return [
      this.options.modelPath ?? '',
      this.options.humanModelPath ?? '',
      this.options.modelVersionSignature ?? '',
      configContents,
    ].join('|');
  }

  async start(): Promise<void> {
    if (this.isReady()) return;
    if (this.startingPromise) return this.startingPromise;

    this.startingPromise = (async () => {
      await this.spawnDaemon();
      await this.warmup();
      this.ready = true;
    })();

    try {
      await this.startingPromise;
    } catch (err) {
      await this.shutdown();
      throw err;
    } finally {
      this.startingPromise = null;
    }
  }

  private async ensureConfigPath(): Promise<{ readonly cfgPath: string; readonly contents: string }> {
    if (this.options.configPath) {
      const contents = await fs.readFile(this.options.configPath, 'utf8');
      return { cfgPath: this.options.configPath, contents };
    }
    this.generatedConfigDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-katago-'));
    const cfgPath = path.join(this.generatedConfigDir, 'analysis.cfg');
    const contents = renderKataGoAnalysisConfig({
      nnMaxBatchSize: this.options.nnMaxBatchSize,
      nnCacheSizePowerOfTwo: this.options.nnCacheSizePowerOfTwo,
      numSearchThreads: this.options.numSearchThreads,
    });
    await fs.writeFile(cfgPath, contents, 'utf8');
    return { cfgPath, contents };
  }

  private async spawnDaemon(): Promise<void> {
    this.daemonGeneration += 1;
    const generation = this.daemonGeneration;
    this.stdoutLineBuffer = '';
    this.stderrRing = [];
    this.ready = false;
    this.writeQueue = Promise.resolve();

    let proc: KataGoProcessTransport;
    let configFingerprint: string;

    if (this.options.spawnProcess) {
      configFingerprint = this.computeConfigFingerprint('mock-config');
      proc = this.options.spawnProcess(this.buildArgs('mock-config.cfg'));
    } else {
      const { cfgPath, contents } = await this.ensureConfigPath();
      configFingerprint = this.computeConfigFingerprint(contents);
      const katagoPath = this.options.katagoPath ?? 'katago';
      const args = this.buildArgs(cfgPath);
      const childEnv: NodeJS.ProcessEnv = { ...process.env };
      const ldParts: string[] = [];
      for (const dir of this.options.libraryPaths ?? []) {
        if (typeof dir === 'string' && dir.trim()) ldParts.push(dir.trim());
      }
      if (
        process.platform === 'linux' &&
        this.options.backend === 'cuda' &&
        (await fileExistsReadable('/usr/lib/wsl/lib/libcuda.so.1'))
      ) {
        if (!ldParts.includes('/usr/lib/wsl/lib')) ldParts.push('/usr/lib/wsl/lib');
      }
      if (ldParts.length > 0 && !IS_WIN32) {
        const existingLd = childEnv.LD_LIBRARY_PATH?.trim();
        childEnv.LD_LIBRARY_PATH = existingLd ? `${ldParts.join(':')}:${existingLd}` : ldParts.join(':');
      }
      const child: ChildProcess = spawn(katagoPath, args, {
        detached: !IS_WIN32,
        ...(IS_WIN32 ? { windowsHide: true } : {}),
        stdio: ['pipe', 'pipe', 'pipe'],
        env: childEnv,
      });
      proc = child;
      if (child.pid && child.pid > 0) {
        activeKataGoPids.add(child.pid);
        ensureGlobalExitReaper();
      }
    }

    if (this.lastConfigFingerprint && this.lastConfigFingerprint !== configFingerprint) {
      this.ponderCache.clear();
      this.inFlightAnalyses.clear();
    }
    this.lastConfigFingerprint = configFingerprint;
    this.proc = proc;

    proc.stdin?.on('error', (err: Error) => {
      void this.handleDaemonCrash(generation, new KataGoSupervisorError(`KataGo stdin error: ${err.message}`));
    });

    proc.stdout?.setEncoding('utf8');
    proc.stdout?.on('data', (chunk: string) => {
      if (this.daemonGeneration !== generation) return;
      this.stdoutLineBuffer += chunk;

      // Split complete lines first, then enforce maxLineLengthBytes on remaining unterminated buffer.
      let nlIdx = this.stdoutLineBuffer.indexOf('\n');
      while (nlIdx >= 0) {
        const line = this.stdoutLineBuffer.slice(0, nlIdx).trim();
        this.stdoutLineBuffer = this.stdoutLineBuffer.slice(nlIdx + 1);
        if (Buffer.byteLength(line, 'utf8') > this.maxLineLengthBytes) {
          this.stdoutLineBuffer = '';
          void this.handleDaemonCrash(
            generation,
            new KataGoSupervisorError('KataGo stdout line exceeded buffer cap'),
          );
          return;
        }
        if (line.length > 0) {
          this.handleStdoutLine(generation, line);
        }
        nlIdx = this.stdoutLineBuffer.indexOf('\n');
      }

      if (Buffer.byteLength(this.stdoutLineBuffer, 'utf8') > this.maxLineLengthBytes) {
        this.stdoutLineBuffer = '';
        void this.handleDaemonCrash(
          generation,
          new KataGoSupervisorError('KataGo unterminated stdout line exceeded buffer cap'),
        );
      }
    });

    proc.stderr?.setEncoding('utf8');
    proc.stderr?.on('data', (chunk: string) => {
      const lines = chunk.split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        this.stderrRing.push(line.slice(0, 500));
        if (this.stderrRing.length > 100) {
          this.stderrRing.shift();
        }
      }
    });

    proc.on('error', (err: Error) => {
      void this.handleDaemonCrash(generation, err);
    });
    proc.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      void this.handleDaemonCrash(
        generation,
        new KataGoSupervisorError(`KataGo exited unexpectedly (code=${code}, signal=${signal})`),
      );
    });
  }

  private buildArgs(configPath: string): string[] {
    const args = ['analysis', '-config', configPath];
    if (this.options.modelPath) {
      args.push('-model', this.options.modelPath);
    }
    if (this.options.humanModelPath) {
      args.push('-human-model', this.options.humanModelPath);
    }
    return args;
  }

  private async warmup(): Promise<void> {
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const hasHumanModel = Boolean(this.options.humanModelPath);
    const warmupQuery: Record<string, unknown> & { readonly id: string } = {
      id: `warmup_gen${this.daemonGeneration}`,
      moves: [] as ReadonlyArray<readonly [StoneColor, string]>,
      rules: toKataGoRulesJson(rules),
      komi: rules.komi,
      boardXSize: 9,
      boardYSize: 9,
      maxVisits: 1,
      includePolicy: true,
      overrideSettings: {
        reportAnalysisWinratesAs: 'BLACK',
        ...(hasHumanModel ? { humanSLProfile: 'rank_10k', ignorePreRootHistory: false } : {}),
      },
    };
    const startedWarmupAt = Date.now();
    const res = await this.sendRawQuery(warmupQuery, 0, this.warmupTimeoutMs);
    this.warmupDurationMs = Date.now() - startedWarmupAt;
    assertNoIncompatibleKataGoWarnings(res.warning ?? res.warnings);
    if (hasHumanModel && (!Array.isArray(res.humanPolicy) || res.humanPolicy.length === 0)) {
      throw new KataGoSupervisorError(
        'Human-SL model was configured (-human-model), but warmup response lacked humanPolicy',
      );
    }
  }

  private handleStdoutLine(generation: number, line: string): void {
    if (generation !== this.daemonGeneration) return;
    let parsed: KataGoAnalysisResultRaw & { readonly error?: string; readonly action?: string };
    try {
      parsed = JSON.parse(line) as KataGoAnalysisResultRaw & {
        readonly error?: string;
        readonly action?: string;
      };
    } catch {
      return;
    }

    const id = parsed.id;
    if (!id) return;

    if (parsed.action === 'terminate') {
      return;
    }

    const entry = this.pending.get(id);
    if (this.terminatedIds.has(id) && !entry) {
      if (!parsed.isDuringSearch) {
        this.terminatedIds.delete(id);
      }
      return;
    }

    if (!entry || entry.daemonGeneration !== generation) {
      return;
    }

    if (parsed.isDuringSearch) {
      return;
    }

    // Correlate turnNumber when KataGo echoes it.
    if (parsed.turnNumber !== undefined && parsed.turnNumber !== entry.turnNumber) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(
        new KataGoSupervisorError(
          `KataGo turnNumber mismatch for ${id}: expected ${entry.turnNumber}, got ${parsed.turnNumber}`,
        ),
      );
      return;
    }

    clearTimeout(entry.timer);
    this.pending.delete(id);

    if (entry.cancelled || parsed.noResults) {
      this.terminatedIds.delete(id);
      entry.reject(new KataGoQueryCancelledError(id, parsed.noResults ? 'returned noResults' : 'cancelled'));
      return;
    }

    if (parsed.error) {
      entry.reject(new KataGoSupervisorError(`KataGo query error: ${parsed.error}`));
      return;
    }

    try {
      assertNoIncompatibleKataGoWarnings(parsed.warning ?? parsed.warnings);
    } catch (err) {
      entry.reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    entry.resolve(parsed);
  }

  private async handleDaemonCrash(generation: number, err: Error): Promise<void> {
    if (generation !== this.daemonGeneration) return;
    this.ready = false;
    const proc = this.proc;
    this.proc = null;
    if (proc) {
      killTransportGroupSync(proc);
      proc.stdout?.destroy();
      proc.stderr?.destroy();
    }
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      if (!entry.cancelled) {
        entry.reject(err);
      }
    }
  }

  private writeLineSerialized(payload: string, shouldWrite?: () => boolean): Promise<void> {
    const next = this.writeQueue.then(async () => {
      if (shouldWrite && !shouldWrite()) return;
      const stdin = this.proc?.stdin;
      if (!stdin || stdin.destroyed || !stdin.writable) {
        throw new KataGoSupervisorError('KataGo stdin is closed');
      }
      const line = `${payload}\n`;
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => {
          cleanup();
          reject(new KataGoSupervisorError(`KataGo stdin write failed: ${err.message}`));
        };
        const onClose = () => {
          cleanup();
          reject(new KataGoSupervisorError('KataGo stdin closed before write drained'));
        };
        const onDrain = () => {
          cleanup();
          resolve();
        };
        const cleanup = () => {
          stdin.off('error', onError);
          stdin.off('close', onClose);
          stdin.off('drain', onDrain);
        };

        stdin.once('error', onError);
        stdin.once('close', onClose);
        try {
          const ok = stdin.write(line, 'utf8');
          if (ok) {
            cleanup();
            resolve();
          } else {
            stdin.once('drain', onDrain);
          }
        } catch (err) {
          cleanup();
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });

    this.writeQueue = next.catch(() => {});
    return next;
  }

  private async sendRawQuery(
    payload: Record<string, unknown> & { readonly id: string },
    turnNumber: number,
    timeoutMs: number = this.queryTimeoutMs,
  ): Promise<KataGoAnalysisResultRaw> {
    if (!this.proc) {
      throw new KataGoSupervisorError('KataGo process is not running');
    }
    if (this.pending.size >= this.maxPendingQueries) {
      throw new KataGoSupervisorError('KataGo pending query queue limit reached');
    }

    const queryId = payload.id;
    const generation = this.daemonGeneration;

    const responsePromise = new Promise<KataGoAnalysisResultRaw>((resolve, reject) => {
      const timer = setTimeout(() => {
        const entry = this.pending.get(queryId);
        if (entry) {
          this.pending.delete(queryId);
          entry.cancelled = true;
          this.terminatedIds.add(queryId);
          void this.sendTerminatePacket(queryId);
        }
        reject(new KataGoSupervisorError(`KataGo query ${queryId} timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(queryId, {
        queryId,
        daemonGeneration: generation,
        turnNumber,
        resolve,
        reject,
        timer,
        cancelled: false,
      });
    });

    // Attach no-op handler immediately so timeout during stdin backpressure never causes an unhandled rejection.
    responsePromise.catch(() => {});

    try {
      await this.writeLineSerialized(
        JSON.stringify(payload),
        () => this.pending.has(queryId),
      );
    } catch (err) {
      const entry = this.pending.get(queryId);
      if (entry) {
        clearTimeout(entry.timer);
        this.pending.delete(queryId);
      }
      throw err;
    }

    return responsePromise;
  }

  private async sendTerminatePacket(terminateId: string): Promise<void> {
    if (!this.proc?.stdin || this.proc.stdin.destroyed) return;
    const ackId = `term_${this.daemonGeneration}_${this.nextQuerySeq++}`;
    try {
      await this.writeLineSerialized(
        JSON.stringify({
          id: ackId,
          action: 'terminate',
          terminateId,
        }),
      );
    } catch {
      // ignore if daemon exited
    }
  }

  async terminateQuery(terminateId: string): Promise<void> {
    const entry = this.pending.get(terminateId);
    if (entry) {
      entry.cancelled = true;
      clearTimeout(entry.timer);
      this.pending.delete(terminateId);
      entry.reject(new KataGoQueryCancelledError(terminateId));
    }
    this.terminatedIds.add(terminateId);
    await this.sendTerminatePacket(terminateId);
  }

  async invalidateActiveWork(): Promise<void> {
    const activeIds = Array.from(this.pending.keys());
    for (const id of activeIds) {
      await this.terminateQuery(id);
    }
  }

  private buildPonderKey(
    session: GoGameSession,
    mover: StoneColor,
    engineMode: Exclude<EngineMode, 'offline_demo'>,
    humanSLProfile: HumanSLProfile,
    maxVisits: number,
    humanSLRootExploreProbWeightless?: number,
  ): string {
    const explore =
      engineMode === 'katago_human_sl' &&
      Boolean(this.options.humanModelPath) &&
      typeof humanSLRootExploreProbWeightless === 'number' &&
      Number.isFinite(humanSLRootExploreProbWeightless) &&
      humanSLRootExploreProbWeightless > 0
        ? humanSLRootExploreProbWeightless
        : 0;
    return [
      this.lastConfigFingerprint,
      session.getHistoryHash(), // Includes the rules, komi, setup, and moves.
      mover,
      engineMode,
      engineMode === 'katago_human_sl' ? humanSLProfile : 'std',
      maxVisits,
      `explore=${explore}`,
    ].join('|');
  }

  private putPonderCache(key: string, value: KataGoAnalysisResultRaw): void {
    if (this.ponderCache.has(key)) {
      this.ponderCache.delete(key);
    }
    this.ponderCache.set(key, value);
    if (this.ponderCache.size > this.maxPonderCacheEntries) {
      const oldestKey = this.ponderCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.ponderCache.delete(oldestKey);
      }
    }
  }

  private buildAnalysisPayload(
    session: GoGameSession,
    mover: StoneColor,
    engineMode: Exclude<EngineMode, 'offline_demo'>,
    humanSLProfile: HumanSLProfile,
    maxVisits: number,
    allowMoves?: readonly string[],
    options?: {
      readonly includePolicy?: boolean;
      readonly includeOwnership?: boolean;
      readonly humanSLRootExploreProbWeightless?: number;
    },
  ): Record<string, unknown> & { readonly id: string } {
    const moves = session.getMoves();
    const id = `q_g${this.daemonGeneration}_t${moves.length}_${this.nextQuerySeq++}`;
    const exploreProb =
      engineMode === 'katago_human_sl' &&
      Boolean(this.options.humanModelPath) &&
      typeof options?.humanSLRootExploreProbWeightless === 'number' &&
      Number.isFinite(options.humanSLRootExploreProbWeightless) &&
      options.humanSLRootExploreProbWeightless > 0
        ? Math.min(1, options.humanSLRootExploreProbWeightless)
        : undefined;
    const payload: Record<string, unknown> & { readonly id: string } = {
      id,
      initialStones: toKataGoInitialStones(session.rules),
      initialPlayer: session.rules.initialPlayer,
      moves: toKataGoMoves(moves, session.rules.boardSize),
      rules: toKataGoRulesJson(session.rules),
      komi: session.rules.komi,
      boardXSize: session.rules.boardSize,
      boardYSize: session.rules.boardSize,
      maxVisits,
      includePolicy: options?.includePolicy ?? true,
      includeOwnership: options?.includeOwnership ?? true,
      overrideSettings: {
        reportAnalysisWinratesAs: 'BLACK',
        ...(engineMode === 'katago_human_sl'
          ? {
              humanSLProfile,
              ignorePreRootHistory: false,
              ...(exploreProb !== undefined ? { humanSLRootExploreProbWeightless: exploreProb } : {}),
            }
          : {}),
      },
    };
    if (allowMoves && allowMoves.length > 0) {
      payload.allowMoves = [{ player: mover, moves: allowMoves, untilDepth: 1 }];
    }
    return payload;
  }

  async analyzePosition(
    session: GoGameSession,
    mover: StoneColor,
    engineMode: Exclude<EngineMode, 'offline_demo'>,
    humanSLProfile: HumanSLProfile,
    maxVisits = this.options.maxVisits ?? 150,
    timeoutMs?: number,
    options?: { readonly humanSLRootExploreProbWeightless?: number },
  ): Promise<KataGoAnalysisResultRaw> {
    await this.start();
    const exploreProb = options?.humanSLRootExploreProbWeightless;
    const key = this.buildPonderKey(session, mover, engineMode, humanSLProfile, maxVisits, exploreProb);
    const cached = this.ponderCache.get(key);
    if (cached) {
      return cached;
    }

    const existing = this.inFlightAnalyses.get(key);
    if (existing) {
      if (timeoutMs !== undefined && Number.isFinite(timeoutMs) && timeoutMs > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          return await Promise.race([
            existing,
            new Promise<KataGoAnalysisResultRaw>((_, reject) => {
              timer = setTimeout(
                () => reject(new KataGoSupervisorError(`KataGo query timed out after ${timeoutMs}ms`)),
                timeoutMs,
              );
            }),
          ]);
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      return existing;
    }

    const payload = this.buildAnalysisPayload(
      session,
      mover,
      engineMode,
      humanSLProfile,
      maxVisits,
      undefined,
      { humanSLRootExploreProbWeightless: exploreProb },
    );
    const rawPromise = this.sendRawQuery(payload, session.getMoves().length, timeoutMs)
      .then((result) => {
        this.putPonderCache(key, result);
        return result;
      })
      .finally(() => {
        if (this.inFlightAnalyses.get(key) === rawPromise) {
          this.inFlightAnalyses.delete(key);
        }
      });
    this.inFlightAnalyses.set(key, rawPromise);
    return rawPromise;
  }

  async ponderPosition(
    session: GoGameSession,
    mover: StoneColor,
    engineMode: Exclude<EngineMode, 'offline_demo'>,
    humanSLProfile: HumanSLProfile,
    maxVisits = this.options.maxVisits ?? 150,
    options?: { readonly humanSLRootExploreProbWeightless?: number },
  ): Promise<void> {
    try {
      await this.analyzePosition(session, mover, engineMode, humanSLProfile, maxVisits, undefined, options);
    } catch {
      // Speculative ponder failures are non-fatal.
    }
  }

  async probeCandidateMoves(input: {
    readonly session: GoGameSession;
    readonly mover: StoneColor;
    readonly engineMode: Exclude<EngineMode, 'offline_demo'>;
    readonly humanSLProfile: HumanSLProfile;
    readonly candidateMoves: readonly string[];
    readonly maxVisits?: number;
    readonly timeoutMs?: number;
  }): Promise<KataGoAnalysisResultRaw | null> {
    const cleaned = input.candidateMoves
      .map((c) => c.trim().toUpperCase())
      .filter((c, i, arr) => c.length > 0 && c !== 'PASS' && arr.indexOf(c) === i)
      .slice(0, 3);
    if (cleaned.length === 0) return null;
    try {
      await this.start();
      const payload = this.buildAnalysisPayload(
        input.session,
        input.mover,
        input.engineMode,
        input.humanSLProfile,
        input.maxVisits ?? 40,
        cleaned,
        { includePolicy: false, includeOwnership: false },
      );
      return await this.sendRawQuery(
        payload,
        input.session.getMoves().length,
        input.timeoutMs ?? 6_000,
      );
    } catch {
      return null;
    }
  }

  async analyzeAndSampleTurn(
    input: AnalyzeAndSampleTurnInput,
  ): Promise<AnalyzeAndSampleTurnOutput> {
    const visits = input.maxVisits ?? this.options.maxVisits ?? 150;
    const beforeAnalysis = await this.analyzePosition(
      input.parentSession,
      input.playerMover,
      input.engineMode,
      input.humanSLProfile,
      visits,
    );

    const nextMover: StoneColor = input.playerMover === 'B' ? 'W' : 'B';
    const afterAnalysis = await this.analyzePosition(
      input.session,
      nextMover,
      input.engineMode,
      input.afterHumanSLProfile ?? input.humanSLProfile,
      visits,
      undefined,
      { humanSLRootExploreProbWeightless: input.humanSLRootExploreProbWeightless },
    );

    // Explicitly query bestMove and/or playedMove if absent or undersampled relative to thresholds.
    const sortedBeforeInfos = (beforeAnalysis.moveInfos ?? [])
      .slice()
      .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    const topBest = sortedBeforeInfos[0] ?? null;
    const parentVisits = beforeAnalysis.rootInfo?.visits ?? topBest?.visits ?? 0;
    const upperPlayed = input.playerMove.gtpCoord.trim().toUpperCase();
    const isPlayedTopBest = Boolean(
      topBest && topBest.move.trim().toUpperCase() === upperPlayed,
    );
    const matched = sortedBeforeInfos.find(
      (m) => m.move.trim().toUpperCase() === upperPlayed,
    );

    const probeBudgetMs = Math.min(this.queryTimeoutMs, 12_000);
    const probeDeadline = Date.now() + probeBudgetMs;
    const canProbe = visits >= MIN_ASSESSMENT_VISITS && parentVisits >= MIN_ASSESSMENT_VISITS;

    // Step A: ensure topBest has >= MIN_ASSESSMENT_VISITS when parent analysis spread visits thinly.
    let dedicatedBestMoveInfo: KataGoMoveInfoRaw | null = null;
    if (canProbe && topBest && topBest.visits < MIN_ASSESSMENT_VISITS && !isPlayedTopBest) {
      const remainingMs = probeDeadline - Date.now();
      if (remainingMs >= 1_500) {
        try {
          const bestTargetVisits = Math.min(visits, 40);
          const upperBest = topBest.move.trim().toUpperCase();
          const bestToken = upperBest === 'PASS' ? 'pass' : topBest.move;
          const allowBestPayload = this.buildAnalysisPayload(
            input.parentSession,
            input.playerMover,
            input.engineMode,
            input.humanSLProfile,
            bestTargetVisits,
            [bestToken],
            { includePolicy: false, includeOwnership: false },
          );
          const targetedBest = await this.sendRawQuery(
            allowBestPayload,
            input.parentSession.getMoves().length,
            remainingMs,
          );
          dedicatedBestMoveInfo =
            (targetedBest.moveInfos ?? []).find(
              (m) => m.move.trim().toUpperCase() === upperBest,
            ) ?? null;
        } catch {
          // Non-fatal: keep parent topBest if dedicated query fails.
        }
      }
    }

    // Step B: ensure playedMove has comparable visits relative to effectiveBestVisits.
    const effectiveBestVisits = Math.max(
      topBest?.visits ?? 0,
      dedicatedBestMoveInfo?.visits ?? 0,
    );
    const minComparableVisits = Math.max(
      MIN_ASSESSMENT_VISITS,
      Math.floor(effectiveBestVisits * COMPARABLE_VISIT_RATIO),
    );
    let dedicatedPlayedMoveInfo: KataGoMoveInfoRaw | null = null;
    if (canProbe && (!matched || matched.visits < minComparableVisits)) {
      const remainingMs = probeDeadline - Date.now();
      if (remainingMs >= 1_500) {
        try {
          const targetedVisits = Math.min(visits, Math.max(effectiveBestVisits, 30));
          const allowMoveToken = input.playerMove.isPass ? 'pass' : input.playerMove.gtpCoord;
          const allowPayload = this.buildAnalysisPayload(
            input.parentSession,
            input.playerMover,
            input.engineMode,
            input.humanSLProfile,
            targetedVisits,
            [allowMoveToken],
            { includePolicy: false, includeOwnership: false },
          );
          const targeted = await this.sendRawQuery(
            allowPayload,
            input.parentSession.getMoves().length,
            remainingMs,
          );
          dedicatedPlayedMoveInfo =
            (targeted.moveInfos ?? []).find(
              (m) => m.move.trim().toUpperCase() === upperPlayed,
            ) ?? null;
          if (
            isPlayedTopBest &&
            dedicatedPlayedMoveInfo &&
            dedicatedPlayedMoveInfo.visits >= (topBest?.visits ?? 0)
          ) {
            dedicatedBestMoveInfo = dedicatedPlayedMoveInfo;
          }
        } catch {
          // Non-fatal: keep parent move info if dedicated query fails (e.g. edge-case pass).
        }
      }
    }

    // Step C: Stage 2 verification for rare plausible hidden tesujis so brilliant is reachable
    // across 60/120/GPU visit budgets without inflating false positives or double-counting visits.
    let dedicatedSecondBestMoveInfo: KataGoMoveInfoRaw | null = null;
    const playedHumanPolicy = extractPolicyForMove(
      beforeAnalysis.humanPolicy,
      input.playerMove.vertex,
      input.session.rules.boardSize,
    );
    const rootWinratePersp = beforeAnalysis.rootInfo
      ? convertBlackWinrateToPerspective(beforeAnalysis.rootInfo.winrate, input.playerMover)
      : null;
    const isContested =
      rootWinratePersp !== null &&
      Number.isFinite(rootWinratePersp) &&
      rootWinratePersp >= BRILLIANT_CONTESTED_WINRATE_MIN &&
      rootWinratePersp <= BRILLIANT_CONTESTED_WINRATE_MAX;
    const currentPlayedInfo =
      dedicatedPlayedMoveInfo && (!matched || dedicatedPlayedMoveInfo.visits >= matched.visits)
        ? dedicatedPlayedMoveInfo
        : matched ?? null;
    const currentBestInfo =
      isPlayedTopBest && currentPlayedInfo
        ? currentPlayedInfo
        : dedicatedBestMoveInfo && (!topBest || dedicatedBestMoveInfo.visits >= topBest.visits)
          ? dedicatedBestMoveInfo
          : topBest;
    const rootBestScore = currentBestInfo
      ? convertBlackScoreLeadToPerspective(currentBestInfo.scoreLead, input.playerMover)
      : null;
    const rootPlayedScore = currentPlayedInfo
      ? convertBlackScoreLeadToPerspective(currentPlayedInfo.scoreLead, input.playerMover)
      : null;
    const closeToBest =
      isPlayedTopBest ||
      (sortedBeforeInfos[1]?.move.trim().toUpperCase() === upperPlayed &&
        rootBestScore !== null &&
        rootPlayedScore !== null &&
        rootBestScore - rootPlayedScore <= 0.3);

    if (
      input.engineMode === 'katago_human_sl' &&
      !input.playerMove.isPass &&
      parentVisits >= BRILLIANT_MIN_ROOT_VISITS &&
      playedHumanPolicy !== null &&
      playedHumanPolicy < BRILLIANT_MAX_HUMAN_POLICY &&
      isContested &&
      closeToBest
    ) {
      // Derive floors from observed parentVisits to match classifyMoveQuality exactly.
      const floors = getBrilliantVisitFloors(parentVisits);
      const remainingBeforePlayed = probeDeadline - Date.now();
      if ((currentPlayedInfo?.visits ?? 0) < floors.topVisits && remainingBeforePlayed >= 1_500) {
        try {
          const verifyPlayedVisits = Math.min(Math.max(parentVisits, floors.topVisits), 80);
          const verifyPlayedPayload = this.buildAnalysisPayload(
            input.parentSession,
            input.playerMover,
            input.engineMode,
            input.humanSLProfile,
            verifyPlayedVisits,
            [input.playerMove.gtpCoord],
            { includePolicy: false, includeOwnership: false },
          );
          const verifiedPlayed = await this.sendRawQuery(
            verifyPlayedPayload,
            input.parentSession.getMoves().length,
            remainingBeforePlayed,
          );
          const candidatePlayed =
            (verifiedPlayed.moveInfos ?? []).find(
              (m) => m.move.trim().toUpperCase() === upperPlayed,
            ) ?? null;
          if (candidatePlayed && (!dedicatedPlayedMoveInfo || candidatePlayed.visits >= dedicatedPlayedMoveInfo.visits)) {
            dedicatedPlayedMoveInfo = candidatePlayed;
            if (isPlayedTopBest && candidatePlayed.visits >= (dedicatedBestMoveInfo?.visits ?? topBest?.visits ?? 0)) {
              dedicatedBestMoveInfo = candidatePlayed;
            }
          }
        } catch {
          // Non-fatal: keep prior measurement if Stage 2 played-move verification fails.
        }
      }

      const distinctRunnerUp = isPlayedTopBest
        ? sortedBeforeInfos.find((m) => m.move.trim().toUpperCase() !== upperPlayed) ?? null
        : topBest && topBest.move.trim().toUpperCase() !== upperPlayed
          ? topBest
          : null;
      const remainingBeforeRunner = probeDeadline - Date.now();
      if (distinctRunnerUp && distinctRunnerUp.visits < floors.runnerUpVisits && remainingBeforeRunner >= 1_500) {
        try {
          const upperRunner = distinctRunnerUp.move.trim().toUpperCase();
          const runnerToken = upperRunner === 'PASS' ? 'pass' : distinctRunnerUp.move;
          const verifyRunnerVisits = Math.min(Math.max(parentVisits, floors.runnerUpVisits), 50);
          const verifyRunnerPayload = this.buildAnalysisPayload(
            input.parentSession,
            input.playerMover,
            input.engineMode,
            input.humanSLProfile,
            verifyRunnerVisits,
            [runnerToken],
            { includePolicy: false, includeOwnership: false },
          );
          const verifiedRunner = await this.sendRawQuery(
            verifyRunnerPayload,
            input.parentSession.getMoves().length,
            remainingBeforeRunner,
          );
          dedicatedSecondBestMoveInfo =
            (verifiedRunner.moveInfos ?? []).find(
              (m) => m.move.trim().toUpperCase() === upperRunner,
            ) ?? null;
        } catch {
          // Non-fatal: keep prior runner-up measurement if Stage 2 probe fails.
        }
      }
    }

    const isClosingPass = input.playerMove.isPass && input.session.getPhase() === 'scoring';
    const expectedBoardPoints = input.session.rules.boardSize ** 2;
    const closingOwnership =
      beforeAnalysis.ownership?.length === expectedBoardPoints
        ? beforeAnalysis.ownership
        : afterAnalysis.ownership?.length === expectedBoardPoints
          ? afterAnalysis.ownership
          : null;
    let closingPassAgreedBlackScoreLead: number | null = null;
    if (isClosingPass && closingOwnership) {
      try {
        const settled = evaluateSettledClosingPassScore(
          input.session.getBoard(),
          closingOwnership,
          input.session.rules,
        );
        closingPassAgreedBlackScoreLead = settled?.blackScoreLead ?? null;
      } catch {
        // Non-fatal: fall back to raw KataGo move score if ownership scoring fails.
      }
    }

    const playerAssessment = buildTurnAssessment({
      rules: input.session.rules,
      engineMode: input.engineMode,
      assessorTier: input.engineMode === 'katago_human_sl' ? 'katago_dual' : 'katago_standard',
      humanSLProfile: input.humanSLProfile,
      perspective: input.playerMover,
      playedMoveGtp: input.playerMove.gtpCoord,
      playedVertex: input.playerMove.vertex,
      tacticalFacts: input.tacticalFacts,
      beforeAnalysis,
      afterAnalysis,
      dedicatedPlayedMoveInfo,
      dedicatedBestMoveInfo,
      dedicatedSecondBestMoveInfo,
      closingPassAgreedBlackScoreLead,
    });

    if (input.session.getPhase() !== 'playing') {
      return {
        playerAssessment,
        aiSelection: null,
        beforePlayerSnapshot: beforeAnalysis,
        aiMoveAssessmentSnapshot: afterAnalysis,
      };
    }

    const aiSelection = sampleHumanSLMove({
      session: input.session,
      mover: nextMover,
      gameRevision: input.gameRevision,
      humanPolicy:
        input.engineMode === 'katago_human_sl' ? afterAnalysis.humanPolicy : undefined,
      standardPolicy: afterAnalysis.policy,
      moveInfos: afterAnalysis.moveInfos,
      requireHumanPolicy: input.engineMode === 'katago_human_sl',
      randomFn: input.randomFn,
    });

    return {
      playerAssessment,
      aiSelection,
      beforePlayerSnapshot: beforeAnalysis,
      aiMoveAssessmentSnapshot: afterAnalysis,
    };
  }

  async shutdown(): Promise<void> {
    this.ready = false;
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.cancelled = true;
      this.pending.delete(id);
      entry.reject(new KataGoQueryCancelledError(id, 'cancelled by shutdown'));
    }

    const proc = this.proc;
    this.proc = null;
    if (proc) {
      await killTransportGroup(proc);
      proc.stdout?.destroy();
      proc.stderr?.destroy();
    }

    if (this.generatedConfigDir) {
      await fs.rm(this.generatedConfigDir, { recursive: true, force: true });
      this.generatedConfigDir = null;
    }
  }
}
