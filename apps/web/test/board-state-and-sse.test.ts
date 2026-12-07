import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRulesConfig, GoGameSession } from '@dao-of-go/go-core';
import type { AiMood, GameSnapshot, SseEventType, TurnAssessment, TurnRecord } from '@dao-of-go/shared';
import { ApiClientError, fetchRoster, getSgfDownloadUrl, playTurn } from '../src/api/client';
import { subscribeGameEvents } from '../src/api/sse';
import {
  boardCoordToGtp, deadVerticesToCoordSet, deriveBoardView, extractHighlightCoords,
  getGtpColumns, getHoshiPoints, gtpCoordToBoardCoord, mapAiMoodToVisualMood,
  toggleDeadGroup, validateLocalMove,
} from '../src/go/boardState';
import type { VisualMoodId } from '../src/go/boardState';

const rules = createRulesConfig({
  boardSize: 9,
  initialStones: [
    { color: 'B', vertex: [1, 0] },
    { color: 'W', vertex: [0, 0] },
  ],
});

function replay(config: typeof rules, ...coords: string[]) {
  const game = GoGameSession.create(config);
  for (const coord of coords) {
    const result = game.playGtp(game.getCurrentTurn(), coord);
    if (!result.ok) throw new Error(result.message);
  }
  return game.getMoves();
}

