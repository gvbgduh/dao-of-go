import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const release = 'https://github.com/lightvector/KataGo/releases/download';
const version = 'v1.18.1';
const linuxBinaries = {
  eigenavx2: ['eigenavx2', '33e79780dbe3bf6ee859e16f64952cdfc90f7210c8f71ad978ffcba85ad20d79'],
  eigen: ['eigen', '993b642601e806037003d11e43775e7b4fc65281aed9b9469b7122f18fc16811'],
  cuda: ['cuda12.8-cudnn9.8.0', 'f84222594101abbde8a0df885c54fd8fcfe90a3c1a9ab140e0354fc28cbfa61c'],
  opencl: ['opencl', '81ecea81526adb412a392ec728dbdf9627e754df7cf1a7a3dbb8ef220182184a'],
};
const windowsBinaries = {
  opencl: ['opencl', '1710db1903ab921aa6837a9599c8474f8a59f057650217c5d9bc125ee393a9ff'],
  cuda: ['cuda12.8-cudnn9.8.0', '8caabc5675950f52d285a686c19727f7a56a982313a7f055ade060ba78df552e'],
  eigenavx2: ['eigenavx2', '0d62ffa41ee04dd89dd1b80fe45e306c837231cb1e2dccb4f5780d0ca7c313db'],
  eigen: ['eigen', '074485cf150c38aa3bb14ac9f54f2952ffefbceb44673709bbb8a83650bf95d6'],
};
const standardNet = 'kata1-b18c384nbt-s9996604416-d4316597426.bin.gz';
const standardNetSha256 = '9d7a6afed8ff5b74894727e156f04f0cd36060a24824892008fbb6e0cba51f1d';
const humanNet = 'b18c384nbt-humanv0.bin.gz';
const humanNetSha256 = '637746e44f0efe00ad1245a50aa9bbf0716efe364c43965ead97bd6835d84ab5';

// Official NVIDIA CUDA 12.8 + cuDNN 9.8.0 PyPI runtime wheels (extracted via unzip, zero sudo / pip).
const CUDA_RUNTIME_WHEELS = [
  {
    name: 'nvidia-cuda-runtime-cu12',
    version: '12.8.90',
    libPattern: /^libcudart\.so\.12/i,
    sha256: 'adade8dcbd0edf427b7204d480d6066d33902cab2a4707dcfc48a2d0fd44ab90',
    url: 'https://files.pythonhosted.org/packages/0d/9b/a997b638fcd068ad6e4d53b8551a7d30fe8b404d6f1804abf1df69838932/nvidia_cuda_runtime_cu12-12.8.90-py3-none-manylinux2014_x86_64.manylinux_2_17_x86_64.whl',
  },
  {
    name: 'nvidia-cuda-nvrtc-cu12',
    version: '12.8.93',
    libPattern: /^libnvrtc\.so\.12/i,
    sha256: 'a7756528852ef889772a84c6cd89d41dfa74667e24cca16bb31f8f061e3e9994',
    url: 'https://files.pythonhosted.org/packages/05/6b/32f747947df2da6994e999492ab306a903659555dddc0fbdeb9d71f75e52/nvidia_cuda_nvrtc_cu12-12.8.93-py3-none-manylinux2010_x86_64.manylinux_2_12_x86_64.whl',
  },
  {
    name: 'nvidia-cublas-cu12',
    version: '12.8.4.1',
    libPattern: /^libcublas\.so\.12/i,
    sha256: '8ac4e771d5a348c551b2a426eda6193c19aa630236b418086020df5ba9667142',
    url: 'https://files.pythonhosted.org/packages/dc/61/e24b560ab2e2eaeb3c839129175fb330dfcfc29e5203196e5541a4c44682/nvidia_cublas_cu12-12.8.4.1-py3-none-manylinux_2_27_x86_64.whl',
  },
  {
    name: 'nvidia-cudnn-cu12',
    version: '9.8.0.87',
    libPattern: /^libcudnn\.so\.9/i,
    sha256: 'd6b02cd0e3e24aa31d0193a8c39fec239354360d7d81055edddb69f35d53a4c8',
    url: 'https://files.pythonhosted.org/packages/77/f0/8236c886a061d203e51247aec2b8e3a8f5350178251ab57237daf2140680/nvidia_cudnn_cu12-9.8.0.87-py3-none-manylinux_2_27_x86_64.whl',
  },
];

const OPTIONAL_NVJITLINK_WHEEL = {
  name: 'nvidia-nvjitlink-cu12',
  version: '12.8.93',
  libPattern: /^libnvjitlink\.so\.12/i,
  sha256: '81ff63371a7ebd6e6451970684f916be2eab07321b73c9d244dc2b4da7f73b88',
  url: 'https://files.pythonhosted.org/packages/f6/74/86a07f1d0f42998ca1312f998bd3b9a7eff7f52378f4f270c8679c77fb9/nvidia_nvjitlink_cu12-12.8.93-py3-none-manylinux2010_x86_64.manylinux_2_12_x86_64.whl',
};

const NVIDIA_SMI_CANDIDATES = process.platform === 'win32'
  ? [
      'nvidia-smi.exe',
      'nvidia-smi',
      'C:\\Windows\\System32\\nvidia-smi.exe',
      'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe',
    ]
  : ['nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi', '/usr/bin/nvidia-smi'];

function isGpuBackend(backend) {
  return backend === 'cuda' || backend === 'tensorrt' || backend === 'metal' || backend === 'opencl';
}

