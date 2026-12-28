import fs from 'node:fs/promises';
import path from 'node:path';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import {
  getDefaultMentor,
  GO_CONCEPT_IDS,
  projectPublicRosterSummary,
  type AiProviderConfig,
  type ApiErrorResponse,
  type AskQuestionRequest,
  type BackupStatusResponse,
  type CatchUpReviewsRequest,
  type CreateGameRequest,
  type CreateJournalEntryRequest,
  type DeleteGameResponse,
  type EvaluateExerciseRequest,
  type GamesListResponse,
  type GenerateExerciseRequest,
  type GoConceptId,
  type HealthResponse,
  type IntelligenceOverviewResponse,
  type JournalListResponse,
  type PersonaMemoriesResponse,
  type PlayTurnRequest,
  type ProbesListResponse,
  type ProgressReviewRequest,
  type PublicComprehensionExercise,
  type ScoringRequest,
  type SnapshotResponse,
  type ThemeMode,
  type UndoTurnRequest,
  type UpdateJournalEntryRequest,
  type UpdatePersonaMemoryRequest,
  type UpdateSettingsRequest,
} from '@dao-of-go/shared';
import type { KataGoSupervisor } from '@dao-of-go/go-core/katago';
import type { BackupService } from '../backup/backup-service.js';
import {
  ExerciseNotFoundError,
  ExerciseStaleError,
  JournalValidationError,
  type IntelligenceService,
} from '../intelligence/index.js';
import {
  GameNotFoundError,
  IdempotencyMismatchError,
  InvalidGameIdError,
  InvalidTurnStateError,
  RevisionConflictError,
  SupersededAttemptError,
} from '../repository/types.js';
import { AiShortlistPreconditionError } from '../ai/orchestrator.js';
import { GameService, HttpValidationError } from './game-service.js';
import { InvalidSseCursorError, type SseHub } from './sse-hub.js';

const MAX_JSON_BODY_BYTES = 256 * 1024;
export const RESERVED_SERVER_PORTS = new Set([8443, 8444, 8445, 8787, 9119]);

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === 'localhost';
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeded 256 KiB limit');
    this.name = 'PayloadTooLargeError';
  }
}

class InvalidJsonError extends Error {
  constructor() {
    super('Malformed JSON request body');
    this.name = 'InvalidJsonError';
  }
}

export interface CreateAppServerOptions {
  readonly staticDir?: string | null;
  readonly onProvidersProbed?: () => Promise<void>;
  readonly gameService: GameService;
  readonly sseHub: SseHub;
  readonly kataGo?: KataGoSupervisor | null;
  readonly backupService?: BackupService | null;
  readonly intelligenceService?: IntelligenceService | null;
  readonly storage?: 'json' | 'sqlite';
  readonly dbIntegrityOk?: boolean;
  readonly allowedTailscaleUsers?: readonly string[];
}

export interface AppServerInstance {
  readonly server: http.Server;
  readonly sseHub: SseHub;
  readonly gameService: GameService;
  listen(port?: number, host?: string): Promise<{ readonly port: number; readonly host: string }>;
  close(): Promise<void>;
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  closeConnection = false,
): void {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  };
  if (closeConnection) {
    headers.Connection = 'close';
  }
  res.writeHead(status, headers);
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const contentLenRaw = req.headers['content-length'];
  if (typeof contentLenRaw === 'string') {
    const len = Number(contentLenRaw);
    if (Number.isFinite(len) && len > MAX_JSON_BODY_BYTES) {
      req.resume();
      throw new PayloadTooLargeError();
    }
  }

  const chunks: Buffer[] = [];
  let total = 0;
  let exceeded = false;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.byteLength;
    if (total > MAX_JSON_BODY_BYTES) {
      exceeded = true;
      continue;
    }
    chunks.push(buf);
  }
  if (exceeded) {
    throw new PayloadTooLargeError();
  }

  const text = Buffer.concat(chunks, total).toString('utf8').trim();
  if (!text) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new InvalidJsonError();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpValidationError('Request JSON body must be an object');
  }
  return parsed as Record<string, unknown>;
}

function extractTailscaleLogin(req: IncomingMessage): string | null {
  const raw = req.headers['tailscale-user-login'];
  const val = Array.isArray(raw) ? raw[0] : raw;
  return typeof val === 'string' && val.trim() ? val.trim().toLowerCase() : null;
}

const STATIC_MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json'],
  ['.webmanifest', 'application/manifest+json'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
  ['.txt', 'text/plain; charset=utf-8'],
]);

function decodeStaticPath(url: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.split('?', 1)[0] ?? '');
  } catch {
    throw new HttpValidationError('Malformed request path');
  }
  if (!decoded.startsWith('/') || decoded.startsWith('//') || decoded.includes('\0') ||
      decoded.includes('\\') || decoded.split('/').includes('..')) {
    throw new HttpValidationError('Invalid static path');
  }
  return decoded;
}

function assertInside(root: string, file: string): void {
  const relative = path.relative(root, file);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)) {
    throw new HttpValidationError('Invalid static path');
  }
}

