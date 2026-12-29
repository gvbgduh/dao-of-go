# Dao of Go — Backend Services & Runtime Flows

> **Document Role:** Durable implementation-level specification for the backend service topology, `GameService` coordinator, HTTP/SSE API contracts, two-stage turn & unassisted coaching execution, scoring/undo/ask lifecycles, and optional private backup orchestration. See [enriched-analysis-broker.md](./enriched-analysis-broker.md) for the `#10 (Enriched Analysis, KataGo broker & Daoist intent)` architecture, Mermaid diagrams, and bounded query walkthrough, [sqlite-schema.md](./sqlite-schema.md) for the relational SQLite `v2` schema and ER diagram, [design-overview.md](./design-overview.md) for frontend/engine architecture, and [historical-intelligence-design.md](./historical-intelligence-design.md) for planned post-game memory pipelines.
>
> **Implementation Status:**
> - **Implemented & Live (`M0 (Foundation & design)` – `M9 (Historical intelligence pipeline)`):** `createAppServer`, `GameService`, `SseHub`, `KataGoSupervisor`, `OfflineDemoEngineAdapter`, `AiOrchestrator`, `SqliteGameRepository` ([sqlite-schema.md](./sqlite-schema.md)), `JsonFileGameRepository`, `BackupService` (optional private Git backup + `npm run backup:verify`), and `IntelligenceService` (`DeterministicExtractor`, `MentorValidator`, `ComprehensionTracker`, `PersonaMemoryService`, `ProgressiveRetrievalService`).

---

## 1. Backend Service Topology & What `GameService` Does

`GameService` (`apps/server/src/http/game-service.ts`) is the central backend coordinator invoked by every game-scoped HTTP handler in `createAppServer` (`apps/server/src/http/server.ts`). HTTP handlers never mutate Go boards, run engine queries, or write storage directly: `server.ts` enforces the `256 KiB` JSON body limit, validates `Tailscale-User-Login` allowlists, serves static SPA assets from `DAO_OF_GO_STATIC_DIR`, and delegates all domain work to `GameService`.

`GameService` orchestrates five backend collaborators:

