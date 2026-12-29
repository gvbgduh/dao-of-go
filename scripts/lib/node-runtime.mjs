import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const NODE_MAJOR_LINE = 26;
export const MIN_NODE_VERSION = [26, 13, 1];
export const NODE_DIST_INDEX_URL = 'https://nodejs.org/dist/index.json';
export const NODE_DIST_BASE_URL = 'https://nodejs.org/dist';
export const NODE_FRESHNESS_CACHE_REL_PATH = 'data/node-release-cache.json';
export const NODE_PORTABLE_DIR_REL_PATH = 'data/node';
export const NODE_FRESHNESS_TTL_MS = 24 * 60 * 60 * 1000;
const NODE_INDEX_TIMEOUT_MS = 4_000;

/**
 * Parses a Node.js semver string like "v26.14.0" or "26.14.0".
 * @param {string} raw
 * @returns {{ major: number; minor: number; patch: number; version: string } | null}
 */
export function parseNodeVersion(raw) {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const prerelease = match[4] ?? null;
  return {
    major,
    minor,
    patch,
    prerelease,
    version: `v${major}.${minor}.${patch}${prerelease ? `-${prerelease}` : ''}`,
  };
}

/**
 * Compares two parsed semver objects (or version strings).
 * Prerelease versions always sort below the corresponding stable release.
 * @param {string | { major: number; minor: number; patch: number; prerelease?: string | null }} a
 * @param {string | { major: number; minor: number; patch: number; prerelease?: string | null }} b
 * @returns {number}
 */
export function compareNodeSemver(a, b) {
  const pa = typeof a === 'string' ? parseNodeVersion(a) : a;
  const pb = typeof b === 'string' ? parseNodeVersion(b) : b;
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  const aPre = pa.prerelease ?? null;
  const bPre = pb.prerelease ?? null;
  if (aPre === bPre) return 0;
  if (aPre === null) return 1;
  if (bPre === null) return -1;
  return aPre < bPre ? -1 : 1;
}

/**
 * Returns true when `version` is a stable release satisfying Node >= 26.13.1.
 * @param {string} version
 * @returns {boolean}
 */
export function isSupportedNodeVersion(version) {
  const parsed = parseNodeVersion(version);
  if (!parsed || parsed.prerelease !== null) return false;
  const [minMajor, minMinor, minPatch] = MIN_NODE_VERSION;
  if (parsed.major !== minMajor) return parsed.major > minMajor;
  if (parsed.minor !== minMinor) return parsed.minor > minMinor;
  return parsed.patch >= minPatch;
}

/**
 * Evaluates cached/remote nodejs.org index entries against `currentVersion`.
 * Scans all newer stable v26.x releases so intermediate security=true entries are flagged
 * even when the very latest patch has security=false.
 * @param {readonly Record<string, unknown>[]} entries
 * @param {string} currentVersion
 */
export function analyzeNodeReleaseIndex(entries, currentVersion) {
  const current = parseNodeVersion(currentVersion);
  if (!current || !Array.isArray(entries)) return null;

  const v26Entries = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const parsed = parseNodeVersion(String(entry.version ?? ''));
    if (!parsed || parsed.major !== NODE_MAJOR_LINE || parsed.prerelease !== null) continue;
    v26Entries.push({
      parsed,
      version: parsed.version,
      date: typeof entry.date === 'string' ? entry.date : null,
      security: entry.security === true,
      files: Array.isArray(entry.files) ? entry.files.filter((f) => typeof f === 'string') : [],
    });
  }
  if (v26Entries.length === 0) return null;

  v26Entries.sort((a, b) => compareNodeSemver(b.parsed, a.parsed));
  const latest = v26Entries[0];
  const newer = v26Entries.filter((entry) => compareNodeSemver(entry.parsed, current) > 0);
  const securityReleases = newer
    .filter((entry) => entry.security)
    .map((entry) => ({ version: entry.version, date: entry.date }));

  return {
    currentVersion: current.version,
    latestVersion: latest.version,
    latestDate: latest.date,
    hasUpdate: newer.length > 0,
    hasSecurityUpdate: securityReleases.length > 0,
    securityReleases,
  };
}

