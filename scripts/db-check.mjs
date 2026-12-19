import fs from 'node:fs/promises';
import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
for (const dir of new Set([process.cwd(), root])) {
  try {
    loadEnvFile(path.join(dir, '.env.local'));
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

const sqliteDbPath = path.resolve(root, process.env.DAO_OF_GO_SQLITE_PATH || 'data/dao-of-go.sqlite');

let stat;
try {
  stat = await fs.stat(sqliteDbPath);
} catch {
  console.log(
    JSON.stringify(
      {
        ok: false,
        sqliteDbPath,
        error: 'SQLite database file not found',
      },
      null,
      2,
    ),
  );
  process.exit(1);
}

const database = new DatabaseSync(sqliteDbPath, { readOnly: true });
let report;
try {
  database.exec('PRAGMA busy_timeout = 5000;');

  const tableRows = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all();
  const existingTables = new Set(tableRows.map((row) => String(row.name)));

  const checkRows = database.prepare('PRAGMA integrity_check').all();
  const messages = checkRows.map((row) => String(Object.values(row)[0] ?? ''));
  const foreignKeyErrors = database.prepare('PRAGMA foreign_key_check').all().length;

  let schemaVersion = 0;
  if (existingTables.has('schema_migrations')) {
    const versionRow = database
      .prepare('SELECT MAX(version) AS version FROM schema_migrations')
      .get();
    schemaVersion = versionRow?.version != null ? Number(versionRow.version) : 0;
  } else if (existingTables.has('games')) {
    const cols = database.prepare('PRAGMA table_info(games)').all();
    const colNames = new Set(cols.map((c) => String(c.name)));
    if (colNames.has('revision')) schemaVersion = 2;
    else if (colNames.has('payload')) schemaVersion = 1;
  }

  const countIfExists = (table) => {
    if (!existingTables.has(table)) return 0;
    const row = database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get();
    return Number(row.count);
  };

  const counts = {
    games: countIfExists('games'),
    moves: countIfExists('game_moves'),
    turns: countIfExists('game_turns'),
    banterEntries: countIfExists('banter_entries'),
    artifacts: countIfExists('artifacts'),
    artifactHeads: countIfExists('artifact_heads'),
    journalEntries: countIfExists('journal_entries'),
    jobs: countIfExists('jobs'),
    backupRuns: countIfExists('backup_runs'),
  };

  const ok =
    messages.length === 1 &&
    messages[0] === 'ok' &&
    foreignKeyErrors === 0 &&
    schemaVersion >= 1;

  report = {
    ok,
    mode: 'full',
    messages,
    foreignKeyErrors,
    schemaVersion,
    counts,
    dbBytes: stat.size,
    checkedAt: new Date().toISOString(),
  };
} finally {
  database.close();
}

console.log(JSON.stringify(report, null, 2));

if (!report.ok) {
  process.exitCode = 1;
}
