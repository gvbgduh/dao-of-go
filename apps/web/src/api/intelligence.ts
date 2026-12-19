import type {
  ComprehensionExerciseEvaluation,
  CreateJournalEntryRequest,
  GameReviewStatusResponse,
  GenerateExerciseRequest,
  IntelligenceOverviewResponse,
  JournalEntryRecord,
  JournalListResponse,
  PersonaMemoriesResponse,
  ProgressReviewRequest,
  ProgressReviewResponse,
  PublicComprehensionExercise,
  ThemeMode,
  UpdateJournalEntryRequest,
  UpdatePersonaMemoryRequest,
} from '@dao-of-go/shared';
import { apiRequest, type ApiOptions } from './client';

export function fetchIntelligenceOverview(
  options?: ApiOptions,
): Promise<IntelligenceOverviewResponse> {
  return apiRequest<IntelligenceOverviewResponse>('/api/intelligence/overview', options);
}

export function triggerReviewCatchUp(
  options?: ApiOptions,
): Promise<{ readonly enqueued: number }> {
  return apiRequest<{ readonly enqueued: number }>(
    '/api/intelligence/catch-up',
    options,
    'POST',
  );
}

export function fetchGameReviewStatus(
  gameId: string,
  params?: { readonly theme?: ThemeMode; readonly spoilersEnabled?: boolean },
  options?: ApiOptions,
): Promise<GameReviewStatusResponse> {
  const query = new URLSearchParams();
  if (params?.theme !== undefined) query.set('theme', params.theme);
  if (params?.spoilersEnabled !== undefined) query.set('spoilers', String(params.spoilersEnabled));
  const suffix = query.size > 0 ? `?${query}` : '';
  return apiRequest<GameReviewStatusResponse>(
    `/api/intelligence/games/${encodeURIComponent(gameId)}/review${suffix}`,
    options,
  );
}

export function retryGameReview(
  gameId: string,
  options?: ApiOptions,
): Promise<GameReviewStatusResponse> {
  return apiRequest<GameReviewStatusResponse>(
    `/api/intelligence/games/${encodeURIComponent(gameId)}/review/retry`,
    options,
    'POST',
  );
}

export function generateProgressReview(
  req: ProgressReviewRequest,
  options?: ApiOptions,
): Promise<ProgressReviewResponse> {
  return apiRequest<ProgressReviewResponse>('/api/intelligence/progress-review', options, 'POST', req);
}

export function fetchPersonaMemories(
  params: { readonly personaId: string; readonly theme: ThemeMode; readonly spoilersEnabled: boolean },
  options?: ApiOptions,
): Promise<PersonaMemoriesResponse> {
  const query = new URLSearchParams({
    personaId: params.personaId,
    theme: params.theme,
    spoilers: String(params.spoilersEnabled),
  });
  return apiRequest<PersonaMemoriesResponse>(`/api/intelligence/memories?${query}`, options);
}

export function updatePersonaMemory(
  personaId: string,
  req: UpdatePersonaMemoryRequest,
  options?: ApiOptions,
): Promise<PersonaMemoriesResponse> {
  return apiRequest<PersonaMemoriesResponse>(
    `/api/intelligence/memories/${encodeURIComponent(personaId)}`,
    options,
    'PATCH',
    req,
  );
}

export function generateComprehensionExercise(
  req: GenerateExerciseRequest,
  options?: ApiOptions,
): Promise<{ readonly exercise: PublicComprehensionExercise | null }> {
  return apiRequest<{ readonly exercise: PublicComprehensionExercise | null }>(
    '/api/intelligence/exercises/generate',
    options,
    'POST',
    req,
  );
}

export function evaluateComprehensionExercise(
  req: {
    readonly exerciseId: string;
    readonly selectedCoord?: string | null;
    readonly explanationText: string;
  },
  options?: ApiOptions,
): Promise<ComprehensionExerciseEvaluation> {
  return apiRequest<ComprehensionExerciseEvaluation>(
    '/api/intelligence/exercises/evaluate',
    options,
    'POST',
    req,
  );
}

export function fetchJournalEntries(
  params?: { readonly gameId?: string; readonly theme?: ThemeMode; readonly spoilersEnabled?: boolean },
  options?: ApiOptions,
): Promise<JournalListResponse> {
  const query = new URLSearchParams();
  if (params?.gameId) query.set('gameId', params.gameId);
  if (params?.theme) query.set('theme', params.theme);
  if (params?.spoilersEnabled !== undefined) query.set('spoilers', String(params.spoilersEnabled));
  const suffix = query.size > 0 ? `?${query}` : '';
  return apiRequest<JournalListResponse>(`/api/journal${suffix}`, options);
}

export function createJournalEntry(
  req: CreateJournalEntryRequest,
  options?: ApiOptions,
): Promise<{ readonly entry: JournalEntryRecord }> {
  return apiRequest<{ readonly entry: JournalEntryRecord }>('/api/journal', options, 'POST', req);
}

export function updateJournalEntry(
  entryId: string,
  req: UpdateJournalEntryRequest,
  options?: ApiOptions,
): Promise<{ readonly entry: JournalEntryRecord }> {
  return apiRequest<{ readonly entry: JournalEntryRecord }>(
    `/api/journal/${encodeURIComponent(entryId)}`,
    options,
    'PATCH',
    req,
  );
}

export function deleteJournalEntry(
  entryId: string,
  options?: ApiOptions,
): Promise<{ readonly deleted: boolean; readonly entryId: string }> {
  return apiRequest<{ readonly deleted: boolean; readonly entryId: string }>(
    `/api/journal/${encodeURIComponent(entryId)}`,
    options,
    'DELETE',
  );
}

export function dismissJournalCandidate(
  gameId: string,
  candidateId: string,
  options?: ApiOptions,
): Promise<{ readonly dismissed: true }> {
  return apiRequest<{ readonly dismissed: true }>(
    '/api/journal/candidates/dismiss',
    options,
    'POST',
    { gameId, candidateId },
  );
}