async function atomicWriteJson(filePath, payload) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`,
  );
  await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  await fs.rename(tmpPath, filePath);
}

async function fetchJsonWithTimeout(fetchImpl, url, timeoutMs) {
  const res = await fetchImpl(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.json();
}

/**
 * Non-blocking, offline-safe cached (>= 24h) Node.js 26 security freshness check.
 * @param {{
 *   cachePath: string;
 *   currentVersion?: string;
 *   nowMs?: number;
 *   ttlMs?: number;
 *   timeoutMs?: number;
 *   fetchImpl?: typeof fetch;
 *   forceRefresh?: boolean;
 * }} options
 */
export async function checkNodeFreshness(options) {
  const currentVersion = options.currentVersion ?? process.version;
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? NODE_FRESHNESS_TTL_MS;
  const timeoutMs = options.timeoutMs ?? NODE_INDEX_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  let cachedDoc = null;
  try {
    const raw = JSON.parse(await fs.readFile(options.cachePath, 'utf8'));
    if (raw && typeof raw === 'object' && Array.isArray(raw.releases)) {
      cachedDoc = raw;
    }
  } catch {
    cachedDoc = null;
  }

  const cachedAtMs = cachedDoc && typeof cachedDoc.checkedAt === 'string'
    ? Date.parse(cachedDoc.checkedAt)
    : NaN;
  const cacheFresh = !options.forceRefresh && Number.isFinite(cachedAtMs) && nowMs - cachedAtMs >= 0 && nowMs - cachedAtMs < ttlMs;

  if (cacheFresh && cachedDoc) {
    const summary = analyzeNodeReleaseIndex(cachedDoc.releases, currentVersion);
    if (summary) {
      return {
        ...summary,
        checkedAt: cachedDoc.checkedAt,
        fromCache: true,
        offlineFallback: false,
      };
    }
  }

  try {
    const rawEntries = await fetchJsonWithTimeout(fetchImpl, NODE_DIST_INDEX_URL, timeoutMs);
    if (!Array.isArray(rawEntries)) {
      throw new Error('Unexpected nodejs.org dist index format');
    }
    const slimV26 = rawEntries
      .filter((entry) => {
        const parsed = parseNodeVersion(String(entry?.version ?? ''));
        return Boolean(parsed && parsed.major === NODE_MAJOR_LINE);
      })
      .map((entry) => ({
        version: String(entry.version),
        date: typeof entry.date === 'string' ? entry.date : null,
        security: entry.security === true,
      }));
    const summary = analyzeNodeReleaseIndex(slimV26, currentVersion);
    if (!summary) return null;

    const checkedAt = new Date(nowMs).toISOString();
    await atomicWriteJson(options.cachePath, {
      checkedAt,
      latestVersion: summary.latestVersion,
      latestDate: summary.latestDate,
      releases: slimV26,
    }).catch(() => {});

    return {
      ...summary,
      checkedAt,
      fromCache: false,
      offlineFallback: false,
    };
  } catch {
    if (cachedDoc) {
      const staleSummary = analyzeNodeReleaseIndex(cachedDoc.releases, currentVersion);
      if (staleSummary) {
        return {
          ...staleSummary,
          checkedAt: cachedDoc.checkedAt ?? null,
          fromCache: true,
          offlineFallback: true,
        };
      }
    }
    return null;
  }
}

/**
 * Formats a concise human-readable notice if a newer Node 26 patch/security release exists.
 * @param {Awaited<ReturnType<typeof checkNodeFreshness>>} status
 * @param {{ portable?: boolean }} [options]
 */
export function formatNodeFreshnessNotice(status, options = {}) {
  if (!status || !status.hasUpdate) return null;
  const upgradeHint = options.portable
    ? process.platform === 'win32'
      ? 'Run "npm run upgrade:node" (or ".\\install.ps1 -UpgradeNode")'
      : 'Run "./install.sh --upgrade-node" (or "npm run upgrade:node")'
    : 'Upgrade your Node.js installation (e.g. nvm/Homebrew/winget, or "npm run upgrade:node -- --portable")';

  if (status.hasSecurityUpdate) {
    const secVersions = status.securityReleases.map((r) => r.version).join(', ');
    return `Node ${status.currentVersion} is behind ${status.latestVersion} (includes security update ${secVersions}). ${upgradeHint}.`;
  }
  return `Node ${status.currentVersion} can update to ${status.latestVersion} (${status.latestDate ?? 'latest v26'}). ${upgradeHint}.`;
}

/**
 * Maps platform + arch to official nodejs.org/dist archive target metadata.
 * @param {string} [platform]
 * @param {string} [arch]
 */
export function getNodeDistTarget(platform = process.platform, arch = process.arch) {
  if (platform === 'linux' && arch === 'x64') {
    return {
      archiveSuffix: 'linux-x64.tar.gz',
      extractedDirSuffix: 'linux-x64',
      fileKey: 'linux-x64',
      binRelPath: path.join('bin', 'node'),
      ext: 'tar.gz',
    };
  }
  if (platform === 'linux' && arch === 'arm64') {
    return {
      archiveSuffix: 'linux-arm64.tar.gz',
      extractedDirSuffix: 'linux-arm64',
      fileKey: 'linux-arm64',
      binRelPath: path.join('bin', 'node'),
      ext: 'tar.gz',
    };
  }
  if (platform === 'darwin' && arch === 'arm64') {
    return {
      archiveSuffix: 'darwin-arm64.tar.gz',
      extractedDirSuffix: 'darwin-arm64',
      fileKey: 'osx-arm64-tar',
      binRelPath: path.join('bin', 'node'),
      ext: 'tar.gz',
    };
  }
  if (platform === 'darwin' && arch === 'x64') {
    return {
      archiveSuffix: 'darwin-x64.tar.gz',
      extractedDirSuffix: 'darwin-x64',
      fileKey: 'osx-x64-tar',
      binRelPath: path.join('bin', 'node'),
      ext: 'tar.gz',
    };
  }
  if (platform === 'win32' && arch === 'x64') {
    return {
      archiveSuffix: 'win-x64.zip',
      extractedDirSuffix: 'win-x64',
      fileKey: 'win-x64-zip',
      binRelPath: 'node.exe',
      ext: 'zip',
    };
  }
  if (platform === 'win32' && arch === 'arm64') {
    return {
      archiveSuffix: 'win-arm64.zip',
      extractedDirSuffix: 'win-arm64',
      fileKey: 'win-arm64-zip',
      binRelPath: 'node.exe',
      ext: 'zip',
    };
  }
  throw new Error(`Portable Node.js 26 bootstrap is unsupported on ${platform}/${arch}`);
}

export async function readPortableNodeManifest(rootDir) {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(rootDir, NODE_PORTABLE_DIR_REL_PATH, 'install.json'), 'utf8'));
    return raw && typeof raw === 'object' ? raw : null;
  } catch {
    return null;
  }
}

export async function isPortableNodeProcess(rootDir, execPath = process.execPath) {
  const portableRoot = path.resolve(rootDir, NODE_PORTABLE_DIR_REL_PATH);
  const resolvedExec = path.resolve(execPath);
  const realPortable = await fs.realpath(portableRoot).catch(() => portableRoot);
  const realExec = await fs.realpath(resolvedExec).catch(() => resolvedExec);
  const rel = path.relative(realPortable, realExec);
  return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

async function downloadFileWithSha256(fetchImpl, url, destPath, expectedSha256) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(300_000) });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download ${url} (HTTP ${res.status})`);
  }
  const hash = createHash('sha256');
  const nodeStream = Readable.fromWeb(res.body);
  nodeStream.on('data', (chunk) => hash.update(chunk));
  await pipeline(nodeStream, createWriteStream(destPath));
  const actual = hash.digest('hex');
  if (actual.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new Error(`SHA256 mismatch for ${url}\nExpected: ${expectedSha256}\nReceived: ${actual}`);
  }
}