1. **Deterministic Go Rules & Engine Assessment (`@dao-of-go/go-core`):** Replays and validates moves via `GoGameSession` (positional superko, captures, ruleset presets, Chinese/Japanese/AGA/NZ/Tromp-Taylor scoring via `proposeDeadGroupsFromOwnership` and `confirmAndScoreDeadProposal`) and queries `KataGoSupervisor` (`Human-SL` policy sampling, position analysis, post-AI `recommendedNextMoves`, background `ponderPosition`, dead-stone ownership) or the zero-binary `OfflineDemoEngineAdapter` fallback.
2. **AI Narrative & Coaching (`AiOrchestrator`):** Invokes `apps/server/src/ai/orchestrator.ts` (`narrateTurn`, `narrateCommentTurn`, `answerQuestion`, `probeHarnesses`) backed by `buildMaxContextPrompt` (`apps/server/src/ai/prompt-builder.ts`) and local CLI/Ollama/BYOK/Offline Demo providers.
3. **Durable Persistence (`GameRepository`):** Commits state via `SqliteGameRepository` (`apps/server/src/repository/sqlite-repository.ts`, schema documented in [sqlite-schema.md](./sqlite-schema.md)) or `JsonFileGameRepository` (`apps/server/src/repository/json-file-repository.ts`), enforcing `expectedGameRevision` compare-and-swap (CAS), `requestId` idempotency, `attemptId` worker fencing, two-stage turn commits (`engine_pending -> narration_pending -> complete`), and SGF export.
4. **Resumable Real-Time Streaming (`SseHub`):** Coordinates with `apps/server/src/http/sse-hub.ts` to reserve monotonic `eventId` values, persist `latestEventId` before broadcast, maintain per-game `256`-event ring buffers, and replay missed events on `Last-Event-ID` / `?afterEventId=` reconnects.
5. **Private Snapshot Backup (`BackupService`):** Triggers non-blocking post-completion backups (`scheduleBackup('game_completed')`) and startup/game-start catch-up (`catchUpIfNeeded`) via `apps/server/src/backup/backup-service.ts` when `DAO_OF_GO_BACKUP_REPO` and `DAO_OF_GO_BACKUP_AUTO=true` are enabled.
6. **Historical Intelligence & Player Journal (`IntelligenceService`):** Enqueues idempotent post-scoring review jobs on game finalization and startup catch-up (`catchUpStaleReviews`), cancels/cleans up stale jobs on pre-finish `undo` or `delete`, materializes lease-fenced artifacts (`commitFencedArtifactsAndCompleteJob`), serves progressive FTS5 + artifact context packs into `buildMaxContextPrompt`, and exposes optional review, comprehension exercise, persona memory, and player journal endpoints when running on `SqliteGameRepository` (gracefully returning `501 IntelligenceNotConfigured` under JSON storage).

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
        BAK["BackupService (Single-Flight Git LFS / Git Snapshots)"]
    end

    subgraph Storage["Durable Storage & Remote"]
        JSON["JSON Files (data/games/)"]
        SQL["SQLite DB (data/dao-of-go.sqlite)"]
        REMOTE["Private GitHub Repo (owner/private-backup-repo)"]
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
| `/api/intelligence/overview` | `GET` | After Tailscale allowlist | Returns longitudinal comprehension rubric, mastery summary, job queue counts, and storage/intelligence readiness (`?theme=xianxia\|classic&spoilers=true\|false`) |
| `/api/intelligence/catch-up` | `POST` | After Tailscale allowlist | Enqueues up to 50 unreviewed/stale finished games (`catchUpStaleReviews({ maxGames: 50 })`) and wakes the background worker |
| `/api/intelligence/games/:gameId/review` | `GET` | After Tailscale allowlist | Returns projected post-game review artifact (`status`: `pending` / `running` / `ready` / `failed`), `perceptionDelta`, turning points, and mentor journal candidates |
| `/api/intelligence/games/:gameId/review/retry` | `POST` | After Tailscale allowlist | Requeues and wakes `IntelligenceService` worker for a finished game review |
| `/api/intelligence/progress-review` | `POST` | After Tailscale allowlist | Runs progressive Tier 0/1/2 synthesis across completed games, returning longitudinal coaching narrative, representative moments, and retrieval telemetry (`estimatedTokens`, `latencyMs`) |
| `/api/intelligence/memories` | `GET` | After Tailscale allowlist | Lists persisted `persona_memory` artifacts projected for `theme` & `D8 (Spoiler Mode toggle)` |
| `/api/intelligence/memories/:personaId` | `GET`, `PATCH` | After Tailscale allowlist | Reads or updates persona memory controls (`disabled`, `editMemory`, `suppressMemoryId`, `restoreMemoryId`, `deleteMemoryId`) |
| `/api/intelligence/exercises/generate` | `POST` | After Tailscale allowlist | Issues a server-registered `PublicComprehensionExercise` (stripping engine sound answers over HTTP) |
| `/api/intelligence/exercises/evaluate` | `POST` | After Tailscale allowlist | Evaluates player coordinate/explanation against server-issued `exerciseId` with idempotent single-award mastery evidence |
| `/api/journal` | `GET`, `POST` | After Tailscale allowlist | Lists projected `journal_entries` plus unpromoted/non-dismissed agent `candidates`, or creates a player-owned / promoted comprehension note |
| `/api/journal/candidates/dismiss` | `POST` | After Tailscale allowlist | Marks an agent-generated `journal_candidate` (`{ gameId, candidateId }`) as dismissed so it no longer surfaces in journal/review views |
| `/api/journal/:entryId` | `PATCH`, `DELETE` | After Tailscale allowlist | Confirms, edits, or deletes a journal entry via `patchJournalEntry` |

