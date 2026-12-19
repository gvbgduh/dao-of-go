import crypto from 'node:crypto';
import type {
  AiProviderConfig,
  ArtifactRecord,
  BackgroundJobRecord,
  ComprehensionExercise,
  ComprehensionExerciseEvaluation,
  ConceptComprehensionPayload,
  ConceptEvidenceSnippet,
  ContextPackArtifactPayload,
  CreateJournalEntryRequest,
  CuratedRosterCatalog,
  EvaluateExerciseRequest,
  GameListSummary,
  GameReviewArtifactPayload,
  GameReviewStatus,
  GameReviewStatusResponse,
  GenerateExerciseRequest,
  IntelligenceOverviewResponse,
  JournalCandidateArtifactPayload,
  JournalEntryRecord,
  JournalListResponse,
  PerceptionDeltaArtifactPayload,
  PerceptionDeltaItem,
  PersonaMemoriesResponse,
  PersonaMemoryArtifactPayload,
  ProgressReviewRequest,
  ProgressReviewResponse,
  StoredGame,
  TendencyArtifactPayload,
  ThemeMode,
  UpdateJournalEntryRequest,
  UpdatePersonaMemoryRequest,
} from '@dao-of-go/shared';
import { getPersonaById } from '@dao-of-go/shared';
import type { AiOrchestrator } from '../ai/orchestrator.js';
import type { BackupService } from '../backup/backup-service.js';
import type { SqliteGameRepository } from '../repository/sqlite-repository.js';
import { GameNotFoundError } from '../repository/types.js';
import {
  evaluateComprehensionResponse,
  generateComprehensionExercise,
  reduceConceptComprehension,
} from './comprehension.js';
import { extractGameEvidence, isMoveSound } from './deterministic-extractor.js';
import {
  applyPersonaMemoryMutation,
  buildPersonaMemoryScopeKey,
  reducePersonaMemories,
} from './persona-memory.js';
import {
  buildContextPack,
  buildLongitudinalProgressReview,
  buildTendencyArtifact,
  retrieveHistoricalContext,
} from './retrieval.js';

export const INTELLIGENCE_PROMPT_VERSION = 'm9-pipeline-v1';

function safeJsonParse<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export interface IntelligenceServiceOptions {
  readonly repo: SqliteGameRepository;
  readonly catalog: CuratedRosterCatalog;
  readonly orchestrator?: AiOrchestrator;
  readonly backupService?: BackupService | null;
  readonly autoStartWorker?: boolean;
}

export class IntelligenceService {
  readonly repo: SqliteGameRepository;
  readonly catalog: CuratedRosterCatalog;
  readonly orchestrator?: AiOrchestrator;
  readonly backupService: BackupService | null;
  private readonly autoStartWorker: boolean;
  private drainPromise: Promise<void> | null = null;
  private rerunDrain = false;
  private closing = false;

  constructor(options: IntelligenceServiceOptions) {
    this.repo = options.repo;
    this.catalog = options.catalog;
    this.orchestrator = options.orchestrator;
    this.backupService = options.backupService ?? null;
    this.autoStartWorker = options.autoStartWorker ?? true;
  }

  async close(): Promise<void> {
    this.closing = true;
    while (this.drainPromise) {
      await this.drainPromise.catch(() => {});
    }
  }

