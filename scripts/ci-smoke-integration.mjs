import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const serverEntry = path.join(root, 'apps/server/dist/index.js');
const staticDir = path.join(root, 'apps/web/dist');
const dbCheckScript = path.join(root, 'scripts/db-check.mjs');

async function getFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not resolve ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

async function fetchJson(url, init = {}, expectedStatus = 200) {
  const res = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(15_000),
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  if (res.status !== expectedStatus) {
    throw new Error(`Expected HTTP ${expectedStatus} from ${url}, got ${res.status}: ${text.slice(0, 500)}`);
  }
  return JSON.parse(text);
}

function appendCapped(buf, chunk, maxChars = 16_000) {
  const combined = buf + chunk;
  return combined.length > maxChars ? combined.slice(-maxChars) : combined;
}

async function removeTempDir(dir) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      await fs.rm(dir, { recursive: true, force: true });
      return;
    } catch {
      if (attempt < 6) await delay(200);
    }
  }
}

async function stopServerProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => {
    child.once('exit', resolve);
  });

  try {
    child.kill(process.platform === 'win32' ? undefined : 'SIGTERM');
  } catch {
    // ignore
  }

  const clean = await Promise.race([
    exited.then(() => true),
    delay(5_000).then(() => false),
  ]);
  if (clean) return;

  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
      timeout: 5_000,
    });
  } else {
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
  await Promise.race([exited, delay(2_000)]);
}

async function subscribeSseEvents(url) {
  const ac = new AbortController();
  const res = await fetch(url, {
    signal: ac.signal,
    headers: { Accept: 'text/event-stream' },
  });
  if (res.status !== 200 || !res.body) {
    throw new Error(`SSE subscription to ${url} failed with HTTP ${res.status}`);
  }

  const seenEvents = [];
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const pumpPromise = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.startsWith('event:')) {
            seenEvents.push(line.slice('event:'.length).trim());
          }
        }
      }
    } catch {
      // AbortError on intentional stream shutdown
    }
  })();

  return {
    seenEvents,
    async waitForEvent(eventName, timeoutMs = 4_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (seenEvents.includes(eventName)) return;
        await delay(40);
      }
      throw new Error(`Timed out waiting for SSE event "${eventName}" (saw: ${seenEvents.join(', ') || 'none'})`);
    },
    async close() {
      ac.abort();
      await reader.cancel().catch(() => {});
      await pumpPromise.catch(() => {});
    },
  };
}