| HTTP Status | Error Codes / Conditions | Response Notes |
| --- | --- | --- |
| `400` | `InvalidJsonError`, `HttpValidationError`, `InvalidGameIdError`, `InvalidSseCursorError`, `AiShortlistPreconditionError`, `BackupNotConfigured`, `IntelligenceNotConfigured` | `{ error, code }` (`IntelligenceNotConfigured` returned on mutation/review routes when `DAO_OF_GO_STORAGE=json`) |
| `403` | `Forbidden` | `Tailscale-User-Login` missing or absent from `allowedTailscaleUsers` |
| `404` | `GameNotFoundError`, `JournalEntryNotFound`, `ExerciseNotFoundError`, unknown API/static routes | `{ error, code }` or `{ error: 'Not found' }` |
| `405` | Unsupported HTTP method on matched route | `{ error: 'Method not allowed' }` |
| `409` | `RevisionConflictError`, `SupersededAttemptError`, `IdempotencyMismatchError`, `InvalidTurnStateError`, `ArtifactConcurrencyError`, `FencedCommitStaleError`, `ExerciseStaleError` | Includes fresh projected `snapshot` on game revision conflicts (`{ error, code, snapshot }`) |
| `413` | `PayloadTooLargeError` | JSON body `> 256 KiB`; responds with `Connection: close` |
| `500` | Unhandled server exception (`InternalError`) | Generic error message; never leaks internal stack/secrets |
| `502` | Manual backup failure on `POST /api/backup/run` | Includes `BackupStatusResponse` fields (when readable) + `error` (`lastRun.error`, sanitized when recorded by `BackupService`, or fallback error message) |
| `503` | Server shutting down (`closing === true`) | `{ error: 'Server is shutting down' }` with `Connection: close` |

---

## 2. Flow 1: Two-Stage Durable Turn & Unassisted Coaching Lifecycle

Client telemetry (`apps/web/src/go/recommendationTelemetry.ts`) tracks whether recommendations were revealed during the active turn (`syncTurnExposure` accumulates `revealedDuringTurn`, `maxCountShown`, and deduplicated `shownCoords` union per `makeTurnExposureKey(gameId, moveCount, phase)`), then `buildTurnRecommendationTelemetry` attaches `recommendationTelemetry` to `POST /api/games/:gameId/turns`. (When legacy or API callers omit `recommendationTelemetry`, `recommendationsActive` defaults to `true`; otherwise `GameService` uses `recommendationTelemetry.shownAtCommit` as the turn-commit visibility signal, distinct from earlier `revealedDuringTurn` exposure.)

`GameService.playTurn` splits execution into two durable stages so a slow or interrupted LLM call never drops a committed board move or allows duplicate engine/AI execution:

