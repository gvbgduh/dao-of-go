import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AiMood, AskQuestionResponse, DeadGroupProposal, GameSnapshot, ScoringRequest,
  StoneColor, TurnRecommendationTelemetry, UpdateSettingsRequest,
} from '@dao-of-go/shared';
import * as api from '../api/client';
import { subscribeGameEvents } from '../api/sse';
import type { SseStatus } from '../api/sse';
import {
  deadVerticesToCoordSet, deriveBoardView, extractHighlightCoords, extractRecommendedNextMoves,
  getVisibleMovesForDisplay, isPassRecommended, mapAiMoodToVisualMood, toggleDeadGroup, validateLocalMove,
} from '../go/boardState';
import type { BoardCoord } from '../go/boardState';

export type PendingTurnStage = 'idle' | 'submitting' | 'engine_pending' | 'narration_pending' | 'asking';
export interface TimelinePreviewState {
  readonly previewMoveCount: number | null;
  readonly setPreviewMoveCount: (count: number | null) => void;
}

interface StreamingNarration {
  turnId: string;
  text: string;
  mood: AiMood | null;
  coaching: string | null;
}

interface GameSession {
  gameId: string;
  abort: AbortController;
  snapshot: GameSnapshot | null;
  busy: boolean;
  targetRevision: number;
  loadSeq: number;
  lastSuccessfulLoad: number;
  loadInFlight: Promise<GameSnapshot | null> | null;
  retryTimer: ReturnType<typeof setTimeout> | undefined;
  retryAttempt: number;
  retryRequestIds: Map<string, string>;
  subscription: ReturnType<typeof subscribeGameEvents> | null;
}

type ScoringAction = {
  [Action in ScoringRequest['action']]: Omit<Extract<ScoringRequest, { action: Action }>, 'expectedGameRevision'>;
}[ScoringRequest['action']];

function conflictNotice(cause: api.ApiClientError): string {
  switch (cause.code) {
    case 'RevisionConflictError': return 'The game updated elsewhere. Synced with the server.';
    case 'IdempotencyMismatchError': return 'Request conflict with a previous action. Synced with the server.';
    case 'InvalidTurnStateError': return cause.message || 'Action not valid in the current phase. Synced with the server.';
    default: return 'The game changed. Synced with the server.';
  }
}

function movePrefixHash(moves: GameSnapshot['moves'], count: number): string {
  return moves.slice(0, count).map(({ color, gtpCoord }) => color + ':' + gtpCoord).join(';');
}

interface TimelinePreview {
  count: number;
  prefix: string;
}

function previewMatches(preview: TimelinePreview, moves: GameSnapshot['moves']): boolean {
  return preview.count <= moves.length && preview.prefix === movePrefixHash(moves, preview.count);
}

function isAiMood(value: unknown): value is AiMood {
  return value === 'calm' || value === 'amused' || value === 'impressed' ||
    value === 'stern' || value === 'teasing' || value === 'focused';
}