  async enqueuePostGameReview(
    gameId: string,
    gameRevision: number,
    trigger = 'game_finalized',
  ): Promise<BackgroundJobRecord> {
    const res = await this.repo.enqueueJob({
      idempotencyKey: `post_game_review:${gameId}:${gameRevision}`,
      kind: 'post_game_review',
      gameId,
      gameRev: gameRevision,
      maxAttempts: 3,
      payload: JSON.stringify({ trigger }),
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
    if (existingJob && (existingJob.status === 'failed' || existingJob.status === 'cancelled') && existingJob.gameRev === game.gameRevision) {
      await this.repo.requeueJob(existingJob.jobId);
      if (this.autoStartWorker && !this.closing) {
        this.scheduleDrain();
      }
    } else {
      await this.enqueuePostGameReview(gameId, game.gameRevision, 'manual_retry');
    }
    return this.getGameReviewStatus(gameId);
  }

  async catchUpStaleReviews(options?: { readonly maxGames?: number }): Promise<number> {
    if (this.closing) return 0;
    const maxGames = options?.maxGames ?? 2;
    const games = await this.repo.listGames();
    let enqueued = 0;

    for (const summary of games) {
      if (enqueued >= maxGames) break;
      if (summary.phase !== 'finished') continue;

      const head = await this.repo.getArtifactHead('game_review', `game:${summary.gameId}`);
      const headArtifact = head ? await this.repo.getArtifact(head.artifactId) : null;
      const isFresh = headArtifact !== null && headArtifact.gameRev === summary.gameRevision;
      if (isFresh) continue;

      const latestJob = await this.repo.getLatestJobForGame(summary.gameId, 'post_game_review');
      if (
        latestJob &&
        latestJob.gameRev === summary.gameRevision &&
        (latestJob.status === 'pending' || latestJob.status === 'running' || latestJob.status === 'failed')
      ) {
        continue;
      }

      await this.enqueuePostGameReview(summary.gameId, summary.gameRevision, 'catch_up');
      enqueued += 1;
    }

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

    // Recompute global rollups (tendency, concept, context_pack) cleanly from remaining finished games.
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

    const activeReviews: GameReviewArtifactPayload[] = [];
    for (const summary of activeFinished) {
      const head = await this.repo.getArtifactHead('game_review', `game:${summary.gameId}`);
      if (!head) continue;
      const art = await this.repo.getArtifact(head.artifactId);
      const parsed = art ? safeJsonParse<GameReviewArtifactPayload>(art.payload) : null;
      if (parsed && art?.gameRev === summary.gameRevision) {
        activeReviews.push(parsed);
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

    // Reconcile concept heads cleanly across remaining active finished games.
    const conceptHeads = await this.repo.listArtifactHeads({ category: 'concept' });
    const loadedActiveGames = await Promise.all(
      activeFinished.map((s) => this.repo.loadGame(s.gameId).catch(() => null)),
    );
    const validGames = loadedActiveGames.filter((g): g is StoredGame => g !== null);

    for (const head of conceptHeads) {
      const deps = await this.repo.getArtifactDependencies(head.artifactId);
      if (!deps.some((d) => d.sourceGameId === invalidatedGameId)) continue;

      const conceptId = head.scopeKey.replace(/^concept:/, '');
      let accum: ConceptComprehensionPayload | null = null;
      const newDeps: Array<{ sourceGameId: string; sourceGameRev: number }> = [];
      for (const g of validGames) {
        const extracted = extractGameEvidence(g, this.catalog);
        const obs = extracted.conceptObservations.find((o) => o.conceptId === conceptId);
        if (!obs) continue;
        const snippets: ConceptEvidenceSnippet[] = extracted.turnEvidences
          .filter((t) => t.concepts.includes(obs.conceptId))
          .slice(0, 3)
          .map((t) => ({
            gameId: g.gameId,
            moveNumber: t.moveNumber,
            coord: t.coord,
            assisted: t.assisted,
            sound: t.moveQuality === 'brilliant' || t.moveQuality === 'good',
            kind: 'play',
            note: t.tacticalSummary,
          }));
        accum = reduceConceptComprehension(accum, {
          gameId: g.gameId,
          observation: obs,
          evidenceSnippets: snippets,
        }).next;
        newDeps.push({ sourceGameId: g.gameId, sourceGameRev: g.gameRevision });
      }

      if (accum) {
        await this.repo.publishArtifact({
          category: 'concept',
          scopeKey: head.scopeKey,
          confidence: accum.confidence,
          coverage: accum.coverage,
          modelMeta: INTELLIGENCE_PROMPT_VERSION,
          theme: 'classic',
          spoilerEligible: false,
          summary: `Reconciled ${conceptId} after ${reason} of ${invalidatedGameId}: stage=${accum.stage}`,
          payload: JSON.stringify({
            ...accum,
            whyChanged: `Reconciled after ${reason} of game ${invalidatedGameId}`,
          }),
          dependencies: newDeps,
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
            recentEvidence: [],
            whyChanged: `Cleared invalidated evidence from game ${invalidatedGameId}`,
          }),
          dependencies: [],
        });
      }
    }

    // Reconcile persona_memory heads that depended on the invalidated game by stripping its memories.
    const memHeads = await this.repo.listArtifactHeads({ category: 'persona_memory' });
    for (const head of memHeads) {
      const deps = await this.repo.getArtifactDependencies(head.artifactId);
      if (!deps.some((d) => d.sourceGameId === invalidatedGameId)) continue;
      const art = await this.repo.getArtifact(head.artifactId);
      const prevMem = art ? safeJsonParse<PersonaMemoryArtifactPayload>(art.payload) : null;
      if (!prevMem) continue;
      const filteredMemories = prevMem.memories.filter(
        (m) => m.sourceGameId !== invalidatedGameId,
      );
      await this.repo.publishArtifact({
        category: 'persona_memory',
        scopeKey: head.scopeKey,
        theme: prevMem.theme,
        spoilerEligible: prevMem.spoilerEligible,
        modelMeta: INTELLIGENCE_PROMPT_VERSION,
        summary: `Reconciled memories for ${prevMem.personaId} after ${reason} of ${invalidatedGameId}`,
        payload: JSON.stringify({
          ...prevMem,
          memories: filteredMemories,
          relationshipSummary:
            filteredMemories.length === 0
              ? `No active memories recorded for ${prevMem.personaId} yet.`
              : `${filteredMemories.filter((m) => !m.suppressed).length} grounded memory items retained.`,
        }),
        dependencies: deps.filter((d) => d.sourceGameId !== invalidatedGameId),
      });
    }

    // Refresh any context_pack heads cleanly.
    const packHeads = await this.repo.listArtifactHeads({ category: 'context_pack' });
    for (const head of packHeads) {
      const deps = await this.repo.getArtifactDependencies(head.artifactId);
      if (!deps.some((d) => d.sourceGameId === invalidatedGameId)) continue;
      const art = await this.repo.getArtifact(head.artifactId);
      const prevPack = art ? safeJsonParse<ContextPackArtifactPayload>(art.payload) : null;
      if (!prevPack) continue;
      const rebuilt = await buildContextPack({
        repo: this.repo,
        personaId: prevPack.personaId,
        theme: prevPack.theme,
        spoilersEnabled: prevPack.spoilerEligible,
      });
      await this.repo.publishArtifact({
        category: 'context_pack',
        scopeKey: head.scopeKey,
        theme: prevPack.theme,
        spoilerEligible: prevPack.spoilerEligible,
        modelMeta: INTELLIGENCE_PROMPT_VERSION,
        summary: `Reconciled context pack for ${prevPack.personaId} after ${reason} of ${invalidatedGameId}`,
        payload: JSON.stringify(rebuilt),
        dependencies: deps.filter((d) => d.sourceGameId !== invalidatedGameId),
      });
    }
  }

  private scheduleDrain(): void {
    if (this.closing) return;
    if (this.drainPromise) {
      this.rerunDrain = true;
      return;
    }
    this.drainPromise = (async () => {
      try {
        do {
          this.rerunDrain = false;
          await this.processAllPendingJobs(8);
        } while (this.rerunDrain && !this.closing);
      } catch (err) {
        console.warn('[dao-of-go] Intelligence worker error:', err);
      } finally {
        this.drainPromise = null;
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
    const job = await this.repo.leaseNextJob({
      kinds: ['post_game_review'],
      nowIso: options?.nowIso,
      leaseDurationMs: options?.leaseDurationMs ?? 60_000,
    });
    if (!job) return false;

    try {
      await this.runPostGameReviewJob(job.jobId, job.gameId, job.gameRev);
      await this.repo.completeJob(job.jobId, { leaseToken: job.leaseToken });
      this.backupService?.scheduleBackup('intelligence_updated');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const retryDelayMs = Math.min(300_000, 5_000 * 2 ** Math.max(0, job.attempts - 1));
      await this.repo.failJob(job.jobId, msg, {
        leaseToken: job.leaseToken,
        retryDelayMs,
      });
      return true;
    }
  }

  private async runPostGameReviewJob(
    _jobId: string,
    gameId: string | null,
    _expectedRev: number | null,
  ): Promise<void> {
    if (!gameId) throw new Error('post_game_review job missing gameId');

    let game: StoredGame;
    try {
      game = await this.repo.loadGame(gameId);
    } catch (err) {
      if (err instanceof GameNotFoundError) return;
      throw err;
    }
    if (game.phase !== 'finished') return;

    const reviewScopeKey = `game:${game.gameId}`;
    const existingReviewHead = await this.repo.getArtifactHead('game_review', reviewScopeKey);
    const existingReviewArt = existingReviewHead
      ? await this.repo.getArtifact(existingReviewHead.artifactId)
      : null;

    if (existingReviewArt && existingReviewArt.gameRev === game.gameRevision) {
      // Explicit idempotent no-op for unchanged canonical revision.
      return;
    }

    const extracted = extractGameEvidence(game, this.catalog);
    const allowSpoilers =
      game.settings.theme === 'xianxia' && game.settings.spoilerSettings.spoilersEnabled === true;
    const gameDep = { sourceGameId: game.gameId, sourceGameRev: game.gameRevision };
    const deltas: PerceptionDeltaItem[] = [];

    let mentorSummary = extracted.deterministicSummary;
    let llmSynthesized = false;
    let modelMeta: string | null = null;

    if (this.orchestrator && game.settings.aiConfig.providerId !== 'offline_demo') {
      const llmOutcome = await this.orchestrator.executeStructuredJson<{
        readonly mentorSummary: string;
      }>({
        aiConfig: game.settings.aiConfig,
        theme: game.settings.theme,
        spoilerSettings: game.settings.spoilerSettings,
        prompt: [
          `Summarize this completed Go game in character (${game.settings.theme} theme, 2-4 sentences). Never equate assisted moves with unassisted mastery.`,
          `Deterministic overview: ${extracted.deterministicSummary}`,
          `Turning points: ${extracted.turningPoints.map((tp) => `M${tp.moveNumber} ${tp.coord} (${tp.tacticalSummary})`).join('; ') || 'none'}`,
          `Strong moments: ${extracted.strongMoments.map((sm) => `M${sm.moveNumber} ${sm.coord}`).join('; ') || 'none'}`,
          'Return strict JSON {"mentorSummary":"..."}.',
        ].join('\n'),
        outputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['mentorSummary'],
          properties: {
            mentorSummary: { type: 'string', minLength: 1, maxLength: 900 },
          },
        },
        parse: (parsed) => {
          if (!parsed || typeof parsed !== 'object') throw new Error('Expected object');
          const m = (parsed as { mentorSummary?: unknown }).mentorSummary;
          if (typeof m !== 'string' || !m.trim()) throw new Error('Missing mentorSummary');
          return { mentorSummary: m.trim() };
        },
        extractLeakageText: (d) => d.mentorSummary,
      });

      if (llmOutcome.ok) {
        mentorSummary = llmOutcome.data.mentorSummary;
        llmSynthesized = true;
        modelMeta = `${llmOutcome.providerId}:${llmOutcome.model ?? 'default'}`;
      }
    }

    const reviewPayload: GameReviewArtifactPayload = {
      gameId: extracted.gameId,
      gameRevision: extracted.gameRevision,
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
      mentorSummary,
      llmSynthesized,
      modelMeta,
      promptVersion: INTELLIGENCE_PROMPT_VERSION,
    };

    const publishedReview = await this.repo.publishArtifact({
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
    });
    deltas.push({
      category: 'game_review',
      scopeKey: reviewScopeKey,
      action: existingReviewHead ? 'updated' : 'created',
      previousVersion: existingReviewHead?.version ?? null,
      newVersion: publishedReview.version,
      whyChanged: `Generated post-game review for game ${game.gameId} (rev ${game.gameRevision})`,
    });

    // Publish journal_candidate artifact (separate from player-confirmed journal_entries).
    const candScopeKey = `game:${game.gameId}`;
    const prevCandHead = await this.repo.getArtifactHead('journal_candidate', candScopeKey);
    const candPayload: JournalCandidateArtifactPayload = {
      gameId: game.gameId,
      candidates: extracted.journalCandidates,
    };
    const publishedCand = await this.repo.publishArtifact({
      category: 'journal_candidate',
      scopeKey: candScopeKey,
      gameId: game.gameId,
      gameRev: game.gameRevision,
      confidence: 0.75,
      coverage: extracted.journalCandidates.length > 0 ? 'emerging' : 'sparse',
      modelMeta: INTELLIGENCE_PROMPT_VERSION,
      theme: game.settings.theme,
      spoilerEligible: allowSpoilers,
      summary: `${extracted.journalCandidates.length} optional journal candidate(s) from ${game.gameId}`,
      payload: JSON.stringify(candPayload),
      dependencies: [gameDep, { ...gameDep, sourceArtifactId: publishedReview.artifactId }],
    });
    deltas.push({
      category: 'journal_candidate',
      scopeKey: candScopeKey,
      action: prevCandHead ? 'updated' : 'created',
      previousVersion: prevCandHead?.version ?? null,
      newVersion: publishedCand.version,
      whyChanged: `Extracted ${extracted.journalCandidates.length} non-intrusive journal candidate(s)`,
    });

    // Incremental REDUCE: Concept comprehension per observed concept.
    for (const obs of extracted.conceptObservations) {
      const scopeKey = `concept:${obs.conceptId}`;
      const prevHead = await this.repo.getArtifactHead('concept', scopeKey);
      const prevArt = prevHead ? await this.repo.getArtifact(prevHead.artifactId) : null;
      const prevPayload = prevArt
        ? safeJsonParse<ConceptComprehensionPayload>(prevArt.payload)
        : null;
      const prevDeps = prevArt ? await this.repo.getArtifactDependencies(prevArt.artifactId) : [];

      if (prevDeps.some((d) => d.sourceGameId === game.gameId && d.sourceGameRev === game.gameRevision)) {
        deltas.push({
          category: 'concept',
          scopeKey,
          action: 'noop',
          previousVersion: prevHead?.version ?? null,
          newVersion: prevHead?.version ?? 0,
          whyChanged: `Already incorporated game ${game.gameId} rev ${game.gameRevision}`,
        });
        continue;
      }

      const snippets: ConceptEvidenceSnippet[] = extracted.turnEvidences
        .filter((t) => t.concepts.includes(obs.conceptId))
        .slice(0, 3)
        .map((t) => ({
          gameId: game.gameId,
          moveNumber: t.moveNumber,
          coord: t.coord,
          assisted: t.assisted,
          sound:
            t.moveQuality === 'brilliant' ||
            t.moveQuality === 'good' ||
            ((t.scoreLoss ?? 99) <= 0.8 && t.moveQuality !== 'mistake' && t.moveQuality !== 'blunder'),
          kind: 'play',
          note: t.tacticalSummary,
        }));

      const reduced = reduceConceptComprehension(prevPayload, {
        gameId: game.gameId,
        observation: obs,
        evidenceSnippets: snippets,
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

      const publishedConcept = await this.repo.publishArtifact({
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
          { ...gameDep, sourceArtifactId: publishedReview.artifactId },
        ],
      });
      deltas.push({
        category: 'concept',
        scopeKey,
        action: prevHead ? 'updated' : 'created',
        previousVersion: prevHead?.version ?? null,
        newVersion: publishedConcept.version,
        whyChanged: reduced.whyChanged,
      });
    }

    // Incremental REDUCE: Global tendency profile across active game_review heads.
    const reviewHeads = await this.repo.listArtifactHeads({ category: 'game_review' });
    const allReviews: GameReviewArtifactPayload[] = [];
    const reviewDeps: Array<{ sourceGameId: string; sourceGameRev: number; sourceArtifactId: string }> = [];
    for (const rh of reviewHeads) {
      const art = await this.repo.getArtifact(rh.artifactId);
      const parsed = art ? safeJsonParse<GameReviewArtifactPayload>(art.payload) : null;
      if (parsed && art) {
        allReviews.push(parsed);
        reviewDeps.push({
          sourceGameId: parsed.gameId,
          sourceGameRev: parsed.gameRevision,
          sourceArtifactId: art.artifactId,
        });
      }
    }
    const prevTendencyHead = await this.repo.getArtifactHead('tendency', 'global');
    const prevTendencyArt = prevTendencyHead
      ? await this.repo.getArtifact(prevTendencyHead.artifactId)
      : null;
    const prevTendency = prevTendencyArt
      ? safeJsonParse<TendencyArtifactPayload>(prevTendencyArt.payload)
      : null;

    const tendencyReduced = buildTendencyArtifact(allReviews, prevTendency);
    if (tendencyReduced.changed || !prevTendencyHead) {
      const publishedTendency = await this.repo.publishArtifact({
        category: 'tendency',
        scopeKey: 'global',
        gameId: game.gameId,
        gameRev: game.gameRevision,
        confidence: allReviews.length >= 3 ? 0.85 : 0.45,
        coverage: allReviews.length >= 3 ? 'solid' : 'sparse',
        modelMeta: INTELLIGENCE_PROMPT_VERSION,
        theme: 'classic',
        spoilerEligible: false,
        summary: tendencyReduced.payload.narrativeSummary,
        payload: JSON.stringify(tendencyReduced.payload),
        dependencies: reviewDeps,
      });
      deltas.push({
        category: 'tendency',
        scopeKey: 'global',
        action: prevTendencyHead ? 'updated' : 'created',
        previousVersion: prevTendencyHead?.version ?? null,
        newVersion: publishedTendency.version,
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

    // Incremental REDUCE: Persona-scoped memories (strictly separated by personaId, theme, spoilerEligible).
    const personaScope = {
      personaId: game.settings.personaId,
      theme: game.settings.theme,
      spoilerEligible: allowSpoilers,
    };
    const memScopeKey = buildPersonaMemoryScopeKey(personaScope);
    const prevMemHead = await this.repo.getArtifactHead('persona_memory', memScopeKey);
    const prevMemArt = prevMemHead ? await this.repo.getArtifact(prevMemHead.artifactId) : null;
    const prevMemPayload = prevMemArt
      ? safeJsonParse<PersonaMemoryArtifactPayload>(prevMemArt.payload)
      : null;
    const prevMemDeps = prevMemArt ? await this.repo.getArtifactDependencies(prevMemArt.artifactId) : [];

    const curatedPersona = getPersonaById(this.catalog, game.settings.personaId);
    const personaDisplayName =
      game.settings.theme === 'classic'
        ? (game.settings.proceduralPersona?.classicCounterpartName ??
            curatedPersona?.classicCounterpartName ??
            game.settings.personaId)
        : (game.settings.proceduralPersona?.name ??
            curatedPersona?.name ??
            game.settings.personaId);

    const memReduced = reducePersonaMemories(
      prevMemPayload,
      {
        gameId: game.gameId,
        moments: extracted.personaMoments,
        personaDisplayName,
      },
      personaScope,
    );
    if (memReduced.changed) {
      const publishedMem = await this.repo.publishArtifact({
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
      });
      deltas.push({
        category: 'persona_memory',
        scopeKey: memScopeKey,
        action: prevMemHead ? 'updated' : 'created',
        previousVersion: prevMemHead?.version ?? null,
        newVersion: publishedMem.version,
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

    // Incremental REDUCE: Compact context_pack for future game retrieval.
    const prevPackHead = await this.repo.getArtifactHead('context_pack', memScopeKey);
    const prevPackArt = prevPackHead ? await this.repo.getArtifact(prevPackHead.artifactId) : null;
    const prevPackPayload = prevPackArt ? safeJsonParse<Record<string, unknown>>(prevPackArt.payload) : null;
    const nextPack = await buildContextPack({
      repo: this.repo,
      personaId: game.settings.personaId,
      theme: game.settings.theme,
      spoilersEnabled: allowSpoilers,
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
      const publishedPack = await this.repo.publishArtifact({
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
      });
      deltas.push({
        category: 'context_pack',
        scopeKey: memScopeKey,
        action: prevPackHead ? 'updated' : 'created',
        previousVersion: prevPackHead?.version ?? null,
        newVersion: publishedPack.version,
        whyChanged: `Published updated compact context pack (~${nextPack.tokenEstimate} tokens)`,
      });
    }

    // Record perception_delta provenance artifact.
    const deltaPayload: PerceptionDeltaArtifactPayload = {
      gameId: game.gameId,
      gameRevision: game.gameRevision,
      changes: deltas,
    };
    await this.repo.publishArtifact({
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
    });
  }

  async getGameReviewStatus(gameId: string): Promise<GameReviewStatusResponse> {
    const game = await this.repo.loadGame(gameId);
    const scopeKey = `game:${gameId}`;
    const job = await this.repo.getLatestJobForGame(gameId, 'post_game_review');

    const reviewHead = await this.repo.getArtifactHead('game_review', scopeKey);
    const reviewArt = reviewHead ? await this.repo.getArtifact(reviewHead.artifactId) : null;
    const review = reviewArt ? safeJsonParse<GameReviewArtifactPayload>(reviewArt.payload) : null;

    const candHead = await this.repo.getArtifactHead('journal_candidate', scopeKey);
    const candArt = candHead ? await this.repo.getArtifact(candHead.artifactId) : null;
    const candPayload = candArt
      ? safeJsonParse<JournalCandidateArtifactPayload>(candArt.payload)
      : null;

    const deltaHead = await this.repo.getArtifactHead('perception_delta', scopeKey);
    const deltaArt = deltaHead ? await this.repo.getArtifact(deltaHead.artifactId) : null;
    const perceptionDelta = deltaArt
      ? safeJsonParse<PerceptionDeltaArtifactPayload>(deltaArt.payload)
      : null;

    let status: GameReviewStatus = 'idle';
    let staleReason: string | null = null;

    if (game.phase !== 'finished') {
      if (reviewArt) {
        status = 'stale';
        staleReason = `Game returned to "${game.phase}" phase (move count ${game.moves.length})`;
      } else {
        status = 'idle';
      }
    } else if (reviewArt && reviewArt.gameRev === game.gameRevision) {
      status = 'ready';
    } else if (job && job.gameRev === game.gameRevision) {
      if (job.status === 'running') status = 'running';
      else if (job.status === 'pending') status = 'pending';
      else if (job.status === 'failed') status = 'failed';
      else if (reviewArt) {
        status = 'stale';
        staleReason = `Review built for revision ${reviewArt.gameRev}, current is ${game.gameRevision}`;
      }
    } else if (reviewArt) {
      status = 'stale';
      staleReason = `Review built for revision ${reviewArt.gameRev}, current is ${game.gameRevision}`;
    }

    return {
      gameId,
      status,
      job,
      review,
      candidates: candPayload?.candidates ?? [],
      perceptionDelta,
      staleReason,
    };
  }

  async getReviewStatusesForGames(
    games: readonly GameListSummary[],
  ): Promise<ReadonlyMap<string, GameReviewStatus>> {
    const heads = await this.repo.listArtifactHeads({ category: 'game_review' });
    const headMap = new Map(heads.map((h) => [h.scopeKey, h]));
    const jobs = await this.repo.listJobs({ kind: 'post_game_review', limit: 200 });
    const jobByGame = new Map<string, BackgroundJobRecord>();
    for (const j of jobs) {
      if (j.gameId && !jobByGame.has(j.gameId)) {
        jobByGame.set(j.gameId, j);
      }
    }

    const out = new Map<string, GameReviewStatus>();
    for (const g of games) {
      const head = headMap.get(`game:${g.gameId}`);
      const job = jobByGame.get(g.gameId);
      if (g.phase !== 'finished') {
        out.set(g.gameId, head ? 'stale' : 'idle');
        continue;
      }
      if (head) {
        const art = await this.repo.getArtifact(head.artifactId);
        if (art && art.gameRev === g.gameRevision) {
          out.set(g.gameId, 'ready');
          continue;
        }
        if (job && job.gameRev === g.gameRevision && (job.status === 'running' || job.status === 'pending' || job.status === 'failed')) {
          out.set(g.gameId, job.status === 'running' ? 'running' : job.status === 'pending' ? 'pending' : 'failed');
          continue;
        }
        out.set(g.gameId, 'stale');
        continue;
      }
      if (job && job.gameRev === g.gameRevision) {
        out.set(
          g.gameId,
          job.status === 'running'
            ? 'running'
            : job.status === 'pending'
              ? 'pending'
              : job.status === 'failed'
                ? 'failed'
                : 'idle',
        );
      } else {
        out.set(g.gameId, 'idle');
      }
    }
    return out;
  }

  async getOverview(): Promise<IntelligenceOverviewResponse> {
    const [heads, jobs, games] = await Promise.all([
      this.repo.listArtifactHeads(),
      this.repo.listJobs({ kind: 'post_game_review', limit: 200 }),
      this.repo.listGames(),
    ]);

    const concepts: ConceptComprehensionPayload[] = [];
    let tendency: TendencyArtifactPayload | null = null;
    const recentDeltas: PerceptionDeltaArtifactPayload[] = [];

    for (const h of heads) {
      if (h.category === 'concept') {
        const art = await this.repo.getArtifact(h.artifactId);
        const parsed = art ? safeJsonParse<ConceptComprehensionPayload>(art.payload) : null;
        if (parsed) concepts.push(parsed);
      } else if (h.category === 'tendency' && h.scopeKey === 'global') {
        const art = await this.repo.getArtifact(h.artifactId);
        tendency = art ? safeJsonParse<TendencyArtifactPayload>(art.payload) : null;
      } else if (h.category === 'perception_delta' && recentDeltas.length < 10) {
        const art = await this.repo.getArtifact(h.artifactId);
        const parsed = art ? safeJsonParse<PerceptionDeltaArtifactPayload>(art.payload) : null;
        if (parsed) recentDeltas.push(parsed);
      }
    }

    const statuses = await this.getReviewStatusesForGames(games);
    const gamesWithReviewStatus = games.map((g) => ({
      gameId: g.gameId,
      status: statuses.get(g.gameId) ?? 'idle',
    }));

    return {
      storageSupported: true,
      pendingJobsCount: jobs.filter((j) => j.status === 'pending' || j.status === 'running').length,
      failedJobsCount: jobs.filter((j) => j.status === 'failed').length,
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
  ): Promise<string | null> {
    try {
      const retrieved = await retrieveHistoricalContext({
        repo: this.repo,
        catalog: this.catalog,
        personaId: game.settings.personaId,
        theme: game.settings.theme,
        spoilersEnabled: game.settings.spoilerSettings.spoilersEnabled,
        queryText,
        maxTokens: 450,
      });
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

  async updatePersonaMemory(
    personaId: string,
    req: UpdatePersonaMemoryRequest,
  ): Promise<PersonaMemoriesResponse> {
    const theme: ThemeMode = req.theme ?? 'xianxia';
    const effectiveSpoilers = theme === 'xianxia' && req.spoilersEnabled === true;
    const scope = { personaId, theme, spoilerEligible: effectiveSpoilers };
    const scopeKey = buildPersonaMemoryScopeKey(scope);
    const head = await this.repo.getArtifactHead('persona_memory', scopeKey);
    const art = head ? await this.repo.getArtifact(head.artifactId) : null;
    const current = art ? safeJsonParse<PersonaMemoryArtifactPayload>(art.payload) : null;
    const prevDeps = art ? await this.repo.getArtifactDependencies(art.artifactId) : [];

    const updated = applyPersonaMemoryMutation(current, scope, req);
    await this.repo.publishArtifact({
      category: 'persona_memory',
      scopeKey,
      theme,
      spoilerEligible: effectiveSpoilers,
      modelMeta: INTELLIGENCE_PROMPT_VERSION,
      summary: updated.relationshipSummary,
      payload: JSON.stringify(updated),
      dependencies: prevDeps.map((d) => ({
        sourceGameId: d.sourceGameId,
        sourceGameRev: d.sourceGameRev,
        sourceArtifactId: d.sourceArtifactId,
      })),
    });

    // Rebuild context pack for this persona scope so future dialogue immediately reflects player edits/disables.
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
      dependencies: [],
    });

    return {
      personaId,
      theme,
      spoilersEnabled: effectiveSpoilers,
      payload: updated,
    };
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

  async generateExercise(req: GenerateExerciseRequest): Promise<ComprehensionExercise | null> {
    const games = await this.repo.listGames();
    const targetIds = req.gameId ? [req.gameId] : games.slice(0, 8).map((g) => g.gameId);
    const loaded: StoredGame[] = [];
    for (const id of targetIds) {
      const g = await this.repo.loadGame(id).catch(() => null);
      if (g) loaded.push(g);
    }
    return generateComprehensionExercise(loaded, {
      conceptId: req.conceptId,
      gameId: req.gameId,
      kind: req.kind,
    });
  }

  async evaluateExercise(
    req: EvaluateExerciseRequest,
    aiConfig?: AiProviderConfig,
  ): Promise<ComprehensionExerciseEvaluation> {
    const evaluation = await evaluateComprehensionResponse({
      exercise: req.exercise,
      selectedCoord: req.selectedCoord,
      explanationText: req.explanationText,
      orchestrator: this.orchestrator,
      aiConfig,
    });

    // Record explanation/transfer mastery evidence when earned without polluting raw game turns.
    if (evaluation.awardedEvidenceType) {
      const scopeKey = `concept:${req.exercise.conceptId}`;
      const prevHead = await this.repo.getArtifactHead('concept', scopeKey);
      const prevArt = prevHead ? await this.repo.getArtifact(prevHead.artifactId) : null;
      const prevPayload = prevArt
        ? safeJsonParse<ConceptComprehensionPayload>(prevArt.payload)
        : null;
      const prevDeps = prevArt ? await this.repo.getArtifactDependencies(prevArt.artifactId) : [];

      const snippet: ConceptEvidenceSnippet = {
        gameId: req.exercise.sourceGameId,
        moveNumber: req.exercise.sourceMoveNumber,
        coord: evaluation.selectedCoord ?? req.exercise.expectedSoundCoords[0] ?? 'pass',
        assisted: false,
        sound: evaluation.soundChoice,
        kind: evaluation.awardedEvidenceType === 'explanation' ? 'explanation' : 'exercise',
        note: req.explanationText.slice(0, 120),
      };

      const reduced = reduceConceptComprehension(prevPayload, {
        gameId: req.exercise.sourceGameId,
        observation: {
          conceptId: req.exercise.conceptId,
          observations: 0,
          soundCount: 0,
          slipCount: 0,
          unassistedObservations: 0,
          unassistedSoundCount: 0,
          assistedObservations: 0,
          assistedSoundCount: 0,
          exampleMoveNumbers: [req.exercise.sourceMoveNumber],
        },
        evidenceSnippets: [snippet],
        explanationEvidenceDelta: evaluation.awardedEvidenceType === 'explanation' ? 1 : 0,
        transferEvidenceDelta: evaluation.awardedEvidenceType === 'transfer' ? 1 : 0,
      });

      await this.repo.publishArtifact({
        category: 'concept',
        scopeKey,
        confidence: reduced.next.confidence,
        coverage: reduced.next.coverage,
        modelMeta: INTELLIGENCE_PROMPT_VERSION,
        theme: 'classic',
        spoilerEligible: false,
        summary: `${req.exercise.conceptId}: updated from ${evaluation.awardedEvidenceType} exercise`,
        payload: JSON.stringify(reduced.next),
        dependencies: prevDeps.map((d) => ({
          sourceGameId: d.sourceGameId,
          sourceGameRev: d.sourceGameRev,
          sourceArtifactId: d.sourceArtifactId,
        })),
      });
    }

    return evaluation;
  }

  async listJournal(filter?: {
    readonly gameId?: string;
    readonly theme?: ThemeMode;
    readonly spoilersEnabled?: boolean;
  }): Promise<JournalListResponse> {
    const theme = filter?.theme;
    const allowSpoilers = theme !== 'classic' && filter?.spoilersEnabled === true;
    const entries = await this.repo.listJournalEntries({
      gameId: filter?.gameId,
      ...(theme !== undefined ? { theme } : {}),
      ...(allowSpoilers ? {} : { spoilerEligible: false }),
      limit: 100,
    });
    return { entries };
  }

  async createJournalEntry(req: CreateJournalEntryRequest): Promise<JournalEntryRecord> {
    const entryId = `jrn_${crypto.randomUUID()}`;
    const theme = req.theme ?? 'xianxia';
    const spoilerEligible = theme === 'xianxia' && req.spoilerEligible === true;
    const entry = await this.repo.upsertJournalEntry({
      entryId,
      gameId: req.gameId ?? null,
      moveNo: req.moveNo ?? null,
      sourceArtifactId: req.sourceArtifactId ?? null,
      conceptTags: req.conceptTags ?? [],
      boardSnapshot: req.boardSnapshot ?? null,
      relevantDialogue: req.relevantDialogue ?? null,
      playerNote: req.playerNote.trim(),
      mentorReflection: req.mentorReflection?.trim() ?? null,
      confirmedByPlayer: req.confirmedByPlayer ?? true,
      theme,
      spoilerEligible,
    });

    if (req.gameId && req.candidateId) {
      const scopeKey = `game:${req.gameId}`;
      const candHead = await this.repo.getArtifactHead('journal_candidate', scopeKey);
      const candArt = candHead ? await this.repo.getArtifact(candHead.artifactId) : null;
      const candPayload = candArt
        ? safeJsonParse<JournalCandidateArtifactPayload>(candArt.payload)
        : null;
      if (candPayload) {
        const updatedCandidates = candPayload.candidates.map((c) =>
          c.candidateId === req.candidateId ? { ...c, promotedEntryId: entry.entryId } : c,
        );
        await this.repo.publishArtifact({
          category: 'journal_candidate',
          scopeKey,
          gameId: req.gameId,
          gameRev: candArt?.gameRev ?? null,
          theme,
          spoilerEligible,
          modelMeta: INTELLIGENCE_PROMPT_VERSION,
          summary: `Promoted journal candidate ${req.candidateId} -> ${entry.entryId}`,
          payload: JSON.stringify({ gameId: req.gameId, candidates: updatedCandidates }),
          dependencies: candArt ? [{ sourceGameId: req.gameId, sourceGameRev: candArt.gameRev ?? 1 }] : [],
        });
      }
    }

    return entry;
  }

  async updateJournalEntry(
    entryId: string,
    req: UpdateJournalEntryRequest,
  ): Promise<JournalEntryRecord> {
    const existing = await this.repo.getJournalEntry(entryId);
    if (!existing) {
      throw new Error(`Journal entry "${entryId}" not found`);
    }
    return this.repo.upsertJournalEntry({
      entryId: existing.entryId,
      gameId: existing.gameId,
      moveNo: existing.moveNo,
      sourceArtifactId: existing.sourceArtifactId,
      conceptTags: req.conceptTags ?? existing.conceptTags,
      boardSnapshot: existing.boardSnapshot,
      relevantDialogue: existing.relevantDialogue,
      playerNote: req.playerNote !== undefined ? req.playerNote.trim() : existing.playerNote,
      mentorReflection:
        req.mentorReflection !== undefined ? req.mentorReflection : existing.mentorReflection,
      confirmedByPlayer: req.confirmedByPlayer ?? existing.confirmedByPlayer,
      theme: existing.theme,
      spoilerEligible: existing.spoilerEligible,
      createdAt: existing.createdAt,
    });
  }

  async deleteJournalEntry(entryId: string): Promise<boolean> {
    return this.repo.deleteJournalEntry(entryId);
  }
}

export { isMoveSound };