1. **Stage 1 (`engine_pending -> narration_pending`):** Validates `recommendationTelemetry` (`normalizeRecommendationTelemetry`) and move legality (`GoGameSession`), runs `repo.createOrResumeTurn` (`expectedGameRevision` CAS, `requestId` idempotency, `attemptId` fencing), persists & broadcasts `turn_started` and player `move_committed`, assesses the player move (including bounded targeted `allowMoves` probes when absent/thin, across normal moves and `pass`) and generates the generic 6-candidate `Human-SL` / engine menu (or leaves `aiMoveGtp: null` for `M7-1 (Local Human vs. Human Pass-and-Play)` and double-pass scoring). For `human_local` or double-pass scoring, commits `commitEngineTurnResult` immediately and proceeds to Stage 2.
2. **Stage 2a — Pre-Commit AI Candidate Selection (live AI turns):** Calls `AiOrchestrator.narrateTurn` **before** `commitEngineTurnResult` with the full generic 6-candidate menu (`cand_1` untouched default `human_sl_sampled`, up to `2` reserved `engine_strong` options, `tacticalFacts`, `replyAlreadyCommitted: false`) plus verbatim eligible banter and undone branch history (`undoneBranches`). Resolves `selectedCandidateId` (defaulting to `cand_1`), records `candidateSelectionTelemetry` (including `avoidedRecentlyUndone` against `collectRecentlyUndoneAiCoords` at the exact reply ply), plays the chosen move, computes post-AI `recommendedNextMoves` on the **actual** chosen board, commits `commitEngineTurnResult`, and broadcasts AI `move_committed` (kept hidden on the client board until narration finishes via `getVisibleMovesForDisplay`).
3. **Stage 2b (`narration_pending -> complete` & recovery):** On double-pass scoring (`aiMoveGtp === null` and `phase === 'scoring'`), commits a fixed scoring notice and emits `game_updated` (`turn_scoring`). In `M7-1 (Local Human vs. Human Pass-and-Play)`, if `!shouldCommentTurn(...)`, completes immediately without an LLM call and emits `turn_completed`. On crashed/retried `narration_pending` AI turns, `runNarrationStage` invokes `orchestrator.narrateTurn` locked to the already-committed move with `replyAlreadyCommitted: true`. When `recommendationsActive` is `false` (`shownAtCommit === false`), `unassistedMode` injects `Unassisted Play Mode (Board Recommendations OFF)` rules and omits `Strongest continuations`, `Weaker board candidates`, and `best=[...]` coordinates across **all** historical turn slices. Finally, `completeTurnNarration` commits the dialogue, reloads `latestForSse` to suppress removed turns and re-project against the latest Classic/`D8 (Spoiler Mode toggle)` settings before publishing `narration_delta` + `turn_completed`, and starts background `kataGo.ponderPosition`. *(On `Undo`, `buildUndoState` appends a full `UndoneBranchRecord` to `undo_events` retaining undone moves, analysis-grade `undoneTurns`, and untruncated verbatim `undoneBanter`.)*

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
        GS->>Go: assess player move (targeted allowMoves if thin), build generic 6-candidate menu
        Note over GS,AI: replyAlreadyCommitted = false, recommendationsActive = telemetry.shownAtCommit (false = Unassisted Play Mode)
        GS->>AI: narrateTurn with full 6-candidate menu + verbatim undoneBranches
        AI-->>GS: selectedCandidateId (defaults cand_1), mood, message, coaching = null
        GS->>Go: play selectedCand, compute post-AI recommendedNextMoves on actual chosen board
        GS->>Repo: commitEngineTurnResult (candidateSelectionTelemetry, narration_pending, attemptId)
        GS->>Repo: recordLatestEventId
        GS->>SSE: dispatch ai move_committed (client hides stone via getVisibleMovesForDisplay)
        GS->>Repo: completeTurnNarration (phase = complete, attemptId)
        GS->>Repo: loadGame latestForSse (skip if turn undone, re-project Classic/Spoiler)
        GS->>Repo: recordLatestEventId
        GS->>SSE: dispatch narration_delta + turn_completed (projected)
    else M7-1 (Local Human vs. Human Pass-and-Play) or double pass
        GS->>Go: assess player move and extract optional recommendedNextMoves (chosenMove = null)
        GS->>Repo: commitEngineTurnResult (narration_pending, attemptId)
        alt Double-pass scoring (phase == scoring and aiMoveGtp == null)
            GS->>Repo: completeTurnNarration (fixed scoring notice)
            GS->>SSE: dispatch game_updated turn_scoring
        else M7-1 (Local Human vs. Human Pass-and-Play) with shouldCommentTurn false
            GS->>Repo: completeTurnNarration (silent move, aiMessage = null)
            GS->>SSE: dispatch turn_completed
        else M7-1 (Local Human vs. Human Pass-and-Play) comment
            GS->>AI: narrateCommentTurn
            AI-->>GS: mood, message, coaching = null
            GS->>Repo: completeTurnNarration (phase = complete, attemptId)
            GS->>Repo: recordLatestEventId
            GS->>SSE: dispatch narration_delta + turn_completed (projected)
        end
    end

    opt phase == playing and KataGo active
        GS-->>Go: ponderPosition (background warmup)
    end
    GS-->>HTTP: PlayTurnResponse (projected snapshot + turn)
    HTTP-->>Client: 200 OK
```

---

## 3. Flow 2: Game Phase State Machine, `Ask`, `Undo` & Scoring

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

- **`POST /api/games/:gameId/ask` (`askQuestion`):** Derives `askTurnId = ask_${requestId}` for idempotency, classifies intent via `detectAskIntent` (`question`, `coaching_tip`, or `game_review` when `phase === 'finished'`, `phase === 'scoring'`, or review keywords match), and enforces `unassistedMode = resolveAskUnassistedMode(game, recommendationsActive)` (active-play mid-game reviews stay conceptual when recommendations are hidden). Never mutates `game_moves` or `GoGameSession`, appends player + AI `banter_entries` via `appendAskBanter`, emits `ask_completed` SSE (subject to spoiler/theme redaction), and returns `AskQuestionResponse`.
- **`POST /api/games/:gameId/undo` (`undoTurn`):** If `activeEngineGames` has an in-flight KataGo query for `gameId`, calls `kataGo.invalidateActiveWork()` first. Supports `undoToRevision` (via `revisionCheckpoints`) or `undoToMoveCount`, clamping `minPlayerStartMoveCount = 1` whenever the AI opened move `#1` (when `opponentMode !== 'human_local'`, `rules.initialPlayer !== playerColor`, and `moves[0].color === rules.initialPlayer`, such as handicap games). Emits `game_updated` (`action: 'undo'`).
- **`POST /api/games/:gameId/scoring` (`handleScoring`):**
  - `propose`: Non-destructive; requests KataGo `ownership[]` (or zero ownership in `offline_demo`) and returns `proposeDeadGroupsFromOwnership` without incrementing `gameRevision`.
  - `set_dead`: Validates all coordinates/vertices and enforces whole connected-group selection (`board.getChain`) before saving `dead_stones_json` and emitting `game_updated` (`action: 'set_dead'`).
  - `dispute`: Returns `phase` from `scoring` to `playing` and emits `game_updated` (`action: 'dispute'`).
  - `finalize`: Computes `finalScore` via `confirmAndScoreDeadProposal`, transitions `phase` to `finished`, emits `game_updated` (`action: 'finalize'`), and invokes `backupService?.scheduleBackup('game_completed')` (no-op unless `DAO_OF_GO_BACKUP_REPO` and `DAO_OF_GO_BACKUP_AUTO=true`).

