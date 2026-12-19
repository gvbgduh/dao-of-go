import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  applyOwnerLegacyRecommendationBackfill,
  migrateJsonGamesToSqlite,
} from '../apps/server/dist/repository/migrate.js';
import { SqliteGameRepository } from '../apps/server/dist/repository/sqlite-repository.js';

const root = fileURLToPath(new URL('../', import.meta.url));
for (const dir of new Set([process.cwd(), root])) {
  try {
    loadEnvFile(path.join(dir, '.env.local'));
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

const jsonDataDir = path.resolve(root, process.env.DAO_OF_GO_DATA_DIR || 'data/games');
const sqliteDbPath = path.resolve(root, process.env.DAO_OF_GO_SQLITE_PATH || 'data/dao-of-go.sqlite');
const ownerLegacyBackfill = process.argv.includes('--owner-legacy-backfill');

const migration = await migrateJsonGamesToSqlite({
  jsonDataDir,
  sqliteDbPath,
  ...(ownerLegacyBackfill ? { transformGame: applyOwnerLegacyRecommendationBackfill } : {}),
});

const repo = new SqliteGameRepository(sqliteDbPath);
let integrity;
try {
  await repo.init();
  integrity = await repo.checkIntegrity('full');
} finally {
  await repo.close();
}

console.log(
  JSON.stringify(
    {
      jsonDataDir,
      sqliteDbPath,
      ownerLegacyBackfill,
      migration,
      integrity,
    },
    null,
    2,
  ),
);

if (!integrity.ok) {
  process.exitCode = 1;
}
