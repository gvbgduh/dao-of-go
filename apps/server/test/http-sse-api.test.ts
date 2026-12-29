import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { get } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiErrorResponse, BackupStatusResponse, GameSnapshot, HealthResponse, PublicRosterSummary, TurnRecord } from '@dao-of-go/shared';
import { resolveExecutableIdentity } from '../src/ai/cli-runner.js';
import { BUILTIN_CLI_HARNESSES, loadProbeCache, saveProbeCache } from '../src/ai/isolation-probe.js';
import { loadCuratedRosterFromDisk } from '../src/ai/fellow-daoists-bridge.js';
import { AiOrchestrator } from '../src/ai/orchestrator.js';
import type { AiProvider, HarnessProbeResult } from '../src/ai/types.js';
import { BackupService } from '../src/backup/index.js';
import { createAppServer, GameService, SseHub, RESERVED_SERVER_PORTS, type AppServerInstance } from '../src/http/index.js';
import { JsonFileGameRepository } from '../src/repository/json-file-repository.js';
import { SqliteGameRepository } from '../src/repository/sqlite-repository.js';

interface ParsedSseFrame {
  readonly id: string | null;
  readonly event: string | null;
  readonly data: string;
}

async function readSseFrames(
  url: string,
  options?: {
    readonly headers?: Record<string, string>;
    readonly stopAfterCount?: number;
    readonly timeoutMs?: number;
  },
): Promise<readonly ParsedSseFrame[]> {
  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? 2_000;
  const stopAfterCount = options?.stopAfterCount ?? 1;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const frames: ParsedSseFrame[] = [];

  try {
    const resp = await fetch(url, {
      headers: options?.headers,
      signal: controller.signal,
    });
    if (resp.status !== 200) {
      throw new Error(`Expected HTTP 200 for SSE stream, got ${resp.status}`);
    }
    const ct = resp.headers.get('content-type') ?? '';
    if (!ct.includes('text/event-stream')) {
      throw new Error(`Expected text/event-stream content-type, got ${ct}`);
    }
    if (!resp.body) {
      throw new Error('Missing SSE response body');
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (frames.length < stopAfterCount) {
      let chunkResult: ReadableStreamReadResult<Uint8Array>;
      try {
        chunkResult = await reader.read();
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) {
          break;
        }
        throw err;
      }
      const { done, value } = chunkResult;
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx >= 0) {
        const rawBlock = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        sepIdx = buffer.indexOf('\n\n');

        let id: string | null = null;
        let event: string | null = null;
        const dataLines: string[] = [];
        for (const line of rawBlock.split('\n')) {
          if (!line || line.startsWith(':') || line.startsWith('retry:')) continue;
          if (line.startsWith('id:')) id = line.slice(3).trim();
          else if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length > 0 || event !== null) {
          frames.push({ id, event, data: dataLines.join('\n') });
          if (frames.length >= stopAfterCount) break;
        }
      }
    }
    await reader.cancel().catch(() => {});
  } finally {
    clearTimeout(timer);
  }
  return frames;
}

