import { spawnSync } from 'node:child_process';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  checkNodeFreshness,
  formatNodeFreshnessNotice,
  isPortableNodeProcess,
  NODE_FRESHNESS_CACHE_REL_PATH,
} from './lib/node-runtime.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = (file) => path.resolve(root, file);
const IS_WIN32 = process.platform === 'win32';
const EXEC_MODE = IS_WIN32 ? constants.R_OK : constants.X_OK;
const NVIDIA_SMI_CANDIDATES = IS_WIN32
  ? [
      'nvidia-smi.exe',
      'nvidia-smi',
      'C:\\Windows\\System32\\nvidia-smi.exe',
      'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe',
    ]
  : ['nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi', '/usr/bin/nvidia-smi'];

function check(label, ok, detail, required = true) {
  console.log(`${ok ? 'OK' : required ? 'FAIL' : 'OPTIONAL'}  ${label} — ${detail}`);
  if (!ok && required) process.exitCode = 1;
}

async function isFile(file, mode = constants.R_OK) {
  if (typeof file !== 'string' || !file) return false;
  try {
    await fs.access(local(file), mode);
    return (await fs.stat(local(file))).isFile();
  } catch {
    return false;
  }
}

function detectGpu() {
  if (process.platform === 'darwin') return null;
  for (const bin of NVIDIA_SMI_CANDIDATES) {
    const res = spawnSync(
      bin,
      ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 5_000, ...(IS_WIN32 ? { windowsHide: true } : {}) },
    );
    if (res.status !== 0 || !res.stdout) continue;
    const line = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (!line) continue;
    const [name, vramRaw, driver] = line.split(',').map((s) => s.trim());
    if (!name) continue;
    return { name, vram: vramRaw || null, driver: driver || null };
  }
  return null;
}

const nodeMatch = process.versions.node.match(/^(\d+)\.(\d+)\.(\d+)$/);
const [major, minor, patch] = nodeMatch ? [Number(nodeMatch[1]), Number(nodeMatch[2]), Number(nodeMatch[3])] : [0, 0, 0];
const runningPortable = await isPortableNodeProcess(root);
check(
  'Node >=26.13.1',
  Boolean(nodeMatch) && (major > 26 || (major === 26 && (minor > 13 || (minor === 13 && patch >= 1)))),
  `${process.version}${runningPortable ? ' (portable data/node)' : ''}`,
);
const freshness = await checkNodeFreshness({
  cachePath: local(NODE_FRESHNESS_CACHE_REL_PATH),
  currentVersion: process.version,
});
if (!freshness) {
  check('Node freshness', true, 'Offline or unreachable (skipped; non-blocking)', false);
} else if (freshness.hasUpdate) {
  check(
    'Node freshness',
    false,
    formatNodeFreshnessNotice(freshness, { portable: runningPortable }) ?? `Update available (${freshness.latestVersion})`,
    false,
  );
} else if (freshness.offlineFallback) {
  check(
    'Node freshness',
    true,
    `Using stale offline cache (${freshness.currentVersion}; latest cached ${freshness.latestVersion} as of ${freshness.checkedAt ?? 'unknown'})`,
    false,
  );
} else {
  check(
    'Node freshness',
    true,
    `Up to date (${freshness.currentVersion}; latest ${freshness.latestVersion})`,
    false,
  );
}

try {
  const [agents, claude] = await Promise.all(
    ['AGENTS.md', 'CLAUDE.md'].map((file) => fs.readFile(local(file))),
  );
  check('Governance files', agents.equals(claude), 'AGENTS.md and CLAUDE.md must be byte-for-byte identical');
} catch {
  check('Governance files', false, 'Could not read AGENTS.md and CLAUDE.md');
}

const ignored = spawnSync('git', ['check-ignore', '-q', '--', 'data/doctor-probe'], { cwd: root });
check('Local data', ignored.status === 0, 'Git must ignore files under data/');

