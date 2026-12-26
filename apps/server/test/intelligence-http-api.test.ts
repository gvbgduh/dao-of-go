import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  gtpToVertex,
  OfflineDemoEngineAdapter,
  type GoGameSession,
} from '@dao-of-go/go-core';
import type {
  ApiErrorResponse,
  ComprehensionExerciseEvaluation,
  CuratedRosterCatalog,
  GameListSummary,
  GameReviewStatusResponse,
  GameSnapshot,
  HumanSLProfile,
  IntelligenceOverviewResponse,
  JournalEntryRecord,
  JournalListResponse,
  PersonaMemoriesResponse,
  PlayTurnResponse,
  ProgressReviewResponse,
  PublicComprehensionExercise,
  ScoringResponse,
  StoneColor,
  TacticalFacts,
  TurnAssessment,
} from '@dao-of-go/shared';
import { loadCuratedRosterFromDisk } from '../src/ai/fellow-daoists-bridge.js';
import { AiOrchestrator } from '../src/ai/orchestrator.js';
import {
  createAppServer,
  GameService,
  SseHub,
  type AppServerInstance,
} from '../src/http/index.js';
import { IntelligenceService } from '../src/intelligence/index.js';
import { JsonFileGameRepository } from '../src/repository/json-file-repository.js';
import { SqliteGameRepository } from '../src/repository/sqlite-repository.js';

class TestOfflineDemoAdapter extends OfflineDemoEngineAdapter {
  override selectCandidateShortlist(
    session: GoGameSession,
    mover: StoneColor,
    gameRevision: number,
    maxCandidates = 4,
  ) {
    const lastMove = session.getMoves().at(-1);
    if (lastMove?.isPass) {
      const passCand = {
        candidateId: 'cand_pass',
        gtpCoord: 'pass',
        sgfCoord: '',
        vertex: null,
        isPass: true,
        gameRevision,
        humanPolicy: null,
        prior: null,
        winrate: null,
        scoreLead: null,
        pv: [],
        styleTag: 'pass',
      };
      return { chosenMove: passCand, candidates: [passCand] };
    }
    return super.selectCandidateShortlist(session, mover, gameRevision, maxCandidates);
  }

  override assessMove(
    session: GoGameSession,
    perspective: StoneColor,
    humanSLProfile: HumanSLProfile,
    tacticalFacts: TacticalFacts,
  ): TurnAssessment {
    const size = session.rules.boardSize;
    const altPool = ['E4', 'D6', 'F4', 'C6', 'G4', 'E6'];
    const legalAlts: string[] = [];
    for (const coord of altPool) {
      if (legalAlts.length >= 2) break;
      const v = gtpToVertex(coord, size);
      if (v && session.validateVertex(perspective, v) === null) {
        legalAlts.push(coord);
      }
    }

    const lastMove = session.getMoves().at(-1);
    const isPass = lastMove?.isPass ?? false;
    const moveCount = session.getMoves().length;
    const isSlip = !isPass && moveCount >= 3;
    const firstAlt = legalAlts[0] ?? 'E4';
    const secondAlt = legalAlts[1] ?? 'D6';

    return {
      schemaVersion: 1,
      assessorTier: 'katago_dual',
      engineMode: 'offline_demo',
      humanSLProfile,
      rules: session.rules,
      komi: session.rules.komi,
      perspective,
      visits: 64,
      playedMoveVisits: isSlip ? 8 : 36,
      winrateBefore: 0.51,
      winrateAfter: isSlip ? 0.41 : 0.52,
      scoreLeadBefore: 0.3,
      scoreLeadAfter: isSlip ? -2.0 : 0.2,
      scoreLoss: isPass ? 0 : isSlip ? 2.3 : 0.1,
      rootScoreSwing: isPass ? 0 : isSlip ? -2.3 : 0.2,
      humanPolicy: 0.22,
      moveQuality: isPass ? 'good' : isSlip ? 'mistake' : 'good',
      unknownReason: null,
      topPlayerAlternatives: [
        { gtpCoord: firstAlt, winrate: 0.54, scoreLead: 1.0, visits: 45, pv: [firstAlt, 'F6'] },
        { gtpCoord: secondAlt, winrate: 0.52, scoreLead: 0.4, visits: 24, pv: [secondAlt, 'F6'] },
      ],
      tacticalFacts,
    };
  }
}

async function jsonRequest<T>(
  url: string,
  init?: RequestInit,
): Promise<{ readonly status: number; readonly body: T }> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await resp.json()) as T;
  return { status: resp.status, body };
}

