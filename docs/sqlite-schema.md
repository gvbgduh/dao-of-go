# Dao of Go — Relational SQLite Schema (`SQLITE_SCHEMA_VERSION = 2`)

> **Document Role:** Durable data-model specification for the optional single-file relational SQLite database (`data/dao-of-go.sqlite`, `SQLITE_SCHEMA_VERSION = 2`), covering connection PRAGMAs, concurrency/transaction guarantees, entity-relationship schema, indexes, lossless round-trip serialization, legacy migration (`npm run migrate:sqlite`), and integrity verification (`npm run db:check`). Companion to [backend-services.md](./backend-services.md), [design-overview.md](./design-overview.md), and [historical-intelligence-design.md](./historical-intelligence-design.md).
>
> **Storage Mode Note (`D5 (Persistence backend)`):** Atomic local JSON under `.gitignore`d `data/games/` (`JsonFileGameRepository`) remains the default zero-config backend. Setting `DAO_OF_GO_STORAGE=sqlite` enables `SqliteGameRepository` (`apps/server/src/repository/sqlite-repository.ts`, schema in `apps/server/src/repository/sqlite-schema.ts`). Core game, telemetry, backup, and post-game intelligence tables (`artifacts`, `artifact_heads`, `artifact_dependencies`, `artifacts_fts`, `journal_entries`, `jobs`) are all live in `SQLITE_SCHEMA_VERSION = 2` (`M8-2 (Relational SQLite migration)` + `M9 (Historical intelligence pipeline)`).

---

## 1. Engine, File Permissions, PRAGMAs & Transaction Concurrency

When `DAO_OF_GO_STORAGE=sqlite`, `SqliteGameRepository` opens `DAO_OF_GO_SQLITE_PATH` (defaulting to `<dataDir>/../dao-of-go.sqlite`) via Node 26 built-in **`node:sqlite`** (`DatabaseSync`). Before opening the file, `openDatabase()` creates the file (when not `:memory:`) with private `0o600` POSIX permissions so SQLite and its WAL/SHM sidecars start restricted to the local OS user, then applies `SQLITE_CONNECTION_PRAGMAS`:

```sql
PRAGMA busy_timeout = 5000;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA foreign_keys = ON;
```

- **Serialized Async Work Queue (`queueDatabaseWork`):** All in-process writes and transactional reads execute sequentially through `queueDatabaseWork` so concurrent HTTP handlers and background tasks never interleave across `DatabaseSync` transactions or deadlock on `SQLITE_BUSY`.
- **Transaction Boundaries:**
  - Mutations run inside `BEGIN IMMEDIATE ... COMMIT` transactions with automatic `ROLLBACK` on error.
  - `loadGame` runs inside an atomic `BEGIN ... COMMIT` snapshot across `games`, `game_moves`, `game_turns`, and `banter_entries`.