function buildAnalysisConfig(backend) {
  const isGpu = isGpuBackend(backend);
  return [
    'reportAnalysisWinratesAs = BLACK',
    'numAnalysisThreads = 1',
    `numSearchThreads = ${isGpu ? 8 : 4}`,
    `nnMaxBatchSize = ${isGpu ? 16 : 8}`,
    `nnCacheSizePowerOfTwo = ${isGpu ? 18 : 16}`,
    'nnRandomize = true',
    '',
  ].join('\n');
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 180_000,
    killSignal: 'SIGKILL',
    ...(process.platform === 'win32' ? { windowsHide: true } : {}),
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with ${result.status ?? result.signal}\n${(result.stderr || '').trim()}`);
  }
  return result.stdout;
}

async function fileExists(filePath, mode = fs.constants.R_OK) {
  if (typeof filePath !== 'string' || !filePath) return false;
  try {
    await fs.access(filePath, mode);
    return true;
  } catch {
    return false;
  }
}

async function sha256File(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

function queryNvidiaGpu() {
  if (process.platform === 'darwin') return null;
  for (const bin of NVIDIA_SMI_CANDIDATES) {
    const res = spawnSync(
      bin,
      ['--query-gpu=name,memory.total,memory.used,compute_cap,driver_version', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 5_000, ...(process.platform === 'win32' ? { windowsHide: true } : {}) },
    );
    if (res.status !== 0 || !res.stdout) continue;
    const line = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (!line) continue;
    const [name, totalRaw, usedRaw, computeCap, driverVersion] = line.split(',').map((s) => s.trim());
    if (!name) continue;
    const totalMiB = Number.parseInt(totalRaw ?? '', 10);
    const usedMiB = Number.parseInt(usedRaw ?? '', 10);
    const capNum = Number.parseFloat(computeCap ?? '');
    return {
      bin,
      name,
      vramTotalMiB: Number.isFinite(totalMiB) ? totalMiB : null,
      vramUsedMiB: Number.isFinite(usedMiB) ? usedMiB : null,
      computeCap: computeCap || null,
      computeCapNum: Number.isFinite(capNum) ? capNum : 0,
      driverVersion: driverVersion || null,
    };
  }
  return null;
}

async function hasSystemLib(pattern) {
  const libs = spawnSync('ldconfig', ['-p'], { encoding: 'utf8', timeout: 5_000 });
  if (libs.status !== 0 || !libs.stdout) return false;
  return libs.stdout.split(/\r?\n/).some((line) => pattern.test(line.trim()));
}

async function detectCudaEligibility() {
  const gpu = queryNvidiaGpu();
  if (!gpu) return { ok: false, gpu: null, reason: 'No NVIDIA GPU detected via nvidia-smi' };
  const hasWslDriver = await fileExists('/usr/lib/wsl/lib/libcuda.so.1');
  const hasSysDriver = hasWslDriver || (await hasSystemLib(/libcuda\.so\.1/i));
  if (!hasSysDriver) {
    return { ok: false, gpu, reason: 'NVIDIA GPU found, but libcuda.so.1 driver library is missing' };
  }
  if (gpu.computeCapNum > 0 && gpu.computeCapNum < 6.0) {
    return { ok: false, gpu, reason: `GPU compute capability ${gpu.computeCap} is below CUDA minimum 6.0` };
  }
  return { ok: true, gpu, hasWslDriver, reason: null };
}

async function preferredCpuBackend() {
  if (process.platform === 'win32') {
    return 'eigenavx2';
  }
  const cpu = await fs.readFile('/proc/cpuinfo', 'utf8').catch(() => '');
  return /\bavx2\b/i.test(cpu) ? 'eigenavx2' : 'eigen';
}

function buildChildEnv(libraryPaths) {
  const env = { ...process.env };
  if (process.platform === 'win32') return env;
  const cleaned = libraryPaths.filter((p) => typeof p === 'string' && p.trim().length > 0);
  if (cleaned.length > 0) {
    const existing = env.LD_LIBRARY_PATH?.trim();
    env.LD_LIBRARY_PATH = existing ? `${cleaned.join(':')}:${existing}` : cleaned.join(':');
  }
  return env;
}

async function download(url, file, expectedHash) {
  console.log(`Downloading ${path.basename(file)}`);
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(900_000) });
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status} downloading ${url}`);
      }
      const hash = createHash('sha256');
      const nodeStream = Readable.fromWeb(res.body);
      nodeStream.on('data', (chunk) => hash.update(chunk));
      await pipeline(nodeStream, createWriteStream(file));
      const actual = hash.digest('hex');
      if (actual.toLowerCase() !== expectedHash.toLowerCase()) {
        throw new Error(`SHA256 mismatch for ${url}\nExpected ${expectedHash}\nReceived ${actual}`);
      }
      return;
    } catch (err) {
      lastError = err;
      await fs.unlink(file).catch(() => {});
      if (err instanceof Error && err.message.startsWith('SHA256 mismatch')) throw err;
      if (attempt < 3) {
        console.warn(`Download retry (${attempt}/2) for ${path.basename(file)}: ${err instanceof Error ? err.message : String(err)}`);
        await new Promise((r) => setTimeout(r, 1_500 * attempt));
      }
    }
  }
  throw lastError;
}

