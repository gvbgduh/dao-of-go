# Dao of Go — Backend Services, Runtime Flows & SQLite Schema

> **Document Role:** Durable implementation-level reference for the backend service topology, HTTP/SSE contracts, relational SQLite `v2` schema, turn/ask/undo/scoring lifecycles, and private GitHub LFS backup & verification pipeline. Companion to [design-overview.md](./design-overview.md) and [historical-intelligence-design.md](./historical-intelligence-design.md).
>
> **Implementation Status:**
> - **Implemented & Live (`M0 (Foundation & design)` – `M8 (Telemetry, Relational SQLite & Private Backup)`):** `createAppServer`, `GameService`, `SseHub`, `KataGoSupervisor`, `OfflineDemoEngineAdapter`, `AiOrchestrator`, `SqliteGameRepository` (`v2` `STRICT` schema + `v1 -> v2` live migration), `JsonFileGameRepository`, and `BackupService` (optional private Git LFS backup + `npm run backup:verify`).
> - **Planned (`M9 (Historical intelligence pipeline)`):** Post-scoring review queue trigger, worker lease execution over `jobs`, incremental map-reduce pipelines publishing to `artifacts` / `artifact_heads` / `artifact_dependencies` / `artifacts_fts`, player journal UI over `journal_entries`, and progressive retrieval into `AiOrchestrator`.

---

## 1. Backend Service Topology & What `GameService` Does

`GameService` (`apps/server/src/http/game-service.ts`) is the central backend coordinator invoked by every game-scoped HTTP handler in `createAppServer` (`apps/server/src/http/server.ts`). HTTP handlers never mutate Go boards, run engine queries, or write SQLite directly: `server.ts` enforces the `256 KiB` JSON body limit, validates `Tailscale-User-Login` allowlists, serves static SPA assets from `DAO_OF_GO_STATIC_DIR`, and delegates all domain work to `GameService`.

`GameService` orchestrates five backend collaborators:

1. **Deterministic Go Rules & Engine Assessment (`@dao-of-go/go-core`):** Replays and validates moves via `GoGameSession` (positional superko, captures, ruleset presets, Chinese/Japanese/AGA/NZ/Tromp-Taylor scoring via `proposeDeadGroupsFromOwnership` and `confirmAndScoreDeadProposal`) and queries `KataGoSupervisor` (`Human-SL` policy sampling, position analysis, post-AI `recommendedNextMoves`, background `ponderPosition`, dead-stone ownership) or the zero-binary `OfflineDemoEngineAdapter` fallback.
2. **AI Narrative & Coaching (`AiOrchestrator`):** Invokes `apps/server/src/ai/orchestrator.ts` (`narrateTurn`, `narrateCommentTurn`, `answerQuestion`, `probeHarnesses`) backed by `buildMaxContextPrompt` (`apps/server/src/ai/prompt-builder.ts`) and local CLI/Ollama/BYOK/Offline Demo providers.
3. **Durable Persistence (`GameRepository`):** Commits state via `SqliteGameRepository` (`apps/server/src/repository/sqlite-repository.ts`) or `JsonFileGameRepository` (`apps/server/src/repository/json-file-repository.ts`), enforcing `expectedGameRevision` compare-and-swap (CAS), `requestId` idempotency, `attemptId` worker fencing, two-stage turn commits (`engine_pending -> narration_pending -> complete`), and SGF export.
4. **Resumable Real-Time Streaming (`SseHub`):** Coordinates with `apps/server/src/http/sse-hub.ts` to reserve monotonic `eventId` values, persist `latestEventId` before broadcast, maintain per-game `256`-event ring buffers, and replay missed events on `Last-Event-ID` / `?afterEventId=` reconnects.
5. **Private Snapshot Backup (`BackupService`):** Triggers non-blocking post-completion backups (`scheduleBackup('game_completed')`) and startup/game-start catch-up (`catchUpIfNeeded`) via `apps/server/src/backup/backup-service.ts`.

### Cross-Cutting Projection Boundary (Theme & Spoiler Isolation)

`GameService` enforces server-side projection across every read and broadcast surface (`buildSnapshot`, `playTurn`, `askQuestion`, `updateSettings`, and `SseHub` replay):

- `projectSettings` strips `proceduralPersona` when `settings.theme === 'classic'`.
- `isBanterEntryHiddenBySettings` and `projectEligibleBanter` suppress `xianxia`-tagged or Xianxia-termed entries in `classic` mode, map AI speaker names to `classicCounterpartName`, and hide entries flagged with `containsReminiscenceLore` or matched by `containsSpoilerOrLoreTerms` whenever `theme === 'classic'` or `D8 (Spoiler Mode toggle)` (`spoilersEnabled`) is `false`.
- `projectTurnRecord` redacts `playerMessage`, `aiMessage`, and `aiCoaching` on `TurnRecord` snapshots using the same rules, while preserving explicit `resume` compatibility when a client echoes a redacted message.
- `projectBufferedSseEvent` and `buildProjectedAskResult` redact buffered `narration_delta`, `ask_completed`, and `game_updated` (`action: 'settings'`) payloads against the game's current settings so mid-match theme or spoiler toggles never leak hidden prose on reconnect.