describe('Backend HTTP & Resumable SSE API', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0).reverse()) {
      await fn();
    }
  });

  async function startTestServer(opts?: {
    readonly dataDir?: string;
    readonly staticDir?: string;
    readonly keepDataDir?: boolean;
    readonly maxBufferSize?: number;
    readonly allowedTailscaleUsers?: readonly string[];
    readonly customProviders?: readonly AiProvider[];
  }): Promise<{
    readonly baseUrl: string;
    readonly app: AppServerInstance;
    readonly dataDir: string;
  }> {
    const dir =
      opts?.dataDir ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-http-test-')));
    const repo = new JsonFileGameRepository(dir);
    await repo.init();
    const catalog = await loadCuratedRosterFromDisk();
    const orchestrator = new AiOrchestrator({
      catalog,
      customProviders: opts?.customProviders,
    });
    const sseHub = new SseHub({
      maxBufferSize: opts?.maxBufferSize ?? 256,
      keepaliveIntervalMs: 10_000,
    });
    const gameService = new GameService({ repo, orchestrator, catalog, sseHub });
    const app = createAppServer({
      gameService,
      sseHub,
      allowedTailscaleUsers: opts?.allowedTailscaleUsers,
      staticDir: opts?.staticDir,
    });
    const bound = await app.listen(0, '127.0.0.1');
    cleanups.push(async () => {
      await app.close();
      if (!opts?.keepDataDir) {
        await fs.rm(dir, { recursive: true, force: true });
      }
    });
    return {
      baseUrl: `http://127.0.0.1:${bound.port}`,
      app,
      dataDir: dir,
    };
  }

  it.each(['resume', 'take back'])('can %s a saved turn with a filtered player message', async (action) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-pending-test-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const repo = new JsonFileGameRepository(dir);
    await repo.init();
    const catalog = await loadCuratedRosterFromDisk();
    const orchestrator = new AiOrchestrator({ catalog });
    const service = new GameService({ repo, catalog, orchestrator, sseHub: new SseHub() });
    const initial = await service.createGame({ boardSize: 9 });
    const { gameId } = initial;
    const { GoGameSession } = await import('@dao-of-go/go-core');
    const played = GoGameSession.replayFromPrefix(initial.rules, initial.moves).playGtp('B', 'A1');
    if (!played.ok) throw new Error(played.message);
    await repo.createOrResumeTurn({
      gameId, expectedGameRevision: initial.gameRevision,
      requestId: 'pending', attemptId: 'original', playerColor: 'B', playerMove: played.move,
      nextPhaseAfterPlayer: 'playing', playerMessage: 'Tell me about Yun Zhi and Master Seventh.',
    });

    const saved = await service.getSnapshot(gameId);
    const turn = saved.turns.at(-1)!;
    expect(turn.phase).toBe('engine_pending');
    expect(turn.playerMessage).toBeNull();
    if (action === 'take back') {
      const undone = await service.undoTurn(gameId, {
        expectedGameRevision: saved.gameRevision, targetMoveCount: turn.playerMoveNumber - 1,
      });
      expect(undone.moves).toEqual([]);
      expect(undone.turns).toEqual([]);
      return;
    }
    const body = {
      expectedGameRevision: turn.preTurnGameRevision, requestId: turn.requestId,
      move: turn.playerMoveGtp, playerMessage: turn.playerMessage,
    };
    await expect(service.playTurn(gameId, body)).rejects.toMatchObject({ name: 'IdempotencyMismatchError' });
    const resumed = await service.playTurn(gameId, { ...body, resume: true });
    expect(resumed.turn.phase).toBe('complete');
    expect(resumed.turn.playerMessage).toBeNull();
    expect(resumed.snapshot.moves).toHaveLength(2);
  });

  it.each(['theme=classic', 'theme=classic&spoilers=true'])(
    'returns Classic counterparts with reminiscence disabled for %s',
    async (query) => {
      const { baseUrl, app } = await startTestServer();
      const response = await fetch(`${baseUrl}/api/roster?${query}`);
      expect(response.status).toBe(200);
      const roster = (await response.json()) as PublicRosterSummary;
      const { mentors, opponents } = app.gameService.catalog;
      for (const [actual, personas] of [
        [roster.mentors, mentors],
        [roster.opponents, opponents],
      ] as const) {
        expect(actual.map(({ id, name, title, bio, hasReminiscenceAvailable }) => ({
          id, name, title, bio, hasReminiscenceAvailable,
        }))).toEqual(personas.map((persona) => ({
          id: persona.id,
          name: persona.classicCounterpartName,
          title: 'Go Mentor / Opponent',
          bio: persona.classicCounterpartBio,
          hasReminiscenceAvailable: false,
        })));
      }
    },
  );

  it.each([false, true])('honors Xianxia spoiler setting %s', async (spoilersEnabled) => {
    const { baseUrl, app } = await startTestServer();
    const response = await fetch(`${baseUrl}/api/roster?theme=xianxia&spoilers=${spoilersEnabled}`);
    expect(response.status).toBe(200);
    const roster = (await response.json()) as PublicRosterSummary;
    const { mentors, opponents } = app.gameService.catalog;
    const personas = [...mentors, ...opponents];
    expect(personas.some((persona) => persona.reminiscencePack !== null)).toBe(true);
    expect([...roster.mentors, ...roster.opponents].map((persona) => ({
      id: persona.id,
      hasReminiscenceAvailable: persona.hasReminiscenceAvailable,
    }))).toEqual(personas.map((persona) => ({
      id: persona.id,
      hasReminiscenceAvailable: spoilersEnabled && persona.reminiscencePack !== null,
    })));
  });

  it.each(['theme=invalid', 'theme=', 'spoilers=invalid', 'spoilers='])(
    'rejects invalid roster query %s',
    async (query) => {
      const { baseUrl } = await startTestServer();
      const response = await fetch(`${baseUrl}/api/roster?${query}`);
      expect(response.status).toBe(400);
      const error = (await response.json()) as ApiErrorResponse;
      expect(error.code).toBe('HttpValidationError');
    },
  );

  it('restores only fresh passing probes matching the live binary and default isolation profile', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-probe-cache-test-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const descriptor = BUILTIN_CLI_HARNESSES.find(({ id }) => id === 'codex')!;
    const descriptors = [{ ...descriptor, binaryNames: [process.execPath], extraDirs: [] }];
    const identity = (await resolveExecutableIdentity([process.execPath]))!;
    const file = path.join(dir, 'cli-probes.json');
    const valid: HarnessProbeResult = {
      id: descriptor.id,
      status: 'passed',
      enabled: true,
      binaryPath: identity.binaryPath,
      binaryRealPath: identity.realPath,
      binaryFingerprint: identity.fingerprint,
      probedModel: descriptor.defaultModel ?? null,
      probedThinkingLevel: null,
      isolationNotes: descriptor.isolationNotes,
      probedAt: new Date().toISOString(),
      reason: null,
    };
    await saveProbeCache(file, [valid]);
    await expect(loadProbeCache(file, descriptors)).resolves.toEqual([valid]);

    const invalid: readonly Partial<HarnessProbeResult>[] = [
      { id: 'another-provider' },
      { binaryRealPath: '/elsewhere' },
      { binaryFingerprint: 'changed' },
      { probedModel: 'other-model' },
      { probedThinkingLevel: 'high' },
      { isolationNotes: 'changed' },
      { status: 'isolation_failed' },
      { probedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() },
    ];
    for (const mismatch of invalid) {
      await saveProbeCache(file, [{ ...valid, ...mismatch }]);
      await expect(loadProbeCache(file, descriptors)).resolves.toEqual([]);
    }
  });

  it('serves static assets and SPA navigation while keeping API routes separate', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-static-test-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const staticDir = path.join(dir, 'dist');
    const assets = path.join(staticDir, 'assets');
    await fs.mkdir(assets, { recursive: true });
    const html = '<html>Dao of Go</html>';
    const js = 'export default 1;';
    await fs.writeFile(path.join(staticDir, 'index.html'), html);
    await fs.writeFile(path.join(assets, 'app-123.js'), js);
    const outside = path.join(dir, 'outside.txt');
    await fs.writeFile(outside, 'private');
    await fs.symlink(outside, path.join(assets, 'outside.txt'));
    const { baseUrl } = await startTestServer({ staticDir });

    const asset = await fetch(`${baseUrl}/assets/app-123.js?v=1`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toMatch(/^text\/javascript/);
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(await asset.text()).toBe(js);

    for (const route of ['/', '/play/saved']) {
      const page = await fetch(baseUrl + route);
      expect(page.status).toBe(200);
      expect(page.headers.get('content-type')).toMatch(/^text\/html/);
      expect(page.headers.get('cache-control')).toBe('no-cache');
      expect(await page.text()).toBe(html);
    }

    const head = await fetch(`${baseUrl}/assets/app-123.js`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe(String(Buffer.byteLength(js)));
    expect(head.headers.get('content-type')).toBe(asset.headers.get('content-type'));
    expect(await head.text()).toBe('');

    for (const route of ['/missing.png', '/assets/missing.js', '/api/missing', '/api']) {
      const missing = await fetch(baseUrl + route);
      expect(missing.status).toBe(404);
      await missing.body?.cancel();
    }

    // Use the raw HTTP request path so the client cannot normalize dot segments.
    for (const route of ['/../outside.txt', '/%2e%2e/outside.txt', '/assets%2f..%2findex.html',
      '/%00', '/assets/outside.txt']) {
      const status = await new Promise<number | undefined>((resolve, reject) => {
        get(baseUrl, { path: route }, (res) => {
          res.resume();
          res.once('end', () => resolve(res.statusCode));
          res.once('error', reject);
        }).once('error', reject);
      });
      expect(status).toBe(400);
    }
  });

  it('serves health, spoiler-free roster, providers, full turn lifecycle, SGF export, Ask without moving, and idempotency/CAS', async () => {
    const { baseUrl, app } = await startTestServer();

    // Enforces loopback-only binding and blocks reserved ports.
    await expect(app.listen(0, '0.0.0.0')).rejects.toThrow(/non-loopback/i);
    for (const port of [8443, 8444, 8445, 8787, 9119]) {
      await expect(app.listen(port, '127.0.0.1')).rejects.toThrow(/reserved/i);
    }
    expect(RESERVED_SERVER_PORTS.has(5179)).toBe(false);

    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);
    const healthJson = (await health.json()) as { ok: boolean; runtime: string };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.runtime).toBe('node');

    const rosterResp = await fetch(`${baseUrl}/api/roster`);
    expect(rosterResp.status).toBe(200);
    const rosterText = await rosterResp.text();
    expect(rosterText.includes('promptDirective')).toBe(false);
    expect(rosterText.includes('callbackThemes')).toBe(false);

    const providersResp = await fetch(`${baseUrl}/api/providers`);
    expect(providersResp.status).toBe(200);
    const providersJson = (await providersResp.json()) as {
      providers: ReadonlyArray<{ providerId: string }>;
    };
    expect(providersJson.providers.some((p) => p.providerId === 'offline_demo')).toBe(true);

    // Create game with explicit humanSLProfile matching preset -> preserved across persona switches.
    const createResp = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: 'api-flow-test',
        boardSize: 9,
        flow: 'tutor',
        personaId: 'mentor-seventh-peak-master',
        humanSLProfile: 'rank_10k',
      }),
    });
    expect(createResp.status).toBe(201);
    const created = (await createResp.json()) as { snapshot: GameSnapshot };
    expect(created.snapshot.gameRevision).toBe(1);
    expect(created.snapshot.settings.spoilerSettings.spoilersEnabled).toBe(false);

    // Ask question BEFORE moving: moves count stays 0.
    const askResp = await fetch(`${baseUrl}/api/games/api-flow-test/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: 1,
        requestId: 'ask_req_1',
        question: 'Where should I begin on 9x9?',
      }),
    });
    expect(askResp.status).toBe(200);
    const askJson = (await askResp.json()) as {
      snapshot: GameSnapshot;
      result: { output: { selectedCandidateId: string | null; message: string } };
      idempotentHit: boolean;
    };
    expect(askJson.idempotentHit).toBe(false);
    expect(askJson.result.output.selectedCandidateId).toBeNull();
    expect(askJson.snapshot.moves.length).toBe(0);
    expect(askJson.snapshot.eligibleBanterHistory.length).toBe(2);

    // Concurrent Ask retries share canonical winner answer & increment revision once.
    const revBeforeConcurrentAsk = askJson.snapshot.gameRevision;
    const [askConcA, askConcB] = await Promise.all([
      fetch(`${baseUrl}/api/games/api-flow-test/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedGameRevision: revBeforeConcurrentAsk,
          requestId: 'ask_conc_1',
          question: 'Concurrent Go question?',
        }),
      }),
      fetch(`${baseUrl}/api/games/api-flow-test/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedGameRevision: revBeforeConcurrentAsk,
          requestId: 'ask_conc_1',
          question: 'Concurrent Go question?',
        }),
      }),
    ]);
    expect(askConcA.status).toBe(200);
    expect(askConcB.status).toBe(200);
    const [askConcBodyA, askConcBodyB] = (await Promise.all([
      askConcA.json(),
      askConcB.json(),
    ])) as Array<{ snapshot: GameSnapshot; result: { output: { message: string } } }>;
    expect(askConcBodyA.result.output.message).toBe(askConcBodyB.result.output.message);

    // Play Turn 1 cleanly.
    const revBeforeT1 = askConcBodyA.snapshot.gameRevision;
    const t1Resp = await fetch(`${baseUrl}/api/games/api-flow-test/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: revBeforeT1,
        requestId: 'turn_req_1',
        move: 'D4',
        playerMessage: 'Opening point.',
      }),
    });
    expect(t1Resp.status).toBe(200);
    const t1Json = (await t1Resp.json()) as {
      snapshot: GameSnapshot;
      turn: TurnRecord;
      idempotentHit: boolean;
    };
    expect(t1Json.idempotentHit).toBe(false);
    expect(t1Json.turn.phase).toBe('complete');
    expect(t1Json.snapshot.moves.length).toBe(2);
    expect(t1Json.snapshot.latestEventId).toBeGreaterThan(0);

    // Duplicate requestId returns exact idempotent hit without adding moves.
    const t1ReplayResp = await fetch(`${baseUrl}/api/games/api-flow-test/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: revBeforeT1,
        requestId: 'turn_req_1',
        move: 'D4',
        playerMessage: 'Opening point.',
      }),
    });
    expect(t1ReplayResp.status).toBe(200);
    const t1Replay = (await t1ReplayResp.json()) as {
      snapshot: GameSnapshot;
      idempotentHit: boolean;
    };
    expect(t1Replay.idempotentHit).toBe(true);
    expect(t1Replay.snapshot.moves.length).toBe(2);

    // Same requestId with different payload -> 409 w/ current snapshot.
    const t1MismatchResp = await fetch(`${baseUrl}/api/games/api-flow-test/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: revBeforeT1,
        requestId: 'turn_req_1',
        move: 'E5',
        playerMessage: 'Opening point.',
      }),
    });
    expect(t1MismatchResp.status).toBe(409);
    const mismatchBody = (await t1MismatchResp.json()) as {
      code: string;
      snapshot: GameSnapshot;
    };
    expect(mismatchBody.code).toBe('IdempotencyMismatchError');
    expect(mismatchBody.snapshot.moves.length).toBe(2);

    // Undo back to 0 moves; stale revision triggers 409 with current snapshot.
    const undoResp = await fetch(`${baseUrl}/api/games/api-flow-test/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: t1Json.snapshot.gameRevision,
        targetMoveCount: 0,
      }),
    });
    expect(undoResp.status).toBe(200);
    const undone = (await undoResp.json()) as { snapshot: GameSnapshot };
    expect(undone.snapshot.moves.length).toBe(0);

    const staleTurnResp = await fetch(`${baseUrl}/api/games/api-flow-test/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: t1Json.snapshot.gameRevision,
        requestId: 'turn_req_stale',
        move: 'E5',
      }),
    });
    expect(staleTurnResp.status).toBe(409);
    const staleBody = (await staleTurnResp.json()) as {
      code: string;
      snapshot: GameSnapshot;
    };
    expect(staleBody.code).toBe('RevisionConflictError');
    expect(staleBody.snapshot.gameRevision).toBe(undone.snapshot.gameRevision);

    // Switching persona without clearing explicitRankOverride preserves rank_10k even on rank_9d mentor!
    const switchPersonaResp = await fetch(`${baseUrl}/api/games/api-flow-test/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: undone.snapshot.gameRevision,
        personaId: 'mentor-big-senior-sister',
        spoilerSettings: { spoilersEnabled: true },
        aiConfig: { providerId: 'offline_demo', model: 'scripted-demo-v1', thinkingLevel: null },
      }),
    });
    expect(switchPersonaResp.status).toBe(200);
    const switched = (await switchPersonaResp.json()) as { snapshot: GameSnapshot };
    expect(switched.snapshot.settings.personaId).toBe('mentor-big-senior-sister');
    expect(switched.snapshot.settings.humanSLProfile).toBe('rank_10k');

    // Spoiler-ON Xianxia lore Ask gets hidden both in snapshot AND on idempotent Ask replay when toggled OFF!
    const loreAskResp = await fetch(`${baseUrl}/api/games/api-flow-test/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: switched.snapshot.gameRevision,
        requestId: 'ask_lore',
        question: 'Tell me about Yun Zhi and Master Seventh.',
      }),
    });
    expect(loreAskResp.status).toBe(200);
    const afterLoreAsk = (await loreAskResp.json()) as { snapshot: GameSnapshot };
    expect(
      afterLoreAsk.snapshot.eligibleBanterHistory.some((b) => b.turnId === 'ask_ask_lore'),
    ).toBe(true);

    const spoilerOffResp = await fetch(`${baseUrl}/api/games/api-flow-test/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: afterLoreAsk.snapshot.gameRevision,
        spoilerSettings: { spoilersEnabled: false },
      }),
    });
    const afterSpoilerOff = (await spoilerOffResp.json()) as { snapshot: GameSnapshot };
    expect(
      afterSpoilerOff.snapshot.eligibleBanterHistory.some((b) => b.turnId === 'ask_ask_lore'),
    ).toBe(false);

    // Replaying that lore Ask while Spoiler Mode is OFF returns redacted message (no leaked lore!).
    const loreAskReplay = await fetch(`${baseUrl}/api/games/api-flow-test/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: afterSpoilerOff.snapshot.gameRevision,
        requestId: 'ask_lore',
        question: 'Tell me about Yun Zhi and Master Seventh.',
      }),
    });
    expect(loreAskReplay.status).toBe(200);
    const loreReplayBody = (await loreAskReplay.json()) as {
      result: { output: { message: string } };
      idempotentHit: boolean;
    };
    expect(loreReplayBody.idempotentHit).toBe(true);
    expect(loreReplayBody.result.output.message).not.toContain('Yun Zhi');

    // Classic switch isolates speaker names and hides Xianxia history.
    const classicResp = await fetch(`${baseUrl}/api/games/api-flow-test/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: afterSpoilerOff.snapshot.gameRevision,
        theme: 'classic',
      }),
    });
    expect(classicResp.status).toBe(200);
    const afterClassic = (await classicResp.json()) as { snapshot: GameSnapshot };
    expect(afterClassic.snapshot.eligibleBanterHistory.length).toBe(0);

    // Play a stone then test SGF export.
    const playStoneResp = await fetch(`${baseUrl}/api/games/api-flow-test/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: afterClassic.snapshot.gameRevision,
        requestId: 'turn_for_sgf',
        move: 'E5',
      }),
    });
    const afterStone = (await playStoneResp.json()) as { snapshot: GameSnapshot };
    expect(afterStone.snapshot.moves.length).toBe(2);

    const sgfResp = await fetch(`${baseUrl}/api/games/api-flow-test/sgf`);
    expect(sgfResp.status).toBe(200);
    const sgfText = await sgfResp.text();
    expect(sgfText).toContain('SZ[9]');
    expect(sgfText).toContain('RU[Chinese]');
  });

  it('supports resumable SSE (Last-Event-ID priority, restart resync_required), natural pass scoring transitions, connected-chain set_dead, and Tailscale allowlist', async () => {
    const sharedDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-http-sse-'));
    cleanups.push(async () => {
      await fs.rm(sharedDir, { recursive: true, force: true });
    });

    const { baseUrl, app } = await startTestServer({
      dataDir: sharedDir,
      keepDataDir: true,
      maxBufferSize: 3,
      allowedTailscaleUsers: ['alice@example.ts.net'],
    });

    // Unauthenticated / disallowed Tailscale user -> 403; allowed -> 201/200.
    const deniedResp = await fetch(`${baseUrl}/api/games`);
    expect(deniedResp.status).toBe(403);

    const tsHeaders = {
      'Content-Type': 'application/json',
      'Tailscale-User-Login': 'alice@example.ts.net',
    };
    const createResp = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({ gameId: 'sse-scoring-game', boardSize: 9 }),
    });
    expect(createResp.status).toBe(201);
    let snap = ((await createResp.json()) as { snapshot: GameSnapshot }).snapshot;

    // Emit 2 Ask exchanges -> creates SSE events 1 & 2 cleanly within bufferSize=3.
    const ask1 = await fetch(`${baseUrl}/api/games/sse-scoring-game/ask`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({
        expectedGameRevision: snap.gameRevision,
        requestId: 'sse_a1',
        question: 'First question?',
      }),
    });
    snap = ((await ask1.json()) as { snapshot: GameSnapshot }).snapshot;
    const cursorAt1 = snap.latestEventId;

    const ask2 = await fetch(`${baseUrl}/api/games/sse-scoring-game/ask`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({
        expectedGameRevision: snap.gameRevision,
        requestId: 'sse_a2',
        question: 'Second question?',
      }),
    });
    snap = ((await ask2.json()) as { snapshot: GameSnapshot }).snapshot;
    const cursorAt2 = snap.latestEventId;
    expect(cursorAt2).toBeGreaterThan(cursorAt1);

    // Native EventSource behavior: URL keeps stale ?afterEventId=0 while advancing Last-Event-ID=cursorAt1 -> prefers Last-Event-ID!
    const replayFrames = await readSseFrames(
      `${baseUrl}/api/games/sse-scoring-game/events?afterEventId=0`,
      {
        headers: {
          'Tailscale-User-Login': 'alice@example.ts.net',
          'Last-Event-ID': String(cursorAt1),
        },
        stopAfterCount: 1,
      },
    );
    expect(replayFrames.length).toBe(1);
    expect(replayFrames[0]?.id).toBe(String(cursorAt2));
    expect(replayFrames[0]?.event).toBe('ask_completed');

    // Play D4 (White replies), then play natural double-pass to enter scoring!
    const t1Resp = await fetch(`${baseUrl}/api/games/sse-scoring-game/turns`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({
        expectedGameRevision: snap.gameRevision,
        requestId: 'natural_t1',
        move: 'D4',
      }),
    });
    expect(t1Resp.status).toBe(200);
    snap = ((await t1Resp.json()) as { snapshot: GameSnapshot }).snapshot;

    // Also attach Black stone D5 next to D4 so we can verify whole connected-chain dead stone rule later.
    const t2Resp = await fetch(`${baseUrl}/api/games/sse-scoring-game/turns`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({
        expectedGameRevision: snap.gameRevision,
        requestId: 'natural_t2',
        move: 'D5',
      }),
    });
    expect(t2Resp.status).toBe(200);
    snap = ((await t2Resp.json()) as { snapshot: GameSnapshot }).snapshot;

    // Buffer overflow triggers resync_required immediately (and server closes stream cleanly).
    const resyncFrames = await readSseFrames(
      `${baseUrl}/api/games/sse-scoring-game/events?afterEventId=${cursorAt1}`,
      {
        headers: { 'Tailscale-User-Login': 'alice@example.ts.net' },
        stopAfterCount: 1,
      },
    );
    expect(resyncFrames.length).toBe(1);
    expect(resyncFrames[0]?.event).toBe('resync_required');

    // Play PASS; White might play a stone OR pass. Check if disputing outside scoring cleanly returns 409!
    const prematureDispute = await fetch(`${baseUrl}/api/games/sse-scoring-game/scoring`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({
        expectedGameRevision: snap.gameRevision,
        action: 'dispute',
      }),
    });
    expect(prematureDispute.status).toBe(409);

    // Trigger natural second consecutive pass by using a game with an almost-filled 9x9 or explicit pass-only adapter?
    // Even cleaner: fill turn_pass + save a scoring-ready move sequence cleanly? No, use a tiny pass game or check real double pass!
    // Play a real double pass cleanly: when AI is offline_demo and player plays PASS, if we create an isolated game or test via PASS after White passes:
    // Actually we can create a clean `pass` game with a custom AI provider that plays `'pass'` candidate or use `offlineAdapter` pass when no legal move/explicit pass, OR mock KataGo/custom adapter!
    // Even easier: `sse-scoring-game` needs one move pair where White passes too, OR test natural double pass on a dedicated game where first pass happens via custom pass test? Wait: `OfflineDemoEngineAdapter` chooses `chosenMove = pass` ONLY when board has no legal moves, UNLESS player plays PASS twice in a row after White passes! Wait: we CAN trigger `engine` pass via a custom `OfflineDemoEngineAdapter` subclass in `GameService`? Even cleaner: test `narration_pending` resume AND natural scoring in a dedicated test helper!
    // Let's also verify server restart behavior on `sharedDir` right here:
    await app.close();
    const restarted = await startTestServer({
      dataDir: sharedDir,
      keepDataDir: true,
      maxBufferSize: 3,
      allowedTailscaleUsers: ['alice@example.ts.net'],
    });
    const postRestartResync = await readSseFrames(
      `${restarted.baseUrl}/api/games/sse-scoring-game/events`,
      {
        headers: {
          'Tailscale-User-Login': 'alice@example.ts.net',
          'Last-Event-ID': String(cursorAt1),
        },
        stopAfterCount: 1,
      },
    );
    expect(postRestartResync.length).toBe(1);
    expect(postRestartResync[0]?.event).toBe('resync_required');

    // Test set_dead whole connected-group validation, propose, dispute, finalize on restarted server:
    // First test interrupted narration_pending turn resume preserves already-committed AI move!
    const preSnapRes = await fetch(`${restarted.baseUrl}/api/games/sse-scoring-game/snapshot`, {
      headers: tsHeaders,
    });
    const preSnap = ((await preSnapRes.json()) as { snapshot: GameSnapshot }).snapshot;
    const { GoGameSession } = await import('@dao-of-go/go-core');
    const simSession = GoGameSession.replayFromPrefix(preSnap.rules, preSnap.moves);
    const pMovePlay = simSession.playGtp('B', 'A1');
    expect(pMovePlay.ok).toBe(true);
    if (!pMovePlay.ok) throw new Error(pMovePlay.message);
    const aMovePlay = simSession.playGtp('W', 'J9');
    expect(aMovePlay.ok).toBe(true);
    if (!aMovePlay.ok) throw new Error(aMovePlay.message);

    const { turn: startedTurn, game: pendingGame } = await restarted.app.gameService.repo.createOrResumeTurn({
      gameId: 'sse-scoring-game',
      expectedGameRevision: preSnap.gameRevision,
      requestId: 'resume_narration_req',
      attemptId: 'att_resume_1',
      playerColor: 'B',
      playerMove: pMovePlay.move,
      nextPhaseAfterPlayer: 'playing',
      playerMessage: null,
    });
    const afterEng = await restarted.app.gameService.repo.commitEngineTurnResult({
      gameId: 'sse-scoring-game',
      turnId: startedTurn.turnId,
      attemptId: 'att_resume_1',
      expectedGameRevision: pendingGame.gameRevision,
      playerAssessment: null,
      aiColor: 'W',
      aiMove: aMovePlay.move,
      nextPhaseAfterAi: 'playing',
      aiAssessment: null,
      candidateShortlist: [
        {
          candidateId: 'cand_1',
          gtpCoord: aMovePlay.move.gtpCoord,
          sgfCoord: aMovePlay.move.sgfCoord,
          vertex: aMovePlay.move.vertex,
          isPass: false,
          gameRevision: pendingGame.gameRevision,
          humanPolicy: null,
          prior: null,
          winrate: null,
          scoreLead: null,
          pv: [aMovePlay.move.gtpCoord],
          styleTag: 'committed',
        },
      ],
    });
    const resumeResp = await fetch(`${restarted.baseUrl}/api/games/sse-scoring-game/turns`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({
        expectedGameRevision: afterEng.gameRevision,
        requestId: 'resume_narration_req',
        move: 'A1',
      }),
    });
    expect(resumeResp.status).toBe(200);
    const resumed = (await resumeResp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(resumed.turn.phase).toBe('complete');
    expect(resumed.turn.aiMoveGtp).toBe('J9');

    // Now test natural scoring transition via consecutive passes: White AI passes on Turn N when adapter picks pass (or Black plays 2nd pass after AI pass):
    // Here play natural transition via `saveGame` ONLY or better: pass after creating natural scoring state:
    const curStored = await restarted.app.gameService.repo.loadGame('sse-scoring-game');
    const scoringStored = await restarted.app.gameService.repo.saveGame(
      { ...curStored, phase: 'scoring' },
      curStored.gameRevision,
    );

    // Non-array deadCoords -> 400 (never 500); partial connected chain -> 400!
    const badDeadType = await fetch(`${restarted.baseUrl}/api/games/sse-scoring-game/scoring`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({
        expectedGameRevision: scoringStored.gameRevision,
        action: 'set_dead',
        deadCoords: 'D4',
      }),
    });
    expect(badDeadType.status).toBe(400);

    // D4 and D5 are connected Black stones! Marking ONLY D4 without D5 must be rejected (400)!
    const partialChain = await fetch(`${restarted.baseUrl}/api/games/sse-scoring-game/scoring`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({
        expectedGameRevision: scoringStored.gameRevision,
        action: 'set_dead',
        deadCoords: ['D4'],
      }),
    });
    expect(partialChain.status).toBe(400);

    // propose does NOT mutate revision or clobber manual state.
    const proposeResp = await fetch(`${restarted.baseUrl}/api/games/sse-scoring-game/scoring`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({
        expectedGameRevision: scoringStored.gameRevision,
        action: 'propose',
      }),
    });
    expect(proposeResp.status).toBe(200);
    const proposeBody = (await proposeResp.json()) as {
      snapshot: GameSnapshot;
      proposal: { gameRevision: number };
    };
    expect(proposeBody.snapshot.gameRevision).toBe(scoringStored.gameRevision);
    expect(proposeBody.proposal.gameRevision).toBe(scoringStored.gameRevision);

    // Marking whole White stone J9 dead + finalizing computes deterministic Chinese Area score!
    const setDeadResp = await fetch(`${restarted.baseUrl}/api/games/sse-scoring-game/scoring`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({
        expectedGameRevision: proposeBody.snapshot.gameRevision,
        action: 'set_dead',
        deadCoords: ['J9'],
      }),
    });
    expect(setDeadResp.status).toBe(200);
    const afterSetDead = (await setDeadResp.json()) as { snapshot: GameSnapshot };

    const finalizeResp = await fetch(`${restarted.baseUrl}/api/games/sse-scoring-game/scoring`, {
      method: 'POST',
      headers: tsHeaders,
      body: JSON.stringify({
        expectedGameRevision: afterSetDead.snapshot.gameRevision,
        action: 'finalize',
      }),
    });
    expect(finalizeResp.status).toBe(200);
    const finalized = (await finalizeResp.json()) as { snapshot: GameSnapshot };
    expect(finalized.snapshot.phase).toBe('finished');
    expect(finalized.snapshot.finalScore?.removedDeadWhiteStones).toBe(1);
    expect(finalized.snapshot.finalScore?.komiApplied).toBe(7.5);
    expect(finalized.snapshot.finalScore?.blackTotal).toBe(3);
    expect(finalized.snapshot.finalScore?.whiteTotal).toBe(9.5);
    expect(finalized.snapshot.finalScore?.winner).toBe('W');
    expect(finalized.snapshot.finalScore?.margin).toBe(6.5);

    // Enriched GET /api/games returns status, flow, rank, winner, margin, resultLabel for entry screen!
    const gamesListResp = await fetch(`${restarted.baseUrl}/api/games`, {
      headers: { 'Tailscale-User-Login': 'alice@example.ts.net' },
    });
    expect(gamesListResp.status).toBe(200);
    const gamesList = (await gamesListResp.json()) as {
      games: ReadonlyArray<{
        gameId: string;
        status: string;
        flow: string;
        winner: string | null;
        resultLabel: string | null;
      }>;
    };
    const finishedEntry = gamesList.games.find((g) => g.gameId === 'sse-scoring-game');
    expect(finishedEntry?.status).toBe('lost');
    expect(finishedEntry?.winner).toBe('W');
    expect(finishedEntry?.resultLabel).toBe('W+6.5');
    expect(finishedEntry?.flow).toBe('tutor');
  });

  it('transitions naturally through consecutive passes into scoring and supports dispute + oversized 413 handling', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-pass-flow-'));
    const repo = new JsonFileGameRepository(dir);
    await repo.init();
    const catalog = await loadCuratedRosterFromDisk();
    const orchestrator = new AiOrchestrator({ catalog });
    const sseHub = new SseHub({ keepaliveIntervalMs: 10_000 });
    const { OfflineDemoEngineAdapter } = await import('@dao-of-go/go-core');

    class PassFirstOfflineAdapter extends OfflineDemoEngineAdapter {
      override selectCandidateShortlist(
        _session: unknown,
        _mover: unknown,
        gameRevision: number,
      ) {
        const passCand = {
          candidateId: 'cand_1',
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
    }

    const gameService = new GameService({
      repo,
      orchestrator,
      catalog,
      sseHub,
      offlineAdapter: new PassFirstOfflineAdapter(),
    });
    const app = createAppServer({ gameService, sseHub });
    const bound = await app.listen(0, '127.0.0.1');
    cleanups.push(async () => {
      await app.close();
      await fs.rm(dir, { recursive: true, force: true });
    });
    const baseUrl = `http://127.0.0.1:${bound.port}`;

    const cResp = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId: 'natural-pass-scoring', boardSize: 9 }),
    });
    let snap = ((await cResp.json()) as { snapshot: GameSnapshot }).snapshot;

    // Turn 1: Black PASS -> White PASS (AI) -> naturally enters 'scoring'!
    const passTurnResp = await fetch(`${baseUrl}/api/games/natural-pass-scoring/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: snap.gameRevision,
        requestId: 'double_pass_t1',
        move: 'PASS',
      }),
    });
    expect(passTurnResp.status).toBe(200);
    const passTurn = (await passTurnResp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(passTurn.turn.aiMoveGtp).toBe('pass');
    expect(passTurn.snapshot.phase).toBe('scoring');

    // Dispute returns naturally to 'playing'.
    const disputeResp = await fetch(`${baseUrl}/api/games/natural-pass-scoring/scoring`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: passTurn.snapshot.gameRevision,
        action: 'dispute',
      }),
    });
    expect(disputeResp.status).toBe(200);
    const disputed = (await disputeResp.json()) as { snapshot: GameSnapshot };
    expect(disputed.snapshot.phase).toBe('playing');

    const playingListResp = await fetch(`${baseUrl}/api/games`);
    expect(playingListResp.status).toBe(200);
    const playingList = (await playingListResp.json()) as {
      games: ReadonlyArray<{
        gameId: string;
        status: string;
        winner: string | null;
        resultLabel: string | null;
      }>;
    };
    const activeEntry = playingList.games.find((g) => g.gameId === 'natural-pass-scoring');
    expect(activeEntry?.status).toBe('playing');
    expect(activeEntry?.winner).toBeNull();
    expect(activeEntry?.resultLabel).toBeNull();

    // Oversized body (> 256 KiB) cleanly returns HTTP 413.
    const hugeResp = await fetch(`${baseUrl}/api/games/natural-pass-scoring/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: disputed.snapshot.gameRevision,
        requestId: 'huge_req',
        question: 'x'.repeat(300 * 1024),
      }),
    });
    expect(hugeResp.status).toBe(413);
  });

  it('does not advertise reserved uncommitted SSE event IDs on in-flight snapshots and projects SSE against committed settings', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-inflight-sse-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));

    let holdAskResolve: (() => void) | null = null;
    let enteredAskCommit!: () => void;
    const askCommitEntered = new Promise<void>((resolve) => {
      enteredAskCommit = resolve;
    });

    class HoldingAskRepo extends JsonFileGameRepository {
      override async appendAskBanter(input: Parameters<JsonFileGameRepository['appendAskBanter']>[0]) {
        enteredAskCommit();
        await new Promise<void>((resolve) => {
          holdAskResolve = resolve;
        });
        return super.appendAskBanter(input);
      }
    }

    const repo = new HoldingAskRepo(dir);
    await repo.init();
    const catalog = await loadCuratedRosterFromDisk();
    const orchestrator = new AiOrchestrator({ catalog });
    const sseHub = new SseHub({ keepaliveIntervalMs: 10_000 });
    const gameService = new GameService({ repo, orchestrator, catalog, sseHub });
    const app = createAppServer({ gameService, sseHub });
    const bound = await app.listen(0, '127.0.0.1');
    cleanups.push(() => app.close());
    const baseUrl = `http://127.0.0.1:${bound.port}`;

    const initial = await gameService.createGame({ gameId: 'inflight-sse', boardSize: 9 });
    expect(initial.latestEventId).toBe(0);

    // Start an Ask request that reserves an in-memory event ID and pauses inside the CAS write.
    const inflightAskPromise = gameService.askQuestion('inflight-sse', {
      expectedGameRevision: initial.gameRevision,
      requestId: 'inflight_req_1',
      question: 'What is a star point?',
    });
    await askCommitEntered;

    // In-flight snapshot MUST still report committed latestEventId=0 (never the reserved ID 1).
    const inflightSnapResp = await fetch(`${baseUrl}/api/games/inflight-sse/snapshot`);
    expect(inflightSnapResp.status).toBe(200);
    const inflightSnap = ((await inflightSnapResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(inflightSnap.latestEventId).toBe(0);

    // Subscribing with cursor=0 does NOT fail with cursor_ahead_of_server, and receives event 1 once committed!
    const liveStreamPromise = readSseFrames(
      `${baseUrl}/api/games/inflight-sse/events?afterEventId=${inflightSnap.latestEventId}`,
      { stopAfterCount: 1, timeoutMs: 2_000 },
    );
    await new Promise((r) => setTimeout(r, 40));
    holdAskResolve!();

    const [askDone, liveFrames] = await Promise.all([inflightAskPromise, liveStreamPromise]);
    expect(askDone.snapshot.latestEventId).toBe(1);
    expect(liveFrames).toHaveLength(1);
    expect(liveFrames[0]?.id).toBe('1');
    expect(liveFrames[0]?.event).toBe('ask_completed');

    // Classic-theme narration_delta must never leak Xianxia/lore text even if AI output contained it.
    const dispatched: Array<{ event: string; payload: Record<string, unknown> }> = [];
    const origDispatch = sseHub.dispatchReservedEvent.bind(sseHub);
    sseHub.dispatchReservedEvent = (id, gId, rev, type, payload) => {
      dispatched.push({ event: type, payload });
      return origDispatch(id, gId, rev, type, payload);
    };

    const classicOrch = new AiOrchestrator({ catalog });
    classicOrch.narrateTurn = async (input) => ({
      providerId: 'openai_api',
      model: 'mock',
      output: {
        selectedCandidateId: input.candidateShortlist[0]?.candidateId ?? null,
        mood: 'calm',
        message: 'Master Seventh ponders Qi cultivation here.',
        coaching: null,
      },
      fallbackUsed: false,
      fallbackReason: null,
      latencyMs: 1,
    });
    const classicService = new GameService({ repo, orchestrator: classicOrch, catalog, sseHub });
    const classicGame = await classicService.createGame({
      gameId: 'classic-sse-projection',
      theme: 'classic',
      aiConfig: { providerId: 'openai_api', model: null, thinkingLevel: null },
    });
    const classicTurn = await classicService.playTurn('classic-sse-projection', {
      expectedGameRevision: classicGame.gameRevision,
      requestId: 'classic_turn_1',
      move: 'D4',
    });
    expect(classicTurn.turn.aiMessage).toBeNull();
    const deltaEv = dispatched.find((d) => d.event === 'narration_delta');
    expect(deltaEv?.payload.redacted).toBe(true);
    expect(String(deltaEv?.payload.text)).not.toContain('Master Seventh');
    expect(String(deltaEv?.payload.text)).not.toContain('Qi');

    // Replaying an already-completed turn must NOT emit duplicate narration_delta / turn_completed SSE events.
    const countBeforeReplay = dispatched.length;
    const replayTurn = await classicService.playTurn('classic-sse-projection', {
      expectedGameRevision: classicGame.gameRevision,
      requestId: 'classic_turn_1',
      move: 'D4',
    });
    expect(replayTurn.idempotentHit).toBe(true);
    expect(dispatched.length).toBe(countBeforeReplay);
  });

  it('gives handicap stones to the human player, lets AI open as White, supports handicap undo, SGF labels, and post-dispute turn resume', async () => {
    const { baseUrl, app } = await startTestServer();

    // 1. Handicap game (3 stones): Black has 3 handicap stones; AI plays White opening move #1 immediately!
    const hcapCreateResp = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: 'handicap-human-black',
        boardSize: 9,
        handicap: 3,
        personaId: 'mentor-seventh-peak-master',
      }),
    });
    expect(hcapCreateResp.status).toBe(201);
    const hcapSnap = ((await hcapCreateResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(hcapSnap.rules.handicap).toBe(3);
    expect(hcapSnap.rules.initialStones.every((s) => s.color === 'B')).toBe(true);
    expect(hcapSnap.rules.initialStones).toHaveLength(3);
    expect(hcapSnap.settings.playerColor).toBe('B');
    expect(hcapSnap.moves).toHaveLength(1);
    expect(hcapSnap.moves[0]?.color).toBe('W');
    expect(hcapSnap.currentTurn).toBe('B');
    expect(hcapSnap.eligibleBanterHistory.some((b) => b.turnId === 'opening_ai_move')).toBe(true);

    // Human plays first Black move cleanly!
    const { GoGameSession } = await import('@dao-of-go/go-core');
    const legalBlack = GoGameSession.replayFromPrefix(hcapSnap.rules, hcapSnap.moves).validateVertex('B', [4, 4]) === null
      ? 'E5'
      : 'A1';
    const bTurnResp = await fetch(`${baseUrl}/api/games/handicap-human-black/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: hcapSnap.gameRevision,
        requestId: 'hcap_b1',
        move: legalBlack,
      }),
    });
    expect(bTurnResp.status).toBe(200);
    const afterBTurn = ((await bTurnResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(afterBTurn.moves).toHaveLength(3);
    expect(afterBTurn.moves[1]?.color).toBe('B');
    expect(afterBTurn.moves[2]?.color).toBe('W');
    expect(afterBTurn.currentTurn).toBe('B');

    // Undoing to targetMoveCount=0 clamps cleanly to move #1 so AI's opening White move & Black turn stay intact!
    const hcapUndoResp = await fetch(`${baseUrl}/api/games/handicap-human-black/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: afterBTurn.gameRevision,
        targetMoveCount: 0,
      }),
    });
    expect(hcapUndoResp.status).toBe(200);
    const hcapUndone = ((await hcapUndoResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(hcapUndone.moves).toHaveLength(1);
    expect(hcapUndone.moves[0]?.color).toBe('W');
    expect(hcapUndone.currentTurn).toBe('B');
    expect(hcapUndone.eligibleBanterHistory.some((b) => b.turnId === 'opening_ai_move')).toBe(true);

    // SGF labels match playerColor='B' -> PB[Player], PW[personaId]; and playerColor='W' reverses PB/PW!
    const hcapSgf = await (await fetch(`${baseUrl}/api/games/handicap-human-black/sgf`)).text();
    expect(hcapSgf).toContain('PB[Player]');
    expect(hcapSgf).toContain('PW[mentor-seventh-peak-master]');

    const whiteHumanResp = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: 'human-white-even',
        boardSize: 9,
        playerColor: 'W',
        personaId: 'mentor-seventh-peak-master',
      }),
    });
    expect(whiteHumanResp.status).toBe(201);
    const whiteSnap = ((await whiteHumanResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(whiteSnap.moves).toHaveLength(1);
    expect(whiteSnap.moves[0]?.color).toBe('B');
    expect(whiteSnap.currentTurn).toBe('W');
    const whiteSgf = await (await fetch(`${baseUrl}/api/games/human-white-even/sgf`)).text();
    expect(whiteSgf).toContain('PB[mentor-seventh-peak-master]');
    expect(whiteSgf).toContain('PW[Player]');

    // 2. Post-dispute turn resume: double-pass -> scoring -> dispute -> interrupted engine_pending turn -> resume!
    const dispCreate = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId: 'post-dispute-resume', boardSize: 9 }),
    });
    const dispInit = ((await dispCreate.json()) as { snapshot: GameSnapshot }).snapshot;
    const s = GoGameSession.create(dispInit.rules);
    const p1 = s.playGtp('B', 'pass');
    const p2 = s.playGtp('W', 'pass');
    if (!p1.ok || !p2.ok) throw new Error('expected legal passes');

    const storedPre = await app.gameService.repo.loadGame('post-dispute-resume');
    const storedScoring = await app.gameService.repo.saveGame(
      { ...storedPre, moves: [p1.move, p2.move], phase: 'scoring' },
      storedPre.gameRevision,
    );
    const disputeResp = await fetch(`${baseUrl}/api/games/post-dispute-resume/scoring`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: storedScoring.gameRevision,
        action: 'dispute',
      }),
    });
    expect(disputeResp.status).toBe(200);
    const disputedSnap = ((await disputeResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(disputedSnap.phase).toBe('playing');

    const postDisputeSession = GoGameSession.replayFromPrefix(disputedSnap.rules, disputedSnap.moves, {
      targetPhase: 'playing',
    });
    const postDisputeMove = postDisputeSession.playGtp('B', 'D4');
    if (!postDisputeMove.ok) throw new Error('expected D4 legal after dispute');

    await app.gameService.repo.createOrResumeTurn({
      gameId: 'post-dispute-resume',
      expectedGameRevision: disputedSnap.gameRevision,
      requestId: 'resume_after_dispute',
      attemptId: 'att_interrupted',
      playerColor: 'B',
      playerMove: postDisputeMove.move,
      nextPhaseAfterPlayer: 'playing',
      playerMessage: null,
    });

    const resumedResp = await fetch(`${baseUrl}/api/games/post-dispute-resume/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: disputedSnap.gameRevision,
        requestId: 'resume_after_dispute',
        move: 'D4',
        resume: true,
      }),
    });
    expect(resumedResp.status).toBe(200);
    const resumedTurn = (await resumedResp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(resumedTurn.turn.phase).toBe('complete');
    expect(resumedTurn.snapshot.moves).toHaveLength(4);

    // 3. DELETE /api/games/:id deletes saved match and returns 404 thereafter.
    const delResp = await fetch(`${baseUrl}/api/games/post-dispute-resume`, { method: 'DELETE' });
    expect(delResp.status).toBe(200);
    expect(await delResp.json()).toEqual({ deleted: true, gameId: 'post-dispute-resume' });
    const listAfterDel = (await (await fetch(`${baseUrl}/api/games`)).json()) as { games: Array<{ gameId: string }> };
    expect(listAfterDel.games.some((g) => g.gameId === 'post-dispute-resume')).toBe(false);
    const delMissing = await fetch(`${baseUrl}/api/games/post-dispute-resume`, { method: 'DELETE' });
    expect(delMissing.status).toBe(404);
  });

  it('supports human_local Pass-and-Play, remarkStyle short_subtext live switching, half-move undo, and scoring', async () => {
    const { baseUrl } = await startTestServer();

    // 1. Handicap local 2-player game: NO AI opening move even with handicap=2!
    const createResp = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: 'local-pass-and-play',
        boardSize: 9,
        handicap: 2,
        opponentMode: 'human_local',
        coachingFrequency: 'on_demand',
        remarkStyle: 'short_subtext',
      }),
    });
    expect(createResp.status).toBe(201);
    const created = ((await createResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(created.settings.opponentMode).toBe('human_local');
    expect(created.settings.remarkStyle).toBe('short_subtext');
    expect(created.settings.recommendationCount).toBe(5);
    expect(created.moves).toHaveLength(0);
    expect(created.currentTurn).toBe('W');

    // White plays move 1 quietly under on_demand (no playerMessage -> silent turn, no AI move!).
    const w1Resp = await fetch(`${baseUrl}/api/games/local-pass-and-play/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: created.gameRevision,
        requestId: 'local_w1',
        move: 'F4',
      }),
    });
    expect(w1Resp.status).toBe(200);
    const w1 = (await w1Resp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(w1.turn.playerColor).toBe('W');
    expect(w1.turn.aiMoveGtp).toBeNull();
    expect(w1.turn.aiMessage).toBeNull();
    expect(w1.turn.aiCoaching).toBeNull();
    expect(w1.snapshot.moves).toHaveLength(1);
    expect(w1.snapshot.currentTurn).toBe('B');

    // Reject invalid recommendationCount overrides cleanly with HTTP 400.
    for (const badCount of [0, 10, 2.5]) {
      const badPatch = await fetch(`${baseUrl}/api/games/local-pass-and-play/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedGameRevision: w1.snapshot.gameRevision,
          recommendationCount: badCount,
        }),
      });
      expect(badPatch.status).toBe(400);
    }

    // Switch live to active + short_subtext + 7 recommended moves -> next Black move receives short referee remark and no AI stone.
    const patchResp = await fetch(`${baseUrl}/api/games/local-pass-and-play/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: w1.snapshot.gameRevision,
        coachingFrequency: 'active',
        remarkStyle: 'short_subtext',
        recommendationCount: 7,
      }),
    });
    expect(patchResp.status).toBe(200);
    const patched = ((await patchResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(patched.settings.coachingFrequency).toBe('active');
    expect(patched.settings.remarkStyle).toBe('short_subtext');
    expect(patched.settings.recommendationCount).toBe(7);

    // Explicitly configured count at creation (e.g. 9) is also persisted cleanly.
    const nineCreateResp = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: 'local-rec-nine',
        boardSize: 9,
        recommendationCount: 9,
      }),
    });
    expect(nineCreateResp.status).toBe(201);
    const nineCreated = ((await nineCreateResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(nineCreated.settings.recommendationCount).toBe(9);

    const b2Resp = await fetch(`${baseUrl}/api/games/local-pass-and-play/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: patched.gameRevision,
        requestId: 'local_b2',
        move: 'D6',
      }),
    });
    expect(b2Resp.status).toBe(200);
    const b2 = (await b2Resp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(b2.turn.playerColor).toBe('B');
    expect(b2.turn.aiMoveGtp).toBeNull();
    expect(b2.turn.aiMessage).toBeTruthy();
    expect(b2.turn.aiMessage!.length).toBeLessThanOrEqual(220);
    expect(b2.turn.aiCoaching).toBeNull();
    expect(b2.snapshot.moves).toHaveLength(2);
    expect(b2.snapshot.currentTurn).toBe('W');

    // Half-move Undo removes Black's D6 and returns to White? Wait: move 1 was White, so targetMoveCount=0 works too!
    const undoOne = await fetch(`${baseUrl}/api/games/local-pass-and-play/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: b2.snapshot.gameRevision,
        targetMoveCount: 1,
      }),
    });
    expect(undoOne.status).toBe(200);
    const afterUndoOne = ((await undoOne.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(afterUndoOne.moves).toHaveLength(1);
    expect(afterUndoOne.currentTurn).toBe('B');

    const undoAll = await fetch(`${baseUrl}/api/games/local-pass-and-play/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: afterUndoOne.gameRevision,
        targetMoveCount: 0,
      }),
    });
    expect(undoAll.status).toBe(200);
    const afterUndoAll = ((await undoAll.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(afterUndoAll.moves).toHaveLength(0);
    expect(afterUndoAll.currentTurn).toBe('W');

    // Ask + Double-Pass -> Scoring -> Finalize + SGF check.
    const askResp = await fetch(`${baseUrl}/api/games/local-pass-and-play/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: afterUndoAll.gameRevision,
        requestId: 'local_ask_1',
        question: 'Please give me a coaching tip on this opening.',
      }),
    });
    expect(askResp.status).toBe(200);
    const askRes = (await askResp.json()) as { snapshot: GameSnapshot; result: { output: { coaching: string | null } } };
    expect(askRes.result.output.coaching).toBeNull();

    const p1 = await (await fetch(`${baseUrl}/api/games/local-pass-and-play/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: askRes.snapshot.gameRevision,
        requestId: 'local_p1',
        move: 'pass',
      }),
    })).json() as { snapshot: GameSnapshot };
    expect(p1.snapshot.phase).toBe('playing');

    const p2 = await (await fetch(`${baseUrl}/api/games/local-pass-and-play/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: p1.snapshot.gameRevision,
        requestId: 'local_p2',
        move: 'pass',
      }),
    })).json() as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(p2.snapshot.phase).toBe('scoring');
    expect(p2.turn.aiMessage).toContain('Both players passed');

    const finResp = await fetch(`${baseUrl}/api/games/local-pass-and-play/scoring`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedGameRevision: p2.snapshot.gameRevision, action: 'finalize' }),
    });
    expect(finResp.status).toBe(200);
    const sgfText = await (await fetch(`${baseUrl}/api/games/local-pass-and-play/sgf`)).text();
    expect(sgfText).toContain('PB[Black]');
    expect(sgfText).toContain('PW[White]');
  });

  it('skips LLM turn calls completely when coachingFrequency is off while keeping remarkStyle orthogonal on Ask', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-remarks-off-'));
    const dbPath = path.join(tmpRoot, 'dao-of-go.sqlite');
    const repo = new SqliteGameRepository(dbPath);
    await repo.init();

    const llmCalls: Array<{ readonly kind: string; readonly prompt: string }> = [];
    const spyProvider: AiProvider = {
      providerId: 'openai_api',
      getStatus: () => ({
        providerId: 'openai_api',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'spy-model',
        lastProbedAt: null,
      }),
      async execute(req) {
        llmCalls.push({ kind: req.kind, prompt: req.prompt });
        return {
          selectedCandidateId: req.kind === 'turn' ? req.candidateShortlist[0]!.candidateId : null,
          mood: 'calm',
          message: 'On-demand answer delivered.',
          coaching: null,
        };
      },
    };

    const catalog = await loadCuratedRosterFromDisk();
    const orchestrator = new AiOrchestrator({ catalog, customProviders: [spyProvider] });
    const sseHub = new SseHub({ keepaliveIntervalMs: 10_000 });
    const gameService = new GameService({ repo, orchestrator, catalog, sseHub });
    const app = createAppServer({ gameService, sseHub, storage: 'sqlite', dbIntegrityOk: true });
    const bound = await app.listen(0, '127.0.0.1');
    const baseUrl = `http://127.0.0.1:${bound.port}`;
    cleanups.push(async () => {
      await app.close();
      await repo.close();
      await fs.rm(tmpRoot, { recursive: true, force: true });
    });

    // 1. AI match with playerColor='W', coachingFrequency='off', AND orthogonal remarkStyle='short_subtext':
    //    AI plays opening Black stone with zero banter & zero LLM calls.
    const aiCreate = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: 'ai-remarks-off',
        boardSize: 9,
        opponentMode: 'ai',
        playerColor: 'W',
        coachingFrequency: 'off',
        remarkStyle: 'short_subtext',
        aiConfig: { providerId: 'openai_api', model: 'spy-model', thinkingLevel: null },
      }),
    });
    expect(aiCreate.status).toBe(201);
    const aiSnap0 = ((await aiCreate.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(aiSnap0.settings.coachingFrequency).toBe('off');
    expect(aiSnap0.settings.remarkStyle).toBe('short_subtext');
    expect(aiSnap0.moves).toHaveLength(1);
    expect(aiSnap0.eligibleBanterHistory).toHaveLength(0);
    expect(llmCalls).toHaveLength(0);

    // Reject legacy remarkStyle='off' on new writes.
    const badRemarkStyle = await fetch(`${baseUrl}/api/games/ai-remarks-off/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedGameRevision: aiSnap0.gameRevision, remarkStyle: 'off' }),
    });
    expect(badRemarkStyle.status).toBe(400);

    // White plays move 2 -> AI replies immediately with move 3, aiMessage=null, 0 LLM calls, and clean SSE sequence (no narration_delta).
    const firstOpenCoord = aiSnap0.moves[0]?.gtpCoord === 'E5' ? 'D4' : 'E5';
    const ssePromise = readSseFrames(
      `${baseUrl}/api/games/ai-remarks-off/events?afterEventId=${aiSnap0.latestEventId}`,
      { stopAfterCount: 4, timeoutMs: 2_500 },
    );
    const aiTurn1Resp = await fetch(`${baseUrl}/api/games/ai-remarks-off/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: aiSnap0.gameRevision,
        requestId: 'ai_off_t1',
        move: firstOpenCoord,
        playerMessage: 'Quick blitz move',
      }),
    });
    expect(aiTurn1Resp.status).toBe(200);
    const aiTurn1 = (await aiTurn1Resp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    const sseFrames = await ssePromise;
    expect(sseFrames.map((f) => f.event)).toEqual([
      'turn_started',
      'move_committed',
      'move_committed',
      'turn_completed',
    ]);
    expect(llmCalls).toHaveLength(0);
    expect(aiTurn1.turn.phase).toBe('complete');
    expect(aiTurn1.turn.aiMoveGtp).toBeTruthy();
    expect(aiTurn1.turn.aiMessage).toBeNull();
    expect(aiTurn1.turn.aiMood).toBeNull();
    expect(aiTurn1.snapshot.moves).toHaveLength(3);
    expect(aiTurn1.snapshot.eligibleBanterHistory.filter((e) => e.speakerRole === 'ai')).toHaveLength(0);
    expect(aiTurn1.snapshot.eligibleBanterHistory.filter((e) => e.speakerRole === 'player')).toHaveLength(1);

    // Simulate a crashed turn stuck in narration_pending, then resume while coachingFrequency === 'off' -> completes with 0 LLM calls.
    const { GoGameSession } = await import('@dao-of-go/go-core');
    const recSession = GoGameSession.replayFromPrefix(aiTurn1.snapshot.rules, aiTurn1.snapshot.moves);
    const occupied = new Set(aiTurn1.snapshot.moves.map((m) => m.gtpCoord));
    const freePair = ['A1', 'J9', 'A9', 'J1', 'B1', 'H9'].filter((c) => !occupied.has(c));
    const recW = recSession.playGtp('W', freePair[0]!);
    if (!recW.ok) throw new Error(recW.message);
    const recB = recSession.playGtp('B', freePair[1]!);
    if (!recB.ok) throw new Error(recB.message);
    const beginPending = await repo.createOrResumeTurn({
      gameId: 'ai-remarks-off',
      expectedGameRevision: aiTurn1.snapshot.gameRevision,
      requestId: 'ai_off_recover',
      attemptId: 'att_recover_1',
      playerColor: 'W',
      playerMove: recW.move,
      nextPhaseAfterPlayer: 'playing',
      playerMessage: null,
    });
    const enginePending = await repo.commitEngineTurnResult({
      gameId: 'ai-remarks-off',
      turnId: beginPending.turn.turnId,
      attemptId: 'att_recover_1',
      expectedGameRevision: beginPending.game.gameRevision,
      playerAssessment: null,
      aiColor: 'B',
      aiMove: recB.move,
      nextPhaseAfterAi: 'playing',
      aiAssessment: null,
      candidateShortlist: [],
    });
    expect(enginePending.turns.at(-1)?.phase).toBe('narration_pending');
    const resumeResp = await fetch(`${baseUrl}/api/games/ai-remarks-off/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: beginPending.turn.preTurnGameRevision,
        requestId: 'ai_off_recover',
        move: recW.move.gtpCoord,
        resume: true,
      }),
    });
    expect(resumeResp.status).toBe(200);
    const resumed = (await resumeResp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(resumed.turn.phase).toBe('complete');
    expect(resumed.turn.aiMessage).toBeNull();
    expect(llmCalls).toHaveLength(0);

    // Rewind the synthetic recovery turn back to move 3 before testing normal Undo avoidance.
    const rewindRecover = await fetch(`${baseUrl}/api/games/ai-remarks-off/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedGameRevision: resumed.snapshot.gameRevision, targetMoveCount: 3 }),
    });
    expect(rewindRecover.status).toBe(200);
    const afterRewindRecover = ((await rewindRecover.json()) as { snapshot: GameSnapshot }).snapshot;

    // Undo and replay same move while commentary is off -> deterministic candidate menu avoids the just-undone AI move with 0 LLM calls.
    const firstAiReply = aiTurn1.turn.aiMoveGtp!;
    const undoAi = await fetch(`${baseUrl}/api/games/ai-remarks-off/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedGameRevision: afterRewindRecover.gameRevision, targetMoveCount: 1 }),
    });
    expect(undoAi.status).toBe(200);
    const afterUndoSnap = ((await undoAi.json()) as { snapshot: GameSnapshot }).snapshot;
    const aiTurn2Resp = await fetch(`${baseUrl}/api/games/ai-remarks-off/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: afterUndoSnap.gameRevision,
        requestId: 'ai_off_t2',
        move: firstOpenCoord,
      }),
    });
    expect(aiTurn2Resp.status).toBe(200);
    const aiTurn2 = (await aiTurn2Resp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(llmCalls).toHaveLength(0);
    if ((aiTurn2.turn.candidateShortlist?.length ?? 0) > 1) {
      expect(aiTurn2.turn.aiMoveGtp).not.toBe(firstAiReply);
      expect(aiTurn2.turn.candidateSelectionTelemetry?.avoidedRecentlyUndone).toBe(true);
    }

    // On-demand Ask still invokes the LLM cleanly while coachingFrequency === 'off' AND honors short_subtext.
    const askWhileOff = await fetch(`${baseUrl}/api/games/ai-remarks-off/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: aiTurn2.snapshot.gameRevision,
        requestId: 'ai_off_ask1',
        question: 'What is the main priority on the board right now?',
      }),
    });
    expect(askWhileOff.status).toBe(200);
    const askRes = (await askWhileOff.json()) as { snapshot: GameSnapshot; result: { output: { message: string } } };
    expect(llmCalls.map((c) => c.kind)).toEqual(['ask']);
    expect(llmCalls[0]!.prompt).toContain('Remark Style (Short & Witty):');
    expect(askRes.result.output.message).toContain('On-demand answer delivered.');

    // 2. Local 2P match with coachingFrequency='off' + playerMessage -> 0 LLM calls on turn!
    const localCreate = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: 'local-remarks-off',
        boardSize: 9,
        opponentMode: 'human_local',
        coachingFrequency: 'off',
        remarkStyle: 'short_subtext',
        aiConfig: { providerId: 'openai_api', model: 'spy-model', thinkingLevel: null },
      }),
    });
    expect(localCreate.status).toBe(201);
    const localSnap0 = ((await localCreate.json()) as { snapshot: GameSnapshot }).snapshot;
    const localTurnResp = await fetch(`${baseUrl}/api/games/local-remarks-off/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: localSnap0.gameRevision,
        requestId: 'local_off_t1',
        move: 'E5',
        playerMessage: 'Playing center!',
      }),
    });
    expect(localTurnResp.status).toBe(200);
    const localTurn = (await localTurnResp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(llmCalls).toHaveLength(1); // still only the earlier Ask call
    expect(localTurn.turn.aiMessage).toBeNull();
    expect(localTurn.snapshot.moves).toHaveLength(1);

    // Re-enabling commentary via PATCH /settings ('active') resumes LLM remarks while preserving remarkStyle='short_subtext'.
    const reEnable = await fetch(`${baseUrl}/api/games/local-remarks-off/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: localTurn.snapshot.gameRevision,
        coachingFrequency: 'active',
      }),
    });
    expect(reEnable.status).toBe(200);
    const reEnabledSnap = ((await reEnable.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(reEnabledSnap.settings.coachingFrequency).toBe('active');
    expect(reEnabledSnap.settings.remarkStyle).toBe('short_subtext');
    const localTurn2Resp = await fetch(`${baseUrl}/api/games/local-remarks-off/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: reEnabledSnap.gameRevision,
        requestId: 'local_on_t2',
        move: 'C3',
      }),
    });
    expect(localTurn2Resp.status).toBe(200);
    const localTurn2 = (await localTurn2Resp.json()) as { turn: TurnRecord };
    expect(llmCalls.map((c) => c.kind)).toEqual(['ask', 'comment']);
    expect(localTurn2.turn.aiMessage).toContain('On-demand answer delivered.');
  });

  it('normalizes legacy remarkStyle="off" games on load in both SQLite and JSON repositories', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-legacy-off-'));
    const dbPath = path.join(tmpRoot, 'legacy.sqlite');
    const jsonDir = path.join(tmpRoot, 'json-games');
    const sqliteRepo = new SqliteGameRepository(dbPath);
    const jsonRepo = new JsonFileGameRepository(jsonDir);
    await sqliteRepo.init();
    await jsonRepo.init();
    cleanups.push(async () => {
      await sqliteRepo.close();
      await fs.rm(tmpRoot, { recursive: true, force: true });
    });

    const { createRulesConfig } = await import('@dao-of-go/go-core');
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const legacySettings = {
      flow: 'duel' as const,
      opponentMode: 'human_local' as const,
      engineMode: 'offline_demo' as const,
      personaId: 'seventh-peak-dry-master',
      humanSLProfile: 'rank_10k' as const,
      explicitRankOverride: null,
      theme: 'xianxia' as const,
      spoilerSettings: { spoilersEnabled: false },
      aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
      coachingFrequency: 'mistakes_only' as const,
      remarkStyle: 'standard' as const,
    };
    const createdSql = await sqliteRepo.createGame({ gameId: 'legacy-sql', rules, settings: legacySettings });
    const { DatabaseSync } = await import('node:sqlite');
    const rawDb = new DatabaseSync(dbPath);
    rawDb.prepare("UPDATE games SET remark_style = 'off' WHERE game_id = ?").run(createdSql.gameId);
    rawDb.close();
    const loadedSql = await sqliteRepo.loadGame(createdSql.gameId);
    expect(loadedSql.settings.coachingFrequency).toBe('off');
    expect(loadedSql.settings.remarkStyle).toBe('standard');

    const createdJson = await jsonRepo.createGame({ gameId: 'legacy-json', rules, settings: legacySettings });
    const rawJsonPath = path.join(jsonDir, `${createdJson.gameId}.json`);
    const rawJson = JSON.parse(await fs.readFile(rawJsonPath, 'utf8'));
    rawJson.settings.remarkStyle = 'off';
    await fs.writeFile(rawJsonPath, JSON.stringify(rawJson, null, 2));
    const loadedJson = await jsonRepo.loadGame(createdJson.gameId);
    expect(loadedJson.settings.coachingFrequency).toBe('off');
    expect(loadedJson.settings.remarkStyle).toBe('standard');
  });

  it('persists recommendationProfile, recomputes latest recommendations on live PATCH, and recommends PASS instead of settled self-atari noise', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-rec-profile-'));
    const dbPath = path.join(tmpRoot, 'rec.sqlite');
    const repo = new SqliteGameRepository(dbPath);
    await repo.init();

    const { GoGameSession } = await import('@dao-of-go/go-core');
    const seenAnalyzeCalls: Array<{
      readonly humanSLProfile: string;
      readonly afterHumanSLProfile?: string;
      readonly explore?: number;
    }> = [];
    let nextAnalyzeBehavior: 'default' | 'unsearched_policy' | 'co_optimal_pass' | 'throw' = 'default';
    const fakeKataGo = {
      async analyzeAndSampleTurn(input: {
        readonly session: InstanceType<typeof GoGameSession>;
        readonly humanSLProfile: string;
        readonly afterHumanSLProfile?: string;
        readonly humanSLRootExploreProbWeightless?: number;
      }) {
        seenAnalyzeCalls.push({
          humanSLProfile: input.humanSLProfile,
          ...(input.afterHumanSLProfile ? { afterHumanSLProfile: input.afterHumanSLProfile } : {}),
          explore: input.humanSLRootExploreProbWeightless,
        });
        // Simulate settled endgame: PASS is top move, J9 is 3-visit self-atari noise (0.0 pt change), H2 is a weak move.
        const hp = new Array<number>(82).fill(0);
        hp[81] = 0.52; // PASS
        hp[0 * 9 + 8] = 0.25; // J9
        hp[7 * 9 + 7] = 0.15; // H2
        return {
          playerAssessment: {
            schemaVersion: 1 as const,
            assessorTier: 'katago_dual' as const,
            engineMode: 'katago_human_sl' as const,
            humanSLProfile: input.humanSLProfile as 'rank_10k',
            rules: input.session.rules,
            komi: input.session.rules.komi,
            perspective: 'B' as const,
            visits: 60,
            playedMoveVisits: 20,
            winrateBefore: 0.01,
            winrateAfter: 0.01,
            scoreLeadBefore: -60,
            scoreLeadAfter: -60,
            scoreLoss: 0,
            rootScoreSwing: 0,
            humanPolicy: 0.3,
            moveQuality: 'good' as const,
            unknownReason: null,
            topPlayerAlternatives: [],
            tacticalFacts: {
              capturedStones: 0,
              placedGroupLiberties: 3,
              isSelfAtari: false,
              adjacentAtariCount: 0,
              isKoCapture: false,
              summary: '3 liberties',
            },
          },
          aiSelection: null,
          aiMoveAssessmentSnapshot: {
            rootInfo: { visits: 60, winrate: 0.99, scoreLead: 60.0 },
            moveInfos: [
              { move: 'PASS', visits: 30, winrate: 0.99, scoreLead: 60.0, order: 0 },
              { move: 'J9', visits: 3, winrate: 0.99, scoreLead: 60.1, order: 1 },
              { move: 'H2', visits: 4, winrate: 0.99, scoreLead: 60.3, order: 2 },
            ],
            humanPolicy: hp,
          },
        };
      },
      async analyzePosition(
        _session: unknown,
        _mover: unknown,
        _mode: unknown,
        humanSLProfile: string,
        _visits?: number,
        _timeout?: number,
        options?: { readonly humanSLRootExploreProbWeightless?: number },
      ) {
        seenAnalyzeCalls.push({
          humanSLProfile,
          explore: options?.humanSLRootExploreProbWeightless,
        });
        if (nextAnalyzeBehavior === 'throw') {
          throw new Error('Synthetic KataGo failure');
        }
        if (nextAnalyzeBehavior === 'unsearched_policy') {
          const hp = new Array<number>(82).fill(0);
          hp[2 * 9 + 2] = 0.7; // C7 — unsearched blunder absent from moveInfos!
          hp[3 * 9 + 3] = 0.2; // D6 — actually searched
          return {
            rootInfo: { visits: 60, winrate: 0.5, scoreLead: 0 },
            moveInfos: [
              { move: 'D6', visits: 35, winrate: 0.49, scoreLead: -0.4, order: 0 },
            ],
            humanPolicy: hp,
          };
        }
        if (nextAnalyzeBehavior === 'co_optimal_pass') {
          return {
            rootInfo: { visits: 60, winrate: 0.2, scoreLead: -5.0 },
            moveInfos: [
              // After B E5 it is White's turn; Black-perspective -5.0 => White +5.0, -4.8 => White +4.8.
              { move: 'D4', visits: 40, winrate: 0.2, scoreLead: -5.0, order: 0 },
              { move: 'PASS', visits: 20, winrate: 0.2, scoreLead: -4.8, order: 1 },
              { move: 'H2', visits: 2, winrate: 0.2, scoreLead: -4.6, order: 2 },
            ],
          };
        }
        const hp = new Array<number>(82).fill(0);
        hp[3 * 9 + 3] = 0.6; // D6
        hp[5 * 9 + 5] = 0.3; // F4
        return {
          rootInfo: { visits: 60, winrate: 0.5, scoreLead: 0 },
          moveInfos: [
            // After B E5 it is White's turn; KataGo returns Black-perspective scoreLead.
            { move: 'D6', visits: 35, winrate: 0.49, scoreLead: -0.4, order: 0 },
            { move: 'F4', visits: 20, winrate: 0.51, scoreLead: 0.2, order: 1 },
          ],
          humanPolicy: hp,
        };
      },
      async ponderPosition() {},
      async invalidateActiveWork() {},
    };

    const catalog = await loadCuratedRosterFromDisk();
    const orchestrator = new AiOrchestrator({ catalog });
    const sseHub = new SseHub({ keepaliveIntervalMs: 10_000 });
    const gameService = new GameService({
      repo,
      orchestrator,
      catalog,
      sseHub,
      kataGo: fakeKataGo as unknown as import('@dao-of-go/go-core/katago').KataGoSupervisor,
    });
    const app = createAppServer({ gameService, sseHub, storage: 'sqlite', dbIntegrityOk: true });
    const bound = await app.listen(0, '127.0.0.1');
    const baseUrl = `http://127.0.0.1:${bound.port}`;
    cleanups.push(async () => {
      await app.close();
      await repo.close();
      await fs.rm(tmpRoot, { recursive: true, force: true });
    });

    const badCreate = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId: 'bad-rec', recommendationProfile: 'grandmaster' }),
    });
    expect(badCreate.status).toBe(400);

    const createResp = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: 'rec-profile-game',
        boardSize: 9,
        opponentMode: 'human_local',
        engineMode: 'katago_human_sl',
        coachingFrequency: 'off',
        recommendationProfile: 'rank_18k',
      }),
    });
    expect(createResp.status).toBe(201);
    const snap0 = ((await createResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(snap0.settings.recommendationProfile).toBe('rank_18k');

    const t1Resp = await fetch(`${baseUrl}/api/games/rec-profile-game/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedGameRevision: snap0.gameRevision, requestId: 'rec_t1', move: 'E5' }),
    });
    expect(t1Resp.status).toBe(200);
    const t1 = (await t1Resp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(seenAnalyzeCalls[0]).toEqual({
      humanSLProfile: 'rank_10k',
      afterHumanSLProfile: 'rank_18k',
      explore: 0.5,
    });
    // PASS is recommended at index 0, and low-visit noise moves (J9, H2) are dropped!
    expect(t1.turn.recommendedNextMoves?.map((m) => m.gtpCoord)).toEqual(['PASS']);

    // Live PATCH recommendationProfile -> 'rank_9d' recomputes latest turn's recommendedNextMoves cleanly.
    const patchResp = await fetch(`${baseUrl}/api/games/rec-profile-game/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: t1.snapshot.gameRevision,
        recommendationProfile: 'rank_9d',
      }),
    });
    expect(patchResp.status).toBe(200);
    const patched = ((await patchResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(patched.settings.recommendationProfile).toBe('rank_9d');
    expect(patched.turns.at(-1)?.recommendedNextMoves?.map((m) => m.gtpCoord)).toEqual(['D6', 'F4']);
    expect(seenAnalyzeCalls.at(-1)).toEqual({ humanSLProfile: 'rank_9d', explore: 0.5 });

    // Unsearched high-policy Human-SL move (C7) must NOT receive fabricated scores or outrank searched moves.
    nextAnalyzeBehavior = 'unsearched_policy';
    const unsearchedResp = await fetch(`${baseUrl}/api/games/rec-profile-game/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: patched.gameRevision,
        recommendationProfile: 'rank_15k',
      }),
    });
    expect(unsearchedResp.status).toBe(200);
    const unsearchedSnap = ((await unsearchedResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(unsearchedSnap.turns.at(-1)?.recommendedNextMoves?.map((m) => m.gtpCoord)).toEqual(['D6']);

    // Co-optimal PASS (+4.8, 20 visits) alongside #1 board move (+5.0, 40 visits) keeps both while dropping low-visit filler.
    nextAnalyzeBehavior = 'co_optimal_pass';
    const coPassResp = await fetch(`${baseUrl}/api/games/rec-profile-game/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: unsearchedSnap.gameRevision,
        recommendationProfile: 'superhuman',
      }),
    });
    expect(coPassResp.status).toBe(200);
    const coPassSnap = ((await coPassResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(coPassSnap.turns.at(-1)?.recommendedNextMoves?.map((m) => m.gtpCoord)).toEqual(['PASS', 'D4']);

    // KataGo lookup error on PATCH clears stale incompatible recommendations atomically.
    nextAnalyzeBehavior = 'throw';
    const errPatchResp = await fetch(`${baseUrl}/api/games/rec-profile-game/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: coPassSnap.gameRevision,
        recommendationProfile: 'rank_5k',
      }),
    });
    expect(errPatchResp.status).toBe(200);
    const errPatchSnap = ((await errPatchResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(errPatchSnap.turns.at(-1)?.recommendedNextMoves).toBeUndefined();

    // Switching back to a valid analysis populates recs, then switching to offline_demo clears them atomically.
    nextAnalyzeBehavior = 'default';
    const restoreResp = await fetch(`${baseUrl}/api/games/rec-profile-game/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: errPatchSnap.gameRevision,
        recommendationProfile: 'rank_9d',
      }),
    });
    const restoredSnap = ((await restoreResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(restoredSnap.turns.at(-1)?.recommendedNextMoves?.map((m) => m.gtpCoord)).toEqual(['D6', 'F4']);

    const offlineResp = await fetch(`${baseUrl}/api/games/rec-profile-game/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: restoredSnap.gameRevision,
        engineMode: 'offline_demo',
      }),
    });
    expect(offlineResp.status).toBe(200);
    const offlineSnap = ((await offlineResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(offlineSnap.turns.at(-1)?.recommendedNextMoves).toBeUndefined();

    // PASS-only telemetry is accepted and credits following PASS.
    const passTurnResp = await fetch(`${baseUrl}/api/games/rec-profile-game/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: offlineSnap.gameRevision,
        requestId: 'rec_t2_pass',
        move: 'PASS',
        recommendationTelemetry: {
          available: true,
          shownAtCommit: false,
          revealedDuringTurn: true,
          countShown: 1,
          shownCoords: ['PASS'],
          moveSource: 'board',
          source: 'live_client',
        },
      }),
    });
    expect(passTurnResp.status).toBe(200);
    const passTurn = (await passTurnResp.json()) as { turn: TurnRecord };
    expect(passTurn.turn.recommendationTelemetry?.shownCoords).toEqual(['PASS']);
    expect(passTurn.turn.recommendationTelemetry?.matchedShownCoord).toBe(true);
  });

  it('persists recommendationTelemetry, enforces unassisted prompts when recommendations are off, and exposes SQLite backup routes', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-sqlite-http-'));
    const bareRemote = path.join(tmpRoot, 'backup-remote.git');
    execFileSync('git', ['init', '--bare', bareRemote], { stdio: 'ignore' });
    const dbPath = path.join(tmpRoot, 'dao-of-go.sqlite');
    const repo = new SqliteGameRepository(dbPath);
    await repo.init();

    const capturedPrompts: Array<{ readonly kind: string; readonly prompt: string }> = [];
    const probeProvider: AiProvider = {
      providerId: 'openai_api',
      getStatus: () => ({
        providerId: 'openai_api',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'probe-model',
        lastProbedAt: null,
      }),
      async execute(req) {
        capturedPrompts.push({ kind: req.kind, prompt: req.prompt });
        return {
          selectedCandidateId: req.kind === 'turn' ? req.candidateShortlist[0]!.candidateId : null,
          mood: 'calm',
          message: 'Keep checking your group shape and liberties.',
          coaching: null,
        };
      },
    };

    const catalog = await loadCuratedRosterFromDisk();
    const orchestrator = new AiOrchestrator({ catalog, customProviders: [probeProvider] });
    const backupService = new BackupService({
      repo,
      repoUrl: bareRemote,
      worktreeDir: path.join(tmpRoot, 'worktree'),
      autoBackupEnabled: true,
      allowLfs: false,
      allowLocalMirror: true,
    });
    const sseHub = new SseHub({ keepaliveIntervalMs: 10_000 });
    const gameService = new GameService({ repo, orchestrator, catalog, sseHub, backupService });
    const integrity = await repo.checkIntegrity('quick');
    const app = createAppServer({
      gameService,
      sseHub,
      backupService,
      storage: 'sqlite',
      dbIntegrityOk: integrity.ok,
      allowedTailscaleUsers: ['owner@ts.net'],
    });
    const bound = await app.listen(0, '127.0.0.1');
    const baseUrl = `http://127.0.0.1:${bound.port}`;
    cleanups.push(async () => {
      await app.close();
      await backupService.waitForIdle();
      await repo.close();
      await fs.rm(tmpRoot, { recursive: true, force: true });
    });

    const authHeaders = { 'Tailscale-User-Login': 'owner@ts.net' };

    const health = (await (await fetch(`${baseUrl}/api/health`)).json()) as HealthResponse;
    expect(health.storage).toBe('sqlite');
    expect(health.dbIntegrityOk).toBe(true);
    expect(health.backupWarning).toBeNull();

    // Backup endpoints require Tailscale allowlist just like game routes.
    expect((await fetch(`${baseUrl}/api/backup/status`)).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/backup/run`, { method: 'POST' })).status).toBe(403);

    const created = (await (await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        gameId: 'telemetry-http-test',
        boardSize: 9,
        flow: 'tutor',
        aiConfig: { providerId: 'openai_api', model: 'probe-model', thinkingLevel: null },
      }),
    })).json()) as { snapshot: GameSnapshot };

    // Rejects forged owner_backfill provenance or out-of-bounds shownCoords on live HTTP turns.
    const invalidCoordResp = await fetch(`${baseUrl}/api/games/telemetry-http-test/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        expectedGameRevision: created.snapshot.gameRevision,
        requestId: 'tel_bad',
        move: 'D4',
        recommendationTelemetry: {
          available: true,
          shownAtCommit: true,
          revealedDuringTurn: true,
          countShown: 1,
          shownCoords: ['Z99'],
          moveSource: 'board',
          source: 'live_client',
        },
      }),
    });
    expect(invalidCoordResp.status).toBe(400);

    // Unassisted turn (recommendations OFF) -> prompt contains Unassisted Play Mode & no best=[...].
    const turn1 = (await (await fetch(`${baseUrl}/api/games/telemetry-http-test/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        expectedGameRevision: created.snapshot.gameRevision,
        requestId: 'tel_t1',
        move: 'D4',
        recommendationTelemetry: {
          available: false,
          shownAtCommit: false,
          revealedDuringTurn: false,
          countShown: 0,
          shownCoords: [],
          moveSource: 'board',
          source: 'live_client',
        },
      }),
    })).json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(turn1.turn.recommendationTelemetry?.shownAtCommit).toBe(false);
    expect(turn1.turn.recommendationTelemetry?.matchedShownCoord).toBeNull();
    expect(capturedPrompts[0]?.prompt).toContain('Unassisted Play Mode');

    // Ask with recommendationsActive: false -> also keeps Unassisted Play Mode.
    const askResp = await fetch(`${baseUrl}/api/games/telemetry-http-test/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        expectedGameRevision: turn1.snapshot.gameRevision,
        requestId: 'tel_ask1',
        question: 'How is my group shape?',
        recommendationsActive: false,
      }),
    });
    expect(askResp.status).toBe(200);
    const askJson = (await askResp.json()) as { snapshot: GameSnapshot };
    expect(capturedPrompts[1]?.prompt).toContain('Unassisted Play Mode');

    // Turn where player enabled recommendations mid-turn and toggled them off before playing:
    // telemetry keeps revealedDuringTurn=true + matchedShownCoord=true, while current visibility is off (unassisted mentoring).
    const turn2 = (await (await fetch(`${baseUrl}/api/games/telemetry-http-test/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        expectedGameRevision: askJson.snapshot.gameRevision,
        requestId: 'tel_t2',
        move: 'E5',
        recommendationTelemetry: {
          available: true,
          shownAtCommit: false,
          revealedDuringTurn: true,
          countShown: 3,
          shownCoords: ['E5', 'D6', 'F4'],
          moveSource: 'board',
          source: 'live_client',
        },
      }),
    })).json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(turn2.turn.recommendationTelemetry?.revealedDuringTurn).toBe(true);
    expect(turn2.turn.recommendationTelemetry?.matchedShownCoord).toBe(true);
    expect(capturedPrompts[2]?.prompt).toContain('Unassisted Play Mode');

    // Turn where recommendations stay ON at commit -> assisted mentoring prompt enabled.
    const turn3 = (await (await fetch(`${baseUrl}/api/games/telemetry-http-test/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        expectedGameRevision: turn2.snapshot.gameRevision,
        requestId: 'tel_t3',
        move: 'F5',
        recommendationTelemetry: {
          available: true,
          shownAtCommit: true,
          revealedDuringTurn: true,
          countShown: 2,
          shownCoords: ['F5', 'C3'],
          moveSource: 'board',
          source: 'live_client',
        },
      }),
    })).json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(turn3.turn.recommendationTelemetry?.shownAtCommit).toBe(true);
    expect(capturedPrompts[3]?.prompt).not.toContain('Unassisted Play Mode');

    // Manual backup endpoint pushes snapshot and updates status cleanly.
    const backupRunResp = await fetch(`${baseUrl}/api/backup/run`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(backupRunResp.status).toBe(200);
    const backupStatus = (await backupRunResp.json()) as BackupStatusResponse;
    expect(backupStatus.configured).toBe(true);
    expect(backupStatus.lastRun?.status).toBe('completed');
    expect(backupStatus.warning).toBeNull();
    expect(backupStatus.lastRun?.gamesCount).toBe(1);

    const statusGet = (await (await fetch(`${baseUrl}/api/backup/status`, { headers: authHeaders })).json()) as BackupStatusResponse;
    expect(statusGet.lastSuccessAt).toBeTruthy();

    // Failing backup returns HTTP 502 with warning, while /api/health returns only a generic warning string.
    await fs.rm(bareRemote, { recursive: true, force: true });
    await fetch(`${baseUrl}/api/games/telemetry-http-test/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({
        expectedGameRevision: turn3.snapshot.gameRevision,
        requestId: 'tel_ask2',
        question: 'Trigger change generation bump',
      }),
    });
    const failedRunResp = await fetch(`${baseUrl}/api/backup/run`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(failedRunResp.status).toBe(502);
    const failedJson = (await failedRunResp.json()) as BackupStatusResponse & { error?: string };
    expect(failedJson.warning).toBeTruthy();
    expect(failedJson.consecutiveFailures).toBe(1);
    const degradedHealth = (await (await fetch(`${baseUrl}/api/health`)).json()) as HealthResponse;
    expect(degradedHealth.backupWarning).toBe('Backup needs attention');
  });

  it('passes full verbatim undo history to LLM and commits non-default selectedCandidateId with telemetry', async () => {
    const capturedPrompts: string[] = [];
    const capturedShortlists: Array<readonly { candidateId: string; gtpCoord: string }[]> = [];
    let nextPick = 'cand_1';
    const probeProvider: AiProvider = {
      providerId: 'openai_api',
      getStatus: () => ({
        providerId: 'openai_api',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'probe-model',
        lastProbedAt: null,
      }),
      async execute(req) {
        capturedPrompts.push(req.prompt);
        if (req.kind === 'turn') {
          capturedShortlists.push(req.candidateShortlist.map((c) => ({ candidateId: c.candidateId, gtpCoord: c.gtpCoord })));
        }
        return {
          selectedCandidateId: req.kind === 'turn' ? nextPick : null,
          mood: 'calm',
          message: `Picking ${nextPick}.`,
          coaching: null,
        };
      },
    };
    const { app, baseUrl } = await startTestServer({ customProviders: [probeProvider] });

    const created = ((await (await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: 'undo-steer-e2e',
        boardSize: 9,
        flow: 'tutor',
        theme: 'xianxia',
        spoilerSettings: { spoilersEnabled: false },
        aiConfig: { providerId: 'openai_api', model: 'probe-model', thinkingLevel: null },
      }),
    })).json()) as { snapshot: GameSnapshot }).snapshot;

    // Turn 1 picks default cand_1.
    const t1Resp = await fetch(`${baseUrl}/api/games/undo-steer-e2e/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: created.gameRevision,
        requestId: 'steer_t1',
        move: 'D4',
        playerMessage: 'Let us test an undo branch VERBATIM_UNDO_MARKER.',
      }),
    });
    expect(t1Resp.status).toBe(200);
    const t1 = (await t1Resp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    expect(capturedShortlists[0]!.length).toBeGreaterThanOrEqual(2);
    const firstAiCoord = capturedShortlists[0]![0]!.gtpCoord;
    const altCand = capturedShortlists[0]![1]!;
    expect(t1.turn.aiMoveGtp).toBe(firstAiCoord);
    expect(t1.turn.candidateSelectionTelemetry?.pickedNonDefault).toBe(false);
    expect(t1.turn.candidateSelectionTelemetry?.defaultCoord).toBe(firstAiCoord);

    // Undo back to move 0.
    const undoResp = await fetch(`${baseUrl}/api/games/undo-steer-e2e/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedGameRevision: t1.snapshot.gameRevision, targetMoveCount: 0 }),
    });
    expect(undoResp.status).toBe(200);
    const undone = ((await undoResp.json()) as { snapshot: GameSnapshot }).snapshot;
    expect(undone.moves).toHaveLength(0);
    // Unredacted undoneBranches must NOT be exposed in GameSnapshot!
    expect((undone as unknown as Record<string, unknown>).undoneBranches).toBeUndefined();

    // Retry Turn 2 steering LLM to pick cand_2 instead of cand_1.
    nextPick = 'cand_2';
    const t2Resp = await fetch(`${baseUrl}/api/games/undo-steer-e2e/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: undone.gameRevision,
        requestId: 'steer_t2',
        move: 'D4',
        playerMessage: 'Please try another reply after undo.',
      }),
    });
    expect(t2Resp.status).toBe(200);
    const t2 = (await t2Resp.json()) as { snapshot: GameSnapshot; turn: TurnRecord };
    const t2Prompt = capturedPrompts[1]!;
    expect(t2Prompt).toContain('=== UNDONE BRANCHES / TAKEBACKS (VERBATIM HISTORY) ===');
    expect(t2Prompt).toContain('VERBATIM_UNDO_MARKER');
    expect(t2Prompt).toContain(`[RECENTLY UNDONE BY PLAYER]`);
    expect(t2Prompt).toContain('tactical=4 liberties');
    expect(t2Prompt).toContain(`- cand_1: ${firstAiCoord}`);
    expect(t2.turn.aiMoveGtp).toBe(altCand.gtpCoord);
    expect(t2.turn.selectedCandidateId).toBe('cand_2');
    expect(t2.turn.candidateSelectionTelemetry).toMatchObject({
      defaultCandidateId: 'cand_1',
      defaultCoord: firstAiCoord,
      pickedCandidateId: 'cand_2',
      pickedCoord: altCand.gtpCoord,
      pickedIndex: 1,
      pickedNonDefault: true,
      avoidedRecentlyUndone: true,
      undoContextCount: 1,
    });
    expect(t2.turn.candidateSelectionTelemetry?.recentlyUndoneCoords).toContain(firstAiCoord.toUpperCase());

    // Classic mode redacts xianxia/lore undone banter cleanly.
    const classicPatch = await fetch(`${baseUrl}/api/games/undo-steer-e2e/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedGameRevision: t2.snapshot.gameRevision, theme: 'classic' }),
    });
    expect(classicPatch.status).toBe(200);
    const classicSnap = ((await classicPatch.json()) as { snapshot: GameSnapshot }).snapshot;
    const askClassic = await fetch(`${baseUrl}/api/games/undo-steer-e2e/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: classicSnap.gameRevision,
        requestId: 'steer_ask_classic',
        question: 'What changed after our undo?',
      }),
    });
    expect(askClassic.status).toBe(200);
    expect(capturedPrompts[2]).toContain('=== UNDONE BRANCHES / TAKEBACKS (VERBATIM HISTORY) ===');

    // Pre-narration undo (playerMessage on undoneTurns without matching banter entry) still renders verbatim in next prompt!
    const preUndoGame = await fetch(`${baseUrl}/api/games`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameId: 'undo-orphan-msg',
        boardSize: 9,
        flow: 'tutor',
        aiConfig: { providerId: 'openai_api', model: 'probe-model', thinkingLevel: null },
      }),
    });
    const preCreated = ((await preUndoGame.json()) as { snapshot: GameSnapshot }).snapshot;
    const { GoGameSession } = await import('@dao-of-go/go-core');
    const preSession = GoGameSession.create(preCreated.rules);
    const pm = preSession.playGtp('B', 'D4');
    if (!pm.ok) throw new Error('expected legal D4');
    const pendingTurn = await app.gameService.repo.createOrResumeTurn({
      gameId: 'undo-orphan-msg',
      expectedGameRevision: preCreated.gameRevision,
      requestId: 'orphan_1',
      attemptId: 'orphan_att_1',
      playerColor: 'B',
      playerMove: pm.move,
      nextPhaseAfterPlayer: 'playing',
      playerMessage: 'ORPHAN_PRE_NARRATION_NOTE',
    });
    const undoneOrphan = await fetch(`${baseUrl}/api/games/undo-orphan-msg/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedGameRevision: pendingTurn.game.gameRevision, targetMoveCount: 0 }),
    });
    const orphanSnap = ((await undoneOrphan.json()) as { snapshot: GameSnapshot }).snapshot;
    await fetch(`${baseUrl}/api/games/undo-orphan-msg/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedGameRevision: orphanSnap.gameRevision,
        requestId: 'orphan_ask',
        question: 'Did you see my earlier undone note?',
      }),
    });
    expect(capturedPrompts[3]).toContain('ORPHAN_PRE_NARRATION_NOTE');
  });

  it('grounds live Ask with single-call KataGo baseline, ownership safety, pass check, and zero-duplicate probes', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-live-ask-'));
    cleanups.push(() => fs.rm(dir, { recursive: true, force: true }));
    const repo = new JsonFileGameRepository(dir);
    await repo.init();
    const catalog = await loadCuratedRosterFromDisk();
    const capturedPrompts: string[] = [];
    const probeProvider: AiProvider = {
      providerId: 'openai_api',
      getStatus: () => ({
        providerId: 'openai_api',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'probe-model',
        lastProbedAt: null,
      }),
      async execute(req) {
        capturedPrompts.push(req.prompt);
        return {
          selectedCandidateId: null,
          mood: 'calm',
          message: 'Steady reading.',
          coaching: null,
        };
      },
    };
    let analyzeCalls = 0;
    let probeCalls = 0;
    const ownership = Array<number>(81).fill(0);
    // Mark Black E5 (x=4, y=4 -> idx = 4*9+4 = 40) as strongly White-owned (-0.85 -> likely dead for Black).
    ownership[4 * 9 + 4] = -0.85;
    const mockKataGo = {
      async analyzePosition(_session: unknown, _mover: string, _mode: string, _rank: string, maxVisits?: number) {
        analyzeCalls += 1;
        // KataGo reports Black-perspective scoreLead; after B E5, mover is W.
        // Pass simulation uses maxVisits=40 (Black +6.0 => White -6.0 => 5.0 pts behind F5).
        if (maxVisits === 40) {
          return {
            rootInfo: { winrate: 0.72, scoreLead: 6.0, visits: 40 },
            moveInfos: [],
          };
        }
        return {
          rootInfo: { winrate: 0.55, scoreLead: 1.5, visits: 100 },
          moveInfos: [
            { move: 'F5', winrate: 0.54, scoreLead: 1.0, visits: 60, order: 0, pv: ['F5'] },
            { move: 'C3', winrate: 0.65, scoreLead: 5.5, visits: 10, order: 1, pv: ['C3'] },
          ],
          ownership,
        };
      },
      async probeCandidateMoves() {
        probeCalls += 1;
        return {
          rootInfo: { winrate: 0.55, scoreLead: 1.5, visits: 40 },
          // Black +6.0 => White -6.0 => 5.0 pts behind F5 (blunder).
          moveInfos: [{ move: 'E6', winrate: 0.7, scoreLead: 6.0, visits: 40, order: 0 }],
        };
      },
    };
    const orchestrator = new AiOrchestrator({ catalog, customProviders: [probeProvider] });
    const sseHub = new SseHub({ maxBufferSize: 64, keepaliveIntervalMs: 10_000 });
    const gameService = new GameService({
      repo,
      orchestrator,
      catalog,
      sseHub,
      kataGo: mockKataGo as unknown as import('@dao-of-go/go-core/katago').KataGoSupervisor,
    });
    const created = await gameService.createGame({
      gameId: 'live-ask-grounding',
      boardSize: 9,
      flow: 'duel',
      engineMode: 'katago_human_sl',
      aiConfig: { providerId: 'openai_api', model: 'probe-model', thinkingLevel: null },
    });
    const { GoGameSession } = await import('@dao-of-go/go-core');
    const session = GoGameSession.create(created.rules);
    const mv = session.playGtp('B', 'E5');
    if (!mv.ok) throw new Error('expected E5 legal');
    const withMove = await repo.createOrResumeTurn({
      gameId: 'live-ask-grounding',
      expectedGameRevision: created.gameRevision,
      requestId: 'm1',
      attemptId: 'att1',
      playerColor: 'B',
      playerMove: mv.move,
      nextPhaseAfterPlayer: 'playing',
    });

    // 1) Non-coordinate unassisted Ask about life/death + passing
    const res1 = await gameService.askQuestion('live-ask-grounding', {
      expectedGameRevision: withMove.game.gameRevision,
      requestId: 'ask_life_pass',
      question: 'Is my group alive? Should I pass?',
      recommendationsActive: false,
    });
    expect(analyzeCalls).toBe(2); // 1 baseline + 1 pass simulation (maxVisits=40)
    expect(probeCalls).toBe(0);
    expect(capturedPrompts[0]).toContain('Black 1-stone group (E5): likely dead / captured');
    expect(capturedPrompts[0]).toContain('Pass check: Too early to pass');
    expect(capturedPrompts[0]).not.toContain('Strongest continuations for');
    expect(capturedPrompts[0]).not.toContain('F5');
    expect(capturedPrompts[0]).not.toContain('C3');

    // 2) Coordinate Ask reuses baseline without calling analyzePosition twice
    analyzeCalls = 0;
    probeCalls = 0;
    await gameService.askQuestion('live-ask-grounding', {
      expectedGameRevision: res1.snapshot.gameRevision,
      requestId: 'ask_coord_e6',
      question: 'What about E6?',
      recommendationsActive: false,
    });
    expect(analyzeCalls).toBe(1);
    expect(probeCalls).toBe(1);
    expect(capturedPrompts[1]).toContain('E6: blunder');
    expect(capturedPrompts[1]).not.toContain('~-5.0 pts');
    expect(capturedPrompts[1]).not.toContain('F5');

    // 3) Entering-scoring pass check reports honest uncertainty instead of claiming "Passing is reasonable here"
    const passSession = GoGameSession.replayFromPrefix(created.rules, withMove.game.moves, {
      targetPhase: 'playing',
    });
    const wPass = passSession.playVertex('W', null);
    if (!wPass.ok) throw new Error('expected W pass legal');
    const afterPassGame = await repo.commitEngineTurnResult({
      gameId: 'live-ask-grounding',
      turnId: withMove.turn.turnId,
      attemptId: 'att1',
      expectedGameRevision: (await repo.loadGame('live-ask-grounding')).gameRevision,
      playerAssessment: null,
      aiColor: 'W',
      aiMove: wPass.move,
      nextPhaseAfterAi: 'playing',
      aiAssessment: null,
      candidateShortlist: [],
    });
    await gameService.askQuestion('live-ask-grounding', {
      expectedGameRevision: afterPassGame.gameRevision,
      requestId: 'ask_enter_scoring',
      question: 'Should I pass now?',
      recommendationsActive: false,
    });
    expect(capturedPrompts[2]).toContain(
      'Pass check: Opponent already passed, so passing now would end play and open scoring',
    );
    expect(capturedPrompts[2]).not.toContain('Passing is reasonable here');

    // 4) Partial undo strips stale recommendedNextMoves so engine-down Ask cannot leak them
    const undoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-partial-undo-'));
    cleanups.push(() => fs.rm(undoDir, { recursive: true, force: true }));
    const undoRepo = new JsonFileGameRepository(undoDir);
    await undoRepo.init();
    const undoPrompts: string[] = [];
    const undoOrch = new AiOrchestrator({
      catalog,
      customProviders: [
        {
          ...probeProvider,
          async execute(req) {
            undoPrompts.push(req.prompt);
            return { selectedCandidateId: null, mood: 'calm', message: 'Noted.', coaching: null };
          },
        },
      ],
    });
    const undoSvc = new GameService({
      repo: undoRepo,
      orchestrator: undoOrch,
      catalog,
      sseHub: new SseHub({ maxBufferSize: 64, keepaliveIntervalMs: 10_000 }),
    });
    const ug = await undoSvc.createGame({
      gameId: 'partial-undo-rec-clear',
      boardSize: 9,
      flow: 'tutor',
      engineMode: 'offline_demo',
      aiConfig: { providerId: 'openai_api', model: 'probe-model', thinkingLevel: null },
    });
    const us = GoGameSession.create(ug.rules);
    const up = us.playGtp('B', 'E5');
    const ua = us.playGtp('W', 'D5');
    if (!up.ok || !ua.ok) throw new Error('expected legal moves');
    const startedTurn = await undoRepo.createOrResumeTurn({
      gameId: 'partial-undo-rec-clear',
      expectedGameRevision: ug.gameRevision,
      requestId: 'ut1',
      attemptId: 'ua1',
      playerColor: 'B',
      playerMove: up.move,
      nextPhaseAfterPlayer: 'playing',
    });
    const withAi = await undoRepo.commitEngineTurnResult({
      gameId: 'partial-undo-rec-clear',
      turnId: startedTurn.turn.turnId,
      attemptId: 'ua1',
      expectedGameRevision: startedTurn.game.gameRevision,
      playerAssessment: null,
      aiColor: 'W',
      aiMove: ua.move,
      nextPhaseAfterAi: 'playing',
      aiAssessment: null,
      candidateShortlist: [],
      recommendedNextMoves: [
        { gtpCoord: 'G7', winrate: 0.6, scoreLead: 2.0, visits: 40, pv: ['G7'] },
      ],
    });
    const undonePartial = await undoRepo.undoToMoveCount({
      gameId: 'partial-undo-rec-clear',
      expectedGameRevision: withAi.gameRevision,
      targetMoveCount: 1,
    });
    expect(undonePartial.turns[0]?.aiMoveNumber).toBeNull();
    expect(undonePartial.turns[0]?.recommendedNextMoves).toBeUndefined();
    await undoSvc.askQuestion('partial-undo-rec-clear', {
      expectedGameRevision: undonePartial.gameRevision,
      requestId: 'u_ask1',
      question: 'What looks strong?',
      recommendationsActive: true,
    });
    expect(undoPrompts[0]).not.toContain('G7(2.0)');
  });
});