async function installWheelLibraries(wheel, localLibDir, stagingParent) {
  const tmpDir = await fs.mkdtemp(path.join(stagingParent, `wheel-${wheel.name}-`));
  try {
    const whlPath = path.join(tmpDir, `${wheel.name}-${wheel.version}.whl`);
    await download(wheel.url, whlPath, wheel.sha256);
    const extractDir = path.join(tmpDir, 'unpacked');
    await fs.mkdir(extractDir, { recursive: true });
    run('unzip', ['-q', '-o', whlPath, 'nvidia/*/lib/*.so*', '-d', extractDir], { timeout: 180_000 });
    await fs.unlink(whlPath);

    const copied = [];
    const libHashes = {};
    const nvidiaRoot = path.join(extractDir, 'nvidia');
    const pkgDirs = await fs.readdir(nvidiaRoot).catch(() => []);
    for (const pkg of pkgDirs) {
      const libSubDir = path.join(nvidiaRoot, pkg, 'lib');
      const files = await fs.readdir(libSubDir).catch(() => []);
      for (const file of files) {
        if (!file.includes('.so') || path.basename(file) !== file) continue;
        const src = path.join(libSubDir, file);
        const st = await fs.lstat(src);
        if (!st.isFile()) continue;
        // Stage into a unique sibling temp file and rename atomically (never write through symlinks).
        const stagedDst = path.join(localLibDir, `.${file}.${process.pid}.tmp`);
        const dst = path.join(localLibDir, file);
        await fs.copyFile(src, stagedDst);
        await fs.chmod(stagedDst, 0o755);
        libHashes[file] = await sha256File(stagedDst);
        await fs.rename(stagedDst, dst);
        copied.push(file);
      }
    }
    if (copied.length === 0) {
      throw new Error(`No shared libraries (*.so*) found inside ${wheel.name}`);
    }
    console.log(`Extracted ${copied.length} shared librar${copied.length === 1 ? 'y' : 'ies'} from ${wheel.name}@${wheel.version}`);
    return libHashes;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function readLibManifest(localLibDir) {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(localLibDir, 'lib-manifest.json'), 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

async function writeLibManifest(localLibDir, hashes) {
  const manifestFile = path.join(localLibDir, 'lib-manifest.json');
  const tmpFile = path.join(localLibDir, `.lib-manifest.${process.pid}.tmp`);
  await fs.writeFile(tmpFile, JSON.stringify(hashes, null, 2) + '\n');
  await fs.rename(tmpFile, manifestFile);
}

async function verifyCachedWheelLibs(localLibDir, pattern, recordedHashes) {
  let entries = [];
  try {
    entries = await fs.readdir(localLibDir);
  } catch {
    return false;
  }
  const matching = entries.filter((entry) => pattern.test(entry));
  if (matching.length === 0) return false;
  for (const name of matching) {
    const fullPath = path.join(localLibDir, name);
    const st = await fs.lstat(fullPath).catch(() => null);
    if (!st || !st.isFile()) return false;
    const expected = recordedHashes[name];
    if (typeof expected !== 'string' || !expected) return false;
    const actual = await sha256File(fullPath).catch(() => null);
    if (actual !== expected) return false;
  }
  return true;
}

async function ensureCudaRuntimeLibs(dir) {
  const localLibDir = path.join(dir, 'lib');
  const existingStat = await fs.lstat(localLibDir).catch(() => null);
  if (existingStat && !existingStat.isDirectory()) {
    throw new Error(`Refusing to use non-directory or symlinked CUDA library path: ${localLibDir}`);
  }
  await fs.mkdir(localLibDir, { recursive: true });
  const realLibDir = await fs.realpath(localLibDir);
  if (path.relative(await fs.realpath(dir), realLibDir).startsWith('..')) {
    throw new Error(`CUDA library directory escapes install root: ${realLibDir}`);
  }
  const recordedHashes = await readLibManifest(localLibDir);
  const nextHashes = { ...recordedHashes };
  let updated = false;

  for (const wheel of CUDA_RUNTIME_WHEELS) {
    if (await hasSystemLib(wheel.libPattern)) {
      console.log(`Using system ${wheel.name} library (already in ldconfig).`);
      continue;
    }
    if (await verifyCachedWheelLibs(localLibDir, wheel.libPattern, nextHashes)) {
      console.log(`Using SHA256-verified cached ${wheel.name} library in ${localLibDir}.`);
      continue;
    }
    const newHashes = await installWheelLibraries(wheel, localLibDir, dir);
    Object.assign(nextHashes, newHashes);
    updated = true;
  }
  if (updated) await writeLibManifest(localLibDir, nextHashes);
  return localLibDir;
}

function inspectLddMissing(binaryPath, libraryPaths) {
  const res = spawnSync('ldd', [binaryPath], {
    encoding: 'utf8',
    timeout: 15_000,
    env: buildChildEnv(libraryPaths),
  });
  if (res.status !== 0) {
    return { ok: false, missing: [], raw: (res.stderr || res.stdout || '').trim() };
  }
  const stdout = res.stdout || '';
  if (/not a dynamic executable/i.test(stdout)) {
    return { ok: true, missing: [], raw: stdout };
  }
  const missing = stdout
    .split(/\r?\n/)
    .filter((line) => line.includes('=> not found'))
    .map((line) => line.trim().split(/\s+/)[0])
    .filter(Boolean);
  return { ok: missing.length === 0, missing, raw: stdout };
}

async function smokeTestAndBenchmark(binaryPath, modelPath, humanModelPath, configPath, libraryPaths) {
  const env = buildChildEnv(libraryPaths);
  const rules = {
    ko: 'POSITIONAL',
    scoring: 'AREA',
    suicide: false,
    tax: 'NONE',
    hasButton: false,
    friendlyPassOk: true,
    whiteHandicapBonus: '0',
  };
  const smokeQuery = {
    id: 'install-smoke',
    boardXSize: 9,
    boardYSize: 9,
    komi: 7.5,
    moves: [],
    rules,
    maxVisits: 1,
    includePolicy: true,
    overrideSettings: { humanSLProfile: 'rank_15k' },
  };
  const benchQuery = {
    id: 'install-bench',
    boardXSize: 9,
    boardYSize: 9,
    komi: 7.5,
    moves: [['B', 'E5']],
    rules,
    maxVisits: 60,
    includePolicy: true,
    overrideSettings: { humanSLProfile: 'rank_10k' },
  };

  return new Promise((resolve, reject) => {
    const child = spawn(
      binaryPath,
      ['analysis', '-config', configPath, '-model', modelPath, '-human-model', humanModelPath],
      {
        cwd: path.dirname(binaryPath),
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        ...(process.platform === 'win32' ? { windowsHide: true } : {}),
      },
    );

    let stdoutBuf = '';
    let stderrBuf = '';
    let benchStartMs = null;
    let smokeOk = false;
    let settled = false;

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.stdin.end(); } catch {}
      try {
        if (process.platform === 'win32' && child.pid) {
          const killRes = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
            timeout: 5_000,
          });
          if (killRes.error || killRes.status !== 0) {
            child.kill('SIGKILL');
          }
        } else {
          child.kill('SIGKILL');
        }
      } catch {}
      if (err) reject(err);
      else resolve(value);
    };

    const timer = setTimeout(() => {
      finish(new Error(`KataGo smoke/benchmark timed out.\n${stderrBuf.slice(-1500)}`));
    }, 300_000);

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk;
      if (stderrBuf.length > 32_000) stderrBuf = stderrBuf.slice(-32_000);
    });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk;
      let nl = stdoutBuf.indexOf('\n');
      while (nl >= 0) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (line) {
          let parsed;
          try {
            parsed = JSON.parse(line);
          } catch {
            parsed = null;
          }
          if (parsed?.id === smokeQuery.id) {
            if (parsed.error || !Array.isArray(parsed.humanPolicy) || parsed.humanPolicy.length !== 82) {
              finish(new Error(`Human-SL smoke test failed: ${parsed?.error ?? 'expected 82 humanPolicy entries'}`));
              return;
            }
            smokeOk = true;
            benchStartMs = Date.now();
            child.stdin.write(JSON.stringify(benchQuery) + '\n');
          } else if (parsed?.id === benchQuery.id) {
            if (parsed.error) {
              finish(new Error(`Warm benchmark query failed: ${parsed.error}`));
              return;
            }
            const elapsedMs = Math.max(1, Date.now() - (benchStartMs ?? Date.now()));
            const rootVisits = parsed.rootInfo?.visits ?? 60;
            const gpuAfter = queryNvidiaGpu();
            const benchResult = {
              warmVisitsPerSec9x9: Number(((rootVisits * 1000) / elapsedMs).toFixed(1)),
              elapsedMs9x9: elapsedMs,
              rootVisits9x9: rootVisits,
              vramUsedMiB: gpuAfter?.vramUsedMiB ?? null,
              vramTotalMiB: gpuAfter?.vramTotalMiB ?? null,
              measuredAt: new Date().toISOString(),
            };
            if (smokeOk) {
              console.log(
                `Human-SL smoke test passed (82 policy entries). Warm 9x9 (${rootVisits} visits): ${elapsedMs} ms (${benchResult.warmVisitsPerSec9x9} visits/s).`,
              );
              finish(null, benchResult);
              return;
            }
          }
        }
        nl = stdoutBuf.indexOf('\n');
      }
    });

    child.stdin.on('error', (err) => finish(err));
    child.on('error', (err) => finish(err));
    child.on('close', (code, signal) => {
      if (!settled) {
        finish(new Error(`KataGo exited early (code=${code}, signal=${signal}).\n${stderrBuf.slice(-1500)}`));
      }
    });

    child.stdin.write(JSON.stringify(smokeQuery) + '\n');
  });
}