---

## 4. Flow 3: Resumable SSE & Reconnect Sync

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

## 5. Flow 4: Private GitHub Backup, Integrity Verification & Recovery Readiness

`BackupService` (`apps/server/src/backup/backup-service.ts`) is optional and disabled when `DAO_OF_GO_BACKUP_REPO` is unset. When enabled, it backs up the entire SQLite database (games, moves, turns, banter, artifacts, journal, jobs, and run logs; see [sqlite-schema.md](./sqlite-schema.md)) to a separate private GitHub repository (`<owner>/<private-backup-repo>`) as plain **unencrypted** snapshots (`dao-of-go.sqlite`, `manifest.json`, `.gitattributes` on `main`). **Git LFS is recommended** (`git-lfs` installed); if `git-lfs` is unavailable on PATH, `BackupService` falls back to committing ordinary Git objects without `.gitattributes`. Because snapshots are unencrypted and can contain sensitive player notes or chat text, operators must independently verify repository privacy.

- **Triggers & Single-Flight Coalescing:** Manual runs (`POST /api/backup/run` or `npm run backup`) run whenever `DAO_OF_GO_BACKUP_REPO` is set. Automatic background triggers — post-`finalize` (`scheduleBackup('game_completed')`), server start (`startup_catchup`), and game creation (`game_start_catchup` via `catchUpIfNeeded` when `lastRun?.status === 'failed'` or `backup_meta.change_generation` exceeds `lastSuccess.changeGeneration`) — run **only when both `DAO_OF_GO_BACKUP_REPO` is set and `DAO_OF_GO_BACKUP_AUTO=true`**. Concurrent runs coalesce into `activePromise` plus at most one `queuedPromise` (`rerunRequested`), serialized across processes via `${worktreeDir}.lock` (`wx`, `0o600`, `15s` timeout, `10m` / dead-PID stale recovery).
- **Safety & Privacy Guards:** `assertSafeBackupRemoteUrl` forbids `github.com/gvbgduh/dao-of-go`, rejects query/hash fragments, and blocks local filesystem paths unless `allowLocalMirror` is `true`. `assertPrivateGitHubRepoIfCheckable` queries `gh repo view <ownerRepo> --json isPrivate` and aborts if `isPrivate === false` — however, if `gh` is unavailable, unauthenticated, or offline, it continues with URL checks cleanly, so operators must confirm repository visibility themselves before uploading unencrypted snapshots. `assertExistingWorktreeOwnership` requires `.dao-of-go-backup-worktree` (excluded via `.git/info/exclude`) before reusing a non-empty worktree, and `assertPushUrlMatches` verifies `origin` push URL before `git push`.
- **UI Surfacing:** `/api/health` exposes only generic `backupWarning: 'Backup needs attention' | null`; clients read full `BackupStatusResponse` from `/api/backup/status` to render the `EntryHub` warning banner (`Retry Backup`) and `MatchSettingsDrawer` `Backup` section (`Back Up Now` / `Retry Backup`).

