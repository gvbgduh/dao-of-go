import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRulesConfig, GoGameSession } from '@dao-of-go/go-core';
import type { AiMood, GameSnapshot, SseEventType, TurnAssessment, TurnRecord } from '@dao-of-go/shared';
import { ApiClientError, fetchRoster, getSgfDownloadUrl, playTurn } from '../src/api/client';
import { subscribeGameEvents } from '../src/api/sse';
import { useGameController } from '../src/hooks/useGameController';
import {
  boardCoordToGtp, computeBoardTacticalOverlays, computeToastDurationMs, countUnreadAiMessages,
  deadVerticesToCoordSet, deriveBoardView, extractHighlightCoords, extractRecommendedNextMoves,
  getGtpColumns, getHoshiPoints, getVisibleMovesForDisplay, gtpCoordToBoardCoord,
  isPassRecommended, mapAiMoodToVisualMood, recommendCodexLessonId, toggleDeadGroup, validateLocalMove,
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

  it('marks every stone in a chain in atari and removes the markers after capture', () => {
    const config = createRulesConfig({
      boardSize: 9,
      initialStones: [
        { color: 'W', vertex: [0, 0] }, { color: 'W', vertex: [1, 0] },
        { color: 'B', vertex: [2, 0] }, { color: 'B', vertex: [1, 1] },
      ],
    });
    const atari = [{ col: 0, row: 0 }, { col: 1, row: 0 }];
    const breath = [{ col: 0, row: 1 }];
    expect(computeBoardTacticalOverlays(config, [], null)).toEqual({
      atariCoords: atari, libertyCoords: breath,
    });
    expect(computeBoardTacticalOverlays(config, [], breath[0])).toEqual({
      atariCoords: atari, libertyCoords: breath,
    });
    expect(computeBoardTacticalOverlays(config, replay(config, 'A8'), null)).toEqual({
      atariCoords: [], libertyCoords: [],
    });
  });

  it('shows each liberty once for a connected chain or for adjacent chains sharing a liberty', () => {
    const connected = createRulesConfig({
      boardSize: 9,
      initialStones: [
        { color: 'B', vertex: [0, 0] }, { color: 'B', vertex: [0, 1] },
        { color: 'B', vertex: [1, 0] },
      ],
    });
    const focus = { col: 0, row: 0 };
    const sharedLiberty = { col: 1, row: 1 };
    expect(computeBoardTacticalOverlays(connected, [], focus).libertyCoords)
      .toEqual(expect.arrayContaining([sharedLiberty, { col: 2, row: 0 }, { col: 0, row: 2 }]));
    expect(computeBoardTacticalOverlays(connected, [], focus).libertyCoords).toHaveLength(3);
    expect(computeBoardTacticalOverlays(connected, [], sharedLiberty).libertyCoords).toEqual([]);

    const adjacent = createRulesConfig({
      boardSize: 9,
      initialStones: [
        { color: 'B', vertex: [0, 0] }, { color: 'B', vertex: [1, 1] },
        { color: 'W', vertex: [2, 1] },
      ],
    });
    const twoLibertyMoves = replay(adjacent, 'pass', 'B7');
    const overlay = computeBoardTacticalOverlays(adjacent, twoLibertyMoves, { col: 1, row: 0 });
    expect(overlay).toEqual({
      atariCoords: [],
      libertyCoords: [{ col: 1, row: 0 }, { col: 0, row: 1 }],
    });

    // Optimistic stone immediately updates liberty & atari calculations while waiting for the server.
    const optimisticOverlay = computeBoardTacticalOverlays(
      adjacent,
      replay(adjacent, 'pass'),
      { col: 1, row: 0 },
      { color: 'W', coord: { col: 1, row: 0 } },
    );
    expect(optimisticOverlay.atariCoords).toEqual([{ col: 0, row: 0 }, { col: 1, row: 0 }]);
    expect(optimisticOverlay.libertyCoords).toEqual([{ col: 2, row: 0 }]);

    const unfocusedOptimistic = computeBoardTacticalOverlays(
      adjacent,
      replay(adjacent, 'pass'),
      null,
      { color: 'W', coord: { col: 1, row: 0 } },
    );
    expect(unfocusedOptimistic.libertyCoords).toEqual(
      expect.arrayContaining([{ col: 0, row: 1 }, { col: 2, row: 0 }]),
    );
  });

  it('returns empty tactical overlays on an empty board', () => {
    const empty = createRulesConfig({ boardSize: 9 });
    expect(computeBoardTacticalOverlays(empty, [], null)).toEqual({ atariCoords: [], libertyCoords: [] });
    expect(computeBoardTacticalOverlays(empty, [], { col: 4, row: 4 })).toEqual({
      atariCoords: [], libertyCoords: [],
    });
  });

  it('recommends lessons in scoring, ko, atari, and move-quality priority order', () => {
    const turn = (moveQuality: TurnAssessment['moveQuality'], isKoCapture = false, isSelfAtari = false) =>
      ({ playerAssessment: { moveQuality, tacticalFacts: { isKoCapture, isSelfAtari } } }) as TurnRecord;
    const playing = { phase: 'playing', atariCount: 0 } as const;
    const koTurn = turn('blunder', true, true);
    expect(recommendCodexLessonId({ phase: 'scoring', latestTurn: koTurn, atariCount: 1 }))
      .toEqual({ lessonId: 'area-scoring', label: 'Scoring Guide' });
    expect(recommendCodexLessonId({ ...playing, latestTurn: koTurn, atariCount: 1 }))
      .toEqual({ lessonId: 'ko-rule', label: 'Ko Rule' });
    for (const input of [{ ...playing, atariCount: 1, latestTurn: turn('mistake') },
      { ...playing, latestTurn: turn('blunder', false, true) }]) {
      expect(recommendCodexLessonId(input)).toEqual({ lessonId: 'save-atari-stone', label: 'Escaping Atari' });
    }
    for (const quality of ['mistake', 'blunder'] as const) {
      expect(recommendCodexLessonId({ ...playing, latestTurn: turn(quality) }))
        .toEqual({ lessonId: 'two-eyes-life', label: 'Two Eyes & Shape' });
    }
    const playerSnapTurn = {
      playerAssessment: { moveQuality: 'brilliant', tacticalFacts: { isKoCapture: false, isSelfAtari: false, summary: '5 liberties, captured 5, snapback' } },
    } as TurnRecord;
    const aiSnapTurn = {
      playerAssessment: { moveQuality: 'good', tacticalFacts: { isKoCapture: false, isSelfAtari: true, summary: '1 liberty, captured 1, self-atari' } },
      aiAssessment: { moveQuality: 'good', tacticalFacts: { isKoCapture: false, isSelfAtari: false, summary: '8 liberties, captured 8, snapback' } },
    } as TurnRecord;
    expect(recommendCodexLessonId({ ...playing, atariCount: 1, latestTurn: playerSnapTurn }))
      .toEqual({ lessonId: 'snapback-throw-in', label: 'Throw-In Snapback' });
    expect(recommendCodexLessonId({ ...playing, atariCount: 1, latestTurn: aiSnapTurn }))
      .toEqual({ lessonId: 'snapback-throw-in', label: 'Throw-In Snapback' });
    expect(recommendCodexLessonId(playing)).toEqual({ lessonId: 'capture-opener', label: 'Codex Basics' });
  });

  const moods: [AiMood | null | undefined, VisualMoodId][] = [
    ['calm', 'calm'], ['amused', 'amused'], ['teasing', 'amused'], ['impressed', 'startled'],
    ['stern', 'deadpan'], ['focused', 'deadpan'], [null, 'calm'], [undefined, 'calm'],
  ];
  it.each(moods)('maps mood %s to %s', (mood, visual) => {
    expect(mapAiMoodToVisualMood(mood)).toBe(visual);
  });

  it('highlights valid placement alternatives graded cleanly across score-drop tiers', () => {
    const alternatives = ['J7', 'pass', 'I7', 'A1'].map((gtpCoord) => ({
      gtpCoord, winrate: 0.5, scoreLead: 0, visits: 20, pv: [],
    }));
    const assessment = { topPlayerAlternatives: alternatives } as TurnAssessment;
    const turn = { playerAssessment: assessment } as TurnRecord;
    expect(extractHighlightCoords(turn, 9)).toEqual([
      { col: 8, row: 2, tier: 'optimal' },
      { col: 0, row: 8, tier: 'optimal' },
    ]);
    expect(extractHighlightCoords(null, 9)).toEqual([]);
    expect(extractHighlightCoords({ ...turn, playerAssessment: null }, 9)).toEqual([]);
  });

  it('extracts legal graded recommended moves up to configurable 3/5/7/9 counts without hiding weaker options', () => {
    const emptyRules = createRulesConfig({ boardSize: 9 });
    const moves = replay(emptyRules, 'E5', 'C5');
    const legacyTurn = {
      aiMoveGtp: 'C5',
      candidateShortlist: [
        { candidateId: 'cand_1', gtpCoord: 'C5', sgfCoord: 'ce', vertex: [2, 4], isPass: false, gameRevision: 3, humanPolicy: 0.5, prior: 0.4, winrate: 0.5, scoreLead: 0, pv: ['C5', 'G5'], styleTag: 'human_sl_sampled' },
        { candidateId: 'cand_2', gtpCoord: 'D4', sgfCoord: 'dd', vertex: [3, 5], isPass: false, gameRevision: 3, humanPolicy: 0.2, prior: 0.2, winrate: 0.5, scoreLead: 0, pv: ['D4'], styleTag: 'human_sl_alternative' },
        { candidateId: 'cand_3', gtpCoord: 'F5', sgfCoord: 'fe', vertex: [5, 4], isPass: false, gameRevision: 3, humanPolicy: 0.1, prior: 0.1, winrate: 0.5, scoreLead: 0, pv: ['C5', 'C3'], styleTag: 'human_sl_alternative' },
      ],
    } as unknown as TurnRecord;
    expect(extractRecommendedNextMoves(legacyTurn, emptyRules, moves)).toEqual([
      { col: 6, row: 4, tier: 'optimal' }, // G5
      { col: 2, row: 6, tier: 'solid' },   // C3 (never leaks unplayed AI D4)
    ]);

    const postAiTurn = {
      ...legacyTurn,
      recommendedNextMoves: [
        { gtpCoord: 'E5', winrate: 0.6, scoreLead: 12.0, visits: 80, pv: ['E5'] }, // occupied, skipped
        { gtpCoord: 'F6', winrate: 0.58, scoreLead: 10.0, visits: 75, pv: ['F6', 'D4'] }, // optimal (0.0)
        { gtpCoord: 'D3', winrate: 0.55, scoreLead: 9.3, visits: 60, pv: ['D3'] },  // strong (0.7)
        { gtpCoord: 'G7', winrate: 0.51, scoreLead: 8.6, visits: 40, pv: ['G7'] },  // solid (1.4)
        { gtpCoord: 'B4', winrate: 0.45, scoreLead: 7.7, visits: 25, pv: ['B4'] },  // playable (2.3)
        { gtpCoord: 'H2', winrate: 0.35, scoreLead: 6.0, visits: 12, pv: ['H2'] },  // mistake (4.0)
        { gtpCoord: 'A9', winrate: 0.22, scoreLead: 3.0, visits: 4, pv: ['A9'] },   // bad (7.0)
        { gtpCoord: 'J1', winrate: 0.12, scoreLead: 0.5, visits: 1, pv: ['J1'] },   // blunder (9.5)
      ],
    } as unknown as TurnRecord;

    // Default count is 5 candidates across the gradient.
    expect(extractRecommendedNextMoves(postAiTurn, emptyRules, moves)).toEqual([
      { col: 5, row: 3, tier: 'optimal' },  // F6
      { col: 3, row: 6, tier: 'strong' },   // D3
      { col: 6, row: 2, tier: 'solid' },    // G7
      { col: 1, row: 5, tier: 'playable' }, // B4
      { col: 7, row: 7, tier: 'mistake' },  // H2
    ]);

    // Custom overrides cleanly cap at 3 or expand to 7/9 (showing bad & blunder rings too).
    expect(extractRecommendedNextMoves(postAiTurn, emptyRules, moves, 3).map((m) => m.tier)).toEqual([
      'optimal', 'strong', 'solid',
    ]);
    expect(extractRecommendedNextMoves(postAiTurn, emptyRules, moves, 7)).toEqual([
      { col: 5, row: 3, tier: 'optimal' },
      { col: 3, row: 6, tier: 'strong' },
      { col: 6, row: 2, tier: 'solid' },
      { col: 1, row: 5, tier: 'playable' },
      { col: 7, row: 7, tier: 'mistake' },
      { col: 0, row: 0, tier: 'bad' },
      { col: 8, row: 8, tier: 'blunder' },
    ]);

    const passTurn = {
      ...legacyTurn,
      recommendedNextMoves: [
        { gtpCoord: 'PASS', winrate: 0.01, scoreLead: -58.5, visits: 30, pv: ['PASS'] },
        { gtpCoord: 'F6', winrate: 0.01, scoreLead: -57.0, visits: 10, pv: ['F6'] },
      ],
    } as unknown as TurnRecord;
    expect(isPassRecommended(passTurn)).toBe(true);
    expect(isPassRecommended(postAiTurn)).toBe(false);
    expect(isPassRecommended(null)).toBe(false);
    // Board rings never try to plot PASS on an intersection while keeping real board moves intact.
    expect(extractRecommendedNextMoves(passTurn, emptyRules, moves)).toEqual([
      { col: 5, row: 3, tier: 'optimal' },
    ]);
  });

  it('scales chat popup duration between 12s and 24s and counts unread AI messages from watermark', () => {
    expect(computeToastDurationMs('')).toBe(12000);
    expect(computeToastDurationMs('Short quip.')).toBe(12000);
    expect(computeToastDurationMs('x'.repeat(100))).toBe(14500);
    expect(computeToastDurationMs('x'.repeat(500))).toBe(24000);

    const history = [
      { entryId: 'p1', speakerRole: 'player' as const },
      { entryId: 'a1', speakerRole: 'ai' as const },
      { entryId: 's1', speakerRole: 'system' as const },
      { entryId: 'a2', speakerRole: 'ai' as const },
      { entryId: 'p2', speakerRole: 'player' as const },
      { entryId: 'a3', speakerRole: 'ai' as const },
    ];
    expect(countUnreadAiMessages(history, null)).toBe(0);
    expect(countUnreadAiMessages(history, '')).toBe(3);
    expect(countUnreadAiMessages(history, 'a1')).toBe(2);
    expect(countUnreadAiMessages(history, 'a2')).toBe(1);
    expect(countUnreadAiMessages(history, 'a3')).toBe(0);
    expect(countUnreadAiMessages(history, 'missing_after_undo')).toBe(0);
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
  const callbacks = { onEvent: vi.fn(), onReconnectOpen: vi.fn(), onResyncSnapshot: vi.fn(), onStatusChange: vi.fn() };
  const subscription = subscribeGameEvents(gameId, { afterEventId, ...callbacks });
  return { ...callbacks, subscription, first: MockEventSource.connections[0]! };
}

describe('resumable game events', () => {
  it('deduplicates named events and reconnects with the last delivered cursor', async () => {
    const { subscription, first, onEvent, onReconnectOpen, onStatusChange } = subscribe(5);
    first.onopen?.();
    expect(onReconnectOpen).not.toHaveBeenCalled();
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
    MockEventSource.connections[1]?.onopen?.();
    expect(onReconnectOpen).toHaveBeenCalledOnce();
    subscription.unsubscribe();
    expect(onStatusChange.mock.calls.flat()).toEqual(['connecting', 'open', 'reconnecting', 'open', 'closed']);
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


type Cleanup = void | (() => void);

const hooks = vi.hoisted(() => ({
  index: 0,
  values: new Map<number, unknown>(),
  effects: new Map<number, { deps: readonly unknown[]; cleanup: Cleanup }>(),
  afterRender: [] as (() => void)[],
}));

// Drive controller renders and effects in Node while using its real HTTP and SSE clients.
vi.mock('react', () => ({
  useState<T>(initial: T) {
    const index = hooks.index++;
    if (!hooks.values.has(index)) hooks.values.set(index, initial);
    return [hooks.values.get(index) as T, (next: T | ((old: T) => T)) => {
      const previous = hooks.values.get(index) as T;
      hooks.values.set(index, typeof next === 'function' ? (next as (old: T) => T)(previous) : next);
    }] as const;
  },
  useRef<T>(initial: T) {
    const index = hooks.index++;
    if (!hooks.values.has(index)) hooks.values.set(index, { current: initial });
    return hooks.values.get(index) as { current: T };
  },
  useMemo: <T>(calculate: () => T) => calculate(),
  useEffect(effect: () => Cleanup, deps: readonly unknown[]) {
    const index = hooks.index++;
    const previous = hooks.effects.get(index);
    if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
    hooks.afterRender.push(() => {
      previous?.cleanup?.();
      hooks.effects.set(index, { deps, cleanup: effect() });
    });
  },
}));

function renderController() {
  hooks.index = 0;
  const controller = useGameController(gameId);
  for (const runEffect of hooks.afterRender.splice(0)) runEffect();
  return controller;
}

function controllerSnapshot(gameRevision: number, ...coordinates: string[]): GameSnapshot {
  const moves = replay(rules, ...coordinates);
  return {
    ...snapshot, gameRevision, latestEventId: gameRevision,
    rules, moves, phase: 'playing', currentTurn: moves.length % 2 === 0 ? 'B' : 'W',
    captures: { B: 0, W: 0 },
    settings: {
      flow: 'tutor', theme: 'classic', spoilerSettings: { spoilersEnabled: false },
      aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
      personaId: 'mentor', engineMode: 'offline_demo', coachingFrequency: 'active',
      humanSLProfile: 'rank_20k', explicitRankOverride: null,
    },
    boardAscii: '', turns: [], eligibleBanterHistory: [], deadStoneVertices: [], finalScore: null, updatedAt: '',
  };
}

function emitRevision(id: number, gameRevision: number) {
  MockEventSource.connections.at(-1)?.emit('game_updated', {
    id, gameId, gameRevision, type: 'game_updated', payload: {}, timestamp: '',
  });
}

describe('game controller', () => {
  afterEach(() => {
    for (const { cleanup } of hooks.effects.values()) cleanup?.();
    hooks.effects.clear();
    hooks.values.clear();
  });

  function start(fetchMock: typeof fetch) {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('EventSource', MockEventSource);
    renderController();
  }

  it('coalesces SSE refreshes and retries failures and snapshots behind the highest observed revision', async () => {
    const response = (revision: number) => Response.json({ snapshot: controllerSnapshot(revision) });
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(response(3))
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(response(4))
      .mockResolvedValueOnce(response(6));
    start(fetchMock);
    await vi.advanceTimersByTimeAsync(0);
    emitRevision(4, 4);
    emitRevision(5, 6);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(renderController().error).toBe('Offline');

    await vi.advanceTimersByTimeAsync(500);
    expect(renderController().snapshot?.gameRevision).toBe(4);
    expect(renderController().error).toBeNull();
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(renderController().snapshot?.gameRevision).toBe(6);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('ignores a late refresh failure after a successful SSE resync', async () => {
    const stale = Promise.withResolvers<Response>();
    const response = (revision: number) => Response.json({ snapshot: controllerSnapshot(revision) });
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response(3))
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(response(5));
    start(fetchMock);
    await vi.advanceTimersByTimeAsync(0);
    emitRevision(4, 5);
    MockEventSource.connections[0]?.emit('resync_required', {});
    await vi.advanceTimersByTimeAsync(500);
    expect(renderController().snapshot?.gameRevision).toBe(5);

    stale.reject(new Error('Late failure'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(renderController().error).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('reconciles on reconnect without an event and exits preview on a rewritten prefix', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ snapshot: controllerSnapshot(3, 'A8', 'pass') }))
      .mockResolvedValueOnce(Response.json({ snapshot: controllerSnapshot(4, 'A8', 'pass', 'D4') }))
      .mockResolvedValueOnce(Response.json({ snapshot: controllerSnapshot(5, 'B8', 'pass', 'D4') }));
    start(fetchMock);
    await vi.advanceTimersByTimeAsync(0);
    renderController().setPreviewMoveCount(2);
    expect(renderController().previewMoveCount).toBe(2);
    expect(await renderController().askQuestion('Why?')).toBeNull();
    expect(await renderController().proposeDeadStones()).toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
    await renderController().refreshSnapshot();
    expect(renderController().previewMoveCount).toBe(2);

    const first = MockEventSource.connections[0];
    first?.onopen?.();
    first?.onerror?.();
    await vi.advanceTimersByTimeAsync(500);
    MockEventSource.connections.at(-1)?.onopen?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(renderController().snapshot?.gameRevision).toBe(5);
    expect(renderController().previewMoveCount).toBeNull();
  });

  it.each([
    ['RevisionConflictError', 'Conflict', 'The game updated elsewhere. Synced with the server.'],
    ['IdempotencyMismatchError', 'Conflict', 'Request conflict with a previous action. Synced with the server.'],
    ['InvalidTurnStateError', 'Turn already in progress', 'Turn already in progress'],
    ['InvalidTurnStateError', '', 'Action not valid in the current phase. Synced with the server.'],
  ])('reports a %s received from the server', async (code, error, notice) => {
    const next = controllerSnapshot(4);
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ snapshot: controllerSnapshot(3) }))
      .mockResolvedValueOnce(Response.json({ snapshot: next, code, error }, { status: 409 }));
    start(fetchMock);
    await vi.advanceTimersByTimeAsync(0);
    expect(await renderController().passTurn()).toBe(false);
    expect(renderController().notice).toBe(notice);
    expect(renderController().snapshot?.gameRevision).toBe(4);
  });

  it('reuses Ask request IDs across ambiguous failures and guards callbacks from stale renders', async () => {
    const next = controllerSnapshot(4);
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ snapshot: controllerSnapshot(3) }))
      .mockRejectedValueOnce(new Error('Connection lost'))
      .mockResolvedValueOnce(Response.json({}, { status: 502 }))
      .mockResolvedValueOnce(Response.json({ snapshot: next }));
    start(fetchMock);
    await vi.advanceTimersByTimeAsync(0);
    const rendered = renderController();
    expect(await rendered.askQuestion('Why?')).toBeNull();
    expect(await rendered.askQuestion('Why?')).toBeNull();
    expect(await rendered.askQuestion('Why?')).toMatchObject({ snapshot: next });
    const bodies = fetchMock.mock.calls.slice(1).map(([, options]) => options?.body);
    expect(new Set(bodies).size).toBe(1);
    expect(await rendered.passTurn()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(renderController().notice).toBe('Board updated — please review before confirming.');
  });

  it('holds back pending AI reply moves during narration_pending and reveals once complete', () => {
    const moves = replay(rules, 'C5', 'D5');
    const makeTurn = (phase: TurnRecord['phase']): TurnRecord => ({
      turnId: 'turn-1',
      gameId: 'g-1',
      gameRevision: 1,
      preTurnGameRevision: 0,
      turnNumber: 1,
      phase,
      requestId: 'req-1',
      attemptId: 'att-1',
      playerColor: 'B',
      playerMoveNumber: 1,
      playerMoveGtp: 'C5',
      playerMessage: null,
      playerCapturedCount: 0,
      aiColor: 'W',
      aiMoveNumber: 2,
      aiMoveGtp: 'D5',
      aiCapturedCount: 0,
      aiMessage: phase === 'complete' ? 'Nice move' : null,
      aiMood: null,
      aiCoaching: null,
      candidateShortlist: [],
      playerAssessment: null,
      spoilerTags: [],
      createdAt: '',
      completedAt: null,
    });

    const hidden = getVisibleMovesForDisplay(moves, [makeTurn('narration_pending')]);
    expect(hidden).toHaveLength(1);
    expect(hidden[0]?.gtpCoord).toBe('C5');

    const revealed = getVisibleMovesForDisplay(moves, [makeTurn('complete')]);
    expect(revealed).toHaveLength(2);
    expect(revealed[1]?.gtpCoord).toBe('D5');

    const noAiTurn = { ...makeTurn('narration_pending'), aiMoveNumber: null, aiMoveGtp: null, aiColor: null };
    expect(getVisibleMovesForDisplay(moves, [noAiTurn])).toHaveLength(2);
  });
});
