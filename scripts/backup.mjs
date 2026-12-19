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
const repoModulePath = local('apps/server/dist/repository/sqlite-repository.js');

const [hasBackup, hasRepo] = await Promise.all([
  fs.access(backupModulePath).then(() => true, () => false),
  fs.access(repoModulePath).then(() => true, () => false),
]);

if (!hasBackup || !hasRepo) {
  console.error('Missing server build outputs. Run "npm run build" first.');
  process.exit(1);
}

const { BackupService } = await import('../apps/server/dist/backup/index.js');
const { SqliteGameRepository } = await import('../apps/server/dist/repository/sqlite-repository.js');

const sqlitePath = local(process.env.DAO_OF_GO_SQLITE_PATH || 'data/dao-of-go.sqlite');
const repo = new SqliteGameRepository(sqlitePath);

try {
  await repo.init();
  const backupService = new BackupService({
    repo,
    allowLocalMirror: process.env.DAO_OF_GO_ALLOW_LOCAL_BACKUP === 'true',
  });
  const result = await backupService.runBackup('manual');
  const status = await backupService.getStatus();

  console.log(
    JSON.stringify(
      {
        ok: true,
        skippedNoChanges: result.skippedNoChanges,
        lfsEnabled: result.lfsEnabled,
        snapshotSha256: result.snapshotSha256,
        commitSha: result.commitSha,
        status,
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error('Backup failed:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await repo.close().catch(() => {});
}
