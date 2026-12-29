import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isPortableNodeProcess } from './lib/node-runtime.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const NVIDIA_SMI_CANDIDATES = process.platform === 'win32'
  ? [
      'nvidia-smi.exe',
      'nvidia-smi',
      'C:\\Windows\\System32\\nvidia-smi.exe',
      'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe',
    ]
  : ['nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi', '/usr/bin/nvidia-smi'];

function checkNodeVersion() {
  const [major = 0, minor = 0, patch = 0] = process.versions.node.split('.').map(Number);
  const ok = major > 26 || (major === 26 && (minor > 13 || (minor === 13 && patch >= 1)));
  if (!ok) {
    throw new Error(
      `Node.js >=26.13.1 is required (found ${process.version}). Upgrade Node.js and re-run setup.`,
    );
  }
}

function runCommand(command, args, label) {
  console.log(`\n==> ${label}`);
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
    ...(process.platform === 'win32' && /\.(cmd|bat)$/i.test(command) ? { shell: true } : {}),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? result.signal}`);
  }
}

async function fileExists(relPath) {
  try {
    await fs.access(path.join(root, relPath));
    return true;
  } catch {
    return false;
  }
}

async function detectNvidiaGpuForSetup() {
  if (process.platform === 'darwin') return null;
  if (process.platform === 'linux') {
    if (process.arch !== 'x64') return null;
    const hasWslDriver = await fs.access('/usr/lib/wsl/lib/libcuda.so.1').then(() => true, () => false);
    const hasSysDriver =
      hasWslDriver ||
      (() => {
        const ld = spawnSync('ldconfig', ['-p'], { encoding: 'utf8', timeout: 5_000 });
        return ld.status === 0 && /libcuda\.so\.1/i.test(ld.stdout || '');
      })();
    if (!hasSysDriver) return null;
  } else if (process.platform !== 'win32' || process.arch !== 'x64') {
    return null;
  }

  for (const bin of NVIDIA_SMI_CANDIDATES) {
    const res = spawnSync(
      bin,
      ['--query-gpu=name,memory.total,compute_cap,driver_version', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 5_000, ...(process.platform === 'win32' ? { windowsHide: true } : {}) },
    );
    if (res.status !== 0 || !res.stdout) continue;
    const line = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (!line) continue;
    const [name, totalRaw, capRaw, driverVersion] = line.split(',').map((s) => s.trim());
    if (!name) continue;
    const vramTotalMiB = Number.parseInt(totalRaw ?? '', 10);
    return {
      name,
      vramTotalMiB: Number.isFinite(vramTotalMiB) ? vramTotalMiB : null,
      computeCap: capRaw || null,
      driverVersion: driverVersion || null,
    };
  }
  return null;
}

async function readKataGoManifest() {
  try {
    return JSON.parse(await fs.readFile(path.join(root, 'data/katago/install.json'), 'utf8'));
  } catch {
    return null;
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      'with-katago': { type: 'boolean', default: false },
      'skip-katago': { type: 'boolean', default: false },
      'upgrade-gpu': { type: 'boolean', default: false },
      'skip-gpu': { type: 'boolean', default: false },
      'upgrade-node': { type: 'boolean', default: false },
      portable: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      backend: { type: 'string', default: 'auto' },
      'skip-install': { type: 'boolean', default: false },
      yes: { type: 'boolean', short: 'y', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    console.log(
      [
        'Dao of Go — One-Command Setup',
        '',
        'Usage: ./install.sh [options]  (or npm run setup -- [options])',
        '  --with-katago          Download and verify local KataGo + Human-SL (Linux/WSL x64; auto-uses CUDA if NVIDIA GPU found)',
        '  --skip-katago          Skip optional KataGo installation (Offline Demo still works immediately)',
        '  --upgrade-gpu          Upgrade an existing CPU KataGo install to CUDA when an NVIDIA GPU is detected',
        '  --skip-gpu             Do not auto-upgrade an existing CPU KataGo install to CUDA',
        '  --upgrade-node         Check Node 26 freshness / upgrade portable data/node/ (with --portable)',
        '  --portable             Target isolated portable Node 26 runtime under data/node/',
        '  --backend <name>       KataGo backend: auto (default), cuda, eigenavx2, eigen, opencl',
        '  --skip-install         Skip npm dependency installation and build with current node_modules',
        '  -y, --yes              Non-interactive mode',
        '  -h, --help             Show this help output',
      ].join('\n'),
    );
    return;
  }

  if (values['with-katago'] && values['skip-katago']) {
    throw new Error('Cannot combine --with-katago and --skip-katago.');
  }
  if (values['upgrade-gpu'] && (values['skip-katago'] || values['skip-gpu'])) {
    throw new Error('Cannot combine --upgrade-gpu with --skip-katago or --skip-gpu.');
  }

  if (values['upgrade-node']) {
    const upgradeArgs = [path.join(root, 'scripts/upgrade-node.mjs')];
    if (values.portable) upgradeArgs.push('--portable');
    if (values.force) upgradeArgs.push('--force');
    runCommand(process.execPath, upgradeArgs, 'Checking / upgrading Node.js 26');
    const hasSetupFlags =
      values['with-katago'] ||
      values['skip-katago'] ||
      values['upgrade-gpu'] ||
      values['skip-gpu'] ||
      values.backend !== 'auto' ||
      values['skip-install'];
    if (!hasSetupFlags) {
      return;
    }
  }

  checkNodeVersion();
  console.log(`Dao of Go setup (Node ${process.version})`);

  const envLocalExists = await fileExists('.env.local');
  const envExampleExists = await fileExists('.env.example');
  if (!envLocalExists && envExampleExists) {
    await fs.copyFile(path.join(root, '.env.example'), path.join(root, '.env.local'));
    console.log('Created .env.local from .env.example');
  } else if (envLocalExists) {
    console.log('Keeping existing .env.local unchanged');
  }

  if (!values['skip-install']) {
    const hasLock = await fileExists('package-lock.json');
    runCommand(
      npmBin,
      [hasLock ? 'ci' : 'install'],
      hasLock ? 'Installing dependencies (npm ci)' : 'Installing dependencies (npm install)',
    );
  } else {
    console.log('Skipping dependency installation (--skip-install)');
  }

  runCommand(npmBin, ['run', 'build'], 'Building shared & server packages');
  runCommand(npmBin, ['--workspace=@dao-of-go/web', 'run', 'build'], 'Building web UI bundle');

  const detectedGpu = await detectNvidiaGpuForSetup();
  if (detectedGpu) {
    console.log(
      `\nDetected NVIDIA GPU: ${detectedGpu.name} (${detectedGpu.vramTotalMiB ?? '?'} MiB VRAM, driver ${detectedGpu.driverVersion ?? 'unknown'})`,
    );
  }

  const katagoManifest = await readKataGoManifest();
  const isCpuInstall =
    katagoManifest &&
    (katagoManifest.backend === 'eigenavx2' || katagoManifest.backend === 'eigen');

  let kataGoArgs = null;
  let kataGoLabel = 'Installing KataGo + Human-SL';

  const supportsAutoKataGo =
    (process.platform === 'linux' && process.arch === 'x64') ||
    process.platform === 'darwin' ||
    (process.platform === 'win32' && process.arch === 'x64');

  const hasExplicitBackend = values['with-katago'] && values.backend !== 'auto';
  if (hasExplicitBackend) {
    kataGoArgs = ['--backend', values.backend, '--force'];
    kataGoLabel = `Installing KataGo + Human-SL (${values.backend})`;
  } else if (values['upgrade-gpu']) {
    kataGoArgs = ['--upgrade-gpu'];
    kataGoLabel = process.platform === 'win32' ? 'Upgrading KataGo + Human-SL to GPU (OpenCL)' : 'Upgrading KataGo + Human-SL to CUDA GPU';
  } else if (isCpuInstall && (detectedGpu || process.platform === 'win32') && !values['skip-katago'] && !values['skip-gpu']) {
    let shouldUpgrade = values['with-katago'] || values.yes;
    const gpuDesc = detectedGpu ? detectedGpu.name : 'GPU (OpenCL)';
    if (!shouldUpgrade && process.stdin.isTTY) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        const answer = await rl.question(
          `\nExisting KataGo install uses CPU (${katagoManifest.backend}), and ${gpuDesc} acceleration is available.\nUpgrade KataGo to GPU acceleration (keeps CPU fallback)? [Y/n] `,
        );
        shouldUpgrade = !/^(n|no)$/i.test(answer.trim());
      } finally {
        rl.close();
      }
    }
    if (shouldUpgrade) {
      kataGoArgs = ['--upgrade-gpu'];
      kataGoLabel = process.platform === 'win32' ? 'Upgrading KataGo + Human-SL to GPU (OpenCL)' : 'Upgrading KataGo + Human-SL to CUDA GPU';
    } else {
      console.log(`\nKeeping existing CPU KataGo install (${katagoManifest.backend}). Run "--upgrade-gpu" anytime.`);
    }
  } else if (values['with-katago']) {
    kataGoArgs = ['--backend', values.backend];
  } else if (!values['skip-katago']) {
    if (katagoManifest) {
      console.log(`\nKataGo + Human-SL already installed (${katagoManifest.backend}).`);
    } else if (!values.yes && process.stdin.isTTY && supportsAutoKataGo) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        const gpuNote =
          process.platform === 'darwin'
            ? ' — uses Homebrew KataGo (Apple Metal GPU) + verified weights (~150 MB)'
            : process.platform === 'win32'
              ? ' — uses OpenCL GPU with CPU fallback + verified weights (~150 MB)'
              : detectedGpu
                ? ` — will auto-enable CUDA on ${detectedGpu.name} (zero sudo, CPU fallback)`
                : ' (~150 MB, optional)';
        const answer = await rl.question(
          `\nInstall local KataGo + Human-SL engine & weights${gpuNote}? [Y/n] `,
        );
        if (!/^(n|no)$/i.test(answer.trim())) {
          kataGoArgs = ['--backend', values.backend];
        }
      } finally {
        rl.close();
      }
    } else {
      console.log(
        '\nSkipping optional KataGo installation (Offline Demo works immediately; run "npm run setup:katago" anytime).',
      );
    }
  }

  if (kataGoArgs) {
    runCommand(process.execPath, [path.join(root, 'scripts/setup-katago.mjs'), ...kataGoArgs], kataGoLabel);
  }

  runCommand(process.execPath, [path.join(root, 'scripts/doctor.mjs')], 'Running environment doctor');

  const runningPortable = await isPortableNodeProcess(root);
  const portablePathHint = runningPortable
    ? process.platform === 'win32'
      ? [
          `  * Portable Node.js ${process.version} is active under data/node/current.`,
          `    Add to PATH in this PowerShell session before running npm: $env:PATH = "${path.join(root, 'data', 'node', 'current')};$env:PATH"`,
        ]
      : [
          `  * Portable Node.js ${process.version} is active under data/node/current.`,
          `    Add to PATH in this shell before running npm: export PATH="${path.join(root, 'data', 'node', 'current', 'bin')}:$PATH"`,
        ]
    : [];

  console.log(
    [
      '',
      'Setup complete!',
      ...portablePathHint,
      '  1. Start production server + web UI: npm start  (http://127.0.0.1:8788)',
      '  2. Or run development hot-reload:    npm run dev:server  (and npm run dev:web in a 2nd terminal)',
      '  3. AI Providers: Offline Demo works immediately; sign into codex/agy CLIs, start Ollama, or set API keys in .env.local.',
    ].join('\n'),
  );
}

main().catch((err) => {
  console.error(`\nSetup failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
