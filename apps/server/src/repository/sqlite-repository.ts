import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type {
  AiMood,
  AiProviderId,
  AlternativeMove,
  ArtifactCategory,
  ArtifactHeadRecord,
  ArtifactRecord,
  BackupRunRecord,
  BackgroundJobRecord,
  BanterEntry,
  BoardVertex,
  CandidateMove,
  ChineseAreaScoreBreakdown,
  CoachingFrequency,
  DbIntegrityReport,
  EngineMode,
  FlowId,
  GameListSummary,
  GamePhase,
  GameSettings,
  HumanSLProfile,
  JobStatus,
  JournalEntryRecord,
  OpponentMode,
  PlayedMove,
  ProceduralPersona,
  RecommendationMoveSource,
  RecommendationTelemetrySource,
  RemarkStyle,
  RevisionCheckpoint,
  RulesConfig,
  RulesetPreset,
  StoneColor,
  StoredGame,
  TerminalReason,
  ThemeMode,
  TurnAssessment,
  TurnCandidateSelectionTelemetry,
  TurnPhase,
  TurnRecommendationTelemetry,
  TurnRecord,
  UndoneBranchRecord,
  UndoneMoveSummary,
  UndoneTurnSummary,
} from '@dao-of-go/shared';
import { GoGameSession } from '@dao-of-go/go-core';
import { exportGameToSgf } from '@dao-of-go/go-core/sgf';
import {
  SQLITE_CONNECTION_PRAGMAS,
  SQLITE_SCHEMA_VERSION,
  SQLITE_V2_SCHEMA_SQL,
} from './sqlite-schema.js';
import {
  type AppendAskBanterInput,
  type AppendAskBanterResult,
  type CommitEngineTurnInput,
  type CompleteTurnNarrationInput,
  type CompleteTurnNarrationResult,
  type CreateGameInput,
  type CreateOrResumeTurnInput,
  type CreateOrResumeTurnResult,
  GameNotFoundError,
  IdempotencyMismatchError,
  InvalidGameIdError,
  InvalidTurnStateError,
  RevisionConflictError,
  SupersededAttemptError,
  type UndoToMoveCountInput,
  type UndoToRevisionInput,
  type UpdateScoringInput,
  type UpdateSettingsInput,
} from './types.js';

const VALID_GAME_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export function assertValidGameId(gameId: string): void {
  if (!VALID_GAME_ID_PATTERN.test(gameId)) {
    throw new InvalidGameIdError(gameId);
  }
}

function appendCheckpoint(
  existing: readonly RevisionCheckpoint[],
  gameRevision: number,
  moveCount: number,
  phase: GamePhase,
): readonly RevisionCheckpoint[] {
  return [...existing, { gameRevision, moveCount, phase }];
}

// DatabaseSync busy waits would block a transaction spanning awaits on another
// connection in this process. Queue that work before acquiring SQLite's lock.
let databaseQueue: Promise<unknown> = Promise.resolve();

function queueDatabaseWork<T>(work: () => T | Promise<T>): Promise<T> {
  const result = databaseQueue.then(work);
  databaseQueue = result.catch(() => {});
  return result;
}

const OPTIONAL_SETTINGS_KEYS = [
  'rulesetPreset',
  'proceduralPersona',
  'opponentMode',
  'playerColor',
  'remarkStyle',
  'recommendationCount',
] as const;

const KNOWN_SETTINGS_KEYS = new Set<string>([
  'flow',
  'engineMode',
  'personaId',
  'humanSLProfile',
  'explicitRankOverride',
  'theme',
  'spoilerSettings',
  'aiConfig',
  'coachingFrequency',
  ...OPTIONAL_SETTINGS_KEYS,
]);

const KNOWN_AI_CONFIG_KEYS = new Set(['providerId', 'model', 'thinkingLevel']);
const KNOWN_SPOILER_KEYS = new Set(['spoilersEnabled']);

interface SettingsExtraPayload {
  presentOptionalKeys?: string[];
  proceduralPersona?: ProceduralPersona | null;
  extraFields?: Record<string, unknown>;
  __aiConfigExtra?: Record<string, unknown>;
  __spoilerExtra?: Record<string, unknown>;
  __hasEmptyUndoneBranches?: boolean;
}

function pickExtraFields(
  obj: object,
  knownKeys: ReadonlySet<string>,
): Record<string, unknown> {
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (!knownKeys.has(key) && value !== undefined) {
      extra[key] = value;
    }
  }
  return extra;
}

function serializeSettingsExtra(settings: GameSettings, hasEmptyUndoneBranches = false): string {
  const presentOptionalKeys: string[] = [];
  for (const key of OPTIONAL_SETTINGS_KEYS) {
    if (Object.prototype.hasOwnProperty.call(settings, key) && settings[key] !== undefined) {
      presentOptionalKeys.push(key);
    }
  }
  const extraFields = pickExtraFields(settings, KNOWN_SETTINGS_KEYS);
  const aiConfigExtra = pickExtraFields(settings.aiConfig, KNOWN_AI_CONFIG_KEYS);
  const spoilerExtra = pickExtraFields(settings.spoilerSettings, KNOWN_SPOILER_KEYS);
  const payload: SettingsExtraPayload = {
    presentOptionalKeys,
    ...(presentOptionalKeys.includes('proceduralPersona')
      ? { proceduralPersona: settings.proceduralPersona ?? null }
      : {}),
    ...(Object.keys(extraFields).length > 0 ? { extraFields } : {}),
    ...(Object.keys(aiConfigExtra).length > 0 ? { __aiConfigExtra: aiConfigExtra } : {}),
    ...(Object.keys(spoilerExtra).length > 0 ? { __spoilerExtra: spoilerExtra } : {}),
    ...(hasEmptyUndoneBranches ? { __hasEmptyUndoneBranches: true } : {}),
  };
  return JSON.stringify(payload);
}

function normalizeLegacyStoredGame(game: StoredGame): StoredGame {
  if ((game.settings?.remarkStyle as string | undefined) === 'off') {
    return {
      ...game,
      settings: {
        ...game.settings,
        coachingFrequency: 'off',
        remarkStyle: 'standard',
      },
    };
  }
  return game;
}

function serializeAssessmentDetail(
  assessment: TurnAssessment | null,
  gameRules: RulesConfig,
): string | null {
  if (!assessment) return null;
  if (isDeepStrictEqual(assessment.rules, gameRules)) {
    const { rules: _omittedRules, ...rest } = assessment;
    return JSON.stringify(rest);
  }
  return JSON.stringify(assessment);
}

function deserializeAssessmentDetail(
  detailJson: string | null,
  gameRules: RulesConfig,
): TurnAssessment | null {
  if (detailJson === null) return null;
  const parsed = JSON.parse(detailJson) as Partial<TurnAssessment>;
  return {
    ...parsed,
    rules: parsed.rules ?? structuredClone(gameRules),
  } as TurnAssessment;
}

export class ArtifactConcurrencyError extends Error {
  readonly category: ArtifactCategory;
  readonly scopeKey: string;
  constructor(category: ArtifactCategory, scopeKey: string, message: string) {
    super(message);
    this.name = 'ArtifactConcurrencyError';
    this.category = category;
    this.scopeKey = scopeKey;
  }
}

export class FencedCommitStaleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FencedCommitStaleError';
  }
}

export interface ArtifactDependencyInput {
  readonly sourceGameId: string;
  readonly sourceGameRev: number;
  readonly sourceArtifactId?: string | null;
}

export interface PublishArtifactInput {
  readonly artifactId?: string;
  readonly category: ArtifactCategory;
  readonly scopeKey: string;
  readonly gameId?: string | null;
  readonly gameRev?: number | null;
  readonly confidence?: number | null;
  readonly coverage?: string | null;
  readonly modelMeta?: string | null;
  readonly theme?: ThemeMode;
  readonly spoilerEligible?: boolean;
  readonly summary?: string;
  readonly payload: string;
  readonly dependencies?: readonly ArtifactDependencyInput[];
  readonly createdAt?: string;
  readonly expectedHeadVersion?: number | null;
}

export interface CommitFencedArtifactsInput {
  readonly jobId: string;
  readonly leaseToken: string;
  readonly nowIso?: string;
  readonly expectedGame?: {
    readonly gameId: string;
    readonly expectedRev: number;
    readonly requiredPhase: GamePhase;
  };
  readonly artifacts: readonly PublishArtifactInput[];
}

export interface ArtifactDependencyRecord {
  readonly artifactId: string;
  readonly sourceGameId: string;
  readonly sourceGameRev: number;
  readonly sourceArtifactId: string | null;
}

export interface ListArtifactHeadsFilter {
  readonly category?: ArtifactCategory;
  readonly scopePrefix?: string;
}

export interface SearchArtifactsFtsOptions {
  readonly category?: ArtifactCategory;
  readonly scopeKey?: string;
  readonly scopeKeyPrefix?: string;
  readonly spoilerEligible?: boolean;
  readonly theme?: ThemeMode;
  readonly headsOnly?: boolean;
  readonly limit?: number;
}

export interface ListJobsFilter {
  readonly status?: JobStatus;
  readonly gameId?: string;
  readonly kind?: string;
  readonly limit?: number;
}

export interface UpsertJournalEntryInput {
  readonly entryId: string;
  readonly gameId: string | null;
  readonly moveNo: number | null;
  readonly sourceArtifactId: string | null;
  readonly conceptTags: readonly string[];
  readonly boardSnapshot: string | null;
  readonly relevantDialogue: string | null;
  readonly playerNote: string;
  readonly mentorReflection: string | null;
  readonly confirmedByPlayer: boolean;
  readonly theme: ThemeMode;
  readonly spoilerEligible: boolean;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface PatchJournalEntryInput {
  readonly conceptTags?: readonly string[];
  readonly playerNote?: string;
  readonly mentorReflection?: string | null;
  readonly confirmedByPlayer?: boolean;
  readonly updatedAt?: string;
}

export interface RequeueJobOptions {
  readonly expectedGameRev?: number | null;
  readonly expectedStatuses?: readonly JobStatus[];
}

export interface ListJournalEntriesFilter {
  readonly gameId?: string;
  readonly theme?: ThemeMode;
  readonly spoilerEligible?: boolean;
  readonly confirmedOnly?: boolean;
  readonly limit?: number;
}

export interface EnqueueJobInput {
  readonly jobId?: string;
  readonly idempotencyKey: string;
  readonly kind: string;
  readonly gameId?: string | null;
  readonly gameRev?: number | null;
  readonly maxAttempts?: number;
  readonly runAfter?: string;
  readonly payload?: string;
}

export interface EnqueueJobResult {
  readonly job: BackgroundJobRecord;
  readonly created: boolean;
}

export interface LeaseNextJobOptions {
  readonly kinds?: readonly string[];
  readonly leaseDurationMs?: number;
  readonly nowIso?: string;
}

export interface LeasedBackgroundJobRecord extends BackgroundJobRecord {
  readonly leaseToken: string;
}

export interface CompleteJobOptions {
  readonly leaseToken?: string;
  readonly nowIso?: string;
}

export interface FailJobOptions {
  readonly retryDelayMs?: number;
  readonly nowIso?: string;
  readonly nextRunAfterIso?: string;
  readonly leaseToken?: string;
}

export interface CreateBackupRunInput {
  readonly runId: string;
  readonly trigger: string;
  readonly startedAt: string;
}

export interface FinishBackupRunInput {
  readonly runId: string;
  readonly status: 'completed' | 'failed';
  readonly finishedAt: string;
  readonly snapshotSha256: string | null;
  readonly integrityOk: boolean;
  readonly gamesCount: number;
  readonly turnsCount: number;
  readonly artifactsCount: number;
  readonly journalCount: number;
  readonly dbBytes: number | null;
  readonly changeGeneration?: number;
  readonly commitSha: string | null;
  readonly error: string | null;
}

function mapArtifactRow(row: Record<string, unknown>): ArtifactRecord {
  return {
    artifactId: String(row.artifact_id),
    category: String(row.category) as ArtifactCategory,
    scopeKey: String(row.scope_key),
    version: Number(row.version),
    parentVersion: row.parent_version !== null ? Number(row.parent_version) : null,
    gameId: row.game_id !== null ? String(row.game_id) : null,
    gameRev: row.game_rev !== null ? Number(row.game_rev) : null,
    confidence: row.confidence !== null ? Number(row.confidence) : null,
    coverage: row.coverage !== null ? String(row.coverage) : null,
    modelMeta: row.model_meta !== null ? String(row.model_meta) : null,
    theme: String(row.theme) as ThemeMode,
    spoilerEligible: Boolean(row.spoiler_eligible),
    summary: String(row.summary),
    payload: String(row.payload),
    createdAt: String(row.created_at),
  };
}

function mapArtifactHeadRow(row: Record<string, unknown>): ArtifactHeadRecord {
  return {
    category: String(row.category) as ArtifactCategory,
    scopeKey: String(row.scope_key),
    artifactId: String(row.artifact_id),
    version: Number(row.version),
    updatedAt: String(row.updated_at),
  };
}

function mapJournalEntryRow(row: Record<string, unknown>): JournalEntryRecord {
  return {
    entryId: String(row.entry_id),
    gameId: row.game_id !== null ? String(row.game_id) : null,
    moveNo: row.move_no !== null ? Number(row.move_no) : null,
    sourceArtifactId: row.source_artifact_id !== null ? String(row.source_artifact_id) : null,
    conceptTags: JSON.parse(String(row.concept_tags)) as readonly string[],
    boardSnapshot: row.board_snapshot !== null ? String(row.board_snapshot) : null,
    relevantDialogue: row.relevant_dialogue !== null ? String(row.relevant_dialogue) : null,
    playerNote: String(row.player_note),
    mentorReflection: row.mentor_reflection !== null ? String(row.mentor_reflection) : null,
    confirmedByPlayer: Boolean(row.confirmed_by_player),
    theme: String(row.theme) as ThemeMode,
    spoilerEligible: Boolean(row.spoiler_eligible),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapJobRow(row: Record<string, unknown>): BackgroundJobRecord {
  return {
    jobId: String(row.job_id),
    idempotencyKey: String(row.idempotency_key),
    kind: String(row.kind),
    gameId: row.game_id !== null ? String(row.game_id) : null,
    gameRev: row.game_rev !== null ? Number(row.game_rev) : null,
    status: String(row.status) as JobStatus,
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
    runAfter: String(row.run_after),
    leaseUntil: row.lease_until !== null ? String(row.lease_until) : null,
    error: row.error !== null ? String(row.error) : null,
    payload: String(row.payload),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export type SqliteBackupRunRecord = BackupRunRecord & {
  readonly changeGeneration: number;
};

function mapBackupRunRow(row: Record<string, unknown>): SqliteBackupRunRecord {
  return {
    runId: String(row.run_id),
    trigger: String(row.trigger),
    status: String(row.status) as BackupRunRecord['status'],
    startedAt: String(row.started_at),
    finishedAt: row.finished_at !== null ? String(row.finished_at) : null,
    snapshotSha256: row.snapshot_sha256 !== null ? String(row.snapshot_sha256) : null,
    integrityOk: Boolean(row.integrity_ok),
    gamesCount: Number(row.games_count),
    turnsCount: Number(row.turns_count),
    artifactsCount: Number(row.artifacts_count),
    journalCount: Number(row.journal_count),
    dbBytes: row.db_bytes !== null ? Number(row.db_bytes) : null,
    changeGeneration:
      row.change_generation !== undefined && row.change_generation !== null
        ? Number(row.change_generation)
        : 0,
    commitSha: row.commit_sha !== null ? String(row.commit_sha) : null,
    error: row.error !== null ? String(row.error) : null,
  } as SqliteBackupRunRecord;
}

export class SqliteGameRepository {
  readonly dbPath: string;
  private database: DatabaseSync | null = null;

  constructor(dbPath: string) {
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
      database.exec(SQLITE_CONNECTION_PRAGMAS);

      database.exec('BEGIN IMMEDIATE');
      try {
        const hasGamesTable =
          database
            .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'games'")
            .get() !== undefined;
        const gamesColumns = hasGamesTable
          ? (database.prepare('PRAGMA table_info(games)').all() as Array<{ name: unknown }>)
          : [];
        const isLegacyV1 =
          hasGamesTable && !gamesColumns.some((column) => String(column.name) === 'revision');

        if (isLegacyV1) {
          database.exec('ALTER TABLE games RENAME TO games_legacy_v1;');
          database.exec(SQLITE_V2_SCHEMA_SQL);
          const legacyRows = database
            .prepare('SELECT game_id, payload FROM games_legacy_v1 ORDER BY game_id')
            .all() as Array<{ game_id: unknown; payload: unknown }>;
          for (const legacyRow of legacyRows) {
            const game = normalizeLegacyStoredGame(
              JSON.parse(String(legacyRow.payload)) as StoredGame,
            );
            this.writeGameWithDb(database, game);
            const verified = this.readGameWithDb(database, game.gameId);
            if (!isDeepStrictEqual(verified, game)) {
              throw new Error(
                `Legacy SQLite v1->v2 migration verification failed for game "${game.gameId}"`,
              );
            }
          }
          database.exec('DROP TABLE games_legacy_v1;');
        } else {
          database.exec(SQLITE_V2_SCHEMA_SQL);
          const jobCols = database.prepare('PRAGMA table_info(jobs)').all() as Array<{ name: unknown }>;
          if (!jobCols.some((c) => String(c.name) === 'lease_token')) {
            database.exec('ALTER TABLE jobs ADD COLUMN lease_token TEXT;');
          }
          const runCols = database
            .prepare('PRAGMA table_info(backup_runs)')
            .all() as Array<{ name: unknown }>;
          if (!runCols.some((c) => String(c.name) === 'change_generation')) {
            database.exec(
              'ALTER TABLE backup_runs ADD COLUMN change_generation INTEGER NOT NULL DEFAULT 0;',
            );
          }
          const turnCols = database
            .prepare('PRAGMA table_info(game_turns)')
            .all() as Array<{ name: unknown }>;
          if (!turnCols.some((c) => String(c.name) === 'candidate_selection_telemetry_json')) {
            database.exec(
              'ALTER TABLE game_turns ADD COLUMN candidate_selection_telemetry_json TEXT;',
            );
          }
          database.exec(`
            CREATE TABLE IF NOT EXISTS undo_events (
              game_id TEXT NOT NULL REFERENCES games(game_id) ON DELETE CASCADE,
              undo_id TEXT NOT NULL,
              seq INTEGER NOT NULL,
              from_revision INTEGER NOT NULL,
              to_revision INTEGER NOT NULL,
              from_move_count INTEGER NOT NULL,
              to_move_count INTEGER NOT NULL,
              undone_move_count INTEGER NOT NULL,
              undone_turn_count INTEGER NOT NULL,
              undone_banter_count INTEGER NOT NULL,
              undone_moves_json TEXT NOT NULL DEFAULT '[]',
              undone_turns_json TEXT NOT NULL DEFAULT '[]',
              undone_banter_json TEXT NOT NULL DEFAULT '[]',
              undone_at TEXT NOT NULL,
              PRIMARY KEY(game_id, undo_id)
            ) STRICT;
            CREATE INDEX IF NOT EXISTS idx_undo_events_game_seq
              ON undo_events(game_id, seq);
          `);
        }
        database
          .prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)')
          .run(SQLITE_SCHEMA_VERSION, new Date().toISOString());
        database.exec('COMMIT');
      } catch (error) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw error;
      }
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

  private async withGameLock<T>(gameId: string, fn: () => Promise<T>): Promise<T> {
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

  async deleteGame(gameId: string): Promise<void> {
    await this.withGameLock(gameId, async () => {
      await this.deleteGameUnsafe(gameId);
    });
  }

  async createGame(input: CreateGameInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      if (await this.gameExistsUnsafe(input.gameId)) {
        throw new Error(`Game "${input.gameId}" already exists`);
      }

      const now = new Date().toISOString();
      const initialMoves = input.initialMoves ? [...input.initialMoves] : [];
      const initialBanterHistory = input.initialBanterHistory ? [...input.initialBanterHistory] : [];
      const game: StoredGame = {
        schemaVersion: 1,
        gameId: input.gameId,
        gameRevision: 1,
        phase: 'playing',
        rules: input.rules,
        moves: initialMoves,
        settings: input.settings,
        turns: [],
        banterHistory: initialBanterHistory,
        deadStoneVertices: [],
        finalScore: null,
        revisionCheckpoints: [{ gameRevision: 1, moveCount: initialMoves.length, phase: 'playing' }],
        latestEventId: 0,
        createdAt: now,
        updatedAt: now,
      };
      await this.writeGameUnsafe(game);
      return structuredClone(game);
    });
  }

  async loadGame(gameId: string): Promise<StoredGame> {
    assertValidGameId(gameId);
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      database.exec('BEGIN');
      try {
        const game = this.readGameWithDb(database, gameId);
        database.exec('COMMIT');
        return game;
      } catch (error) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw error;
      }
    });
  }