### Backend Service Topology

```mermaid
flowchart TB
    subgraph Client["Browser Client (apps/web)"]
        HUB["EntryHub"]
        MATCH["MatchView & MatchSettingsDrawer"]
        CTRL["useGameController & recommendationTelemetry"]
    end

    subgraph Edge["Tailscale & Loopback HTTP (:8445 -> 127.0.0.1:5179)"]
        BOOT["Bootstrap (index.ts)"]
        HTTP["createAppServer (server.ts)"]
    end

    subgraph Core["GameService Coordinator (game-service.ts)"]
        GS["GameService (CAS, Idempotency & Projection Boundary)"]
    end

    subgraph Collaborators["Backend Collaborators"]
        ENG["GoGameSession + KataGoSupervisor / OfflineDemoEngineAdapter"]
        AI["AiOrchestrator + buildMaxContextPrompt"]
        REPO["SqliteGameRepository / JsonFileGameRepository"]
        SSE["SseHub (Per-Game Ring Buffer & Streams)"]
        BAK["BackupService (Single-Flight Git LFS Snapshots)"]
    end

    subgraph Storage["Durable Storage & Remote"]
        JSON["JSON Files (data/games/)"]
        SQL["SQLite DB (data/dao-of-go.sqlite)"]
        REMOTE["Private GitHub Repo (<owner>/<private-backup-repo>)"]
    end

    HUB --> HTTP
    MATCH --> CTRL
    CTRL --> HTTP
    SSE -->|"SSE Stream"| CTRL
    BOOT --> HTTP
    HTTP --> GS
    GS --> ENG
    GS --> AI
    GS --> REPO
    GS --> SSE
    GS --> BAK
    REPO -->|"Default storage"| JSON
    REPO -->|"DAO_OF_GO_STORAGE=sqlite"| SQL
    BAK -->|"Online backup() Snapshot (SQLite only)"| SQL
    BAK -->|"Git LFS or Git Push (if configured)"| REMOTE
```

### HTTP API & Error Mapping Reference

`createAppServer` (`apps/server/src/http/server.ts`) routes static files and `/api/*` endpoints in strict trust-boundary order:

| Endpoint | Method | Auth / Trust Order | Purpose & Response Behavior |
| --- | --- | --- | --- |
| `/api/health` | `GET` | Before Tailscale allowlist | Returns `{ ok, runtime, nodeVersion, kataGoAvailable }` plus optional `storage?`, `dbIntegrityOk?` (SQLite), and `backupWarning?` (`'Backup needs attention'` or `null` when backup is configured) |
| `/api/backup/status` | `GET` | After Tailscale allowlist | Returns `BackupStatusResponse` (`configured`, `repoUrl`, `autoBackupEnabled`, `inProgress`, `pendingChanges`, `consecutiveFailures`, `lastSuccessAt`, `lastRun`, `warning`) |
| `/api/backup/run` | `POST` | After Tailscale allowlist | Triggers manual `backupService.runBackup('manual')`; `400 BackupNotConfigured` when unset; `502` with status if run fails |
| `/api/providers` | `GET` | After Tailscale allowlist | Lists `kataGoAvailable` and configured `AiOrchestrator` provider statuses |
| `/api/providers/probe` | `POST` | After Tailscale allowlist | Runs `orchestrator.probeHarnesses()`, persists probe cache via `onProvidersProbed`, returns `{ probes }` |
| `/api/roster` | `GET` | After Tailscale allowlist | Query `?theme=xianxia\|classic&spoilers=true\|false`; returns `projectPublicRosterSummary` |
| `/api/games` | `GET`, `POST` | After Tailscale allowlist | `GET` returns `{ games: GameListSummary[] }`; `POST` validates rules/persona/settings, plays optional AI opening move, returns `201 { snapshot }` |
| `/api/games/:gameId` | `DELETE` | After Tailscale allowlist | Invalidates active KataGo work for the game, deletes record, closes SSE streams, returns `{ deleted: true, gameId }` |
| `/api/games/:gameId/snapshot` | `GET` | After Tailscale allowlist | Returns projected `{ snapshot }` (`GameSnapshot`) |
| `/api/games/:gameId/turns` | `POST` | After Tailscale allowlist | Executes two-stage durable turn (`PlayTurnRequest` -> `PlayTurnResponse`) |
| `/api/games/:gameId/ask` | `POST` | After Tailscale allowlist | Executes zero-board-mutation `AskQuestionRequest` -> `AskQuestionResponse` |
| `/api/games/:gameId/undo` | `POST` | After Tailscale allowlist | Reverts to `targetRevision` or `targetMoveCount`, returns `{ snapshot }` |
| `/api/games/:gameId/scoring` | `POST` | After Tailscale allowlist | Handles `propose`, `set_dead`, `dispute`, and `finalize` scoring actions |
| `/api/games/:gameId/settings` | `PATCH` | After Tailscale allowlist | Updates persona, rank override, theme, `D8 (Spoiler Mode toggle)`, engine/AI config, or pre-move `rulesetPreset` |
| `/api/games/:gameId/sgf` | `GET` | After Tailscale allowlist | Exports downloadable SGF (`Content-Type: application/x-go-sgf; charset=utf-8`) |
| `/api/games/:gameId/events` | `GET` | After Tailscale allowlist | Opens a resumable `text/event-stream` SSE response (`Last-Event-ID` or `?afterEventId=`) |