describe('browser board adapter', () => {
  it('projects a capture, pass and timeline prefixes, including the setup position', () => {
    const moves = replay(rules, 'A8', 'pass');
    const live = deriveBoardView({ rules, moves });
    expect(live).toMatchObject({
      size: 9, moveCount: 2, captures: { B: 1, W: 0 }, lastMove: null,
      currentTurn: 'B', isPreviewing: false,
    });
    expect(live.board).toHaveLength(81);
    expect(live.board[0]).toBe(0);
    expect(live.board[9]).toBe(1);
    const first = deriveBoardView({ rules, moves, previewMoveCount: 1 });
    expect(first).toMatchObject({
      moveCount: 1, captures: { B: 1, W: 0 }, lastMove: { col: 0, row: 1 },
      currentTurn: 'W', isPreviewing: true,
    });
    const setup = deriveBoardView({ rules, moves, previewMoveCount: -1 });
    expect(setup.board.slice(0, 2)).toEqual([-1, 1]);
    expect(setup).toMatchObject({ moveCount: 0, captures: { B: 0, W: 0 } });
    expect(deriveBoardView({ rules, moves, previewMoveCount: 10 }).moveCount).toBe(2);
    expect(moves).toHaveLength(2);
  });

  it('applies legal optimistic moves only in the live position', () => {
    const optimisticMove = { color: 'B', coord: { col: 0, row: 1 } } as const;
    const input = { rules, moves: [], optimisticMove };
    expect(deriveBoardView(input)).toMatchObject({
      moveCount: 1, captures: { B: 1 }, lastMove: optimisticMove.coord,
    });
    expect(deriveBoardView({ ...input, previewMoveCount: 0 }).moveCount).toBe(0);
    expect(deriveBoardView({ ...input, phase: 'scoring' }).moveCount).toBe(0);
    expect(deriveBoardView({
      ...input, optimisticMove: { ...optimisticMove, coord: { col: 0, row: 0 } },
    }).moveCount).toBe(0);
  });

  it('maps coordinates using top-left board rows and skips GTP column I', () => {
    expect(boardCoordToGtp({ col: 8, row: 0 }, 9)).toBe('J9');
    expect(gtpCoordToBoardCoord('T1', 19)).toEqual({ col: 18, row: 18 });
    expect(gtpCoordToBoardCoord('I4', 13)).toBeNull();
    expect(getGtpColumns(13)).toHaveLength(13);
    expect([getHoshiPoints(9).length, getHoshiPoints(13).length, getHoshiPoints(19).length])
      .toEqual([5, 5, 9]);
  });

  it('validates legal moves, occupied intersections, suicide and bounds', () => {
    expect(validateLocalMove(rules, [], { col: 0, row: 1 })).toEqual({ ok: true, gtpCoord: 'A8' });
    expect(validateLocalMove(rules, [], { col: 0, row: 0 })).toMatchObject({ ok: false, reason: 'occupied' });
    expect(validateLocalMove(rules, replay(rules, 'A8'), { col: 0, row: 0 }))
      .toMatchObject({ ok: false, reason: 'suicide' });
    expect(validateLocalMove(rules, [], { col: 9, row: 0 })).toMatchObject({ ok: false, reason: 'out_of_bounds' });
  });

  it('rejects immediate ko and a two-ko positional repetition', () => {
    const config = createRulesConfig({
      boardSize: 9,
      initialStones: [
        { color: 'B', vertex: [2, 0] }, { color: 'B', vertex: [1, 1] },
        { color: 'B', vertex: [2, 2] }, { color: 'W', vertex: [3, 0] },
        { color: 'W', vertex: [3, 2] }, { color: 'W', vertex: [4, 1] },
        { color: 'W', vertex: [2, 1] },
        { color: 'W', vertex: [2, 6] }, { color: 'W', vertex: [1, 7] },
        { color: 'W', vertex: [2, 8] }, { color: 'B', vertex: [3, 6] },
        { color: 'B', vertex: [3, 8] }, { color: 'B', vertex: [4, 7] },
        { color: 'B', vertex: [2, 7] },
      ],
    });
    expect(validateLocalMove(config, replay(config, 'D8'), { col: 2, row: 1 }))
      .toMatchObject({ ok: false, reason: 'ko' });
    expect(validateLocalMove(config, replay(config, 'D8', 'D2', 'pass', 'C8'), { col: 2, row: 7 }))
      .toMatchObject({ ok: false, reason: 'superko' });
  });

  it('toggles entire chains while preserving other marks and ignoring empty clicks', () => {
    const moves = replay(rules, 'B8', 'J1', 'C8', 'pass', 'pass');
    const other = [[8, 8]] as const;
    const marked = toggleDeadGroup(rules, moves, other, { col: 1, row: 1 });
    expect(deadVerticesToCoordSet(marked)).toEqual(new Set(['8,8', '1,0', '1,1', '2,1']));
    expect(toggleDeadGroup(rules, moves, marked, { col: 2, row: 1 })).toEqual(other);
    expect(toggleDeadGroup(rules, moves, marked, { col: 4, row: 4 })).toBe(marked);
    expect(deadVerticesToCoordSet(toggleDeadGroup(rules, moves, [[1, 1]], { col: 1, row: 0 })))
      .toEqual(new Set(['1,0', '1,1', '2,1']));
  });

  const moods: [AiMood | null | undefined, VisualMoodId][] = [
    ['calm', 'calm'], ['amused', 'amused'], ['teasing', 'amused'], ['impressed', 'startled'],
    ['stern', 'deadpan'], ['focused', 'deadpan'], [null, 'calm'], [undefined, 'calm'],
  ];
  it.each(moods)('maps mood %s to %s', (mood, visual) => {
    expect(mapAiMoodToVisualMood(mood)).toBe(visual);
  });

  it('highlights only valid placement alternatives in engine order', () => {
    const alternatives = ['J7', 'pass', 'I7', 'A1'].map((gtpCoord) => ({
      gtpCoord, winrate: 0.5, scoreLead: 0, visits: 20, pv: [],
    }));
    const assessment = { topPlayerAlternatives: alternatives } as TurnAssessment;
    const turn = { playerAssessment: assessment } as TurnRecord;
    expect(extractHighlightCoords(turn, 9)).toEqual([{ col: 8, row: 2 }, { col: 0, row: 8 }]);
    expect(extractHighlightCoords(null, 9)).toEqual([]);
    expect(extractHighlightCoords({ ...turn, playerAssessment: null }, 9)).toEqual([]);
  });
});

const gameId = 'game/1';
const snapshot = { gameId, gameRevision: 3, latestEventId: 12 } as GameSnapshot;

class MockEventSource extends EventTarget {
  static connections: MockEventSource[] = [];
  readonly url: string;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();

  constructor(url: string) {
    super();
    this.url = url;
    MockEventSource.connections.push(this);
  }

  emit(type: SseEventType, data: object) {
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
  }

  event(id: number, type: SseEventType = 'move_committed') {
    this.emit(type, { id, gameId, gameRevision: 3, type, payload: {}, timestamp: '' });
  }
}

