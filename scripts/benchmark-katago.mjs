import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifestPath = path.join(root, 'data/katago/install.json');

const POSITIONS = [
  {
    id: '9x9-opening',
    boardSize: 9,
    komi: 7.5,
    moves: [['B', 'E5']],
  },
  {
    id: '9x9-midgame',
    boardSize: 9,
    komi: 7.5,
    moves: [
      ['B', 'E5'], ['W', 'D4'], ['B', 'F4'], ['W', 'E3'],
      ['B', 'F3'], ['W', 'D6'], ['B', 'E6'], ['W', 'F6'],
      ['B', 'G5'], ['W', 'C5'], ['B', 'C4'], ['W', 'D5'],
    ],
  },
  {
    id: '13x13-opening',
    boardSize: 13,
    komi: 7.5,
    moves: [['B', 'K10'], ['W', 'D10'], ['B', 'K4'], ['W', 'D4']],
  },
  {
    id: '13x13-midgame',
    boardSize: 13,
    komi: 7.5,
    moves: [
      ['B', 'K10'], ['W', 'D10'], ['B', 'K4'], ['W', 'D4'],
      ['B', 'H11'], ['W', 'F11'], ['B', 'G4'], ['W', 'F3'],
      ['B', 'H3'], ['W', 'C6'], ['B', 'J7'], ['W', 'G10'],
    ],
  },
  {
    id: '19x19-opening',
    boardSize: 19,
    komi: 7.5,
    moves: [['B', 'Q16'], ['W', 'D16'], ['B', 'Q4'], ['W', 'D4']],
  },
  {
    id: '19x19-midgame',
    boardSize: 19,
    komi: 7.5,
    moves: [
      ['B', 'Q16'], ['W', 'D16'], ['B', 'Q4'], ['W', 'D4'],
      ['B', 'R14'], ['W', 'C14'], ['B', 'O17'], ['W', 'F17'],
      ['B', 'R6'], ['W', 'C6'], ['B', 'Q10'], ['W', 'D10'],
      ['B', 'O3'], ['W', 'F3'], ['B', 'K16'], ['W', 'K4'],
    ],
  },
];

const RULES = {
  ko: 'POSITIONAL',
  scoring: 'AREA',
  suicide: false,
  tax: 'NONE',
  hasButton: false,
  friendlyPassOk: true,
  whiteHandicapBonus: '0',
};

function queryVramUsedMiB() {
  for (const bin of ['nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi', '/usr/bin/nvidia-smi']) {
    const res = spawnSync(
      bin,
      ['--query-gpu=memory.used,memory.total', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 5_000 },
    );
    if (res.status !== 0 || !res.stdout) continue;
    const line = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (!line) continue;
    const [usedRaw, totalRaw] = line.split(',').map((s) => Number.parseInt(s.trim(), 10));
    if (Number.isFinite(usedRaw) && Number.isFinite(totalRaw)) {
      return { usedMiB: usedRaw, totalMiB: totalRaw };
    }
  }
  return null;
}

