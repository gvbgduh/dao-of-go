import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { detectKataGoEnvironment, KataGoSupervisor } from '@dao-of-go/go-core/katago';
import { loadCuratedRosterFromDisk } from './ai/fellow-daoists-bridge.js';
import { AiOrchestrator } from './ai/orchestrator.js';
import {
  createAppServer,
  GameService,
  isLoopbackHost,
  RESERVED_SERVER_PORTS,
  SseHub,
  type AppServerInstance,
} from './http/index.js';
import { JsonFileGameRepository } from './repository/json-file-repository.js';

export const SERVER_PACKAGE = '@dao-of-go/server';

export interface ServerBootstrapOptions {
  readonly dataDir?: string;
  readonly allowedTailscaleUsers?: readonly string[];
  readonly kataGo?: KataGoSupervisor | null;
}

async function resolveOptionalKataGoSupervisor(): Promise<KataGoSupervisor | null> {
  const modelPath = process.env.KATAGO_MODEL_PATH?.trim() || null;
  if (!modelPath) {
    return null;
  }
  const envProbe = await detectKataGoEnvironment();
  const binaryPath = process.env.KATAGO_BIN?.trim() || envProbe.binaryPath;
  if (!binaryPath) {
    return null;
  }
  try {
    await fs.access(modelPath);
  } catch {
    return null;
  }
  const humanModelPath = process.env.KATAGO_HUMAN_MODEL_PATH?.trim() || null;
  return new KataGoSupervisor({
    katagoPath: binaryPath,
    modelPath,
    humanModelPath,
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

  const repo = new JsonFileGameRepository(dataDir);
  await repo.init();

  const kataGo =
    options?.kataGo !== undefined ? options.kataGo : await resolveOptionalKataGoSupervisor();
  const catalog = await loadCuratedRosterFromDisk();
  const orchestrator = new AiOrchestrator({ catalog });
  const sseHub = new SseHub();
  const gameService = new GameService({
    repo,
    orchestrator,
    catalog,
    sseHub,
    kataGo,
  });

  const envUsers = (process.env.TAILSCALE_ALLOWED_USERS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return createAppServer({
    gameService,
    sseHub,
    kataGo,
    allowedTailscaleUsers: options?.allowedTailscaleUsers ?? envUsers,
  });
}

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 8788);
  const host = process.env.HOST ?? '127.0.0.1';
  if (!isLoopbackHost(host)) {
    throw new Error(`Refusing non-loopback HOST="${host}" (loopback-only trust boundary)`);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535 || RESERVED_SERVER_PORTS.has(port)) {
    throw new Error(`Invalid or reserved server port: ${String(port)}`);
  }

  const app = await createConfiguredServer();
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
