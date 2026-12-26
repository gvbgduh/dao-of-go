import crypto from 'node:crypto';
import { gtpToVertex } from '@dao-of-go/go-core';
import type {
  AiProviderConfig,
  ArtifactRecord,
  AwardedExerciseEvidenceRecord,
  BackgroundJobRecord,
  CatchUpReviewsRequest,
  ComprehensionExercise,
  ComprehensionExerciseEvaluation,
  ConceptComprehensionPayload,
  ConceptEvidenceSnippet,
  ContextPackArtifactPayload,
  CreateJournalEntryRequest,
  CuratedRosterCatalog,
  EvaluateExerciseRequest,
  GameCoachingDigest,
  GameListSummary,
  GamePatternHighlight,
  GameReviewArtifactPayload,
  GameReviewStatus,
  GameReviewStatusResponse,
  GenerateExerciseRequest,
  GoConceptId,
  HumanSLProfile,
  IntelligenceOverviewResponse,
  JournalCandidateArtifactPayload,
  JournalCandidateItem,
  JournalEntryRecord,
  JournalListResponse,
  PerceptionDeltaArtifactPayload,
  PerceptionDeltaItem,
  PersonaMemoriesResponse,
  PersonaMemoryArtifactPayload,
  PostGameDiscussionSummary,
  ProgressReviewRequest,
  ProgressReviewResponse,
  ReflectionSyncStatus,
  StoredGame,
  TendencyArtifactPayload,
  ThemeMode,
  UpdateJournalEntryRequest,
  UpdatePersonaMemoryRequest,
} from '@dao-of-go/shared';
import { getPersonaById, GO_CONCEPT_RUBRIC } from '@dao-of-go/shared';
import {
  containsSpoilerOrLoreTerms,
  filterEligibleHistory,
  textContainsXianxiaTerms,
} from '../ai/fellow-daoists-bridge.js';
import type { AiOrchestrator } from '../ai/orchestrator.js';
import type { BackupService } from '../backup/backup-service.js';
import {
  ArtifactConcurrencyError,
  FencedCommitStaleError,
  type PublishArtifactInput,
  type SqliteGameRepository,
} from '../repository/sqlite-repository.js';
import { GameNotFoundError } from '../repository/types.js';
import {
  buildExercisePositionKey,
  evaluateComprehensionResponse,
  generateComprehensionExercise,
  reduceConceptComprehension,
} from './comprehension.js';
import {
  computeGameplayFingerprint,
  detectJournalSaveIntent,
  type ExplicitJournalRequest,
  EXTRACTOR_CLASSIFIER_VERSION,
  extractGameEvidence,
  type ExtractedTurnEvidence,
  inferConceptTagsFromText,
  isMoveSound,
  isPrivateHistorySharingAllowed,
  matchesExerciseGameplayFingerprint,
  projectClassicPersonaNames,
} from './deterministic-extractor.js';

function getGameplayObservedAt(game: StoredGame): string {
  let latest = game.createdAt;
  for (const turn of game.turns) {
    if (turn.createdAt && turn.createdAt > latest) {
      latest = turn.createdAt;
    }
  }
  return latest;
}

function getConceptTurnDifficulties(
  game: StoredGame,
  turnEvidences: readonly ExtractedTurnEvidence[],
  conceptId: GoConceptId,
): {
  readonly distinctDifficulties: readonly HumanSLProfile[];
  readonly unassistedDifficulties: readonly HumanSLProfile[];
} {
  const distinct = new Set<HumanSLProfile>();
  const unassisted = new Set<HumanSLProfile>();
  for (const t of turnEvidences) {
    if (!t.concepts.includes(conceptId)) continue;
    const rank = t.humanSLProfile ?? game.settings.humanSLProfile;
    distinct.add(rank);
    if (t.assisted === false && t.isEvaluated !== false) {
      unassisted.add(rank);
    }
  }
  return {
    distinctDifficulties: Array.from(distinct).sort(),
    unassistedDifficulties: Array.from(unassisted).sort(),
  };
}

function buildConceptSnippets(
  gameId: string,
  turnEvidences: readonly ExtractedTurnEvidence[],
  conceptId: GoConceptId,
): ConceptEvidenceSnippet[] {
  return turnEvidences
    .filter((t) => t.concepts.includes(conceptId))
    .slice(0, 3)
    .map((t) => {
      const evaluated = t.isEvaluated ?? (t.moveQuality !== null || t.scoreLoss !== null);
      return {
        gameId,
        moveNumber: t.moveNumber,
        coord: t.coord,
        assisted: t.assisted,
        evaluated,
        sound:
          evaluated &&
          (t.moveQuality === 'brilliant' ||
            t.moveQuality === 'good' ||
            ((t.scoreLoss ?? 99) <= 0.8 && t.moveQuality !== 'mistake' && t.moveQuality !== 'blunder')),
        kind: 'play' as const,
        note: t.tacticalSummary,
      };
    });
}
import {
  applyPersonaMemoryMutation,
  buildPersonaMemoryScopeKey,
  reducePersonaMemories,
} from './persona-memory.js';
import {
  assembleContextPackPayload,
  buildContextPack,
  buildLongitudinalProgressReview,
  buildTendencyArtifact,
  retrieveHistoricalContext,
} from './retrieval.js';

export const INTELLIGENCE_PROMPT_VERSION = 'm9-pipeline-v1';

function formatConceptLabel(conceptId: string): string {
  return GO_CONCEPT_RUBRIC.find((r) => r.id === conceptId)?.classicLabel ?? conceptId.replace(/_/g, ' ');
}

const GTP_COORD_TOKEN_RE = /\b([A-HJ-T](?:1[0-9]|[1-9]))\b/g;

export class ExerciseNotFoundError extends Error {
  constructor(exerciseId: string) {
    super(`Exercise "${exerciseId}" not found or expired; please generate a fresh exercise.`);
    this.name = 'ExerciseNotFoundError';
  }
}

export class ExerciseStaleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExerciseStaleError';
  }
}

export class JournalValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JournalValidationError';
  }
}

function safeJsonParse<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function hasOutOfBoundsCoordClaim(text: string, boardSize: 9 | 13 | 19): boolean {
  for (const match of text.matchAll(GTP_COORD_TOKEN_RE)) {
    const coord = match[1];
    if (!coord) continue;
    try {
      gtpToVertex(coord, boardSize);
    } catch {
      return true;
    }
  }
  return false;
}

interface IssuedExerciseRecord {
  readonly exercise: ComprehensionExercise;
  readonly sourceGameRev: number;
  readonly sourceGameplayFingerprint: string | null;
  awarded: boolean;
}

export interface IntelligenceServiceOptions {
  readonly repo: SqliteGameRepository;
  readonly catalog: CuratedRosterCatalog;
  readonly orchestrator?: AiOrchestrator;
  readonly backupService?: BackupService | null;
  readonly autoStartWorker?: boolean;
  readonly postGameAskDebounceMs?: number;
}

export class IntelligenceService {
  readonly repo: SqliteGameRepository;
  readonly catalog: CuratedRosterCatalog;
  readonly orchestrator?: AiOrchestrator;
  readonly backupService: BackupService | null;
  private readonly autoStartWorker: boolean;
  private readonly postGameAskDebounceMs: number;
  private readonly issuedExercises = new Map<string, IssuedExerciseRecord>();
  private readonly recentExerciseKeys: string[] = [];
  private drainPromise: Promise<void> | null = null;
  private nextWakeTimer: ReturnType<typeof setTimeout> | null = null;
  private rerunDrain = false;
  private closing = false;

  constructor(options: IntelligenceServiceOptions) {
    this.repo = options.repo;
    this.catalog = options.catalog;
    this.orchestrator = options.orchestrator;
    this.backupService = options.backupService ?? null;
    this.autoStartWorker = options.autoStartWorker ?? true;
    this.postGameAskDebounceMs = options.postGameAskDebounceMs ?? 30_000;
  }

  async close(): Promise<void> {
    this.closing = true;
    if (this.nextWakeTimer) {
      clearTimeout(this.nextWakeTimer);
      this.nextWakeTimer = null;
    }
    while (this.drainPromise) {
      await this.drainPromise.catch(() => {});
    }
  }

  wakeWorker(): void {
    if (this.autoStartWorker && !this.closing) {
      this.scheduleDrain();
    }
  }

  async enqueuePostGameReview(
    gameId: string,
    gameRevision: number,
    trigger = 'game_finalized',
    options?: {
      readonly runAfter?: string;
      readonly idempotencyKeySuffix?: string;
      readonly payloadExtra?: Record<string, unknown>;
    },
  ): Promise<BackgroundJobRecord> {
    const { job } = await this.enqueuePostGameReviewWithResult(gameId, gameRevision, trigger, options);
    return job;
  }

  private async enqueuePostGameReviewWithResult(
    gameId: string,
    gameRevision: number,
    trigger = 'game_finalized',
    options?: {
      readonly runAfter?: string;
      readonly idempotencyKeySuffix?: string;
      readonly payloadExtra?: Record<string, unknown>;
    },
  ): Promise<{ readonly job: BackgroundJobRecord; readonly created: boolean }> {
    const keySuffix = options?.idempotencyKeySuffix ? `:${options.idempotencyKeySuffix}` : '';
    const res = await this.repo.enqueueJob({
      idempotencyKey: `post_game_review:${gameId}:${gameRevision}${keySuffix}`,
      kind: 'post_game_review',
      gameId,
      gameRev: gameRevision,
      maxAttempts: 3,
      ...(options?.runAfter ? { runAfter: options.runAfter } : {}),
      payload: JSON.stringify({ trigger, ...(options?.payloadExtra ?? {}) }),
    });
    if (res.created && this.autoStartWorker && !this.closing) {
      this.scheduleDrain();
    }
    return res;
  }

  async schedulePostGameDiscussionRefresh(
    gameId: string,
    gameRevision: number,
    options?: { readonly hasSubstantiveReflection?: boolean },
  ): Promise<BackgroundJobRecord> {
    const runAfter =
      this.postGameAskDebounceMs > 0
        ? new Date(Date.now() + this.postGameAskDebounceMs).toISOString()
        : undefined;
    const res = await this.repo.supersedeAndEnqueuePostGameReview({
      gameId,
      gameRev: gameRevision,
      idempotencyKey: `post_game_review:${gameId}:${gameRevision}`,
      runAfter,
      maxAttempts: 3,
      payload: JSON.stringify({
        trigger: 'post_game_ask',
        hasSubstantiveReflection: options?.hasSubstantiveReflection ?? true,
      }),
    });
    if (this.autoStartWorker && !this.closing) {
      this.scheduleDrain();
    }
    return res.job;
  }

  async retryGameReview(gameId: string): Promise<GameReviewStatusResponse> {
    const game = await this.repo.loadGame(gameId);
    if (game.phase !== 'finished') {
      throw new Error(`Game "${gameId}" is in phase "${game.phase}", not finished`);
    }
    const existingJob = await this.repo.getLatestJobForGame(gameId, 'post_game_review');
    if (
      existingJob &&
      (existingJob.status === 'failed' || existingJob.status === 'cancelled') &&
      existingJob.gameRev === game.gameRevision
    ) {
      try {
        await this.repo.requeueJob(existingJob.jobId, {
          expectedStatuses: ['failed', 'cancelled'],
          expectedGameRev: game.gameRevision,
        });
        if (this.autoStartWorker && !this.closing) {
          this.scheduleDrain();
        }
      } catch {
        await this.enqueuePostGameReview(gameId, game.gameRevision, 'manual_retry');
      }
    } else {
      await this.enqueuePostGameReview(gameId, game.gameRevision, 'manual_retry');
    }
    return this.getGameReviewStatus(gameId);
  }

  private async isReviewCompleteForGame(gameId: string, gameRevision: number): Promise<boolean> {
    const scopeKey = `game:${gameId}`;
    const [reviewHead, deltaHead] = await Promise.all([
      this.repo.getArtifactHead('game_review', scopeKey),
      this.repo.getArtifactHead('perception_delta', scopeKey),
    ]);
    if (!reviewHead || !deltaHead) return false;
    const [reviewArt, deltaArt] = await Promise.all([
      this.repo.getArtifact(reviewHead.artifactId),
      this.repo.getArtifact(deltaHead.artifactId),
    ]);
    return (
      reviewArt !== null &&
      deltaArt !== null &&
      reviewArt.gameRev === gameRevision &&
      deltaArt.gameRev === gameRevision
    );
  }

  async catchUpStaleReviews(options?: CatchUpReviewsRequest): Promise<number> {
    if (this.closing) return 0;
    const maxGames = options?.maxGames ?? 2;
    const refreshOutdatedExtractors = options?.refreshOutdatedExtractors === true;
    const preserveLlmSummaries = options?.preserveLlmSummaries === true;
    const games = await this.repo.listGames();
    let enqueued = 0;

    for (const summary of games) {
      if (enqueued >= maxGames) break;
      if (summary.phase !== 'finished') continue;

      const isComplete = await this.isReviewCompleteForGame(summary.gameId, summary.gameRevision);
      let needsExtractorRefresh = false;
      if (isComplete && refreshOutdatedExtractors) {
        const revHead = await this.repo.getArtifactHead('game_review', `game:${summary.gameId}`);
        const revArt = revHead ? await this.repo.getArtifact(revHead.artifactId) : null;
        const revPayload = revArt ? safeJsonParse<GameReviewArtifactPayload>(revArt.payload) : null;
        if (!revPayload?.coachingDigest || !revPayload.notablePatterns) {
          needsExtractorRefresh = true;
        } else {
          const fullGame = await this.repo.loadGame(summary.gameId).catch(() => null);
          if (fullGame && fullGame.phase === 'finished') {
            needsExtractorRefresh =
              revPayload.gameplayFingerprint !== computeGameplayFingerprint(fullGame);
          }
        }
      }

      if (isComplete && !needsExtractorRefresh) continue;

      const latestJob = await this.repo.getLatestJobForGame(summary.gameId, 'post_game_review');
      if (
        latestJob &&
        latestJob.gameRev === summary.gameRevision &&
        (latestJob.status === 'pending' ||
          latestJob.status === 'running' ||
          (!needsExtractorRefresh && latestJob.status === 'failed') ||
          (needsExtractorRefresh &&
            (latestJob.status === 'failed' || latestJob.status === 'cancelled') &&
            latestJob.idempotencyKey.endsWith(`:${EXTRACTOR_CLASSIFIER_VERSION}`)))
      ) {
        continue;
      }

      if (
        !needsExtractorRefresh &&
        latestJob &&
        latestJob.gameRev === summary.gameRevision &&
        latestJob.status === 'cancelled'
      ) {
        await this.repo.requeueJob(latestJob.jobId, {
          expectedStatuses: ['cancelled'],
          expectedGameRev: summary.gameRevision,
        });
        if (this.autoStartWorker && !this.closing) {
          this.scheduleDrain();
        }
        enqueued += 1;
        continue;
      }

      const enqueueRes = await this.enqueuePostGameReviewWithResult(
        summary.gameId,
        summary.gameRevision,
        needsExtractorRefresh ? 'extractor_refresh' : 'catch_up',
        needsExtractorRefresh
          ? {
              idempotencyKeySuffix: EXTRACTOR_CLASSIFIER_VERSION,
              payloadExtra: {
                refreshOutdatedExtractors: true,
                preserveLlmSummaries,
              },
            }
          : preserveLlmSummaries
            ? { payloadExtra: { preserveLlmSummaries: true } }
            : undefined,
      );
      if (enqueueRes.created) {
        enqueued += 1;
      }
    }

    // Wake worker even if pre-existing persisted pending/expired jobs need draining.
    this.wakeWorker();
    return enqueued;
  }

  async handleGameInvalidation(
    gameId: string,
    reason: 'undo' | 'deleted',
  ): Promise<void> {
    await this.repo.cancelJobsForGame(gameId, `Invalidated by game ${reason}`);
    if (reason === 'deleted') {
      await this.repo.deleteArtifactHeadsByScope(`game:${gameId}`);
    }
    const dependentArtifacts = await this.repo.listArtifactsDependingOnGame(gameId);
    if (dependentArtifacts.length === 0) return;

    await this.reconcileDerivedHeadsAfterInvalidation(gameId, reason);
  }