| HTTP Status | Error Codes / Conditions | Response Notes |
| --- | --- | --- |
| `400` | `InvalidJsonError`, `HttpValidationError`, `InvalidGameIdError`, `InvalidSseCursorError`, `AiShortlistPreconditionError`, `BackupNotConfigured` | `{ error, code }` |
| `403` | `Forbidden` | `Tailscale-User-Login` missing or absent from `allowedTailscaleUsers` |
| `404` | `GameNotFoundError`, unknown API/static routes | `{ error, code }` or `{ error: 'Not found' }` |
| `405` | Unsupported HTTP method on matched route | `{ error: 'Method not allowed' }` |
| `409` | `RevisionConflictError`, `SupersededAttemptError`, `IdempotencyMismatchError`, `InvalidTurnStateError` | Includes fresh projected `snapshot` (`{ error, code, snapshot }`) for client resync |
| `413` | `PayloadTooLargeError` | JSON body `> 256 KiB`; responds with `Connection: close` |
| `500` | Unhandled server exception (`InternalError`) | Generic error message; never leaks internal stack/secrets |
| `502` | Manual backup failure on `POST /api/backup/run` | Includes `BackupStatusResponse` fields (when readable) + `error` (`lastRun.error`, sanitized when recorded by `BackupService`, or fallback error message) |
| `503` | Server shutting down (`closing === true`) | `{ error: 'Server is shutting down' }` with `Connection: close` |

---

## 2. Relational SQLite `v2` Schema (`SQLITE_SCHEMA_VERSION = 2`)

When `DAO_OF_GO_STORAGE=sqlite`, `SqliteGameRepository` (`apps/server/src/repository/sqlite-repository.ts`) opens `data/dao-of-go.sqlite` via Node 26 built-in `node:sqlite` (`DatabaseSync`). Before opening the file, `openDatabase()` ensures the database file exists with private `0o600` permissions and executes `SQLITE_CONNECTION_PRAGMAS` (`apps/server/src/repository/sqlite-schema.ts`):

- `PRAGMA busy_timeout = 5000;`
- `PRAGMA journal_mode = WAL;`
- `PRAGMA synchronous = FULL;`
- `PRAGMA foreign_keys = ON;`

All in-process writes and read transactions serialize through `queueDatabaseWork` so `DatabaseSync` busy-waits never deadlock across async boundaries; mutations run inside `BEGIN IMMEDIATE ... COMMIT` transactions and `loadGame` reads inside `BEGIN ... COMMIT` atomic snapshots.

