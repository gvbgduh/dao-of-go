import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SseEvent, SseEventType } from '@dao-of-go/shared';

const MAX_SOCKET_QUEUED_BYTES = 64 * 1024;

export class InvalidSseCursorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSseCursorError';
  }
}

interface GameStreamState {
  nextEventId: number;
  committedEventId: number;
  buffer: SseEvent[];
  readonly clients: Set<ServerResponse>;
}

export interface SseHubOptions {
  readonly maxBufferSize?: number;
  readonly keepaliveIntervalMs?: number;
}

function parseStrictCursorToken(raw: string | undefined | null, label: string): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new InvalidSseCursorError(`Invalid ${label} "${raw}"`);
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new InvalidSseCursorError(`Invalid ${label} "${raw}"`);
  }
  return num;
}

function resolveReconnectCursor(
  afterEventIdQuery: string | null | undefined,
  lastEventIdHeader: string | string[] | undefined,
): number | null {
  const headerRaw = Array.isArray(lastEventIdHeader) ? lastEventIdHeader[0] : lastEventIdHeader;
  const parsedHeader = parseStrictCursorToken(headerRaw, 'Last-Event-ID');
  const parsedQuery = parseStrictCursorToken(afterEventIdQuery, 'afterEventId');
  // Safari/native EventSource updates Last-Event-ID across reconnects while keeping URL query fixed.
  return parsedHeader ?? parsedQuery;
}

function writeRawFrame(res: ServerResponse, chunk: string): boolean {
  if (res.writableEnded || res.destroyed) return false;
  if (res.writableLength > MAX_SOCKET_QUEUED_BYTES) {
    try {
      res.destroy();
    } catch {
      // ignore
    }
    return false;
  }
  try {
    res.write(chunk);
    return true;
  } catch {
    return false;
  }
}