function buildChildEnv(libraryPaths) {
  const env = { ...process.env };
  const cleaned = (libraryPaths || []).filter((p) => typeof p === 'string' && p.trim());
  if (cleaned.length > 0) {
    env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH
      ? `${cleaned.join(':')}:${env.LD_LIBRARY_PATH}`
      : cleaned.join(':');
  }
  return env;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile95(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
}

async function runBenchmarkSuite(label, target, visitBudgets, positions) {
  const env = buildChildEnv(target.libraryPaths);
  const args = [
    'analysis',
    '-config',
    target.configPath,
    '-model',
    target.modelPath,
    ...(target.humanModelPath ? ['-human-model', target.humanModelPath] : []),
  ];

  const vramBefore = queryVramUsedMiB();
  const spawnStart = Date.now();
  const child = spawn(target.binaryPath, args, {
    cwd: path.dirname(target.binaryPath),
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stdoutBuf = '';
  let stderrTail = '';
  const pending = new Map();
  let seq = 0;

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk).slice(-8000);
  });

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk;
    let nl = stdoutBuf.indexOf('\n');
    while (nl >= 0) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (line) {
        try {
          const parsed = JSON.parse(line);
          const entry = pending.get(parsed.id);
          if (entry) {
            pending.delete(parsed.id);
            if (parsed.error) entry.reject(new Error(parsed.error));
            else entry.resolve({ parsed, elapsedMs: Math.max(1, Date.now() - entry.sentAt) });
          }
        } catch {
          // ignore non-JSON stdout lines
        }
      }
      nl = stdoutBuf.indexOf('\n');
    }
  });

  const rejectAllPending = (err) => {
    for (const [id, entry] of pending.entries()) {
      pending.delete(id);
      entry.reject(err);
    }
  };
  child.stdin.on('error', (err) => rejectAllPending(err));
  child.on('error', (err) => rejectAllPending(err));
  child.on('close', (code, signal) => {
    if (pending.size > 0) {
      rejectAllPending(new Error(`KataGo exited unexpectedly (code=${code}, signal=${signal})\n${stderrTail}`));
    }
  });

  const sendQuery = (payload, timeoutMs = 120_000) =>
    new Promise((resolve, reject) => {
      const id = `bench_${++seq}`;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout on ${id}\n${stderrTail}`));
      }, timeoutMs);
      pending.set(id, {
        sentAt: Date.now(),
        resolve: (val) => { clearTimeout(timer); resolve(val); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      child.stdin.write(JSON.stringify({ ...payload, id }) + '\n');
    });

  try {
    // Warm up dual-net engine cleanly.
    const warmup = await sendQuery({
      boardXSize: 9,
      boardYSize: 9,
      komi: 7.5,
      moves: [],
      rules: RULES,
      maxVisits: 1,
      includePolicy: true,
      includeOwnership: true,
      overrideSettings: { humanSLProfile: 'rank_10k' },
    });
    const coldStartupMs = Date.now() - spawnStart;
    const vramAfterWarmup = queryVramUsedMiB();

    const rows = [];
    for (const visits of visitBudgets) {
      const latencies = [];
      let peakVramMiB = vramAfterWarmup?.usedMiB ?? null;
      const details = [];
      for (const pos of positions) {
        // Use unique dummy komi tweak or fresh position without sharing tree cache across budgets.
        const res = await sendQuery({
          boardXSize: pos.boardSize,
          boardYSize: pos.boardSize,
          komi: pos.komi,
          moves: pos.moves,
          rules: RULES,
          maxVisits: visits,
          includePolicy: true,
          includeOwnership: true,
          overrideSettings: {
            reportAnalysisWinratesAs: 'BLACK',
            humanSLProfile: 'rank_10k',
            ignorePreRootHistory: false,
            nnRandomize: false,
          },
        });
        const vramNow = queryVramUsedMiB();
        if (vramNow && (peakVramMiB === null || vramNow.usedMiB > peakVramMiB)) {
          peakVramMiB = vramNow.usedMiB;
        }
        const rootVisits = res.parsed.rootInfo?.visits ?? visits;
        const moveInfos = [...(res.parsed.moveInfos ?? [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
        const topVisits = moveInfos[0]?.visits ?? 0;
        const runnerVisits = moveInfos[1]?.visits ?? 0;
        latencies.push(res.elapsedMs);
        details.push({
          pos: pos.id,
          elapsedMs: res.elapsedMs,
          rootVisits,
          topVisits,
          runnerVisits,
          visitsPerSec: Number(((rootVisits * 1000) / res.elapsedMs).toFixed(1)),
        });
      }
      const totalVisits = details.reduce((sum, d) => sum + d.rootVisits, 0);
      const totalMs = details.reduce((sum, d) => sum + d.elapsedMs, 0);
      rows.push({
        label,
        backend: target.backend,
        maxVisits: visits,
        medianMs: Math.round(median(latencies)),
        p95Ms: Math.round(percentile95(latencies)),
        avgVisitsPerSec: Number(((totalVisits * 1000) / totalMs).toFixed(1)),
        coldStartupMs,
        sampledDeviceVramMiB: peakVramMiB,
        vramDeltaMiB:
          peakVramMiB !== null && vramBefore?.usedMiB !== undefined
            ? peakVramMiB - vramBefore.usedMiB
            : null,
        details,
      });
    }

    return { label, backend: target.backend, coldStartupMs, warmupElapsedMs: warmup.elapsedMs, vramBefore, vramAfterWarmup, rows };
  } finally {
    try { child.stdin.end(); } catch {}
    try { child.kill('SIGKILL'); } catch {}
  }
}

async function main() {
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const results = [];

  const useAllPositions = process.argv.includes('--all-positions');
  const sharedPositions = useAllPositions ? POSITIONS : [POSITIONS[0], POSITIONS[1], POSITIONS[4]];
  if (manifest.backend === 'cuda' || manifest.backend === 'tensorrt') {
    const gpuBudgetRows = [];
    for (const budget of [120, 200, 300, 400]) {
      const res = await runBenchmarkSuite(`gpu-${budget}`, manifest, [budget], sharedPositions);
      gpuBudgetRows.push(...res.rows);
      console.log(
        `GPU ${budget}v (n=${sharedPositions.length}) -> median=${res.rows[0].medianMs}ms max=${res.rows[0].p95Ms}ms throughput=${res.rows[0].avgVisitsPerSec}v/s sampledVram=${res.rows[0].sampledDeviceVramMiB ?? '?'}MiB`,
      );
    }
    results.push({ backend: manifest.backend, rows: gpuBudgetRows });
  }

  const cpuTarget =
    manifest.fallback && (manifest.fallback.backend === 'eigenavx2' || manifest.fallback.backend === 'eigen')
      ? manifest.fallback
      : (manifest.backend === 'eigenavx2' || manifest.backend === 'eigen' ? manifest : null);

  if (cpuTarget) {
    const cpuBudgetRows = [];
    for (const budget of [60, 120]) {
      const res = await runBenchmarkSuite(`cpu-${budget}`, cpuTarget, [budget], sharedPositions);
      cpuBudgetRows.push(...res.rows);
      console.log(
        `CPU ${budget}v (n=${sharedPositions.length}) -> median=${res.rows[0].medianMs}ms max=${res.rows[0].p95Ms}ms throughput=${res.rows[0].avgVisitsPerSec}v/s`,
      );
    }
    results.push({ backend: cpuTarget.backend, rows: cpuBudgetRows });
  }

  console.log('\n=== JSON SUMMARY ===');
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
