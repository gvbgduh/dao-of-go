import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const release = 'https://github.com/lightvector/KataGo/releases/download';
const version = 'v1.18.1';
const binaries = {
  eigenavx2: ['eigenavx2', '33e79780dbe3bf6ee859e16f64952cdfc90f7210c8f71ad978ffcba85ad20d79'],
  eigen: ['eigen', '993b642601e806037003d11e43775e7b4fc65281aed9b9469b7122f18fc16811'],
  cuda: ['cuda12.8-cudnn9.8.0', 'f84222594101abbde8a0df885c54fd8fcfe90a3c1a9ab140e0354fc28cbfa61c'],
  opencl: ['opencl', '81ecea81526adb412a392ec728dbdf9627e754df7cf1a7a3dbb8ef220182184a'],
};
const standardNet = 'kata1-b18c384nbt-s9996604416-d4316597426.bin.gz';
const humanNet = 'b18c384nbt-humanv0.bin.gz';
const config = `reportAnalysisWinratesAs = BLACK
numAnalysisThreads = 1
numSearchThreads = 4
nnMaxBatchSize = 8
nnCacheSizePowerOfTwo = 16
nnRandomize = true
`;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 120_000,
    killSignal: 'SIGKILL',
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with ${result.status ?? result.signal}\n${result.stderr.trim()}`);
  }
  return result.stdout;
}

async function autoBackend() {
  const gpu = spawnSync('nvidia-smi', ['-L'], { timeout: 5_000 });
  const libs = spawnSync('ldconfig', ['-p'], { encoding: 'utf8', timeout: 5_000 });
  const cudaLibraries = ['libcudart', 'libcublas', 'libcudnn'];
  if (gpu.status === 0 && libs.status === 0 &&
      cudaLibraries.every((lib) => libs.stdout.includes(`${lib}.so`))) {
    return 'cuda';
  }
  const cpu = await fs.readFile('/proc/cpuinfo', 'utf8').catch(() => '');
  return /\bavx2\b/i.test(cpu) ? 'eigenavx2' : 'eigen';
}

async function download(url, file, expectedHash) {
  console.log(`Downloading ${path.basename(file)}`);
  run('curl', ['-fsSL', '--retry', '2', '--output', file, url], { timeout: 600_000 });
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const actual = hash.digest('hex');
  if (actual !== expectedHash) {
    throw new Error(`SHA256 mismatch for ${url}\nExpected ${expectedHash}\nReceived ${actual}`);
  }
}

function smokeTest(binaryPath, modelPath, humanModelPath, configPath) {
  const query = {
    id: 'install-smoke',
    boardXSize: 9,
    boardYSize: 9,
    komi: 7.5,
    moves: [],
    rules: { ko: 'POSITIONAL', scoring: 'AREA', suicide: false, tax: 'NONE',
      hasButton: false, friendlyPassOk: true, whiteHandicapBonus: '0' },
    maxVisits: 1,
    includePolicy: true,
    overrideSettings: { humanSLProfile: 'rank_15k' },
  };
  const output = run(binaryPath, ['analysis', '-config', configPath,
    '-model', modelPath, '-human-model', humanModelPath], {
    cwd: path.dirname(binaryPath),
    input: JSON.stringify(query) + '\n',
    timeout: 300_000,
  });
  const response = output.trim().split('\n').filter(Boolean)
    .map((line) => JSON.parse(line)).find((entry) => entry.id === query.id);
  if (response?.error || !Array.isArray(response?.humanPolicy) || response.humanPolicy.length !== 82) {
    throw new Error(`Human-SL smoke test failed: ${response?.error ?? 'expected 82 humanPolicy entries'}`);
  }
  console.log('Human-SL smoke test passed (82 policy entries).');
}

async function install() {
  const { values } = parseArgs({ options: {
    backend: { type: 'string', default: 'auto' },
    dir: { type: 'string' },
    'skip-smoke': { type: 'boolean' },
    force: { type: 'boolean' },
    help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('Usage: npm run setup:katago -- [--backend auto|eigenavx2|eigen|cuda|opencl] [--dir <path>] [--skip-smoke] [--force]\nDefault install directory: data/katago (repository root).');
    return;
  }
  const backend = values.backend === 'auto' ? await autoBackend() : values.backend;
  if (!Object.hasOwn(binaries, backend)) throw new Error(`Unsupported backend: ${backend}`);
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('These pinned KataGo binaries require Linux x64 or WSL x64.');
  }

  const dir = values.dir ? path.resolve(values.dir) :
    fileURLToPath(new URL('../data/katago', import.meta.url));
  const manifestPath = path.join(dir, 'install.json');
  const configPath = path.join(dir, 'analysis.cfg');
  await fs.mkdir(dir, { recursive: true });
  if (!values.force && await fs.access(manifestPath).then(() => true, () => false)) {
    console.log(`KataGo manifest already exists at ${manifestPath}. Use --force to reinstall.`);
    return;
  }

  // Keep downloaded files private until validation and leave prior binaries usable on reinstall.
  const installDir = await fs.mkdtemp(path.join(dir, `${version}-${backend}-`));
  let committed = false;
  try {
    const [variant, binaryHash] = binaries[backend];
    const zip = path.join(installDir, 'katago.zip');
    const binaryPath = path.join(installDir, 'katago');
    const modelPath = path.join(installDir, standardNet);
    const humanModelPath = path.join(installDir, humanNet);
    const stagedConfig = path.join(installDir, 'analysis.cfg');
    await download(`${release}/${version}/katago-${version}-${variant}-linux-x64.zip`, zip, binaryHash);
    run('unzip', ['-o', zip, 'katago', '-d', installDir]);
    await fs.unlink(zip);
    if (!(await fs.lstat(binaryPath)).isFile()) throw new Error('Archive did not contain a regular KataGo executable');
    await fs.chmod(binaryPath, 0o755);
    if (((await fs.stat(binaryPath)).mode & 0o777) !== 0o755) {
      throw new Error('Could not set KataGo executable mode to 0755');
    }
    try {
      console.log(run(binaryPath, ['version'], { cwd: installDir, timeout: 15_000 }).trim());
    } catch (error) {
      if (backend === 'cuda') console.error('CUDA startup failed. Check CUDA/cuDNN runtime libraries or retry with --backend eigenavx2.');
      throw error;
    }

    await download(`https://media.katagotraining.org/uploaded/networks/models/kata1/${standardNet}`, modelPath,
      '9d7a6afed8ff5b74894727e156f04f0cd36060a24824892008fbb6e0cba51f1d');
    await download(`${release}/v1.15.0/${humanNet}`, humanModelPath,
      '637746e44f0efe00ad1245a50aa9bbf0716efe364c43965ead97bd6835d84ab5');
    await fs.writeFile(stagedConfig, config);
    if (!values['skip-smoke']) smokeTest(binaryPath, modelPath, humanModelPath, stagedConfig);

    const manifest = { backend, binaryPath, modelPath, humanModelPath, configPath,
      installedAt: new Date().toISOString() };
    const stagedManifest = path.join(installDir, 'install.json');
    await fs.writeFile(stagedManifest, JSON.stringify(manifest, null, 2) + '\n');
    await fs.rename(stagedConfig, configPath);
    if (values.force) {
      await fs.rename(stagedManifest, manifestPath);
    } else {
      await fs.link(stagedManifest, manifestPath);
    }
    committed = true;
    if (!values.force) await fs.unlink(stagedManifest);
    console.log(`Installed KataGo + Human-SL (${backend}) at ${manifestPath}`);
  } finally {
    if (!committed) await fs.rm(installDir, { recursive: true, force: true });
  }
}

install().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