async function findStaticFile(root: string, pathname: string) {
  const file = path.resolve(root, `.${pathname}`);
  if (file === root) return null;
  assertInside(root, file);
  try {
    const realFile = await fs.realpath(file);
    assertInside(root, realFile);
    const stat = await fs.stat(realFile);
    return stat.isFile() ? { file: realFile, size: stat.size } : null;
  } catch (err) {
    if (['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) return null;
    throw err;
  }
}

async function serveStatic(
  res: ServerResponse,
  staticDir: string,
  pathname: string,
  method: string,
): Promise<void> {
  const root = await fs.realpath(staticDir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
  let servedPath = pathname;
  let asset = root ? await findStaticFile(root, servedPath) : null;
  if (!asset && root && !path.extname(pathname) && !pathname.startsWith('/assets/')) {
    servedPath = '/index.html';
    asset = await findStaticFile(root, servedPath);
  }
  if (!asset) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  const body = method === 'HEAD' ? undefined : await fs.readFile(asset.file);
  const extension = path.extname(servedPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': STATIC_MIME_TYPES.get(extension) ?? 'application/octet-stream',
    'Content-Length': body?.length ?? asset.size,
    'Cache-Control': servedPath === '/index.html' ? 'no-cache' :
      servedPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(body);
}

export function createAppServer(options: CreateAppServerOptions): AppServerInstance {
  const {
    gameService,
    sseHub,
    kataGo = null,
    backupService = gameService.backupService ?? null,
    intelligenceService = gameService.intelligenceService ?? null,
  } = options;
  const allowlist = new Set(
    (options.allowedTailscaleUsers ?? []).map((u) => u.trim().toLowerCase()).filter(Boolean),
  );
  const inFlightHandlers = new Set<Promise<void>>();
  let closing = false;

  const server = http.createServer((req, res) => {
    if (closing) {
      sendJson(res, 503, { error: 'Server is shutting down' }, true);
      return;
    }

    const task = (async () => {
      let targetGameId: string | null = null;
      try {
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
        } catch {
          throw new HttpValidationError('Malformed request URL');
        }
        const pathname = parsedUrl.pathname;
        const method = (req.method ?? 'GET').toUpperCase();

        const staticPath = options.staticDir && (method === 'GET' || method === 'HEAD')
          ? decodeStaticPath(req.url ?? '/')
          : null;

        if (pathname === '/api/health') {
          if (method !== 'GET') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          let backupWarning: string | null = null;
          if (backupService) {
            try {
              const warning = (await backupService.getStatus()).warning;
              backupWarning = warning ? 'Backup needs attention' : null;
            } catch {
              backupWarning = null;
            }
          }
          const runtimeInfo = gameService.kataGo?.getRuntimeInfo?.();
          sendJson(res, 200, {
            ok: true,
            runtime: 'node',
            nodeVersion: process.version,
            kataGoAvailable: gameService.kataGo !== null,
            ...(runtimeInfo ? { kataGoBackend: runtimeInfo.backend, kataGoMaxVisits: runtimeInfo.maxVisits } : {}),
            ...(options.storage !== undefined ? { storage: options.storage } : {}),
            ...(options.dbIntegrityOk !== undefined ? { dbIntegrityOk: options.dbIntegrityOk } : {}),
            ...(backupService ? { backupWarning } : {}),
          } satisfies HealthResponse);
          return;
        }

        if (allowlist.size > 0) {
          const login = extractTailscaleLogin(req);
          if (!login || !allowlist.has(login)) {
            sendJson(res, 403, { error: 'Tailscale identity not allowed', code: 'Forbidden' });
            return;
          }
        }

        if (pathname === '/api/backup/status') {
          if (method !== 'GET') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          if (!backupService) {
            sendJson(res, 200, {
              configured: false,
              repoUrl: null,
              autoBackupEnabled: false,
              inProgress: false,
              pendingChanges: false,
              consecutiveFailures: 0,
              lastSuccessAt: null,
              lastRun: null,
              warning: null,
            } satisfies BackupStatusResponse);
            return;
          }
          sendJson(res, 200, await backupService.getStatus());
          return;
        }

        if (pathname === '/api/backup/run') {
          if (method !== 'POST') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          if (!backupService) {
            sendJson(res, 400, {
              error: 'Backup repository is not configured (set DAO_OF_GO_BACKUP_REPO)',
              code: 'BackupNotConfigured',
            } satisfies ApiErrorResponse);
            return;
          }
          try {
            const result = await backupService.runBackup('manual');
            const status = await backupService.getStatus();
            if (result.run.status === 'failed') {
              sendJson(res, 502, {
                ...status,
                error: result.run.error ?? 'Backup run failed',
              });
              return;
            }
            sendJson(res, 200, status);
          } catch (err) {
            const status = await backupService.getStatus().catch(() => null);
            sendJson(res, 502, {
              ...(status ?? {}),
              error: status?.lastRun?.error ?? (err instanceof Error ? err.message : 'Backup run failed'),
            });
          }
          return;
        }

        if (options.staticDir && staticPath !== null &&
            pathname !== '/api' && !pathname.startsWith('/api/') &&
            staticPath !== '/api' && !staticPath.startsWith('/api/')) {
          await serveStatic(res, options.staticDir, staticPath, method);
          return;
        }

        if (pathname === '/api/providers') {
          if (method !== 'GET') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          sendJson(res, 200, gameService.listProviders());
          return;
        }

        if (pathname === '/api/providers/probe') {
          if (method !== 'POST') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          const probes = await gameService.probeProviders();
          await options.onProvidersProbed?.();
          sendJson(res, 200, { probes } satisfies ProbesListResponse);
          return;
        }

        if (pathname === '/api/roster') {
          if (method !== 'GET') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          const theme = parsedUrl.searchParams.get('theme') ?? 'xianxia';
          const spoilers = parsedUrl.searchParams.get('spoilers') ?? 'false';
          if (theme !== 'xianxia' && theme !== 'classic') {
            throw new HttpValidationError('theme must be xianxia or classic');
          }
          if (spoilers !== 'true' && spoilers !== 'false') {
            throw new HttpValidationError('spoilers must be true or false');
          }
          const spoilerSettings = { spoilersEnabled: spoilers === 'true' };
          sendJson(res, 200, projectPublicRosterSummary(gameService.catalog, { theme, spoilerSettings }));
          return;
        }

        if (pathname === '/api/games') {
          if (method === 'GET') {
            const games = await gameService.listGames();
            sendJson(res, 200, { games } satisfies GamesListResponse);
            return;
          }
          if (method === 'POST') {
            const body = (await readJsonBody(req)) as CreateGameRequest;
            const snapshot = await gameService.createGame(body);
            sendJson(res, 201, { snapshot } satisfies SnapshotResponse);
            return;
          }
          sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }

        if (pathname === '/api/intelligence/overview') {
          if (method !== 'GET') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          if (!intelligenceService) {
            sendJson(res, 200, {
              storageSupported: false,
              pendingJobsCount: 0,
              failedJobsCount: 0,
              reviewedGamesCount: 0,
              concepts: [],
              tendency: null,
              recentDeltas: [],
              gamesWithReviewStatus: [],
            } satisfies IntelligenceOverviewResponse);
            return;
          }
          sendJson(res, 200, await intelligenceService.getOverview());
          return;
        }

        if (pathname === '/api/intelligence/catch-up') {
          if (method !== 'POST') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          if (!intelligenceService) {
            sendJson(res, 400, {
              error: 'Historical intelligence requires SQLite storage (DAO_OF_GO_STORAGE=sqlite)',
              code: 'IntelligenceNotConfigured',
            } satisfies ApiErrorResponse);
            return;
          }
          let catchUpBody: CatchUpReviewsRequest = {};
          const hasJsonPayload =
            (req.headers['content-length'] !== undefined && req.headers['content-length'] !== '0') ||
            req.headers['transfer-encoding'] !== undefined;
          if (hasJsonPayload) {
            catchUpBody = (await readJsonBody(req)) as unknown as CatchUpReviewsRequest;
          }
          if (
            catchUpBody.maxGames !== undefined &&
            (typeof catchUpBody.maxGames !== 'number' ||
              !Number.isInteger(catchUpBody.maxGames) ||
              catchUpBody.maxGames < 1 ||
              catchUpBody.maxGames > 100)
          ) {
            throw new HttpValidationError('maxGames must be an integer between 1 and 100');
          }
          if (
            catchUpBody.refreshOutdatedExtractors !== undefined &&
            typeof catchUpBody.refreshOutdatedExtractors !== 'boolean'
          ) {
            throw new HttpValidationError('refreshOutdatedExtractors must be a boolean');
          }
          if (
            catchUpBody.preserveLlmSummaries !== undefined &&
            typeof catchUpBody.preserveLlmSummaries !== 'boolean'
          ) {
            throw new HttpValidationError('preserveLlmSummaries must be a boolean');
          }
          const enqueued = await intelligenceService.catchUpStaleReviews({
            maxGames: catchUpBody.maxGames ?? 50,
            refreshOutdatedExtractors: catchUpBody.refreshOutdatedExtractors === true,
            preserveLlmSummaries: catchUpBody.preserveLlmSummaries === true,
          });
          sendJson(res, 200, { enqueued });
          return;
        }

        if (pathname === '/api/intelligence/progress-review') {
          if (method !== 'POST') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          if (!intelligenceService) {
            sendJson(res, 400, {
              error: 'Historical intelligence requires SQLite storage (DAO_OF_GO_STORAGE=sqlite)',
              code: 'IntelligenceNotConfigured',
            } satisfies ApiErrorResponse);
            return;
          }
          const body = (await readJsonBody(req)) as ProgressReviewRequest;
          if (body.theme !== undefined && body.theme !== 'xianxia' && body.theme !== 'classic') {
            throw new HttpValidationError('theme must be xianxia or classic');
          }
          if (body.spoilersEnabled !== undefined && typeof body.spoilersEnabled !== 'boolean') {
            throw new HttpValidationError('spoilersEnabled must be a boolean');
          }
          if (body.useLlm !== undefined && typeof body.useLlm !== 'boolean') {
            throw new HttpValidationError('useLlm must be a boolean');
          }
          if (
            body.gameIds !== undefined &&
            (!Array.isArray(body.gameIds) ||
              body.gameIds.length > 50 ||
              body.gameIds.some((id) => typeof id !== 'string' || !id.trim()))
          ) {
            throw new HttpValidationError('gameIds must be an array of up to 50 non-empty gameId strings');
          }
          const statuses = body.useLlm
            ? gameService.orchestrator
                .listProviderStatuses()
                .filter((p) => p.enabled && p.providerId !== 'offline_demo')
            : [];
          const activeProvider =
            statuses.find((p) => p.providerId === 'ollama_local') ?? statuses[0];
          const aiConfig: AiProviderConfig | undefined = activeProvider
            ? {
                providerId: activeProvider.providerId,
                model: activeProvider.defaultModel,
                thinkingLevel: null,
              }
            : undefined;
          sendJson(res, 200, await intelligenceService.generateProgressReview(body, aiConfig));
          return;
        }

        if (pathname === '/api/intelligence/memories') {
          if (method !== 'GET') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          const personaId = parsedUrl.searchParams.get('personaId')?.trim() || getDefaultMentor(gameService.catalog).id;
          const theme = parsedUrl.searchParams.get('theme') ?? 'xianxia';
          const spoilers = parsedUrl.searchParams.get('spoilers') ?? 'false';
          if (theme !== 'xianxia' && theme !== 'classic') {
            throw new HttpValidationError('theme must be xianxia or classic');
          }
          if (spoilers !== 'true' && spoilers !== 'false') {
            throw new HttpValidationError('spoilers must be true or false');
          }
          if (!intelligenceService) {
            sendJson(res, 200, {
              personaId,
              theme,
              spoilersEnabled: false,
              payload: null,
            } satisfies PersonaMemoriesResponse);
            return;
          }
          sendJson(
            res,
            200,
            await intelligenceService.getPersonaMemories(personaId, theme, spoilers === 'true'),
          );
          return;
        }

        if (pathname === '/api/intelligence/exercises/generate') {
          if (method !== 'POST') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          if (!intelligenceService) {
            sendJson(res, 400, {
              error: 'Comprehension exercises require SQLite storage (DAO_OF_GO_STORAGE=sqlite)',
              code: 'IntelligenceNotConfigured',
            } satisfies ApiErrorResponse);
            return;
          }
          const body = (await readJsonBody(req)) as GenerateExerciseRequest;
          if (body.conceptId !== undefined && !GO_CONCEPT_IDS.includes(body.conceptId)) {
            throw new HttpValidationError(`Invalid conceptId "${String(body.conceptId)}"`);
          }
          if (
            body.kind !== undefined &&
            body.kind !== 'recognition' &&
            body.kind !== 'explanation' &&
            body.kind !== 'discovery' &&
            body.kind !== 'transfer' &&
            body.kind !== 'contextual_mastery'
          ) {
            throw new HttpValidationError('Invalid exercise kind');
          }
          if (body.gameId !== undefined && (typeof body.gameId !== 'string' || !body.gameId.trim())) {
            throw new HttpValidationError('gameId must be a non-empty string');
          }
          if (
            body.excludeKeys !== undefined &&
            (!Array.isArray(body.excludeKeys) ||
              body.excludeKeys.length > 60 ||
              body.excludeKeys.some((k) => typeof k !== 'string' || !k.trim() || k.length > 120))
          ) {
            throw new HttpValidationError('excludeKeys must be an array of up to 60 short strings');
          }
          if (body.theme !== undefined && body.theme !== 'xianxia' && body.theme !== 'classic') {
            throw new HttpValidationError('Invalid exercise theme');
          }
          const exercise = await intelligenceService.generateExercise(body);
          if (!exercise) {
            sendJson(res, 200, { exercise: null });
            return;
          }
          const {
            expectedSoundCoords: _omittedAnswerKey,
            playableCoords: _omittedPlayable,
            revealSummary: _omittedReveal,
            ...publicExercise
          } = exercise;
          sendJson(res, 200, { exercise: publicExercise satisfies PublicComprehensionExercise });
          return;
        }

        if (pathname === '/api/intelligence/exercises/evaluate') {
          if (method !== 'POST') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          if (!intelligenceService) {
            sendJson(res, 400, {
              error: 'Comprehension exercises require SQLite storage (DAO_OF_GO_STORAGE=sqlite)',
              code: 'IntelligenceNotConfigured',
            } satisfies ApiErrorResponse);
            return;
          }
          const body = (await readJsonBody(req)) as Partial<EvaluateExerciseRequest>;
          const rawId =
            typeof body.exerciseId === 'string' && body.exerciseId.trim()
              ? body.exerciseId.trim()
              : '';
          if (!rawId || rawId.length > 200) {
            throw new HttpValidationError('exerciseId must be a non-empty string <= 200 chars');
          }
          if (typeof body.explanationText !== 'string' || !body.explanationText.trim()) {
            throw new HttpValidationError('explanationText must be a non-empty string');
          }
          if (body.explanationText.length > 4000) {
            throw new HttpValidationError('explanationText exceeds 4000 characters');
          }
          if (
            body.selectedCoord !== undefined &&
            body.selectedCoord !== null &&
            (typeof body.selectedCoord !== 'string' || body.selectedCoord.length > 12)
          ) {
            throw new HttpValidationError('selectedCoord must be a short string or null');
          }
          try {
            sendJson(
              res,
              200,
              await intelligenceService.evaluateIssuedExercise({
                exerciseId: rawId,
                selectedCoord: body.selectedCoord,
                explanationText: body.explanationText,
              }),
            );
          } catch (err) {
            if (err instanceof ExerciseNotFoundError) {
              sendJson(res, 404, { error: err.message, code: err.name });
              return;
            }
            if (err instanceof ExerciseStaleError) {
              sendJson(res, 409, { error: err.message, code: err.name });
              return;
            }
            throw err;
          }
          return;
        }

        if (pathname === '/api/journal') {
          if (method === 'GET') {
            const gameId = parsedUrl.searchParams.get('gameId')?.trim() || undefined;
            const themeParam = parsedUrl.searchParams.get('theme');
            const spoilersParam = parsedUrl.searchParams.get('spoilers');
            let theme: ThemeMode | undefined;
            if (themeParam !== null) {
              if (themeParam !== 'xianxia' && themeParam !== 'classic') {
                throw new HttpValidationError('theme must be xianxia or classic');
              }
              theme = themeParam;
            }
            if (spoilersParam !== null && spoilersParam !== 'true' && spoilersParam !== 'false') {
              throw new HttpValidationError('spoilers must be true or false');
            }
            if (!intelligenceService) {
              sendJson(res, 200, { entries: [] } satisfies JournalListResponse);
              return;
            }
            sendJson(
              res,
              200,
              await intelligenceService.listJournal({
                gameId,
                theme,
                spoilersEnabled: spoilersParam === 'true',
              }),
            );
            return;
          }
          if (method === 'POST') {
            if (!intelligenceService) {
              sendJson(res, 400, {
                error: 'Comprehension journal requires SQLite storage (DAO_OF_GO_STORAGE=sqlite)',
                code: 'IntelligenceNotConfigured',
              } satisfies ApiErrorResponse);
              return;
            }
            const body = (await readJsonBody(req)) as unknown as CreateJournalEntryRequest;
            if (typeof body.playerNote !== 'string' || !body.playerNote.trim()) {
              throw new HttpValidationError('playerNote must be a non-empty string');
            }
            if (body.playerNote.length > 7000) {
              throw new HttpValidationError('playerNote exceeds 7000 characters');
            }
            const optShortStrings: Array<[string, unknown, number]> = [
              ['gameId', body.gameId, 200],
              ['sourceArtifactId', body.sourceArtifactId, 200],
              ['candidateId', body.candidateId, 240],
              ['boardSnapshot', body.boardSnapshot, 20_000],
              ['relevantDialogue', body.relevantDialogue, 8000],
              ['mentorReflection', body.mentorReflection, 4000],
            ];
            for (const [field, val, maxLen] of optShortStrings) {
              if (val !== undefined && val !== null) {
                if (typeof val !== 'string' || val.length > maxLen) {
                  throw new HttpValidationError(`${field} must be a string <= ${maxLen} chars or null`);
                }
              }
            }
            if (body.confirmedByPlayer !== undefined && typeof body.confirmedByPlayer !== 'boolean') {
              throw new HttpValidationError('confirmedByPlayer must be a boolean');
            }
            if (body.theme !== undefined && body.theme !== 'xianxia' && body.theme !== 'classic') {
              throw new HttpValidationError('theme must be xianxia or classic');
            }
            if (body.spoilerEligible !== undefined && typeof body.spoilerEligible !== 'boolean') {
              throw new HttpValidationError('spoilerEligible must be a boolean');
            }
            if (
              body.moveNo !== undefined &&
              body.moveNo !== null &&
              (!Number.isInteger(body.moveNo) || body.moveNo < 0)
            ) {
              throw new HttpValidationError('moveNo must be a non-negative integer or null');
            }
            if (
              body.conceptTags !== undefined &&
              (!Array.isArray(body.conceptTags) ||
                body.conceptTags.length > 10 ||
                body.conceptTags.some((t) => typeof t !== 'string' || !t.trim() || t.length > 100))
            ) {
              throw new HttpValidationError('conceptTags must be an array of up to 10 short non-empty strings');
            }
            try {
              const entry = await intelligenceService.createJournalEntry(body);
              sendJson(res, 201, { entry });
            } catch (err) {
              if (err instanceof JournalValidationError) {
                throw new HttpValidationError(err.message);
              }
              throw err;
            }
            return;
          }
          sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }

        if (pathname === '/api/journal/candidates/dismiss') {
          if (method !== 'POST') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          if (!intelligenceService) {
            sendJson(res, 400, {
              error: 'Comprehension journal requires SQLite storage (DAO_OF_GO_STORAGE=sqlite)',
              code: 'IntelligenceNotConfigured',
            } satisfies ApiErrorResponse);
            return;
          }
          const body = (await readJsonBody(req)) as { gameId?: unknown; candidateId?: unknown };
          if (typeof body.gameId !== 'string' || !body.gameId.trim() || body.gameId.length > 200) {
            throw new HttpValidationError('gameId must be a non-empty string <= 200 chars');
          }
          if (
            typeof body.candidateId !== 'string' ||
            !body.candidateId.trim() ||
            body.candidateId.length > 240
          ) {
            throw new HttpValidationError('candidateId must be a non-empty string <= 240 chars');
          }
          try {
            sendJson(
              res,
              200,
              await intelligenceService.dismissJournalCandidate(
                body.gameId.trim(),
                body.candidateId.trim(),
              ),
            );
          } catch (err) {
            if (err instanceof JournalValidationError) {
              throw new HttpValidationError(err.message);
            }
            throw err;
          }
          return;
        }

        const segments = pathname.split('/').filter(Boolean);

        if (segments.length === 4 && segments[0] === 'api' && segments[1] === 'intelligence' && segments[2] === 'memories') {
          let personaId: string;
          try {
            personaId = decodeURIComponent(segments[3]!);
          } catch {
            throw new HttpValidationError('Malformed personaId path segment');
          }
          if (method !== 'PATCH') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          if (!intelligenceService) {
            sendJson(res, 400, {
              error: 'Persona memories require SQLite storage (DAO_OF_GO_STORAGE=sqlite)',
              code: 'IntelligenceNotConfigured',
            } satisfies ApiErrorResponse);
            return;
          }
          const body = (await readJsonBody(req)) as UpdatePersonaMemoryRequest;
          if (body.theme !== undefined && body.theme !== 'xianxia' && body.theme !== 'classic') {
            throw new HttpValidationError('theme must be xianxia or classic');
          }
          if (body.spoilersEnabled !== undefined && typeof body.spoilersEnabled !== 'boolean') {
            throw new HttpValidationError('spoilersEnabled must be a boolean');
          }
          if (body.disabled !== undefined && typeof body.disabled !== 'boolean') {
            throw new HttpValidationError('disabled must be a boolean');
          }
          for (const field of ['suppressMemoryId', 'restoreMemoryId', 'deleteMemoryId'] as const) {
            const val = body[field];
            if (val !== undefined && (typeof val !== 'string' || !val.trim() || val.length > 200)) {
              throw new HttpValidationError(`${field} must be a non-empty string <= 200 chars`);
            }
          }
          if (body.editMemory !== undefined) {
            if (
              !body.editMemory ||
              typeof body.editMemory.memoryId !== 'string' ||
              !body.editMemory.memoryId.trim() ||
              body.editMemory.memoryId.length > 200 ||
              typeof body.editMemory.summary !== 'string' ||
              !body.editMemory.summary.trim() ||
              body.editMemory.summary.length > 1000
            ) {
              throw new HttpValidationError('editMemory requires memoryId and non-empty summary <= 1000 chars');
            }
          }
          sendJson(res, 200, await intelligenceService.updatePersonaMemory(personaId, body));
          return;
        }

        if (
          (segments.length === 5 || segments.length === 6) &&
          segments[0] === 'api' &&
          segments[1] === 'intelligence' &&
          segments[2] === 'games' &&
          segments[4] === 'review'
        ) {
          let decodedGameId: string;
          try {
            decodedGameId = decodeURIComponent(segments[3]!);
          } catch {
            throw new HttpValidationError('Malformed gameId path segment');
          }
          targetGameId = decodedGameId;
          if (segments.length === 5) {
            if (method !== 'GET') {
              sendJson(res, 405, { error: 'Method not allowed' });
              return;
            }
            const themeParam = parsedUrl.searchParams.get('theme');
            const spoilersParam = parsedUrl.searchParams.get('spoilers');
            let reviewTheme: ThemeMode | undefined;
            if (themeParam !== null) {
              if (themeParam !== 'xianxia' && themeParam !== 'classic') {
                throw new HttpValidationError('theme must be xianxia or classic');
              }
              reviewTheme = themeParam;
            }
            if (spoilersParam !== null && spoilersParam !== 'true' && spoilersParam !== 'false') {
              throw new HttpValidationError('spoilers must be true or false');
            }
            if (!intelligenceService) {
              await gameService.getSnapshot(decodedGameId);
              sendJson(res, 200, {
                gameId: decodedGameId,
                status: 'idle',
                job: null,
                review: null,
                candidates: [],
                perceptionDelta: null,
                staleReason: 'Requires SQLite storage (DAO_OF_GO_STORAGE=sqlite)',
              });
              return;
            }
            sendJson(
              res,
              200,
              await intelligenceService.getGameReviewStatus(decodedGameId, {
                ...(reviewTheme !== undefined ? { theme: reviewTheme } : {}),
                ...(spoilersParam !== null ? { spoilersEnabled: spoilersParam === 'true' } : {}),
              }),
            );
            return;
          }
          if (segments.length === 6 && segments[5] === 'retry') {
            if (method !== 'POST') {
              sendJson(res, 405, { error: 'Method not allowed' });
              return;
            }
            if (!intelligenceService) {
              sendJson(res, 400, {
                error: 'Post-game review requires SQLite storage (DAO_OF_GO_STORAGE=sqlite)',
                code: 'IntelligenceNotConfigured',
              } satisfies ApiErrorResponse);
              return;
            }
            try {
              sendJson(res, 200, await intelligenceService.retryGameReview(decodedGameId));
            } catch (err) {
              if (err instanceof GameNotFoundError) throw err;
              throw new HttpValidationError(err instanceof Error ? err.message : 'Cannot retry review');
            }
            return;
          }
        }

        if (segments.length === 3 && segments[0] === 'api' && segments[1] === 'journal') {
          let entryId: string;
          try {
            entryId = decodeURIComponent(segments[2]!);
          } catch {
            throw new HttpValidationError('Malformed entryId path segment');
          }
          if (!intelligenceService) {
            sendJson(res, 400, {
              error: 'Comprehension journal requires SQLite storage (DAO_OF_GO_STORAGE=sqlite)',
              code: 'IntelligenceNotConfigured',
            } satisfies ApiErrorResponse);
            return;
          }
          if (method === 'PATCH') {
            const body = (await readJsonBody(req)) as UpdateJournalEntryRequest;
            if (
              body.playerNote !== undefined &&
              (typeof body.playerNote !== 'string' || !body.playerNote.trim() || body.playerNote.length > 7000)
            ) {
              throw new HttpValidationError('playerNote must be a non-empty string <= 7000 chars');
            }
            if (
              body.mentorReflection !== undefined &&
              body.mentorReflection !== null &&
              (typeof body.mentorReflection !== 'string' || body.mentorReflection.length > 4000)
            ) {
              throw new HttpValidationError('mentorReflection must be a string <= 4000 chars or null');
            }
            if (
              body.conceptTags !== undefined &&
              (!Array.isArray(body.conceptTags) ||
                body.conceptTags.length > 10 ||
                body.conceptTags.some((t) => typeof t !== 'string' || !t.trim() || t.length > 100))
            ) {
              throw new HttpValidationError('conceptTags must be an array of up to 10 short non-empty strings');
            }
            if (body.confirmedByPlayer !== undefined && typeof body.confirmedByPlayer !== 'boolean') {
              throw new HttpValidationError('confirmedByPlayer must be a boolean');
            }
            try {
              const entry = await intelligenceService.updateJournalEntry(entryId, body);
              sendJson(res, 200, { entry });
            } catch (err) {
              if (err instanceof Error && err.message.includes('not found')) {
                sendJson(res, 404, { error: err.message, code: 'JournalEntryNotFound' });
                return;
              }
              throw err;
            }
            return;
          }
          if (method === 'DELETE') {
            const deleted = await intelligenceService.deleteJournalEntry(entryId);
            if (!deleted) {
              sendJson(res, 404, { error: `Journal entry "${entryId}" not found`, code: 'JournalEntryNotFound' });
              return;
            }
            sendJson(res, 200, { deleted: true, entryId });
            return;
          }
          sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }

        if (segments.length === 3 && segments[0] === 'api' && segments[1] === 'games') {
          let decodedGameId: string;
          try {
            decodedGameId = decodeURIComponent(segments[2]!);
          } catch {
            throw new HttpValidationError('Malformed gameId path segment');
          }
          targetGameId = decodedGameId;
          if (method !== 'DELETE') {
            sendJson(res, 405, { error: 'Method not allowed' });
            return;
          }
          await gameService.deleteGame(decodedGameId);
          sendJson(res, 200, { deleted: true, gameId: decodedGameId } satisfies DeleteGameResponse);
          return;
        }

        if (segments.length === 4 && segments[0] === 'api' && segments[1] === 'games') {
          let decodedGameId: string;
          try {
            decodedGameId = decodeURIComponent(segments[2]!);
          } catch {
            throw new HttpValidationError('Malformed gameId path segment');
          }
          targetGameId = decodedGameId;
          const action = segments[3]!;

          if (action === 'snapshot') {
            if (method !== 'GET') {
              sendJson(res, 405, { error: 'Method not allowed' });
              return;
            }
            const snapshot = await gameService.getSnapshot(decodedGameId);
            sendJson(res, 200, { snapshot } satisfies SnapshotResponse);
            return;
          }

          if (action === 'turns') {
            if (method !== 'POST') {
              sendJson(res, 405, { error: 'Method not allowed' });
              return;
            }
            const body = (await readJsonBody(req)) as unknown as PlayTurnRequest;
            const result = await gameService.playTurn(decodedGameId, body);
            sendJson(res, 200, result);
            return;
          }

          if (action === 'ask') {
            if (method !== 'POST') {
              sendJson(res, 405, { error: 'Method not allowed' });
              return;
            }
            const body = (await readJsonBody(req)) as unknown as AskQuestionRequest;
            const result = await gameService.askQuestion(decodedGameId, body);
            sendJson(res, 200, result);
            return;
          }

          if (action === 'undo') {
            if (method !== 'POST') {
              sendJson(res, 405, { error: 'Method not allowed' });
              return;
            }
            const body = (await readJsonBody(req)) as unknown as UndoTurnRequest;
            const snapshot = await gameService.undoTurn(decodedGameId, body);
            sendJson(res, 200, { snapshot } satisfies SnapshotResponse);
            return;
          }

          if (action === 'scoring') {
            if (method !== 'POST') {
              sendJson(res, 405, { error: 'Method not allowed' });
              return;
            }
            const body = (await readJsonBody(req)) as unknown as ScoringRequest;
            const result = await gameService.handleScoring(decodedGameId, body);
            sendJson(res, 200, result);
            return;
          }

          if (action === 'settings') {
            if (method !== 'PATCH') {
              sendJson(res, 405, { error: 'Method not allowed' });
              return;
            }
            const body = (await readJsonBody(req)) as unknown as UpdateSettingsRequest;
            const snapshot = await gameService.updateSettings(decodedGameId, body);
            sendJson(res, 200, { snapshot } satisfies SnapshotResponse);
            return;
          }

          if (action === 'sgf') {
            if (method !== 'GET') {
              sendJson(res, 405, { error: 'Method not allowed' });
              return;
            }
            const sgf = await gameService.exportSgf(decodedGameId);
            const safeFilename = decodedGameId.replace(/[^a-zA-Z0-9_-]/g, '_');
            res.writeHead(200, {
              'Content-Type': 'application/x-go-sgf; charset=utf-8',
              'Content-Disposition': `attachment; filename="${safeFilename}.sgf"`,
              'Cache-Control': 'no-store',
            });
            res.end(sgf);
            return;
          }

          if (action === 'events') {
            if (method !== 'GET') {
              sendJson(res, 405, { error: 'Method not allowed' });
              return;
            }
            const currentGame = await gameService.loadGameForStream(decodedGameId);
            const snapshot = gameService.buildSnapshot(currentGame);
            sseHub.subscribe({
              gameId: decodedGameId,
              req,
              res,
              afterEventIdQuery: parsedUrl.searchParams.get('afterEventId'),
              storedLatestEventId: snapshot.latestEventId,
              currentGameRevision: snapshot.gameRevision,
              projectBufferedEvent: (ev) => gameService.projectBufferedSseEvent(ev, currentGame),
            });
            return;
          }
        }

        sendJson(res, 404, { error: 'Not found' });
      } catch (err) {
        if (res.headersSent) {
          res.end();
          return;
        }
        if (err instanceof PayloadTooLargeError) {
          sendJson(res, 413, { error: err.message, code: err.name }, true);
          return;
        }
        if (
          err instanceof InvalidJsonError ||
          err instanceof HttpValidationError ||
          err instanceof InvalidGameIdError ||
          err instanceof InvalidSseCursorError ||
          err instanceof AiShortlistPreconditionError
        ) {
          sendJson(res, 400, { error: err.message, code: err.name });
          return;
        }
        if (err instanceof GameNotFoundError) {
          sendJson(res, 404, { error: err.message, code: err.name });
          return;
        }
        if (
          err instanceof RevisionConflictError ||
          err instanceof SupersededAttemptError ||
          err instanceof IdempotencyMismatchError ||
          err instanceof InvalidTurnStateError
        ) {
          const snapshot = targetGameId
            ? await gameService.getSnapshotOrNull(targetGameId)
            : null;
          sendJson(res, 409, {
            error: err.message,
            code: err.name,
            snapshot,
          } satisfies ApiErrorResponse);
          return;
        }
        sendJson(res, 500, { error: 'Internal server error', code: 'InternalError' });
      }
    })();

    inFlightHandlers.add(task);
    void task.finally(() => {
      inFlightHandlers.delete(task);
    });
  });

  return {
    server,
    sseHub,
    gameService,
    listen(port = 8788, host = '127.0.0.1') {
      if (!isLoopbackHost(host)) {
        return Promise.reject(
          new Error(`Refusing non-loopback bind "${host}" (loopback-only trust boundary)`),
        );
      }
      if (!Number.isInteger(port) || port < 0 || port > 65535 || RESERVED_SERVER_PORTS.has(port)) {
        return Promise.reject(new Error(`Invalid or reserved server port: ${String(port)}`));
      }
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.removeListener('error', reject);
          const addr = server.address();
          if (!addr || typeof addr === 'string') {
            reject(new Error('Unexpected server address'));
            return;
          }
          resolve({ port: addr.port, host: addr.address });
        });
      });
    },
    async close() {
      closing = true;
      const closePromise = new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await Promise.race([
        Promise.allSettled(Array.from(inFlightHandlers)),
        new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
      ]);
      sseHub.closeAll();
      if (kataGo) {
        await kataGo.shutdown().catch(() => {});
      }
      server.closeAllConnections?.();
      await closePromise;
    },
  };
}