```mermaid
sequenceDiagram
    participant Trigger as Trigger (manual / auto finalize / catchUpIfNeeded)
    participant BS as BackupService
    participant Repo as SqliteGameRepository
    participant FS as Temp Snapshot & Worktree Lock
    participant Git as Private GitHub Remote (owner/private-backup-repo)

    Trigger->>BS: runBackup / scheduleBackup (requires DAO_OF_GO_BACKUP_AUTO=true for auto)
    BS->>Repo: createBackupRun (status=running, change_generation)
    BS->>BS: assertSafeBackupRemoteUrl
    opt GitHub repo and gh CLI checkable
        BS->>Git: gh repo view --json isPrivate (abort if false, continue URL checks if gh unavailable)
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

## 6. Historical Intelligence Pipeline (`M9 (Historical intelligence pipeline)`)

> **Status Note (`M9 (Historical intelligence pipeline)`):** **Implemented & Active on SQLite storage.** Built directly over the SQLite `v2` tables ([sqlite-schema.md](./sqlite-schema.md)) across `apps/server/src/intelligence/` (`deterministic-extractor.ts`, `comprehension.ts`, `persona-memory.ts`, `retrieval.ts`, `pipeline-service.ts`, `mentor-validator.ts`), HTTP API routes, and optional frontend `InsightsView`. Under JSON storage (`DAO_OF_GO_STORAGE=json`), intelligence and journal mutation/review routes return `400 IntelligenceNotConfigured`.

```mermaid
flowchart LR
    FIN["finalize + Startup/Game-Start Catch-Up"] -->|"enqueueJob (idempotency_key)"| Q["jobs Table (Lease-Fenced: lease_until, lease_token)"]
    Q -->|"M9-1 (Mentor validation & grounded counterfactuals)"| MAP["Map: DeterministicExtractor + Blind/Grounded Checks"]
    MAP -->|"M9-3 (Longitudinal feedback & shared retrieval)"| RED["Reduce: Incremental State + Perception Delta"]
    RED -->|"M9-2 (Comprehension tracking & transfer mastery) & M9-4 (Fellow Daoist relationships & memories)"| PUB["commitFencedArtifactsAndCompleteJob (Single Atomic TX)"]
    PUB --> ART["artifacts + artifact_heads + artifact_dependencies + artifacts_fts"]
    USR["Player Insight + Anchor"] -->|"M9-5 (Player comprehension journal & replay): upsertJournalEntry / patchJournalEntry"| JRN["journal_entries"]
    ART -->|"Progressive Tier 0/1/2 retrieval"| RET["Compact Context Packs & CJK-Safe FTS5"]
    JRN -->|"Explicit opt-in + destination privacy check"| RET
    RET -->|"Filtered by theme, D8 (Spoiler Mode toggle), & historical_data"| ORCH["AiOrchestrator + buildMaxContextPrompt"]
