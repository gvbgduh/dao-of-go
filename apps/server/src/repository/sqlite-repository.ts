import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type { StoredGame } from '@dao-of-go/shared';
import { assertValidGameId, GameRepositoryBase } from './json-file-repository.js';
import { GameNotFoundError } from './types.js';

// DatabaseSync busy waits would block a transaction spanning awaits on another
// connection in this process. Queue that work before acquiring SQLite's lock.
let databaseQueue: Promise<unknown> = Promise.resolve();

function queueDatabaseWork<T>(work: () => T | Promise<T>): Promise<T> {
  const result = databaseQueue.then(work);
  databaseQueue = result.catch(() => {});
  return result;
}

export class SqliteGameRepository extends GameRepositoryBase {
  readonly dbPath: string;
  private database: DatabaseSync | null = null;

  constructor(dbPath: string) {
    super();
    this.dbPath = dbPath === ':memory:' ? dbPath : path.resolve(dbPath);
  }

  async init(): Promise<void> {
    await queueDatabaseWork(() => this.openDatabase());
  }

  private async openDatabase(): Promise<DatabaseSync> {
    if (this.database) return this.database;
    if (this.dbPath !== ':memory:') {
      await fs.mkdir(path.dirname(this.dbPath), { recursive: true });
      // Create private game storage before SQLite opens it and creates sidecars.
      const file = await fs.open(this.dbPath, 'a', 0o600);
      await file.close();
    }
    const database = new DatabaseSync(this.dbPath);
    try {
      database.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        CREATE TABLE IF NOT EXISTS games (
          game_id TEXT PRIMARY KEY,
          payload TEXT NOT NULL
        ) STRICT;
      `);
    } catch (error) {
      database.close();
      throw error;
    }
    this.database = database;
    return database;
  }

  async close(): Promise<void> {
    await queueDatabaseWork(() => {
      this.database?.close();
      this.database = null;
    });
  }

  protected async withGameLock<T>(gameId: string, fn: () => Promise<T>): Promise<T> {
    assertValidGameId(gameId);
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      database.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn();
        database.exec('COMMIT');
        return result;
      } catch (error) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw error;
      }
    });
  }

  override async loadGame(gameId: string): Promise<StoredGame> {
    assertValidGameId(gameId);
    return queueDatabaseWork(async () => {
      await this.openDatabase();
      return this.readGameUnsafe(gameId);
    });
  }

  protected async readGameUnsafe(gameId: string): Promise<StoredGame> {
    const row = this.database!.prepare('SELECT payload FROM games WHERE game_id = ?').get(gameId);
    if (!row) throw new GameNotFoundError(gameId);
    return JSON.parse(String(row.payload)) as StoredGame;
  }

  protected async writeGameUnsafe(game: StoredGame): Promise<void> {
    this.database!.prepare(`
      INSERT INTO games (game_id, payload) VALUES (?, ?)
      ON CONFLICT (game_id) DO UPDATE SET payload = excluded.payload
    `).run(game.gameId, JSON.stringify(game));
  }

  protected async deleteGameUnsafe(gameId: string): Promise<void> {
    const info = this.database!.prepare('DELETE FROM games WHERE game_id = ?').run(gameId);
    if (info.changes === 0) {
      throw new GameNotFoundError(gameId);
    }
  }

  protected async gameExistsUnsafe(gameId: string): Promise<boolean> {
    return this.database!.prepare('SELECT 1 FROM games WHERE game_id = ?').get(gameId) !== undefined;
  }

  protected async listGameIds(): Promise<readonly string[]> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      return database.prepare('SELECT game_id FROM games ORDER BY game_id').all()
        .map((row) => String(row.game_id));
    });
  }

  async importGame(game: StoredGame): Promise<boolean> {
    return this.withGameLock(game.gameId, async () => {
      const exists = await this.gameExistsUnsafe(game.gameId);
      if (!exists) await this.writeGameUnsafe(game);
      if (!isDeepStrictEqual(await this.readGameUnsafe(game.gameId), game)) {
        throw new Error(`SQLite migration found different data for game "${game.gameId}"`);
      }
      return !exists;
    });
  }
}
