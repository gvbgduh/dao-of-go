import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AiMood, AskQuestionResponse, DeadGroupProposal, GameSnapshot, ScoringRequest,
  StoneColor, UpdateSettingsRequest,
} from '@dao-of-go/shared';
import * as api from '../api/client';
import { subscribeGameEvents } from '../api/sse';
import type { SseStatus } from '../api/sse';
import {
  deadVerticesToCoordSet, deriveBoardView, extractHighlightCoords, mapAiMoodToVisualMood,
  toggleDeadGroup, validateLocalMove,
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
  subscription: ReturnType<typeof subscribeGameEvents> | null;
}

type ScoringAction = {
  [Action in ScoringRequest['action']]: Omit<Extract<ScoringRequest, { action: Action }>, 'expectedGameRevision'>;
}[ScoringRequest['action']];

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
  const [streamingNarration, setStreamingNarration] = useState<StreamingNarration | null>(null);
  const [optimisticMove, setOptimisticMove] = useState<{ color: StoneColor; coord: BoardCoord } | null>(null);
  const [proposal, setProposal] = useState<DeadGroupProposal | null>(null);
  const [previewMoveCount, setPreview] = useState<number | null>(null);
  const snapshot = loadedSnapshot?.gameId === gameId ? loadedSnapshot : null;

  function currentSession() {
    return active.current?.gameId === gameId ? active.current : null;
  }

  function adopt(session: GameSession, next: GameSnapshot, resync = false) {
    if (active.current !== session || next.gameId !== session.gameId) return;
    const previous = session.snapshot;
    if (previous && (next.gameRevision < previous.gameRevision ||
        (!resync && next.gameRevision === previous.gameRevision && next.latestEventId < previous.latestEventId))) {
      return;
    }
    session.snapshot = next;
    setSnapshot(next);
    if (resync || next.gameRevision !== previous?.gameRevision) {
      setOptimisticMove(null);
      setProposal(null);
    }
    setPreview((count) => count !== null && count > next.moves.length ? null : count);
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
    if (cause instanceof api.ApiClientError && cause.status === 409 && cause.snapshot) {
      adopt(session, cause.snapshot);
      setOptimisticMove(null);
      setError(null);
      setNotice('The game changed. Synced with the server.');
      return;
    }
    setError(cause instanceof Error ? cause.message : String(cause));
  }

  async function load(session: GameSession): Promise<GameSnapshot | null> {
    try {
      const next = await api.fetchSnapshot(session.gameId, { signal: session.abort.signal });
      if (active.current !== session) return null;
      adopt(session, next);
      session.subscription ??= subscribeGameEvents(session.gameId, {
        afterEventId: next.latestEventId,
        onStatusChange: (status) => {
          if (active.current === session) setSseStatus(status);
        },
        onResyncSnapshot: (fresh) => adopt(session, fresh, true),
        onEvent: (event) => {
          if (active.current !== session) return;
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
          } else if (event.type !== 'resync_required' &&
                     event.gameRevision > (session.snapshot?.gameRevision ?? -1)) {
            // Fetch after each persisted change, including both sides' move commits.
            void load(session);
          }
        },
      });
      return session.snapshot;
    } catch (cause) {
      reportError(session, cause);
      return null;
    } finally {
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
    setStreamingNarration(null);
    setOptimisticMove(null);
    setProposal(null);
    setPreview(null);
    if (gameId === null) return;

    const session: GameSession = {
      gameId, abort: new AbortController(), snapshot: null, busy: false, subscription: null,
    };
    active.current = session;
    void load(session);
    return () => {
      active.current = null;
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
        setLocalStage('idle');
        if (stage === 'submitting') setOptimisticMove(null);
      }
    }
  }

  async function submitMove(coord: BoardCoord | null, playerMessage?: string | null): Promise<boolean> {
    const session = currentSession();
    const game = session?.snapshot;
    if (!session || !game || session.busy || game.phase !== 'playing' ||
        previewMoveCount !== null || pendingTurnPhase(game)) return false;
    let move = 'pass';
    if (coord) {
      const result = validateLocalMove(game.rules, game.moves, coord);
      if (!result.ok) {
        setNotice(result.message);
        return false;
      }
      move = result.gtpCoord;
    }
    const requestId = crypto.randomUUID();
    if (coord) setOptimisticMove({ color: game.currentTurn, coord });
    return (await mutate(session, () => api.playTurn(session.gameId, {
      expectedGameRevision: game.gameRevision, requestId, move, playerMessage,
    }, { signal: session.abort.signal }), (result) => result.snapshot, 'submitting')) !== null;
  }

  async function askQuestion(question: string): Promise<AskQuestionResponse | null> {
    const session = currentSession();
    const game = session?.snapshot;
    if (!session || !game || session.busy) return null;
    const requestId = crypto.randomUUID();
    return mutate(session, () => api.askQuestion(session.gameId, {
      expectedGameRevision: game.gameRevision, requestId, question,
    }, { signal: session.abort.signal }), (result) => result.snapshot, 'asking');
  }

  async function undoToMoveCount(targetMoveCount: number): Promise<boolean> {
    const session = currentSession();
    const game = session?.snapshot;
    if (!session || !game || !Number.isInteger(targetMoveCount) ||
        targetMoveCount < 0 || targetMoveCount >= game.moves.length) return false;
    const result = await mutate(session, () => api.undoTurn(session.gameId, {
      expectedGameRevision: game.gameRevision, targetMoveCount,
    }, { signal: session.abort.signal }), (next) => next);
    if (result) setPreview(null);
    return result !== null;
  }

  function undoLastTurn(): Promise<boolean> {
    const game = currentSession()?.snapshot;
    if (!game?.moves.length) return Promise.resolve(false);
    const lastTurn = game.turns.findLast((turn) => turn.playerMoveNumber <= game.moves.length);
    return undoToMoveCount(lastTurn ? lastTurn.playerMoveNumber - 1 : game.moves.length - 1);
  }

  async function score(action: ScoringAction) {
    const session = currentSession();
    const game = session?.snapshot;
    if (!session || !game || game.phase !== 'scoring') return null;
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
    if (!game || game.phase !== 'scoring' || previewMoveCount !== null) return false;
    const deadVertices = toggleDeadGroup(game.rules, game.moves, game.deadStoneVertices, coord);
    if (deadVertices === game.deadStoneVertices) return false;
    return (await score({ action: 'set_dead', deadVertices })) !== null;
  }

  async function applyDeadStones(deadVertices: readonly (readonly [number, number])[]): Promise<boolean> {
    const game = currentSession()?.snapshot;
    if (!game || game.phase !== 'scoring' || previewMoveCount !== null) return false;
    return (await score({ action: 'set_dead', deadVertices })) !== null;
  }

  async function updateSettings(patch: Omit<UpdateSettingsRequest, 'expectedGameRevision'>): Promise<boolean> {
    const session = currentSession();
    const game = session?.snapshot;
    if (!session || !game) return false;
    return (await mutate(session, () => api.updateSettings(session.gameId, {
      ...patch, expectedGameRevision: game.gameRevision,
    }, { signal: session.abort.signal }), (next) => next)) !== null;
  }

  const setPreviewMoveCount: TimelinePreviewState['setPreviewMoveCount'] = (count) => {
    const game = currentSession()?.snapshot;
    setPreview(count !== null && game && Number.isFinite(count)
      ? Math.max(0, Math.min(game.moves.length, Math.trunc(count))) : null);
  };

  const boardView = useMemo(() => snapshot && deriveBoardView({
    rules: snapshot.rules, moves: snapshot.moves, phase: snapshot.phase,
    previewMoveCount, optimisticMove,
  }), [snapshot, previewMoveCount, optimisticMove]);

  const { deadStoneKeys, highlightCoords, latestVisualMood } = useMemo(() => {
    const turn = snapshot?.turns.findLast((entry) => previewMoveCount === null ||
      (entry.aiMoveNumber ?? entry.playerMoveNumber) <= previewMoveCount);
    const liveMood = previewMoveCount === null
      ? streamingNarration?.mood ?? snapshot?.eligibleBanterHistory.findLast(
        (entry) => entry.speakerRole === 'ai' && entry.mood !== undefined,
      )?.mood
      : null;
    return {
      deadStoneKeys: deadVerticesToCoordSet(previewMoveCount === null ? snapshot?.deadStoneVertices ?? [] : []),
      highlightCoords: snapshot ? extractHighlightCoords(turn, snapshot.rules.boardSize) : [],
      latestVisualMood: mapAiMoodToVisualMood(liveMood ?? turn?.aiMood),
    };
  }, [snapshot, previewMoveCount, streamingNarration]);
  const pendingStage = localStage === 'asking'
    ? localStage : pendingTurnPhase(snapshot) ?? localStage;

  return {
    snapshot, loading, error, notice, sseStatus, pendingStage, streamingNarration, optimisticMove,
    proposal, previewMoveCount, setPreviewMoveCount, boardView, deadStoneKeys, highlightCoords,
    latestVisualMood, refreshSnapshot,
    placeMove: (coord: BoardCoord, playerMessage?: string | null) => submitMove(coord, playerMessage),
    passTurn: (playerMessage?: string | null) => submitMove(null, playerMessage),
    askQuestion, undoLastTurn, undoToMoveCount, proposeDeadStones, toggleDeadStoneGroup, applyDeadStones,
    disputeScoring: async () => (await score({ action: 'dispute' })) !== null,
    finalizeScoring: async () => (await score({ action: 'finalize' })) !== null,
    updateSettings,
    clearError: () => setError(null),
    clearNotice: () => setNotice(null),
  };
}

function pendingTurnPhase(snapshot: GameSnapshot | null) {
  const phase = snapshot?.turns.at(-1)?.phase;
  return phase === 'engine_pending' || phase === 'narration_pending' ? phase : null;
}
