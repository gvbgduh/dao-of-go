import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  checkNodeFreshness,
  formatNodeFreshnessNotice,
  installPortableNode,
  isPortableNodeProcess,
  NODE_FRESHNESS_CACHE_REL_PATH,
  readPortableNodeManifest,
} from './lib/node-runtime.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

function systemUpgradeHints() {
  if (process.platform === 'darwin') {
    return 'brew upgrade node   (or: nvm install 26 && nvm use 26)';
  }
  if (process.platform === 'win32') {
    return 'winget upgrade OpenJS.NodeJS   (or: fnm install 26 / nvm install 26)';
  }
  return 'nvm install 26 && nvm use 26   (or update your OS/mise/fnm Node package)';
}

async function main() {
  const { values } = parseArgs({
    options: {
      portable: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    console.log(
      [
        'Dao of Go — Node.js 26 Freshness & Portable Upgrade Tool',
        '',
        'Usage: npm run upgrade:node -- [--portable] [--force]',
        '  --portable   Install or upgrade the isolated portable Node 26 runtime under data/node/',
        '  --force      Reinstall/verify the latest Node 26 release even if already up to date',
        '  -h, --help   Show this help message',
      ].join('\n'),
    );
    return;
  }

  const runningPortable = await isPortableNodeProcess(root);
  const existingPortableManifest = await readPortableNodeManifest(root);
  const shouldUpgradePortable = values.portable || runningPortable || Boolean(existingPortableManifest);

  const freshness = await checkNodeFreshness({
    cachePath: path.join(root, NODE_FRESHNESS_CACHE_REL_PATH),
    currentVersion: process.version,
    forceRefresh: true,
  });

  if (!shouldUpgradePortable) {
    console.log(`Active Node.js: ${process.version} (${process.execPath}) — system/version-manager runtime is primary.`);
    const notice = formatNodeFreshnessNotice(freshness, { portable: false });
    if (notice) {
      console.log(notice);
      console.log(`Recommended upgrade command: ${systemUpgradeHints()}`);
      console.log('Or pass "npm run upgrade:node -- --portable" to install an isolated portable Node 26 under data/node/.');
    } else if (freshness?.offlineFallback) {
      console.log(
        `Offline fallback: using stale cached Node index from ${freshness.checkedAt ?? 'unknown'} (${freshness.currentVersion} vs cached ${freshness.latestVersion}).`,
      );
    } else if (freshness) {
      console.log(`Node ${freshness.currentVersion} is already up to date (latest Node 26: ${freshness.latestVersion}).`);
    } else {
      console.log('Could not reach nodejs.org to check for newer releases (offline-safe).');
    }
    return;
  }

  const result = await installPortableNode({
    rootDir: root,
    force: values.force,
  });

  if (result.upgraded) {
    console.log(`Portable Node.js upgraded to ${result.version} at ${result.binaryPath}`);
    console.log('Restart any running Dao of Go server when convenient to pick up the new runtime.');
  } else {
    console.log(`Portable Node.js is already on the latest 26.x release (${result.version}).`);
  }

  await checkNodeFreshness({
    cachePath: path.join(root, NODE_FRESHNESS_CACHE_REL_PATH),
    currentVersion: result.version,
    forceRefresh: true,
  });
}

main().catch((err) => {
  console.error(`Node upgrade failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