describe('Intelligence, Persona Memory, Exercise & Journal HTTP API', () => {
  const cleanups: Array<() => Promise<void>> = [];
  let cachedCatalog: CuratedRosterCatalog | null = null;

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) {
      await cleanup();
    }
  });

  async function getCatalog(): Promise<CuratedRosterCatalog> {
    if (!cachedCatalog) {
      cachedCatalog = await loadCuratedRosterFromDisk();
    }
    return cachedCatalog;
  }

  async function startSqliteServer(): Promise<{
    readonly baseUrl: string;
    readonly app: AppServerInstance;
    readonly intelligenceService: IntelligenceService;
    readonly repo: SqliteGameRepository;
  }> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-intel-http-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));

    const repo = new SqliteGameRepository(path.join(dir, 'intel-http.sqlite'));
    await repo.init();
    cleanups.push(() => repo.close());

    const catalog = await getCatalog();
    const orchestrator = new AiOrchestrator({ catalog });
    const intelligenceService = new IntelligenceService({
      repo,
      catalog,
      orchestrator,
      autoStartWorker: false,
    });
    cleanups.push(() => intelligenceService.close());

    const sseHub = new SseHub({ keepaliveIntervalMs: 10_000 });
    const gameService = new GameService({
      repo,
      orchestrator,
      catalog,
      sseHub,
      intelligenceService,
      offlineAdapter: new TestOfflineDemoAdapter(),
    });
    const app = createAppServer({
      gameService,
      sseHub,
      intelligenceService,
      storage: 'sqlite',
    });
    const bound = await app.listen(0, '127.0.0.1');
    cleanups.push(() => app.close());

    return {
      baseUrl: `http://127.0.0.1:${bound.port}`,
      app,
      intelligenceService,
      repo,
    };
  }

  async function startJsonServer(): Promise<{
    readonly baseUrl: string;
    readonly app: AppServerInstance;
  }> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-intel-http-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));

    const repo = new JsonFileGameRepository(dir);
    await repo.init();

    const catalog = await getCatalog();
    const orchestrator = new AiOrchestrator({ catalog });
    const sseHub = new SseHub({ keepaliveIntervalMs: 10_000 });
    const gameService = new GameService({
      repo,
      orchestrator,
      catalog,
      sseHub,
      intelligenceService: null,
      offlineAdapter: new TestOfflineDemoAdapter(),
    });
    const app = createAppServer({
      gameService,
      sseHub,
      intelligenceService: null,
      storage: 'json',
    });
    const bound = await app.listen(0, '127.0.0.1');
    cleanups.push(() => app.close());

    return {
      baseUrl: `http://127.0.0.1:${bound.port}`,
      app,
    };
  }

  async function createAndFinishSyntheticGame(
    baseUrl: string,
    options: {
      readonly gameId: string;
      readonly flow?: 'tutor' | 'duel';
      readonly theme?: 'xianxia' | 'classic';
      readonly spoilersEnabled?: boolean;
      readonly personaId?: string;
      readonly playerMessage?: string;
    },
  ): Promise<GameSnapshot> {
    const created = await jsonRequest<{ snapshot: GameSnapshot }>(`${baseUrl}/api/games`, {
      method: 'POST',
      body: JSON.stringify({
        gameId: options.gameId,
        boardSize: 9,
        flow: options.flow ?? 'tutor',
        engineMode: 'offline_demo',
        theme: options.theme ?? 'xianxia',
        spoilerSettings: { spoilersEnabled: options.spoilersEnabled ?? false },
        personaId: options.personaId ?? 'mentor-seventh-peak-master',
        aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
      }),
    });
    expect(created.status).toBe(201);
    let snap = created.body.snapshot;

    const recTelemetry = {
      available: true,
      shownAtCommit: false,
      revealedDuringTurn: false,
      countShown: 0,
      moveSource: 'board' as const,
      source: 'live_client' as const,
    };

    const t1 = await jsonRequest<PlayTurnResponse>(`${baseUrl}/api/games/${options.gameId}/turns`, {
      method: 'POST',
      body: JSON.stringify({
        expectedGameRevision: snap.gameRevision,
        requestId: `${options.gameId}-t1`,
        move: 'D4',
        playerMessage: options.playerMessage ?? 'Is taking the 4-4 point solid here?',
        recommendationTelemetry: recTelemetry,
      }),
    });
    expect(t1.status).toBe(200);
    snap = t1.body.snapshot;

    const t2 = await jsonRequest<PlayTurnResponse>(`${baseUrl}/api/games/${options.gameId}/turns`, {
      method: 'POST',
      body: JSON.stringify({
        expectedGameRevision: snap.gameRevision,
        requestId: `${options.gameId}-t2`,
        move: 'C3',
        recommendationTelemetry: recTelemetry,
      }),
    });
    expect(t2.status).toBe(200);
    snap = t2.body.snapshot;

    // Double pass: Black passes and TestOfflineDemoAdapter replies with pass -> 'scoring'.
    const t3 = await jsonRequest<PlayTurnResponse>(`${baseUrl}/api/games/${options.gameId}/turns`, {
      method: 'POST',
      body: JSON.stringify({
        expectedGameRevision: snap.gameRevision,
        requestId: `${options.gameId}-t3-pass`,
        move: 'pass',
      }),
    });
    expect(t3.status).toBe(200);
    snap = t3.body.snapshot;
    expect(snap.phase).toBe('scoring');

    const proposed = await jsonRequest<ScoringResponse>(
      `${baseUrl}/api/games/${options.gameId}/scoring`,
      {
        method: 'POST',
        body: JSON.stringify({
          expectedGameRevision: snap.gameRevision,
          action: 'propose',
        }),
      },
    );
    expect(proposed.status).toBe(200);
    expect(proposed.body.proposal?.gameRevision).toBe(snap.gameRevision);

    const finalized = await jsonRequest<ScoringResponse>(
      `${baseUrl}/api/games/${options.gameId}/scoring`,
      {
        method: 'POST',
        body: JSON.stringify({
          expectedGameRevision: snap.gameRevision,
          action: 'finalize',
        }),
      },
    );
    expect(finalized.status).toBe(200);
    expect(finalized.body.snapshot.phase).toBe('finished');
    return finalized.body.snapshot;
  }

  it('auto-enqueues post-game reviews, serves overview, retries cleanly, and computes longitudinal progress reviews', async () => {
    const { baseUrl, intelligenceService } = await startSqliteServer();
    const gameId = 'intel-tutor-game-1';

    await createAndFinishSyntheticGame(baseUrl, {
      gameId,
      flow: 'tutor',
      theme: 'xianxia',
      spoilersEnabled: false,
    });

    const processed = await intelligenceService.processAllPendingJobs();
    expect(processed).toBeGreaterThanOrEqual(1);

    const reviewRes = await jsonRequest<GameReviewStatusResponse>(
      `${baseUrl}/api/intelligence/games/${gameId}/review`,
    );
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.status).toBe('ready');
    expect(reviewRes.body.review).not.toBeNull();
    expect(reviewRes.body.review?.gameId).toBe(gameId);
    expect(Array.isArray(reviewRes.body.candidates)).toBe(true);
    expect(reviewRes.body.candidates.length).toBeGreaterThanOrEqual(1);
    expect(reviewRes.body.perceptionDelta).not.toBeNull();

    const gamesRes = await jsonRequest<{ games: readonly GameListSummary[] }>(`${baseUrl}/api/games`);
    expect(gamesRes.status).toBe(200);
    const summary = gamesRes.body.games.find((g) => g.gameId === gameId);
    expect(summary?.reviewStatus).toBe('ready');

    const overviewRes = await jsonRequest<IntelligenceOverviewResponse>(
      `${baseUrl}/api/intelligence/overview`,
    );
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.storageSupported).toBe(true);
    expect(overviewRes.body.reviewedGamesCount).toBeGreaterThanOrEqual(1);
    expect(overviewRes.body.concepts.length).toBeGreaterThanOrEqual(1);
    expect(overviewRes.body.tendency).not.toBeNull();
    expect(overviewRes.body.recentDeltas.length).toBeGreaterThanOrEqual(1);
    expect(overviewRes.body.gamesWithReviewStatus).toContainEqual({
      gameId,
      status: 'ready',
    });

    // Retry & validation
    const retryRes = await jsonRequest<GameReviewStatusResponse>(
      `${baseUrl}/api/intelligence/games/${gameId}/review/retry`,
      { method: 'POST' },
    );
    expect(retryRes.status).toBe(200);
    await intelligenceService.processAllPendingJobs();
    const afterRetry = await jsonRequest<GameReviewStatusResponse>(
      `${baseUrl}/api/intelligence/games/${gameId}/review`,
    );
    expect(afterRetry.status).toBe(200);
    expect(afterRetry.body.status).toBe('ready');

    const retryMissing = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/intelligence/games/nonexistent-game-id/review/retry`,
      { method: 'POST' },
    );
    expect(retryMissing.status).toBe(404);

    // Longitudinal progress review & validation
    const progressRes = await jsonRequest<ProgressReviewResponse>(
      `${baseUrl}/api/intelligence/progress-review`,
      {
        method: 'POST',
        body: JSON.stringify({
          gameIds: [gameId],
          theme: 'xianxia',
          spoilersEnabled: false,
          useLlm: false,
        }),
      },
    );
    expect(progressRes.status).toBe(200);
    expect(progressRes.body.gamesCovered).toBe(1);
    expect(progressRes.body.summary.length).toBeGreaterThan(0);
    expect(progressRes.body.retrievalStats.tierUsed).toBe('structured_heads');
    expect(progressRes.body.representativeMoments.length).toBeGreaterThanOrEqual(1);
    expect(progressRes.body.representativeMoments[0]?.turnId).toBeTruthy();
    expect(progressRes.body.llmSynthesized).toBe(false);

    const badTheme = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/intelligence/progress-review`,
      {
        method: 'POST',
        body: JSON.stringify({ theme: 'invalid_theme' }),
      },
    );
    expect(badTheme.status).toBe(400);

    const badGameIds = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/intelligence/progress-review`,
      {
        method: 'POST',
        body: JSON.stringify({ gameIds: [''] }),
      },
    );
    expect(badGameIds.status).toBe(400);
  });

  it('manages persona memories, enforces D8/classic isolation, and generates/evaluates comprehension exercises', async () => {
    const { baseUrl, intelligenceService } = await startSqliteServer();
    const personaId = 'mentor-seventh-peak-master';

    await createAndFinishSyntheticGame(baseUrl, {
      gameId: 'intel-mem-safe',
      flow: 'tutor',
      theme: 'xianxia',
      spoilersEnabled: false,
      personaId,
      playerMessage: 'Should I stabilize the corner before invading?',
    });
    await createAndFinishSyntheticGame(baseUrl, {
      gameId: 'intel-mem-spoilers',
      flow: 'duel',
      theme: 'xianxia',
      spoilersEnabled: true,
      personaId,
      playerMessage: 'Tell me about your past on the Seventh Peak.',
    });
    await intelligenceService.processAllPendingJobs();

    // Safe xianxia scope
    const safeRes = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories?personaId=${encodeURIComponent(personaId)}&theme=xianxia&spoilers=false`,
    );
    expect(safeRes.status).toBe(200);
    expect(safeRes.body.spoilersEnabled).toBe(false);
    expect(safeRes.body.payload).not.toBeNull();
    const safeMemories = safeRes.body.payload?.memories ?? [];
    expect(safeMemories.length).toBeGreaterThanOrEqual(2);
    expect(safeMemories.every((m) => m.sourceGameId === 'intel-mem-safe')).toBe(true);
    expect(safeMemories.some((m) => m.sourceGameId === 'intel-mem-spoilers')).toBe(false);

    // D8 spoiler scope & classic theme isolation
    const spoilerRes = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories?personaId=${encodeURIComponent(personaId)}&theme=xianxia&spoilers=true`,
    );
    expect(spoilerRes.status).toBe(200);
    expect(spoilerRes.body.spoilersEnabled).toBe(true);
    expect(
      (spoilerRes.body.payload?.memories ?? []).some((m) => m.sourceGameId === 'intel-mem-spoilers'),
    ).toBe(true);

    const classicSafe = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories?personaId=${encodeURIComponent(personaId)}&theme=classic&spoilers=false`,
    );
    expect(classicSafe.status).toBe(200);
    expect(classicSafe.body.spoilersEnabled).toBe(false);
    expect(classicSafe.body.payload).toBeNull();

    const classicForcedSafe = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories?personaId=${encodeURIComponent(personaId)}&theme=classic&spoilers=true`,
    );
    expect(classicForcedSafe.status).toBe(200);
    expect(classicForcedSafe.body.spoilersEnabled).toBe(false);
    expect(classicForcedSafe.body.payload).toBeNull();

    // Mutate memories: editMemory, suppressMemoryId, restoreMemoryId, disabled true/false, deleteMemoryId
    const firstId = safeMemories[0]!.memoryId;
    const secondId = safeMemories[1]!.memoryId;

    const edited = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories/${encodeURIComponent(personaId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          theme: 'xianxia',
          spoilersEnabled: false,
          editMemory: { memoryId: firstId, summary: 'Edited lesson: keep corner shape resilient.' },
        }),
      },
    );
    expect(edited.status).toBe(200);
    const editedItem = edited.body.payload?.memories.find((m) => m.memoryId === firstId);
    expect(editedItem?.summary).toBe('Edited lesson: keep corner shape resilient.');
    expect(editedItem?.editedByPlayer).toBe(true);

    const suppressed = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories/${encodeURIComponent(personaId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          theme: 'xianxia',
          spoilersEnabled: false,
          suppressMemoryId: firstId,
        }),
      },
    );
    expect(suppressed.status).toBe(200);
    expect(suppressed.body.payload?.memories.find((m) => m.memoryId === firstId)?.suppressed).toBe(true);

    const restored = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories/${encodeURIComponent(personaId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          theme: 'xianxia',
          spoilersEnabled: false,
          restoreMemoryId: firstId,
        }),
      },
    );
    expect(restored.status).toBe(200);
    expect(restored.body.payload?.memories.find((m) => m.memoryId === firstId)?.suppressed).toBe(false);

    const disabledOn = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories/${encodeURIComponent(personaId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          theme: 'xianxia',
          spoilersEnabled: false,
          disabled: true,
        }),
      },
    );
    expect(disabledOn.status).toBe(200);
    expect(disabledOn.body.payload?.disabled).toBe(true);

    const disabledOff = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories/${encodeURIComponent(personaId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          theme: 'xianxia',
          spoilersEnabled: false,
          disabled: false,
        }),
      },
    );
    expect(disabledOff.status).toBe(200);
    expect(disabledOff.body.payload?.disabled).toBe(false);

    const deletedMem = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories/${encodeURIComponent(personaId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          theme: 'xianxia',
          spoilersEnabled: false,
          deleteMemoryId: secondId,
        }),
      },
    );
    expect(deletedMem.status).toBe(200);
    expect(deletedMem.body.payload?.memories.some((m) => m.memoryId === secondId)).toBe(false);

    // Comprehension exercises: generate (answer key stripped) + server-side evaluate + idempotency + validation
    const genRes = await jsonRequest<{ exercise: PublicComprehensionExercise | null }>(
      `${baseUrl}/api/intelligence/exercises/generate`,
      {
        method: 'POST',
        body: JSON.stringify({ gameId: 'intel-mem-safe', kind: 'explanation' }),
      },
    );
    expect(genRes.status).toBe(200);
    expect(genRes.body.exercise).not.toBeNull();
    const exercise = genRes.body.exercise!;
    expect(exercise.sourceGameId).toBe('intel-mem-safe');
    expect('expectedSoundCoords' in exercise).toBe(false);

    const evalRes = await jsonRequest<ComprehensionExerciseEvaluation>(
      `${baseUrl}/api/intelligence/exercises/evaluate`,
      {
        method: 'POST',
        body: JSON.stringify({
          exerciseId: exercise.exerciseId,
          selectedCoord: 'E4',
          explanationText:
            'Perhaps this move depends on the corner enclosure, keeping liberties and avoiding an urgent cut.',
        }),
      },
    );
    expect(evalRes.status).toBe(200);
    expect(evalRes.body.exerciseId).toBe(exercise.exerciseId);
    expect(evalRes.body.soundChoice).toBe(true);
    expect(evalRes.body.factualErrors).toEqual([]);
    expect(evalRes.body.uncertaintyAcknowledged).toBe(true);
    expect(evalRes.body.expectedSoundCoords?.length).toBeGreaterThanOrEqual(1);
    expect(evalRes.body.awardedEvidenceType).toBe('explanation');

    // Repeating the same exerciseId does NOT award mastery evidence a second time.
    const repeatEval = await jsonRequest<ComprehensionExerciseEvaluation>(
      `${baseUrl}/api/intelligence/exercises/evaluate`,
      {
        method: 'POST',
        body: JSON.stringify({
          exerciseId: exercise.exerciseId,
          selectedCoord: 'E4',
          explanationText:
            'Perhaps this move depends on the corner enclosure, keeping liberties and avoiding an urgent cut.',
        }),
      },
    );
    expect(repeatEval.status).toBe(200);
    expect(repeatEval.body.awardedEvidenceType).toBeNull();

    const unknownEval = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/intelligence/exercises/evaluate`,
      {
        method: 'POST',
        body: JSON.stringify({
          exerciseId: 'ex_nonexistent_client_forged',
          selectedCoord: 'E4',
          explanationText: 'Forged attempt.',
        }),
      },
    );
    expect(unknownEval.status).toBe(404);
    expect(unknownEval.body.code).toBe('ExerciseNotFoundError');

    const invalidEval = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/intelligence/exercises/evaluate`,
      {
        method: 'POST',
        body: JSON.stringify({
          exerciseId: exercise.exerciseId,
          explanationText: '   ',
        }),
      },
    );
    expect(invalidEval.status).toBe(400);
  });

  it('supports journal CRUD, candidate promotion, and preserves confirmed journal entries across undo and game delete', async () => {
    const { baseUrl, intelligenceService } = await startSqliteServer();
    const finishedGameId = 'intel-journal-finished';

    await createAndFinishSyntheticGame(baseUrl, {
      gameId: finishedGameId,
      flow: 'tutor',
      theme: 'xianxia',
      spoilersEnabled: false,
    });
    await intelligenceService.processAllPendingJobs();

    const preReview = await jsonRequest<GameReviewStatusResponse>(
      `${baseUrl}/api/intelligence/games/${finishedGameId}/review`,
    );
    expect(preReview.status).toBe(200);
    expect(preReview.body.candidates.length).toBeGreaterThanOrEqual(1);
    const candidate = preReview.body.candidates[0]!;

    // Agent-generated unpromoted candidate is also surfaced directly on GET /api/journal
    const preJournal = await jsonRequest<JournalListResponse>(
      `${baseUrl}/api/journal?gameId=${encodeURIComponent(finishedGameId)}&theme=xianxia&spoilers=false`,
    );
    expect(preJournal.status).toBe(200);
    expect((preJournal.body.candidates ?? []).some((c) => c.candidateId === candidate.candidateId)).toBe(true);

    // Promote candidate to confirmed journal entry
    const createdEntry = await jsonRequest<{ entry: JournalEntryRecord }>(`${baseUrl}/api/journal`, {
      method: 'POST',
      body: JSON.stringify({
        gameId: finishedGameId,
        moveNo: candidate.moveNumber,
        candidateId: candidate.candidateId,
        conceptTags: candidate.conceptTags,
        boardSnapshot: candidate.boardSnapshot,
        relevantDialogue: candidate.relevantDialogue,
        playerNote: 'Check whole-board priority before defending locally.',
        mentorReflection: candidate.suggestedReflection,
        confirmedByPlayer: true,
        theme: 'xianxia',
        spoilerEligible: false,
      }),
    });
    expect(createdEntry.status).toBe(201);
    const entryId = createdEntry.body.entry.entryId;
    expect(createdEntry.body.entry.confirmedByPlayer).toBe(true);

    // Candidate promotion reflected in review response
    const postPromoReview = await jsonRequest<GameReviewStatusResponse>(
      `${baseUrl}/api/intelligence/games/${finishedGameId}/review`,
    );
    expect(postPromoReview.status).toBe(200);
    const promoted = postPromoReview.body.candidates.find(
      (c) => c.candidateId === candidate.candidateId,
    );
    expect(promoted?.promotedEntryId).toBe(entryId);

    // List & filter by gameId, theme, spoilers
    const listMatch = await jsonRequest<JournalListResponse>(
      `${baseUrl}/api/journal?gameId=${encodeURIComponent(finishedGameId)}&theme=xianxia&spoilers=false`,
    );
    expect(listMatch.status).toBe(200);
    expect(listMatch.body.entries.some((e) => e.entryId === entryId)).toBe(true);

    // Clean plain-English Go note created in xianxia mode stays visible in classic mode (zero Xianxia leakage)
    const listClassic = await jsonRequest<JournalListResponse>(
      `${baseUrl}/api/journal?gameId=${encodeURIComponent(finishedGameId)}&theme=classic&spoilers=false`,
    );
    expect(listClassic.status).toBe(200);
    expect(listClassic.body.entries.some((e) => e.entryId === entryId)).toBe(true);

    // Xianxia-jargon note created in xianxia mode stays strictly hidden in classic mode
    const xianxiaJargonRes = await jsonRequest<{ entry: JournalEntryRecord }>(`${baseUrl}/api/journal`, {
      method: 'POST',
      body: JSON.stringify({
        gameId: finishedGameId,
        moveNo: candidate.moveNumber,
        playerNote: 'My qi foundation cultivation trembled before the dao realm!',
        confirmedByPlayer: true,
        theme: 'xianxia',
        spoilerEligible: false,
      }),
    });
    expect(xianxiaJargonRes.status).toBe(201);
    const listClassicAfterJargon = await jsonRequest<JournalListResponse>(
      `${baseUrl}/api/journal?gameId=${encodeURIComponent(finishedGameId)}&theme=classic&spoilers=false`,
    );
    expect(listClassicAfterJargon.status).toBe(200);
    expect(
      listClassicAfterJargon.body.entries.some((e) => e.entryId === xianxiaJargonRes.body.entry.entryId),
    ).toBe(false);
    await jsonRequest(`${baseUrl}/api/journal/${encodeURIComponent(xianxiaJargonRes.body.entry.entryId)}`, {
      method: 'DELETE',
    });

    // Spoiler-eligible entry is hidden when spoilers=false and returned when spoilers=true
    const spoilerEntryRes = await jsonRequest<{ entry: JournalEntryRecord }>(`${baseUrl}/api/journal`, {
      method: 'POST',
      body: JSON.stringify({
        gameId: finishedGameId,
        moveNo: candidate.moveNumber,
        playerNote: 'Spoiler-gated note on Seventh Peak style.',
        confirmedByPlayer: true,
        theme: 'xianxia',
        spoilerEligible: true,
      }),
    });
    expect(spoilerEntryRes.status).toBe(201);
    const spoilerEntryId = spoilerEntryRes.body.entry.entryId;

    const listNoSpoilers = await jsonRequest<JournalListResponse>(
      `${baseUrl}/api/journal?gameId=${encodeURIComponent(finishedGameId)}&theme=xianxia&spoilers=false`,
    );
    expect(listNoSpoilers.status).toBe(200);
    expect(listNoSpoilers.body.entries.some((e) => e.entryId === spoilerEntryId)).toBe(false);

    const listWithSpoilers = await jsonRequest<JournalListResponse>(
      `${baseUrl}/api/journal?gameId=${encodeURIComponent(finishedGameId)}&theme=xianxia&spoilers=true`,
    );
    expect(listWithSpoilers.status).toBe(200);
    expect(listWithSpoilers.body.entries.some((e) => e.entryId === spoilerEntryId)).toBe(true);
    await jsonRequest(`${baseUrl}/api/journal/${encodeURIComponent(spoilerEntryId)}`, {
      method: 'DELETE',
    });

    // Journal POST accepts a 5000-char playerNote & relevantDialogue matching 6000-char Ask limit
    const longText = 'P'.repeat(5000);
    const longEntryRes = await jsonRequest<{ entry: JournalEntryRecord }>(`${baseUrl}/api/journal`, {
      method: 'POST',
      body: JSON.stringify({
        gameId: finishedGameId,
        moveNo: candidate.moveNumber,
        playerNote: longText,
        relevantDialogue: longText,
        confirmedByPlayer: true,
        theme: 'classic',
        spoilerEligible: false,
      }),
    });
    expect(longEntryRes.status).toBe(201);
    await jsonRequest(`${baseUrl}/api/journal/${encodeURIComponent(longEntryRes.body.entry.entryId)}`, {
      method: 'DELETE',
    });

    // Update & delete CRUD
    const patched = await jsonRequest<{ entry: JournalEntryRecord }>(
      `${baseUrl}/api/journal/${encodeURIComponent(entryId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          playerNote: 'Updated note: verify cutting seams first.',
          conceptTags: ['connection_cut', 'shape_efficiency'],
          confirmedByPlayer: false,
        }),
      },
    );
    expect(patched.status).toBe(200);
    expect(patched.body.entry.playerNote).toBe('Updated note: verify cutting seams first.');
    expect(patched.body.entry.conceptTags).toEqual(['connection_cut', 'shape_efficiency']);
    expect(patched.body.entry.confirmedByPlayer).toBe(false);

    const deleted = await jsonRequest<{ deleted: true; entryId: string }>(
      `${baseUrl}/api/journal/${encodeURIComponent(entryId)}`,
      { method: 'DELETE' },
    );
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ deleted: true, entryId });

    const patchMissing = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/journal/missing-entry-id`,
      {
        method: 'PATCH',
        body: JSON.stringify({ playerNote: 'Nope' }),
      },
    );
    expect(patchMissing.status).toBe(404);
    expect(patchMissing.body.code).toBe('JournalEntryNotFound');

    const deleteMissing = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/journal/missing-entry-id`,
      { method: 'DELETE' },
    );
    expect(deleteMissing.status).toBe(404);
    expect(deleteMissing.body.code).toBe('JournalEntryNotFound');

    // Create confirmed entry tied to active game -> undo -> verify entry preserved
    const undoGameId = 'intel-journal-undo-game';
    const createdUndoGame = await jsonRequest<{ snapshot: GameSnapshot }>(`${baseUrl}/api/games`, {
      method: 'POST',
      body: JSON.stringify({
        gameId: undoGameId,
        boardSize: 9,
        flow: 'tutor',
        engineMode: 'offline_demo',
        theme: 'xianxia',
        spoilerSettings: { spoilersEnabled: false },
      }),
    });
    expect(createdUndoGame.status).toBe(201);
    const turnOnUndoGame = await jsonRequest<PlayTurnResponse>(
      `${baseUrl}/api/games/${undoGameId}/turns`,
      {
        method: 'POST',
        body: JSON.stringify({
          expectedGameRevision: createdUndoGame.body.snapshot.gameRevision,
          requestId: 'undo-t1',
          move: 'D4',
        }),
      },
    );
    expect(turnOnUndoGame.status).toBe(200);

    const undoJournal = await jsonRequest<{ entry: JournalEntryRecord }>(`${baseUrl}/api/journal`, {
      method: 'POST',
      body: JSON.stringify({
        gameId: undoGameId,
        moveNo: 1,
        playerNote: 'Confirmed reflection kept even if moves are undone.',
        conceptTags: ['opening_direction'],
        confirmedByPlayer: true,
        theme: 'xianxia',
        spoilerEligible: false,
      }),
    });
    expect(undoJournal.status).toBe(201);

    const undoResp = await jsonRequest<{ snapshot: GameSnapshot }>(
      `${baseUrl}/api/games/${undoGameId}/undo`,
      {
        method: 'POST',
        body: JSON.stringify({
          expectedGameRevision: turnOnUndoGame.body.snapshot.gameRevision,
          targetMoveCount: 0,
        }),
      },
    );
    expect(undoResp.status).toBe(200);
    expect(undoResp.body.snapshot.moves).toEqual([]);

    const afterUndoJournal = await jsonRequest<JournalListResponse>(
      `${baseUrl}/api/journal?gameId=${encodeURIComponent(undoGameId)}&theme=xianxia&spoilers=false`,
    );
    expect(afterUndoJournal.status).toBe(200);
    expect(
      afterUndoJournal.body.entries.some((e) => e.entryId === undoJournal.body.entry.entryId),
    ).toBe(true);

    // Create confirmed entry tied to finished game -> delete game -> verify derived heads clear & journal stays
    const preservedJournal = await jsonRequest<{ entry: JournalEntryRecord }>(
      `${baseUrl}/api/journal`,
      {
        method: 'POST',
        body: JSON.stringify({
          gameId: finishedGameId,
          moveNo: candidate.moveNumber,
          playerNote: 'Confirmed note that must survive game deletion.',
          conceptTags: ['shape_efficiency'],
          confirmedByPlayer: true,
          theme: 'xianxia',
          spoilerEligible: false,
        }),
      },
    );
    expect(preservedJournal.status).toBe(201);

    const deleteGameResp = await jsonRequest<{ deleted: true; gameId: string }>(
      `${baseUrl}/api/games/${finishedGameId}`,
      { method: 'DELETE' },
    );
    expect(deleteGameResp.status).toBe(200);
    expect(deleteGameResp.body).toEqual({ deleted: true, gameId: finishedGameId });

    const overviewAfterDelete = await jsonRequest<IntelligenceOverviewResponse>(
      `${baseUrl}/api/intelligence/overview`,
    );
    expect(overviewAfterDelete.status).toBe(200);
    expect(overviewAfterDelete.body.reviewedGamesCount).toBe(0);
    expect(overviewAfterDelete.body.tendency?.gamesAnalyzed ?? 0).toBe(0);

    const memoriesAfterDelete = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories?personaId=mentor-seventh-peak-master&theme=xianxia&spoilers=false`,
    );
    expect(memoriesAfterDelete.status).toBe(200);
    expect(
      (memoriesAfterDelete.body.payload?.memories ?? []).some(
        (m) => m.sourceGameId === finishedGameId,
      ),
    ).toBe(false);

    const afterDeleteJournal = await jsonRequest<JournalListResponse>(
      `${baseUrl}/api/journal?gameId=${encodeURIComponent(finishedGameId)}&theme=xianxia&spoilers=false`,
    );
    expect(afterDeleteJournal.status).toBe(200);
    expect(
      afterDeleteJournal.body.entries.some(
        (e) => e.entryId === preservedJournal.body.entry.entryId,
      ),
    ).toBe(true);
  });

  it('degrades gracefully when running with JSON storage and intelligenceService disabled', async () => {
    const { baseUrl } = await startJsonServer();

    const overview = await jsonRequest<IntelligenceOverviewResponse>(
      `${baseUrl}/api/intelligence/overview`,
    );
    expect(overview.status).toBe(200);
    expect(overview.body).toEqual({
      storageSupported: false,
      pendingJobsCount: 0,
      failedJobsCount: 0,
      reviewedGamesCount: 0,
      concepts: [],
      tendency: null,
      recentDeltas: [],
      gamesWithReviewStatus: [],
    });

    const memories = await jsonRequest<PersonaMemoriesResponse>(
      `${baseUrl}/api/intelligence/memories?personaId=mentor-seventh-peak-master&theme=xianxia&spoilers=false`,
    );
    expect(memories.status).toBe(200);
    expect(memories.body.payload).toBeNull();

    const journal = await jsonRequest<JournalListResponse>(`${baseUrl}/api/journal`);
    expect(journal.status).toBe(200);
    expect(journal.body).toEqual({ entries: [] });

    const createJournal = await jsonRequest<ApiErrorResponse>(`${baseUrl}/api/journal`, {
      method: 'POST',
      body: JSON.stringify({ playerNote: 'Test note' }),
    });
    expect(createJournal.status).toBe(400);
    expect(createJournal.body.code).toBe('IntelligenceNotConfigured');

    const progressReview = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/intelligence/progress-review`,
      {
        method: 'POST',
        body: JSON.stringify({ theme: 'classic' }),
      },
    );
    expect(progressReview.status).toBe(400);
    expect(progressReview.body.code).toBe('IntelligenceNotConfigured');

    const genExercise = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/intelligence/exercises/generate`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    );
    expect(genExercise.status).toBe(400);
    expect(genExercise.body.code).toBe('IntelligenceNotConfigured');

    const patchMemories = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/intelligence/memories/mentor-seventh-peak-master`,
      {
        method: 'PATCH',
        body: JSON.stringify({ disabled: true }),
      },
    );
    expect(patchMemories.status).toBe(400);
    expect(patchMemories.body.code).toBe('IntelligenceNotConfigured');

    const retryReview = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/intelligence/games/some-game/review/retry`,
      { method: 'POST' },
    );
    expect(retryReview.status).toBe(400);
    expect(retryReview.body.code).toBe('IntelligenceNotConfigured');

    const catchUpJson = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/intelligence/catch-up`,
      { method: 'POST' },
    );
    expect(catchUpJson.status).toBe(400);
    expect(catchUpJson.body.code).toBe('IntelligenceNotConfigured');

    const dismissJson = await jsonRequest<ApiErrorResponse>(
      `${baseUrl}/api/journal/candidates/dismiss`,
      {
        method: 'POST',
        body: JSON.stringify({ gameId: 'some-game', candidateId: 'cand-1' }),
      },
    );
    expect(dismissJson.status).toBe(400);
    expect(dismissJson.body.code).toBe('IntelligenceNotConfigured');
  });

  it('queues stale finished reviews via POST /api/intelligence/catch-up and dismisses agent journal candidates', async () => {
    const { baseUrl, intelligenceService, repo } = await startSqliteServer();
    const gId = 'intel-catchup-and-dismiss-game';
    await createAndFinishSyntheticGame(baseUrl, { gameId: gId });

    // Cancel auto-enqueued job before worker runs so catch-up must pick up the unreviewed finished game
    await repo.cancelJobsForGame(gId, 'test reset before catch-up');

    const beforeCatchUp = await jsonRequest<GameReviewStatusResponse>(
      `${baseUrl}/api/intelligence/games/${gId}/review`,
    );
    expect(beforeCatchUp.status).toBe(200);
    expect(beforeCatchUp.body.status).toBe('idle');

    const catchUpRes = await jsonRequest<{ enqueued: number }>(
      `${baseUrl}/api/intelligence/catch-up`,
      { method: 'POST' },
    );
    expect(catchUpRes.status).toBe(200);
    expect(catchUpRes.body.enqueued).toBe(1);

    await intelligenceService.processAllPendingJobs();

    const afterCatchUp = await jsonRequest<GameReviewStatusResponse>(
      `${baseUrl}/api/intelligence/games/${gId}/review`,
    );
    expect(afterCatchUp.status).toBe(200);
    expect(afterCatchUp.body.status).toBe('ready');
    expect(afterCatchUp.body.candidates.length).toBeGreaterThanOrEqual(1);
    const cand = afterCatchUp.body.candidates[0]!;

    const journalBeforeDismiss = await jsonRequest<JournalListResponse>(
      `${baseUrl}/api/journal?gameId=${encodeURIComponent(gId)}&theme=xianxia&spoilers=false`,
    );
    expect(journalBeforeDismiss.status).toBe(200);
    expect((journalBeforeDismiss.body.candidates ?? []).some((c) => c.candidateId === cand.candidateId)).toBe(true);

    const dismissRes = await jsonRequest<{ dismissed: true }>(
      `${baseUrl}/api/journal/candidates/dismiss`,
      {
        method: 'POST',
        body: JSON.stringify({ gameId: gId, candidateId: cand.candidateId }),
      },
    );
    expect(dismissRes.status).toBe(200);
    expect(dismissRes.body).toEqual({ dismissed: true });

    const journalAfterDismiss = await jsonRequest<JournalListResponse>(
      `${baseUrl}/api/journal?gameId=${encodeURIComponent(gId)}&theme=xianxia&spoilers=false`,
    );
    expect(journalAfterDismiss.status).toBe(200);
    expect((journalAfterDismiss.body.candidates ?? []).some((c) => c.candidateId === cand.candidateId)).toBe(false);

    const reviewAfterDismiss = await jsonRequest<GameReviewStatusResponse>(
      `${baseUrl}/api/intelligence/games/${gId}/review`,
    );
    expect(reviewAfterDismiss.status).toBe(200);
    expect(reviewAfterDismiss.body.candidates.some((c) => c.candidateId === cand.candidateId)).toBe(false);
  });

  it('supports contextual_mastery exercises, excludeKeys rotation, stripped answer/reveal fields, novel:* evaluation, and takeaway journaling over HTTP', async () => {
    const { baseUrl } = await startSqliteServer();

    const gen1 = await jsonRequest<{ exercise: PublicComprehensionExercise | null }>(
      `${baseUrl}/api/intelligence/exercises/generate`,
      {
        method: 'POST',
        body: JSON.stringify({
          conceptId: 'initiative_sente',
          kind: 'contextual_mastery',
          theme: 'classic',
        }),
      },
    );
    expect(gen1.status).toBe(200);
    expect(gen1.body.exercise).not.toBeNull();
    const ex1 = gen1.body.exercise!;
    expect(ex1.kind).toBe('contextual_mastery');
    expect(ex1.origin).toBe('synthetic_corpus');
    expect(ex1.predictionBeforeReveal).toBe(true);
    expect(ex1.sourceGameId).toBe('novel:contextual_tenuki_bigger_board');
    expect('expectedSoundCoords' in ex1).toBe(false);
    expect('playableCoords' in ex1).toBe(false);
    expect('revealSummary' in ex1).toBe(false);

    const genRotated = await jsonRequest<{ exercise: PublicComprehensionExercise | null }>(
      `${baseUrl}/api/intelligence/exercises/generate`,
      {
        method: 'POST',
        body: JSON.stringify({
          kind: 'contextual_mastery',
          excludeKeys: [`${ex1.sourceGameId}:${ex1.sourceMoveNumber}`],
          theme: 'xianxia',
        }),
      },
    );
    expect(genRotated.status).toBe(200);
    expect(genRotated.body.exercise).not.toBeNull();
    expect(genRotated.body.exercise!.sourceGameId).not.toBe(ex1.sourceGameId);

    const evalRes = await jsonRequest<ComprehensionExerciseEvaluation>(
      `${baseUrl}/api/intelligence/exercises/evaluate`,
      {
        method: 'POST',
        body: JSON.stringify({
          exerciseId: ex1.exerciseId,
          selectedCoord: 'E6',
          explanationText:
            'Tenuki to E6 instead of crawling heavily at H3; whole board urgency outweighs a single stone in contact.',
        }),
      },
    );
    expect(evalRes.status).toBe(200);
    expect(evalRes.body.moveQualityBand).toBe('strong');
    expect(evalRes.body.soundChoice).toBe(true);
    expect(evalRes.body.comparedAlternatives).toBe(true);
    expect(evalRes.body.revealedContext).toContain('H3');
    expect(evalRes.body.awardedEvidenceType).toBe('contextual_mastery');

    const overviewAfter = await jsonRequest<IntelligenceOverviewResponse>(
      `${baseUrl}/api/intelligence/overview`,
    );
    expect(overviewAfter.status).toBe(200);
    const senteConcept = overviewAfter.body.concepts.find(
      (c) => c.conceptId === 'initiative_sente',
    );
    expect(senteConcept?.contextualEvidenceCount).toBe(1);
    expect(senteConcept?.distinctGameIds.some((id) => id.startsWith('novel:'))).toBe(false);

    const takeawayRes = await jsonRequest<{ entry: JournalEntryRecord }>(
      `${baseUrl}/api/journal`,
      {
        method: 'POST',
        body: JSON.stringify({
          conceptTags: [ex1.conceptId],
          playerNote: '[Initiative & Whole-Board Flow · Contextual Mastery] Choice E6 over crawling H3.',
          mentorReflection: evalRes.body.feedback,
          confirmedByPlayer: true,
          theme: 'classic',
          spoilerEligible: false,
        }),
      },
    );
    expect(takeawayRes.status).toBe(201);
    expect(takeawayRes.body.entry.gameId).toBeNull();
    expect(takeawayRes.body.entry.conceptTags).toEqual(['initiative_sente']);
  });
});