function formatSseEventFrame(event: SseEvent): string {
  return `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export class SseHub {
  private readonly maxBufferSize: number;
  private readonly keepaliveIntervalMs: number;
  private readonly streams = new Map<string, GameStreamState>();
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options?: SseHubOptions) {
    this.maxBufferSize = options?.maxBufferSize ?? 256;
    this.keepaliveIntervalMs = options?.keepaliveIntervalMs ?? 15_000;
    if (this.keepaliveIntervalMs > 0) {
      this.keepaliveTimer = setInterval(() => {
        this.broadcastKeepalive();
      }, this.keepaliveIntervalMs);
      this.keepaliveTimer.unref();
    }
  }

  private getOrCreateState(gameId: string): GameStreamState {
    let state = this.streams.get(gameId);
    if (!state) {
      state = {
        nextEventId: 0,
        committedEventId: 0,
        buffer: [],
        clients: new Set(),
      };
      this.streams.set(gameId, state);
    }
    return state;
  }

  syncLatestEventId(gameId: string, storedLatestEventId: number): number {
    const state = this.getOrCreateState(gameId);
    if (storedLatestEventId > state.nextEventId) {
      state.nextEventId = storedLatestEventId;
    }
    if (storedLatestEventId > state.committedEventId) {
      state.committedEventId = storedLatestEventId;
    }
    return state.committedEventId;
  }

  getLatestEventId(gameId: string): number {
    return this.streams.get(gameId)?.committedEventId ?? 0;
  }

  reserveEventId(gameId: string, knownMinEventId = 0): number {
    const state = this.getOrCreateState(gameId);
    if (knownMinEventId > state.nextEventId) {
      state.nextEventId = knownMinEventId;
    }
    return ++state.nextEventId;
  }

  dispatchReservedEvent(
    eventId: number,
    gameId: string,
    gameRevision: number,
    type: SseEventType,
    payload: Record<string, unknown>,
  ): SseEvent {
    const state = this.getOrCreateState(gameId);
    if (eventId > state.nextEventId) {
      state.nextEventId = eventId;
    }
    if (eventId > state.committedEventId) {
      state.committedEventId = eventId;
    }
    const event: SseEvent = {
      id: eventId,
      gameId,
      gameRevision,
      type,
      payload,
      timestamp: new Date().toISOString(),
    };

    if (this.maxBufferSize > 0) {
      state.buffer.push(event);
      while (state.buffer.length > this.maxBufferSize) {
        state.buffer.shift();
      }
    }

    const frame = formatSseEventFrame(event);
    for (const client of Array.from(state.clients)) {
      if (!writeRawFrame(client, frame)) {
        state.clients.delete(client);
      }
    }

    return event;
  }

  publish(
    gameId: string,
    gameRevision: number,
    type: SseEventType,
    payload: Record<string, unknown>,
  ): SseEvent {
    const id = this.reserveEventId(gameId);
    return this.dispatchReservedEvent(id, gameId, gameRevision, type, payload);
  }

  subscribe(input: {
    readonly gameId: string;
    readonly req: IncomingMessage;
    readonly res: ServerResponse;
    readonly afterEventIdQuery?: string | null;
    readonly storedLatestEventId: number;
    readonly currentGameRevision: number;
    readonly projectBufferedEvent?: (event: SseEvent) => SseEvent | null;
  }): void {
    const cursor = resolveReconnectCursor(input.afterEventIdQuery, input.req.headers['last-event-id']);
    const state = this.getOrCreateState(input.gameId);
    const committedEventId = this.syncLatestEventId(input.gameId, input.storedLatestEventId);

    const { res, req } = input;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    writeRawFrame(res, 'retry: 3000\n\n');

    if (cursor !== null) {
      if (cursor > committedEventId) {
        const resyncPayload: Record<string, unknown> = {
          latestEventId: committedEventId,
          gameRevision: input.currentGameRevision,
          reason: 'cursor_ahead_of_server',
        };
        writeRawFrame(res, `event: resync_required\ndata: ${JSON.stringify(resyncPayload)}\n\n`);
        res.end();
        return;
      }

      if (cursor < committedEventId) {
        const firstBufferedId = state.buffer.length > 0 ? state.buffer[0]!.id : null;
        if (firstBufferedId === null || firstBufferedId > cursor + 1) {
          const resyncPayload: Record<string, unknown> = {
            latestEventId: committedEventId,
            gameRevision: input.currentGameRevision,
            reason: firstBufferedId === null ? 'history_unavailable' : 'buffer_evicted',
          };
          writeRawFrame(res, `event: resync_required\ndata: ${JSON.stringify(resyncPayload)}\n\n`);
          res.end();
          return;
        }
      }
    }

    state.clients.add(res);
    const cleanup = () => {
      state.clients.delete(res);
    };
    res.once('close', cleanup);
    req.once('aborted', cleanup);

    if (cursor !== null && cursor < committedEventId) {
      for (const buffered of state.buffer) {
        if (buffered.id > cursor) {
          const projected = input.projectBufferedEvent ? input.projectBufferedEvent(buffered) : buffered;
          if (projected) {
            writeRawFrame(res, formatSseEventFrame(projected));
          }
        }
      }
      return;
    }

    writeRawFrame(res, `: connected game=${input.gameId} latestEventId=${committedEventId}\n\n`);
  }

  private broadcastKeepalive(): void {
    for (const state of this.streams.values()) {
      for (const client of Array.from(state.clients)) {
        if (!writeRawFrame(client, ': keepalive\n\n')) {
          state.clients.delete(client);
        }
      }
    }
  }

  closeGame(gameId: string): void {
    const state = this.streams.get(gameId);
    if (!state) return;
    for (const client of Array.from(state.clients)) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    state.clients.clear();
    this.streams.delete(gameId);
  }

  closeAll(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    for (const state of this.streams.values()) {
      for (const client of Array.from(state.clients)) {
        try {
          client.end();
        } catch {
          // ignore
        }
      }
      state.clients.clear();
    }
  }
}
