import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';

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

async function main() {
  const { values } = parseArgs({
    options: {
      'with-katago': { type: 'boolean', default: false },
      'skip-katago': { type: 'boolean', default: false },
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
        'Usage: npm run setup -- [options]',
        '  --with-katago   Download and verify local KataGo + Human-SL (~150 MB, Linux/WSL x64)',
        '  --skip-katago   Skip optional KataGo installation (Offline Demo still works immediately)',
        '  --skip-install  Skip npm dependency installation and build with current node_modules',
        '  -y, --yes       Non-interactive mode (defaults to skipping KataGo unless --with-katago)',
        '  -h, --help      Show this help output',
      ].join('\n'),
    );
    return;
  }

  if (values['with-katago'] && values['skip-katago']) {
    throw new Error('Cannot combine --with-katago and --skip-katago.');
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
    runCommand(npmBin, [hasLock ? 'ci' : 'install'], hasLock ? 'Installing dependencies (npm ci)' : 'Installing dependencies (npm install)');
  } else {
    console.log('Skipping dependency installation (--skip-install)');
  }

  runCommand(npmBin, ['run', 'build'], 'Building shared & server packages');
  runCommand(npmBin, ['--workspace=@dao-of-go/web', 'run', 'build'], 'Building web UI bundle');

  const katagoManifestExists = await fileExists('data/katago/install.json');
  let shouldInstallKataGo = values['with-katago'];

  if (!shouldInstallKataGo && !values['skip-katago']) {
    if (katagoManifestExists) {
      console.log('\nKataGo + Human-SL already installed (data/katago/install.json found).');
    } else if (!values.yes && process.stdin.isTTY && process.platform === 'linux' && process.arch === 'x64') {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        const answer = await rl.question(
          '\nInstall local KataGo + Human-SL engine & weights (~150 MB, optional)? [y/N] ',
        );
        shouldInstallKataGo = /^(y|yes)$/i.test(answer.trim());
      } finally {
        rl.close();
      }
    } else {
      console.log(
        '\nSkipping optional KataGo installation (Offline Demo works immediately; run "npm run setup:katago" anytime).',
      );
    }
  }

  if (shouldInstallKataGo) {
    runCommand(process.execPath, [path.join(root, 'scripts/setup-katago.mjs')], 'Installing KataGo + Human-SL');
  }

  runCommand(process.execPath, [path.join(root, 'scripts/doctor.mjs')], 'Running environment doctor');

  console.log(
    [
      '',
      'Setup complete!',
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
