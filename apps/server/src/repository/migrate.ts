import fs from 'node:fs/promises';
import type { StoredGame, TurnRecommendationTelemetry } from '@dao-of-go/shared';
import { assertValidGameId, JsonFileGameRepository } from './json-file-repository.js';
import { SqliteGameRepository } from './sqlite-repository.js';
import { InvalidGameIdError } from './types.js';

const NO_REC_LEGACY_GAME_ID = 'game_930892e5-ecb5-4232-a31d-5cddb2238c78';

const WITH_REC_LEGACY_GAME_IDS = new Set([
  'game_1645dc6b-7e14-4eec-bece-a845fb4440f7',
  'game_0f846cd8-7785-49c1-b908-c55cb7bd6c47',
  'game_6708b755-9655-48d8-8d10-fa8f5c062854',
  'game_292635bd-966e-49d3-ba62-7d894d066236',
]);

export function applyOwnerLegacyRecommendationBackfill(game: StoredGame): StoredGame {
  if (game.gameId === NO_REC_LEGACY_GAME_ID) {
    const telemetry: TurnRecommendationTelemetry = {
      available: false,
      shownAtCommit: false,
      revealedDuringTurn: false,
      countShown: 0,
      shownCoords: [],
      matchedShownCoord: null,
      moveSource: 'unknown',
      source: 'owner_backfill',
    };
    return {
      ...game,
      turns: game.turns.map((turn) =>
        turn.recommendationTelemetry !== undefined
          ? turn
          : {
              ...turn,
              recommendationTelemetry: telemetry,
            },
      ),
    };
  }

  if (WITH_REC_LEGACY_GAME_IDS.has(game.gameId)) {
    const maxCount = Math.max(0, game.settings.recommendationCount ?? 5);
    return {
      ...game,
      turns: game.turns.map((turn, index) => {
        if (turn.recommendationTelemetry !== undefined) {
          return turn;
        }
        const prevRec = index > 0 ? (game.turns[index - 1]?.recommendedNextMoves ?? []) : [];
        const count = Math.min(prevRec.length, maxCount);
        const shownCoords = prevRec
          .slice(0, count)
          .map((move) => move.gtpCoord.trim().toUpperCase());
        if (shownCoords.length === 0) {
          return turn;
        }
        const telemetry: TurnRecommendationTelemetry = {
          available: true,
          shownAtCommit: true,
          revealedDuringTurn: true,
          countShown: shownCoords.length,
          shownCoords,
          matchedShownCoord: shownCoords.includes(turn.playerMoveGtp.trim().toUpperCase()),
          moveSource: 'unknown',
          source: 'owner_backfill',
        };
        return {
          ...turn,
          recommendationTelemetry: telemetry,
        };
      }),
    };
  }

  return game;
}

export async function migrateJsonGamesToSqlite(input: {
  readonly jsonDataDir: string;
  readonly sqliteDbPath: string;
  readonly transformGame?: (game: StoredGame) => StoredGame;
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
      const persisted = await source.readPersistedGame(gameId);
      const game = input.transformGame ? input.transformGame(persisted) : persisted;
      if (await destination.importGame(game)) migrated++;
      else skipped++;
    }
  } finally {
    await destination.close();
  }
  return { migrated, skipped, total: migrated + skipped };
}