function runChecked(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout: 180_000,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with ${result.status ?? result.signal}: ${(result.stderr || result.stdout || '').trim()}`);
  }
  return (result.stdout || '').trim();
}

async function setPortableCurrentPointer(portableDir, versionDir, binRelPath, expectedVersion) {
  const currentPath = path.join(portableDir, 'current');
  const currentBin = path.join(currentPath, binRelPath);
  if (process.platform === 'win32') {
    const backupCurrent = path.join(portableDir, `.current-backup-${process.pid}`);
    await fs.rm(backupCurrent, { recursive: true, force: true }).catch(() => {});
    let movedCurrent = false;
    try {
      await fs.lstat(currentPath);
      await fs.rename(currentPath, backupCurrent);
      movedCurrent = true;
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
    try {
      await fs.symlink(versionDir, currentPath, 'junction');
      const verified = runChecked(currentBin, ['-v']);
      if (verified !== expectedVersion) {
        throw new Error(`Active portable Node check failed: expected ${expectedVersion}, got ${verified}`);
      }
      if (movedCurrent) {
        await fs.rm(backupCurrent, { recursive: true, force: true }).catch(() => {});
      }
    } catch (err) {
      await fs.rm(currentPath, { recursive: true, force: true }).catch(() => {});
      if (movedCurrent) {
        await fs.rename(backupCurrent, currentPath).catch(() => {});
      }
      throw err;
    }
  } else {
    const tmpLink = path.join(portableDir, `.current.${process.pid}.tmp`);
    await fs.rm(tmpLink, { force: true }).catch(() => {});
    await fs.symlink(path.basename(versionDir), tmpLink);
    await fs.rename(tmpLink, currentPath);
    const verified = runChecked(currentBin, ['-v']);
    if (verified !== expectedVersion) {
      throw new Error(`Active portable Node check failed: expected ${expectedVersion}, got ${verified}`);
    }
  }
  return currentBin;
}

/**
 * Downloads, SHA256-verifies, and activates the latest Node.js 26 release into `data/node/`.
 * @param {{
 *   rootDir: string;
 *   force?: boolean;
 *   fetchImpl?: typeof fetch;
 * }} options
 */
export async function installPortableNode(options) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const target = getNodeDistTarget();
  const entries = await fetchJsonWithTimeout(fetchImpl, NODE_DIST_INDEX_URL, 15_000);
  if (!Array.isArray(entries)) {
    throw new Error('Unexpected nodejs.org dist index format');
  }

  const candidates = entries
    .map((entry) => ({
      parsed: parseNodeVersion(String(entry?.version ?? '')),
      files: Array.isArray(entry?.files) ? entry.files : [],
      date: typeof entry?.date === 'string' ? entry.date : null,
      security: entry?.security === true,
    }))
    .filter(
      (entry) =>
        entry.parsed &&
        entry.parsed.major === NODE_MAJOR_LINE &&
        isSupportedNodeVersion(entry.parsed.version) &&
        entry.files.includes(target.fileKey),
    )
    .sort((a, b) => compareNodeSemver(b.parsed, a.parsed));

  const latest = candidates[0];
  if (!latest) {
    throw new Error(`No Node.js ${NODE_MAJOR_LINE}.x build found for ${process.platform}/${process.arch}`);
  }
  const version = latest.parsed.version;
  const portableDir = path.join(options.rootDir, NODE_PORTABLE_DIR_REL_PATH);
  const existingManifest = await readPortableNodeManifest(options.rootDir);
  if (!options.force && existingManifest?.version === version) {
    const currentBin = path.join(portableDir, 'current', target.binRelPath);
    const exists = await fs.access(currentBin).then(() => true, () => false);
    if (exists) {
      let currentOut = '';
      try {
        currentOut = runChecked(currentBin, ['-v']);
      } catch {
        currentOut = '';
      }
      if (currentOut === version) {
        return {
          version,
          upgraded: false,
          binaryPath: currentBin,
          manifest: existingManifest,
        };
      }
    }
  }

  const archiveName = `node-${version}-${target.archiveSuffix}`;
  const shasumsUrl = `${NODE_DIST_BASE_URL}/${version}/SHASUMS256.txt`;
  const shasumsRes = await fetchImpl(shasumsUrl, { signal: AbortSignal.timeout(15_000) });
  if (!shasumsRes.ok) {
    throw new Error(`Failed to fetch ${shasumsUrl} (HTTP ${shasumsRes.status})`);
  }
  const shasumsText = await shasumsRes.text();
  const shaLine = shasumsText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.endsWith(`  ${archiveName}`) || line.endsWith(` *${archiveName}`));
  const expectedSha256 = shaLine?.split(/\s+/)[0] ?? '';
  if (!/^[a-f0-9]{64}$/i.test(expectedSha256)) {
    throw new Error(`Could not locate SHA256 checksum for ${archiveName}`);
  }

  await fs.mkdir(portableDir, { recursive: true });
  const stageDir = await fs.mkdtemp(path.join(portableDir, `.stage-${version}-`));
  const archivePath = path.join(stageDir, archiveName);
  const extractDir = path.join(stageDir, 'unpacked');
  const versionDir = path.join(portableDir, version);
  const backupVersionDir = path.join(stageDir, 'prev-version');
  let backedUpVersion = false;

  try {
    console.log(`Downloading ${archiveName}...`);
    await downloadFileWithSha256(
      fetchImpl,
      `${NODE_DIST_BASE_URL}/${version}/${archiveName}`,
      archivePath,
      expectedSha256,
    );
    await fs.mkdir(extractDir, { recursive: true });

    if (target.ext === 'tar.gz') {
      runChecked('tar', ['-xzf', archivePath, '-C', extractDir]);
    } else {
      runChecked('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
      ]);
    }

    const innerDir = path.join(extractDir, `node-${version}-${target.extractedDirSuffix}`);
    const stagedBin = path.join(innerDir, target.binRelPath);
    const verifiedVersion = runChecked(stagedBin, ['-v']);
    if (verifiedVersion !== version) {
      throw new Error(`Portable Node verification mismatch: expected ${version}, got ${verifiedVersion}`);
    }

    try {
      await fs.lstat(versionDir);
      await fs.rename(versionDir, backupVersionDir);
      backedUpVersion = true;
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }

    try {
      await fs.rename(innerDir, versionDir);
      const currentBin = await setPortableCurrentPointer(portableDir, versionDir, target.binRelPath, version);
      const manifest = {
        version,
        source: 'portable',
        platform: process.platform,
        arch: process.arch,
        binaryPath: currentBin,
        versionDir,
        sha256: expectedSha256,
        installedAt: new Date().toISOString(),
      };
      await atomicWriteJson(path.join(portableDir, 'install.json'), manifest);
      return {
        version,
        upgraded: true,
        binaryPath: currentBin,
        manifest,
      };
    } catch (activationErr) {
      await fs.rm(versionDir, { recursive: true, force: true }).catch(() => {});
      if (backedUpVersion) {
        await fs.rename(backupVersionDir, versionDir).catch(() => {});
      }
      throw activationErr;
    }
  } finally {
    await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function spawnShellReminder() {
  // Helper left intentionally non-destructive; never mutates running processes mid-game.
  return spawn;
}