  async saveGame(
    game: StoredGame,
    expectedGameRevision: number,
    options?: { readonly preserveUpdatedAt?: boolean },
  ): Promise<StoredGame> {
    return this.withGameLock(game.gameId, async () => {
      const current = await this.readGameUnsafe(game.gameId);
      if (current.gameRevision !== expectedGameRevision) {
        throw new RevisionConflictError(expectedGameRevision, current.gameRevision);
      }
      const nextRevision = current.gameRevision + 1;
      const next: StoredGame = {
        ...game,
        gameId: current.gameId,
        gameRevision: nextRevision,
        latestEventId: Math.max(game.latestEventId, current.latestEventId),
        revisionCheckpoints: appendCheckpoint(
          current.revisionCheckpoints,
          nextRevision,
          game.moves.length,
          game.phase,
        ),
        updatedAt:
          options?.preserveUpdatedAt && game.updatedAt
            ? game.updatedAt
            : new Date().toISOString(),
      };
      await this.writeGameUnsafe(next);
      return structuredClone(next);
    });
  }

  async createOrResumeTurn(input: CreateOrResumeTurnInput): Promise<CreateOrResumeTurnResult> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      const existingIdx = game.turns.findIndex((t) => t.requestId === input.requestId);
      if (existingIdx >= 0) {
        const existing = game.turns[existingIdx]!;
        const samePayload =
          existing.playerColor === input.playerColor &&
          existing.playerMoveGtp === input.playerMove.gtpCoord &&
          existing.playerMoveSgf === input.playerMove.sgfCoord &&
          existing.playerCapturedCount === input.playerMove.capturedCount &&
          existing.playerMessage === input.playerMessage &&
          (input.recommendationTelemetry === undefined ||
            existing.recommendationTelemetry === undefined ||
            isDeepStrictEqual(existing.recommendationTelemetry, input.recommendationTelemetry));
        if (!samePayload) {
          throw new IdempotencyMismatchError(input.requestId);
        }
        if (
          input.expectedGameRevision !== existing.preTurnGameRevision &&
          input.expectedGameRevision !== game.gameRevision
        ) {
          throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
        }

        // If still in engine_pending and caller supplies a new attemptId, fence prior attempt by updating attemptId.
        if (existing.phase === 'engine_pending' && existing.attemptId !== input.attemptId) {
          const updatedTurn: TurnRecord = {
            ...existing,
            attemptId: input.attemptId,
            updatedAt: new Date().toISOString(),
          };
          const nextTurns = game.turns.slice();
          nextTurns[existingIdx] = updatedTurn;
          const updatedGame: StoredGame = {
            ...game,
            turns: nextTurns,
            updatedAt: updatedTurn.updatedAt,
          };
          await this.writeGameUnsafe(updatedGame);
          return {
            game: structuredClone(updatedGame),
            turn: structuredClone(updatedTurn),
            idempotentHit: true,
          };
        }

        return {
          game: structuredClone(game),
          turn: structuredClone(existing),
          idempotentHit: true,
        };
      }

      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      if (game.phase !== 'playing') {
        throw new InvalidTurnStateError(`Cannot start turn while game phase is "${game.phase}"`);
      }
      const activePending = game.turns.find(
        (t) => t.phase === 'engine_pending' || t.phase === 'narration_pending',
      );
      if (activePending) {
        throw new InvalidTurnStateError(
          `Turn ${activePending.turnId} is still in "${activePending.phase}"`,
        );
      }