```

- **Lease-Fenced Worker, Post-Game `Ask` Streamlining & Atomic Commits (`M9-1 (Mentor validation & grounded counterfactuals)`):** `GameService.handleScoring('finalize')` and server startup `catchUpStaleReviews({ maxGames: 50 })` (plus manual `POST /api/intelligence/catch-up`, accepting optional validated `{ maxGames, refreshOutdatedExtractors, preserveLlmSummaries }` for zero-LLM digest upgrades) enqueue idempotent jobs into `jobs`. Finished-game `Ask` exchanges call debounced (`30_000 ms`) `schedulePostGameDiscussionRefresh` backed by atomic `supersedeAndEnqueuePostGameReview` and `COALESCE(game_rev, -1) DESC` ordering so rapid chats coalesce and skip redundant LLM calls on boilerplate `Review Game` prompts. Workers renew leases (`renewJobLease`), validate `lease_token`/`lease_until >= nowIso`, and atomically publish `game_review`, `concept`, `tendency`, `persona_memory`, `journal_candidate`, `context_pack`, and `perception_delta` artifacts plus complete the job in a single transaction (`commitFencedArtifactsAndCompleteJob`, throwing `FencedCommitStaleError` on lost leases). Pre-finish `undo` and `delete` cancel active jobs and prune stale artifacts.
- **Deterministic Extraction (`m9-extractor-v4`), `coachingDigest`, Pass Guard & Grounding (`M9-1 (Mentor validation & grounded counterfactuals)`):** `deterministic-extractor.ts` computes canonical `gameplayFingerprint` (separating gameplay changes from post-game chat), outcome-independent geometric `shape_efficiency` detection (`detectBoardShapeSignal` via throw-free `parseGtpCoordsXY` across empty triangles, tiger's mouths, bamboo joints, and midgame contact hanes), `finished`-checkpoint-scoped `postGameDiscussion`, compact `coachingDigest` (`headline`, `peakLead`, `phaseArc`, `breakthroughSummary`, `keyDecisionSummary`, `urgencyClusterCount`, `undoHotspots`, `passAnomalyCount`, `playerVoiceHighlights`, `nextGameCue`), and endgame/terminal `isPassScoringAnomaly` protection (`|rootScoreSwing| < 0.8`, `scoreLoss >= 2.0`, leaving live `assessment.ts` unchanged). `mentor-validator.ts` verifies blind vs. engine-grounded board facts and counterfactual claims (`npm run validate:mentor`: `avgFactualAccuracy: 1.0`, `avgGroundingScore: 1.0`, `0` unsupported claims across the 8-position synthetic corpus).
- **Comprehension, Unassisted Transfer & Server-Issued Exercises (`M9-2 (Comprehension tracking & transfer mastery)`):** `comprehension.ts` scores `GO_CONCEPT_RUBRIC` evidence using outcome-independent `classifyMoveConcepts` + geometric `detectBoardShapeSignal`, tracking per-turn `distinctDifficulties` / `unassistedDifficulties`, post-game-`Ask`-invariant `getGameplayObservedAt` chronological ordering, out-of-order `recentEvidence` retention, and `evaluated`-tagged snippets while separating unassisted (`recommendationsActive = false`) from assisted turns. `POST /api/intelligence/exercises/generate` stratifies across up to `24` finished games (prioritizing fresh, evaluated review heads with an overflow pass), skips `isPassScoringAnomaly` turns, sorts `candidateOptions` alphabetically, tailors prompts per concept, and issues `PublicComprehensionExercise` (sound coordinates stripped); `POST /api/intelligence/exercises/evaluate` gates optional LLM feedback behind `isPrivateHistorySharingAllowed`, verifies against server-held state, and keeps single-award idempotency across rebuilds and `m9-extractor-v1`/`v2`/`v3` upgrades (`matchesExerciseGameplayFingerprint`).
- **Incremental Map-Reduce, Flow-Aware Prompt Scoping & Privacy Boundaries (`M9-3 (Longitudinal feedback & shared retrieval)`):** `retrieveHistoricalContext` starts with compact `context_pack` artifacts (Tier 0) and expands via `searchArtifactsFts` (including CJK ideograph / `劫` / `ko` support and dedupe-before-cap) + provenance only when needed (`npm run benchmark:intelligence`: `parity.passed: true`, `71.1%` token reduction). `getPromptContext` enforces **Tutor** (`flow: 'tutor'` — tendencies, concepts, mentor callbacks, confirmed journal notes) vs. **Daoist Duel** (`flow: 'duel'`, `scopeMode: 'duel_partner_only'` — strictly isolated to that partner's `persona_memory` callbacks & same-partner reviews/fallback) vs. **Local Human** (`human_local` → `null`). Retrieved history is wrapped inside `<historical_data>` untrusted-data boundaries, projected via content-hygiene Classic/Xianxia parity (`projectClassicPersonaNames`, `projectClassicSummary`, strict `spoilerEligible` blocking when `D8 (Spoiler Mode toggle)` is OFF), and gated by unified loopback-only `isPrivateHistorySharingAllowed` (`offline_demo`, loopback `ollama_local`, or `DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM=true`). `buildLongitudinalProgressReview` reads `coachingDigest` bullets from `structured_heads`, falling back to raw turns only when no selected game has a usable precomputed review artifact.
- **Persona Memories & Optional Player Journal (`M9-4 (Fellow Daoist relationships & memories)`, `M9-5 (Player comprehension journal & replay)`):** `persona-memory.ts` prunes superseded unedited auto-generated items on same-game re-extraction, never evicts `editedByPlayer`/suppressed rows under the 24-item cap, maintains durable suppression/deletion tombstones (`deletedMemoryIds`/`suppressedMemoryIds`), filters `lastSurfacedMemoryIds`, ranks callbacks in `selectMemoriesForPrompt` by rotation freshness, whole-word/CJK-bigram topic relevance (capped below freshness), curation/kind priority, and `sourceGameId`/`kind` diversity, and uses resolved persona display names (including procedural lookups). `retrieval.ts` filters live memory items against existing finished games, and `pipeline-service.ts` retries invalidation CAS cleanly without aborting remaining heads/packs. `MemoriesTabPanel` groups `Played Together` / `Mentors` / `Opponents` / procedural opponents without duplicate options, guards against stale cross-persona/theme fetches & late `PATCH` races, exposes `All / Active / Suppressed` filters (auto-resetting when empty), and clarifies theme/Spoiler isolation. Player-owned `journal_entries` survive game deletions (`source_artifact_id` cleared on delete), keep displaced candidate tombstones (`promotedEntryId`/`dismissed`), claim candidates via CAS-first 5-retry atomic update (with duplicate-promotion/dismissal rejection and best-effort rollback on write failure), reject whitespace-only `playerNote` updates, trigger `backupService.scheduleBackup('journal_updated')` on create/update/delete, project Classic persona names using the linked match's `personaId` (`preferredPersonaId`), surface `playerNoteProjected?: boolean` (preserved across inline confirmation to prevent silent overwrite or unprojected leaks), and support `My Journal` text search (raw + `humanizeText`), concept-tag filtering, player-entries-first ordering with collapsible drafts (`aria-expanded`), custom-tag-preserving inline editing, cross-theme `(Xianxia)` / `(Classic)` labels on `MemoriesTabPanel` `Played Together` options, and `?game=<id>&review=1&move=<n>` replay deep-links inside the 5-tab `InsightsView` UI (`Your Path` / `At a Glance` default landing + 4 deep-dive tabs).

---

## 7. Enriched Analysis, `AnalysisBroker` & Unassisted Guardrails (`#10 (Enriched Analysis, KataGo broker & Daoist intent)`)

