import type {
  ApiErrorResponse, AskQuestionRequest, AskQuestionResponse, BackupStatusResponse, CreateGameRequest,
  GameListSummary, GameSnapshot, GamesListResponse, HarnessProbeResult, HealthResponse,
  PlayTurnRequest, PlayTurnResponse, ProbesListResponse, ProvidersListResponse,
  PublicRosterSummary, ScoringRequest, ScoringResponse, SnapshotResponse, ThemeMode,
  UndoTurnRequest, UpdateSettingsRequest, DeleteGameResponse,
} from '@dao-of-go/shared';

export interface ApiOptions {
  readonly baseUrl?: string;
  readonly signal?: AbortSignal;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly snapshot: GameSnapshot | null;

  constructor(message: string, status: number, code?: string, snapshot?: GameSnapshot | null) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.snapshot = snapshot ?? null;
  }
}

export function gameApiPath(gameId: string, action: string): string {
  return `/api/games/${encodeURIComponent(gameId)}/${action}`;
}

export function apiUrl(path: string, baseUrl = ''): string {
  return baseUrl.replace(/\/+$/, '') + path;
}

export async function apiRequest<T>(
  path: string, options?: ApiOptions, method = 'GET', body?: object,
): Promise<T> {
  const response = await fetch(apiUrl(path, options?.baseUrl), {
    method,
    credentials: 'same-origin',
    signal: options?.signal,
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const error: Partial<ApiErrorResponse> | null = await response.json().catch(() => null);
    throw new ApiClientError(
      error?.error ?? (response.statusText || `HTTP ${response.status}`),
      response.status, error?.code, error?.snapshot,
    );
  }
  return response.json() as Promise<T>;
}

const request = apiRequest;

export function fetchHealth(options?: ApiOptions): Promise<HealthResponse> {
  return request('/api/health', options);
}

export function fetchBackupStatus(options?: ApiOptions): Promise<BackupStatusResponse> {
  return request('/api/backup/status', options);
}

export function triggerBackupRun(options?: ApiOptions): Promise<BackupStatusResponse> {
  return request('/api/backup/run', options, 'POST');
}

export async function fetchGames(options?: ApiOptions): Promise<readonly GameListSummary[]> {
  return (await request<GamesListResponse>('/api/games', options)).games;
}

export function deleteGame(gameId: string, options?: ApiOptions): Promise<DeleteGameResponse> {
  return request<DeleteGameResponse>(`/api/games/${encodeURIComponent(gameId)}`, options, 'DELETE');
}

export async function createGame(req: CreateGameRequest, options?: ApiOptions): Promise<GameSnapshot> {
  return (await request<SnapshotResponse>('/api/games', options, 'POST', req)).snapshot;
}

export function fetchRoster(
  options?: ApiOptions & { theme?: ThemeMode; spoilersEnabled?: boolean },
): Promise<PublicRosterSummary> {
  const query = new URLSearchParams();
  if (options?.theme !== undefined) query.set('theme', options.theme);
  if (options?.spoilersEnabled !== undefined) query.set('spoilers', String(options.spoilersEnabled));
  return request(query.size ? `/api/roster?${query}` : '/api/roster', options);
}

export function fetchProviders(options?: ApiOptions): Promise<ProvidersListResponse> {
  return request('/api/providers', options);
}

export async function probeProviders(options?: ApiOptions): Promise<readonly HarnessProbeResult[]> {
  return (await request<ProbesListResponse>('/api/providers/probe', options, 'POST')).probes;
}

export async function fetchSnapshot(gameId: string, options?: ApiOptions): Promise<GameSnapshot> {
  return (await request<SnapshotResponse>(gameApiPath(gameId, 'snapshot'), options)).snapshot;
}

export function playTurn(gameId: string, req: PlayTurnRequest, options?: ApiOptions): Promise<PlayTurnResponse> {
  return request(gameApiPath(gameId, 'turns'), options, 'POST', req);
}

export function askQuestion(gameId: string, req: AskQuestionRequest, options?: ApiOptions): Promise<AskQuestionResponse> {
  return request(gameApiPath(gameId, 'ask'), options, 'POST', req);
}

export async function undoTurn(gameId: string, req: UndoTurnRequest, options?: ApiOptions): Promise<GameSnapshot> {
  return (await request<SnapshotResponse>(gameApiPath(gameId, 'undo'), options, 'POST', req)).snapshot;
}

export function postScoring(gameId: string, req: ScoringRequest, options?: ApiOptions): Promise<ScoringResponse> {
  return request(gameApiPath(gameId, 'scoring'), options, 'POST', req);
}

export async function updateSettings(gameId: string, req: UpdateSettingsRequest, options?: ApiOptions): Promise<GameSnapshot> {
  return (await request<SnapshotResponse>(gameApiPath(gameId, 'settings'), options, 'PATCH', req)).snapshot;
}

export function getSgfDownloadUrl(gameId: string, options?: ApiOptions): string {
  return apiUrl(gameApiPath(gameId, 'sgf'), options?.baseUrl);
}
