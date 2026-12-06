import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

async function main() {
  const tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'dao-of-go-roster-verify-'));
  try {
    const tscBin = path.join(repoRoot, 'node_modules/.bin/tsc');
    execFileSync(
      tscBin,
      [
        '--ignoreConfig',
        '--strict',
        '--erasableSyntaxOnly',
        '--target',
        'ES2022',
        '--module',
        'CommonJS',
        '--esModuleInterop',
        '--outDir',
        tmpOut,
        path.join(repoRoot, 'fellow-daoists/types.ts'),
        path.join(repoRoot, 'fellow-daoists/index.ts'),
      ],
      { stdio: 'inherit' },
    );

    execFileSync(
      process.execPath,
      [
        path.join(repoRoot, 'scripts/verify-fellow-daoists.cjs'),
        path.join(tmpOut, 'types.js'),
        path.join(tmpOut, 'index.js'),
        path.join(repoRoot, 'fellow-daoists/roster.v1.json'),
      ],
      { stdio: 'inherit' },
    );
  } finally {
    await fs.rm(tmpOut, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
