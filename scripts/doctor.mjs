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
const NVIDIA_SMI_CANDIDATES = ['nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi', '/usr/bin/nvidia-smi'];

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
  for (const bin of NVIDIA_SMI_CANDIDATES) {
    const res = spawnSync(
      bin,
      ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 5_000 },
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

const [major, minor, patch] = process.versions.node.split('.').map(Number);
const runningPortable = await isPortableNodeProcess(root);
check(
  'Node >=26.13.1',
  major > 26 || (major === 26 && (minor > 13 || (minor === 13 && patch >= 1))),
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

const gpu = detectGpu();
const manifestPath = local('data/katago/install.json');
try {
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const libPaths = Array.isArray(manifest.libraryPaths) ? manifest.libraryPaths.filter((p) => typeof p === 'string' && p) : [];
  const [binary, model, human, config, libDirsOk] = await Promise.all([
    isFile(manifest.binaryPath, constants.X_OK),
    isFile(manifest.modelPath),
    isFile(manifest.humanModelPath),
    isFile(manifest.configPath),
    Promise.all(libPaths.map((dir) => fs.stat(dir).then((st) => st.isDirectory(), () => false))).then((res) => res.every(Boolean)),
  ]);

  let lddMissing = [];
  let lddError = null;
  if (binary) {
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
    (manifest.backend === 'cuda' || manifest.backend === 'tensorrt') && (manifest.gpu?.name || gpu?.name)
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
      `${gpu.name} (${gpu.vram ?? '?'} MiB) detected while KataGo runs CPU (${manifest.backend}). Run ./install.sh --upgrade-gpu or npm run setup:katago -- --upgrade-gpu`,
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

const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
const { BUILTIN_CLI_HARNESSES } = await import('../apps/server/dist/ai/isolation-probe.js').catch(() => ({}));
for (const cli of ['agy', 'codex']) {
  const descriptor = BUILTIN_CLI_HARNESSES?.find(({ id }) => id === cli);
  const candidates = (descriptor?.binaryNames ?? [cli]).flatMap((name) =>
    path.isAbsolute(name)
      ? [name]
      : [...(descriptor?.extraDirs ?? []), ...pathDirs].map((dir) => path.join(dir, name)),
  );
  const installed = (await Promise.all(candidates.map((file) => isFile(file, constants.X_OK)))).some(Boolean);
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