afterEach(() => {
  MockEventSource.connections = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('browser API', () => {
  it('preserves the authoritative snapshot and code on a CAS conflict', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      error: 'Revision changed', code: 'revision_conflict', snapshot,
    }, { status: 409 }));
    vi.stubGlobal('fetch', fetchMock);
    const req = { expectedGameRevision: 2, requestId: 'move-1', move: 'A1' };
    const response = playTurn(gameId, req, { baseUrl: 'https://example.test/' });
    await expect(response).rejects.toBeInstanceOf(ApiClientError);
    await expect(response).rejects.toMatchObject({
      status: 409, code: 'revision_conflict', snapshot, message: 'Revision changed',
    });
    expect(fetchMock).toHaveBeenCalledWith('https://example.test/api/games/game%2F1/turns',
      expect.objectContaining({ method: 'POST', credentials: 'same-origin', body: JSON.stringify(req) }));
  });

  it('encodes roster filters and SGF URLs and handles non-JSON HTTP errors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('Unavailable', { status: 502 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchRoster({ theme: 'classic', spoilersEnabled: false })).rejects
      .toMatchObject({ status: 502, snapshot: null, message: 'HTTP 502' });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/roster?theme=classic&spoilers=false');
    expect(getSgfDownloadUrl(gameId)).toBe('/api/games/game%2F1/sgf');
  });
});

function subscribe(afterEventId = 0) {
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', MockEventSource);
  const callbacks = { onEvent: vi.fn(), onResyncSnapshot: vi.fn(), onStatusChange: vi.fn() };
  const subscription = subscribeGameEvents(gameId, { afterEventId, ...callbacks });
  return { ...callbacks, subscription, first: MockEventSource.connections[0]! };
}

describe('resumable game events', () => {
  it('deduplicates named events and reconnects with the last delivered cursor', async () => {
    const { subscription, first, onEvent, onStatusChange } = subscribe(5);
    first.onopen?.();
    const eventTypes = [
      'turn_started', 'move_committed', 'narration_delta', 'turn_completed', 'ask_completed', 'game_updated',
    ] as const;
    eventTypes.forEach((type, index) => first.event(index + 6, type));
    first.event(8, 'narration_delta');
    first.onerror?.();
    first.event(13);
    expect(onEvent).toHaveBeenCalledTimes(6);
    expect(subscription.lastEventId).toBe(11);
    expect(first.close).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(500);
    expect(MockEventSource.connections[1]?.url).toBe('/api/games/game%2F1/events?afterEventId=11');
    subscription.unsubscribe();
    expect(onStatusChange.mock.calls.flat()).toEqual(['connecting', 'open', 'reconnecting', 'closed']);
  });

  it('closes on the ID-less resync frame and adopts the snapshot cursor, even when it is lower', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ snapshot }));
    vi.stubGlobal('fetch', fetchMock);
    const { subscription, first, onResyncSnapshot, onEvent } = subscribe(20);
    first.emit('resync_required', { latestEventId: 10, reason: 'cursor_ahead_of_server' });
    first.onerror?.();
    expect(first.close).toHaveBeenCalledOnce();
    expect(onEvent).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(onResyncSnapshot).toHaveBeenCalledWith(snapshot);
    expect(subscription.lastEventId).toBe(12);
    expect(MockEventSource.connections[1]?.url).toBe('/api/games/game%2F1/events?afterEventId=12');
    subscription.unsubscribe();
  });

  it('resyncs after repeated errors and backs off when the snapshot fetch fails', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ snapshot }));
    vi.stubGlobal('fetch', fetchMock);
    const { subscription, first, onResyncSnapshot } = subscribe();
    first.onerror?.();
    await vi.advanceTimersByTimeAsync(500);
    MockEventSource.connections[1]?.onerror?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(MockEventSource.connections).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(onResyncSnapshot).toHaveBeenCalledWith(snapshot);
    expect(MockEventSource.connections).toHaveLength(3);
    subscription.unsubscribe();
  });

  it('aborts in-flight recovery and ignores a late snapshot after unsubscribe', async () => {
    let resolveFetch: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => { resolveFetch = resolve; });
    const fetchMock = vi.fn<typeof fetch>().mockReturnValue(pending);
    vi.stubGlobal('fetch', fetchMock);
    const { subscription, first, onResyncSnapshot } = subscribe();
    first.emit('resync_required', {});
    await vi.advanceTimersByTimeAsync(500);
    subscription.unsubscribe();
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    resolveFetch(Response.json({ snapshot }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onResyncSnapshot).not.toHaveBeenCalled();
    expect(MockEventSource.connections).toHaveLength(1);
  });
});