async function reuseOrDownloadWeight(fileName, expectedSha256, destPath, url, existingCandidates) {
  for (const candidate of existingCandidates) {
    if (!candidate) continue;
    const st = await fs.lstat(candidate).catch(() => null);
    if (!st || !st.isFile()) continue;
    const hash = await sha256File(candidate).catch(() => null);
    if (hash === expectedSha256) {
      console.log(`Reusing verified ${fileName} from ${candidate}`);
      await fs.copyFile(candidate, destPath);
      const copiedHash = await sha256File(destPath);
      if (copiedHash !== expectedSha256) {
        await fs.unlink(destPath).catch(() => {});
        throw new Error(`Staged copy verification failed for ${fileName}`);
      }
      return;
    }
  }
  await download(url, destPath, expectedSha256);
}

async function readManifestSafe(manifestPath) {
  try {
    return JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  } catch {
    return null;
  }
}

async function installMacOsBackend({ dir, manifestPath, existingManifest, requestedBackend, skipSmoke }) {
  if (requestedBackend === 'cuda') {
    throw new Error('CUDA backend is unavailable on macOS. Homebrew KataGo uses Apple Metal.');
  }

  let katagoBin = null;
  for (const candidate of ['/opt/homebrew/bin/katago', '/usr/local/bin/katago']) {
    if (await fileExists(candidate, fs.constants.X_OK)) {
      katagoBin = candidate;
      break;
    }
  }
  if (!katagoBin) {
    const whichRes = spawnSync('which', ['katago'], { encoding: 'utf8', timeout: 5_000 });
    const found = whichRes.status === 0 ? whichRes.stdout.trim() : '';
    if (found && (await fileExists(found, fs.constants.X_OK))) {
      katagoBin = found;
    }
  }

  if (!katagoBin) {
    let brewBin = null;
    for (const candidate of ['/opt/homebrew/bin/brew', '/usr/local/bin/brew']) {
      if (await fileExists(candidate, fs.constants.X_OK)) {
        brewBin = candidate;
        break;
      }
    }
    if (!brewBin) {
      const whichBrew = spawnSync('which', ['brew'], { encoding: 'utf8', timeout: 5_000 });
      const foundBrew = whichBrew.status === 0 ? whichBrew.stdout.trim() : '';
      if (foundBrew && (await fileExists(foundBrew, fs.constants.X_OK))) {
        brewBin = foundBrew;
      }
    }
    if (!brewBin) {
      throw new Error(
        'KataGo and Homebrew were not found on macOS. Install Homebrew (https://brew.sh) or run "brew install katago" first.',
      );
    }
    console.log('Installing KataGo via Homebrew (brew install katago)...');
    run(brewBin, ['install', 'katago'], { stdio: 'inherit', timeout: 600_000 });

    for (const candidate of ['/opt/homebrew/bin/katago', '/usr/local/bin/katago']) {
      if (await fileExists(candidate, fs.constants.X_OK)) {
        katagoBin = candidate;
        break;
      }
    }
    if (!katagoBin) {
      throw new Error('brew install katago finished, but katago executable could not be found.');
    }
  }

  const versionOut = run(katagoBin, ['version'], { timeout: 15_000 }).trim();
  console.log(versionOut);

  let detectedBackend = 'eigen';
  if (/metal/i.test(versionOut)) detectedBackend = 'metal';
  else if (/opencl/i.test(versionOut)) detectedBackend = 'opencl';
  if (requestedBackend !== 'auto' && requestedBackend !== detectedBackend) {
    throw new Error(
      `Requested macOS KataGo backend "${requestedBackend}", but installed binary at ${katagoBin} reports "${detectedBackend}".`,
    );
  }
  const backend = detectedBackend;

  const installDir = await fs.mkdtemp(path.join(dir, `homebrew-${backend}-`));
  let committed = false;
  try {
    const modelPath = path.join(installDir, standardNet);
    const humanModelPath = path.join(installDir, humanNet);
    const manifestConfigPath = path.join(installDir, 'analysis.cfg');

    await reuseOrDownloadWeight(
      standardNet,
      standardNetSha256,
      modelPath,
      `https://media.katagotraining.org/uploaded/networks/models/kata1/${standardNet}`,
      [existingManifest?.modelPath, existingManifest?.fallback?.modelPath],
    );
    await reuseOrDownloadWeight(
      humanNet,
      humanNetSha256,
      humanModelPath,
      `${release}/v1.15.0/${humanNet}`,
      [existingManifest?.humanModelPath, existingManifest?.fallback?.humanModelPath],
    );
    await fs.writeFile(manifestConfigPath, buildAnalysisConfig(backend));

    const benchmark = skipSmoke
      ? null
      : await smokeTestAndBenchmark(katagoBin, modelPath, humanModelPath, manifestConfigPath, []);

    const manifest = {
      backend,
      binaryPath: katagoBin,
      modelPath,
      humanModelPath,
      configPath: manifestConfigPath,
      libraryPaths: [],
      ...(backend === 'metal' ? { gpu: { name: 'Apple Metal' } } : {}),
      ...(benchmark ? { benchmark } : {}),
      installedAt: new Date().toISOString(),
    };
    const stagedManifest = path.join(installDir, 'install.json');
    await fs.writeFile(stagedManifest, JSON.stringify(manifest, null, 2) + '\n');
    await fs.rename(stagedManifest, manifestPath);
    committed = true;
    console.log(`Installed KataGo + Human-SL (${backend}) at ${manifestPath}`);
  } finally {
    if (!committed) await fs.rm(installDir, { recursive: true, force: true });
  }
}