try {
  loadEnvFile(local('.env.local'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const sqlitePathRel = process.env.DAO_OF_GO_SQLITE_PATH?.trim() || 'data/dao-of-go.sqlite';
const sqlitePath = local(sqlitePathRel);
try {
  const dbStat = await fs.stat(sqlitePath);
  check(
    'SQLite database',
    dbStat.isFile(),
    dbStat.isFile()
      ? `${sqlitePathRel} (${(dbStat.size / (1024 * 1024)).toFixed(2)} MiB)`
      : `${sqlitePathRel} is not a regular file`,
    false,
  );
} catch {
  check(
    'SQLite database',
    true,
    `Not initialized yet (will auto-create at ${sqlitePathRel} on first start)`,
    false,
  );
}

const gpu = detectGpu();
const manifestPath = local('data/katago/install.json');
try {
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const libPaths = Array.isArray(manifest.libraryPaths) ? manifest.libraryPaths.filter((p) => typeof p === 'string' && p) : [];
  const [binary, model, human, config, libDirsOk] = await Promise.all([
    isFile(manifest.binaryPath, EXEC_MODE),
    isFile(manifest.modelPath),
    isFile(manifest.humanModelPath),
    isFile(manifest.configPath),
    Promise.all(libPaths.map((dir) => fs.stat(dir).then((st) => st.isDirectory(), () => false))).then((res) => res.every(Boolean)),
  ]);

  let lddMissing = [];
  let lddError = null;
  if (binary && process.platform === 'linux') {
    const env = { ...process.env };
    if (libPaths.length > 0) {
      env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH ? `${libPaths.join(':')}:${env.LD_LIBRARY_PATH}` : libPaths.join(':');
    }
    const lddRes = spawnSync('ldd', [local(manifest.binaryPath)], { encoding: 'utf8', timeout: 10_000, env });
    if (lddRes.error || lddRes.status !== 0) {
      lddError = lddRes.error?.message ?? (lddRes.stderr || `exit ${lddRes.status ?? lddRes.signal}`).trim();
    } else if (lddRes.stdout && !/not a dynamic executable/i.test(lddRes.stdout)) {
      lddMissing = lddRes.stdout
        .split(/\r?\n/)
        .filter((line) => line.includes('=> not found'))
        .map((line) => line.trim().split(/\s+/)[0])
        .filter(Boolean);
    }
  }

  const allOk = binary && model && human && config && libDirsOk && !lddError && lddMissing.length === 0;
  const gpuTag =
    manifest.backend === 'metal'
      ? ' · Apple Metal'
      : (manifest.backend === 'cuda' || manifest.backend === 'tensorrt' || manifest.backend === 'opencl') &&
          (manifest.gpu?.name || gpu?.name)
        ? ` · ${manifest.gpu?.name ?? gpu?.name} · ${manifest.gpu?.vramTotalMiB ?? gpu?.vram ?? '?'} MiB`
        : '';
  const detail = allOk
    ? `Installed (${manifest.backend}${gpuTag})`
    : lddError
      ? `Shared library check (ldd) failed for ${manifest.backend}: ${lddError}`
      : lddMissing.length > 0
        ? `Missing shared libraries for ${manifest.backend}: ${lddMissing.join(', ')}. Run ./install.sh --upgrade-gpu or npm run setup:katago -- --force`
        : 'Manifest points to missing or inaccessible files. Run npm run setup:katago -- --force';
  check('KataGo + Human-SL', allOk, detail, false);

  if (gpu && (manifest.backend === 'eigenavx2' || manifest.backend === 'eigen')) {
    check(
      'GPU Acceleration',
      false,
      `${gpu.name} (${gpu.vram ?? '?'} MiB) detected while KataGo runs CPU (${manifest.backend}). Run ${IS_WIN32 ? '.\\install.ps1 -UpgradeGpu' : './install.sh --upgrade-gpu'} or npm run setup:katago -- --upgrade-gpu`,
      false,
    );
  }
} catch (error) {
  check(
    'KataGo + Human-SL',
    false,
    error.code === 'ENOENT'
      ? 'No install manifest. Offline Demo is available'
      : 'Could not read the install manifest',
    false,
  );
}

const pathDirs = (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean);
const pathext = IS_WIN32
  ? (() => {
      const filtered = (process.env.PATHEXT ?? '.EXE;.COM')
        .split(';')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s === '.exe' || s === '.com');
      return Array.from(new Set(filtered.length > 0 ? ['.exe', ...filtered] : ['.exe', '.com']));
    })()
  : [];
const { BUILTIN_CLI_HARNESSES } = await import('../apps/server/dist/ai/isolation-probe.js').catch(() => ({}));
for (const cli of ['agy', 'codex']) {
  const descriptor = BUILTIN_CLI_HARNESSES?.find(({ id }) => id === cli);
  const rawNames = descriptor?.binaryNames ?? [cli];
  const expandedNames = IS_WIN32
    ? rawNames.flatMap((name) => {
        const ext = path.extname(name).toLowerCase();
        if (ext) return ext === '.cmd' || ext === '.bat' ? [] : [name];
        return pathext.map((suffix) => `${name}${suffix}`);
      })
    : rawNames;
  const candidates = expandedNames.flatMap((name) =>
    path.isAbsolute(name)
      ? [name]
      : [...(descriptor?.extraDirs ?? []), ...pathDirs].map((dir) => path.join(dir, name)),
  );
  const installed = (await Promise.all(candidates.map((file) => isFile(file, EXEC_MODE)))).some(Boolean);
  check(
    cli,
    installed,
    installed
      ? 'Executable found. Provider readiness requires an isolation probe'
      : 'Executable unavailable. Offline Demo is available',
    false,
  );
}

for (const file of [
  'fellow-daoists/dist/index.js',
  'packages/shared/dist/index.js',
  'packages/go-core/dist/index.js',
  'apps/server/dist/index.js',
  'apps/web/dist/index.html',
]) {
  check('Build artifact', await isFile(file), file);
}