Shipped additively with **zero SQLite schema changes** (`settings.enrichedAnalysis?: boolean`, default `true`, persisted via `settings_extra_json.extraFields`) and **zero extra KataGo or LLM calls on ordinary `playTurn`**:

- **Request-Scoped Study Broker (`apps/server/src/ai/analysis-broker.ts`):** `GameService.askQuestion` creates a single `RequestAnalysisContext` sharing the existing `10s` Ask budget, enforcing `CPU 2` / `GPU 3` probe caps and freshness checks (`assertFresh()`). Common study questions route deterministically (`routeStudyQuestion`: `explainRecommendation`, `compareAlternatives`, `explainPlayedMove`, `evaluateVariation` preserving ko repeats and `PASS`); complex non-offline questions may call `orchestrator.planBrokerQuery` followed by strict `validatePlannerQuery` bounds/order/unassisted allowlist checks (rejecting invalid/disallowed middle plies rather than dropping them). Displayed recommendations retain snapshot precedence with honest fresh-search disagreement notes, and `evaluateVariation` converts leaf scores back to the original mover's perspective.
- **Conceptual Distillation, Retrospective Intent & Output Guards (`conceptual-distiller.ts`, `intent-card.ts`, `orchestrator.ts`):** Shared `resolveAskUnassistedMode` prevents active-play mid-game reviews from escalating disclosure when recommendations are OFF. `UnassistedOutputGuard` checks outputs with the NFKC/lowercase/whitespace/newline/hyphen tokenizer (treating captured and undone empty points as leaks; narrow lowercase `a` unit exception), retries once, and falls back safely while preserving `selectedCandidateId` on turn requests. Retrospective `MoveIntentBrief` derives intent strictly from existing turn shortlist scores (`offline_demo` stays `null`).
- **Concurrent `Ask` Idempotency & Undo Fencing (`game-service.ts`, `json-file-repository.ts`):** `appendAskBanter` returns `AppendAskBanterResult` (`{ game, committed }`) so concurrent duplicate `Ask` requests emit only one `ask_completed` SSE event and return the canonical answer. `tryResolveExistingAsk` + `askRequestDisclosure` enforce question match, disclosure-mode match (`IdempotencyMismatchError` on opposite `recommendationsActive`), and unassisted leak verification on cached replays. `buildGameReviewSummary` and `prompt-builder.ts` mask undo headers, raw `playerMessage`, and raw numeric losses when unassisted. See [Enriched Analysis & Bounded KataGo Broker](./enriched-analysis-broker.md) and [Enriched Analysis Validation Report](./reports/2026-12-29-enriched-analysis-validation.md).