  private async reconcileDerivedHeadsAfterInvalidation(
    invalidatedGameId: string,
    reason: 'undo' | 'deleted',
  ): Promise<void> {
    const allGames = await this.repo.listGames();
    const activeFinished = allGames.filter(
      (g) => g.phase === 'finished' && g.gameId !== invalidatedGameId,
    );
    const activeSummaryById = new Map(activeFinished.map((g) => [g.gameId, g]));

    const activeReviews: GameReviewArtifactPayload[] = [];
    for (const summary of activeFinished) {
      const head = await this.repo.getArtifactHead('game_review', `game:${summary.gameId}`);
      if (!head) continue;
      const art = await this.repo.getArtifact(head.artifactId);
      const parsed = art ? safeJsonParse<GameReviewArtifactPayload>(art.payload) : null;
      if (!parsed || !art) continue;
      if (art.gameRev === summary.gameRevision) {
        activeReviews.push(parsed);
      } else if (parsed.gameplayFingerprint) {
        const fullGame = await this.repo.loadGame(summary.gameId).catch(() => null);
        if (
          fullGame &&
          fullGame.phase === 'finished' &&
          computeGameplayFingerprint(fullGame) === parsed.gameplayFingerprint
        ) {
          activeReviews.push(parsed);
        }
      }
    }

    const prevTendencyHead = await this.repo.getArtifactHead('tendency', 'global');
    const prevTendencyArt = prevTendencyHead
      ? await this.repo.getArtifact(prevTendencyHead.artifactId)
      : null;
    const prevTendency = prevTendencyArt
      ? safeJsonParse<TendencyArtifactPayload>(prevTendencyArt.payload)
      : null;

    if (prevTendency && prevTendency.gameIds.includes(invalidatedGameId)) {
      const recomputed = buildTendencyArtifact(activeReviews, null);
      await this.repo.publishArtifact({
        category: 'tendency',
        scopeKey: 'global',
        confidence: activeReviews.length >= 3 ? 0.85 : 0.45,
        coverage: activeReviews.length >= 3 ? 'solid' : 'sparse',
        modelMeta: INTELLIGENCE_PROMPT_VERSION,
        theme: 'classic',
        spoilerEligible: false,
        summary: `Reconciled after ${reason} of ${invalidatedGameId}: ${recomputed.payload.narrativeSummary}`,
        payload: JSON.stringify({
          ...recomputed.payload,
          whyChanged: `Reconciled global tendencies after ${reason} of game ${invalidatedGameId}`,
        }),
        dependencies: activeReviews.map((r) => ({
          sourceGameId: r.gameId,
          sourceGameRev: r.gameRevision,
        })),
      });
    }

    // Reconcile concept heads across surviving finished games AND surviving awarded exercise evidence.
    const conceptHeads = await this.repo.listArtifactHeads({ category: 'concept' });
    const loadedActiveGames = await Promise.all(
      activeFinished.map((s) => this.repo.loadGame(s.gameId).catch(() => null)),
    );
    const validGames = loadedActiveGames
      .filter(
        (g): g is StoredGame =>
          g !== null &&
          g.phase === 'finished' &&
          activeSummaryById.get(g.gameId)?.gameRevision === g.gameRevision,
      )
      .sort(
        (a, b) =>
          getGameplayObservedAt(a).localeCompare(getGameplayObservedAt(b)) ||
          a.gameId.localeCompare(b.gameId),
      );
    const validGameById = new Map(validGames.map((g) => [g.gameId, g]));

    for (const initialHead of conceptHeads) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const head =
          attempt === 0
            ? initialHead
            : await this.repo.getArtifactHead('concept', initialHead.scopeKey);
        if (!head) break;
        const deps = await this.repo.getArtifactDependencies(head.artifactId);
        const prevArt = await this.repo.getArtifact(head.artifactId);
        const prevPayload = prevArt
          ? safeJsonParse<ConceptComprehensionPayload>(prevArt.payload)
          : null;
        const survivingExercises = (prevPayload?.awardedExercises ?? [])
          .filter((ex) => {
            if (ex.sourceGameId === invalidatedGameId) return false;
            if (ex.sourceGameId.startsWith('novel:')) return true;
            const sg = validGameById.get(ex.sourceGameId);
            if (!sg) return false;
            return ex.sourceGameplayFingerprint
              ? matchesExerciseGameplayFingerprint(sg, ex.sourceGameplayFingerprint)
              : sg.gameRevision === ex.sourceGameRev;
          })
          .map((ex) => {
            const sg = validGameById.get(ex.sourceGameId);
            return sg && ex.sourceGameplayFingerprint
              ? { ...ex, sourceGameplayFingerprint: computeGameplayFingerprint(sg) }
              : ex;
          });
        const dependedOnInvalidated =
          deps.some((d) => d.sourceGameId === invalidatedGameId) ||
          (prevPayload?.awardedExercises ?? []).some((e) => e.sourceGameId === invalidatedGameId);

        if (!dependedOnInvalidated) break;

      const conceptId = head.scopeKey.replace(/^concept:/, '');
      let accum: ConceptComprehensionPayload | null = null;
      const newDeps: Array<{ sourceGameId: string; sourceGameRev: number }> = [];
      for (const g of validGames) {
        const extracted = extractGameEvidence(g, this.catalog);
        const obs = extracted.conceptObservations.find((o) => o.conceptId === conceptId);
        if (!obs) continue;
        const snippets = buildConceptSnippets(g.gameId, extracted.turnEvidences, obs.conceptId);
        const turnDiffs = getConceptTurnDifficulties(g, extracted.turnEvidences, obs.conceptId);
        accum = reduceConceptComprehension(accum, {
          gameId: g.gameId,
          observation: obs,
          evidenceSnippets: snippets,
          distinctDifficulties: turnDiffs.distinctDifficulties,
          unassistedDifficulties: turnDiffs.unassistedDifficulties,
          observedAt: getGameplayObservedAt(g),
        }).next;
        newDeps.push({ sourceGameId: g.gameId, sourceGameRev: g.gameRevision });
      }

      for (const ex of survivingExercises) {
        accum = reduceConceptComprehension(accum, {
          gameId: ex.sourceGameId,
          observation: {
            conceptId: prevPayload?.conceptId ?? (conceptId as ConceptComprehensionPayload['conceptId']),
            observations: 0,
            soundCount: 0,
            slipCount: 0,
            unassistedObservations: 0,
            unassistedSoundCount: 0,
            assistedObservations: 0,
            assistedSoundCount: 0,
            exampleMoveNumbers: [ex.snippet.moveNumber],
          },
          evidenceSnippets: [ex.snippet],
          explanationEvidenceDelta: ex.awardedType === 'explanation' ? 1 : 0,
          transferEvidenceDelta: ex.awardedType === 'transfer' ? 1 : 0,
          contextualEvidenceDelta: ex.awardedType === 'contextual_mastery' ? 1 : 0,
          awardedExerciseRecord: ex,
        }).next;
        if (!ex.sourceGameId.startsWith('novel:')) {
          newDeps.push({ sourceGameId: ex.sourceGameId, sourceGameRev: ex.sourceGameRev });
        }
      }

        try {
          if (accum) {
            await this.repo.publishArtifact({
              category: 'concept',
              scopeKey: head.scopeKey,
              confidence: accum.confidence,
              coverage: accum.coverage,
              modelMeta: INTELLIGENCE_PROMPT_VERSION,
              theme: 'classic',
              spoilerEligible: false,
              summary: `Reconciled ${formatConceptLabel(conceptId)} after match ${reason}: stage=${accum.stage}`,
              payload: JSON.stringify({
                ...accum,
                whyChanged: `Reconciled ${formatConceptLabel(conceptId)} after match ${reason}`,
              }),
              dependencies: newDeps,
              expectedHeadVersion: head.version,
            });
          } else {
            await this.repo.publishArtifact({
              category: 'concept',
              scopeKey: head.scopeKey,
              confidence: 0,
              coverage: 'sparse',
              modelMeta: INTELLIGENCE_PROMPT_VERSION,
              theme: 'classic',
              spoilerEligible: false,
              summary: `Reset ${conceptId} after ${reason} of ${invalidatedGameId}`,
              payload: JSON.stringify({
                conceptId,
                stage: 'recognition',
                previousStage: null,
                confidence: 0,
                coverage: 'sparse',
                assistedSamples: 0,
                unassistedSamples: 0,
                unknownRecSamples: 0,
                unassistedSoundRate: null,
                assistedSoundRate: null,
                distinctGameIds: [],
                explanationEvidenceCount: 0,
                transferEvidenceCount: 0,
                contextualEvidenceCount: 0,
                qualitativeSummary:
                  'Not yet observed in reviewed games — try Practice to explore this concept.',
                recentEvidence: [],
                whyChanged: `Cleared invalidated evidence from game ${invalidatedGameId}`,
              }),
              dependencies: [],
              expectedHeadVersion: head.version,
            });
          }
          break;
        } catch (err) {
          if (err instanceof ArtifactConcurrencyError && attempt < 2) {
            continue;
          }
          throw err;
        }
      }
    }

    // Reconcile persona_memory heads that depended on the invalidated game by stripping its memories.
    const memHeads = await this.repo.listArtifactHeads({ category: 'persona_memory' });
    for (const initialHead of memHeads) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const head =
          attempt === 0
            ? initialHead
            : await this.repo.getArtifactHead('persona_memory', initialHead.scopeKey);
        if (!head) break;
        const deps = await this.repo.getArtifactDependencies(head.artifactId);
        if (!deps.some((d) => d.sourceGameId === invalidatedGameId)) break;
        const art = await this.repo.getArtifact(head.artifactId);
        const prevMem = art ? safeJsonParse<PersonaMemoryArtifactPayload>(art.payload) : null;
        if (!prevMem) break;
        const proceduralPersona = await this.lookupProceduralPersona(prevMem.personaId);
        const displayName = this.resolvePersonaDisplayName(
          prevMem.personaId,
          prevMem.theme,
          proceduralPersona,
        );
        const filteredMemories = prevMem.memories.filter(
          (m) => m.sourceGameId !== invalidatedGameId,
        );
        const activeIds = new Set(
          filteredMemories.filter((m) => !m.suppressed).map((m) => m.memoryId),
        );
        const lastSurfacedMemoryIds = prevMem.lastSurfacedMemoryIds.filter((id) =>
          activeIds.has(id),
        );
        const relationshipSummary =
          filteredMemories.length === 0 || activeIds.size === 0
            ? `No active memories recorded with ${displayName} yet.`
            : `${activeIds.size} grounded memory item${activeIds.size === 1 ? '' : 's'} with ${displayName} retained.`;
        try {
          await this.repo.publishArtifact({
            category: 'persona_memory',
            scopeKey: head.scopeKey,
            theme: prevMem.theme,
            spoilerEligible: prevMem.spoilerEligible,
            modelMeta: INTELLIGENCE_PROMPT_VERSION,
            summary: `Reconciled memories for ${displayName} after match ${reason}`,
            payload: JSON.stringify({
              ...prevMem,
              memories: filteredMemories,
              lastSurfacedMemoryIds,
              relationshipSummary,
            }),
            dependencies: deps.filter((d) => d.sourceGameId !== invalidatedGameId),
            expectedHeadVersion: head.version,
          });
          break;
        } catch (err) {
          if (err instanceof ArtifactConcurrencyError && attempt < 4) {
            continue;
          }
          // Do not abort remaining heads or context_pack refreshes on transient contention.
          break;
        }
      }
    }

    // Refresh any context_pack heads that referenced the invalidated game OR whose dependencies need update.
    await this.refreshAllContextPacks(invalidatedGameId, reason);
  }

  private async refreshAllContextPacks(
    invalidatedGameId?: string,
    reason?: 'undo' | 'deleted' | 'journal_updated',
  ): Promise<void> {
    const packHeads = await this.repo.listArtifactHeads({ category: 'context_pack' });
    for (const head of packHeads) {
      const deps = await this.repo.getArtifactDependencies(head.artifactId);
      if (invalidatedGameId && reason !== 'journal_updated') {
        const hasDep = deps.some((d) => d.sourceGameId === invalidatedGameId);
        const packArtPre = await this.repo.getArtifact(head.artifactId);
        const prevPackPre = packArtPre
          ? safeJsonParse<ContextPackArtifactPayload>(packArtPre.payload)
          : null;
        if (!hasDep && !prevPackPre?.generatedFromGameIds.includes(invalidatedGameId)) continue;
      }
      const art = await this.repo.getArtifact(head.artifactId);
      const prevPack = art ? safeJsonParse<ContextPackArtifactPayload>(art.payload) : null;
      if (!prevPack) continue;
      const rebuilt = await buildContextPack({
        repo: this.repo,
        personaId: prevPack.personaId,
        theme: prevPack.theme,
        spoilersEnabled: prevPack.spoilerEligible,
      });
      const nextDeps = invalidatedGameId
        ? deps.filter((d) => d.sourceGameId !== invalidatedGameId)
        : deps;
      await this.repo.publishArtifact({
        category: 'context_pack',
        scopeKey: head.scopeKey,
        theme: prevPack.theme,
        spoilerEligible: prevPack.spoilerEligible,
        modelMeta: INTELLIGENCE_PROMPT_VERSION,
        summary: `Refreshed context pack for ${prevPack.personaId}${reason ? ` (${reason})` : ''}`,
        payload: JSON.stringify(rebuilt),
        dependencies: nextDeps.map((d) => ({
          sourceGameId: d.sourceGameId,
          sourceGameRev: d.sourceGameRev,
          sourceArtifactId: d.sourceArtifactId,
        })),
      });
    }
  }

  private async scheduleNextWakeup(): Promise<void> {
    if (this.closing || !this.autoStartWorker) return;
    if (this.nextWakeTimer) {
      clearTimeout(this.nextWakeTimer);
      this.nextWakeTimer = null;
    }
    const earliestIso = await this.repo.getEarliestRunnableOrExpiredJobIso('post_game_review').catch(() => null);
    if (!earliestIso || this.closing) return;
    const delayMs = Math.max(50, Math.min(300_000, Date.parse(earliestIso) - Date.now() + 50));
    this.nextWakeTimer = setTimeout(() => {
      this.nextWakeTimer = null;
      this.scheduleDrain();
    }, delayMs);
    this.nextWakeTimer.unref();
  }

  private scheduleDrain(): void {
    if (this.closing) return;
    if (this.nextWakeTimer) {
      clearTimeout(this.nextWakeTimer);
      this.nextWakeTimer = null;
    }
    if (this.drainPromise) {
      this.rerunDrain = true;
      return;
    }
    this.drainPromise = (async () => {
      try {
        do {
          this.rerunDrain = false;
          const processed = await this.processAllPendingJobs(8);
          if (processed >= 8 && !this.closing) {
            this.rerunDrain = true;
          }
        } while (this.rerunDrain && !this.closing);
      } catch (err) {
        console.warn('[dao-of-go] Intelligence worker error:', err);
      } finally {
        this.drainPromise = null;
        if (!this.closing && this.autoStartWorker) {
          void this.scheduleNextWakeup();
        }
      }
    })();
  }

  async processAllPendingJobs(maxJobs = 10): Promise<number> {
    let processed = 0;
    for (let i = 0; i < maxJobs; i += 1) {
      if (this.closing) break;
      const didRun = await this.processNextJob();
      if (!didRun) break;
      processed += 1;
    }
    return processed;
  }

  async processNextJob(options?: {
    readonly nowIso?: string;
    readonly leaseDurationMs?: number;
  }): Promise<boolean> {
    const leaseDurationMs = options?.leaseDurationMs ?? 60_000;
    const job = await this.repo.leaseNextJob({
      kinds: ['post_game_review'],
      nowIso: options?.nowIso,
      leaseDurationMs,
    });
    if (!job) return false;

    const renewIntervalMs = Math.max(1_000, Math.floor(leaseDurationMs / 3));
    const renewTimer =
      options?.nowIso === undefined
        ? setInterval(() => {
            void this.repo
              .renewJobLease(job.jobId, job.leaseToken, leaseDurationMs)
              .catch(() => {});
          }, renewIntervalMs)
        : null;
    renewTimer?.unref();

    const jobMeta = safeJsonParse<{
      readonly refreshOutdatedExtractors?: boolean;
      readonly preserveLlmSummaries?: boolean;
    }>(job.payload);
    try {
      const committed = await this.runPostGameReviewJob(
        job.jobId,
        job.leaseToken,
        job.gameId,
        job.gameRev,
        options?.nowIso,
        {
          refreshOutdatedExtractors: jobMeta?.refreshOutdatedExtractors === true,
          preserveLlmSummaries: jobMeta?.preserveLlmSummaries === true,
        },
      );
      if (!committed) {
        await this.repo.completeJob(job.jobId, {
          leaseToken: job.leaseToken,
          nowIso: options?.nowIso,
        });
      }
      if (committed) {
        this.backupService?.scheduleBackup('intelligence_updated');
      }
      return true;
    } catch (err) {
      if (err instanceof FencedCommitStaleError) {
        return true;
      }
      const msg = err instanceof Error ? err.message : String(err);
      const retryDelayMs = Math.min(300_000, 5_000 * 2 ** Math.max(0, job.attempts - 1));
      await this.repo
        .failJob(job.jobId, msg, {
          leaseToken: job.leaseToken,
          nowIso: options?.nowIso,
          retryDelayMs,
        })
        .catch(() => {});
      return true;
    } finally {
      if (renewTimer) clearInterval(renewTimer);
    }
  }

  private async runPostGameReviewJob(
    jobId: string,
    leaseToken: string,
    gameId: string | null,
    expectedRev: number | null,
    nowIso?: string,
    jobOptions?: {
      readonly refreshOutdatedExtractors?: boolean;
      readonly preserveLlmSummaries?: boolean;
    },
  ): Promise<boolean> {
    if (!gameId) throw new Error('post_game_review job missing gameId');
    const refreshOutdatedExtractors = jobOptions?.refreshOutdatedExtractors === true;
    const preserveLlmSummaries = jobOptions?.preserveLlmSummaries === true;

    let game: StoredGame;
    try {
      game = await this.repo.loadGame(gameId);
    } catch (err) {
      if (err instanceof GameNotFoundError) return false;
      throw err;
    }
    if (game.phase !== 'finished') return false;
    if (expectedRev !== null && game.gameRevision !== expectedRev) {
      throw new FencedCommitStaleError(
        `Job for game "${gameId}" targeted rev ${expectedRev}, current is ${game.gameRevision}`,
      );
    }

    const extracted = extractGameEvidence(game, this.catalog);
    const allowSpoilers =
      game.settings.theme === 'xianxia' && game.settings.spoilerSettings.spoilersEnabled === true;

    const reviewScopeKey = `game:${game.gameId}`;
    const [preReviewHead, preCandHead] = await Promise.all([
      this.repo.getArtifactHead('game_review', reviewScopeKey),
      this.repo.getArtifactHead('journal_candidate', reviewScopeKey),
    ]);
    const [preReviewArt, preCandArt] = await Promise.all([
      preReviewHead ? this.repo.getArtifact(preReviewHead.artifactId) : Promise.resolve(null),
      preCandHead ? this.repo.getArtifact(preCandHead.artifactId) : Promise.resolve(null),
    ]);
    const prevReviewPayload = preReviewArt
      ? safeJsonParse<GameReviewArtifactPayload>(preReviewArt.payload)
      : null;
    const prevCandPayload = preCandArt
      ? safeJsonParse<JournalCandidateArtifactPayload>(preCandArt.payload)
      : null;

    if (
      extracted.explicitJournalRequests.length > 0 &&
      (!prevReviewPayload || prevReviewPayload.notablePatterns === undefined)
    ) {
      await this.upsertExplicitJournalRequests(game.gameId, extracted.explicitJournalRequests).catch(() => {});
    }

    const isCompleteForRev = await this.isReviewCompleteForGame(game.gameId, game.gameRevision);
    const isExtractorCurrent = Boolean(
      prevReviewPayload?.coachingDigest &&
        prevReviewPayload.notablePatterns &&
        prevReviewPayload.gameplayFingerprint === extracted.gameplayFingerprint,
    );
    if (isCompleteForRev && (!refreshOutdatedExtractors || isExtractorCurrent)) {
      return false;
    }

    const sameGameplay = Boolean(
      prevReviewPayload?.gameplayFingerprint &&
        prevReviewPayload.gameplayFingerprint === extracted.gameplayFingerprint,
    );
    const prevReflKey = JSON.stringify(
      prevReviewPayload?.postGameDiscussion?.playerReflections.map((r) => r.askTurnId) ?? [],
    );
    const nextReflKey = JSON.stringify(
      extracted.postGameDiscussion?.playerReflections.map((r) => r.askTurnId) ?? [],
    );
    const hasNewReflections =
      nextReflKey !== prevReflKey &&
      (extracted.postGameDiscussion?.playerReflections.length ?? 0) > 0;
    const canPreservePriorProse = Boolean(
      preserveLlmSummaries &&
        prevReviewPayload &&
        preReviewArt &&
        prevReviewPayload.theme === game.settings.theme &&
        preReviewArt.spoilerEligible === allowSpoilers &&
        prevReviewPayload.finalResultLabel === extracted.finalResultLabel &&
        prevReviewPayload.recommendationMetrics.totalTurns ===
          extracted.recommendationMetrics.totalTurns &&
        nextReflKey === prevReflKey,
    );
    const skipLlmCall = Boolean(
      prevReviewPayload && (canPreservePriorProse || (sameGameplay && !hasNewReflections)),
    );

    let mentorSummary = skipLlmCall && prevReviewPayload
      ? prevReviewPayload.mentorSummary
      : extracted.deterministicSummary;
    let journalCandidates = extracted.journalCandidates;
    let llmSynthesized = skipLlmCall && prevReviewPayload
      ? prevReviewPayload.llmSynthesized
      : false;
    let modelMeta: string | null = skipLlmCall && prevReviewPayload
      ? prevReviewPayload.modelMeta
      : null;

    if (skipLlmCall && prevCandPayload) {
      const prevSuggestedById = new Map(
        prevCandPayload.candidates.map((c) => [c.candidateId, c.suggestedReflection]),
      );
      journalCandidates = journalCandidates.map((cand) => {
        const reused = prevSuggestedById.get(cand.candidateId);
        return reused ? { ...cand, suggestedReflection: reused } : cand;
      });
    }

    const sharePrivateWithProvider = isPrivateHistorySharingAllowed(
      game.settings.aiConfig.providerId,
    );

    if (!skipLlmCall && this.orchestrator && game.settings.aiConfig.providerId !== 'offline_demo') {
      if (sameGameplay && hasNewReflections && !sharePrivateWithProvider) {
        // Respect external-history consent: reuse prior gameplay summary without sending private reflections.
        if (prevReviewPayload) {
          mentorSummary = prevReviewPayload.mentorSummary;
          llmSynthesized = prevReviewPayload.llmSynthesized;
          modelMeta = prevReviewPayload.modelMeta;
        }
      } else {
        const candSpec = journalCandidates
          .map((c) => `${c.candidateId}: M${c.moveNumber} ${c.coord} (${c.engineEvidence})`)
          .join('; ');
        const reflLines = sharePrivateWithProvider
          ? (extracted.postGameDiscussion?.playerReflections ?? [])
              .slice(-4)
              .filter((r) => this.projectTextAllowed(r.playerMessage, game.settings.theme, allowSpoilers))
              .map((r) => `"${r.playerMessage.slice(0, 220)}"`)
              .join(' | ')
          : '';
        const discoveryLines = sharePrivateWithProvider
          ? extracted.inGameDiscoveryHighlights
              .filter((line) => this.projectTextAllowed(line, game.settings.theme, allowSpoilers))
              .slice(0, 2)
          : [];
        const opponentPersona = getPersonaById(this.catalog, extracted.personaId);
        const opponentName =
          game.settings.theme === 'classic'
            ? (game.settings.proceduralPersona?.classicCounterpartName ??
                opponentPersona?.classicCounterpartName ??
                extracted.personaId)
            : (game.settings.proceduralPersona?.name ??
                opponentPersona?.name ??
                extracted.personaId);
        const opponentLabel =
          game.settings.opponentMode === 'human_local'
            ? 'Local 2-Player Match'
            : game.settings.engineMode === 'katago_human_sl'
              ? `${opponentName} (${extracted.humanSLProfile.replace('rank_', '')} Human-SL)`
              : game.settings.engineMode === 'katago_standard'
                ? `${opponentName} (KataGo Standard)`
                : `${opponentName} (Offline Demo)`;
        const llmOutcome = await this.orchestrator.executeStructuredJson<{
          readonly mentorSummary: string;
          readonly candidateReflections?: ReadonlyArray<{
            readonly candidateId: string;
            readonly reflection: string;
          }>;
        }>({
          aiConfig: game.settings.aiConfig,
          theme: game.settings.theme,
          spoilerSettings: game.settings.spoilerSettings,
          prompt: [
            `Summarize this completed Go game in character (${game.settings.theme} theme, 2-4 sentences). Never equate assisted moves with unassisted mastery. Keep deterministic engine verdicts intact.`,
            `Deterministic overview: ${extracted.deterministicSummary}`,
            `Opponent & strength: ${opponentLabel}`,
            `Detected patterns: ${extracted.notablePatterns.map((p) => `${p.label} x${p.count} (${p.moveNumbers.map((m, i) => `M${m} ${p.coords[i] ?? ''}`).join(', ')})`).join('; ') || 'none'}`,
            `Turning points: ${extracted.turningPoints.map((tp) => `M${tp.moveNumber} ${tp.coord} (${tp.tacticalSummary})`).join('; ') || 'none'}`,
            `Strong moments: ${extracted.strongMoments.map((sm) => `M${sm.moveNumber} ${sm.coord} (${sm.tacticalSummary})`).join('; ') || 'none'}`,
            ...(discoveryLines.length > 0
              ? [`In-game discovery Q&A highlights: ${discoveryLines.join(' | ')}`]
              : []),
            ...(reflLines
              ? [
                  `Post-game player reflections (weave their stated intentions and uncertainty naturally into mentorSummary and any post_game_reflection candidate): ${reflLines}`,
                ]
              : []),
            candSpec
              ? `Optional journal draft anchors (polish each reflection under 260 chars in candidateReflections): ${candSpec}`
              : 'No journal draft anchors; return candidateReflections: [].',
            'Return strict JSON {"mentorSummary":"...","candidateReflections":[{"candidateId":"...","reflection":"..."}]}.',
          ].join('\n'),
          outputSchema: {
            type: 'object',
            additionalProperties: false,
            required: ['mentorSummary', 'candidateReflections'],
            properties: {
              mentorSummary: { type: 'string', minLength: 1, maxLength: 900 },
              candidateReflections: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['candidateId', 'reflection'],
                  properties: {
                    candidateId: { type: 'string', minLength: 1, maxLength: 240 },
                    reflection: { type: 'string', minLength: 1, maxLength: 280 },
                  },
                },
              },
            },
          },
          parse: (parsed) => {
            if (!parsed || typeof parsed !== 'object') throw new Error('Expected object');
            const m = (parsed as { mentorSummary?: unknown }).mentorSummary;
            if (typeof m !== 'string' || !m.trim()) throw new Error('Missing mentorSummary');
            const rawRefs = (parsed as { candidateReflections?: unknown }).candidateReflections;
            const candidateReflections = Array.isArray(rawRefs)
              ? rawRefs
                  .filter(
                    (r): r is { candidateId: string; reflection: string } =>
                      Boolean(r) &&
                      typeof r === 'object' &&
                      typeof (r as { candidateId?: unknown }).candidateId === 'string' &&
                      typeof (r as { reflection?: unknown }).reflection === 'string',
                  )
                  .map((r) => ({
                    candidateId: r.candidateId.trim(),
                    reflection: r.reflection.trim(),
                  }))
                  .filter((r) => r.candidateId.length > 0 && r.reflection.length > 0)
              : [];
            return { mentorSummary: m.trim(), candidateReflections };
          },
          extractLeakageText: (d) => d.mentorSummary,
        });

        if (llmOutcome.ok && !hasOutOfBoundsCoordClaim(llmOutcome.data.mentorSummary, game.rules.boardSize)) {
          mentorSummary = llmOutcome.data.mentorSummary;
          llmSynthesized = true;
          modelMeta = `${llmOutcome.providerId}:${llmOutcome.model ?? 'default'}`;

          const refById = new Map<string, string>();
          for (const item of llmOutcome.data.candidateReflections ?? []) {
            if (
              item.reflection.length <= 280 &&
              !hasOutOfBoundsCoordClaim(item.reflection, game.rules.boardSize) &&
              this.projectTextAllowed(item.reflection, game.settings.theme, allowSpoilers)
            ) {
              refById.set(item.candidateId, item.reflection);
            }
          }
          if (refById.size > 0) {
            journalCandidates = journalCandidates.map((cand) => {
              const polished = refById.get(cand.candidateId);
              return polished ? { ...cand, suggestedReflection: polished } : cand;
            });
          }
        }
      }
    }

    const reviewPayload: GameReviewArtifactPayload = {
      gameId: extracted.gameId,
      gameRevision: extracted.gameRevision,
      gameplayFingerprint: extracted.gameplayFingerprint,
      boardSize: extracted.boardSize,
      rulesetPreset: extracted.rulesetPreset,
      personaId: extracted.personaId,
      humanSLProfile: extracted.humanSLProfile,
      theme: extracted.theme,
      terminalReason: extracted.terminalReason,
      finalResultLabel: extracted.finalResultLabel,
      recommendationMetrics: extracted.recommendationMetrics,
      turningPoints: extracted.turningPoints,
      strongMoments: extracted.strongMoments,
      conceptObservations: extracted.conceptObservations,
      notablePatterns: extracted.notablePatterns,
      ...(extracted.undoStats ? { undoStats: extracted.undoStats } : {}),
      ...(extracted.postGameDiscussion ? { postGameDiscussion: extracted.postGameDiscussion } : {}),
      coachingDigest: extracted.coachingDigest,
      mentorSummary,
      llmSynthesized,
      modelMeta,
      promptVersion: INTELLIGENCE_PROMPT_VERSION,
    };

    const gameDep = { sourceGameId: game.gameId, sourceGameRev: game.gameRevision };

    const curatedPersona = getPersonaById(this.catalog, game.settings.personaId);
    const personaDisplayName =
      game.settings.theme === 'classic'
        ? (game.settings.proceduralPersona?.classicCounterpartName ??
            curatedPersona?.classicCounterpartName ??
            game.settings.personaId)
        : (game.settings.proceduralPersona?.name ??
            curatedPersona?.name ??
            game.settings.personaId);
    const personaScope = {
      personaId: game.settings.personaId,
      theme: game.settings.theme,
      spoilerEligible: allowSpoilers,
    };
    const memScopeKey = buildPersonaMemoryScopeKey(personaScope);

    // Retry fenced atomic commit cleanly on optimistic head-version conflict (up to 3x).
    for (let commitAttempt = 0; commitAttempt < 3; commitAttempt += 1) {
      try {
        const batch: PublishArtifactInput[] = [];
        const deltas: PerceptionDeltaItem[] = [];
        const reviewArtifactId = `art_${crypto.randomUUID()}`;

        const [
          existingReviewHead,
          prevCandHead,
          allGames,
          reviewHeads,
          prevTendencyHead,
          prevMemHead,
          prevPackHead,
          existingConceptHeads,
          journalEntriesForPack,
        ] = await Promise.all([
          this.repo.getArtifactHead('game_review', reviewScopeKey),
          this.repo.getArtifactHead('journal_candidate', reviewScopeKey),
          this.repo.listGames(),
          this.repo.listArtifactHeads({ category: 'game_review' }),
          this.repo.getArtifactHead('tendency', 'global'),
          this.repo.getArtifactHead('persona_memory', memScopeKey),
          this.repo.getArtifactHead('context_pack', memScopeKey),
          this.repo.listArtifactHeads({ category: 'concept' }),
          this.repo.listJournalEntries({
            confirmedOnly: true,
            theme: game.settings.theme,
            ...(allowSpoilers ? {} : { spoilerEligible: false }),
            limit: 4,
          }),
        ]);
        const prevDeltaHead = await this.repo.getArtifactHead('perception_delta', reviewScopeKey);

        batch.push({
          artifactId: reviewArtifactId,
          category: 'game_review',
          scopeKey: reviewScopeKey,
          gameId: game.gameId,
          gameRev: game.gameRevision,
          confidence: extracted.recommendationMetrics.evaluatedTurns > 0 ? 0.88 : 0.45,
          coverage: extracted.recommendationMetrics.evaluatedTurns >= 10 ? 'solid' : 'sparse',
          modelMeta: modelMeta ?? INTELLIGENCE_PROMPT_VERSION,
          theme: game.settings.theme,
          spoilerEligible: allowSpoilers,
          summary: mentorSummary,
          payload: JSON.stringify(reviewPayload),
          dependencies: [gameDep],
          expectedHeadVersion: existingReviewHead?.version ?? null,
        });
        deltas.push({
          category: 'game_review',
          scopeKey: reviewScopeKey,
          action: existingReviewHead ? 'updated' : 'created',
          previousVersion: existingReviewHead?.version ?? null,
          newVersion: (existingReviewHead?.version ?? 0) + 1,
          whyChanged: `Generated post-game review for game ${game.gameId} (rev ${game.gameRevision})`,
        });

        const prevCandArt = prevCandHead
          ? await this.repo.getArtifact(prevCandHead.artifactId)
          : null;
        const latestPrevCandPayload = prevCandArt
          ? safeJsonParse<JournalCandidateArtifactPayload>(prevCandArt.payload)
          : null;
        const prevCandById = new Map(
          (latestPrevCandPayload?.candidates ?? []).map((c) => [c.candidateId, c]),
        );
        const emittedIds = new Set(journalCandidates.map((c) => c.candidateId));
        const displacedPreserved = (latestPrevCandPayload?.candidates ?? []).filter(
          (prior) =>
            !emittedIds.has(prior.candidateId) &&
            (Boolean(prior.promotedEntryId) || prior.dismissed === true),
        );
        const mergedJournalCandidates = [
          ...journalCandidates.map((cand) => {
            const prior = prevCandById.get(cand.candidateId);
            if (!prior) return cand;
            return {
              ...cand,
              promotedEntryId: prior.promotedEntryId ?? cand.promotedEntryId ?? null,
              ...(prior.dismissed === true ? { dismissed: true } : {}),
            };
          }),
          ...displacedPreserved,
        ];

        const candPayload: JournalCandidateArtifactPayload = {
          gameId: game.gameId,
          candidates: mergedJournalCandidates,
        };
        batch.push({
          category: 'journal_candidate',
          scopeKey: reviewScopeKey,
          gameId: game.gameId,
          gameRev: game.gameRevision,
          confidence: 0.75,
          coverage: mergedJournalCandidates.length > 0 ? 'emerging' : 'sparse',
          modelMeta: INTELLIGENCE_PROMPT_VERSION,
          theme: game.settings.theme,
          spoilerEligible: allowSpoilers,
          summary: `${mergedJournalCandidates.length} optional journal candidate(s) from ${game.gameId}`,
          payload: JSON.stringify(candPayload),
          dependencies: [gameDep, { ...gameDep, sourceArtifactId: reviewArtifactId }],
          expectedHeadVersion: prevCandHead?.version ?? null,
        });
        deltas.push({
          category: 'journal_candidate',
          scopeKey: reviewScopeKey,
          action: prevCandHead ? 'updated' : 'created',
          previousVersion: prevCandHead?.version ?? null,
          newVersion: (prevCandHead?.version ?? 0) + 1,
          whyChanged: `Extracted ${mergedJournalCandidates.length} non-intrusive journal candidate(s)`,
        });

        // Hydrate concept heads in-memory so context_pack matches the atomic commit.
        const conceptPayloadMap = new Map<string, ConceptComprehensionPayload>();
        const conceptArtMap = new Map<string, ArtifactRecord>();
        const conceptDepsMap = new Map<string, Awaited<ReturnType<typeof this.repo.getArtifactDependencies>>>();
        for (const ch of existingConceptHeads) {
          const art = await this.repo.getArtifact(ch.artifactId);
          if (!art) continue;
          conceptArtMap.set(ch.scopeKey, art);
          const parsed = safeJsonParse<ConceptComprehensionPayload>(art.payload);
          if (parsed) conceptPayloadMap.set(ch.scopeKey, parsed);
          conceptDepsMap.set(ch.scopeKey, await this.repo.getArtifactDependencies(art.artifactId));
        }

        const obsById = new Map(extracted.conceptObservations.map((o) => [o.conceptId, o]));
        const affectedScopeKeys = new Set<string>(
          extracted.conceptObservations.map((o) => `concept:${o.conceptId}`),
        );
        if (!sameGameplay) {
          for (const ch of existingConceptHeads) {
            const deps = conceptDepsMap.get(ch.scopeKey) ?? [];
            if (deps.some((d) => d.sourceGameId === game.gameId)) {
              affectedScopeKeys.add(ch.scopeKey);
            }
          }
        }

        // Lazy-load surviving finished games ONLY if gameplay/classifier changed on an already-incorporated game.
        let recomputeGamesCache: readonly StoredGame[] | null = null;
        const loadGamesForRecompute = async (): Promise<readonly StoredGame[]> => {
          if (recomputeGamesCache) return recomputeGamesCache;
          const activeFinished = allGames.filter(
            (g) => g.phase === 'finished' && g.gameId !== game.gameId,
          );
          const activeSummaryById = new Map(activeFinished.map((g) => [g.gameId, g]));
          const loaded = await Promise.all(
            activeFinished.map((s) => this.repo.loadGame(s.gameId).catch(() => null)),
          );
          const validOthers = loaded.filter(
            (g): g is StoredGame =>
              g !== null &&
              g.phase === 'finished' &&
              activeSummaryById.get(g.gameId)?.gameRevision === g.gameRevision,
          );
          recomputeGamesCache = [...validOthers, game].sort(
            (a, b) =>
              getGameplayObservedAt(a).localeCompare(getGameplayObservedAt(b)) ||
              a.gameId.localeCompare(b.gameId),
          );
          return recomputeGamesCache;
        };

        for (const scopeKey of affectedScopeKeys) {
          const conceptId = scopeKey.replace(/^concept:/, '') as ConceptComprehensionPayload['conceptId'];
          const prevHead = existingConceptHeads.find((h) => h.scopeKey === scopeKey) ?? null;
          const prevPayload = conceptPayloadMap.get(scopeKey) ?? null;
          const prevDeps = conceptDepsMap.get(scopeKey) ?? [];
          const alreadyDependedOnGame = prevDeps.some((d) => d.sourceGameId === game.gameId);

          if (alreadyDependedOnGame && sameGameplay) {
            deltas.push({
              category: 'concept',
              scopeKey,
              action: 'noop',
              previousVersion: prevHead?.version ?? null,
              newVersion: prevHead?.version ?? 0,
              whyChanged: 'Gameplay evidence already incorporated; post-game chat did not alter board statistics',
            });
            continue;
          }

          if (alreadyDependedOnGame && !sameGameplay) {
            const validGames = await loadGamesForRecompute();
            const activeGameRevById = new Map(validGames.map((g) => [g.gameId, g.gameRevision]));
            let accum: ConceptComprehensionPayload | null = null;
            const newDeps: Array<{ sourceGameId: string; sourceGameRev: number; sourceArtifactId?: string }> = [];
            for (const g of validGames) {
              const ex = g.gameId === game.gameId ? extracted : extractGameEvidence(g, this.catalog);
              const obs = ex.conceptObservations.find((o) => o.conceptId === conceptId);
              if (!obs) continue;
              const snippets = buildConceptSnippets(g.gameId, ex.turnEvidences, obs.conceptId);
              const turnDiffs = getConceptTurnDifficulties(g, ex.turnEvidences, obs.conceptId);
              accum = reduceConceptComprehension(accum, {
                gameId: g.gameId,
                observation: obs,
                evidenceSnippets: snippets,
                distinctDifficulties: turnDiffs.distinctDifficulties,
                unassistedDifficulties: turnDiffs.unassistedDifficulties,
                observedAt: getGameplayObservedAt(g),
              }).next;
              newDeps.push(
                g.gameId === game.gameId
                  ? { ...gameDep, sourceArtifactId: reviewArtifactId }
                  : { sourceGameId: g.gameId, sourceGameRev: g.gameRevision },
              );
            }
            const validGameById = new Map(validGames.map((g) => [g.gameId, g]));
            const survivingExercises = (prevPayload?.awardedExercises ?? [])
              .filter((ex) => {
                if (ex.sourceGameId.startsWith('novel:')) return true;
                const sg = validGameById.get(ex.sourceGameId);
                if (!sg) return false;
                return ex.sourceGameplayFingerprint
                  ? matchesExerciseGameplayFingerprint(sg, ex.sourceGameplayFingerprint)
                  : sg.gameRevision === ex.sourceGameRev;
              })
              .map((ex) => {
                const sg = validGameById.get(ex.sourceGameId);
                return sg && ex.sourceGameplayFingerprint
                  ? { ...ex, sourceGameplayFingerprint: computeGameplayFingerprint(sg) }
                  : ex;
              });
            for (const ex of survivingExercises) {
              accum = reduceConceptComprehension(accum, {
                gameId: ex.sourceGameId,
                observation: {
                  conceptId,
                  observations: 0,
                  soundCount: 0,
                  slipCount: 0,
                  unassistedObservations: 0,
                  unassistedSoundCount: 0,
                  assistedObservations: 0,
                  assistedSoundCount: 0,
                  exampleMoveNumbers: [ex.snippet.moveNumber],
                },
                evidenceSnippets: [ex.snippet],
                explanationEvidenceDelta: ex.awardedType === 'explanation' ? 1 : 0,
                transferEvidenceDelta: ex.awardedType === 'transfer' ? 1 : 0,
                contextualEvidenceDelta: ex.awardedType === 'contextual_mastery' ? 1 : 0,
                awardedExerciseRecord: ex,
              }).next;
              if (!ex.sourceGameId.startsWith('novel:') && !newDeps.some((d) => d.sourceGameId === ex.sourceGameId)) {
                newDeps.push({
                  sourceGameId: ex.sourceGameId,
                  sourceGameRev: activeGameRevById.get(ex.sourceGameId) ?? ex.sourceGameRev,
                });
              }
            }

            if (accum) {
              conceptPayloadMap.set(scopeKey, accum);
              batch.push({
                category: 'concept',
                scopeKey,
                gameId: game.gameId,
                gameRev: game.gameRevision,
                confidence: accum.confidence,
                coverage: accum.coverage,
                modelMeta: INTELLIGENCE_PROMPT_VERSION,
                theme: 'classic',
                spoilerEligible: false,
                summary: `${conceptId}: stage=${accum.stage} (${accum.unassistedSamples} unassisted, ${accum.assistedSamples} assisted)`,
                payload: JSON.stringify({
                  ...accum,
                  whyChanged: `Recomputed ${formatConceptLabel(conceptId)} after match/review update`,
                }),
                dependencies: newDeps,
                expectedHeadVersion: prevHead?.version ?? null,
              });
              deltas.push({
                category: 'concept',
                scopeKey,
                action: prevHead ? 'updated' : 'created',
                previousVersion: prevHead?.version ?? null,
                newVersion: (prevHead?.version ?? 0) + 1,
                whyChanged: `Recomputed ${formatConceptLabel(conceptId)} cleanly after match/review update`,
              });
            } else if (prevHead) {
              const resetPayload: ConceptComprehensionPayload = {
                conceptId,
                stage: 'recognition',
                previousStage: prevPayload?.stage ?? null,
                confidence: 0,
                coverage: 'sparse',
                assistedSamples: 0,
                unassistedSamples: 0,
                unknownRecSamples: 0,
                unassistedSoundRate: null,
                assistedSoundRate: null,
                distinctGameIds: [],
                explanationEvidenceCount: 0,
                transferEvidenceCount: 0,
                contextualEvidenceCount: 0,
                qualitativeSummary:
                  'Not yet observed in reviewed games — try Practice to explore this concept.',
                recentEvidence: [],
                whyChanged: `Recomputed ${formatConceptLabel(conceptId)} after match/review update`,
              };
              conceptPayloadMap.set(scopeKey, resetPayload);
              batch.push({
                category: 'concept',
                scopeKey,
                gameId: game.gameId,
                gameRev: game.gameRevision,
                confidence: 0,
                coverage: 'sparse',
                modelMeta: INTELLIGENCE_PROMPT_VERSION,
                theme: 'classic',
                spoilerEligible: false,
                summary: `Reset ${formatConceptLabel(conceptId)} after match/review update`,
                payload: JSON.stringify(resetPayload),
                dependencies: [],
                expectedHeadVersion: prevHead.version,
              });
              deltas.push({
                category: 'concept',
                scopeKey,
                action: 'updated',
                previousVersion: prevHead.version,
                newVersion: prevHead.version + 1,
                whyChanged: `Cleared stale ${formatConceptLabel(conceptId)} observation after match/review update`,
              });
            }
            continue;
          }

          const obs = obsById.get(conceptId);
          if (!obs) continue;

          const snippets = buildConceptSnippets(game.gameId, extracted.turnEvidences, obs.conceptId);
          const turnDiffs = getConceptTurnDifficulties(game, extracted.turnEvidences, obs.conceptId);
          const reduced = reduceConceptComprehension(prevPayload, {
            gameId: game.gameId,
            observation: obs,
            evidenceSnippets: snippets,
            distinctDifficulties: turnDiffs.distinctDifficulties,
            unassistedDifficulties: turnDiffs.unassistedDifficulties,
            observedAt: getGameplayObservedAt(game),
          });

          if (!reduced.changed && prevHead) {
            deltas.push({
              category: 'concept',
              scopeKey,
              action: 'noop',
              previousVersion: prevHead.version,
              newVersion: prevHead.version,
              whyChanged: reduced.whyChanged,
            });
            continue;
          }

          conceptPayloadMap.set(scopeKey, reduced.next);
          batch.push({
            category: 'concept',
            scopeKey,
            gameId: game.gameId,
            gameRev: game.gameRevision,
            confidence: reduced.next.confidence,
            coverage: reduced.next.coverage,
            modelMeta: INTELLIGENCE_PROMPT_VERSION,
            theme: 'classic',
            spoilerEligible: false,
            summary: `${obs.conceptId}: stage=${reduced.next.stage} (${reduced.next.unassistedSamples} unassisted, ${reduced.next.assistedSamples} assisted)`,
            payload: JSON.stringify(reduced.next),
            dependencies: [
              ...prevDeps.map((d) => ({
                sourceGameId: d.sourceGameId,
                sourceGameRev: d.sourceGameRev,
                sourceArtifactId: d.sourceArtifactId,
              })),
              { ...gameDep, sourceArtifactId: reviewArtifactId },
            ],
            expectedHeadVersion: prevHead?.version ?? null,
          });
          deltas.push({
            category: 'concept',
            scopeKey,
            action: prevHead ? 'updated' : 'created',
            previousVersion: prevHead?.version ?? null,
            newVersion: (prevHead?.version ?? 0) + 1,
            whyChanged: reduced.whyChanged,
          });
        }

        // Pool ONLY currently finished games whose revision matches the game_review artifact (excluding stale undone heads).
        const liveFinishedById = new Map(
          allGames.filter((g) => g.phase === 'finished').map((g) => [g.gameId, g]),
        );
        const allReviews: GameReviewArtifactPayload[] = [reviewPayload];
        const reviewDeps: Array<{ sourceGameId: string; sourceGameRev: number; sourceArtifactId: string }> = [
          { ...gameDep, sourceArtifactId: reviewArtifactId },
        ];
        for (const rh of reviewHeads) {
          if (rh.scopeKey === reviewScopeKey) continue;
          const art = await this.repo.getArtifact(rh.artifactId);
          const parsed = art ? safeJsonParse<GameReviewArtifactPayload>(art.payload) : null;
          if (!parsed || !art) continue;
          const summary = liveFinishedById.get(parsed.gameId);
          if (!summary) continue;
          if (summary.gameRevision !== parsed.gameRevision) {
            if (!parsed.gameplayFingerprint) continue;
            const fullGame = await this.repo.loadGame(parsed.gameId).catch(() => null);
            if (
              !fullGame ||
              fullGame.phase !== 'finished' ||
              computeGameplayFingerprint(fullGame) !== parsed.gameplayFingerprint
            ) {
              continue;
            }
          }
          allReviews.push(parsed);
          reviewDeps.push({
            sourceGameId: parsed.gameId,
            sourceGameRev: parsed.gameRevision,
            sourceArtifactId: art.artifactId,
          });
        }

        const prevTendencyArt = prevTendencyHead
          ? await this.repo.getArtifact(prevTendencyHead.artifactId)
          : null;
        const prevTendency = prevTendencyArt
          ? safeJsonParse<TendencyArtifactPayload>(prevTendencyArt.payload)
          : null;
        const prevTendencyDeps = prevTendencyArt
          ? await this.repo.getArtifactDependencies(prevTendencyArt.artifactId)
          : [];
        const prevTendencyRevKey = prevTendencyDeps
          .map((d) => `${d.sourceGameId}:${d.sourceGameRev}`)
          .sort()
          .join('|');

        const tendencyReduced = buildTendencyArtifact(
          allReviews,
          prevTendency,
          prevTendencyArt ? prevTendencyRevKey : undefined,
        );
        const nextTendencyPayload = tendencyReduced.payload;
        if (tendencyReduced.changed || !prevTendencyHead) {
          batch.push({
            category: 'tendency',
            scopeKey: 'global',
            gameId: game.gameId,
            gameRev: game.gameRevision,
            confidence: allReviews.length >= 3 ? 0.85 : 0.45,
            coverage: allReviews.length >= 3 ? 'solid' : 'sparse',
            modelMeta: INTELLIGENCE_PROMPT_VERSION,
            theme: 'classic',
            spoilerEligible: false,
            summary: nextTendencyPayload.narrativeSummary,
            payload: JSON.stringify(nextTendencyPayload),
            dependencies: reviewDeps,
            expectedHeadVersion: prevTendencyHead?.version ?? null,
          });
          deltas.push({
            category: 'tendency',
            scopeKey: 'global',
            action: prevTendencyHead ? 'updated' : 'created',
            previousVersion: prevTendencyHead?.version ?? null,
            newVersion: (prevTendencyHead?.version ?? 0) + 1,
            whyChanged: tendencyReduced.whyChanged,
          });
        } else {
          deltas.push({
            category: 'tendency',
            scopeKey: 'global',
            action: 'noop',
            previousVersion: prevTendencyHead.version,
            newVersion: prevTendencyHead.version,
            whyChanged: tendencyReduced.whyChanged,
          });
        }

        const prevMemArt = prevMemHead ? await this.repo.getArtifact(prevMemHead.artifactId) : null;
        const prevMemPayload = prevMemArt
          ? safeJsonParse<PersonaMemoryArtifactPayload>(prevMemArt.payload)
          : null;
        const prevMemDeps = prevMemArt ? await this.repo.getArtifactDependencies(prevMemArt.artifactId) : [];

        const memReduced = reducePersonaMemories(
          prevMemPayload,
          {
            gameId: game.gameId,
            moments: extracted.personaMoments,
            personaDisplayName,
          },
          personaScope,
        );
        const nextPersonaMemory = memReduced.changed ? memReduced.next : prevMemPayload;
        if (memReduced.changed) {
          batch.push({
            category: 'persona_memory',
            scopeKey: memScopeKey,
            gameId: game.gameId,
            gameRev: game.gameRevision,
            confidence: 0.85,
            coverage: memReduced.next.memories.length >= 3 ? 'solid' : 'sparse',
            modelMeta: INTELLIGENCE_PROMPT_VERSION,
            theme: game.settings.theme,
            spoilerEligible: allowSpoilers,
            summary: memReduced.next.relationshipSummary,
            payload: JSON.stringify(memReduced.next),
            dependencies: [
              ...prevMemDeps.map((d) => ({
                sourceGameId: d.sourceGameId,
                sourceGameRev: d.sourceGameRev,
                sourceArtifactId: d.sourceArtifactId,
              })),
              gameDep,
            ],
            expectedHeadVersion: prevMemHead?.version ?? null,
          });
          deltas.push({
            category: 'persona_memory',
            scopeKey: memScopeKey,
            action: prevMemHead ? 'updated' : 'created',
            previousVersion: prevMemHead?.version ?? null,
            newVersion: (prevMemHead?.version ?? 0) + 1,
            whyChanged: memReduced.whyChanged,
          });
        } else {
          deltas.push({
            category: 'persona_memory',
            scopeKey: memScopeKey,
            action: 'noop',
            previousVersion: prevMemHead?.version ?? null,
            newVersion: prevMemHead?.version ?? 0,
            whyChanged: memReduced.whyChanged,
          });
        }

        const prevPackArt = prevPackHead ? await this.repo.getArtifact(prevPackHead.artifactId) : null;
        const prevPackPayload = prevPackArt ? safeJsonParse<Record<string, unknown>>(prevPackArt.payload) : null;
        const nextPack = assembleContextPackPayload({
          personaId: game.settings.personaId,
          theme: game.settings.theme,
          spoilersEnabled: allowSpoilers,
          tendency: nextTendencyPayload,
          concepts: Array.from(conceptPayloadMap.values()),
          personaMemory: nextPersonaMemory,
          journalEntries: journalEntriesForPack,
        });
        const packSerialized = JSON.stringify(nextPack);
        if (prevPackHead && prevPackPayload && JSON.stringify(prevPackPayload) === packSerialized) {
          deltas.push({
            category: 'context_pack',
            scopeKey: memScopeKey,
            action: 'noop',
            previousVersion: prevPackHead.version,
            newVersion: prevPackHead.version,
            whyChanged: 'Context pack unchanged',
          });
        } else {
          batch.push({
            category: 'context_pack',
            scopeKey: memScopeKey,
            gameId: game.gameId,
            gameRev: game.gameRevision,
            confidence: 0.85,
            coverage: nextPack.generatedFromGameIds.length >= 2 ? 'solid' : 'sparse',
            modelMeta: INTELLIGENCE_PROMPT_VERSION,
            theme: game.settings.theme,
            spoilerEligible: allowSpoilers,
            summary: `Context pack for ${personaDisplayName} (${nextPack.generatedFromGameIds.length} games)`,
            payload: packSerialized,
            dependencies: reviewDeps,
            expectedHeadVersion: prevPackHead?.version ?? null,
          });
          deltas.push({
            category: 'context_pack',
            scopeKey: memScopeKey,
            action: prevPackHead ? 'updated' : 'created',
            previousVersion: prevPackHead?.version ?? null,
            newVersion: (prevPackHead?.version ?? 0) + 1,
            whyChanged: `Published updated compact context pack (~${nextPack.tokenEstimate} tokens)`,
          });
        }

        const deltaPayload: PerceptionDeltaArtifactPayload = {
          gameId: game.gameId,
          gameRevision: game.gameRevision,
          changes: deltas,
        };
        batch.push({
          category: 'perception_delta',
          scopeKey: reviewScopeKey,
          gameId: game.gameId,
          gameRev: game.gameRevision,
          confidence: 1,
          coverage: 'solid',
          modelMeta: INTELLIGENCE_PROMPT_VERSION,
          theme: game.settings.theme,
          spoilerEligible: allowSpoilers,
          summary: `Perception delta for ${game.gameId} (${deltas.filter((d) => d.action !== 'noop').length} updates, ${deltas.filter((d) => d.action === 'noop').length} noop)`,
          payload: JSON.stringify(deltaPayload),
          dependencies: [gameDep],
          expectedHeadVersion: prevDeltaHead?.version ?? null,
        });

        await this.repo.commitFencedArtifactsAndCompleteJob({
          jobId,
          leaseToken,
          nowIso,
          expectedGame: {
            gameId: game.gameId,
            expectedRev: game.gameRevision,
            requiredPhase: 'finished',
          },
          artifacts: batch,
        });
        return true;
      } catch (err) {
        if (err instanceof ArtifactConcurrencyError && commitAttempt < 2) {
          continue;
        }
        throw err;
      }
    }

    throw new Error(`Exceeded atomic commit retries for game "${game.gameId}"`);
  }

  private projectJournalCandidate(
    cand: JournalCandidateItem,
    _sourceTheme: ThemeMode,
    effectiveTheme: ThemeMode,
    allowSpoilers: boolean,
    preferredPersonaId?: string | null,
  ): JournalCandidateItem {
    const candidateDialogue =
      effectiveTheme === 'classic'
        ? projectClassicPersonaNames(cand.relevantDialogue, this.catalog, preferredPersonaId)
        : cand.relevantDialogue;
    const candidateReflection =
      effectiveTheme === 'classic'
        ? projectClassicPersonaNames(cand.suggestedReflection, this.catalog, preferredPersonaId)
        : cand.suggestedReflection;
    const dialogueOk =
      !candidateDialogue ||
      this.projectTextAllowed(candidateDialogue, effectiveTheme, allowSpoilers);
    const reflectionOk = this.projectTextAllowed(candidateReflection, effectiveTheme, allowSpoilers);
    return {
      ...cand,
      relevantDialogue: dialogueOk ? candidateDialogue : '',
      suggestedReflection: reflectionOk
        ? candidateReflection
        : `Review move ${cand.moveNumber} (${cand.coord}) for tactical soundness and whole-board balance.`,
    };
  }

  private projectClassicSummary(
    rawReview: GameReviewArtifactPayload,
    projectedDigest: GameCoachingDigest | undefined,
    preferredPersonaId?: string | null,
  ): string {
    const proj = (t: string) =>
      projectClassicPersonaNames(t, this.catalog, preferredPersonaId ?? rawReview.personaId);
    const resultPart = rawReview.finalResultLabel ? ` (${rawReview.finalResultLabel})` : '';
    const unass = rawReview.recommendationMetrics.unassistedTurns;
    const ass = rawReview.recommendationMetrics.assistedTurns;
    const modePart =
      unass > 0 && ass === 0
        ? `all ${unass} turns unassisted`
        : `${unass} unassisted and ${ass} assisted turns`;
    const undoPart = rawReview.undoStats?.undoCount
      ? `, with ${rawReview.undoStats.undoCount} takeback${rawReview.undoStats.undoCount === 1 ? '' : 's'}`
      : '';
    const sentences = [`${rawReview.boardSize}×${rawReview.boardSize} match${resultPart}: ${modePart}${undoPart}.`];
    const bright = projectedDigest?.breakthroughSummary
      ?? (rawReview.strongMoments[0]
        ? `Move ${rawReview.strongMoments[0].moveNumber} (${rawReview.strongMoments[0].coord}): ${rawReview.strongMoments[0].tacticalSummary}`
        : null);
    if (bright && this.projectTextAllowed(proj(bright), 'classic', false)) {
      sentences.push(`Highlight: ${proj(bright)}.`);
    }
    const keyDec = projectedDigest?.keyDecisionSummary
      ?? (rawReview.turningPoints[0]
        ? `Move ${rawReview.turningPoints[0].moveNumber} (${rawReview.turningPoints[0].coord}${rawReview.turningPoints[0].scoreLoss !== null ? `, -${rawReview.turningPoints[0].scoreLoss.toFixed(1)} pts` : ''})`
        : null);
    if (keyDec && this.projectTextAllowed(proj(keyDec), 'classic', false)) {
      sentences.push(`Key decision to revisit: ${proj(keyDec)}.`);
    }
    return sentences.join(' ');
  }

  private projectTextAllowed(text: string, theme: ThemeMode, allowSpoilers: boolean): boolean {
    if (theme === 'classic' && textContainsXianxiaTerms(text)) return false;
    if (!allowSpoilers && containsSpoilerOrLoreTerms(text, this.catalog)) return false;
    return true;
  }

  async getGameReviewStatus(
    gameId: string,
    projectionOptions?: { readonly theme?: ThemeMode; readonly spoilersEnabled?: boolean },
  ): Promise<GameReviewStatusResponse> {
    const game = await this.repo.loadGame(gameId);
    const scopeKey = `game:${gameId}`;
    const job = await this.repo.getLatestJobForGame(gameId, 'post_game_review');

    const [reviewHead, candHead, deltaHead] = await Promise.all([
      this.repo.getArtifactHead('game_review', scopeKey),
      this.repo.getArtifactHead('journal_candidate', scopeKey),
      this.repo.getArtifactHead('perception_delta', scopeKey),
    ]);
    const [reviewArt, candArt, deltaArt] = await Promise.all([
      reviewHead ? this.repo.getArtifact(reviewHead.artifactId) : Promise.resolve(null),
      candHead ? this.repo.getArtifact(candHead.artifactId) : Promise.resolve(null),
      deltaHead ? this.repo.getArtifact(deltaHead.artifactId) : Promise.resolve(null),
    ]);
    const rawReview = reviewArt ? safeJsonParse<GameReviewArtifactPayload>(reviewArt.payload) : null;
    const rawCandPayload = candArt
      ? safeJsonParse<JournalCandidateArtifactPayload>(candArt.payload)
      : null;
    const perceptionDelta = deltaArt
      ? safeJsonParse<PerceptionDeltaArtifactPayload>(deltaArt.payload)
      : null;

    const effectiveTheme: ThemeMode = projectionOptions?.theme ?? game.settings.theme;
    const allowSpoilers =
      effectiveTheme === 'xianxia' &&
      (projectionOptions?.spoilersEnabled ?? game.settings.spoilerSettings.spoilersEnabled) === true;

    let review: GameReviewArtifactPayload | null = rawReview;
    if (rawReview) {
      const reviewSpoilerBlocked = !allowSpoilers && reviewArt?.spoilerEligible === true;
      const proj = (text: string): string =>
        effectiveTheme === 'classic'
          ? projectClassicPersonaNames(text, this.catalog, rawReview.personaId)
          : text;
      const needSummaryMask =
        reviewSpoilerBlocked ||
        !this.projectTextAllowed(rawReview.mentorSummary, effectiveTheme, allowSpoilers) ||
        (effectiveTheme === 'classic' && rawReview.theme === 'xianxia');
      const projectedPostGameDiscussion: PostGameDiscussionSummary | undefined = rawReview.postGameDiscussion
        ? {
            ...rawReview.postGameDiscussion,
            playerReflections: reviewSpoilerBlocked
              ? []
              : rawReview.postGameDiscussion.playerReflections
                  .map((r) => ({
                    ...r,
                    playerMessage: proj(r.playerMessage),
                    aiReplyExcerpt: r.aiReplyExcerpt ? proj(r.aiReplyExcerpt) : null,
                  }))
                  .filter((r) => this.projectTextAllowed(r.playerMessage, effectiveTheme, allowSpoilers))
                  .map((r) => ({
                    ...r,
                    aiReplyExcerpt:
                      r.aiReplyExcerpt &&
                      this.projectTextAllowed(r.aiReplyExcerpt, effectiveTheme, allowSpoilers)
                        ? r.aiReplyExcerpt
                        : null,
                  })),
          }
        : undefined;
      const projectedCoachingDigest: GameCoachingDigest | undefined = rawReview.coachingDigest
        ? {
            ...rawReview.coachingDigest,
            headline:
              !reviewSpoilerBlocked &&
              this.projectTextAllowed(proj(rawReview.coachingDigest.headline), effectiveTheme, allowSpoilers)
                ? proj(rawReview.coachingDigest.headline)
                : `${rawReview.boardSize}×${rawReview.boardSize}${rawReview.finalResultLabel ? ` (${rawReview.finalResultLabel})` : ''}`,
            breakthroughSummary:
              !reviewSpoilerBlocked &&
              rawReview.coachingDigest.breakthroughSummary &&
              this.projectTextAllowed(proj(rawReview.coachingDigest.breakthroughSummary), effectiveTheme, allowSpoilers)
                ? proj(rawReview.coachingDigest.breakthroughSummary)
                : null,
            keyDecisionSummary:
              !reviewSpoilerBlocked &&
              rawReview.coachingDigest.keyDecisionSummary &&
              this.projectTextAllowed(proj(rawReview.coachingDigest.keyDecisionSummary), effectiveTheme, allowSpoilers)
                ? proj(rawReview.coachingDigest.keyDecisionSummary)
                : null,
            playerVoiceHighlights: reviewSpoilerBlocked
              ? []
              : rawReview.coachingDigest.playerVoiceHighlights
                  .map((line) => proj(line))
                  .filter((line) => this.projectTextAllowed(line, effectiveTheme, allowSpoilers)),
            nextGameCue:
              !reviewSpoilerBlocked &&
              this.projectTextAllowed(proj(rawReview.coachingDigest.nextGameCue), effectiveTheme, allowSpoilers)
                ? proj(rawReview.coachingDigest.nextGameCue)
                : 'Pause briefly before answering locally and scan the whole board.',
          }
        : undefined;
      if (needSummaryMask || rawReview.postGameDiscussion || rawReview.coachingDigest) {
        review = {
          ...rawReview,
          ...(needSummaryMask
            ? {
                theme: effectiveTheme,
                mentorSummary:
                  effectiveTheme === 'classic'
                    ? this.projectClassicSummary(rawReview, projectedCoachingDigest, rawReview.personaId)
                    : `Match summary (${rawReview.boardSize}×${rawReview.boardSize}): ${rawReview.recommendationMetrics.unassistedTurns} unassisted turns, ${rawReview.recommendationMetrics.assistedTurns} assisted turns.`,
              }
            : {}),
          ...(projectedPostGameDiscussion ? { postGameDiscussion: projectedPostGameDiscussion } : {}),
          ...(projectedCoachingDigest ? { coachingDigest: projectedCoachingDigest } : {}),
        };
      }
    }

    const candidates: JournalCandidateItem[] = (rawCandPayload?.candidates ?? [])
      .filter((cand) => cand.dismissed !== true && (allowSpoilers || !candArt?.spoilerEligible))
      .map((cand) =>
        this.projectJournalCandidate(
          cand,
          rawReview?.theme ?? game.settings.theme,
          effectiveTheme,
          allowSpoilers,
          rawReview?.personaId ?? game.settings.personaId,
        ),
      );

    const completeForRev =
      reviewArt !== null &&
      deltaArt !== null &&
      reviewArt.gameRev === game.gameRevision &&
      deltaArt.gameRev === game.gameRevision;
    const currentFingerprint = computeGameplayFingerprint(game);
    const gameplayFresh = Boolean(
      rawReview &&
        deltaArt &&
        rawReview.gameplayFingerprint &&
        rawReview.gameplayFingerprint === currentFingerprint,
    );

    let status: GameReviewStatus = 'idle';
    let reflectionSyncStatus: ReflectionSyncStatus | undefined;
    let staleReason: string | null = null;

    if (game.phase !== 'finished') {
      if (reviewArt) {
        status = 'stale';
        staleReason = `Game returned to "${game.phase}" phase (move count ${game.moves.length})`;
      } else {
        status = 'idle';
      }
    } else if (completeForRev) {
      status = 'ready';
      reflectionSyncStatus = 'synced';
    } else if (gameplayFresh) {
      status = 'ready';
      staleReason = null;
      if (job && job.gameRev === game.gameRevision && (job.status === 'pending' || job.status === 'running')) {
        reflectionSyncStatus = 'updating';
      } else if (job && job.gameRev === game.gameRevision && job.status === 'failed') {
        reflectionSyncStatus = 'failed';
      } else {
        reflectionSyncStatus = 'pending_refresh';
      }
    } else if (job && job.gameRev === game.gameRevision) {
      if (job.status === 'running') status = 'running';
      else if (job.status === 'pending') status = 'pending';
      else if (job.status === 'failed') status = 'failed';
      else if (reviewArt) {
        status = 'stale';
        staleReason = 'Match moves or post-game notes changed since this review was generated.';
      }
    } else if (reviewArt) {
      status = 'stale';
      staleReason = 'Match moves or post-game notes changed since this review was generated.';
    }

    return {
      gameId,
      status,
      ...(reflectionSyncStatus ? { reflectionSyncStatus } : {}),
      job,
      review,
      candidates,
      perceptionDelta,
      staleReason,
    };
  }

  async getReviewStatusesForGames(
    games: readonly GameListSummary[],
  ): Promise<ReadonlyMap<string, GameReviewStatus>> {
    const [reviewHeads, deltaHeads, latestJobs] = await Promise.all([
      this.repo.listArtifactHeads({ category: 'game_review' }),
      this.repo.listArtifactHeads({ category: 'perception_delta' }),
      this.repo.getLatestJobsByGame(
        games.map((g) => g.gameId),
        'post_game_review',
      ),
    ]);
    const headMap = new Map(reviewHeads.map((h) => [h.scopeKey, h]));
    const deltaMap = new Map(deltaHeads.map((h) => [h.scopeKey, h]));

    const out = new Map<string, GameReviewStatus>();
    for (const g of games) {
      const scopeKey = `game:${g.gameId}`;
      const head = headMap.get(scopeKey);
      const deltaHead = deltaMap.get(scopeKey);
      const job = latestJobs.get(g.gameId);
      if (g.phase !== 'finished') {
        out.set(g.gameId, head ? 'stale' : 'idle');
        continue;
      }
      if (head && deltaHead) {
        const [art, deltaArt] = await Promise.all([
          this.repo.getArtifact(head.artifactId),
          this.repo.getArtifact(deltaHead.artifactId),
        ]);
        if (art && deltaArt && art.gameRev === g.gameRevision && deltaArt.gameRev === g.gameRevision) {
          out.set(g.gameId, 'ready');
          continue;
        }
        if (art && deltaArt) {
          const parsedArt = safeJsonParse<GameReviewArtifactPayload>(art.payload);
          if (parsedArt?.gameplayFingerprint) {
            const fullGame = await this.repo.loadGame(g.gameId).catch(() => null);
            if (
              fullGame &&
              fullGame.phase === 'finished' &&
              computeGameplayFingerprint(fullGame) === parsedArt.gameplayFingerprint
            ) {
              out.set(g.gameId, 'ready');
              continue;
            }
          }
        }
      }
      if (
        job &&
        job.gameRev === g.gameRevision &&
        (job.status === 'running' || job.status === 'pending' || job.status === 'failed')
      ) {
        out.set(
          g.gameId,
          job.status === 'running' ? 'running' : job.status === 'pending' ? 'pending' : 'failed',
        );
        continue;
      }
      out.set(g.gameId, head ? 'stale' : 'idle');
    }
    return out;
  }

  async getOverview(): Promise<IntelligenceOverviewResponse> {
    const [heads, jobCounts, games] = await Promise.all([
      this.repo.listArtifactHeads(),
      this.repo.getJobStatusCounts('post_game_review'),
      this.repo.listGames(),
    ]);

    const concepts: ConceptComprehensionPayload[] = [];
    let tendency: TendencyArtifactPayload | null = null;
    const recentDeltas: PerceptionDeltaArtifactPayload[] = [];
    const liveFinishedIds = new Set(games.filter((g) => g.phase === 'finished').map((g) => g.gameId));
    const liveRevById = new Map(games.map((g) => [g.gameId, g.gameRevision]));

    for (const h of heads) {
      if (h.category === 'concept') {
        const art = await this.repo.getArtifact(h.artifactId);
        const parsed = art ? safeJsonParse<ConceptComprehensionPayload>(art.payload) : null;
        if (parsed) {
          const sanitizeNote = (note: string): string =>
            this.projectTextAllowed(note, 'classic', false)
              ? note
              : 'Completed comprehension reflection note.';
          concepts.push({
            ...parsed,
            recentEvidence: parsed.recentEvidence.map((ev) => ({
              ...ev,
              note: sanitizeNote(ev.note),
            })),
            ...(parsed.awardedExercises
              ? {
                  awardedExercises: parsed.awardedExercises.map((ex) => ({
                    ...ex,
                    snippet: {
                      ...ex.snippet,
                      note: sanitizeNote(ex.snippet.note),
                    },
                  })),
                }
              : {}),
          });
        }
      } else if (h.category === 'tendency' && h.scopeKey === 'global') {
        const art = await this.repo.getArtifact(h.artifactId);
        tendency = art ? safeJsonParse<TendencyArtifactPayload>(art.payload) : null;
      } else if (h.category === 'perception_delta' && recentDeltas.length < 10) {
        const art = await this.repo.getArtifact(h.artifactId);
        const parsed = art ? safeJsonParse<PerceptionDeltaArtifactPayload>(art.payload) : null;
        if (
          parsed &&
          liveFinishedIds.has(parsed.gameId) &&
          liveRevById.get(parsed.gameId) === parsed.gameRevision
        ) {
          recentDeltas.push(parsed);
        }
      }
    }

    const statuses = await this.getReviewStatusesForGames(games);
    const gamesWithReviewStatus = games.map((g) => ({
      gameId: g.gameId,
      status: statuses.get(g.gameId) ?? 'idle',
    }));

    return {
      storageSupported: true,
      pendingJobsCount: jobCounts.pending + jobCounts.running,
      failedJobsCount: jobCounts.failed,
      reviewedGamesCount: gamesWithReviewStatus.filter((g) => g.status === 'ready').length,
      concepts,
      tendency,
      recentDeltas,
      gamesWithReviewStatus,
    };
  }

  async getPromptContext(
    game: StoredGame,
    queryText?: string | null,
    options?: { readonly includePrivateNotes?: boolean },
  ): Promise<string | null> {
    if (game.settings.opponentMode === 'human_local') {
      return null;
    }
    const scopeMode = game.settings.flow === 'duel' ? 'duel_partner_only' : 'tutor';
    try {
      const retrieved = await retrieveHistoricalContext({
        repo: this.repo,
        catalog: this.catalog,
        personaId: game.settings.personaId,
        theme: game.settings.theme,
        spoilersEnabled: game.settings.spoilerSettings.spoilersEnabled,
        queryText,
        maxTokens: 450,
        includePrivateNotes: options?.includePrivateNotes,
        scopeMode,
      });

      if (retrieved.surfacedMemoryIds.length > 0 && options?.includePrivateNotes !== false) {
        const allowSpoilers =
          game.settings.theme === 'xianxia' &&
          game.settings.spoilerSettings.spoilersEnabled === true;
        const memScopeKey = buildPersonaMemoryScopeKey({
          personaId: game.settings.personaId,
          theme: game.settings.theme,
          spoilerEligible: allowSpoilers,
        });
        const memHead = await this.repo.getArtifactHead('persona_memory', memScopeKey);
        const memArt = memHead ? await this.repo.getArtifact(memHead.artifactId) : null;
        const memPayload = memArt
          ? safeJsonParse<PersonaMemoryArtifactPayload>(memArt.payload)
          : null;
        const memDeps = memArt ? await this.repo.getArtifactDependencies(memArt.artifactId) : [];
        if (
          memPayload &&
          memHead &&
          JSON.stringify(memPayload.lastSurfacedMemoryIds) !== JSON.stringify(retrieved.surfacedMemoryIds)
        ) {
          const rotated: PersonaMemoryArtifactPayload = {
            ...memPayload,
            lastSurfacedMemoryIds: retrieved.surfacedMemoryIds,
          };
          await this.repo
            .publishArtifact({
              category: 'persona_memory',
              scopeKey: memScopeKey,
              theme: game.settings.theme,
              spoilerEligible: allowSpoilers,
              modelMeta: INTELLIGENCE_PROMPT_VERSION,
              summary: rotated.relationshipSummary,
              payload: JSON.stringify(rotated),
              dependencies: memDeps.map((d) => ({
                sourceGameId: d.sourceGameId,
                sourceGameRev: d.sourceGameRev,
                sourceArtifactId: d.sourceArtifactId,
              })),
              expectedHeadVersion: memHead.version,
            })
            .catch(() => {});
        }
      }

      return retrieved.text.trim() ? retrieved.text : null;
    } catch {
      return null;
    }
  }

  async getPersonaMemories(
    personaId: string,
    theme: ThemeMode,
    spoilersEnabled: boolean,
  ): Promise<PersonaMemoriesResponse> {
    const effectiveSpoilers = theme === 'xianxia' && spoilersEnabled === true;
    const scopeKey = buildPersonaMemoryScopeKey({
      personaId,
      theme,
      spoilerEligible: effectiveSpoilers,
    });
    const head = await this.repo.getArtifactHead('persona_memory', scopeKey);
    const art = head ? await this.repo.getArtifact(head.artifactId) : null;
    const payload = art ? safeJsonParse<PersonaMemoryArtifactPayload>(art.payload) : null;
    return {
      personaId,
      theme,
      spoilersEnabled: effectiveSpoilers,
      payload,
    };
  }

  private async lookupProceduralPersona(
    personaId: string,
  ): Promise<{ readonly name: string; readonly classicCounterpartName: string } | null> {
    if (getPersonaById(this.catalog, personaId)) return null;
    const match = (await this.repo.listGames()).find((g) => g.personaId === personaId);
    if (!match) return null;
    const full = await this.repo.loadGame(match.gameId).catch(() => null);
    return full?.settings.proceduralPersona ?? null;
  }

  private resolvePersonaDisplayName(
    personaId: string,
    theme: ThemeMode,
    proceduralPersona?: { readonly name: string; readonly classicCounterpartName: string } | null,
  ): string {
    const curatedPersona = getPersonaById(this.catalog, personaId);
    if (theme === 'classic') {
      if (proceduralPersona?.classicCounterpartName) return proceduralPersona.classicCounterpartName;
      if (curatedPersona?.classicCounterpartName) return curatedPersona.classicCounterpartName;
    } else {
      if (proceduralPersona?.name) return proceduralPersona.name;
      if (curatedPersona?.name) return curatedPersona.name;
    }
    if (/^proc(?:edural)?[-_]/i.test(personaId)) {
      return 'Procedural Opponent';
    }
    return personaId
      .replace(/^(mentor|opponent)[-_]+/i, '')
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ') || 'Study Partner';
  }

  async updatePersonaMemory(
    personaId: string,
    req: UpdatePersonaMemoryRequest,
  ): Promise<PersonaMemoriesResponse> {
    const theme: ThemeMode = req.theme ?? 'xianxia';
    const effectiveSpoilers = theme === 'xianxia' && req.spoilersEnabled === true;
    const scope = { personaId, theme, spoilerEligible: effectiveSpoilers };
    const scopeKey = buildPersonaMemoryScopeKey(scope);
    const proceduralPersona = await this.lookupProceduralPersona(personaId);
    const displayName = this.resolvePersonaDisplayName(personaId, theme, proceduralPersona);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const head = await this.repo.getArtifactHead('persona_memory', scopeKey);
      const art = head ? await this.repo.getArtifact(head.artifactId) : null;
      const current = art ? safeJsonParse<PersonaMemoryArtifactPayload>(art.payload) : null;
      const prevDeps = art ? await this.repo.getArtifactDependencies(art.artifactId) : [];

      const updated = applyPersonaMemoryMutation(current, scope, req, displayName);
      const mappedDeps = prevDeps.map((d) => ({
        sourceGameId: d.sourceGameId,
        sourceGameRev: d.sourceGameRev,
        sourceArtifactId: d.sourceArtifactId,
      }));
      try {
        await this.repo.publishArtifact({
          category: 'persona_memory',
          scopeKey,
          theme,
          spoilerEligible: effectiveSpoilers,
          modelMeta: INTELLIGENCE_PROMPT_VERSION,
          summary: updated.relationshipSummary,
          payload: JSON.stringify(updated),
          dependencies: mappedDeps,
          expectedHeadVersion: head?.version ?? null,
        });
      } catch (err) {
        if (err instanceof ArtifactConcurrencyError && attempt < 2) {
          continue;
        }
        throw err;
      }

      const rebuiltPack = await buildContextPack({
        repo: this.repo,
        personaId,
        theme,
        spoilersEnabled: effectiveSpoilers,
      });
      await this.repo.publishArtifact({
        category: 'context_pack',
        scopeKey,
        theme,
        spoilerEligible: effectiveSpoilers,
        modelMeta: INTELLIGENCE_PROMPT_VERSION,
        summary: `Updated context pack for ${personaId} after memory edit`,
        payload: JSON.stringify(rebuiltPack),
        dependencies: mappedDeps,
      });

      return {
        personaId,
        theme,
        spoilersEnabled: effectiveSpoilers,
        payload: updated,
      };
    }

    throw new Error(`Exceeded optimistic retry limit updating persona memory "${personaId}"`);
  }

  async generateProgressReview(
    req: ProgressReviewRequest,
    aiConfig?: AiProviderConfig,
  ): Promise<ProgressReviewResponse> {
    return buildLongitudinalProgressReview({
      repo: this.repo,
      catalog: this.catalog,
      orchestrator: this.orchestrator,
      aiConfig,
      request: req,
    });
  }

  private rememberIssuedExercise(
    exercise: ComprehensionExercise,
    sourceGameRev: number,
    sourceGameplayFingerprint: string | null,
  ): void {
    this.issuedExercises.set(exercise.exerciseId, {
      exercise,
      sourceGameRev,
      sourceGameplayFingerprint,
      awarded: false,
    });
    if (this.issuedExercises.size > 500) {
      const oldestKey = this.issuedExercises.keys().next().value;
      if (oldestKey !== undefined) {
        this.issuedExercises.delete(oldestKey);
      }
    }
  }

  async generateExercise(req: GenerateExerciseRequest): Promise<ComprehensionExercise | null> {
    const games = await this.repo.listGames();
    const finished = games.filter((g) => g.phase === 'finished');
    const finishedById = new Map(finished.map((g) => [g.gameId, g]));
    const stratifyPool = (pool: readonly GameListSummary[], limit = 24): GameListSummary[] => {
      const byProfile = new Map<string, GameListSummary[]>();
      for (const g of [...pool].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
        const bucket = byProfile.get(g.humanSLProfile) ?? [];
        bucket.push(g);
        byProfile.set(g.humanSLProfile, bucket);
      }
      // Interleave newest and oldest inside each strength bucket for time + difficulty spread.
      const interleavedByProfile = new Map<string, GameListSummary[]>();
      for (const [profile, list] of byProfile.entries()) {
        const spread: GameListSummary[] = [];
        let lo = 0;
        let hi = list.length - 1;
        while (lo <= hi) {
          spread.push(list[lo]!);
          lo += 1;
          if (lo <= hi) {
            spread.push(list[hi]!);
            hi -= 1;
          }
        }
        interleavedByProfile.set(profile, spread);
      }
      const orderedProfiles = Array.from(interleavedByProfile.keys()).sort();
      const picked: GameListSummary[] = [];
      for (let round = 0; picked.length < limit; round += 1) {
        let addedAny = false;
        for (const profile of orderedProfiles) {
          const list = interleavedByProfile.get(profile)!;
          if (round < list.length) {
            picked.push(list[round]!);
            addedAny = true;
            if (picked.length >= limit) break;
          }
        }
        if (!addedAny) break;
      }
      return picked;
    };

    let targetSummaries: readonly GameListSummary[];
    if (req.gameId) {
      targetSummaries = games.filter((g) => g.gameId === req.gameId);
    } else {
      const matchingConceptIds = new Set<string>();
      if (req.conceptId && finished.length > 0) {
        const reviewHeads = await this.repo.listArtifactHeads({ category: 'game_review' });
        for (const head of reviewHeads) {
          const art = await this.repo.getArtifact(head.artifactId);
          const payload = art ? safeJsonParse<GameReviewArtifactPayload>(art.payload) : null;
          if (!payload) continue;
          const summary = finishedById.get(payload.gameId);
          if (!summary || summary.gameRevision !== payload.gameRevision) continue;
          if (
            payload.conceptObservations.some(
              (o) =>
                o.conceptId === req.conceptId &&
                o.observations > 0 &&
                (o.evaluatedObservations === undefined || o.evaluatedObservations > 0),
            )
          ) {
            matchingConceptIds.add(payload.gameId);
          }
        }
      }
      if (matchingConceptIds.size > 0) {
        const prioritized = stratifyPool(finished.filter((g) => matchingConceptIds.has(g.gameId)));
        const others = stratifyPool(finished.filter((g) => !matchingConceptIds.has(g.gameId)));
        targetSummaries = [...prioritized, ...others].slice(0, 24);
      } else {
        targetSummaries = stratifyPool(finished);
      }
    }
    const loaded: StoredGame[] = [];
    for (const summary of targetSummaries) {
      const g = await this.repo.loadGame(summary.gameId).catch(() => null);
      if (g) loaded.push(g);
    }
    const excludeKeys = Array.from(
      new Set([...this.recentExerciseKeys, ...(req.excludeKeys ?? [])]),
    );
    let generated = generateComprehensionExercise(loaded, {
      conceptId: req.conceptId,
      gameId: req.gameId,
      kind: req.kind,
      excludeKeys,
      theme: req.theme,
    });
    if (
      !req.gameId &&
      req.kind !== 'contextual_mastery' &&
      targetSummaries.length < finished.length &&
      (!generated || generated.origin === 'synthetic_corpus')
    ) {
      const loadedIds = new Set(targetSummaries.map((s) => s.gameId));
      const remaining = stratifyPool(
        finished.filter((s) => !loadedIds.has(s.gameId)),
        finished.length,
      );
      const overflowLoaded: StoredGame[] = [];
      for (const summary of remaining) {
        const g = await this.repo.loadGame(summary.gameId).catch(() => null);
        if (g) overflowLoaded.push(g);
      }
      const overflowEx = generateComprehensionExercise(overflowLoaded, {
        conceptId: req.conceptId,
        kind: req.kind,
        excludeKeys,
        theme: req.theme,
      });
      if (overflowEx && overflowEx.origin !== 'synthetic_corpus') {
        generated = overflowEx;
        loaded.push(...overflowLoaded);
      }
    }
    if (generated) {
      const posKey = buildExercisePositionKey(generated.sourceGameId, generated.sourceMoveNumber);
      this.recentExerciseKeys.push(posKey);
      if (this.recentExerciseKeys.length > 40) {
        this.recentExerciseKeys.splice(0, this.recentExerciseKeys.length - 40);
      }
      const source = loaded.find((g) => g.gameId === generated.sourceGameId);
      this.rememberIssuedExercise(
        generated,
        source?.gameRevision ?? 1,
        source ? computeGameplayFingerprint(source) : null,
      );
    }
    return generated;
  }

  async evaluateIssuedExercise(input: {
    readonly exerciseId: string;
    readonly selectedCoord?: string | null;
    readonly explanationText: string;
    readonly aiConfig?: AiProviderConfig;
  }): Promise<ComprehensionExerciseEvaluation> {
    const issued = this.issuedExercises.get(input.exerciseId);
    if (!issued) {
      throw new ExerciseNotFoundError(input.exerciseId);
    }
    if (!issued.exercise.sourceGameId.startsWith('novel:')) {
      const sourceGame = await this.repo.loadGame(issued.exercise.sourceGameId).catch(() => null);
      const gameplayUnchanged = Boolean(
        sourceGame &&
          sourceGame.phase === 'finished' &&
          (issued.sourceGameplayFingerprint
            ? computeGameplayFingerprint(sourceGame) === issued.sourceGameplayFingerprint
            : sourceGame.gameRevision === issued.sourceGameRev),
      );
      if (!gameplayUnchanged) {
        this.issuedExercises.delete(input.exerciseId);
        throw new ExerciseStaleError(
          `Source game "${issued.exercise.sourceGameId}" changed or was deleted since exercise generation`,
        );
      }
    }

    const evaluation = await this.evaluateExerciseInternal({
      exercise: issued.exercise,
      sourceGameRev: issued.sourceGameRev,
      sourceGameplayFingerprint: issued.sourceGameplayFingerprint,
      alreadyAwardedInMemory: issued.awarded,
      selectedCoord: input.selectedCoord,
      explanationText: input.explanationText,
      aiConfig: input.aiConfig,
    });
    if (evaluation.awardedEvidenceType !== null) {
      issued.awarded = true;
    }
    return evaluation;
  }

  async evaluateExercise(
    req: EvaluateExerciseRequest,
    aiConfig?: AiProviderConfig,
  ): Promise<ComprehensionExerciseEvaluation> {
    if (req.exerciseId && !req.exercise) {
      return this.evaluateIssuedExercise({
        exerciseId: req.exerciseId,
        selectedCoord: req.selectedCoord,
        explanationText: req.explanationText,
        aiConfig,
      });
    }
    const targetId = req.exerciseId ?? req.exercise?.exerciseId;
    if (!targetId) {
      throw new ExerciseNotFoundError('(missing exerciseId)');
    }
    const issued = this.issuedExercises.get(targetId);
    if (issued) {
      return this.evaluateIssuedExercise({
        exerciseId: targetId,
        selectedCoord: req.selectedCoord,
        explanationText: req.explanationText,
        aiConfig,
      });
    }
    if (!req.exercise) {
      throw new ExerciseNotFoundError(targetId);
    }
    const sourceGame = await this.repo.loadGame(req.exercise.sourceGameId).catch(() => null);
    return this.evaluateExerciseInternal({
      exercise: req.exercise,
      sourceGameRev: sourceGame?.gameRevision ?? 1,
      sourceGameplayFingerprint: sourceGame ? computeGameplayFingerprint(sourceGame) : null,
      alreadyAwardedInMemory: false,
      selectedCoord: req.selectedCoord,
      explanationText: req.explanationText,
      aiConfig,
    });
  }

  private async evaluateExerciseInternal(input: {
    readonly exercise: ComprehensionExercise;
    readonly sourceGameRev: number;
    readonly sourceGameplayFingerprint?: string | null;
    readonly alreadyAwardedInMemory: boolean;
    readonly selectedCoord?: string | null;
    readonly explanationText: string;
    readonly aiConfig?: AiProviderConfig;
  }): Promise<ComprehensionExerciseEvaluation> {
    const rawEval = await evaluateComprehensionResponse({
      exercise: input.exercise,
      selectedCoord: input.selectedCoord,
      explanationText: input.explanationText,
      orchestrator: this.orchestrator,
      aiConfig: input.aiConfig,
    });

    if (input.alreadyAwardedInMemory) {
      return {
        ...rawEval,
        awardedEvidenceType: null,
        feedback: `${rawEval.feedback} (This exercise attempt already recorded comprehension evidence.)`,
      };
    }

    if (rawEval.awardedEvidenceType) {
      const scopeKey = `concept:${input.exercise.conceptId}`;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const prevHead = await this.repo.getArtifactHead('concept', scopeKey);
        const prevArt = prevHead ? await this.repo.getArtifact(prevHead.artifactId) : null;
        const prevPayload = prevArt
          ? safeJsonParse<ConceptComprehensionPayload>(prevArt.payload)
          : null;
        const prevDeps = prevArt ? await this.repo.getArtifactDependencies(prevArt.artifactId) : [];

        if (prevPayload?.awardedExercises?.some((e) => e.exerciseId === input.exercise.exerciseId)) {
          return {
            ...rawEval,
            awardedEvidenceType: null,
            feedback: `${rawEval.feedback} (This exercise attempt already recorded comprehension evidence.)`,
          };
        }

        const rawNote = input.explanationText.slice(0, 120);
        const safeNote = this.projectTextAllowed(rawNote, 'classic', false)
          ? rawNote
          : 'Completed comprehension reflection exercise.';
        const snippet: ConceptEvidenceSnippet = {
          gameId: input.exercise.sourceGameId,
          moveNumber: input.exercise.sourceMoveNumber,
          coord: rawEval.selectedCoord ?? input.exercise.expectedSoundCoords[0] ?? 'pass',
          assisted: false,
          sound: rawEval.soundChoice,
          kind: rawEval.awardedEvidenceType === 'explanation' ? 'explanation' : 'exercise',
          note: safeNote,
        };
        const awardedRecord: AwardedExerciseEvidenceRecord = {
          exerciseId: input.exercise.exerciseId,
          sourceGameId: input.exercise.sourceGameId,
          sourceGameRev: input.sourceGameRev,
          ...(input.sourceGameplayFingerprint
            ? { sourceGameplayFingerprint: input.sourceGameplayFingerprint }
            : {}),
          awardedType: rawEval.awardedEvidenceType,
          snippet,
        };

        const reduced = reduceConceptComprehension(prevPayload, {
          gameId: input.exercise.sourceGameId,
          observation: {
            conceptId: input.exercise.conceptId,
            observations: 0,
            soundCount: 0,
            slipCount: 0,
            unassistedObservations: 0,
            unassistedSoundCount: 0,
            assistedObservations: 0,
            assistedSoundCount: 0,
            exampleMoveNumbers: [input.exercise.sourceMoveNumber],
          },
          evidenceSnippets: [snippet],
          explanationEvidenceDelta: rawEval.awardedEvidenceType === 'explanation' ? 1 : 0,
          transferEvidenceDelta: rawEval.awardedEvidenceType === 'transfer' ? 1 : 0,
          contextualEvidenceDelta: rawEval.awardedEvidenceType === 'contextual_mastery' ? 1 : 0,
          awardedExerciseRecord: awardedRecord,
        });

        try {
          await this.repo.publishArtifact({
            category: 'concept',
            scopeKey,
            confidence: reduced.next.confidence,
            coverage: reduced.next.coverage,
            modelMeta: INTELLIGENCE_PROMPT_VERSION,
            theme: 'classic',
            spoilerEligible: false,
            summary: `${input.exercise.conceptId}: updated from ${rawEval.awardedEvidenceType} exercise`,
            payload: JSON.stringify(reduced.next),
            dependencies: [
              ...prevDeps.map((d) => ({
                sourceGameId: d.sourceGameId,
                sourceGameRev: d.sourceGameRev,
                sourceArtifactId: d.sourceArtifactId,
              })),
              ...(input.exercise.sourceGameId.startsWith('novel:')
                ? []
                : [
                    {
                      sourceGameId: input.exercise.sourceGameId,
                      sourceGameRev: input.sourceGameRev,
                    },
                  ]),
            ],
            expectedHeadVersion: prevHead?.version ?? null,
          });
          break;
        } catch (err) {
          if (err instanceof ArtifactConcurrencyError && attempt < 2) {
            continue;
          }
          throw err;
        }
      }
    }

    return rawEval;
  }

  async listJournal(filter?: {
    readonly gameId?: string;
    readonly theme?: ThemeMode;
    readonly spoilersEnabled?: boolean;
  }): Promise<JournalListResponse> {
    const theme = filter?.theme;
    const effectiveTheme: ThemeMode = theme ?? 'xianxia';
    const allowSpoilers = theme !== 'classic' && filter?.spoilersEnabled === true;
    const [rawEntries, candHeads, allGames] = await Promise.all([
      this.repo.listJournalEntries({
        gameId: filter?.gameId,
        ...(allowSpoilers ? {} : { spoilerEligible: false }),
        limit: 100,
      }),
      this.repo.listArtifactHeads({
        category: 'journal_candidate',
        ...(filter?.gameId ? { scopeKeyPrefix: `game:${filter.gameId}` } : {}),
      }),
      this.repo.listGames(),
    ]);
    const gamePersonaById = new Map(allGames.map((g) => [g.gameId, g.personaId]));

    const entries: JournalEntryRecord[] = rawEntries
      .map((entry) => {
        if (effectiveTheme !== 'classic') return entry;
        const preferredPersonaId = entry.gameId ? gamePersonaById.get(entry.gameId) : undefined;
        const projNote = projectClassicPersonaNames(entry.playerNote, this.catalog, preferredPersonaId);
        const projSnap = entry.boardSnapshot
          ? projectClassicPersonaNames(entry.boardSnapshot, this.catalog, preferredPersonaId)
          : null;
        const projRefl = entry.mentorReflection
          ? projectClassicPersonaNames(entry.mentorReflection, this.catalog, preferredPersonaId)
          : null;
        const projDiag = entry.relevantDialogue
          ? projectClassicPersonaNames(entry.relevantDialogue, this.catalog, preferredPersonaId)
          : null;
        return {
          ...entry,
          playerNote: projNote,
          ...(projNote !== entry.playerNote ? { playerNoteProjected: true } : {}),
          boardSnapshot:
            projSnap && this.projectTextAllowed(projSnap, 'classic', false) ? projSnap : null,
          mentorReflection:
            projRefl && this.projectTextAllowed(projRefl, 'classic', false) ? projRefl : null,
          relevantDialogue:
            projDiag && this.projectTextAllowed(projDiag, 'classic', false) ? projDiag : null,
        };
      })
      .filter((entry) =>
        effectiveTheme === 'classic'
          ? this.projectTextAllowed(entry.playerNote, 'classic', false)
          : allowSpoilers || !entry.spoilerEligible,
      );

    const orderedHeads = [...candHeads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const candArtifacts = await Promise.all(orderedHeads.map((h) => this.repo.getArtifact(h.artifactId)));
    const seenCandidateIds = new Set<string>();
    const candidates: JournalCandidateItem[] = [];
    for (const art of candArtifacts) {
      if (!art) continue;
      if (filter?.gameId && art.gameId !== filter.gameId) continue;
      if (!allowSpoilers && art.spoilerEligible) continue;
      const parsed = safeJsonParse<JournalCandidateArtifactPayload>(art.payload);
      if (!parsed) continue;
      for (const cand of parsed.candidates) {
        if (cand.promotedEntryId || cand.dismissed === true) continue;
        if (seenCandidateIds.has(cand.candidateId)) continue;
        seenCandidateIds.add(cand.candidateId);
        candidates.push(
          this.projectJournalCandidate(
            cand,
            art.theme,
            effectiveTheme,
            allowSpoilers,
            gamePersonaById.get(cand.gameId),
          ),
        );
        if (candidates.length >= 50) break;
      }
      if (candidates.length >= 50) break;
    }

    return { entries, candidates };
  }

  async dismissJournalCandidate(
    gameId: string,
    candidateId: string,
  ): Promise<{ readonly dismissed: true }> {
    const scopeKey = `game:${gameId}`;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const candHead = await this.repo.getArtifactHead('journal_candidate', scopeKey);
      const candArt = candHead ? await this.repo.getArtifact(candHead.artifactId) : null;
      const candPayload = candArt
        ? safeJsonParse<JournalCandidateArtifactPayload>(candArt.payload)
        : null;
      const matched = candPayload?.candidates.find((c) => c.candidateId === candidateId);
      if (!candHead || !candArt || !candPayload || !matched) {
        throw new JournalValidationError(
          `Journal candidate "${candidateId}" not found for game "${gameId}"`,
        );
      }
      if (matched.dismissed === true) {
        return { dismissed: true };
      }
      const updatedCandidates = candPayload.candidates.map((c) =>
        c.candidateId === candidateId ? { ...c, dismissed: true } : c,
      );
      try {
        await this.repo.publishArtifact({
          category: 'journal_candidate',
          scopeKey,
          gameId,
          gameRev: candArt.gameRev,
          theme: candArt.theme,
          spoilerEligible: candArt.spoilerEligible,
          modelMeta: INTELLIGENCE_PROMPT_VERSION,
          summary: `Dismissed journal candidate ${candidateId}`,
          payload: JSON.stringify({ gameId, candidates: updatedCandidates }),
          dependencies: [{ sourceGameId: gameId, sourceGameRev: candArt.gameRev ?? 1 }],
          expectedHeadVersion: candHead.version,
        });
        return { dismissed: true };
      } catch (err) {
        if (err instanceof ArtifactConcurrencyError && attempt < 2) {
          continue;
        }
        throw err;
      }
    }
    throw new JournalValidationError(
      `Failed to dismiss journal candidate "${candidateId}" due to concurrent update`,
    );
  }

  async createJournalEntry(req: CreateJournalEntryRequest): Promise<JournalEntryRecord> {
    const entryId = `jrn_${crypto.randomUUID()}`;
    let theme: ThemeMode = req.theme ?? 'xianxia';
    let spoilerEligible = theme === 'xianxia' && req.spoilerEligible === true;
    let sourceArtifactId: string | null = req.sourceArtifactId ?? null;
    let claimedCandidateScope: {
      readonly gameId: string;
      readonly candidateId: string;
      readonly scopeKey: string;
    } | null = null;

    if (req.gameId) {
      const sourceGame = await this.repo.loadGame(req.gameId).catch(() => null);
      if (req.candidateId) {
        if (!sourceGame) {
          throw new JournalValidationError(`Cannot promote candidate for missing game "${req.gameId}"`);
        }
        const scopeKey = `game:${req.gameId}`;
        let claimed = false;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const latestHead = await this.repo.getArtifactHead('journal_candidate', scopeKey);
          const latestArt = latestHead ? await this.repo.getArtifact(latestHead.artifactId) : null;
          const latestPayload = latestArt
            ? safeJsonParse<JournalCandidateArtifactPayload>(latestArt.payload)
            : null;
          const matchedCand = latestPayload?.candidates.find((c) => c.candidateId === req.candidateId);
          if (!latestHead || !latestArt || !latestPayload || !matchedCand) {
            throw new JournalValidationError(
              `Journal candidate "${req.candidateId}" not found for game "${req.gameId}"`,
            );
          }
          if (matchedCand.promotedEntryId) {
            throw new JournalValidationError(
              `Journal candidate "${req.candidateId}" was already promoted`,
            );
          }
          if (matchedCand.dismissed === true) {
            throw new JournalValidationError(
              `Journal candidate "${req.candidateId}" was already dismissed`,
            );
          }
          // Inherit source artifact ID & classification from the canonical candidate/game.
          sourceArtifactId = latestArt.artifactId;
          theme = latestArt.theme;
          spoilerEligible = latestArt.theme === 'xianxia' && latestArt.spoilerEligible;

          const updatedCandidates = latestPayload.candidates.map((c) =>
            c.candidateId === req.candidateId ? { ...c, promotedEntryId: entryId } : c,
          );
          try {
            await this.repo.publishArtifact({
              category: 'journal_candidate',
              scopeKey,
              gameId: req.gameId,
              gameRev: latestArt.gameRev,
              theme: latestArt.theme,
              spoilerEligible: latestArt.spoilerEligible,
              modelMeta: INTELLIGENCE_PROMPT_VERSION,
              summary: `Promoted journal candidate ${req.candidateId} -> ${entryId}`,
              payload: JSON.stringify({ gameId: req.gameId, candidates: updatedCandidates }),
              dependencies: [{ sourceGameId: req.gameId, sourceGameRev: latestArt.gameRev ?? 1 }],
              expectedHeadVersion: latestHead.version,
            });
            claimed = true;
            claimedCandidateScope = { gameId: req.gameId, candidateId: req.candidateId, scopeKey };
            break;
          } catch (err) {
            if (err instanceof ArtifactConcurrencyError && attempt < 4) {
              continue;
            }
            throw err;
          }
        }
        if (!claimed) {
          throw new JournalValidationError(
            `Failed to claim journal candidate "${req.candidateId}" due to concurrent update`,
          );
        }
      } else if (sourceGame) {
        // Clamp caller flags to at most the source game's classification when Classic.
        if (sourceGame.settings.theme === 'classic') {
          theme = req.theme ?? 'classic';
          if (theme === 'classic') spoilerEligible = false;
        }
      }
    }

    let entry: JournalEntryRecord;
    try {
      entry = await this.repo.upsertJournalEntry({
        entryId,
        gameId: req.gameId ?? null,
        moveNo: req.moveNo ?? null,
        sourceArtifactId,
        conceptTags: req.conceptTags ?? [],
        boardSnapshot: req.boardSnapshot ?? null,
        relevantDialogue: req.relevantDialogue ?? null,
        playerNote: req.playerNote.trim(),
        mentorReflection: req.mentorReflection?.trim() ?? null,
        confirmedByPlayer: req.confirmedByPlayer ?? true,
        theme,
        spoilerEligible,
      });
    } catch (err) {
      if (claimedCandidateScope) {
        try {
          const head = await this.repo.getArtifactHead('journal_candidate', claimedCandidateScope.scopeKey);
          const art = head ? await this.repo.getArtifact(head.artifactId) : null;
          const payload = art ? safeJsonParse<JournalCandidateArtifactPayload>(art.payload) : null;
          if (head && art && payload) {
            const reverted = payload.candidates.map((c) =>
              c.candidateId === claimedCandidateScope.candidateId && c.promotedEntryId === entryId
                ? { ...c, promotedEntryId: null }
                : c,
            );
            await this.repo.publishArtifact({
              category: 'journal_candidate',
              scopeKey: claimedCandidateScope.scopeKey,
              gameId: claimedCandidateScope.gameId,
              gameRev: art.gameRev,
              theme: art.theme,
              spoilerEligible: art.spoilerEligible,
              modelMeta: INTELLIGENCE_PROMPT_VERSION,
              summary: `Rolled back journal candidate claim ${claimedCandidateScope.candidateId}`,
              payload: JSON.stringify({ gameId: claimedCandidateScope.gameId, candidates: reverted }),
              dependencies: [{ sourceGameId: claimedCandidateScope.gameId, sourceGameRev: art.gameRev ?? 1 }],
              expectedHeadVersion: head.version,
            });
          }
        } catch {
          // Best-effort rollback only; rethrow original write failure.
        }
      }
      throw err;
    }

    if (entry.confirmedByPlayer) {
      await this.refreshAllContextPacks(undefined, 'journal_updated').catch(() => {});
    }
    this.backupService?.scheduleBackup('journal_updated');

    return entry;
  }

  async updateJournalEntry(
    entryId: string,
    req: UpdateJournalEntryRequest,
  ): Promise<JournalEntryRecord> {
    if (req.playerNote !== undefined && !req.playerNote.trim()) {
      throw new JournalValidationError('playerNote must be non-empty');
    }
    const updated = await this.repo.patchJournalEntry(entryId, {
      ...(req.conceptTags !== undefined ? { conceptTags: req.conceptTags } : {}),
      ...(req.playerNote !== undefined ? { playerNote: req.playerNote.trim() } : {}),
      ...(req.mentorReflection !== undefined ? { mentorReflection: req.mentorReflection?.trim() ?? null } : {}),
      ...(req.confirmedByPlayer !== undefined ? { confirmedByPlayer: req.confirmedByPlayer } : {}),
    });
    await this.refreshAllContextPacks(undefined, 'journal_updated').catch(() => {});
    this.backupService?.scheduleBackup('journal_updated');
    return updated;
  }

  private async upsertExplicitJournalRequests(
    gameId: string,
    requests: readonly ExplicitJournalRequest[],
  ): Promise<number> {
    let inserted = 0;
    const existingIds = new Set<string>();
    const entries = await this.repo.listJournalEntries({ gameId, limit: 100 });
    for (const e of entries) {
      if (e.sourceArtifactId) existingIds.add(e.sourceArtifactId);
    }
    for (const req of requests) {
      if (existingIds.has(req.sourceArtifactId)) continue;
      if (!this.projectTextAllowed(req.playerNote, req.theme, req.spoilerEligible)) continue;
      await this.repo.upsertJournalEntry({
        entryId: `jrn_chat_${crypto.createHash('sha256').update(req.sourceArtifactId).digest('hex').slice(0, 24)}`,
        gameId,
        moveNo: req.moveNumber,
        sourceArtifactId: req.sourceArtifactId,
        conceptTags: [...req.conceptTags],
        boardSnapshot: req.boardSnapshot,
        relevantDialogue: req.relevantDialogue,
        playerNote: req.playerNote,
        mentorReflection: req.mentorReflection,
        confirmedByPlayer: true,
        theme: req.theme,
        spoilerEligible: req.spoilerEligible,
      });
      existingIds.add(req.sourceArtifactId);
      inserted += 1;
    }
    if (inserted > 0) {
      await this.refreshAllContextPacks(undefined, 'journal_updated').catch(() => {});
      this.backupService?.scheduleBackup('journal_updated');
    }
    return inserted;
  }

  async autoSaveJournalFromChat(input: {
    readonly game: StoredGame;
    readonly triggerMessage: string;
    readonly triggerEntryId?: string;
    readonly moveNumber?: number | null;
  }): Promise<JournalEntryRecord | null> {
    const intent = detectJournalSaveIntent(input.triggerMessage);
    if (!intent.matched) return null;

    const history = input.game.banterHistory;
    let triggerIdx = -1;
    if (input.triggerEntryId) {
      triggerIdx = history.findIndex((b) => b.entryId === input.triggerEntryId);
    }
    if (triggerIdx < 0) {
      const targetMsg = input.triggerMessage.trim();
      for (let i = history.length - 1; i >= 0; i -= 1) {
        const entry = history[i]!;
        if (entry.speakerRole === 'player' && entry.message.trim() === targetMsg) {
          triggerIdx = i;
          break;
        }
      }
    }
    if (triggerIdx < 0) return null;

    const triggerEntry = history[triggerIdx]!;
    let targetEntry = undefined;
    if (intent.target === 'previous_ai') {
      for (let j = triggerIdx - 1; j >= 0; j -= 1) {
        if (history[j]!.speakerRole === 'ai') {
          targetEntry = history[j];
          break;
        }
      }
    } else {
      targetEntry = history.find(
        (b, idx) => idx > triggerIdx && b.turnId === triggerEntry.turnId && b.speakerRole === 'ai',
      );
    }
    if (!targetEntry) return null;

    const theme = input.game.settings.theme;
    const allowSpoilers =
      theme === 'xianxia' && input.game.settings.spoilerSettings.spoilersEnabled === true;
    const eligibleTarget = filterEligibleHistory(
      [{ ...targetEntry, id: targetEntry.entryId }],
      input.game.settings.spoilerSettings,
      theme,
    );
    if (eligibleTarget.length === 0) return null;
    if (
      theme === 'classic' &&
      (targetEntry.theme === 'xianxia' ||
        triggerEntry.theme === 'xianxia' ||
        textContainsXianxiaTerms(targetEntry.message) ||
        textContainsXianxiaTerms(triggerEntry.message))
    ) {
      return null;
    }
    const isLore =
      targetEntry.containsReminiscenceLore === true ||
      containsSpoilerOrLoreTerms(targetEntry.message, this.catalog) ||
      containsSpoilerOrLoreTerms(triggerEntry.message, this.catalog);
    if (!allowSpoilers && isLore) return null;

    const sourceArtifactId = `chat_save:${input.game.gameId}:${targetEntry.entryId}`;
    const existing = await this.repo.listJournalEntries({
      gameId: input.game.gameId,
      limit: 100,
    });
    const alreadySaved = existing.find((e) => e.sourceArtifactId === sourceArtifactId);
    if (alreadySaved) return alreadySaved;

    const matchingTurn = input.game.turns.find((t) => t.turnNumber === targetEntry!.turnNumber);
    const moveNumber =
      input.moveNumber ??
      matchingTurn?.playerMoveNumber ??
      (targetEntry.turnNumber > 0 ? targetEntry.turnNumber : null);
    const conceptTags = inferConceptTagsFromText(`${triggerEntry.message}\n${targetEntry.message}`);
    const personaDisplayName = this.resolvePersonaDisplayName(
      input.game.settings.personaId,
      theme,
      input.game.settings.proceduralPersona,
    );
    const rankShort = input.game.settings.humanSLProfile.replace('rank_', '');
    const coordSuffix = matchingTurn ? ` (${matchingTurn.playerMoveGtp})` : '';
    const boardSnapshot =
      moveNumber !== null
        ? `${input.game.rules.boardSize}×${input.game.rules.boardSize} vs ${personaDisplayName} (${rankShort}) · Move #${moveNumber}${coordSuffix}`
        : `${input.game.rules.boardSize}×${input.game.rules.boardSize} vs ${personaDisplayName} (${rankShort})`;

    const entry = await this.repo.upsertJournalEntry({
      entryId: `jrn_chat_${crypto.createHash('sha256').update(sourceArtifactId).digest('hex').slice(0, 24)}`,
      gameId: input.game.gameId,
      moveNo: moveNumber,
      sourceArtifactId,
      conceptTags: [...conceptTags],
      boardSnapshot,
      relevantDialogue: `${personaDisplayName}: ${targetEntry.message.trim()}`,
      playerNote: targetEntry.message.trim(),
      mentorReflection: `Saved from your request during the match: "${triggerEntry.message.trim().slice(0, 220)}"`,
      confirmedByPlayer: true,
      theme,
      spoilerEligible: allowSpoilers && isLore,
    });
    await this.refreshAllContextPacks(undefined, 'journal_updated').catch(() => {});
    this.backupService?.scheduleBackup('journal_updated');
    return entry;
  }

  async deleteJournalEntry(entryId: string): Promise<boolean> {
    const deleted = await this.repo.deleteJournalEntry(entryId);
    if (deleted) {
      await this.refreshAllContextPacks(undefined, 'journal_updated').catch(() => {});
      this.backupService?.scheduleBackup('journal_updated');
    }
    return deleted;
  }
}

export { isMoveSound };