export function useGameController(gameId: string | null) {
  const active = useRef<GameSession | null>(null);
  const [loadedSnapshot, setSnapshot] = useState<GameSnapshot | null>(null);
  const [loading, setLoading] = useState(gameId !== null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sseStatus, setSseStatus] = useState<SseStatus>('closed');
  const [localStage, setLocalStage] = useState<PendingTurnStage>('idle');
  const [mutationBusy, setMutationBusy] = useState(false);
  const [streamingNarration, setStreamingNarration] = useState<StreamingNarration | null>(null);
  const [optimisticMove, setOptimisticMove] = useState<{ color: StoneColor; coord: BoardCoord } | null>(null);
  const [proposal, setProposal] = useState<DeadGroupProposal | null>(null);
  const [preview, setPreview] = useState<TimelinePreview | null>(null);
  const snapshot = loadedSnapshot?.gameId === gameId ? loadedSnapshot : null;
  const visibleMoves = useMemo(
    () => (snapshot ? getVisibleMovesForDisplay(snapshot.moves, snapshot.turns) : []),
    [snapshot],
  );

  const previewMoveCount = preview && snapshot && previewMatches(preview, visibleMoves) ? preview.count : null;

  function currentSession() {
    return active.current?.gameId === gameId ? active.current : null;
  }

  function matchesRenderedRevision(game: GameSnapshot): boolean {
    if (snapshot?.gameRevision === game.gameRevision) return true;
    setNotice('Board updated — please review before confirming.');
    return false;
  }

  function adopt(session: GameSession, next: GameSnapshot, resync = false) {
    if (active.current !== session || next.gameId !== session.gameId) return;
    const previous = session.snapshot;
    if (previous && (next.gameRevision < previous.gameRevision ||
        (!resync && next.gameRevision === previous.gameRevision && next.latestEventId < previous.latestEventId))) {
      return;
    }
    if (next.gameRevision !== previous?.gameRevision) session.retryRequestIds.clear();
    session.snapshot = next;
    setSnapshot(next);
    if (resync || next.gameRevision !== previous?.gameRevision) {
      setOptimisticMove(null);
      setProposal(null);
    }
    setPreview((current) => current && previewMatches(current, next.moves) ? current : null);
    const projectionChanged = previous && (
      previous.settings.theme !== next.settings.theme ||
      previous.settings.spoilerSettings.spoilersEnabled !== next.settings.spoilerSettings.spoilersEnabled
    );
    setStreamingNarration((stream) => {
      if (!stream || resync || projectionChanged) return null;
      const turn = next.turns.find(({ turnId }) => turnId === stream.turnId);
      return turn?.phase === 'narration_pending' ? stream : null;
    });
  }

  function reportError(session: GameSession, cause: unknown) {
    if (active.current !== session) return;
    if (cause instanceof api.ApiClientError && cause.status === 409) {
      if (cause.snapshot) adopt(session, cause.snapshot);
      else void load(session);
      setOptimisticMove(null);
      setError(null);
      setNotice(conflictNotice(cause));
      return;
    }
    setError(cause instanceof Error ? cause.message : String(cause));
  }

  function scheduleRetry(session: GameSession) {
    if (session.retryTimer !== undefined) return;
    const delay = 500 * 2 ** Math.min(session.retryAttempt++, 2);
    session.retryTimer = setTimeout(() => {
      session.retryTimer = undefined;
      if (active.current === session) void load(session);
    }, delay);
  }

  function load(session: GameSession): Promise<GameSnapshot | null> {
    if (session.loadInFlight) return session.loadInFlight;
    clearTimeout(session.retryTimer);
    session.retryTimer = undefined;
    const seq = ++session.loadSeq;
    session.loadInFlight = fetchAndReconcile(session, seq);
    return session.loadInFlight;
  }

  async function fetchAndReconcile(session: GameSession, seq: number): Promise<GameSnapshot | null> {
    try {
      const next = await api.fetchSnapshot(session.gameId, { signal: session.abort.signal });
      if (active.current !== session) return null;
      adopt(session, next);
      session.lastSuccessfulLoad = seq;
      setError(null);
      session.subscription ??= subscribeGameEvents(session.gameId, {
        afterEventId: next.latestEventId,
        onStatusChange: (status) => {
          if (active.current === session) setSseStatus(status);
        },
        onResyncSnapshot: (fresh) => {
          if (active.current !== session) return;
          adopt(session, fresh, true);
          session.lastSuccessfulLoad = session.loadSeq;
          setError(null);
        },
        onReconnectOpen: () => {
          if (active.current !== session) return;
          // An in-flight GET may have been served before the connection opened.
          const inFlight = session.loadInFlight;
          if (inFlight) {
            void inFlight.then(() => {
              if (active.current === session) void load(session);
            });
          } else void load(session);
        },
        onEvent: (event) => {
          if (active.current !== session) return;
          session.targetRevision = Math.max(session.targetRevision, event.gameRevision);
          if (session.targetRevision > (session.snapshot?.gameRevision ?? -1) &&
              session.retryTimer === undefined) void load(session);
          if (event.type === 'narration_delta') {
            const { turnId, text, mood, coaching } = event.payload;
            const known = session.snapshot?.turns.find((turn) => turn.turnId === turnId);
            if (event.gameRevision < (session.snapshot?.gameRevision ?? 0) || known?.phase === 'complete' ||
                typeof turnId !== 'string' || typeof text !== 'string') return;
            setStreamingNarration((stream) => ({
              turnId,
              text: (stream?.turnId === turnId ? stream.text : '') + text,
              mood: isAiMood(mood) ? mood : stream?.turnId === turnId ? stream.mood : null,
              coaching: typeof coaching === 'string' ? coaching : null,
            }));
          }
        },
      });
      if ((session.snapshot?.gameRevision ?? -1) < session.targetRevision) scheduleRetry(session);
      else session.retryAttempt = 0;
      return session.snapshot;
    } catch (cause) {
      if (active.current === session && seq > session.lastSuccessfulLoad) {
        reportError(session, cause);
        scheduleRetry(session);
      } else if (active.current === session &&
                 (session.snapshot?.gameRevision ?? -1) < session.targetRevision) {
        scheduleRetry(session);
      }
      return null;
    } finally {
      session.loadInFlight = null;
      if (active.current === session) setLoading(false);
    }
  }

  useEffect(() => {
    setSnapshot(null);
    setLoading(gameId !== null);
    setError(null);
    setNotice(null);
    setSseStatus('closed');
    setLocalStage('idle');
    setMutationBusy(false);
    setStreamingNarration(null);
    setOptimisticMove(null);
    setProposal(null);
    setPreview(null);
    if (gameId === null) return;

    const session: GameSession = {
      gameId, abort: new AbortController(), snapshot: null, busy: false, subscription: null,
      targetRevision: -1, loadSeq: 0, lastSuccessfulLoad: 0, loadInFlight: null,
      retryTimer: undefined, retryAttempt: 0, retryRequestIds: new Map(),
    };
    active.current = session;
    void load(session);
    return () => {
      active.current = null;
      clearTimeout(session.retryTimer);
      session.abort.abort();
      session.subscription?.unsubscribe();
    };
  }, [gameId]);

  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timeout);
  }, [notice]);

  async function refreshSnapshot(): Promise<GameSnapshot | null> {
    const session = currentSession();
    if (!session) return null;
    setError(null);
    return load(session);
  }

  async function mutate<T>(
    session: GameSession,
    request: () => Promise<T>,
    snapshotOf: (result: T) => GameSnapshot,
    stage: PendingTurnStage = 'idle',
  ): Promise<T | null> {
    if (session.busy) return null;
    session.busy = true;
    setMutationBusy(true);
    setError(null);
    setNotice(null);
    setLocalStage(stage);
    try {
      const result = await request();
      if (active.current !== session) return null;
      adopt(session, snapshotOf(result));
      return result;
    } catch (cause) {
      reportError(session, cause);
      return null;
    } finally {
      session.busy = false;
      if (active.current === session) {
        setMutationBusy(false);
        setLocalStage('idle');
        if (stage === 'submitting') setOptimisticMove(null);
      }
    }
  }

  async function withRequestId<T>(session: GameSession, payloadKey: string, request: (id: string) => Promise<T>) {
    const requestId = session.retryRequestIds.get(payloadKey) ?? crypto.randomUUID();
    session.retryRequestIds.set(payloadKey, requestId);
    try {
      const result = await request(requestId);
      session.retryRequestIds.delete(payloadKey);
      return result;
    } catch (cause) {
      if (cause instanceof api.ApiClientError && cause.status >= 400 && cause.status < 500) {
        session.retryRequestIds.delete(payloadKey);
      }
      throw cause;
    }
  }

  async function submitMove(
    coord: BoardCoord | null,
    playerMessage?: string | null,
    recommendationTelemetry?: TurnRecommendationTelemetry,
  ): Promise<boolean> {
    const session = currentSession();
    const game = session?.snapshot;
    if (!session || !game) return false;
    if (session.busy) {
      setNotice('Finishing previous action…');
      return false;
    }
    if (previewMoveCount !== null) {
      setNotice('Return to live board to place a stone.');
      return false;
    }
    if (!matchesRenderedRevision(game)) return false;
    if (game.phase !== 'playing') {
      setNotice('Moves are paused outside play.');
      return false;
    }
    if (pendingTurnPhase(game)) {
      setNotice('Waiting for the current turn to finish.');
      return false;
    }
    let move = 'pass';
    if (coord) {
      const result = validateLocalMove(game.rules, game.moves, coord);
      if (!result.ok) {
        setNotice(result.message);
        return false;
      }
      move = result.gtpCoord;
    }
    const message = playerMessage?.trim() || null;
    const payloadKey = JSON.stringify(['move', move, message, recommendationTelemetry ?? null]);
    if (coord) setOptimisticMove({ color: game.currentTurn, coord });
    return (await mutate(session, () => withRequestId(session, payloadKey, (requestId) => api.playTurn(session.gameId, {
      expectedGameRevision: game.gameRevision,
      requestId,
      move,
      playerMessage: message,
      ...(recommendationTelemetry !== undefined ? { recommendationTelemetry } : {}),
    }, { signal: session.abort.signal })), (result) => result.snapshot, 'submitting')) !== null;
  }

  async function askQuestion(
    question: string,
    options?: { readonly recommendationsActive?: boolean },
  ): Promise<AskQuestionResponse | null> {
    const session = currentSession();
    const game = session?.snapshot;
    if (!session || !game || session.busy || previewMoveCount !== null ||
        pendingTurnPhase(game) || !matchesRenderedRevision(game)) return null;
    const normalized = question.trim();
    const payloadKey = JSON.stringify(['ask', normalized, options?.recommendationsActive ?? null]);
    return mutate(session, () => withRequestId(session, payloadKey, (requestId) => api.askQuestion(session.gameId, {
      expectedGameRevision: game.gameRevision,
      requestId,
      question: normalized,
      ...(options?.recommendationsActive !== undefined
        ? { recommendationsActive: options.recommendationsActive }
        : {}),
    }, { signal: session.abort.signal })), (result) => result.snapshot, 'asking');
  }

  async function undoToMoveCount(targetMoveCount: number): Promise<boolean> {
    const session = currentSession();
    const game = session?.snapshot;
    if (!session || !game || !matchesRenderedRevision(game) || !Number.isInteger(targetMoveCount) ||
        targetMoveCount < 0 || targetMoveCount >= game.moves.length) return false;
    const result = await mutate(session, () => api.undoTurn(session.gameId, {
      expectedGameRevision: game.gameRevision, targetMoveCount,
    }, { signal: session.abort.signal }), (next) => next);
    if (result) setPreview(null);
    return result !== null;
  }

  async function resumePendingTurn(): Promise<boolean> {
    const session = currentSession();
    const game = session?.snapshot;
    const turn = game?.turns.at(-1);
    if (!session || !game || !turn || !pendingTurnPhase(game) ||
        previewMoveCount !== null || !matchesRenderedRevision(game)) return false;
    return (await mutate(session, () => api.playTurn(session.gameId, {
      expectedGameRevision: turn.preTurnGameRevision,
      requestId: turn.requestId,
      move: turn.playerMoveGtp,
      playerMessage: turn.playerMessage,
      resume: true,
    }, { signal: session.abort.signal }), (result) => result.snapshot, 'submitting')) !== null;
  }

  function undoLastTurn(): Promise<boolean> {
    const game = currentSession()?.snapshot;
    if (!game || !matchesRenderedRevision(game) || !game.moves.length) return Promise.resolve(false);
    const lastTurn = game.turns.findLast((turn) => turn.playerMoveNumber <= game.moves.length);
    return undoToMoveCount(lastTurn ? lastTurn.playerMoveNumber - 1 : game.moves.length - 1);
  }

  async function score(action: ScoringAction) {
    const session = currentSession();
    const game = session?.snapshot;
    if (!session || !game || previewMoveCount !== null || !matchesRenderedRevision(game) ||
        game.phase !== 'scoring') return null;
    return mutate(session, () => api.postScoring(session.gameId, {
      ...action, expectedGameRevision: game.gameRevision,
    }, { signal: session.abort.signal }), (result) => result.snapshot);
  }

  async function proposeDeadStones(): Promise<DeadGroupProposal | null> {
    const result = await score({ action: 'propose' });
    const next = result?.proposal;
    if (!next || next.gameRevision !== currentSession()?.snapshot?.gameRevision) return null;
    setProposal(next);
    return next;
  }

  async function toggleDeadStoneGroup(coord: BoardCoord): Promise<boolean> {
    const game = currentSession()?.snapshot;
    if (!game || previewMoveCount !== null || !matchesRenderedRevision(game) || game.phase !== 'scoring') return false;
    const deadVertices = toggleDeadGroup(game.rules, game.moves, game.deadStoneVertices, coord);
    if (deadVertices === game.deadStoneVertices) return false;
    return (await score({ action: 'set_dead', deadVertices })) !== null;
  }

  async function applyDeadStones(proposal: DeadGroupProposal): Promise<boolean> {
    const game = currentSession()?.snapshot;
    if (!game || !matchesRenderedRevision(game) || proposal.gameRevision !== game.gameRevision) return false;
    return (await score({ action: 'set_dead', deadVertices: proposal.deadVertices })) !== null;
  }

  async function updateSettings(patch: Omit<UpdateSettingsRequest, 'expectedGameRevision'>): Promise<boolean> {
    const session = currentSession();
    const game = session?.snapshot;
    if (!session || !game || !matchesRenderedRevision(game)) return false;
    return (await mutate(session, () => api.updateSettings(session.gameId, {
      ...patch, expectedGameRevision: game.gameRevision,
    }, { signal: session.abort.signal }), (next) => next)) !== null;
  }

  const setPreviewMoveCount: TimelinePreviewState['setPreviewMoveCount'] = (count) => {
    if (count === null || !snapshot || !Number.isFinite(count)) {
      setPreview(null);
      return;
    }
    const displayMoves = getVisibleMovesForDisplay(snapshot.moves, snapshot.turns);
    const moveCount = Math.max(0, Math.min(displayMoves.length, Math.trunc(count)));
    const next = { count: moveCount, prefix: movePrefixHash(displayMoves, moveCount) };
    const liveSnap = currentSession()?.snapshot;
    const liveDisplayMoves = liveSnap ? getVisibleMovesForDisplay(liveSnap.moves, liveSnap.turns) : null;
    setPreview(liveDisplayMoves && previewMatches(next, liveDisplayMoves) ? next : null);
  };

  const boardView = useMemo(() => snapshot && deriveBoardView({
    rules: snapshot.rules, moves: visibleMoves, phase: snapshot.phase,
    previewMoveCount, optimisticMove,
  }), [snapshot, visibleMoves, previewMoveCount, optimisticMove]);

  const { deadStoneKeys, highlightCoords, recommendedCoords, passRecommended, latestVisualMood } = useMemo(() => {
    const pending = pendingTurnPhase(snapshot) !== null;
    const turn = snapshot?.turns.findLast((entry) => previewMoveCount === null ||
      (entry.aiMoveNumber ?? entry.playerMoveNumber) <= previewMoveCount);
    const liveMood = previewMoveCount === null
      ? streamingNarration?.mood ?? snapshot?.eligibleBanterHistory.findLast(
        (entry) => entry.speakerRole === 'ai' && entry.mood !== undefined,
      )?.mood
      : null;
    const recommended = snapshot && previewMoveCount === null && snapshot.phase === 'playing' && !pending
      ? extractRecommendedNextMoves(
          snapshot.turns.at(-1),
          snapshot.rules,
          visibleMoves,
          snapshot.settings.recommendationCount,
        )
      : [];
    const recommendPass = Boolean(
      snapshot &&
      previewMoveCount === null &&
      snapshot.phase === 'playing' &&
      !pending &&
      isPassRecommended(snapshot.turns.at(-1)),
    );
    return {
      deadStoneKeys: deadVerticesToCoordSet(previewMoveCount === null ? snapshot?.deadStoneVertices ?? [] : []),
      highlightCoords: snapshot
        ? extractHighlightCoords(turn, snapshot.rules.boardSize, snapshot.settings.recommendationCount)
        : [],
      recommendedCoords: recommended,
      passRecommended: recommendPass,
      latestVisualMood: mapAiMoodToVisualMood(liveMood ?? turn?.aiMood),
    };
  }, [snapshot, visibleMoves, previewMoveCount, streamingNarration]);
  const pendingStage = localStage === 'asking'
    ? localStage : pendingTurnPhase(snapshot) ?? localStage;

  return {
    snapshot, visibleMoves, loading, error, notice, sseStatus, pendingStage, localStage, mutationBusy, streamingNarration, optimisticMove,
    proposal, previewMoveCount, setPreviewMoveCount, boardView, deadStoneKeys, highlightCoords, recommendedCoords, passRecommended,
    latestVisualMood, refreshSnapshot,
    placeMove: (
      coord: BoardCoord,
      playerMessage?: string | null,
      recommendationTelemetry?: TurnRecommendationTelemetry,
    ) => submitMove(coord, playerMessage, recommendationTelemetry),
    passTurn: (
      playerMessage?: string | null,
      recommendationTelemetry?: TurnRecommendationTelemetry,
    ) => submitMove(null, playerMessage, recommendationTelemetry),
    askQuestion, resumePendingTurn, undoLastTurn, undoToMoveCount, proposeDeadStones, toggleDeadStoneGroup, applyDeadStones,
    disputeScoring: async () => (await score({ action: 'dispute' })) !== null,
    finalizeScoring: async () => (await score({ action: 'finalize' })) !== null,
    updateSettings,
    isMutationBusy: () => active.current?.busy === true,
    clearError: () => setError(null),
    clearNotice: () => setNotice(null),
  };
}

function pendingTurnPhase(snapshot: GameSnapshot | null) {
  const phase = snapshot?.turns.at(-1)?.phase;
  return phase === 'engine_pending' || phase === 'narration_pending' ? phase : null;
}
