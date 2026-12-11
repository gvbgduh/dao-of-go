import type { GameSnapshot, SseEvent, SseEventType } from '@dao-of-go/shared';
import { apiUrl, fetchSnapshot, gameApiPath } from './client';

export type SseStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface GameEventsOptions {
  readonly baseUrl?: string;
  readonly afterEventId?: number;
  readonly onEvent: (event: SseEvent) => void;
  readonly onReconnectOpen?: () => void;
  readonly onResyncSnapshot: (snapshot: GameSnapshot) => void;
  readonly onStatusChange: (status: SseStatus) => void;
}

const eventTypes: readonly SseEventType[] = [
  'turn_started', 'move_committed', 'narration_delta', 'turn_completed',
  'ask_completed', 'game_updated', 'resync_required',
];

export function subscribeGameEvents(gameId: string, options: GameEventsOptions) {
  let cursor = options.afterEventId ?? 0;
  let source: EventSource | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let failures = 0;
  let attempts = 0;
  let status: SseStatus | undefined;
  let needsReconcile = false;
  const abort = new AbortController();

  function setStatus(next: SseStatus) {
    if (status === next) return;
    status = next;
    options.onStatusChange(next);
  }

  function reconnect(resync: boolean) {
    const previous = source;
    source = null;
    previous?.close();
    if (closed) return;
    if (!resync) needsReconcile = true;
    setStatus('reconnecting');
    if (closed) return;
    const delay = Math.min(30_000, 500 * 2 ** Math.min(attempts++, 6));
    timer = setTimeout(() => {
      timer = undefined;
      if (resync) void recover();
      else connect();
    }, delay);
  }

  async function recover() {
    let snapshot: GameSnapshot;
    try {
      snapshot = await fetchSnapshot(gameId, { baseUrl: options.baseUrl, signal: abort.signal });
    } catch {
      if (!closed) reconnect(true);
      return;
    }
    if (closed) return;
    needsReconcile = false;
    // The server can reject a cursor ahead of its current history.
    cursor = snapshot.latestEventId;
    failures = 0;
    options.onResyncSnapshot(snapshot);
    if (!closed) connect();
  }

  function connect() {
    const path = `${gameApiPath(gameId, 'events')}?afterEventId=${cursor}`;
    const connection = new EventSource(apiUrl(path, options.baseUrl));
    source = connection;
    let openedAt = 0;
    connection.onopen = () => {
      if (source !== connection) return;
      const wasReconnecting = status === 'reconnecting';
      const shouldReconcile = wasReconnecting && needsReconcile;
      needsReconcile = false;
      openedAt = Date.now();
      setStatus('open');
      if (shouldReconcile && source === connection) options.onReconnectOpen?.();
    };
    connection.onerror = () => {
      if (source !== connection) return;
      if (openedAt && Date.now() - openedAt >= 30_000) {
        attempts = 0;
        failures = 0;
      }
      reconnect(++failures >= 2);
    };
    for (const type of eventTypes) {
      connection.addEventListener(type, (message: MessageEvent<string>) => {
        if (source !== connection) return;
        // This control frame has no event ID or SseEvent envelope and is followed by EOF.
        if (type === 'resync_required') {
          reconnect(true);
          return;
        }
        let event: SseEvent | null;
        try {
          event = JSON.parse(message.data) as SseEvent | null;
        } catch {
          return;
        }
        if (!event || event.type !== type || event.gameId !== gameId ||
            !Number.isSafeInteger(event.id) || event.id <= cursor) return;
        cursor = event.id;
        failures = 0;
        attempts = 0;
        options.onEvent(event);
      });
    }
  }

  setStatus('connecting');
  connect();

  return {
    get lastEventId() { return cursor; },
    unsubscribe() {
      if (closed) return;
      closed = true;
      const previous = source;
      source = null;
      previous?.close();
      clearTimeout(timer);
      abort.abort();
      setStatus('closed');
    },
  };
}
