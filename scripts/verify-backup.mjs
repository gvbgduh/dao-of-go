import fs from 'node:fs/promises';
import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = (file) => path.resolve(root, file);

try {
  loadEnvFile(local('.env.local'));
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

const backupModulePath = local('apps/server/dist/backup/index.js');
const hasBackup = await fs.access(backupModulePath).then(() => true, () => false);
if (!hasBackup) {
  console.error('Missing server build outputs. Run "npm run build" first.');
  process.exit(1);
}

const { verifyClonedBackupRepo } = await import('../apps/server/dist/backup/index.js');

const repoUrl = process.argv[2] || process.env.DAO_OF_GO_BACKUP_REPO;
if (!repoUrl || !repoUrl.trim()) {
  console.error('DAO_OF_GO_BACKUP_REPO is required (set in .env.local or pass as CLI argument).');
  process.exit(1);
}

try {
  const result = await verifyClonedBackupRepo(repoUrl, {
    branch: process.env.DAO_OF_GO_BACKUP_BRANCH || 'main',
    allowLocalMirror: process.env.DAO_OF_GO_ALLOW_LOCAL_BACKUP === 'true',
  });
  console.log(
    JSON.stringify(
      {
        repoUrl: result.repoUrl,
        branch: result.branch,
        schemaVersion: result.verified.schemaVersion,
        snapshotSha256: result.verified.snapshotSha256,
        dbBytes: result.verified.dbBytes,
        counts: result.verified.counts,
      },
      null,
      2,
    ),
  );
  console.log('BACKUP_RESTORE_VERIFY_OK');
} catch (error) {
  console.error(
    'Backup restore verification failed:',
    error instanceof Error ? error.message : String(error),
  );
  process.exitCode = 1;
}