async function findBinaryRecursive(dir, fileName) {
  const direct = path.join(dir, fileName);
  if (await fileExists(direct, fs.constants.R_OK)) {
    return direct;
  }
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const candidate = path.join(dir, entry.name, fileName);
      if (await fileExists(candidate, fs.constants.R_OK)) {
        return candidate;
      }
    }
  }
  return null;
}

async function installWindowsBackend({ backend, dir, manifestPath, existingManifest, skipSmoke, allowFallbackToCpu }) {
  const isGpu = isGpuBackend(backend);
  if (!Object.hasOwn(windowsBinaries, backend)) {
    throw new Error(`Unsupported Windows KataGo backend: ${backend}`);
  }
  const gpuInfo = queryNvidiaGpu();
  const installDir = await fs.mkdtemp(path.join(dir, `${version}-${backend}-`));
  let committed = false;

  try {
    const [variant, binaryHash] = windowsBinaries[backend];
    const zip = path.join(installDir, 'katago.zip');
    await download(`${release}/${version}/katago-${version}-${variant}-windows-x64.zip`, zip, binaryHash);

    run('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${installDir.replace(/'/g, "''")}' -Force`,
    ]);
    await fs.unlink(zip).catch(() => {});

    const binaryPath = await findBinaryRecursive(installDir, 'katago.exe');
    if (!binaryPath) {
      throw new Error('Windows KataGo archive did not contain katago.exe');
    }

    const versionOut = run(binaryPath, ['version'], {
      cwd: path.dirname(binaryPath),
      timeout: 15_000,
    }).trim();
    console.log(versionOut);

    const modelPath = path.join(installDir, standardNet);
    const humanModelPath = path.join(installDir, humanNet);
    const manifestConfigPath = path.join(installDir, 'analysis.cfg');

    await reuseOrDownloadWeight(
      standardNet,
      standardNetSha256,
      modelPath,
      `https://media.katagotraining.org/uploaded/networks/models/kata1/${standardNet}`,
      [existingManifest?.modelPath, existingManifest?.fallback?.modelPath],
    );
    await reuseOrDownloadWeight(
      humanNet,
      humanNetSha256,
      humanModelPath,
      `${release}/v1.15.0/${humanNet}`,
      [existingManifest?.humanModelPath, existingManifest?.fallback?.humanModelPath],
    );

    await fs.writeFile(manifestConfigPath, buildAnalysisConfig(backend));

    const benchmark = skipSmoke
      ? null
      : await smokeTestAndBenchmark(binaryPath, modelPath, humanModelPath, manifestConfigPath, []);

    let fallback = existingManifest?.fallback ?? null;
    if (
      isGpu &&
      existingManifest &&
      (existingManifest.backend === 'eigenavx2' || existingManifest.backend === 'eigen') &&
      (await fileExists(existingManifest.binaryPath))
    ) {
      const cpuFallbackCfg = path.join(installDir, 'analysis.cpu-fallback.cfg');
      await fs.writeFile(cpuFallbackCfg, buildAnalysisConfig(existingManifest.backend));
      fallback = {
        backend: existingManifest.backend,
        binaryPath: existingManifest.binaryPath,
        modelPath: existingManifest.modelPath,
        humanModelPath: existingManifest.humanModelPath,
        configPath: cpuFallbackCfg,
        libraryPaths: [],
      };
    }

    const manifest = {
      backend,
      binaryPath,
      modelPath,
      humanModelPath,
      configPath: manifestConfigPath,
      libraryPaths: [],
      ...(gpuInfo
        ? {
            gpu: {
              name: gpuInfo.name,
              vramTotalMiB: gpuInfo.vramTotalMiB,
              computeCap: gpuInfo.computeCap,
              driverVersion: gpuInfo.driverVersion,
            },
          }
        : {}),
      ...(benchmark ? { benchmark } : {}),
      ...(fallback ? { fallback } : {}),
      installedAt: new Date().toISOString(),
    };

    const stagedManifest = path.join(installDir, 'install.json');
    await fs.writeFile(stagedManifest, JSON.stringify(manifest, null, 2) + '\n');
    await fs.rename(stagedManifest, manifestPath);
    committed = true;
    console.log(`Installed KataGo + Human-SL (${backend}) at ${manifestPath}`);
  } catch (err) {
    if (isGpu && allowFallbackToCpu) {
      const cpuBackend = await preferredCpuBackend();
      console.warn(
        `${backend} setup failed (${err instanceof Error ? err.message : String(err)}). Falling back to ${cpuBackend}.`,
      );
      return installWindowsBackend({
        backend: cpuBackend,
        dir,
        manifestPath,
        existingManifest,
        skipSmoke,
        allowFallbackToCpu: cpuBackend === 'eigenavx2',
      });
    }
    if (backend === 'eigenavx2' && allowFallbackToCpu) {
      console.warn(
        `eigenavx2 setup failed (${err instanceof Error ? err.message : String(err)}). Falling back to eigen.`,
      );
      return installWindowsBackend({
        backend: 'eigen',
        dir,
        manifestPath,
        existingManifest,
        skipSmoke,
        allowFallbackToCpu: false,
      });
    }
    throw err;
  } finally {
    if (!committed) await fs.rm(installDir, { recursive: true, force: true });
  }
}

