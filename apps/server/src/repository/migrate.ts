import fs from 'node:fs/promises';
import { assertValidGameId, JsonFileGameRepository } from './json-file-repository.js';
import { SqliteGameRepository } from './sqlite-repository.js';
import { InvalidGameIdError } from './types.js';

export async function migrateJsonGamesToSqlite(input: {
  readonly jsonDataDir: string;
  readonly sqliteDbPath: string;
}): Promise<{ migrated: number; skipped: number; total: number }> {
  const source = new JsonFileGameRepository(input.jsonDataDir);
  const destination = new SqliteGameRepository(input.sqliteDbPath);
  const entries = await fs.readdir(source.dataDir, { withFileTypes: true });
  let migrated = 0;
  let skipped = 0;
  try {
    await destination.init();
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const gameId = entry.name.slice(0, -'.json'.length);
      try {
        assertValidGameId(gameId);
      } catch (error) {
        if (error instanceof InvalidGameIdError) continue;
        throw error;
      }
      if (await destination.importGame(await source.readPersistedGame(gameId))) migrated++;
      else skipped++;
    }
  } finally {
    await destination.close();
  }
  return { migrated, skipped, total: migrated + skipped };
}