      const now = new Date().toISOString();
      const nextRevision = game.gameRevision + 1;
      const nextMoves = [...game.moves, input.playerMove];
      const turn: TurnRecord = {
        turnId: `turn_${crypto.randomUUID()}`,
        turnNumber: game.turns.length + 1,
        requestId: input.requestId,
        attemptId: input.attemptId,
        preTurnGameRevision: game.gameRevision,
        gameRevision: nextRevision,
        phase: 'engine_pending',
        playerColor: input.playerColor,
        playerMoveNumber: input.playerMove.moveNumber,
        playerMoveGtp: input.playerMove.gtpCoord,
        playerMoveSgf: input.playerMove.sgfCoord,
        playerCapturedCount: input.playerMove.capturedCount,
        playerMessage: input.playerMessage,
        playerAssessment: null,
        ...(input.recommendationTelemetry !== undefined
          ? { recommendationTelemetry: input.recommendationTelemetry }
          : {}),
        aiColor: null,
        aiMoveNumber: null,
        aiMoveGtp: null,
        aiMoveSgf: null,
        aiCapturedCount: 0,
        aiAssessment: null,
        candidateShortlist: [],
        selectedCandidateId: null,
        aiMessage: null,
        aiMood: null,
        aiCoaching: null,
        createdAt: now,
        updatedAt: now,
      };

      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        phase: input.nextPhaseAfterPlayer,
        moves: nextMoves,
        turns: [...game.turns, turn],
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          nextMoves.length,
          input.nextPhaseAfterPlayer,
        ),
        updatedAt: now,
      };
      await this.writeGameUnsafe(updated);
      return {
        game: structuredClone(updated),
        turn: structuredClone(turn),
        idempotentHit: false,
      };
    });
  }

  async commitEngineTurnResult(input: CommitEngineTurnInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      const turnIdx = game.turns.findIndex((t) => t.turnId === input.turnId);
      if (turnIdx < 0) {
        throw new InvalidTurnStateError(`Turn "${input.turnId}" not found`);
      }
      const turn = game.turns[turnIdx]!;

      if (turn.attemptId !== input.attemptId) {
        throw new SupersededAttemptError(turn.attemptId, input.attemptId);
      }

      if (turn.phase === 'narration_pending' || turn.phase === 'complete') {
        return structuredClone(game);
      }
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      if (turn.phase !== 'engine_pending') {
        throw new InvalidTurnStateError(
          `Expected turn "${turn.turnId}" in engine_pending, got "${turn.phase}"`,
        );
      }

      const now = new Date().toISOString();
      const nextRevision = game.gameRevision + 1;
      const updatedTurn: TurnRecord = {
        ...turn,
        gameRevision: nextRevision,
        phase: 'narration_pending',
        playerAssessment: input.playerAssessment,
        aiColor: input.aiColor,
        aiMoveNumber: input.aiMove ? input.aiMove.moveNumber : null,
        aiMoveGtp: input.aiMove?.gtpCoord ?? null,
        aiMoveSgf: input.aiMove?.sgfCoord ?? null,
        aiCapturedCount: input.aiMove?.capturedCount ?? 0,
        aiAssessment: input.aiAssessment,
        ...(input.recommendedNextMoves ? { recommendedNextMoves: input.recommendedNextMoves } : {}),
        ...(input.candidateSelectionTelemetry ? { candidateSelectionTelemetry: input.candidateSelectionTelemetry } : {}),
        candidateShortlist: input.candidateShortlist,
        updatedAt: now,
      };

      const nextTurns = game.turns.slice();
      nextTurns[turnIdx] = updatedTurn;
      const nextMoves = input.aiMove ? [...game.moves, input.aiMove] : game.moves;

      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        phase: input.nextPhaseAfterAi,
        moves: nextMoves,
        turns: nextTurns,
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          nextMoves.length,
          input.nextPhaseAfterAi,
        ),
        updatedAt: now,
      };
      await this.writeGameUnsafe(updated);
      return structuredClone(updated);
    });
  }

  async completeTurnNarration(input: CompleteTurnNarrationInput): Promise<CompleteTurnNarrationResult> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      const turnIdx = game.turns.findIndex((t) => t.turnId === input.turnId);
      if (turnIdx < 0) {
        throw new InvalidTurnStateError(`Turn "${input.turnId}" not found`);
      }
      const turn = game.turns[turnIdx]!;

      if (turn.attemptId !== input.attemptId) {
        throw new SupersededAttemptError(turn.attemptId, input.attemptId);
      }

      if (turn.phase === 'complete') {
        return {
          game: structuredClone(game),
          committed: false,
        };
      }
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      if (turn.phase !== 'narration_pending') {
        throw new InvalidTurnStateError(
          `Expected turn "${turn.turnId}" in narration_pending, got "${turn.phase}"`,
        );
      }

      const now = new Date().toISOString();
      const nextRevision = game.gameRevision + 1;
      const updatedTurn: TurnRecord = {
        ...turn,
        gameRevision: nextRevision,
        phase: 'complete',
        selectedCandidateId: input.selectedCandidateId,
        aiMessage: input.aiMessage,
        aiMood: input.aiMood,
        aiCoaching: input.aiCoaching,
        ...(input.fallbackUsed !== undefined ? { fallbackUsed: input.fallbackUsed } : {}),
        ...(input.fallbackReason !== undefined ? { fallbackReason: input.fallbackReason } : {}),
        updatedAt: now,
      };

      const nextTurns = game.turns.slice();
      nextTurns[turnIdx] = updatedTurn;

      const entryTheme = input.theme ?? game.settings.theme;
      const entryPersonaId = input.personaId ?? game.settings.personaId;

      const newBanter: BanterEntry[] = [];
      if (turn.playerMessage) {
        newBanter.push({
          entryId: `banter_${crypto.randomUUID()}`,
          turnNumber: turn.turnNumber,
          turnId: turn.turnId,
          gameRevision: nextRevision,
          speakerRole: 'player',
          speakerName: input.playerSpeakerName,
          message: turn.playerMessage,
          theme: entryTheme,
          personaId: entryPersonaId,
          containsReminiscenceLore: input.playerContainsReminiscenceLore ?? false,
          createdAt: now,
        });
      }
      if (input.aiMessage !== null && input.aiMessage.trim().length > 0) {
        newBanter.push({
          entryId: `banter_${crypto.randomUUID()}`,
          turnNumber: turn.turnNumber,
          turnId: turn.turnId,
          gameRevision: nextRevision,
          speakerRole: 'ai',
          speakerName: input.speakerName,
          message: input.aiMessage,
          ...(input.aiMood ? { mood: input.aiMood } : {}),
          coaching: input.aiCoaching,
          theme: entryTheme,
          personaId: entryPersonaId,
          containsReminiscenceLore: input.containsReminiscenceLore,
          providerId: input.providerId,
          model: input.model,
          ...(input.fallbackUsed !== undefined ? { fallbackUsed: input.fallbackUsed } : {}),
          ...(input.fallbackReason !== undefined ? { fallbackReason: input.fallbackReason } : {}),
          createdAt: now,
        });
      }

      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        turns: nextTurns,
        banterHistory: [...game.banterHistory, ...newBanter],
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          game.moves.length,
          game.phase,
        ),
        updatedAt: now,
      };
      await this.writeGameUnsafe(updated);
      return {
        game: structuredClone(updated),
        committed: true,
      };
    });
  }

  async appendAskBanter(input: AppendAskBanterInput): Promise<AppendAskBanterResult> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      const askTurnId = `ask_${input.requestId}`;
      const existingPlayerEntry = game.banterHistory.find(
        (b) => b.turnId === askTurnId && b.speakerRole === 'player',
      );
      if (existingPlayerEntry) {
        if (existingPlayerEntry.message !== input.playerQuestion) {
          throw new IdempotencyMismatchError(input.requestId);
        }
        return { game: structuredClone(game), committed: false };
      }
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }

      const now = new Date().toISOString();
      const nextRevision = game.gameRevision + 1;
      const turnNumber = game.turns.length;
      const entryTheme = input.theme ?? game.settings.theme;
      const entryPersonaId = input.personaId ?? game.settings.personaId;
      const playerContainsLore =
        input.playerContainsReminiscenceLore ?? input.containsReminiscenceLore;

      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        banterHistory: [
          ...game.banterHistory,
          {
            entryId: `banter_${crypto.randomUUID()}`,
            turnNumber,
            turnId: askTurnId,
            gameRevision: nextRevision,
            speakerRole: 'player',
            speakerName: input.playerSpeakerName,
            message: input.playerQuestion,
            theme: entryTheme,
            personaId: entryPersonaId,
            containsReminiscenceLore: playerContainsLore,
            createdAt: now,
          },
          {
            entryId: `banter_${crypto.randomUUID()}`,
            turnNumber,
            turnId: askTurnId,
            gameRevision: nextRevision,
            speakerRole: 'ai',
            speakerName: input.aiSpeakerName,
            message: input.aiMessage,
            mood: input.aiMood,
            coaching: input.aiCoaching,
            theme: entryTheme,
            personaId: entryPersonaId,
            containsReminiscenceLore: input.containsReminiscenceLore,
            providerId: input.providerId,
            model: input.model,
            ...(input.fallbackUsed !== undefined ? { fallbackUsed: input.fallbackUsed } : {}),
            ...(input.fallbackReason !== undefined ? { fallbackReason: input.fallbackReason } : {}),
            createdAt: now,
          },
        ],
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          game.moves.length,
          game.phase,
        ),
        updatedAt: now,
      };
      await this.writeGameUnsafe(updated);
      return { game: structuredClone(updated), committed: true };
    });
  }

  private buildUndoState(
    game: StoredGame,
    targetMoveCount: number,
    targetPhase: GamePhase,
    maxKeptRevision: number | null,
  ): StoredGame {
    const keptMoves = game.moves.slice(0, targetMoveCount);
    const replayed = GoGameSession.replayFromPrefix(game.rules, keptMoves, {
      targetPhase,
    });

    const isHumanLocal = game.settings.opponentMode === 'human_local';

    // Preserve exact move-to-turn ownership even under partial takebacks (AI undone, player move kept).
    const keptTurns: TurnRecord[] = [];
    for (const turn of game.turns) {
      if (turn.playerMoveNumber > targetMoveCount) {
        break;
      }
      if (isHumanLocal || (turn.aiMoveNumber !== null && turn.aiMoveNumber <= targetMoveCount)) {
        keptTurns.push(turn);
      } else {
        // Player move retained while AI move was undone: strip AI move, recommendations, selection telemetry & narration cleanly.
        const {
          candidateSelectionTelemetry: _droppedSel,
          recommendedNextMoves: _droppedRecs,
          ...keptTurnRest
        } = turn;
        keptTurns.push({
          ...keptTurnRest,
          aiColor: null,
          aiMoveNumber: null,
          aiMoveGtp: null,
          aiMoveSgf: null,
          aiCapturedCount: 0,
          aiAssessment: null,
          candidateShortlist: [],
          selectedCandidateId: null,
          aiMessage: null,
          aiMood: null,
          aiCoaching: null,
          phase: 'complete',
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const keptTurnIds = new Set(keptTurns.map((t) => t.turnId));
    const keptBanter = game.banterHistory.filter((b) => {
      if (maxKeptRevision !== null && b.gameRevision > maxKeptRevision) {
        return false;
      }
      if (b.turnId === 'opening_ai_move') {
        return targetMoveCount >= 1;
      }
      if (b.turnId.startsWith('ask_')) {
        if (b.turnNumber > keptTurns.length) return false;
        if (!isHumanLocal && b.turnNumber === keptTurns.length && keptTurns.length > 0) {
          const lastKeptTurn = keptTurns[keptTurns.length - 1]!;
          if (lastKeptTurn.aiMoveNumber === null && b.gameRevision > lastKeptTurn.gameRevision) {
            return false;
          }
        }
        return true;
      }
      const parentTurn = keptTurns.find((t) => t.turnId === b.turnId);
      if (!parentTurn || !keptTurnIds.has(b.turnId)) return false;
      // If AI move of a partial turn was undone, only keep player message banter.
      if (!isHumanLocal && parentTurn.aiMoveNumber === null && b.speakerRole === 'ai') return false;
      return true;
    });

    const now = new Date().toISOString();
    const nextRevision = game.gameRevision + 1;
    const nextPhase = replayed.getPhase();

    const removedMoves: UndoneMoveSummary[] = game.moves.slice(targetMoveCount).map((m) => ({
      moveNumber: m.moveNumber,
      color: m.color,
      gtpCoord: m.gtpCoord,
      capturedCount: m.capturedCount,
    }));
    const keptBanterIds = new Set(keptBanter.map((b) => b.entryId));
    const removedBanter = game.banterHistory.filter((b) => !keptBanterIds.has(b.entryId));
    const undoneTurns: UndoneTurnSummary[] = [];
    for (const turn of game.turns) {
      const playerUndone = turn.playerMoveNumber > targetMoveCount;
      const aiUndone = !isHumanLocal && turn.aiMoveNumber !== null && turn.aiMoveNumber > targetMoveCount;
      if (!playerUndone && !aiUndone) continue;
      undoneTurns.push({
        turnId: turn.turnId,
        turnNumber: turn.turnNumber,
        playerColor: turn.playerColor,
        playerMoveNumber: turn.playerMoveNumber,
        playerMoveGtp: turn.playerMoveGtp,
        playerMessage: turn.playerMessage,
        playerMoveQuality: turn.playerAssessment?.moveQuality ?? null,
        playerScoreLoss: turn.playerAssessment?.scoreLoss ?? null,
        playerTacticalSummary: turn.playerAssessment?.tacticalFacts.summary ?? null,
        aiColor: turn.aiColor,
        aiMoveNumber: turn.aiMoveNumber,
        aiMoveGtp: turn.aiMoveGtp,
        aiTacticalSummary: turn.aiAssessment?.tacticalFacts.summary ?? null,
        selectedCandidateId: turn.selectedCandidateId,
        pickedNonDefault: turn.candidateSelectionTelemetry?.pickedNonDefault ?? false,
        ...(turn.candidateSelectionTelemetry
          ? { candidateSelectionTelemetry: turn.candidateSelectionTelemetry }
          : {}),
        ...(turn.recommendationTelemetry
          ? { recommendationTelemetry: turn.recommendationTelemetry }
          : {}),
      });
    }
    const existingBranches = game.undoneBranches ?? [];
    const nextUndoneBranches: UndoneBranchRecord[] =
      removedMoves.length > 0 || removedBanter.length > 0 || undoneTurns.length > 0
        ? [
            ...existingBranches,
            {
              undoId: `undo_${crypto.randomUUID()}`,
              undoneAt: now,
              fromRevision: game.gameRevision,
              toRevision: nextRevision,
              fromMoveCount: game.moves.length,
              toMoveCount: targetMoveCount,
              undoneMoves: removedMoves,
              undoneTurns,
              undoneBanter: removedBanter,
            },
          ]
        : [...existingBranches];

    return {
      ...game,
      gameRevision: nextRevision,
      phase: nextPhase,
      moves: replayed.getMoves(),
      turns: keptTurns,
      banterHistory: keptBanter,
      ...(nextUndoneBranches.length > 0 ? { undoneBranches: nextUndoneBranches } : {}),
      deadStoneVertices: [],
      finalScore: null,
      revisionCheckpoints: appendCheckpoint(
        game.revisionCheckpoints,
        nextRevision,
        keptMoves.length,
        nextPhase,
      ),
      updatedAt: now,
    };
  }

  async undoToMoveCount(input: UndoToMoveCountInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      if (
        !Number.isInteger(input.targetMoveCount) ||
        input.targetMoveCount < 0 ||
        input.targetMoveCount > game.moves.length
      ) {
        throw new InvalidTurnStateError(
          `Cannot undo to moveCount ${input.targetMoveCount} out of ${game.moves.length}`,
        );
      }
      const updated = this.buildUndoState(game, input.targetMoveCount, 'playing', null);
      await this.writeGameUnsafe(updated);
      return structuredClone(updated);
    });
  }

  async undoToRevision(input: UndoToRevisionInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      const checkpoint = game.revisionCheckpoints.find(
        (cp) => cp.gameRevision === input.targetRevision,
      );
      if (!checkpoint || checkpoint.moveCount > game.moves.length) {
        throw new InvalidTurnStateError(
          `Target revision ${input.targetRevision} is not a reachable ancestor in "${input.gameId}"`,
        );
      }
      const updated = this.buildUndoState(
        game,
        checkpoint.moveCount,
        checkpoint.phase === 'finished' ? 'scoring' : checkpoint.phase,
        input.targetRevision,
      );
      await this.writeGameUnsafe(updated);
      return structuredClone(updated);
    });
  }

  async updateSettings(input: UpdateSettingsInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      const nextRevision = game.gameRevision + 1;
      let turns = game.turns;
      if (input.latestTurnRecommendedNextMoves !== undefined && game.turns.length > 0) {
        const lastIdx = game.turns.length - 1;
        const lastTurn = game.turns[lastIdx]!;
        if (lastTurn.phase === 'complete' || lastTurn.phase === 'narration_pending') {
          let nextLast: TurnRecord;
          if (input.latestTurnRecommendedNextMoves === null) {
            const { recommendedNextMoves: _removed, ...rest } = lastTurn;
            nextLast = rest;
          } else {
            nextLast = {
              ...lastTurn,
              recommendedNextMoves: input.latestTurnRecommendedNextMoves,
            };
          }
          const nextTurns = game.turns.slice();
          nextTurns[lastIdx] = nextLast;
          turns = nextTurns;
        }
      }
      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        rules: input.rules ?? game.rules,
        settings: { ...game.settings, ...input.patch },
        turns,
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          game.moves.length,
          game.phase,
        ),
        updatedAt: new Date().toISOString(),
      };
      await this.writeGameUnsafe(updated);
      return structuredClone(updated);
    });
  }

  async updateScoring(input: UpdateScoringInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }

      const now = new Date().toISOString();
      const nextRevision = game.gameRevision + 1;

      if (input.action === 'set_dead_stones') {
        if (game.phase !== 'scoring') {
          throw new InvalidTurnStateError(`Cannot update dead stones in phase "${game.phase}"`);
        }
        const updated: StoredGame = {
          ...game,
          gameRevision: nextRevision,
          deadStoneVertices: input.deadStoneVertices ?? [],
          revisionCheckpoints: appendCheckpoint(
            game.revisionCheckpoints,
            nextRevision,
            game.moves.length,
            game.phase,
          ),
          updatedAt: now,
        };
        await this.writeGameUnsafe(updated);
        return structuredClone(updated);
      }

      if (input.action === 'dispute') {
        if (game.phase !== 'scoring') {
          throw new InvalidTurnStateError(`Cannot dispute scoring in phase "${game.phase}"`);
        }
        const session = GoGameSession.replayFromPrefix(game.rules, game.moves, {
          targetPhase: game.phase,
        });
        session.disputeScoring();
        const nextPhase = session.getPhase();
        const updated: StoredGame = {
          ...game,
          gameRevision: nextRevision,
          phase: nextPhase,
          deadStoneVertices: [],
          finalScore: null,
          revisionCheckpoints: appendCheckpoint(
            game.revisionCheckpoints,
            nextRevision,
            game.moves.length,
            nextPhase,
          ),
          updatedAt: now,
        };
        await this.writeGameUnsafe(updated);
        return structuredClone(updated);
      }

      if (game.phase !== 'scoring') {
        throw new InvalidTurnStateError(`Cannot finalize scoring in phase "${game.phase}"`);
      }
      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        phase: 'finished',
        deadStoneVertices: input.deadStoneVertices ?? game.deadStoneVertices,
        finalScore: input.finalScore ?? null,
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          game.moves.length,
          'finished',
        ),
        updatedAt: now,
      };
      await this.writeGameUnsafe(updated);
      return structuredClone(updated);
    });
  }

  async recordLatestEventId(gameId: string, latestEventId: number): Promise<void> {
    await this.withGameLock(gameId, async () => {
      const game = await this.readGameUnsafe(gameId);
      if (latestEventId <= game.latestEventId) return;
      const updated: StoredGame = {
        ...game,
        latestEventId,
      };
      await this.writeGameUnsafe(updated);
    });
  }

  async exportSgf(gameId: string): Promise<string> {
    const game = await this.loadGame(gameId);
    const result =
      game.finalScore && game.finalScore.winner !== 'Draw'
        ? `${game.finalScore.winner}+${game.finalScore.margin}`
        : game.finalScore?.winner === 'Draw'
          ? '0'
          : undefined;
    const isHumanLocal = game.settings.opponentMode === 'human_local';
    const humanColor = game.settings.playerColor ?? 'B';
    return exportGameToSgf({
      rules: game.rules,
      moves: game.moves,
      playerBlack: isHumanLocal ? 'Black' : humanColor === 'B' ? 'Player' : game.settings.personaId,
      playerWhite: isHumanLocal ? 'White' : humanColor === 'W' ? 'Player' : game.settings.personaId,
      result,
    });
  }

  async listGames(): Promise<readonly GameListSummary[]> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const rows = database
        .prepare(`
          SELECT
            g.game_id,
            g.revision,
            g.phase,
            g.flow,
            g.opponent_mode,
            g.player_color,
            g.theme,
            g.human_sl_profile,
            g.engine_mode,
            g.board_size,
            g.move_count,
            g.persona_id,
            g.winner,
            g.margin,
            g.ai_provider_id,
            g.ai_model,
            g.ai_thinking_level,
            g.settings_extra_json,
            g.final_score_json,
            g.created_at,
            g.updated_at,
            (
              SELECT gt.player_color
              FROM game_turns gt
              WHERE gt.game_id = g.game_id
              ORDER BY gt.seq ASC
              LIMIT 1
            ) AS first_turn_player_color,
            (
              SELECT be.model
              FROM banter_entries be
              WHERE be.game_id = g.game_id
                AND be.speaker_role = 'ai'
                AND COALESCE(be.fallback_used, 0) = 0
                AND be.model IS NOT NULL
              ORDER BY be.seq DESC
              LIMIT 1
            ) AS last_real_ai_model,
            (
              SELECT be.provider_id
              FROM banter_entries be
              WHERE be.game_id = g.game_id
                AND be.speaker_role = 'ai'
                AND COALESCE(be.fallback_used, 0) = 0
                AND be.model IS NOT NULL
              ORDER BY be.seq DESC
              LIMIT 1
            ) AS last_real_ai_provider,
            (
              SELECT be.model
              FROM banter_entries be
              WHERE be.game_id = g.game_id
                AND be.speaker_role = 'ai'
                AND be.model IS NOT NULL
              ORDER BY be.seq DESC
              LIMIT 1
            ) AS last_any_ai_model
          FROM games g
          ORDER BY g.updated_at DESC
        `)
        .all() as Array<Record<string, unknown>>;

      const summaries: GameListSummary[] = rows.map((row) => {
        const settingsExtra = JSON.parse(String(row.settings_extra_json)) as SettingsExtraPayload;
        const presentOptionalKeys = new Set(settingsExtra.presentOptionalKeys ?? []);
        const playerColor = presentOptionalKeys.has('playerColor')
          ? (String(row.player_color) as StoneColor)
          : ((row.first_turn_player_color as StoneColor | null) ?? 'B');
        const phase = String(row.phase) as GamePhase;
        const winner = row.winner !== null ? (String(row.winner) as StoneColor | 'Draw') : null;
        const margin = row.margin !== null ? Number(row.margin) : null;
        const status: GameListSummary['status'] =
          phase === 'playing'
            ? 'playing'
            : phase === 'scoring'
              ? 'scoring'
              : winner === playerColor
                ? 'won'
                : winner === 'Draw' || winner === null
                  ? 'draw'
                  : 'lost';
        const resultLabel =
          row.final_score_json === null || winner === null
            ? null
            : winner === 'Draw'
              ? 'Draw'
              : `${winner}+${margin}`;

        return {
          gameId: String(row.game_id),
          gameRevision: Number(row.revision),
          phase,
          status,
          flow: String(row.flow) as FlowId,
          ...(presentOptionalKeys.has('opponentMode')
            ? { opponentMode: String(row.opponent_mode) as OpponentMode }
            : {}),
          theme: String(row.theme) as ThemeMode,
          humanSLProfile: String(row.human_sl_profile) as HumanSLProfile,
          engineMode: String(row.engine_mode) as EngineMode,
          boardSize: Number(row.board_size),
          moveCount: Number(row.move_count),
          personaId: String(row.persona_id),
          winner,
          margin,
          resultLabel,
          ...(row.ai_provider_id || row.last_real_ai_provider
            ? { aiProviderId: String(row.ai_provider_id || row.last_real_ai_provider) as AiProviderId }
            : {}),
          aiModel:
            row.ai_model !== null
              ? String(row.ai_model)
              : row.last_real_ai_model !== null
                ? String(row.last_real_ai_model)
                : row.last_any_ai_model !== null
                  ? String(row.last_any_ai_model)
                  : null,
          aiThinkingLevel:
            row.ai_thinking_level !== null ? String(row.ai_thinking_level) : null,
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at),
        };
      });

      summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return summaries;
    });
  }

  private readGameWithDb(database: DatabaseSync, gameId: string): StoredGame {
    const gameRow = database
      .prepare('SELECT * FROM games WHERE game_id = ?')
      .get(gameId) as Record<string, unknown> | undefined;
    if (!gameRow) throw new GameNotFoundError(gameId);

    const rules = JSON.parse(String(gameRow.rules_json)) as RulesConfig;
    const settingsExtra = JSON.parse(String(gameRow.settings_extra_json)) as SettingsExtraPayload;
    const presentOptionalKeys = new Set(settingsExtra.presentOptionalKeys ?? []);

    const settings: Record<string, unknown> = {
      flow: String(gameRow.flow) as FlowId,
      engineMode: String(gameRow.engine_mode) as EngineMode,
      personaId: String(gameRow.persona_id),
      humanSLProfile: String(gameRow.human_sl_profile) as HumanSLProfile,
      explicitRankOverride:
        gameRow.explicit_rank_override !== null
          ? (String(gameRow.explicit_rank_override) as HumanSLProfile)
          : null,
      theme: String(gameRow.theme) as ThemeMode,
      spoilerSettings: {
        ...(settingsExtra.__spoilerExtra ?? {}),
        spoilersEnabled: Boolean(gameRow.spoilers_enabled),
      },
      aiConfig: {
        ...(settingsExtra.__aiConfigExtra ?? {}),
        providerId: String(gameRow.ai_provider_id) as AiProviderId,
        model: gameRow.ai_model !== null ? String(gameRow.ai_model) : null,
        thinkingLevel:
          gameRow.ai_thinking_level !== null ? String(gameRow.ai_thinking_level) : null,
      },
      coachingFrequency: String(gameRow.coaching_frequency) as CoachingFrequency,
    };

    if (presentOptionalKeys.has('rulesetPreset')) {
      settings.rulesetPreset = String(gameRow.ruleset_preset) as RulesetPreset;
    }
    if (presentOptionalKeys.has('proceduralPersona')) {
      settings.proceduralPersona = settingsExtra.proceduralPersona ?? null;
    }
    if (presentOptionalKeys.has('opponentMode')) {
      settings.opponentMode = String(gameRow.opponent_mode) as OpponentMode;
    }
    if (presentOptionalKeys.has('playerColor')) {
      settings.playerColor = String(gameRow.player_color) as StoneColor;
    }
    const rawRemarkStyle = gameRow.remark_style !== null && gameRow.remark_style !== undefined
      ? String(gameRow.remark_style)
      : '';
    if (rawRemarkStyle === 'off') {
      settings.coachingFrequency = 'off';
      if (presentOptionalKeys.has('remarkStyle')) {
        settings.remarkStyle = 'standard';
      }
    } else if (presentOptionalKeys.has('remarkStyle')) {
      settings.remarkStyle = rawRemarkStyle as RemarkStyle;
    }
    if (presentOptionalKeys.has('recommendationCount')) {
      settings.recommendationCount = Number(gameRow.recommendation_count);
    }
    if (settingsExtra.extraFields) {
      Object.assign(settings, settingsExtra.extraFields);
    }

    const moveRows = database
      .prepare('SELECT * FROM game_moves WHERE game_id = ? ORDER BY move_number ASC')
      .all(gameId) as Array<Record<string, unknown>>;
    const moves: PlayedMove[] = moveRows.map((row) => ({
      moveNumber: Number(row.move_number),
      color: String(row.color) as StoneColor,
      vertex:
        row.vertex_x !== null && row.vertex_y !== null
          ? ([Number(row.vertex_x), Number(row.vertex_y)] as const)
          : null,
      sgfCoord: String(row.sgf_coord),
      gtpCoord: String(row.gtp_coord),
      isPass: Boolean(row.is_pass),
      capturedCount: Number(row.captured_count),
    }));

    const turnRows = database
      .prepare('SELECT * FROM game_turns WHERE game_id = ? ORDER BY seq ASC')
      .all(gameId) as Array<Record<string, unknown>>;
    const turns: TurnRecord[] = turnRows.map((row) => {
      const nullFields = new Set(JSON.parse(String(row.null_fields_json)) as string[]);

      let recommendationTelemetry: TurnRecommendationTelemetry | undefined;
      if (row.rec_available !== null) {
        const telemetry: Record<string, unknown> = {
          available: Boolean(row.rec_available),
          shownAtCommit: Boolean(row.rec_shown_at_commit),
          revealedDuringTurn: Boolean(row.rec_revealed_during_turn),
          countShown: Number(row.rec_count_shown),
          moveSource: String(row.rec_move_source) as RecommendationMoveSource,
          source: String(row.rec_telemetry_source) as RecommendationTelemetrySource,
        };
        if (row.rec_shown_coords_json !== null) {
          telemetry.shownCoords = JSON.parse(String(row.rec_shown_coords_json)) as readonly string[];
        }
        if (row.rec_matched_shown_coord !== null) {
          telemetry.matchedShownCoord = Boolean(row.rec_matched_shown_coord);
        } else if (nullFields.has('recMatchedShownCoord')) {
          telemetry.matchedShownCoord = null;
        }
        recommendationTelemetry = telemetry as unknown as TurnRecommendationTelemetry;
      }

      const turn: Record<string, unknown> = {
        turnId: String(row.turn_id),
        turnNumber: Number(row.turn_number),
        requestId: String(row.request_id),
        attemptId: String(row.attempt_id),
        preTurnGameRevision: Number(row.pre_turn_revision),
        gameRevision: Number(row.game_revision),
        phase: String(row.phase) as TurnPhase,
        playerColor: String(row.player_color) as StoneColor,
        playerMoveNumber: Number(row.player_move_number),
        playerMoveGtp: String(row.player_move_gtp),
        playerMoveSgf: String(row.player_move_sgf),
        playerCapturedCount: Number(row.player_captured_count),
        playerMessage: row.player_message !== null ? String(row.player_message) : null,
        playerAssessment: deserializeAssessmentDetail(
          row.player_assessment_detail_json !== null
            ? String(row.player_assessment_detail_json)
            : null,
          rules,
        ),
        aiColor: row.ai_color !== null ? (String(row.ai_color) as StoneColor) : null,
        aiMoveNumber: row.ai_move_number !== null ? Number(row.ai_move_number) : null,
        aiMoveGtp: row.ai_move_gtp !== null ? String(row.ai_move_gtp) : null,
        aiMoveSgf: row.ai_move_sgf !== null ? String(row.ai_move_sgf) : null,
        aiCapturedCount: Number(row.ai_captured_count),
        aiAssessment: deserializeAssessmentDetail(
          row.ai_assessment_detail_json !== null ? String(row.ai_assessment_detail_json) : null,
          rules,
        ),
        candidateShortlist: JSON.parse(
          String(row.candidate_shortlist_json),
        ) as readonly CandidateMove[],
        selectedCandidateId:
          row.selected_candidate_id !== null ? String(row.selected_candidate_id) : null,
        aiMessage: row.ai_message !== null ? String(row.ai_message) : null,
        aiMood: row.ai_mood !== null ? (String(row.ai_mood) as AiMood) : null,
        aiCoaching: row.ai_coaching !== null ? String(row.ai_coaching) : null,
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      };

      if (row.recommended_next_moves_json !== null) {
        turn.recommendedNextMoves = JSON.parse(
          String(row.recommended_next_moves_json),
        ) as readonly AlternativeMove[];
      }
      if (recommendationTelemetry !== undefined) {
        turn.recommendationTelemetry = recommendationTelemetry;
      }
      if (
        row.candidate_selection_telemetry_json !== undefined &&
        row.candidate_selection_telemetry_json !== null
      ) {
        turn.candidateSelectionTelemetry = JSON.parse(
          String(row.candidate_selection_telemetry_json),
        ) as TurnCandidateSelectionTelemetry;
      }
      if (row.fallback_used !== null) {
        turn.fallbackUsed = Boolean(row.fallback_used);
      }
      if (row.fallback_reason !== null) {
        turn.fallbackReason = String(row.fallback_reason);
      } else if (nullFields.has('fallbackReason')) {
        turn.fallbackReason = null;
      }

      return turn as unknown as TurnRecord;
    });

    const banterRows = database
      .prepare('SELECT * FROM banter_entries WHERE game_id = ? ORDER BY seq ASC')
      .all(gameId) as Array<Record<string, unknown>>;
    const banterHistory: BanterEntry[] = banterRows.map((row) => {
      const nullFields = new Set(JSON.parse(String(row.null_fields_json)) as string[]);
      const entry: Record<string, unknown> = {
        entryId: String(row.entry_id),
        turnNumber: Number(row.turn_number),
        turnId: String(row.turn_id),
        gameRevision: Number(row.game_revision),
        speakerRole: String(row.speaker_role) as BanterEntry['speakerRole'],
        speakerName: String(row.speaker_name),
        message: String(row.message),
        containsReminiscenceLore: Boolean(row.contains_reminiscence_lore),
        createdAt: String(row.created_at),
      };

      if (row.mood !== null) entry.mood = String(row.mood) as AiMood;
      if (row.coaching !== null) entry.coaching = String(row.coaching);
      else if (nullFields.has('coaching')) entry.coaching = null;
      if (row.theme !== null) entry.theme = String(row.theme) as ThemeMode;
      if (row.persona_id !== null) entry.personaId = String(row.persona_id);
      if (row.provider_id !== null) entry.providerId = String(row.provider_id) as AiProviderId;
      if (row.model !== null) entry.model = String(row.model);
      else if (nullFields.has('model')) entry.model = null;
      if (row.fallback_used !== null) entry.fallbackUsed = Boolean(row.fallback_used);
      if (row.fallback_reason !== null) entry.fallbackReason = String(row.fallback_reason);
      else if (nullFields.has('fallbackReason')) entry.fallbackReason = null;

      return entry as unknown as BanterEntry;
    });

    const undoRows = database
      .prepare('SELECT * FROM undo_events WHERE game_id = ? ORDER BY seq ASC')
      .all(gameId) as Array<Record<string, unknown>>;
    const undoneBranches: UndoneBranchRecord[] = undoRows.map((row) => ({
      undoId: String(row.undo_id),
      undoneAt: String(row.undone_at),
      fromRevision: Number(row.from_revision),
      toRevision: Number(row.to_revision),
      fromMoveCount: Number(row.from_move_count),
      toMoveCount: Number(row.to_move_count),
      undoneMoves: JSON.parse(String(row.undone_moves_json)) as readonly UndoneMoveSummary[],
      undoneTurns: JSON.parse(String(row.undone_turns_json)) as readonly UndoneTurnSummary[],
      undoneBanter: JSON.parse(String(row.undone_banter_json)) as readonly BanterEntry[],
    }));

    return {
      schemaVersion: Number(gameRow.schema_version) as 1,
      gameId: String(gameRow.game_id),
      gameRevision: Number(gameRow.revision),
      phase: String(gameRow.phase) as GamePhase,
      ...(gameRow.terminal_reason !== null
        ? { terminalReason: String(gameRow.terminal_reason) as TerminalReason }
        : {}),
      rules,
      moves,
      settings: settings as unknown as GameSettings,
      turns,
      banterHistory,
      ...(undoneBranches.length > 0 || settingsExtra.__hasEmptyUndoneBranches
        ? { undoneBranches }
        : {}),
      deadStoneVertices: JSON.parse(String(gameRow.dead_stones_json)) as readonly BoardVertex[],
      finalScore:
        gameRow.final_score_json !== null
          ? (JSON.parse(String(gameRow.final_score_json)) as ChineseAreaScoreBreakdown)
          : null,
      revisionCheckpoints: JSON.parse(
        String(gameRow.revision_checkpoints_json),
      ) as readonly RevisionCheckpoint[],
      latestEventId: Number(gameRow.latest_event_id),
      createdAt: String(gameRow.created_at),
      updatedAt: String(gameRow.updated_at),
    };
  }

  private writeGameWithDb(database: DatabaseSync, game: StoredGame): void {
    const settings = game.settings;
    const rulesetPreset = settings.rulesetPreset ?? game.rules.rulesetPreset ?? 'chinese';
    const opponentMode = settings.opponentMode ?? 'ai';
    const playerColor = settings.playerColor ?? 'B';
    const remarkStyle = settings.remarkStyle ?? 'standard';
    const recommendationCount = settings.recommendationCount ?? 5;
    const winner = game.finalScore?.winner ?? null;
    const margin = game.finalScore?.margin ?? null;

    database
      .prepare(`
        INSERT INTO games (
          game_id, schema_version, revision, phase, terminal_reason, flow, opponent_mode,
          board_size, ruleset_preset, komi, handicap, persona_id, human_sl_profile,
          explicit_rank_override, player_color, engine_mode, theme, spoilers_enabled,
          coaching_frequency, remark_style, recommendation_count, ai_provider_id, ai_model,
          ai_thinking_level, winner, margin, move_count, latest_event_id, rules_json,
          settings_extra_json, dead_stones_json, final_score_json, revision_checkpoints_json,
          created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?
        )
        ON CONFLICT(game_id) DO UPDATE SET
          schema_version = excluded.schema_version,
          revision = excluded.revision,
          phase = excluded.phase,
          terminal_reason = excluded.terminal_reason,
          flow = excluded.flow,
          opponent_mode = excluded.opponent_mode,
          board_size = excluded.board_size,
          ruleset_preset = excluded.ruleset_preset,
          komi = excluded.komi,
          handicap = excluded.handicap,
          persona_id = excluded.persona_id,
          human_sl_profile = excluded.human_sl_profile,
          explicit_rank_override = excluded.explicit_rank_override,
          player_color = excluded.player_color,
          engine_mode = excluded.engine_mode,
          theme = excluded.theme,
          spoilers_enabled = excluded.spoilers_enabled,
          coaching_frequency = excluded.coaching_frequency,
          remark_style = excluded.remark_style,
          recommendation_count = excluded.recommendation_count,
          ai_provider_id = excluded.ai_provider_id,
          ai_model = excluded.ai_model,
          ai_thinking_level = excluded.ai_thinking_level,
          winner = excluded.winner,
          margin = excluded.margin,
          move_count = excluded.move_count,
          latest_event_id = excluded.latest_event_id,
          rules_json = excluded.rules_json,
          settings_extra_json = excluded.settings_extra_json,
          dead_stones_json = excluded.dead_stones_json,
          final_score_json = excluded.final_score_json,
          revision_checkpoints_json = excluded.revision_checkpoints_json,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at
      `)
      .run(
        game.gameId,
        game.schemaVersion,
        game.gameRevision,
        game.phase,
        game.terminalReason ?? null,
        settings.flow,
        opponentMode,
        game.rules.boardSize,
        rulesetPreset,
        game.rules.komi,
        game.rules.handicap,
        settings.personaId,
        settings.humanSLProfile,
        settings.explicitRankOverride,
        playerColor,
        settings.engineMode,
        settings.theme,
        settings.spoilerSettings.spoilersEnabled ? 1 : 0,
        settings.coachingFrequency,
        remarkStyle,
        recommendationCount,
        settings.aiConfig.providerId,
        settings.aiConfig.model,
        settings.aiConfig.thinkingLevel,
        winner,
        margin,
        game.moves.length,
        game.latestEventId,
        JSON.stringify(game.rules),
        serializeSettingsExtra(settings, Array.isArray(game.undoneBranches) && game.undoneBranches.length === 0),
        JSON.stringify(game.deadStoneVertices),
        game.finalScore ? JSON.stringify(game.finalScore) : null,
        JSON.stringify(game.revisionCheckpoints),
        game.createdAt,
        game.updatedAt,
      );

    database.prepare('DELETE FROM game_moves WHERE game_id = ?').run(game.gameId);
    const insertMoveStmt = database.prepare(`
      INSERT INTO game_moves (
        game_id, move_number, color, vertex_x, vertex_y, sgf_coord, gtp_coord, is_pass, captured_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const move of game.moves) {
      insertMoveStmt.run(
        game.gameId,
        move.moveNumber,
        move.color,
        move.vertex ? move.vertex[0] : null,
        move.vertex ? move.vertex[1] : null,
        move.sgfCoord,
        move.gtpCoord,
        move.isPass ? 1 : 0,
        move.capturedCount,
      );
    }

    database.prepare('DELETE FROM game_turns WHERE game_id = ?').run(game.gameId);
    const insertTurnStmt = database.prepare(`
      INSERT INTO game_turns (
        game_id, turn_id, seq, turn_number, request_id, attempt_id, pre_turn_revision, game_revision,
        phase, player_color, player_move_number, player_move_gtp, player_move_sgf,
        player_captured_count, player_message, ai_color, ai_move_number, ai_move_gtp, ai_move_sgf,
        ai_captured_count, selected_candidate_id, ai_message, ai_mood, ai_coaching,
        fallback_used, fallback_reason, player_move_quality, player_score_loss,
        player_winrate_before, player_winrate_after, player_score_lead_before,
        player_score_lead_after, player_root_score_swing, player_human_policy, player_visits,
        player_move_visits, player_is_self_atari, player_is_ko_capture,
        player_adjacent_atari_count, player_unknown_reason, rec_available, rec_shown_at_commit,
        rec_revealed_during_turn, rec_count_shown, rec_matched_shown_coord, rec_move_source,
        rec_telemetry_source, rec_shown_coords_json, player_assessment_detail_json,
        ai_assessment_detail_json, recommended_next_moves_json, candidate_selection_telemetry_json,
        candidate_shortlist_json, null_fields_json, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?
      )
    `);
    for (let seq = 0; seq < game.turns.length; seq++) {
      const turn = game.turns[seq]!;
      const pa = turn.playerAssessment;
      const rt = turn.recommendationTelemetry;
      const nullFields: string[] = [];
      if (Object.prototype.hasOwnProperty.call(turn, 'fallbackReason') && turn.fallbackReason === null) {
        nullFields.push('fallbackReason');
      }
      if (
        rt &&
        Object.prototype.hasOwnProperty.call(rt, 'matchedShownCoord') &&
        rt.matchedShownCoord === null
      ) {
        nullFields.push('recMatchedShownCoord');
      }

      insertTurnStmt.run(
        game.gameId,
        turn.turnId,
        seq,
        turn.turnNumber,
        turn.requestId,
        turn.attemptId,
        turn.preTurnGameRevision,
        turn.gameRevision,
        turn.phase,
        turn.playerColor,
        turn.playerMoveNumber,
        turn.playerMoveGtp,
        turn.playerMoveSgf,
        turn.playerCapturedCount,
        turn.playerMessage,
        turn.aiColor,
        turn.aiMoveNumber,
        turn.aiMoveGtp,
        turn.aiMoveSgf,
        turn.aiCapturedCount,
        turn.selectedCandidateId,
        turn.aiMessage,
        turn.aiMood,
        turn.aiCoaching,
        turn.fallbackUsed !== undefined ? (turn.fallbackUsed ? 1 : 0) : null,
        turn.fallbackReason ?? null,
        pa?.moveQuality ?? null,
        pa?.scoreLoss ?? null,
        pa?.winrateBefore ?? null,
        pa?.winrateAfter ?? null,
        pa?.scoreLeadBefore ?? null,
        pa?.scoreLeadAfter ?? null,
        pa?.rootScoreSwing ?? null,
        pa?.humanPolicy ?? null,
        pa?.visits ?? null,
        pa?.playedMoveVisits ?? null,
        pa ? (pa.tacticalFacts.isSelfAtari ? 1 : 0) : null,
        pa ? (pa.tacticalFacts.isKoCapture ? 1 : 0) : null,
        pa ? pa.tacticalFacts.adjacentAtariCount : null,
        pa?.unknownReason ?? null,
        rt ? (rt.available ? 1 : 0) : null,
        rt ? (rt.shownAtCommit ? 1 : 0) : null,
        rt ? (rt.revealedDuringTurn ? 1 : 0) : null,
        rt ? rt.countShown : null,
        rt && rt.matchedShownCoord !== undefined && rt.matchedShownCoord !== null
          ? rt.matchedShownCoord
            ? 1
            : 0
          : null,
        rt ? rt.moveSource : null,
        rt ? rt.source : null,
        rt && rt.shownCoords !== undefined ? JSON.stringify(rt.shownCoords) : null,
        serializeAssessmentDetail(turn.playerAssessment, game.rules),
        serializeAssessmentDetail(turn.aiAssessment, game.rules),
        turn.recommendedNextMoves !== undefined
          ? JSON.stringify(turn.recommendedNextMoves)
          : null,
        turn.candidateSelectionTelemetry !== undefined
          ? JSON.stringify(turn.candidateSelectionTelemetry)
          : null,
        JSON.stringify(turn.candidateShortlist),
        JSON.stringify(nullFields),
        turn.createdAt,
        turn.updatedAt,
      );
    }

    database.prepare('DELETE FROM banter_entries WHERE game_id = ?').run(game.gameId);
    const insertBanterStmt = database.prepare(`
      INSERT INTO banter_entries (
        game_id, seq, entry_id, turn_number, turn_id, game_revision, speaker_role,
        speaker_name, message, mood, coaching, theme, persona_id, contains_reminiscence_lore,
        provider_id, model, fallback_used, fallback_reason, null_fields_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (let seq = 0; seq < game.banterHistory.length; seq++) {
      const entry = game.banterHistory[seq]!;
      const nullFields: string[] = [];
      if (Object.prototype.hasOwnProperty.call(entry, 'coaching') && entry.coaching === null) {
        nullFields.push('coaching');
      }
      if (Object.prototype.hasOwnProperty.call(entry, 'model') && entry.model === null) {
        nullFields.push('model');
      }
      if (
        Object.prototype.hasOwnProperty.call(entry, 'fallbackReason') &&
        entry.fallbackReason === null
      ) {
        nullFields.push('fallbackReason');
      }

      insertBanterStmt.run(
        game.gameId,
        seq,
        entry.entryId,
        entry.turnNumber,
        entry.turnId,
        entry.gameRevision,
        entry.speakerRole,
        entry.speakerName,
        entry.message,
        entry.mood ?? null,
        entry.coaching ?? null,
        entry.theme ?? null,
        entry.personaId ?? null,
        entry.containsReminiscenceLore ? 1 : 0,
        entry.providerId ?? null,
        entry.model ?? null,
        entry.fallbackUsed !== undefined ? (entry.fallbackUsed ? 1 : 0) : null,
        entry.fallbackReason ?? null,
        JSON.stringify(nullFields),
        entry.createdAt,
      );
    }

    database.prepare('DELETE FROM undo_events WHERE game_id = ?').run(game.gameId);
    const undoneBranches = game.undoneBranches ?? [];
    if (undoneBranches.length > 0) {
      const insertUndoStmt = database.prepare(`
        INSERT INTO undo_events (
          game_id, undo_id, seq, from_revision, to_revision, from_move_count, to_move_count,
          undone_move_count, undone_turn_count, undone_banter_count, undone_moves_json,
          undone_turns_json, undone_banter_json, undone_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (let seq = 0; seq < undoneBranches.length; seq++) {
        const b = undoneBranches[seq]!;
        insertUndoStmt.run(
          game.gameId,
          b.undoId,
          seq,
          b.fromRevision,
          b.toRevision,
          b.fromMoveCount,
          b.toMoveCount,
          b.undoneMoves.length,
          b.undoneTurns.length,
          b.undoneBanter.length,
          JSON.stringify(b.undoneMoves),
          JSON.stringify(b.undoneTurns),
          JSON.stringify(b.undoneBanter),
          b.undoneAt,
        );
      }
    }

    if (game.phase !== 'finished') {
      database
        .prepare(`
          UPDATE jobs
          SET status = 'cancelled',
              lease_until = NULL,
              lease_token = NULL,
              error = 'Invalidated by game phase change',
              updated_at = ?
          WHERE game_id = ?
            AND kind = 'post_game_review'
            AND status IN ('pending', 'running', 'failed')
        `)
        .run(game.updatedAt || new Date().toISOString(), game.gameId);
    }

    this.bumpChangeGenerationWithDb(database);
  }

  private bumpChangeGenerationWithDb(database: DatabaseSync): number {
    database
      .prepare(`
        INSERT INTO backup_meta (key, value_int) VALUES ('change_generation', 1)
        ON CONFLICT(key) DO UPDATE SET value_int = value_int + 1
      `)
      .run();
    return this.getChangeGenerationWithDb(database);
  }

  private getChangeGenerationWithDb(database: DatabaseSync): number {
    const row = database
      .prepare("SELECT value_int FROM backup_meta WHERE key = 'change_generation'")
      .get() as { value_int: unknown } | undefined;
    return row ? Number(row.value_int) : 0;
  }

  async getChangeGeneration(): Promise<number> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      return this.getChangeGenerationWithDb(database);
    });
  }

  private async readGameUnsafe(gameId: string): Promise<StoredGame> {
    return this.readGameWithDb(this.database!, gameId);
  }

  private async writeGameUnsafe(game: StoredGame): Promise<void> {
    this.writeGameWithDb(this.database!, game);
  }

  private async deleteGameUnsafe(gameId: string): Promise<void> {
    const info = this.database!.prepare('DELETE FROM games WHERE game_id = ?').run(gameId);
    if (info.changes === 0) {
      throw new GameNotFoundError(gameId);
    }
    const nowIso = new Date().toISOString();
    this.database!
      .prepare(`
        UPDATE jobs
        SET status = 'cancelled',
            lease_until = NULL,
            lease_token = NULL,
            error = 'Invalidated by game deleted',
            updated_at = ?
        WHERE game_id = ?
          AND status IN ('pending', 'running', 'failed')
      `)
      .run(nowIso, gameId);
    this.database!.prepare('DELETE FROM artifact_heads WHERE scope_key = ?').run(`game:${gameId}`);
    this.database!
      .prepare(
        'UPDATE journal_entries SET source_artifact_id = NULL, updated_at = ? WHERE game_id = ? AND source_artifact_id IS NOT NULL',
      )
      .run(nowIso, gameId);
    this.bumpChangeGenerationWithDb(this.database!);
  }

  private async gameExistsUnsafe(gameId: string): Promise<boolean> {
    return this.database!.prepare('SELECT 1 FROM games WHERE game_id = ?').get(gameId) !== undefined;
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

  async checkIntegrity(mode: 'quick' | 'full' = 'quick'): Promise<DbIntegrityReport> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const pragmaSql = mode === 'full' ? 'PRAGMA integrity_check' : 'PRAGMA quick_check';
      const checkRows = database.prepare(pragmaSql).all() as Array<Record<string, unknown>>;
      const messages = checkRows.map((row) => String(Object.values(row)[0] ?? ''));

      const fkRows = database.prepare('PRAGMA foreign_key_check').all();
      const foreignKeyErrors = fkRows.length;

      const versionRow = database
        .prepare('SELECT MAX(version) AS version FROM schema_migrations')
        .get() as { version: unknown } | undefined;
      const schemaVersion = versionRow?.version != null ? Number(versionRow.version) : 0;

      const countTable = (table: string): number => {
        const row = database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as {
          count: unknown;
        };
        return Number(row.count);
      };

      const counts = {
        games: countTable('games'),
        moves: countTable('game_moves'),
        turns: countTable('game_turns'),
        banterEntries: countTable('banter_entries'),
        artifacts: countTable('artifacts'),
        artifactHeads: countTable('artifact_heads'),
        journalEntries: countTable('journal_entries'),
        jobs: countTable('jobs'),
        backupRuns: countTable('backup_runs'),
      };

      let dbBytes: number | null = null;
      if (this.dbPath !== ':memory:') {
        try {
          dbBytes = (await fs.stat(this.dbPath)).size;
        } catch {
          dbBytes = null;
        }
      }

      const ok =
        messages.length === 1 &&
        messages[0] === 'ok' &&
        foreignKeyErrors === 0 &&
        schemaVersion >= SQLITE_SCHEMA_VERSION;

      return {
        ok,
        mode,
        messages,
        foreignKeyErrors,
        schemaVersion,
        counts,
        dbBytes,
        checkedAt: new Date().toISOString(),
      };
    });
  }

  async createOnlineSnapshot(destPath: string): Promise<void> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const resolvedDest = path.resolve(destPath);
      await fs.mkdir(path.dirname(resolvedDest), { recursive: true });
      await fs.rm(resolvedDest, { force: true });
      await backup(database, resolvedDest);
    });
  }

  async listBackupRuns(limit = 20): Promise<readonly SqliteBackupRunRecord[]> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const rows = database
        .prepare('SELECT * FROM backup_runs ORDER BY started_at DESC, rowid DESC LIMIT ?')
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map(mapBackupRunRow);
    });
  }

  async getLatestBackupRun(): Promise<SqliteBackupRunRecord | null> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const row = database
        .prepare('SELECT * FROM backup_runs ORDER BY started_at DESC, rowid DESC LIMIT 1')
        .get() as Record<string, unknown> | undefined;
      return row ? mapBackupRunRow(row) : null;
    });
  }

  async getLastSuccessfulBackupRun(): Promise<SqliteBackupRunRecord | null> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const row = database
        .prepare(
          "SELECT * FROM backup_runs WHERE status = 'completed' AND integrity_ok = 1 ORDER BY finished_at DESC, started_at DESC, rowid DESC LIMIT 1",
        )
        .get() as Record<string, unknown> | undefined;
      return row ? mapBackupRunRow(row) : null;
    });
  }

  async countConsecutiveFailedBackupRuns(): Promise<number> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const rows = database
        .prepare('SELECT status FROM backup_runs ORDER BY started_at DESC, rowid DESC')
        .all() as Array<{ status: unknown }>;
      let count = 0;
      for (const row of rows) {
        const status = String(row.status);
        if (status === 'failed') {
          count++;
        } else if (status === 'completed') {
          break;
        }
      }
      return count;
    });
  }

  async hasPendingChangesSince(sinceIso: string | null): Promise<boolean> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const currentGeneration = this.getChangeGenerationWithDb(database);
      if (sinceIso === null) {
        if (currentGeneration > 0) return true;
        const row = database
          .prepare(`
            SELECT (
              EXISTS (SELECT 1 FROM games)
              OR EXISTS (SELECT 1 FROM artifacts)
              OR EXISTS (SELECT 1 FROM journal_entries)
            ) AS has_any
          `)
          .get() as { has_any: unknown };
        return Boolean(row.has_any);
      }

      const row = database
        .prepare(`
          SELECT
            (SELECT MAX(updated_at) FROM games) AS max_game_updated_at,
            (SELECT MAX(created_at) FROM artifacts) AS max_artifact_created_at,
            (SELECT MAX(updated_at) FROM journal_entries) AS max_journal_updated_at
        `)
        .get() as {
        max_game_updated_at: unknown;
        max_artifact_created_at: unknown;
        max_journal_updated_at: unknown;
      };

      const timestamps = [
        row.max_game_updated_at,
        row.max_artifact_created_at,
        row.max_journal_updated_at,
      ].filter((value): value is string => typeof value === 'string' && value.length > 0);

      if (timestamps.some((ts) => ts > sinceIso)) {
        return true;
      }

      const lastSuccess = database
        .prepare(
          "SELECT started_at, finished_at, change_generation FROM backup_runs WHERE status = 'completed' AND integrity_ok = 1 ORDER BY finished_at DESC, started_at DESC, rowid DESC LIMIT 1",
        )
        .get() as
        | { started_at: unknown; finished_at: unknown; change_generation: unknown }
        | undefined;

      if (
        lastSuccess &&
        (lastSuccess.finished_at === sinceIso || lastSuccess.started_at === sinceIso) &&
        currentGeneration > Number(lastSuccess.change_generation ?? 0)
      ) {
        return true;
      }

      return false;
    });
  }

  async createBackupRun(input: CreateBackupRunInput): Promise<SqliteBackupRunRecord> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const changeGeneration = this.getChangeGenerationWithDb(database);
      database
        .prepare(`
          INSERT INTO backup_runs (
            run_id, trigger, status, started_at, finished_at, snapshot_sha256,
            integrity_ok, games_count, turns_count, artifacts_count, journal_count,
            db_bytes, change_generation, commit_sha, error
          ) VALUES (?, ?, 'running', ?, NULL, NULL, 0, 0, 0, 0, 0, NULL, ?, NULL, NULL)
        `)
        .run(input.runId, input.trigger, input.startedAt, changeGeneration);
      const row = database
        .prepare('SELECT * FROM backup_runs WHERE run_id = ?')
        .get(input.runId) as Record<string, unknown>;
      return mapBackupRunRow(row);
    });
  }

  async finishBackupRun(input: FinishBackupRunInput): Promise<SqliteBackupRunRecord> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const info = database
        .prepare(`
          UPDATE backup_runs
          SET status = ?,
              finished_at = ?,
              snapshot_sha256 = ?,
              integrity_ok = ?,
              games_count = ?,
              turns_count = ?,
              artifacts_count = ?,
              journal_count = ?,
              db_bytes = ?,
              change_generation = COALESCE(?, change_generation),
              commit_sha = ?,
              error = ?
          WHERE run_id = ?
        `)
        .run(
          input.status,
          input.finishedAt,
          input.snapshotSha256,
          input.integrityOk ? 1 : 0,
          input.gamesCount,
          input.turnsCount,
          input.artifactsCount,
          input.journalCount,
          input.dbBytes,
          input.changeGeneration ?? null,
          input.commitSha,
          input.error,
          input.runId,
        );
      if (info.changes === 0) {
        throw new Error(`Backup run "${input.runId}" not found`);
      }
      const row = database
        .prepare('SELECT * FROM backup_runs WHERE run_id = ?')
        .get(input.runId) as Record<string, unknown>;
      return mapBackupRunRow(row);
    });
  }

  private publishArtifactWithDb(
    database: DatabaseSync,
    input: PublishArtifactInput,
  ): ArtifactRecord {
    const maxRow = database
      .prepare('SELECT MAX(version) AS max_ver FROM artifacts WHERE category = ? AND scope_key = ?')
      .get(input.category, input.scopeKey) as { max_ver: unknown } | undefined;
    const headRow = database
      .prepare('SELECT version FROM artifact_heads WHERE category = ? AND scope_key = ?')
      .get(input.category, input.scopeKey) as { version: unknown } | undefined;

    const currentHeadVersion =
      headRow?.version !== undefined && headRow.version !== null ? Number(headRow.version) : null;
    if (input.expectedHeadVersion !== undefined && currentHeadVersion !== input.expectedHeadVersion) {
      throw new ArtifactConcurrencyError(
        input.category,
        input.scopeKey,
        `Artifact head conflict for ${input.category}/${input.scopeKey}: expected v${input.expectedHeadVersion ?? 'none'}, found v${currentHeadVersion ?? 'none'}`,
      );
    }

    const maxVer = maxRow?.max_ver !== null && maxRow?.max_ver !== undefined ? Number(maxRow.max_ver) : 0;
    const nextVersion = maxVer + 1;
    const parentVersion =
      currentHeadVersion !== null
        ? currentHeadVersion
        : maxVer > 0
          ? maxVer
          : null;

    const artifactId = input.artifactId ?? `art_${crypto.randomUUID()}`;
    const createdAt = input.createdAt ?? new Date().toISOString();
    const theme = input.theme ?? 'xianxia';
    const spoilerEligible = input.spoilerEligible ? 1 : 0;
    const summary = input.summary ?? '';

    database
      .prepare(`
        INSERT INTO artifacts (
          artifact_id, category, scope_key, version, parent_version, game_id, game_rev,
          confidence, coverage, model_meta, theme, spoiler_eligible, summary, payload, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        artifactId,
        input.category,
        input.scopeKey,
        nextVersion,
        parentVersion,
        input.gameId ?? null,
        input.gameRev ?? null,
        input.confidence ?? null,
        input.coverage ?? null,
        input.modelMeta ?? null,
        theme,
        spoilerEligible,
        summary,
        input.payload,
        createdAt,
      );

    database
      .prepare(`
        INSERT INTO artifact_heads (category, scope_key, artifact_id, version, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(category, scope_key) DO UPDATE SET
          artifact_id = excluded.artifact_id,
          version = excluded.version,
          updated_at = excluded.updated_at
      `)
      .run(input.category, input.scopeKey, artifactId, nextVersion, createdAt);

    if (input.dependencies && input.dependencies.length > 0) {
      const dedupedDeps = new Map<string, ArtifactDependencyInput>();
      for (const dep of input.dependencies) {
        const key = `${dep.sourceGameId}:${dep.sourceGameRev}`;
        const prev = dedupedDeps.get(key);
        if (!prev || (!prev.sourceArtifactId && dep.sourceArtifactId)) {
          dedupedDeps.set(key, dep);
        }
      }
      const depStmt = database.prepare(`
        INSERT INTO artifact_dependencies (
          artifact_id, source_game_id, source_game_rev, source_artifact_id
        ) VALUES (?, ?, ?, ?)
      `);
      for (const dep of dedupedDeps.values()) {
        depStmt.run(
          artifactId,
          dep.sourceGameId,
          dep.sourceGameRev,
          dep.sourceArtifactId ?? null,
        );
      }
    }

    database
      .prepare(
        'INSERT INTO artifacts_fts (artifact_id, category, scope_key, summary) VALUES (?, ?, ?, ?)',
      )
      .run(artifactId, input.category, input.scopeKey, summary);

    const row = database
      .prepare('SELECT * FROM artifacts WHERE artifact_id = ?')
      .get(artifactId) as Record<string, unknown>;
    return mapArtifactRow(row);
  }

  async publishArtifact(input: PublishArtifactInput): Promise<ArtifactRecord> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      database.exec('BEGIN IMMEDIATE');
      try {
        const record = this.publishArtifactWithDb(database, input);
        this.bumpChangeGenerationWithDb(database);
        database.exec('COMMIT');
        return record;
      } catch (error) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw error;
      }
    });
  }

  async commitFencedArtifactsAndCompleteJob(
    input: CommitFencedArtifactsInput,
  ): Promise<{ readonly artifacts: readonly ArtifactRecord[]; readonly job: BackgroundJobRecord }> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const nowIso = input.nowIso ?? new Date().toISOString();
      database.exec('BEGIN IMMEDIATE');
      try {
        const jobRow = database
          .prepare('SELECT status, lease_token, lease_until, game_id, game_rev FROM jobs WHERE job_id = ?')
          .get(input.jobId) as
          | {
              status: unknown;
              lease_token: unknown;
              lease_until: unknown;
              game_id: unknown;
              game_rev: unknown;
            }
          | undefined;
        if (!jobRow) {
          throw new Error(`Job "${input.jobId}" not found`);
        }
        const expired =
          jobRow.lease_until !== null && String(jobRow.lease_until) < nowIso;
        if (String(jobRow.status) !== 'running' || jobRow.lease_token !== input.leaseToken || expired) {
          throw new Error(`Job lease lost for "${input.jobId}"`);
        }

        if (input.expectedGame) {
          const gameRow = database
            .prepare('SELECT phase, revision FROM games WHERE game_id = ?')
            .get(input.expectedGame.gameId) as { phase: unknown; revision: unknown } | undefined;
          if (!gameRow) {
            throw new FencedCommitStaleError(`Game "${input.expectedGame.gameId}" was deleted`);
          }
          if (
            String(gameRow.phase) !== input.expectedGame.requiredPhase ||
            Number(gameRow.revision) !== input.expectedGame.expectedRev
          ) {
            throw new FencedCommitStaleError(
              `Game "${input.expectedGame.gameId}" changed (phase=${String(gameRow.phase)}, rev=${Number(gameRow.revision)})`,
            );
          }
        }

        const published: ArtifactRecord[] = [];
        for (const artInput of input.artifacts) {
          published.push(this.publishArtifactWithDb(database, artInput));
        }

        database
          .prepare(
            "UPDATE jobs SET status = 'completed', lease_until = NULL, lease_token = NULL, error = NULL, updated_at = ? WHERE job_id = ?",
          )
          .run(nowIso, input.jobId);
        this.bumpChangeGenerationWithDb(database);

        const completedJobRow = database
          .prepare('SELECT * FROM jobs WHERE job_id = ?')
          .get(input.jobId) as Record<string, unknown>;
        database.exec('COMMIT');
        return {
          artifacts: published,
          job: mapJobRow(completedJobRow),
        };
      } catch (err) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async getArtifactHead(
    category: ArtifactCategory,
    scopeKey: string,
  ): Promise<ArtifactHeadRecord | null> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const row = database
        .prepare('SELECT * FROM artifact_heads WHERE category = ? AND scope_key = ?')
        .get(category, scopeKey) as Record<string, unknown> | undefined;
      return row ? mapArtifactHeadRow(row) : null;
    });
  }

  async getArtifact(artifactId: string): Promise<ArtifactRecord | null> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const row = database
        .prepare('SELECT * FROM artifacts WHERE artifact_id = ?')
        .get(artifactId) as Record<string, unknown> | undefined;
      return row ? mapArtifactRow(row) : null;
    });
  }

  async listArtifactHeads(filter?: ListArtifactHeadsFilter): Promise<readonly ArtifactHeadRecord[]> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const conditions: string[] = [];
      const params: Array<string | number> = [];

      if (filter?.category !== undefined) {
        conditions.push('category = ?');
        params.push(filter.category);
      }
      if (filter?.scopePrefix !== undefined) {
        const escaped = filter.scopePrefix.replace(/[\\%_]/g, '\\$&');
        conditions.push("scope_key LIKE ? ESCAPE '\\'");
        params.push(`${escaped}%`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = database
        .prepare(`SELECT * FROM artifact_heads ${whereClause} ORDER BY updated_at DESC, category ASC, scope_key ASC`)
        .all(...params) as Array<Record<string, unknown>>;
      return rows.map(mapArtifactHeadRow);
    });
  }

  async listArtifactsByScope(
    category: ArtifactCategory,
    scopeKey: string,
    limit = 20,
  ): Promise<readonly ArtifactRecord[]> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const rows = database
        .prepare('SELECT * FROM artifacts WHERE category = ? AND scope_key = ? ORDER BY version DESC LIMIT ?')
        .all(category, scopeKey, limit) as Array<Record<string, unknown>>;
      return rows.map(mapArtifactRow);
    });
  }

  async getArtifactDependencies(artifactId: string): Promise<readonly ArtifactDependencyRecord[]> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const rows = database
        .prepare('SELECT * FROM artifact_dependencies WHERE artifact_id = ? ORDER BY source_game_id ASC, source_game_rev ASC')
        .all(artifactId) as Array<Record<string, unknown>>;
      return rows.map((row) => ({
        artifactId: String(row.artifact_id),
        sourceGameId: String(row.source_game_id),
        sourceGameRev: Number(row.source_game_rev),
        sourceArtifactId: row.source_artifact_id !== null ? String(row.source_artifact_id) : null,
      }));
    });
  }

  async listArtifactsDependingOnGame(gameId: string): Promise<readonly ArtifactRecord[]> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const rows = database
        .prepare(`
          SELECT DISTINCT a.*
          FROM artifacts a
          LEFT JOIN artifact_dependencies d ON d.artifact_id = a.artifact_id
          WHERE a.game_id = ? OR d.source_game_id = ?
          ORDER BY a.created_at DESC
        `)
        .all(gameId, gameId) as Array<Record<string, unknown>>;
      return rows.map(mapArtifactRow);
    });
  }

  async deleteArtifactHeadsByScope(scopeKey: string): Promise<number> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      database.exec('BEGIN IMMEDIATE');
      try {
        const info = database
          .prepare('DELETE FROM artifact_heads WHERE scope_key = ?')
          .run(scopeKey);
        if (Number(info.changes) > 0) {
          this.bumpChangeGenerationWithDb(database);
        }
        database.exec('COMMIT');
        return Number(info.changes);
      } catch (err) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async rollbackArtifactHead(
    category: ArtifactCategory,
    scopeKey: string,
    targetVersion?: number,
  ): Promise<ArtifactHeadRecord> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      database.exec('BEGIN IMMEDIATE');
      try {
        let targetRow: Record<string, unknown> | undefined;
        if (targetVersion !== undefined) {
          targetRow = database
            .prepare('SELECT * FROM artifacts WHERE category = ? AND scope_key = ? AND version = ?')
            .get(category, scopeKey, targetVersion) as Record<string, unknown> | undefined;
        } else {
          const headRow = database
            .prepare('SELECT artifact_id, version FROM artifact_heads WHERE category = ? AND scope_key = ?')
            .get(category, scopeKey) as { artifact_id: unknown; version: unknown } | undefined;
          if (headRow) {
            const currentArtifact = database
              .prepare('SELECT parent_version FROM artifacts WHERE artifact_id = ?')
              .get(String(headRow.artifact_id)) as { parent_version: unknown } | undefined;
            const fallbackVersion =
              currentArtifact?.parent_version !== null && currentArtifact?.parent_version !== undefined
                ? Number(currentArtifact.parent_version)
                : null;
            if (fallbackVersion !== null) {
              targetRow = database
                .prepare('SELECT * FROM artifacts WHERE category = ? AND scope_key = ? AND version = ?')
                .get(category, scopeKey, fallbackVersion) as Record<string, unknown> | undefined;
            }
            if (!targetRow) {
              targetRow = database
                .prepare(
                  'SELECT * FROM artifacts WHERE category = ? AND scope_key = ? AND version < ? ORDER BY version DESC LIMIT 1',
                )
                .get(category, scopeKey, Number(headRow.version)) as
                | Record<string, unknown>
                | undefined;
            }
          }
        }

        if (!targetRow) {
          throw new Error(
            `No target artifact version available to rollback for "${category}/${scopeKey}"`,
          );
        }

        const updatedAt = new Date().toISOString();
        const targetArtifactId = String(targetRow.artifact_id);
        const resolvedVersion = Number(targetRow.version);

        database
          .prepare(`
            INSERT INTO artifact_heads (category, scope_key, artifact_id, version, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(category, scope_key) DO UPDATE SET
              artifact_id = excluded.artifact_id,
              version = excluded.version,
              updated_at = excluded.updated_at
          `)
          .run(category, scopeKey, targetArtifactId, resolvedVersion, updatedAt);

        this.bumpChangeGenerationWithDb(database);

        const updatedHead = database
          .prepare('SELECT * FROM artifact_heads WHERE category = ? AND scope_key = ?')
          .get(category, scopeKey) as Record<string, unknown>;
        database.exec('COMMIT');
        return mapArtifactHeadRow(updatedHead);
      } catch (error) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw error;
      }
    });
  }

  async searchArtifactsFts(
    query: string,
    options?: SearchArtifactsFtsOptions,
  ): Promise<readonly ArtifactRecord[]> {
    const rawTokens = query.trim().match(/[\p{L}\p{N}_]{2,}|\p{Unified_Ideograph}/gu);
    if (!rawTokens || rawTokens.length === 0) return [];
    const safeMatchQuery = Array.from(new Set(rawTokens))
      .slice(0, 12)
      .map((token) => `"${token}"`)
      .join(' OR ');
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const conditions = ['artifacts_fts MATCH ?'];
      const params: Array<string | number> = [safeMatchQuery];

      if (options?.category !== undefined) {
        conditions.push('a.category = ?');
        params.push(options.category);
      }
      if (options?.scopeKey !== undefined) {
        conditions.push('a.scope_key = ?');
        params.push(options.scopeKey);
      }
      if (options?.scopeKeyPrefix !== undefined) {
        const escaped = options.scopeKeyPrefix.replace(/[\\%_]/g, '\\$&');
        conditions.push("a.scope_key LIKE ? ESCAPE '\\'");
        params.push(`${escaped}%`);
      }
      if (options?.spoilerEligible !== undefined) {
        conditions.push('a.spoiler_eligible = ?');
        params.push(options.spoilerEligible ? 1 : 0);
      }
      if (options?.theme !== undefined) {
        conditions.push('a.theme = ?');
        params.push(options.theme);
      }
      const limit = options?.limit ?? 20;
      params.push(limit);

      const headJoin = options?.headsOnly === true
        ? 'JOIN artifact_heads h ON h.artifact_id = a.artifact_id'
        : '';

      const sql = `
        SELECT a.*
        FROM artifacts_fts
        JOIN artifacts a ON a.artifact_id = artifacts_fts.artifact_id
        ${headJoin}
        WHERE ${conditions.join(' AND ')}
        ORDER BY bm25(artifacts_fts), a.created_at DESC
        LIMIT ?
      `;
      const rows = database.prepare(sql).all(...params) as Array<Record<string, unknown>>;
      return rows.map(mapArtifactRow);
    });
  }

  async upsertJournalEntry(input: UpsertJournalEntryInput): Promise<JournalEntryRecord> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const now = new Date().toISOString();
      const createdAt = input.createdAt ?? now;
      const updatedAt = input.updatedAt ?? now;
      database.exec('BEGIN IMMEDIATE');
      try {
        database
          .prepare(`
            INSERT INTO journal_entries (
              entry_id, game_id, move_no, source_artifact_id, concept_tags,
              board_snapshot, relevant_dialogue, player_note, mentor_reflection,
              confirmed_by_player, theme, spoiler_eligible, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(entry_id) DO UPDATE SET
              game_id = excluded.game_id,
              move_no = excluded.move_no,
              source_artifact_id = excluded.source_artifact_id,
              concept_tags = excluded.concept_tags,
              board_snapshot = excluded.board_snapshot,
              relevant_dialogue = excluded.relevant_dialogue,
              player_note = excluded.player_note,
              mentor_reflection = excluded.mentor_reflection,
              confirmed_by_player = excluded.confirmed_by_player,
              theme = excluded.theme,
              spoiler_eligible = excluded.spoiler_eligible,
              updated_at = excluded.updated_at
          `)
          .run(
            input.entryId,
            input.gameId,
            input.moveNo,
            input.sourceArtifactId,
            JSON.stringify(input.conceptTags),
            input.boardSnapshot,
            input.relevantDialogue,
            input.playerNote,
            input.mentorReflection,
            input.confirmedByPlayer ? 1 : 0,
            input.theme,
            input.spoilerEligible ? 1 : 0,
            createdAt,
            updatedAt,
          );
        this.bumpChangeGenerationWithDb(database);
        const row = database
          .prepare('SELECT * FROM journal_entries WHERE entry_id = ?')
          .get(input.entryId) as Record<string, unknown>;
        database.exec('COMMIT');
        return mapJournalEntryRow(row);
      } catch (error) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw error;
      }
    });
  }

  async patchJournalEntry(
    entryId: string,
    patch: PatchJournalEntryInput,
  ): Promise<JournalEntryRecord> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const updatedAt = patch.updatedAt ?? new Date().toISOString();
      const sets: string[] = ['updated_at = ?'];
      const params: Array<string | number | null> = [updatedAt];

      if (patch.conceptTags !== undefined) {
        sets.push('concept_tags = ?');
        params.push(JSON.stringify(patch.conceptTags));
      }
      if (patch.playerNote !== undefined) {
        sets.push('player_note = ?');
        params.push(patch.playerNote);
      }
      if (patch.mentorReflection !== undefined) {
        sets.push('mentor_reflection = ?');
        params.push(patch.mentorReflection);
      }
      if (patch.confirmedByPlayer !== undefined) {
        sets.push('confirmed_by_player = ?');
        params.push(patch.confirmedByPlayer ? 1 : 0);
      }
      params.push(entryId);

      database.exec('BEGIN IMMEDIATE');
      try {
        const info = database
          .prepare(`UPDATE journal_entries SET ${sets.join(', ')} WHERE entry_id = ?`)
          .run(...params);
        if (Number(info.changes) === 0) {
          throw new Error(`Journal entry "${entryId}" not found`);
        }
        this.bumpChangeGenerationWithDb(database);
        const row = database
          .prepare('SELECT * FROM journal_entries WHERE entry_id = ?')
          .get(entryId) as Record<string, unknown>;
        database.exec('COMMIT');
        return mapJournalEntryRow(row);
      } catch (err) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async getJournalEntry(entryId: string): Promise<JournalEntryRecord | null> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const row = database
        .prepare('SELECT * FROM journal_entries WHERE entry_id = ?')
        .get(entryId) as Record<string, unknown> | undefined;
      return row ? mapJournalEntryRow(row) : null;
    });
  }

  async listJournalEntries(
    filter?: ListJournalEntriesFilter,
  ): Promise<readonly JournalEntryRecord[]> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const conditions: string[] = [];
      const params: Array<string | number> = [];

      if (filter?.gameId !== undefined) {
        conditions.push('game_id = ?');
        params.push(filter.gameId);
      }
      if (filter?.theme !== undefined) {
        conditions.push('theme = ?');
        params.push(filter.theme);
      }
      if (filter?.spoilerEligible !== undefined) {
        conditions.push('spoiler_eligible = ?');
        params.push(filter.spoilerEligible ? 1 : 0);
      }
      if (filter?.confirmedOnly) {
        conditions.push('confirmed_by_player = 1');
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const limitClause = filter?.limit !== undefined ? 'LIMIT ?' : '';
      if (filter?.limit !== undefined) {
        params.push(filter.limit);
      }

      const rows = database
        .prepare(
          `SELECT * FROM journal_entries ${whereClause} ORDER BY updated_at DESC, created_at DESC ${limitClause}`,
        )
        .all(...params) as Array<Record<string, unknown>>;
      return rows.map(mapJournalEntryRow);
    });
  }

  async deleteJournalEntry(entryId: string): Promise<boolean> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      database.exec('BEGIN IMMEDIATE');
      try {
        const info = database.prepare('DELETE FROM journal_entries WHERE entry_id = ?').run(entryId);
        if (info.changes > 0) {
          this.bumpChangeGenerationWithDb(database);
        }
        database.exec('COMMIT');
        return info.changes > 0;
      } catch (error) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw error;
      }
    });
  }

  async listJobs(filter?: ListJobsFilter): Promise<readonly BackgroundJobRecord[]> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const conditions: string[] = [];
      const params: Array<string | number> = [];

      if (filter?.status !== undefined) {
        conditions.push('status = ?');
        params.push(filter.status);
      }
      if (filter?.gameId !== undefined) {
        conditions.push('game_id = ?');
        params.push(filter.gameId);
      }
      if (filter?.kind !== undefined) {
        conditions.push('kind = ?');
        params.push(filter.kind);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const limitClause = filter?.limit !== undefined ? 'LIMIT ?' : '';
      if (filter?.limit !== undefined) {
        params.push(filter.limit);
      }

      const rows = database
        .prepare(
          `SELECT * FROM jobs ${whereClause} ORDER BY created_at DESC, rowid DESC ${limitClause}`,
        )
        .all(...params) as Array<Record<string, unknown>>;
      return rows.map(mapJobRow);
    });
  }

  async getLatestJobForGame(gameId: string, kind: string): Promise<BackgroundJobRecord | null> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const row = database
        .prepare(
          'SELECT * FROM jobs WHERE game_id = ? AND kind = ? ORDER BY COALESCE(game_rev, -1) DESC, created_at DESC, rowid DESC LIMIT 1',
        )
        .get(gameId, kind) as Record<string, unknown> | undefined;
      return row ? mapJobRow(row) : null;
    });
  }

  async getLatestJobsByGame(
    gameIds: readonly string[],
    kind: string,
  ): Promise<ReadonlyMap<string, BackgroundJobRecord>> {
    if (gameIds.length === 0) return new Map();
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const uniqueIds = Array.from(new Set(gameIds));
      const placeholders = uniqueIds.map(() => '?').join(', ');
      const rows = database
        .prepare(`
          SELECT * FROM (
            SELECT *,
              ROW_NUMBER() OVER (PARTITION BY game_id ORDER BY COALESCE(game_rev, -1) DESC, created_at DESC, rowid DESC) AS rn
            FROM jobs
            WHERE kind = ? AND game_id IN (${placeholders})
          ) WHERE rn = 1
        `)
        .all(kind, ...uniqueIds) as Array<Record<string, unknown>>;
      const out = new Map<string, BackgroundJobRecord>();
      for (const row of rows) {
        const job = mapJobRow(row);
        if (job.gameId) out.set(job.gameId, job);
      }
      return out;
    });
  }

  async getJobStatusCounts(
    kind: string,
  ): Promise<Record<JobStatus, number>> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const rows = database
        .prepare('SELECT status, COUNT(*) AS cnt FROM jobs WHERE kind = ? GROUP BY status')
        .all(kind) as Array<{ status: unknown; cnt: unknown }>;
      const counts: Record<JobStatus, number> = {
        pending: 0,
        running: 0,
        completed: 0,
        failed: 0,
        cancelled: 0,
      };
      for (const row of rows) {
        const status = String(row.status) as JobStatus;
        if (Object.hasOwn(counts, status)) {
          counts[status] = Number(row.cnt);
        }
      }
      return counts;
    });
  }

  async getEarliestRunnableOrExpiredJobIso(kind: string): Promise<string | null> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const row = database
        .prepare(`
          SELECT MIN(next_at) AS earliest_iso FROM (
            SELECT run_after AS next_at FROM jobs
            WHERE kind = ? AND status = 'pending' AND attempts < max_attempts
            UNION ALL
            SELECT lease_until AS next_at FROM jobs
            WHERE kind = ? AND status = 'running' AND lease_until IS NOT NULL AND attempts < max_attempts
          )
        `)
        .get(kind, kind) as { earliest_iso: unknown } | undefined;
      return row?.earliest_iso !== null && row?.earliest_iso !== undefined
        ? String(row.earliest_iso)
        : null;
    });
  }

  async requeueJob(jobId: string, options?: RequeueJobOptions): Promise<BackgroundJobRecord> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const nowIso = new Date().toISOString();
      const conditions = ['job_id = ?'];
      const params: Array<string | number> = [nowIso, nowIso, jobId];
      if (options?.expectedStatuses && options.expectedStatuses.length > 0) {
        const placeholders = options.expectedStatuses.map(() => '?').join(', ');
        conditions.push(`status IN (${placeholders})`);
        params.push(...options.expectedStatuses);
      }
      if (options?.expectedGameRev !== undefined && options.expectedGameRev !== null) {
        conditions.push('game_rev = ?');
        params.push(options.expectedGameRev);
      }
      database.exec('BEGIN IMMEDIATE');
      try {
        const info = database
          .prepare(`
            UPDATE jobs
            SET status = 'pending',
                attempts = 0,
                run_after = ?,
                lease_until = NULL,
                lease_token = NULL,
                error = NULL,
                updated_at = ?
            WHERE ${conditions.join(' AND ')}
          `)
          .run(...params);
        if (Number(info.changes) === 0) {
          throw new Error(`Job "${jobId}" not eligible for requeue`);
        }
        this.bumpChangeGenerationWithDb(database);
        const row = database
          .prepare('SELECT * FROM jobs WHERE job_id = ?')
          .get(jobId) as Record<string, unknown>;
        database.exec('COMMIT');
        return mapJobRow(row);
      } catch (err) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async cancelJobsForGame(gameId: string, reason: string): Promise<number> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const nowIso = new Date().toISOString();
      database.exec('BEGIN IMMEDIATE');
      try {
        const info = database
          .prepare(`
            UPDATE jobs
            SET status = 'cancelled',
                lease_until = NULL,
                lease_token = NULL,
                error = ?,
                updated_at = ?
            WHERE game_id = ?
              AND status IN ('pending', 'running', 'failed')
          `)
          .run(reason, nowIso, gameId);
        if (Number(info.changes) > 0) {
          this.bumpChangeGenerationWithDb(database);
        }
        database.exec('COMMIT');
        return Number(info.changes);
      } catch (err) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async supersedeAndEnqueuePostGameReview(input: {
    readonly gameId: string;
    readonly gameRev: number;
    readonly idempotencyKey: string;
    readonly runAfter?: string;
    readonly maxAttempts?: number;
    readonly payload: string;
  }): Promise<EnqueueJobResult> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const now = new Date().toISOString();
      database.exec('BEGIN IMMEDIATE');
      try {
        const existing = database
          .prepare('SELECT * FROM jobs WHERE idempotency_key = ?')
          .get(input.idempotencyKey) as Record<string, unknown> | undefined;
        if (existing) {
          database.exec('COMMIT');
          return { job: mapJobRow(existing), created: false };
        }

        // If a higher revision job already exists (out-of-order delayed scheduler),
        // do NOT insert a row that could compete with or supersede it.
        const newer = database
          .prepare(
            "SELECT * FROM jobs WHERE game_id = ? AND kind = 'post_game_review' AND game_rev > ? ORDER BY game_rev DESC LIMIT 1",
          )
          .get(input.gameId, input.gameRev) as Record<string, unknown> | undefined;
        if (newer) {
          database.exec('COMMIT');
          return { job: mapJobRow(newer), created: false };
        }

        const cancelledInfo = database
          .prepare(`
            UPDATE jobs
            SET status = 'cancelled',
                lease_until = NULL,
                lease_token = NULL,
                error = 'Superseded by newer post-game exchange',
                updated_at = ?
            WHERE game_id = ?
              AND kind = 'post_game_review'
              AND status = 'pending'
              AND game_rev IS NOT NULL
              AND game_rev < ?
          `)
          .run(now, input.gameId, input.gameRev);

        const jobId = `job_${crypto.randomUUID()}`;
        database
          .prepare(`
            INSERT INTO jobs (
              job_id, idempotency_key, kind, game_id, game_rev, status, attempts,
              max_attempts, run_after, lease_until, lease_token, error, payload, created_at, updated_at
            ) VALUES (?, ?, 'post_game_review', ?, ?, 'pending', 0, ?, ?, NULL, NULL, NULL, ?, ?, ?)
          `)
          .run(
            jobId,
            input.idempotencyKey,
            input.gameId,
            input.gameRev,
            input.maxAttempts ?? 3,
            input.runAfter ?? now,
            input.payload,
            now,
            now,
          );
        if (Number(cancelledInfo.changes) >= 0) {
          this.bumpChangeGenerationWithDb(database);
        }
        const inserted = database
          .prepare('SELECT * FROM jobs WHERE job_id = ?')
          .get(jobId) as Record<string, unknown>;
        database.exec('COMMIT');
        return { job: mapJobRow(inserted), created: true };
      } catch (err) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async cancelPendingJobsBelowRev(
    gameId: string,
    kind: string,
    maxRevExclusive: number,
    reason: string,
  ): Promise<number> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const nowIso = new Date().toISOString();
      database.exec('BEGIN IMMEDIATE');
      try {
        const info = database
          .prepare(`
            UPDATE jobs
            SET status = 'cancelled',
                lease_until = NULL,
                lease_token = NULL,
                error = ?,
                updated_at = ?
            WHERE game_id = ?
              AND kind = ?
              AND status = 'pending'
              AND game_rev IS NOT NULL
              AND game_rev < ?
          `)
          .run(reason, nowIso, gameId, kind, maxRevExclusive);
        if (Number(info.changes) > 0) {
          this.bumpChangeGenerationWithDb(database);
        }
        database.exec('COMMIT');
        return Number(info.changes);
      } catch (err) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async enqueueJob(input: EnqueueJobInput): Promise<EnqueueJobResult> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      database.exec('BEGIN IMMEDIATE');
      try {
        const existing = database
          .prepare('SELECT * FROM jobs WHERE idempotency_key = ?')
          .get(input.idempotencyKey) as Record<string, unknown> | undefined;
        if (existing) {
          database.exec('COMMIT');
          return { job: mapJobRow(existing), created: false };
        }

        const jobId = input.jobId ?? `job_${crypto.randomUUID()}`;
        const now = new Date().toISOString();
        const runAfter = input.runAfter ?? now;
        const maxAttempts = input.maxAttempts ?? 3;
        const payload = input.payload ?? '{}';

        database
          .prepare(`
            INSERT INTO jobs (
              job_id, idempotency_key, kind, game_id, game_rev, status, attempts,
              max_attempts, run_after, lease_until, lease_token, error, payload, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, NULL, NULL, NULL, ?, ?, ?)
          `)
          .run(
            jobId,
            input.idempotencyKey,
            input.kind,
            input.gameId ?? null,
            input.gameRev ?? null,
            maxAttempts,
            runAfter,
            payload,
            now,
            now,
          );

        this.bumpChangeGenerationWithDb(database);

        const inserted = database
          .prepare('SELECT * FROM jobs WHERE job_id = ?')
          .get(jobId) as Record<string, unknown>;
        database.exec('COMMIT');
        return { job: mapJobRow(inserted), created: true };
      } catch (error) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw error;
      }
    });
  }

  async leaseNextJob(options?: LeaseNextJobOptions): Promise<LeasedBackgroundJobRecord | null> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      database.exec('BEGIN IMMEDIATE');
      try {
        const nowIso = options?.nowIso ?? new Date().toISOString();
        const leaseDurationMs = options?.leaseDurationMs ?? 60_000;
        const leaseUntil = new Date(Date.parse(nowIso) + leaseDurationMs).toISOString();

        const expireInfo = database
          .prepare(`
            UPDATE jobs
            SET status = 'failed',
                lease_until = NULL,
                lease_token = NULL,
                error = COALESCE(error, 'Worker lease expired after max attempts'),
                updated_at = ?
            WHERE status = 'running'
              AND lease_until IS NOT NULL
              AND lease_until < ?
              AND attempts >= max_attempts
          `)
          .run(nowIso, nowIso);
        if (expireInfo.changes > 0) {
          this.bumpChangeGenerationWithDb(database);
        }

        const conditions = [
          "((status = 'pending' AND run_after <= ?) OR (status = 'running' AND lease_until IS NOT NULL AND lease_until < ?))",
          'attempts < max_attempts',
        ];
        const params: Array<string | number> = [nowIso, nowIso];

        if (options?.kinds && options.kinds.length > 0) {
          const placeholders = options.kinds.map(() => '?').join(', ');
          conditions.push(`kind IN (${placeholders})`);
          params.push(...options.kinds);
        }

        const candidate = database
          .prepare(`
            SELECT job_id
            FROM jobs
            WHERE ${conditions.join(' AND ')}
            ORDER BY run_after ASC, created_at ASC
            LIMIT 1
          `)
          .get(...params) as { job_id: unknown } | undefined;

        if (!candidate) {
          database.exec('COMMIT');
          return null;
        }

        const jobId = String(candidate.job_id);
        const leaseToken = crypto.randomUUID();
        database
          .prepare(`
            UPDATE jobs
            SET status = 'running',
                attempts = attempts + 1,
                lease_until = ?,
                lease_token = ?,
                updated_at = ?
            WHERE job_id = ?
          `)
          .run(leaseUntil, leaseToken, nowIso, jobId);

        this.bumpChangeGenerationWithDb(database);

        const updated = database
          .prepare('SELECT * FROM jobs WHERE job_id = ?')
          .get(jobId) as Record<string, unknown>;
        database.exec('COMMIT');
        return { ...mapJobRow(updated), leaseToken };
      } catch (error) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw error;
      }
    });
  }

  async renewJobLease(
    jobId: string,
    leaseToken: string,
    leaseDurationMs = 60_000,
    nowIsoArg?: string,
  ): Promise<boolean> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      const nowIso = nowIsoArg ?? new Date().toISOString();
      const nextLeaseUntil = new Date(Date.parse(nowIso) + leaseDurationMs).toISOString();
      database.exec('BEGIN IMMEDIATE');
      try {
        const info = database
          .prepare(`
            UPDATE jobs
            SET lease_until = ?,
                updated_at = ?
            WHERE job_id = ?
              AND status = 'running'
              AND lease_token = ?
              AND (lease_until IS NULL OR lease_until >= ?)
          `)
          .run(nextLeaseUntil, nowIso, jobId, leaseToken, nowIso);
        database.exec('COMMIT');
        return Number(info.changes) > 0;
      } catch (err) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async completeJob(
    jobId: string,
    leaseTokenOrOptions?: string | CompleteJobOptions,
    nowIsoArg?: string,
  ): Promise<BackgroundJobRecord> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      let leaseToken: string | undefined;
      let nowIso = nowIsoArg;
      if (typeof leaseTokenOrOptions === 'object' && leaseTokenOrOptions !== null) {
        leaseToken = leaseTokenOrOptions.leaseToken;
        nowIso = leaseTokenOrOptions.nowIso ?? nowIso;
      } else if (typeof leaseTokenOrOptions === 'string') {
        if (nowIsoArg === undefined && /^\d{4}-\d{2}-\d{2}T/.test(leaseTokenOrOptions)) {
          nowIso = leaseTokenOrOptions;
        } else {
          leaseToken = leaseTokenOrOptions;
        }
      }
      const updatedAt = nowIso ?? new Date().toISOString();

      database.exec('BEGIN IMMEDIATE');
      try {
        const existing = database
          .prepare('SELECT status, lease_token, lease_until FROM jobs WHERE job_id = ?')
          .get(jobId) as { status: unknown; lease_token: unknown; lease_until: unknown } | undefined;
        if (!existing) {
          throw new Error(`Job "${jobId}" not found`);
        }
        const expired =
          existing.lease_until !== null && String(existing.lease_until) < updatedAt;
        if (
          leaseToken !== undefined &&
          (String(existing.status) !== 'running' || existing.lease_token !== leaseToken || expired)
        ) {
          throw new Error(`Job lease lost for "${jobId}"`);
        }

        database
          .prepare(
            "UPDATE jobs SET status = 'completed', lease_until = NULL, lease_token = NULL, error = NULL, updated_at = ? WHERE job_id = ?",
          )
          .run(updatedAt, jobId);
        this.bumpChangeGenerationWithDb(database);
        const row = database
          .prepare('SELECT * FROM jobs WHERE job_id = ?')
          .get(jobId) as Record<string, unknown>;
        database.exec('COMMIT');
        return mapJobRow(row);
      } catch (err) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw err;
      }
    });
  }

  async failJob(
    jobId: string,
    error: string,
    optionsOrNextRunAfterIso?: string | FailJobOptions,
    leaseTokenArg?: string,
  ): Promise<BackgroundJobRecord> {
    return queueDatabaseWork(async () => {
      const database = await this.openDatabase();
      let retryDelayMs = 0;
      let nowIso: string | undefined;
      let explicitNextRunAfter: string | undefined;
      let leaseToken = leaseTokenArg;
      if (typeof optionsOrNextRunAfterIso === 'object' && optionsOrNextRunAfterIso !== null) {
        retryDelayMs = optionsOrNextRunAfterIso.retryDelayMs ?? 0;
        nowIso = optionsOrNextRunAfterIso.nowIso;
        explicitNextRunAfter = optionsOrNextRunAfterIso.nextRunAfterIso;
        leaseToken = optionsOrNextRunAfterIso.leaseToken ?? leaseToken;
      } else if (typeof optionsOrNextRunAfterIso === 'string') {
        explicitNextRunAfter = optionsOrNextRunAfterIso;
      }

      database.exec('BEGIN IMMEDIATE');
      try {
        const existing = database
          .prepare('SELECT status, attempts, max_attempts, lease_token, lease_until FROM jobs WHERE job_id = ?')
          .get(jobId) as
          | {
              status: unknown;
              attempts: unknown;
              max_attempts: unknown;
              lease_token: unknown;
              lease_until: unknown;
            }
          | undefined;
        if (!existing) {
          throw new Error(`Job "${jobId}" not found`);
        }
        const resolvedNowIso = nowIso ?? new Date().toISOString();
        const expired =
          existing.lease_until !== null && String(existing.lease_until) < resolvedNowIso;
        if (
          leaseToken !== undefined &&
          (String(existing.status) !== 'running' || existing.lease_token !== leaseToken || expired)
        ) {
          throw new Error(`Job lease lost for "${jobId}"`);
        }

        const attempts = Number(existing.attempts);
        const maxAttempts = Number(existing.max_attempts);
        const shouldRetry = attempts < maxAttempts;
        const nextStatus: JobStatus = shouldRetry ? 'pending' : 'failed';
        const runAfter = shouldRetry
          ? (explicitNextRunAfter ??
            new Date(Date.parse(resolvedNowIso) + retryDelayMs).toISOString())
          : resolvedNowIso;

        database
          .prepare(`
            UPDATE jobs
            SET status = ?,
                run_after = CASE WHEN ? THEN ? ELSE run_after END,
                lease_until = NULL,
                lease_token = NULL,
                error = ?,
                updated_at = ?
            WHERE job_id = ?
          `)
          .run(nextStatus, shouldRetry ? 1 : 0, runAfter, error, resolvedNowIso, jobId);

        this.bumpChangeGenerationWithDb(database);

        const row = database
          .prepare('SELECT * FROM jobs WHERE job_id = ?')
          .get(jobId) as Record<string, unknown>;
        database.exec('COMMIT');
        return mapJobRow(row);
      } catch (err) {
        if (database.isTransaction) database.exec('ROLLBACK');
        throw err;
      }
    });
  }
}