async function installLinuxBackend({ backend, dir, manifestPath, configPath, existingManifest, skipSmoke, allowFallbackToCpu }) {
  const isGpu = backend === 'cuda';
  const cudaCheck = isGpu ? await detectCudaEligibility() : null;
  if (isGpu && !cudaCheck.ok) {
    if (!allowFallbackToCpu) throw new Error(cudaCheck.reason);
    const cpuBackend = await preferredCpuBackend();
    console.warn(`CUDA skipped (${cudaCheck.reason}); falling back to ${cpuBackend}.`);
    return installLinuxBackend({
      backend: cpuBackend,
      dir,
      manifestPath,
      configPath,
      existingManifest,
      skipSmoke,
      allowFallbackToCpu: false,
    });
  }

  let localLibDir = null;
  const installDir = await fs.mkdtemp(path.join(dir, `${version}-${backend}-`));
  let committed = false;
  try {
    if (isGpu) {
      localLibDir = await ensureCudaRuntimeLibs(dir);
    }

    const [variant, binaryHash] = linuxBinaries[backend];
    const zip = path.join(installDir, 'katago.zip');
    const packedBinary = path.join(installDir, 'katago');
    await download(`${release}/${version}/katago-${version}-${variant}-linux-x64.zip`, zip, binaryHash);
    run('unzip', ['-o', zip, 'katago', '-d', installDir]);
    await fs.unlink(zip);
    if (!(await fs.lstat(packedBinary)).isFile()) {
      throw new Error('Archive did not contain a regular KataGo executable');
    }
    await fs.chmod(packedBinary, 0o755);

    let binaryPath = packedBinary;
    const libraryPaths = [];
    if (isGpu && localLibDir) libraryPaths.push(localLibDir);

    // KataGo v1.18.1 Linux x64 releases are AppImages; extracting avoids FUSE requirements
    // and exposes the inner ELF for reliable ldd verification + process-scoped LD_LIBRARY_PATH.
    const extractRes = spawnSync(packedBinary, ['--appimage-extract'], {
      cwd: installDir,
      encoding: 'utf8',
      timeout: 60_000,
    });
    const squashRoot = path.join(installDir, 'squashfs-root');
    const innerBinary = path.join(squashRoot, 'usr/bin/katago');
    const innerLibDir = path.join(squashRoot, 'usr/lib');
    if (extractRes.status === 0 && (await fileExists(innerBinary))) {
      const realSquash = await fs.realpath(squashRoot);
      const realInner = await fs.realpath(innerBinary);
      const innerStat = await fs.lstat(innerBinary);
      if (!innerStat.isFile() || path.relative(realSquash, realInner).startsWith('..')) {
        throw new Error('Extracted KataGo binary is not a regular file inside squashfs-root');
      }
      await fs.chmod(innerBinary, 0o755);
      binaryPath = innerBinary;
      if (await fileExists(innerLibDir)) {
        const realInnerLib = await fs.realpath(innerLibDir);
        if (!path.relative(realSquash, realInnerLib).startsWith('..')) {
          libraryPaths.unshift(innerLibDir);
        }
      }
      await fs.unlink(packedBinary).catch(() => {});
    } else if (isGpu) {
      throw new Error(
        `KataGo CUDA AppImage extraction failed (status=${extractRes.status ?? extractRes.signal}): ${(extractRes.stderr || '').trim()}`,
      );
    }

    if (isGpu && cudaCheck?.hasWslDriver && !libraryPaths.includes('/usr/lib/wsl/lib')) {
      libraryPaths.push('/usr/lib/wsl/lib');
    }

    if (isGpu) {
      let lddCheck = inspectLddMissing(binaryPath, libraryPaths);
      if (!lddCheck.ok && lddCheck.missing.some((m) => /libnvjitlink\.so\.12/i.test(m))) {
        console.log('Detected missing libnvjitlink.so.12; installing official nvidia-nvjitlink-cu12 wheel...');
        const extraHashes = await installWheelLibraries(OPTIONAL_NVJITLINK_WHEEL, localLibDir, dir);
        const existingHashes = await readLibManifest(localLibDir);
        await writeLibManifest(localLibDir, { ...existingHashes, ...extraHashes });
        lddCheck = inspectLddMissing(binaryPath, libraryPaths);
      }
      if (!lddCheck.ok) {
        throw new Error(
          lddCheck.missing.length > 0
            ? `Unresolved shared libraries for KataGo CUDA: ${lddCheck.missing.join(', ')}`
            : `ldd failed for KataGo CUDA: ${lddCheck.raw}`,
        );
      }
    }

    const versionOut = run(binaryPath, ['version'], {
      cwd: path.dirname(binaryPath),
      env: buildChildEnv(libraryPaths),
      timeout: 15_000,
    }).trim();
    console.log(versionOut);

    const modelPath = path.join(installDir, standardNet);
    const humanModelPath = path.join(installDir, humanNet);
    const stagedConfig = path.join(installDir, 'analysis.cfg');

    await reuseOrDownloadWeight(
      standardNet,
      standardNetSha256,
      modelPath,
      `https://media.katagotraining.org/uploaded/networks/models/kata1/${standardNet}`,
      [existingManifest?.modelPath, existingManifest?.fallback?.modelPath],
    );
    await reuseOrDownloadWeight(
      humanNet,
      humanNetSha256,
      humanModelPath,
      `${release}/v1.15.0/${humanNet}`,
      [existingManifest?.humanModelPath, existingManifest?.fallback?.humanModelPath],
    );

    // Keep config inside the versioned installDir so manifest rename is the single atomic publish step.
    const manifestConfigPath = stagedConfig;
    await fs.writeFile(manifestConfigPath, buildAnalysisConfig(backend));

    let benchmark = null;
    if (!skipSmoke) {
      benchmark = await smokeTestAndBenchmark(
        binaryPath,
        modelPath,
        humanModelPath,
        manifestConfigPath,
        libraryPaths,
      );
      if (isGpu && benchmark.vramTotalMiB && benchmark.vramUsedMiB !== null) {
        const freeAfterMiB = benchmark.vramTotalMiB - benchmark.vramUsedMiB;
        console.log(`GPU VRAM check (sampled device usage): ${benchmark.vramUsedMiB}/${benchmark.vramTotalMiB} MiB in use (${freeAfterMiB} MiB free).`);
      }
    }

    // Preserve previous CPU binary metadata (with its own immutable versioned config) as startup fallback.
    let fallback = existingManifest?.fallback ?? null;
    if (
      isGpu &&
      existingManifest &&
      (existingManifest.backend === 'eigenavx2' || existingManifest.backend === 'eigen') &&
      (await fileExists(existingManifest.binaryPath))
    ) {
      const cpuFallbackCfg = path.join(installDir, 'analysis.cpu-fallback.cfg');
      await fs.writeFile(cpuFallbackCfg, buildAnalysisConfig(existingManifest.backend));
      fallback = {
        backend: existingManifest.backend,
        binaryPath: existingManifest.binaryPath,
        modelPath: existingManifest.modelPath,
        humanModelPath: existingManifest.humanModelPath,
        configPath: cpuFallbackCfg,
        libraryPaths: Array.isArray(existingManifest.libraryPaths) ? existingManifest.libraryPaths : [],
      };
    }

    const manifest = {
      backend,
      binaryPath,
      modelPath,
      humanModelPath,
      configPath: manifestConfigPath,
      libraryPaths,
      ...(cudaCheck?.gpu
        ? {
            gpu: {
              name: cudaCheck.gpu.name,
              vramTotalMiB: cudaCheck.gpu.vramTotalMiB,
              computeCap: cudaCheck.gpu.computeCap,
              driverVersion: cudaCheck.gpu.driverVersion,
            },
          }
        : {}),
      ...(benchmark ? { benchmark } : {}),
      ...(fallback ? { fallback } : {}),
      installedAt: new Date().toISOString(),
    };

    const stagedManifest = path.join(installDir, 'install.json');
    await fs.writeFile(stagedManifest, JSON.stringify(manifest, null, 2) + '\n');
    await fs.rename(stagedManifest, manifestPath);
    committed = true;
    console.log(`Installed KataGo + Human-SL (${backend}) at ${manifestPath}`);
  } catch (err) {
    if (isGpu && allowFallbackToCpu) {
      const cpuBackend = await preferredCpuBackend();
      console.warn(`CUDA installation failed (${err instanceof Error ? err.message : String(err)}). Falling back to ${cpuBackend}.`);
      return installLinuxBackend({
        backend: cpuBackend,
        dir,
        manifestPath,
        configPath,
        existingManifest,
        skipSmoke,
        allowFallbackToCpu: false,
      });
    }
    throw err;
  } finally {
    if (!committed) await fs.rm(installDir, { recursive: true, force: true });
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      backend: { type: 'string', default: 'auto' },
      dir: { type: 'string' },
      'skip-smoke': { type: 'boolean' },
      'upgrade-gpu': { type: 'boolean' },
      force: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(
      [
        'Usage: npm run setup:katago -- [--backend auto|cuda|metal|opencl|eigenavx2|eigen] [--dir <path>] [--upgrade-gpu] [--skip-smoke] [--force]',
        'Default install directory: data/katago (repository root).',
        '  Linux/WSL2 x64: provisions SHA256-verified CUDA 12.8 + cuDNN 9.8 runtime libs into data/katago/lib/ with zero sudo when NVIDIA GPU is detected.',
        '  macOS: installs/uses Homebrew KataGo (Apple Metal GPU) + install-time SHA256-verified model weights.',
        '  Windows x64: downloads official KataGo .zip (OpenCL GPU default with CPU eigenavx2 fallback, or CUDA/Eigen) + install-time SHA256-verified model weights.',
      ].join('\n'),
    );
    return;
  }

  const isLinuxX64 = process.platform === 'linux' && process.arch === 'x64';
  const isDarwin = process.platform === 'darwin';
  const isWindowsX64 = process.platform === 'win32' && process.arch === 'x64';
  if (!isLinuxX64 && !isDarwin && !isWindowsX64) {
    throw new Error(`Unsupported platform/arch for automatic KataGo install (${process.platform}/${process.arch}). Offline Demo works everywhere.`);
  }

  const dir = values.dir
    ? path.resolve(values.dir)
    : fileURLToPath(new URL('../data/katago', import.meta.url));
  const manifestPath = path.join(dir, 'install.json');
  const configPath = path.join(dir, 'analysis.cfg');
  await fs.mkdir(dir, { recursive: true });

  const lockPath = path.join(dir, '.install.lock');
  const lockHandle = await fs.open(lockPath, 'wx').catch((err) => {
    if (err?.code === 'EEXIST') {
      throw new Error(`Another KataGo setup is already running (${lockPath}). Remove it only if no installer is active.`);
    }
    throw err;
  });

  try {
    const existingManifest = await readManifestSafe(manifestPath);

    if (isDarwin) {
      if (!values.force && existingManifest && !values['upgrade-gpu']) {
        console.log(`KataGo manifest already exists at ${manifestPath} (${existingManifest.backend}). Use --force to reinstall.`);
        return;
      }
      await installMacOsBackend({
        dir,
        manifestPath,
        existingManifest,
        requestedBackend: values.backend,
        skipSmoke: Boolean(values['skip-smoke']),
      });
      return;
    }

    if (isWindowsX64) {
      if (values['upgrade-gpu']) {
        const gpuTarget = values.backend === 'cuda' ? 'cuda' : 'opencl';
        if ((existingManifest?.backend === 'opencl' || existingManifest?.backend === 'cuda') && !values.force) {
          console.log(`KataGo GPU (${existingManifest.backend}) is already installed at ${manifestPath}. Use --force to reinstall.`);
          return;
        }
        await installWindowsBackend({
          backend: gpuTarget,
          dir,
          manifestPath,
          existingManifest,
          skipSmoke: Boolean(values['skip-smoke']),
          allowFallbackToCpu: !existingManifest,
        });
        return;
      }

      if (!values.force && existingManifest) {
        console.log(`KataGo manifest already exists at ${manifestPath} (${existingManifest.backend}). Use --upgrade-gpu or --force to reinstall.`);
        return;
      }

      const allowFallbackToCpu = values.backend === 'auto';
      const backend = values.backend === 'auto' ? 'opencl' : values.backend;
      await installWindowsBackend({
        backend,
        dir,
        manifestPath,
        existingManifest,
        skipSmoke: Boolean(values['skip-smoke']),
        allowFallbackToCpu,
      });
      return;
    }

    if (values['upgrade-gpu']) {
      if (existingManifest?.backend === 'cuda' && !values.force) {
        console.log(`KataGo CUDA is already installed at ${manifestPath}. Use --force to reinstall.`);
        return;
      }
      const cudaCheck = await detectCudaEligibility();
      if (!cudaCheck.ok) {
        console.log(`Skipping GPU upgrade: ${cudaCheck.reason}`);
        return;
      }
      if (existingManifest) {
        console.log(`Detected ${cudaCheck.gpu.name} (${cudaCheck.gpu.vramTotalMiB ?? '?'} MiB VRAM); upgrading KataGo from ${existingManifest.backend} to cuda (preserving ${existingManifest.backend} fallback)...`);
      } else {
        console.log(`Detected ${cudaCheck.gpu.name} (${cudaCheck.gpu.vramTotalMiB ?? '?'} MiB VRAM); installing KataGo CUDA...`);
      }
      await installLinuxBackend({
        backend: 'cuda',
        dir,
        manifestPath,
        configPath,
        existingManifest,
        skipSmoke: Boolean(values['skip-smoke']),
        allowFallbackToCpu: !existingManifest,
      });
      return;
    }

    if (!values.force && existingManifest) {
      console.log(`KataGo manifest already exists at ${manifestPath} (${existingManifest.backend}). Use --upgrade-gpu or --force to reinstall.`);
      return;
    }

    let backend = values.backend;
    let allowFallbackToCpu = false;
    if (backend === 'auto') {
      allowFallbackToCpu = true;
      const cudaCheck = await detectCudaEligibility();
      if (cudaCheck.ok) {
        console.log(`Detected ${cudaCheck.gpu.name} (${cudaCheck.gpu.vramTotalMiB ?? '?'} MiB VRAM, driver ${cudaCheck.gpu.driverVersion ?? 'unknown'}); selecting cuda backend.`);
        backend = 'cuda';
      } else {
        console.log(`GPU acceleration unavailable (${cudaCheck.reason}); selecting CPU backend.`);
        backend = await preferredCpuBackend();
      }
    }
    if (!Object.hasOwn(linuxBinaries, backend)) {
      throw new Error(`Unsupported Linux KataGo backend: ${backend}`);
    }

    await installLinuxBackend({
      backend,
      dir,
      manifestPath,
      configPath,
      existingManifest,
      skipSmoke: Boolean(values['skip-smoke']),
      allowFallbackToCpu,
    });
  } finally {
    await lockHandle.close().catch(() => {});
    await fs.unlink(lockPath).catch(() => {});
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