async function main() {
  await Promise.all([
    fs.access(serverEntry),
    fs.access(path.join(staticDir, 'index.html')),
  ]);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-smoke-'));
  const sqlitePath = path.join(tmpDir, 'smoke.sqlite');
  const port = await getFreeLoopbackPort();
  const baseUrl = `http://127.0.0.1:${port}`;

  let stdoutLog = '';
  let stderrLog = '';
  let child = null;

  try {
    child = spawn(process.execPath, [serverEntry], {
      cwd: root,
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(port),
        DAO_OF_GO_SQLITE_PATH: sqlitePath,
        DAO_OF_GO_STATIC_DIR: staticDir,
        DAO_OF_GO_BACKUP_REPO: '',
        OPENAI_API_KEY: '',
        ANTHROPIC_API_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(process.platform === 'win32' ? { windowsHide: true } : {}),
    });

    child.stdout?.on('data', (chunk) => {
      stdoutLog = appendCapped(stdoutLog, String(chunk));
    });
    child.stderr?.on('data', (chunk) => {
      stderrLog = appendCapped(stderrLog, String(chunk));
    });

    let health = null;
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`Server exited early with code ${child.exitCode}`);
      }
      try {
        const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2_000) });
        if (res.status === 200) {
          health = await res.json();
          break;
        }
      } catch {
        // Server still binding
      }
      await delay(150);
    }

    assert(health, 'Timed out waiting for /api/health 200 OK');
    assert.equal(health.ok, true);
    assert.equal(health.storage, 'sqlite');
    assert.equal(health.dbIntegrityOk, true);
    assert.equal(health.backupWarning ?? null, null);
    assert.match(String(health.nodeVersion ?? ''), /^v26\./);

    // Verify static SPA delivery
    const htmlRes = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(5_000) });
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type') ?? '', /text\/html/i);
    const htmlBody = await htmlRes.text();
    assert(htmlBody.includes('<div id="root"'), 'Expected root container in SPA index.html');

    // Verify roster & provider discovery
    const roster = await fetchJson(`${baseUrl}/api/roster?theme=xianxia&spoilers=false`);
    assert(Array.isArray(roster.mentors) && roster.mentors.length > 0, 'Expected curated mentors');
    assert(Array.isArray(roster.opponents) && roster.opponents.length > 0, 'Expected curated opponents');

    const providers = await fetchJson(`${baseUrl}/api/providers`);
    assert(
      Array.isArray(providers.providers) && providers.providers.some((p) => p.providerId === 'offline_demo'),
      'Expected offline_demo provider',
    );

    // Game 1: AI Tutor turn + live SSE + Ask (mocked LLM via offline_demo) + SGF export
    const { snapshot: g1Created } = await fetchJson(
      `${baseUrl}/api/games`,
      {
        method: 'POST',
        body: JSON.stringify({
          boardSize: 9,
          flow: 'tutor',
          opponentMode: 'ai',
          engineMode: 'offline_demo',
          playerColor: 'B',
          theme: 'xianxia',
          spoilerSettings: { spoilersEnabled: false },
          aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
        }),
      },
      201,
    );
    const game1Id = g1Created.gameId;
    assert.equal(g1Created.phase, 'playing');

    const sse = await subscribeSseEvents(`${baseUrl}/api/games/${encodeURIComponent(game1Id)}/events`);
    let g1TurnRes;
    try {
      g1TurnRes = await fetchJson(`${baseUrl}/api/games/${encodeURIComponent(game1Id)}/turns`, {
        method: 'POST',
        body: JSON.stringify({
          expectedGameRevision: g1Created.gameRevision,
          requestId: 'smoke-turn-1',
          move: 'E5',
          playerMessage: 'Testing opening at center.',
        }),
      });
      await sse.waitForEvent('turn_completed');
    } finally {
      await sse.close();
    }

    assert.equal(g1TurnRes.turn.playerMoveGtp, 'E5');
    assert(typeof g1TurnRes.turn.aiMoveGtp === 'string' && g1TurnRes.turn.aiMoveGtp.length > 0);
    assert(typeof g1TurnRes.turn.aiMessage === 'string' && g1TurnRes.turn.aiMessage.length > 0);
    assert.equal(g1TurnRes.snapshot.moves.length, 2);
    for (const expectedEvent of ['turn_started', 'move_committed', 'narration_delta', 'turn_completed']) {
      assert(sse.seenEvents.includes(expectedEvent), `Expected SSE event ${expectedEvent}`);
    }

    const askRes = await fetchJson(`${baseUrl}/api/games/${encodeURIComponent(game1Id)}/ask`, {
      method: 'POST',
      body: JSON.stringify({
        expectedGameRevision: g1TurnRes.snapshot.gameRevision,
        requestId: 'smoke-ask-1',
        question: 'What does E5 accomplish here?',
      }),
    });
    assert.equal(askRes.snapshot.moves.length, 2);
    assert(
      askRes.snapshot.eligibleBanterHistory.length > g1TurnRes.snapshot.eligibleBanterHistory.length,
    );
    assert(typeof askRes.result?.output?.message === 'string' && askRes.result.output.message.length > 0);

    const sgfRes = await fetch(`${baseUrl}/api/games/${encodeURIComponent(game1Id)}/sgf`, {
      signal: AbortSignal.timeout(5_000),
    });
    assert.equal(sgfRes.status, 200);
    const sgf = await sgfRes.text();
    assert(sgf.trimStart().startsWith('('), 'Expected SGF opening');
    assert(sgf.includes(';FF[4]GM[1]'), 'Expected SGF root FF[4]GM[1]');
    assert(sgf.includes(';B[ee]'), 'Expected Black E5 SGF move');

    // Game 2: Local 2P play -> double-pass -> scoring finalize -> intelligence review check
    const { snapshot: g2Created } = await fetchJson(
      `${baseUrl}/api/games`,
      {
        method: 'POST',
        body: JSON.stringify({
          boardSize: 9,
          flow: 'tutor',
          opponentMode: 'human_local',
          engineMode: 'offline_demo',
          aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
        }),
      },
      201,
    );
    let g2Snap = g2Created;
    for (const [idx, move] of ['E5', 'D4', 'PASS', 'PASS'].entries()) {
      const res = await fetchJson(`${baseUrl}/api/games/${encodeURIComponent(g2Snap.gameId)}/turns`, {
        method: 'POST',
        body: JSON.stringify({
          expectedGameRevision: g2Snap.gameRevision,
          requestId: `smoke-p2-${idx + 1}`,
          move,
        }),
      });
      g2Snap = res.snapshot;
    }
    assert.equal(g2Snap.phase, 'scoring');

    const finalRes = await fetchJson(`${baseUrl}/api/games/${encodeURIComponent(g2Snap.gameId)}/scoring`, {
      method: 'POST',
      body: JSON.stringify({
        expectedGameRevision: g2Snap.gameRevision,
        action: 'finalize',
      }),
    });
    assert.equal(finalRes.snapshot.phase, 'finished');
    assert(['B', 'W', 'Draw'].includes(finalRes.snapshot.finalScore?.winner));

    const gamesList = await fetchJson(`${baseUrl}/api/games`);
    assert.equal(gamesList.games.length, 2);

    const overview = await fetchJson(`${baseUrl}/api/intelligence/overview`);
    assert(overview && typeof overview === 'object');

    let reviewStatus = null;
    const reviewDeadline = Date.now() + 10_000;
    while (Date.now() < reviewDeadline) {
      reviewStatus = await fetchJson(`${baseUrl}/api/intelligence/games/${encodeURIComponent(g2Snap.gameId)}/review`);
      assert.notEqual(reviewStatus.status, 'failed', 'Expected post-game review not to fail');
      if (reviewStatus.status === 'ready') break;
      await delay(100);
    }
    assert.equal(reviewStatus?.status, 'ready', `Expected game 2 review ready (got ${reviewStatus?.status})`);

    await stopServerProcess(child);
    child = null;

    const dbCheck = spawnSync(process.execPath, [dbCheckScript], {
      cwd: root,
      env: {
        ...process.env,
        DAO_OF_GO_SQLITE_PATH: sqlitePath,
      },
      encoding: 'utf8',
      timeout: 15_000,
    });
    if (dbCheck.error) throw dbCheck.error;
    assert.equal(dbCheck.status, 0, `db-check failed:\n${dbCheck.stdout}\n${dbCheck.stderr}`);
    const dbReport = JSON.parse(dbCheck.stdout);
    assert.equal(dbReport.ok, true);
    assert.equal(dbReport.foreignKeyErrors, 0);
    assert.equal(dbReport.counts.games, 2);

    console.log(
      JSON.stringify(
        {
          platform: process.platform,
          arch: process.arch,
          nodeVersion: health.nodeVersion,
          storage: health.storage,
          game1Moves: askRes.snapshot.moves.length,
          sseEventsObserved: sse.seenEvents,
          game2Winner: finalRes.snapshot.finalScore.winner,
          reviewStatus: reviewStatus.status,
          dbCounts: dbReport.counts,
        },
        null,
        2,
      ),
    );
    console.log('CI_SMOKE_INTEGRATION_OK');
  } catch (err) {
    console.error('CI_SMOKE_INTEGRATION_FAILED:', err instanceof Error ? err.stack : err);
    if (stdoutLog) console.error('--- Server stdout ---\n' + stdoutLog);
    if (stderrLog) console.error('--- Server stderr ---\n' + stderrLog);
    process.exitCode = 1;
  } finally {
    await stopServerProcess(child);
    await removeTempDir(tmpDir);
  }
}

await main();
