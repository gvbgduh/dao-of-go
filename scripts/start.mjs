import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const serverEntry = path.join(root, 'apps/server/dist/index.js');
const webEntry = path.join(root, 'apps/web/dist/index.html');

try {
  loadEnvFile(path.join(root, '.env.local'));
} catch (err) {
  if (err?.code !== 'ENOENT') throw err;
}

const staticDir = process.env.DAO_OF_GO_STATIC_DIR || path.join(root, 'apps/web/dist');

const [hasServer, hasWeb] = await Promise.all([
  fs.access(serverEntry).then(() => true, () => false),
  fs.access(webEntry).then(() => true, () => false),
]);

if (!hasServer || !hasWeb) {
  console.error('Missing build outputs. Run "npm run setup" (or "npm run build && npm --workspace=@dao-of-go/web run build") first.');
  process.exit(1);
}

const child = spawn(process.execPath, [serverEntry], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    DAO_OF_GO_STATIC_DIR: staticDir,
  },
});

const forward = (signal) => {
  if (!child.killed) child.kill(signal);
};
process.once('SIGINT', () => forward('SIGINT'));
process.once('SIGTERM', () => forward('SIGTERM'));

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