- **Migration Safety (`v1 -> v2`):** When opening a legacy `v1` database whose `games` table lacks `revision`, `openDatabase()` executes an atomic `BEGIN IMMEDIATE` migration renaming `games` to `games_legacy_v1`, creating the `v2` schema, writing each normalized game via `writeGameWithDb`, re-reading via `readGameWithDb` and asserting `isDeepStrictEqual(verified, game)` before running `DROP TABLE games_legacy_v1`. Legacy JSON-to-SQLite migration (`npm run migrate:sqlite`) reads `data/games/*.json` non-destructively, leaving original JSON files untouched.

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    schema_migrations {
        INTEGER version PK
        TEXT applied_at
    }

    games {
        TEXT game_id PK
        INTEGER schema_version
        INTEGER revision
        TEXT phase
        TEXT terminal_reason
        TEXT flow
        TEXT opponent_mode
        INTEGER board_size
        TEXT ruleset_preset
        REAL komi
        INTEGER handicap
        TEXT persona_id
        TEXT human_sl_profile
        TEXT explicit_rank_override
        TEXT player_color
        TEXT engine_mode
        TEXT theme
        INTEGER spoilers_enabled
        TEXT coaching_frequency
        TEXT remark_style
        INTEGER recommendation_count
        TEXT ai_provider_id
        TEXT ai_model
        TEXT ai_thinking_level
        TEXT winner
        REAL margin
        INTEGER move_count
        INTEGER latest_event_id
        TEXT rules_json
        TEXT settings_extra_json
        TEXT dead_stones_json
        TEXT final_score_json
        TEXT revision_checkpoints_json
        TEXT created_at
        TEXT updated_at
    }

    game_moves {
        TEXT game_id PK, FK "-> games.game_id ON DELETE CASCADE"
        INTEGER move_number PK
        TEXT color
        INTEGER vertex_x
        INTEGER vertex_y
        TEXT sgf_coord
        TEXT gtp_coord
        INTEGER is_pass
        INTEGER captured_count
    }

    game_turns {
        TEXT game_id PK, FK "-> games.game_id ON DELETE CASCADE"
        TEXT turn_id PK
        INTEGER seq
        INTEGER turn_number
        TEXT request_id
        TEXT attempt_id
        INTEGER pre_turn_revision
        INTEGER game_revision
        TEXT phase
        TEXT player_color
        INTEGER player_move_number
        TEXT player_move_gtp
        TEXT player_move_sgf
        INTEGER player_captured_count
        TEXT player_message
        TEXT ai_color
        INTEGER ai_move_number
        TEXT ai_move_gtp
        TEXT ai_move_sgf
        INTEGER ai_captured_count
        TEXT selected_candidate_id
        TEXT ai_message
        TEXT ai_mood
        TEXT ai_coaching
        INTEGER fallback_used
        TEXT fallback_reason
        TEXT player_move_quality
        REAL player_score_loss
        REAL player_winrate_before
        REAL player_winrate_after
        REAL player_score_lead_before
        REAL player_score_lead_after
        REAL player_root_score_swing
        REAL player_human_policy
        INTEGER player_visits
        INTEGER player_move_visits
        INTEGER player_is_self_atari
        INTEGER player_is_ko_capture
        INTEGER player_adjacent_atari_count
        TEXT player_unknown_reason
        INTEGER rec_available
        INTEGER rec_shown_at_commit
        INTEGER rec_revealed_during_turn
        INTEGER rec_count_shown
        INTEGER rec_matched_shown_coord
        TEXT rec_move_source
        TEXT rec_telemetry_source
        TEXT rec_shown_coords_json
        TEXT player_assessment_detail_json
        TEXT ai_assessment_detail_json
        TEXT recommended_next_moves_json
        TEXT candidate_selection_telemetry_json
        TEXT candidate_shortlist_json
        TEXT null_fields_json
        TEXT created_at
        TEXT updated_at
    }

    undo_events {
        TEXT game_id PK, FK "-> games.game_id ON DELETE CASCADE"
        TEXT undo_id PK
        INTEGER seq
        INTEGER from_revision
        INTEGER to_revision
        INTEGER from_move_count
        INTEGER to_move_count
        INTEGER undone_move_count
        INTEGER undone_turn_count
        INTEGER undone_banter_count
        TEXT undone_moves_json
        TEXT undone_turns_json
        TEXT undone_banter_json
        TEXT undone_at
    }

    banter_entries {
        TEXT game_id PK, FK "-> games.game_id ON DELETE CASCADE"
        INTEGER seq PK
        TEXT entry_id
        INTEGER turn_number
        TEXT turn_id
        INTEGER game_revision
        TEXT speaker_role
        TEXT speaker_name
        TEXT message
        TEXT mood
        TEXT coaching
        TEXT theme
        TEXT persona_id
        INTEGER contains_reminiscence_lore
        TEXT provider_id
        TEXT model
        INTEGER fallback_used
        TEXT fallback_reason
        TEXT null_fields_json
        TEXT created_at
    }

    artifacts {
        TEXT artifact_id PK
        TEXT category "UNIQUE(category, scope_key, version)"
        TEXT scope_key "UNIQUE(category, scope_key, version)"
        INTEGER version "UNIQUE(category, scope_key, version)"
        INTEGER parent_version
        TEXT game_id
        INTEGER game_rev
        REAL confidence
        TEXT coverage
        TEXT model_meta
        TEXT theme
        INTEGER spoiler_eligible
        TEXT summary
        TEXT payload
        TEXT created_at
    }

    artifact_heads {
        TEXT category PK
        TEXT scope_key PK
        TEXT artifact_id FK "-> artifacts.artifact_id ON DELETE CASCADE"
        INTEGER version
        TEXT updated_at
    }

    artifact_dependencies {
        TEXT artifact_id PK, FK "-> artifacts.artifact_id ON DELETE CASCADE"
        TEXT source_game_id PK
        INTEGER source_game_rev PK
        TEXT source_artifact_id
    }

    artifacts_fts {
        TEXT artifact_id "Virtual FTS5 UNINDEXED (logical)"
        TEXT category "Virtual FTS5 indexed"
        TEXT scope_key "Virtual FTS5 indexed"
        TEXT summary "Virtual FTS5 indexed"
    }

    journal_entries {
        TEXT entry_id PK
        TEXT game_id
        INTEGER move_no
        TEXT source_artifact_id
        TEXT concept_tags
        TEXT board_snapshot
        TEXT relevant_dialogue
        TEXT player_note
        TEXT mentor_reflection
        INTEGER confirmed_by_player
        TEXT theme
        INTEGER spoiler_eligible
        TEXT created_at
        TEXT updated_at
    }

    jobs {
        TEXT job_id PK
        TEXT idempotency_key UK
        TEXT kind
        TEXT game_id
        INTEGER game_rev
        TEXT status
        INTEGER attempts
        INTEGER max_attempts
        TEXT run_after
        TEXT lease_until
        TEXT lease_token
        TEXT error
        TEXT payload
        TEXT created_at
        TEXT updated_at
    }

    backup_meta {
        TEXT key PK
        INTEGER value_int
    }

    backup_runs {
        TEXT run_id PK
        TEXT trigger
        TEXT status
        TEXT started_at
        TEXT finished_at
        TEXT snapshot_sha256
        INTEGER integrity_ok
        INTEGER games_count
        INTEGER turns_count
        INTEGER artifacts_count
        INTEGER journal_count
        INTEGER db_bytes
        INTEGER change_generation
        TEXT commit_sha
        TEXT error
    }

    games ||--o{ game_moves : "has"
    games ||--o{ game_turns : "has"
    games ||--o{ undo_events : "records"
    games ||--o{ banter_entries : "has"
    artifacts ||--o{ artifact_heads : "referenced by (app invariant 1 head)"
    artifacts ||--o{ artifact_dependencies : "depends on"
    artifacts ||--o| artifacts_fts : "indexed in (repo-synced, no SQL FK)"
```

---

## 3. Table, Index & Constraint Reference

All `13` relational tables are `STRICT`, accompanied by `1` virtual FTS5 table (`artifacts_fts`, whose column types shown above are conceptual—FTS5 does not enforce SQL `STRICT` storage classes). `openDatabase()` applies an idempotent `v2` boot upgrade creating `undo_events` (and `idx_undo_events_game_seq`) plus adding `game_turns.candidate_selection_telemetry_json` when opening an earlier `v2` database without bumping `SQLITE_SCHEMA_VERSION`:

| Group | Table | Primary Key | Foreign Keys / Constraints | Secondary Indexes & Purpose |
| --- | --- | --- | --- | --- |
| **Core Live Game** | `schema_migrations` | `version` | — | Records `SQLITE_SCHEMA_VERSION = 2` |
| **Core Live Game** | `games` | `game_id` | — | Canonical game header, `revision`, `latest_event_id`, `rules_json`, `settings_extra_json`, `dead_stones_json`, `final_score_json`, `revision_checkpoints_json` |
| **Core Live Game** | `game_moves` | `(game_id, move_number)` | `game_id -> games(game_id) ON DELETE CASCADE` | Ordered stone/pass move prefix (`vertex_x`, `vertex_y`, `sgf_coord`, `gtp_coord`, `is_pass`, `captured_count`) |
| **Core Live Game** | `game_turns` | `(game_id, turn_id)` | `game_id -> games(game_id) ON DELETE CASCADE` | `idx_game_turns_game_seq(game_id, seq)` for ordered reconstruction; `idx_game_turns_quality_rec(player_move_quality, rec_shown_at_commit)` for analytics; stores flattened `player_*` assessment, `rec_*` telemetry (`M8-1 (Recommendation telemetry & unassisted coaching)`), and `candidate_selection_telemetry_json` |
| **Core Live Game** | `undo_events` | `(game_id, undo_id)` | `game_id -> games(game_id) ON DELETE CASCADE` | `idx_undo_events_game_seq(game_id, seq)`; retains full undone moves, analysis-grade `undone_turns_json`, and untruncated verbatim `undone_banter_json` per takeback (never leaked in `GameSnapshot`) |
| **Core Live Game** | `banter_entries` | `(game_id, seq)` | `game_id -> games(game_id) ON DELETE CASCADE` | `idx_banter_persona_theme_lore(persona_id, theme, contains_reminiscence_lore)` for persona/theme/spoiler-scoped queries |
| **Intelligence & Jobs** *(live via `M8-2 (Relational SQLite migration)` + `M9 (Historical intelligence pipeline)`)* | `artifacts` | `artifact_id` | `UNIQUE(category, scope_key, version)` | Immutable versioned derived artifacts across 7 categories (`game_review` incl. `gameplayFingerprint`, `postGameDiscussion`, `coachingDigest`; `journal_candidate`; `perception_delta`; `concept`; `tendency`; `persona_memory`; `context_pack`) with `parent_version`, `confidence`, `coverage`, `model_meta`, `theme`, `spoiler_eligible`, `summary`, and `payload` |
| **Intelligence & Jobs** | `artifact_heads` | `(category, scope_key)` | `artifact_id -> artifacts(artifact_id) ON DELETE CASCADE` | Atomic latest-pointer table updated alongside `artifacts` inserts or `rollbackArtifactHead` |
| **Intelligence & Jobs** | `artifact_dependencies` | `(artifact_id, source_game_id, source_game_rev)` | `artifact_id -> artifacts(artifact_id) ON DELETE CASCADE` | Tracks `(source_game_id, source_game_rev, source_artifact_id)` provenance lineage |
| **Intelligence & Jobs** | `artifacts_fts` | Virtual FTS5 | `artifact_id UNINDEXED` | `tokenize='porter unicode61'`; maintained inside `publishArtifact`, queried via `searchArtifactsFts` joining `artifacts` ordered by `bm25(artifacts_fts)` |
| **Intelligence & Jobs** | `journal_entries` | `entry_id` | — | Independent player-owned notes (survive undo & game deletion): `concept_tags`, `board_snapshot`, `relevant_dialogue`, `player_note`, `mentor_reflection`, `confirmed_by_player`, `theme`, `spoiler_eligible` *(API responses also compute optional `playerNoteProjected` without altering SQLite schema v2)* |
| **Intelligence & Jobs** | `jobs` | `job_id` | `idempotency_key UNIQUE NOT NULL` | `idx_jobs_status_run_after(status, run_after)`; supports lease fencing via `lease_until` + `lease_token`, `attempts`, `max_attempts`, and exponential backoff |
| **Backup & Tracking** | `backup_meta` | `key` | — | Seeds `'change_generation' = 0`; incremented atomically on every game, artifact, head rollback, journal, or job state mutation |
| **Backup & Tracking** | `backup_runs` | `run_id` | — | Audits `trigger`, `status`, `snapshot_sha256`, `integrity_ok`, table counts, `db_bytes`, `change_generation`, `commit_sha`, and sanitized `error` |

---

## 4. Lossless Serialization, Integrity Checks & Snapshots

- **Deduplicated `rules_json` Normalization:** `rules_json` is persisted once per game row in `games`. `serializeAssessmentDetail` strips repeated `assessment.rules` from `player_assessment_detail_json` and `ai_assessment_detail_json` whenever `isDeepStrictEqual(assessment.rules, game.rules)` holds; `deserializeAssessmentDetail` rehydrates `rules` from the parent game row on read.
- **Optional Property & Explicit `null` Parity (`settings_extra_json`, `null_fields_json`):**
  - `settings_extra_json` preserves `presentOptionalKeys`, `proceduralPersona`, unexpected nested fields (`extraFields`), `__aiConfigExtra`, `__spoilerExtra`, and `__hasEmptyUndoneBranches` (so explicit `undoneBranches: []` round-trips losslessly distinct from omitted `undefined`) so `StoredGame` objects round-trip identically without fabricating missing optional keys.
  - `null_fields_json` on `game_turns` and `banter_entries` distinguishes explicit JSON `null` values (e.g., `fallbackReason: null`, `recMatchedShownCoord: null`, `coaching: null`, `model: null`) from omitted (`undefined`) fields.
- **Telemetry Backfill Boundary:** For historical pre-telemetry JSON records, `migrate.ts` supports an opt-in transform (`applyOwnerLegacyRecommendationBackfill`, enabled via `npm run migrate:sqlite -- --owner-legacy-backfill`) without overwriting existing `live_client` telemetry or mutating source JSON files.
- **Integrity Checking & Online Snapshots (`npm run db:check`, `BackupService`):**
  - `checkIntegrity('quick' | 'full')` executes `PRAGMA quick_check` or `PRAGMA integrity_check`, runs `PRAGMA foreign_key_check`, checks `schemaVersion >= SQLITE_SCHEMA_VERSION`, and reports live table row counts plus `dbBytes` (`scripts/db-check.mjs` opens the database read-only when inspecting a live database).
  - `createOnlineSnapshot(destPath)` uses `node:sqlite` `backup(database, destPath)` to produce a self-contained, consistent snapshot safe to verify with read-only `PRAGMA integrity_check` and push via [BackupService](./backend-services.md#5-flow-4-private-github-backup-integrity-verification--recovery-readiness).
