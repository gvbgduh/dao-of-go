import fs from 'node:fs/promises';
import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { detectKataGoEnvironment, KataGoSupervisor } from '@dao-of-go/go-core/katago';
import { resolveBinaryPath } from './ai/cli-runner.js';
import { loadCuratedRosterFromDisk } from './ai/fellow-daoists-bridge.js';
import { loadProbeCache, saveProbeCache } from './ai/isolation-probe.js';
import { AiOrchestrator } from './ai/orchestrator.js';
import { BackupService } from './backup/index.js';
import { IntelligenceService } from './intelligence/index.js';
import {
  createAppServer,
  GameService,
  isLoopbackHost,
  RESERVED_SERVER_PORTS,
  SseHub,
  type AppServerInstance,
} from './http/index.js';
import { JsonFileGameRepository } from './repository/json-file-repository.js';
import { SqliteGameRepository } from './repository/sqlite-repository.js';

export const SERVER_PACKAGE = '@dao-of-go/server';

export interface ServerBootstrapOptions {
  readonly dataDir?: string;
  readonly allowedTailscaleUsers?: readonly string[];
  readonly kataGo?: KataGoSupervisor | null;
  readonly staticDir?: string | null;
  readonly probeCacheFile?: string;
  readonly autoProbeExcludeIds?: readonly string[];
  readonly discoverModels?: boolean;
  readonly backupService?: BackupService | null;
  readonly backupRepoUrl?: string | null;
  readonly backupWorktreeDir?: string;
  readonly autoBackupEnabled?: boolean;
  readonly allowLocalMirror?: boolean;
  readonly autoStartIntelligenceWorker?: boolean;
}

async function accessibleFile(value: unknown, mode = fs.constants.R_OK): Promise<string | null> {
  if (typeof value !== 'string' || !value) return null;
  const file = path.resolve(value);
  try {
    await fs.access(file, mode);
    return (await fs.stat(file)).isFile() ? file : null;
  } catch {
    return null;
  }
}

async function resolveOptionalKataGoSupervisor(): Promise<KataGoSupervisor | null> {
  const explicitModel = process.env.KATAGO_MODEL_PATH?.trim();
  let manifest: Record<string, unknown> = {};
  if (!explicitModel) {
    const manifestPath = process.env.KATAGO_INSTALL_MANIFEST ||
      path.resolve(process.cwd(), 'data/katago/install.json');
    try {
      manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8')) ?? {};
    } catch {
      return null;
    }
  }

  const envProbe = await detectKataGoEnvironment();
  const explicitBinary = process.env.KATAGO_BIN?.trim();
  const binary = explicitBinary && !explicitBinary.includes(path.sep)
    ? await resolveBinaryPath([explicitBinary])
    : explicitBinary || (explicitModel ? envProbe.binaryPath : manifest.binaryPath);
  const [binaryPath, modelPath, humanModelPath, configPath] = await Promise.all([
    accessibleFile(binary, fs.constants.X_OK),
    accessibleFile(explicitModel || manifest.modelPath),
    accessibleFile(process.env.KATAGO_HUMAN_MODEL_PATH?.trim() || manifest.humanModelPath),
    accessibleFile(manifest.configPath),
  ]);
  if (!binaryPath || !modelPath) return null;

  const defaultVisits = manifest.backend === 'cuda' ? 120 : 60;
  const maxVisits = Number(process.env.KATAGO_MAX_VISITS || defaultVisits);
  return new KataGoSupervisor({
    katagoPath: binaryPath,
    modelPath,
    humanModelPath,
    configPath: configPath ?? undefined,
    maxVisits: Number.isSafeInteger(maxVisits) && maxVisits > 0 ? maxVisits : defaultVisits,
    nnMaxBatchSize: envProbe.recommendedConfig.nnMaxBatchSize,
    nnCacheSizePowerOfTwo: envProbe.recommendedConfig.nnCacheSizePowerOfTwo,
    numSearchThreads: envProbe.recommendedConfig.numSearchThreads,
  });
}