### Entity-Relationship Diagram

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
        TEXT candidate_shortlist_json
        TEXT null_fields_json
        TEXT created_at
        TEXT updated_at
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
    games ||--o{ banter_entries : "has"
    artifacts ||--o{ artifact_heads : "referenced by (app invariant 1 head)"
    artifacts ||--o{ artifact_dependencies : "depends on"
    artifacts ||--o| artifacts_fts : "indexed in (repo-synced, no SQL FK)"
```

### Table, Index & Round-Trip Reference

All `12` relational tables are `STRICT`, accompanied by `1` virtual FTS5 table (`artifacts_fts`, whose column types shown above are conceptual—FTS5 does not enforce SQL `STRICT` storage classes):

| Group | Table | Primary Key | Foreign Keys / Constraints | Secondary Indexes & Notes |
| --- | --- | --- | --- | --- |
| **Core Live Game** | `schema_migrations` | `version` | — | Records `SQLITE_SCHEMA_VERSION = 2` |
| **Core Live Game** | `games` | `game_id` | — | Canonical game header, `revision`, `latest_event_id`, `rules_json`, `settings_extra_json`, `dead_stones_json`, `final_score_json`, `revision_checkpoints_json` |
| **Core Live Game** | `game_moves` | `(game_id, move_number)` | `game_id -> games(game_id) ON DELETE CASCADE` | Ordered stone/pass move prefix (`vertex_x`, `vertex_y`, `sgf_coord`, `gtp_coord`, `is_pass`, `captured_count`) |
| **Core Live Game** | `game_turns` | `(game_id, turn_id)` | `game_id -> games(game_id) ON DELETE CASCADE` | `idx_game_turns_game_seq` on `(game_id, seq)`; `idx_game_turns_quality_rec` on `(player_move_quality, rec_shown_at_commit)`; stores flattened `player_*` assessment & `rec_*` telemetry columns |
| **Core Live Game** | `banter_entries` | `(game_id, seq)` | `game_id -> games(game_id) ON DELETE CASCADE` | `idx_banter_persona_theme_lore` on `(persona_id, theme, contains_reminiscence_lore)` |
| **Intelligence & Jobs** *(schema live via `M8-2 (Relational SQLite migration)`; workers planned in `M9 (Historical intelligence pipeline)`)* | `artifacts` | `artifact_id` | `UNIQUE(category, scope_key, version)` | Immutable versioned derived artifacts with `parent_version`, `confidence`, `coverage`, `model_meta`, `theme`, `spoiler_eligible` |
| **Intelligence & Jobs** | `artifact_heads` | `(category, scope_key)` | `artifact_id -> artifacts(artifact_id) ON DELETE CASCADE` | Atomic latest-pointer table updated alongside `artifacts` inserts or `rollbackArtifactHead` |
| **Intelligence & Jobs** | `artifact_dependencies` | `(artifact_id, source_game_id, source_game_rev)` | `artifact_id -> artifacts(artifact_id) ON DELETE CASCADE` | Tracks `(source_game_id, source_game_rev, source_artifact_id)` lineage |
| **Intelligence & Jobs** | `artifacts_fts` | Virtual FTS5 | `artifact_id UNINDEXED` | `tokenize='porter unicode61'`; `searchArtifactsFts` joins back to `artifacts` ordered by `bm25(artifacts_fts)` |
| **Intelligence & Jobs** | `journal_entries` | `entry_id` | — | Stores `concept_tags`, `player_note`, `mentor_reflection`, `confirmed_by_player`, `theme`, `spoiler_eligible` |
| **Intelligence & Jobs** | `jobs` | `job_id` | `idempotency_key UNIQUE NOT NULL` | `idx_jobs_status_run_after` on `(status, run_after)`; supports lease fencing via `lease_until` + `lease_token` |
| **Backup & Tracking** | `backup_meta` | `key` | — | Seeds `change_generation = 0`; incremented atomically on every game/artifact/journal/job write |
| **Backup & Tracking** | `backup_runs` | `run_id` | — | Audits `trigger`, `status`, `snapshot_sha256`, `integrity_ok`, table counts, `db_bytes`, `change_generation`, `commit_sha`, `error` |

**Lossless Round-Trip Guarantees (`SqliteGameRepository`):**
- **Deduplicated `rules_json`:** `rules_json` is persisted once per game in `games`. `serializeAssessmentDetail` strips redundant `assessment.rules` from `player_assessment_detail_json` and `ai_assessment_detail_json` when `isDeepStrictEqual(assessment.rules, game.rules)` holds; `deserializeAssessmentDetail` restores `rules` from the game's canonical `rules_json`.
- **Optional Settings & Explicit `null` Preservation:** `settings_extra_json` records `presentOptionalKeys`, `proceduralPersona`, `extraFields`, `__aiConfigExtra`, and `__spoilerExtra` so optional keys are never silently invented or dropped. `null_fields_json` on `game_turns` and `banter_entries` distinguishes explicit `null` properties (e.g., `fallbackReason: null`, `recMatchedShownCoord: null`, `coaching: null`, `model: null`) from omitted (`undefined`) properties.
- **Atomic Reads & Verified `v1 -> v2` Upgrade:** `loadGame` runs inside an atomic `BEGIN ... COMMIT` transaction. Legacy `v1` JSON-blob tables (`games_legacy_v1`) are migrated inside a single `BEGIN IMMEDIATE` transaction that re-reads each game via `readGameWithDb` and asserts `isDeepStrictEqual(verified, game)` before dropping the legacy table.

---

## 3. Flow 1: Two-Stage Durable Turn & Unassisted Coaching Lifecycle

Client telemetry (`apps/web/src/go/recommendationTelemetry.ts`) tracks whether recommendations were revealed during the active turn (`syncTurnExposure` accumulates `revealedDuringTurn`, `maxCountShown`, and deduplicated `shownCoords` union per `makeTurnExposureKey(gameId, moveCount, phase)`), then `buildTurnRecommendationTelemetry` attaches `recommendationTelemetry` to `POST /api/games/:gameId/turns`. (When legacy or API callers omit `recommendationTelemetry`, `recommendationsActive` defaults to `true`; otherwise `GameService` uses `recommendationTelemetry.shownAtCommit` as the turn-commit visibility signal, distinct from earlier `revealedDuringTurn` exposure.)

`GameService.playTurn` splits execution into two durable stages so a slow or interrupted LLM call never drops a committed board move or allows duplicate engine/AI execution:

1. **Stage 1 (`engine_pending -> narration_pending`):** Validates `recommendationTelemetry` (`normalizeRecommendationTelemetry`) and move legality (`GoGameSession`), runs `repo.createOrResumeTurn` (`expectedGameRevision` CAS, `requestId` idempotency, `attemptId` fencing), persists & broadcasts `turn_started` and player `move_committed`, assesses the player move and runs KataGo/Human-SL move selection (or leaves `aiMoveGtp: null` for `M7-1 (Local Human vs. Human Pass-and-Play)` and double-pass scoring) plus optional post-move `recommendedNextMoves` extraction (for both AI turns and local-human turns when KataGo is active), commits `commitEngineTurnResult`, and broadcasts AI `move_committed` (kept hidden on the client board until narration finishes via `getVisibleMovesForDisplay`).
2. **Stage 2 (`narration_pending -> complete`):** On double-pass scoring (`aiMoveGtp === null` and `phase === 'scoring'`), commits a fixed scoring notice and emits `game_updated` (`turn_scoring`). In `M7-1 (Local Human vs. Human Pass-and-Play)`, if `!shouldCommentTurn(...)`, completes immediately without an LLM call and emits `turn_completed`. Otherwise runs `AiOrchestrator.narrateTurn` (or `narrateCommentTurn`) using `buildMaxContextPrompt`; when `recommendationsActive` is `false` (`shownAtCommit === false`), `unassistedMode` injects `Unassisted Play Mode (Board Recommendations OFF)` rules and omits `Strongest continuations`, `Weaker board candidates`, and `best=[...]` coordinates across **all** historical turn slices. Finally, `completeTurnNarration` commits the dialogue, broadcasts `narration_delta` + `turn_completed`, and starts background `kataGo.ponderPosition`.

```mermaid
sequenceDiagram
    actor Client as Client
    participant HTTP as HTTP API (server.ts)
    participant GS as GameService.playTurn
    participant Go as GoGameSession and KataGo
    participant Repo as GameRepository
    participant AI as AiOrchestrator
    participant SSE as SseHub

    Client->>HTTP: POST /api/games/:id/turns with revision, requestId, move, recommendationTelemetry
    HTTP->>GS: playTurn(gameId, body)
    GS->>Go: normalizeRecommendationTelemetry and playGtp
    GS->>Repo: createOrResumeTurn (engine_pending, attemptId)
    Repo-->>GS: StoredGame + TurnRecord
    GS->>Repo: recordLatestEventId
    GS->>SSE: dispatch turn_started + player move_committed

    alt AI opponent and phase == playing
        GS->>Go: assess player move, sample Human-SL candidate, extract recommendedNextMoves
    else M7-1 (Local Human vs. Human Pass-and-Play) or double pass
        GS->>Go: assess player move and extract optional recommendedNextMoves (chosenMove = null)
    end

    GS->>Repo: commitEngineTurnResult (narration_pending, attemptId)
    opt aiMove != null
        GS->>Repo: recordLatestEventId
        GS->>SSE: dispatch ai move_committed (client hides stone via getVisibleMovesForDisplay)
    end

    alt Double-pass scoring (phase == scoring and aiMoveGtp == null)
        GS->>Repo: completeTurnNarration (fixed scoring notice)
        GS->>SSE: dispatch game_updated turn_scoring
    else M7-1 (Local Human vs. Human Pass-and-Play) with shouldCommentTurn false
        GS->>Repo: completeTurnNarration (silent move, aiMessage = null)
        GS->>SSE: dispatch turn_completed
    else AI narration or M7-1 (Local Human vs. Human Pass-and-Play) comment
        Note over GS,AI: recommendationsActive = telemetry.shownAtCommit (defaults true if telemetry absent); false activates Unassisted Play Mode
        GS->>AI: narrateTurn or narrateCommentTurn
        AI-->>GS: selectedCandidateId, mood, message, coaching = null
        GS->>Repo: completeTurnNarration (phase = complete, attemptId)
        GS->>Repo: recordLatestEventId
        GS->>SSE: dispatch narration_delta + turn_completed (projected)
    end

    opt phase == playing and KataGo active
        GS-->>Go: ponderPosition (background warmup)
    end
    GS-->>HTTP: PlayTurnResponse (projected snapshot + turn)
    HTTP-->>Client: 200 OK
```

---

## 4. Flow 2: Game Phase State Machine, `Ask`, `Undo` & Scoring

Only three persistent board phases exist (`playing`, `scoring`, and `finished`). Dead-group review (`propose` / `set_dead`) happens inside the `scoring` phase (`review_dead` below is a conceptual substate):

```mermaid
stateDiagram-v2
    [*] --> playing : Game created, optional AI opening move
    playing --> playing : playTurn single pass or normal move
    playing --> playing : askQuestion with zero board mutation
    playing --> playing : undoTurn invalidateActiveWork plus opening-move clamp
    playing --> scoring : Two consecutive passes trigger turn_scoring

    state scoring {
        [*] --> review_dead
        review_dead --> review_dead : propose non-destructive ownership analysis
        review_dead --> review_dead : set_dead enforces whole connected chains
    }

    scoring --> playing : scoring dispute or undoTurn
    scoring --> finished : scoring finalize via confirmAndScoreDeadProposal
    finished --> finished : askQuestion with detectAskIntent = game_review
    finished --> [*]
```

- **`POST /api/games/:gameId/ask` (`askQuestion`):** Derives `askTurnId = ask_${requestId}` for idempotency, classifies intent via `detectAskIntent` (`question`, `coaching_tip`, or `game_review` when `phase === 'finished'`, `phase === 'scoring'`, or review keywords match), and enforces `unassistedMode = !recommendationsActive && !isGameReviewAsk`. Never mutates `game_moves` or `GoGameSession`, appends player + AI `banter_entries` via `appendAskBanter`, emits `ask_completed` SSE (subject to spoiler/theme redaction), and returns `AskQuestionResponse`.
- **`POST /api/games/:gameId/undo` (`undoTurn`):** If `activeEngineGames` has an in-flight KataGo query for `gameId`, calls `kataGo.invalidateActiveWork()` first. Supports `undoToRevision` (via `revisionCheckpoints`) or `undoToMoveCount`, clamping `minPlayerStartMoveCount = 1` whenever the AI opened move `#1` (when `opponentMode !== 'human_local'`, `rules.initialPlayer !== playerColor`, and `moves[0].color === rules.initialPlayer`, such as handicap games). Emits `game_updated` (`action: 'undo'`).
- **`POST /api/games/:gameId/scoring` (`handleScoring`):**
  - `propose`: Non-destructive; requests KataGo `ownership[]` (or zero ownership in `offline_demo`) and returns `proposeDeadGroupsFromOwnership` without incrementing `gameRevision`.
  - `set_dead`: Validates all coordinates/vertices and enforces whole connected-group selection (`board.getChain`) before saving `dead_stones_json` and emitting `game_updated` (`action: 'set_dead'`).
  - `dispute`: Returns `phase` from `scoring` to `playing` and emits `game_updated` (`action: 'dispute'`).
  - `finalize`: Computes `finalScore` via `confirmAndScoreDeadProposal`, transitions `phase` to `finished`, emits `game_updated` (`action: 'finalize'`), and invokes `backupService?.scheduleBackup('game_completed')` (no-op unless `DAO_OF_GO_BACKUP_REPO` and `DAO_OF_GO_BACKUP_AUTO=true`).

---

## 5. Flow 3: Resumable SSE & Reconnect Sync

`SseHub` (`apps/server/src/http/sse-hub.ts`) tracks per-game `nextEventId` (pre-reserved monotonically), `committedEventId` (highest published watermark), a bounded `256`-event ring buffer, and active `ServerResponse` sockets.

- **Pre-Commit Watermark Ordering:** `GameService` calls `sseHub.reserveEventId` before or alongside repository writes, then `commitAndPublishEvents` persists `repo.recordLatestEventId(gameId, maxEventId)` **before** calling `sseHub.dispatchReservedEvent`. A socket reading `/snapshot` after reconnect therefore always sees `latestEventId >= any delivered event`.
- **Safari Cursor Precedence:** `resolveReconnectCursor` parses `Last-Event-ID` before `?afterEventId=`, because Safari/native `EventSource` updates `Last-Event-ID` across automatic reconnects while keeping the original URL query fixed. Non-numeric or negative cursors throw `InvalidSseCursorError` (`400`).
- **Keepalives & Slow-Client Protection:** Opens a `200 text/event-stream` response with `retry: 3000`, broadcasts `: keepalive` every `15s`, and destroys any client socket whose `res.writableLength > 64 * 1024` (`64 KiB`) so stalled mobile connections cannot exhaust server memory.

```mermaid
sequenceDiagram
    participant Client as Browser EventSource
    participant HTTP as GET /api/games/:id/events
    participant GS as GameService
    participant SSE as SseHub

    Client->>HTTP: Connect with Last-Event-ID or ?afterEventId=cursor
    HTTP->>GS: loadGameForStream(gameId)
    GS-->>HTTP: currentGame (latestEventId, gameRevision)
    HTTP->>SSE: subscribe(cursor, storedLatestEventId, projectBufferedEvent)

    alt Invalid non-numeric or negative cursor
        SSE-->>HTTP: Throw InvalidSseCursorError
        HTTP-->>Client: 400 InvalidSseCursorError
    else Valid or empty cursor
        SSE-->>Client: HTTP 200 text/event-stream, retry 3000 ms
        alt cursor > committedEventId
            SSE-->>Client: resync_required (cursor_ahead_of_server) + close response
            Client->>HTTP: GET /api/games/:id/snapshot
        else cursor < committedEventId and (buffer empty or firstBufferedId > cursor + 1)
            SSE-->>Client: resync_required (history_unavailable or buffer_evicted) + close response
            Client->>HTTP: GET /api/games/:id/snapshot
        else cursor covered by 256-event buffer
            loop buffered.id > cursor
                SSE->>GS: projectBufferedSseEvent(buffered, currentGame)
                opt projected != null
                    SSE-->>Client: Replayed SSE frame (id, type, projected data)
                end
            end
            loop Every 15s while connected
                SSE-->>Client: keepalive comment (drops socket if queued > 64 KiB)
            end
        else Fresh connection (cursor == null or == committedEventId)
            SSE-->>Client: connected comment (gameId, latestEventId)
            loop Every 15s while connected
                SSE-->>Client: keepalive comment (drops socket if queued > 64 KiB)
            end
        end
    end
```

---

## 6. Flow 4: Private GitHub Backup, Integrity Verification & Recovery Readiness

`BackupService` (`apps/server/src/backup/backup-service.ts`) is optional and disabled when `DAO_OF_GO_BACKUP_REPO` is unset. When enabled, it backs up the entire SQLite database (games, moves, turns, banter, artifacts, journal, jobs, and run logs) to a separate private GitHub repository (`<owner>/<private-backup-repo>`) as plain **unencrypted** snapshots (`dao-of-go.sqlite`, `manifest.json`, `.gitattributes` on `main`). **Git LFS is recommended** (`git-lfs` installed); if `git-lfs` is unavailable on PATH, `BackupService` falls back to committing ordinary Git objects without `.gitattributes`. Because snapshots are unencrypted and can contain sensitive player notes or chat text, operators must independently verify repository privacy.

- **Triggers & Single-Flight Coalescing:** Manual runs (`POST /api/backup/run` or `npm run backup`) run whenever `DAO_OF_GO_BACKUP_REPO` is set. Automatic background triggers — post-`finalize` (`scheduleBackup('game_completed')`), server start (`startup_catchup`), and game creation (`game_start_catchup` via `catchUpIfNeeded` when `lastRun?.status === 'failed'` or `backup_meta.change_generation` exceeds `lastSuccess.changeGeneration`) — run **only when both `DAO_OF_GO_BACKUP_REPO` is set and `DAO_OF_GO_BACKUP_AUTO=true`**. Concurrent runs coalesce into `activePromise` plus at most one `queuedPromise` (`rerunRequested`), serialized across processes via `${worktreeDir}.lock` (`wx`, `0o600`, `15s` timeout, `10m` / dead-PID stale recovery).
- **Safety & Privacy Guards:** `assertSafeBackupRemoteUrl` forbids `github.com/gvbgduh/dao-of-go`, rejects query/hash fragments, and blocks local filesystem paths unless `allowLocalMirror` is `true`. `assertPrivateGitHubRepoIfCheckable` queries `gh repo view <ownerRepo> --json isPrivate` and aborts if `isPrivate === false` — however, if `gh` is unavailable, unauthenticated, or offline, it continues with URL checks cleanly, so operators must confirm repository visibility themselves before uploading unencrypted snapshots. `assertExistingWorktreeOwnership` requires `.dao-of-go-backup-worktree` (excluded via `.git/info/exclude`) before reusing a non-empty worktree, and `assertPushUrlMatches` verifies `origin` push URL before `git push`.
- **UI Surfacing:** `/api/health` exposes only generic `backupWarning: 'Backup needs attention' | null`; clients read full `BackupStatusResponse` from `/api/backup/status` to render the `EntryHub` warning banner (`Retry Backup`) and `MatchSettingsDrawer` `Backup` section (`Back Up Now` / `Retry Backup`).

```mermaid
sequenceDiagram
    participant Trigger as Trigger (manual / auto finalize / catchUpIfNeeded)
    participant BS as BackupService
    participant Repo as SqliteGameRepository
    participant FS as Temp Snapshot & Worktree Lock
    participant Git as Private GitHub Remote (<owner>/<private-backup-repo>)

    Trigger->>BS: runBackup / scheduleBackup (requires DAO_OF_GO_BACKUP_AUTO=true for auto)
    BS->>Repo: createBackupRun (status=running, change_generation)
    BS->>BS: assertSafeBackupRemoteUrl
    opt GitHub repo and gh CLI checkable
        BS->>Git: gh repo view --json isPrivate (abort if false; continue URL checks if gh unavailable)
    end
    BS->>FS: acquireWorktreeLock (.lock wx 0o600)
    BS->>Repo: createOnlineSnapshot (node:sqlite backup() to tmp)
    BS->>FS: verifyBackupSnapshotFile (SHA-256 + read-only PRAGMA integrity_check & foreign_key_check)
    BS->>Git: prepareWorktree (ls-remote, fetch/clone, conditional git lfs install --local)

    alt Remote manifest.json matches snapshotSha256 and lfsEnabled
        BS->>Repo: finishBackupRun (status=completed, skippedNoChanges=true)
    else Changed or missing on remote
        BS->>FS: Write dao-of-go.sqlite, manifest.json (and .gitattributes when LFS enabled)
        BS->>Git: git add + commit + assertPushUrlMatches + git push -u origin main
        BS->>Repo: finishBackupRun (status=completed, commitSha, snapshotSha256)
    end

    opt Any step throws
        BS->>Repo: finishBackupRun (status=failed, sanitized error)
    end
    BS->>FS: finally release .lock + remove temp snapshot dir
```

### Backup Verification & Recovery Readiness (`npm run backup:verify` / `verifyClonedBackupRepo`)

`verifyClonedBackupRepo` runs a read-only clone check in **temporary storage** (it validates backup recoverability and does **not** overwrite the live database):

1. Shallow-clones the configured branch (`git clone --depth 1 --branch <branch> --single-branch`) into a fresh temp directory.
2. If `.gitattributes` enables `filter=lfs`, verifies `git-lfs` availability (throwing clearly if unavailable/disabled), runs `git lfs install --local`, and runs `git lfs pull`.
3. Validates `manifest.json` (`integrityCheck === 'ok'`, `foreignKeyErrors === 0`), runs `verifyBackupSnapshotFile` on `dao-of-go.sqlite` (SHA-256 match + read-only `PRAGMA integrity_check` and `PRAGMA foreign_key_check`), and asserts exact parity for `dbBytes`, `schemaVersion`, table `counts`, and `games` summaries.
4. **Actual Recovery Procedure:** Stop the running server, clone the verified backup repo (with `git lfs pull`), copy `dao-of-go.sqlite` to `DAO_OF_GO_SQLITE_PATH`, verify with `npm run db:check`, and restart the server.

---

## 7. Planned Extension Boundary (`M9 (Historical intelligence pipeline)`)

> **Status Note (`M9 (Historical intelligence pipeline)`):** **Planned — NOT yet implemented.** The SQLite `v2` tables (`artifacts`, `artifact_heads`, `artifact_dependencies`, `artifacts_fts`, `journal_entries`, `jobs`) and repository helpers (`publishArtifact`, `getArtifactHead`, `rollbackArtifactHead`, `searchArtifactsFts`, `upsertJournalEntry`, `listJournalEntries`, `enqueueJob`, `leaseNextJob`, `completeJob`, `failJob`) are already provisioned in `M8-2 (Relational SQLite migration)`. The triggers, worker loop, map-reduce stages, UI, and benchmarks below remain to be built in `M9 (Historical intelligence pipeline)`.

```mermaid
flowchart LR
    FIN["finalize + Game-Start Freshness Check"] -->|"enqueueJob (idempotency_key)"| Q["jobs Table (Lease-Fenced: lease_until, lease_token)"]
    Q -->|"M9-1 (Mentor validation & grounded counterfactuals)"| MAP["Map: Extract Per-Game Evidence"]
    MAP -->|"M9-3 (Longitudinal feedback & shared retrieval)"| RED["Reduce: Merge Prior Artifact Heads + New Evidence"]
    RED -->|"M9-2 (Comprehension tracking & transfer mastery)"| PUB["publishArtifact (Atomic TX)"]
    RED -->|"M9-4 (Fellow Daoist relationships & memories)"| PUB
    PUB --> ART["artifacts + artifact_heads + artifact_dependencies + artifacts_fts"]
    USR["Player-Confirmed Insight + Anchor"] -->|"M9-5 (Player comprehension journal & replay): upsertJournalEntry"| JRN["journal_entries"]
    ART -->|"Progressive retrieval"| RET["Compact Context Packs & FTS5 Retrieval"]
    JRN -->|"Explicit replay context"| RET
    RET -->|"Filtered by theme & D8 (Spoiler Mode toggle)"| ORCH["AiOrchestrator + buildMaxContextPrompt"]
```

- **Post-Scoring Review Queue & Mentor Validation (`M9-1 (Mentor validation & grounded counterfactuals)`):** Enqueue idempotent jobs on `finalize` (and bounded catch-up on game start) via `enqueueJob` / `leaseNextJob` with `lease_token` fencing, plus blind vs. engine-grounded explanation and counterfactual checks.
- **Comprehension Evidence & Unassisted Transfer (`M9-2 (Comprehension tracking & transfer mastery)`):** Materialize versioned concept evidence and transfer rollups via `publishArtifact` while separating unassisted (`recommendationsActive = false`) from assisted turns.
- **Incremental Map-Reduce & Progressive Retrieval (`M9-3 (Longitudinal feedback & shared retrieval)`):** Retrieve compact `artifact_heads` context packs first, expand via `searchArtifactsFts` (`porter unicode61`) and `artifact_dependencies` lineage only when needed, enforce theme + `D8 (Spoiler Mode toggle)` filters before model exposure, and benchmark against full-history baselines.
- **Persona Memories & Player Journal (`M9-4 (Fellow Daoist relationships & memories)`, `M9-5 (Player comprehension journal & replay)`):** Derive persona-scoped relationship memories and optional journal candidates in `artifacts` while keeping player-confirmed `journal_entries` authoritative and backed up via `M8-3 (Private backup verification)`.
