import { spawnSync } from 'node:child_process';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = (file) => path.resolve(root, file);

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

const [major, minor, patch] = process.versions.node.split('.').map(Number);
check('Node >=26.13.1', major > 26 || (major === 26 && (minor > 13 || (minor === 13 && patch >= 1))),
  process.version);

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

const manifestPath = local(process.env.KATAGO_INSTALL_MANIFEST || 'data/katago/install.json');
try {
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const [binary, model, human, config] = await Promise.all([
    isFile(manifest.binaryPath, constants.X_OK),
    isFile(manifest.modelPath),
    isFile(manifest.humanModelPath),
    isFile(manifest.configPath),
  ]);
  check('KataGo + Human-SL', binary && model && human && config,
    binary && model && human && config ? `Installed (${manifest.backend})` :
      'Manifest points to missing or inaccessible files. Run npm run setup:katago -- --force', false);
} catch (error) {
  check('KataGo + Human-SL', false, error.code === 'ENOENT' ?
    'No install manifest. Offline Demo is available' : 'Could not read the install manifest', false);
}

const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
const { BUILTIN_CLI_HARNESSES } = await import('../apps/server/dist/ai/isolation-probe.js').catch(() => ({}));
for (const cli of ['agy', 'codex']) {
  const descriptor = BUILTIN_CLI_HARNESSES?.find(({ id }) => id === cli);
  const candidates = (descriptor?.binaryNames ?? [cli]).flatMap((name) =>
    path.isAbsolute(name) ? [name] :
      [...(descriptor?.extraDirs ?? []), ...pathDirs].map((dir) => path.join(dir, name)));
  const installed = (await Promise.all(candidates.map((file) => isFile(file, constants.X_OK)))).some(Boolean);
  check(cli, installed, installed ? 'Executable found. Provider readiness requires an isolation probe' :
    'Executable unavailable. Offline Demo is available', false);
}

for (const file of ['fellow-daoists/dist/index.js', 'packages/shared/dist/index.js',
  'packages/go-core/dist/index.js', 'apps/server/dist/index.js', 'apps/web/dist/index.html']) {
  check('Build artifact', await isFile(file), file);
}