export async function createConfiguredServer(
  options?: ServerBootstrapOptions,
): Promise<AppServerInstance> {
  const dataDir =
    options?.dataDir ??
    process.env.DAO_OF_GO_DATA_DIR ??
    path.resolve(process.cwd(), 'data/games');

  const storage = process.env.DAO_OF_GO_STORAGE ?? 'json';
  if (storage !== 'json' && storage !== 'sqlite') {
    throw new Error(`Invalid DAO_OF_GO_STORAGE "${storage}"`);
  }
  const repo = storage === 'sqlite'
    ? new SqliteGameRepository(process.env.DAO_OF_GO_SQLITE_PATH ?? path.resolve(dataDir, '..', 'dao-of-go.sqlite'))
    : new JsonFileGameRepository(dataDir);
  await repo.init();

  let dbIntegrityOk: boolean | undefined;
  let backupService: BackupService | null = options?.backupService ?? null;
  if (repo instanceof SqliteGameRepository) {
    const integrity = await repo.checkIntegrity('quick');
    dbIntegrityOk = integrity.ok;
    if (!integrity.ok) {
      console.warn('SQLite boot integrity quick_check reported issues:', integrity.messages.join('; '));
    }
    const backupRepoUrl = options?.backupRepoUrl !== undefined
      ? options.backupRepoUrl
      : process.env.DAO_OF_GO_BACKUP_REPO?.trim() || null;
    if (!backupService && backupRepoUrl) {
      backupService = new BackupService({
        repo,
        repoUrl: backupRepoUrl,
        worktreeDir: options?.backupWorktreeDir ?? (process.env.DAO_OF_GO_BACKUP_WORKTREE?.trim() || undefined),
        autoBackupEnabled: options?.autoBackupEnabled ?? (process.env.DAO_OF_GO_BACKUP_AUTO === 'true'),
        allowLocalMirror: options?.allowLocalMirror ?? (process.env.DAO_OF_GO_ALLOW_LOCAL_BACKUP === 'true'),
      });
    }
  }

  const kataGo =
    options?.kataGo !== undefined ? options.kataGo : await resolveOptionalKataGoSupervisor();
  const catalog = await loadCuratedRosterFromDisk();
  const orchestrator = new AiOrchestrator({ catalog });
  if (options?.discoverModels ?? options?.autoProbeExcludeIds !== undefined) {
    await orchestrator.refreshAvailableModels().catch((err: unknown) => {
      console.warn('Could not discover AI provider models on startup:', err);
    });
  }
  const intelligenceService =
    repo instanceof SqliteGameRepository
      ? new IntelligenceService({
          repo,
          catalog,
          orchestrator,
          backupService,
          autoStartWorker: options?.autoStartIntelligenceWorker ?? true,
        })
      : null;
  const sseHub = new SseHub();
  const gameService = new GameService({
    repo,
    orchestrator,
    catalog,
    sseHub,
    kataGo,
    backupService,
    intelligenceService,
  });

  const envUsers = (process.env.TAILSCALE_ALLOWED_USERS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const { registry } = orchestrator;
  const cacheFile = options?.probeCacheFile;
  let persistProbes: (() => Promise<void>) | undefined;
  if (cacheFile) {
    const cached = await loadProbeCache(cacheFile, registry.listDescriptors());
    for (const result of cached) registry.setProbeResult(result);

    let pendingWrite = Promise.resolve();
    persistProbes = () => {
      pendingWrite = pendingWrite.then(async () => {
        const results = registry.listDescriptors()
          .map(({ id }) => registry.getProbeResult(id))
          .filter((result) => result !== null);
        await saveProbeCache(cacheFile, results);
      }).catch((err: unknown) => console.warn('Could not save CLI probe cache:', err));
      return pendingWrite;
    };
  }

  const app = createAppServer({
    gameService,
    sseHub,
    kataGo,
    backupService,
    intelligenceService,
    storage,
    dbIntegrityOk,
    allowedTailscaleUsers: options?.allowedTailscaleUsers ?? envUsers,
    staticDir: options?.staticDir === undefined ? process.env.DAO_OF_GO_STATIC_DIR : options.staticDir,
    onProvidersProbed: persistProbes,
  });
  if (options?.autoProbeExcludeIds) {
    const excludeIds = options.autoProbeExcludeIds;
    app.server.once('listening', () => {
      void registry.probeInstalledVerified(excludeIds)
        .then(() => persistProbes?.())
        .catch((err: unknown) => console.warn('Could not auto-probe CLI providers:', err));
    });
  }
  if (backupService) {
    app.server.once('listening', () => {
      backupService.catchUpIfNeeded('startup_catchup');
    });
  }
  if (intelligenceService) {
    app.server.once('listening', () => {
      void intelligenceService.catchUpStaleReviews({ maxGames: 50 }).catch((err: unknown) => {
        console.warn('Could not catch up stale post-game reviews on startup:', err);
      });
    });
  }
  if (repo instanceof SqliteGameRepository || backupService || intelligenceService) {
    return {
      ...app,
      async close() {
        await app.close();
        await intelligenceService?.close();
        await backupService?.waitForIdle();
        if (repo instanceof SqliteGameRepository) {
          await repo.close();
        }
      },
    };
  }
  return app;
}

async function main(): Promise<void> {
  const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
  for (const dir of new Set([process.cwd(), repoRoot])) {
    try {
      loadEnvFile(path.join(dir, '.env.local'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }

  const port = Number(process.env.PORT ?? 8788);
  const host = process.env.HOST ?? '127.0.0.1';
  if (!isLoopbackHost(host)) {
    throw new Error(`Refusing non-loopback HOST="${host}" (loopback-only trust boundary)`);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535 || RESERVED_SERVER_PORTS.has(port)) {
    throw new Error(`Invalid or reserved server port: ${String(port)}`);
  }

  const app = await createConfiguredServer(process.env.DAO_OF_GO_AUTO_PROBE_CLIS === 'false'
    ? undefined
    : {
        probeCacheFile: path.join(repoRoot, 'data/cli-probes.json'),
        autoProbeExcludeIds: process.env.DAO_OF_GO_AUTO_PROBE_CLAUDE === 'true'
          ? []
          : ['claude', 'kimi', 'pi'],
      });
  const bound = await app.listen(port, host);
  process.stdout.write(`dao-of-go server listening on http://${bound.host}:${bound.port}\n`);

  const shutdown = () => {
    void app.close().finally(() => {
      process.exit(0);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  void main().catch((err) => {
    process.stderr.write(`Fatal startup error: ${err instanceof Error ? err.stack : String(err)}\n`);
    process.exit(1);
  });
}
