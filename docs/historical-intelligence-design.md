# Historical Intelligence, Post-Game Review & Durable Memory

> Approved product/architecture direction, 2026-12-19 (Australia). Following **Carbon** (`gemini-4-carbon-medium`) and **Astra 6.3** (`gpt-6.3-astra`) reviews, the owner approved and shipped the foundation slice: `M8-1 (Recommendation telemetry & unassisted coaching)`, `M8-2 (Relational SQLite storage & live migration)`, and `M8-3 (Private GitHub backup & integrity verification)`. Post-game intelligence pipelines, UI surfaces, and benchmarks for `M9 (Post-Game Review & Historical Intelligence Pipeline)` (GitHub issues `#1`–`#5`) remain to be implemented. Companion to [design overview](design-overview.md) and [requirements](requirements.md); operational work tracked in [issues](../trackers/issues.md).

## Final approved architecture — at a glance

The following combines the implemented `M8-1 (Recommendation telemetry & unassisted coaching)` / `M8-2 (Relational SQLite storage & live migration)` / `M8-3 (Private GitHub backup & integrity verification)` foundation with the target `M9 (Post-Game Review & Historical Intelligence Pipeline)` logical flow (not a claim that `M9 (Post-Game Review & Historical Intelligence Pipeline)` pipelines are already shipped). Categories are logical outputs; `M8-2 (Relational SQLite storage & live migration)` provisions the core v2 relational tables while `M9 (Post-Game Review & Historical Intelligence Pipeline)` pipelines, hierarchy depth, and evaluation remain open.

```mermaid
flowchart TD
    START["Next game starts"] --> CHECK["Freshness and dependency checks"]
    CHECK -->|Stale or missing; bounded catch-up| QUEUE["Durable idempotent job queue"]
    CHECK --> PLAY["Play: KataGo + LLM mentor"]
    PLAY -->|Scoring finalized| RAW["Persist canonical game revision"]
    RAW --> QUEUE
    QUEUE --> MAP["MAP: analyze new or missing game evidence"]
    MAP --> REDUCE["REDUCE: prior artifacts + new evidence"]
    REDUCE --> G["Game intelligence and review"]
    REDUCE --> C["Concept comprehension"]
    REDUCE --> T["Strategic tendencies"]
    REDUCE --> P["Persona relationships"]
    REDUCE --> J["Journal candidates"]
    REDUCE --> E["Evolution of perception"]
    G --> PUB["Atomic publication of versioned artifacts"]
    C --> PUB
    T --> PUB
    P --> PUB
    J --> PUB
    E --> PUB
    PUB --> STORE["Local durable artifact store"]
    STORE --> REVIEW["Review ready; reading optional"]
    STORE --> PACK["Compact game-aware context packs"]
    PACK --> RET["Progressive retrieval when needed"]
    RAW -.-> RET
    RET --> PLAY
    STORE --> BACKUP["Consistent SQLite LFS backup"]
    RAW --> BACKUP
    BACKUP --> PRIVATE["Separate private repository"]
    PRIVATE -.->|Disaster recovery| RESTORE["Verified restore of raw and derived data"]
    RESTORE -.-> STORE
    REVIEW --> START
```

| Decision | Approved contract |
| --- | --- |
| Trigger | Every completed scored game; equivalent finalization for other terminal outcomes (`M9 (Post-Game Review & Historical Intelligence Pipeline)` review queue trigger pending) |
| Review | Automatic generation mandatory; reading optional; next game non-blocking |
| Processing | Every applicable category and level after each game; explicit no-op when unchanged |
| History | Append evidence and version interpretations; preserve unchanged analyses |
| Perception | Inspectable evolution with provenance, confidence and coverage |
| Game start | Bounded freshness checks and catch-up, no redundant processing (backup catch-up `catchUpIfNeeded` live via `M8-3 (Private GitHub backup & integrity verification)`) |
| Retrieval | Precomputed context first; progressive evidence expansion; subagents only as needed |
| Persistence | Option A — single-file relational SQLite (`data/dao-of-go.sqlite`, `node:sqlite`, `STRICT` schema v2) implemented in `M8-2 (Relational SQLite storage & live migration)` under `D5 (Persistence backend)` |
| Telemetry | Per-turn recommendation exposure & unassisted coaching mode implemented in `M8-1 (Recommendation telemetry & unassisted coaching)` |
| Backup | All raw and derived data (`games`, `game_moves`, `game_turns`, `banter_entries`, `artifacts`, `artifact_heads`, `artifact_dependencies`, `journal_entries`, `jobs`, `backup_meta`, `backup_runs`) via online snapshot |
| Destination | Separate private GitHub repository (`gvbgduh/dao-of-go-backups` for the owner) storing plain unencrypted Git LFS snapshots (`dao-of-go.sqlite`, `manifest.json`, `.gitattributes` on `main`); optional and disabled by default when `DAO_OF_GO_BACKUP_REPO` is unset |
| Recovery | Restore first via direct clone/download + Git LFS checkout + SHA-256 verification (`npm run backup:verify` / `verifyClonedBackupRepo`); recomputation only as exceptional fallback |
| Open engineering choices | `M9 (Post-Game Review & Historical Intelligence Pipeline)` pipeline hierarchy depth, model routing, comprehension thresholds, prompt budgets, backup retention pruning, and retrieval benchmarks |

## 1. Purpose and boundaries
Entertainment through character banter and comprehension through play, not rank, win rate, deadlines or compulsory lessons. Assisted 9×9 play is a complete experience; larger boards and existing flows remain supported. Deterministic Go rules and KataGo remain authoritative for board facts and engine estimates; LLMs interpret evidence, never invent tactical facts or claim engine estimates prove strategic causation. No required Scripture Pavilion or roster expansion.

## 2. Approved lifecycle
Every completed scored game MUST automatically enter a post-game review workflow and enqueue processing across all applicable artifact categories and hierarchy levels. Mandatory means automatic generation, not compulsory reading or blocking the next game. Show pending/processing/ready/failed review states, with retry and access to the original game. Play can continue while processing. For resignation or other terminal outcomes, define equivalent finalization without inventing a score. Game start checks missing/stale artifacts and may enqueue catch-up subject to freshness thresholds, bounded workload, retry backoff and concurrency guardrails; it must not redo unchanged work or block play.

## 3. Incremental map/reduce and evolving perception
At each game end, map the new game into evidence and summary artifacts, then incrementally reduce into all affected higher-level artifacts. Every game triggers the full applicable pipeline; unchanged or inapplicable outputs can be explicitly recorded as no-op. Do not default to batching every 3–5 games or full-history reanalysis. Periodic reconciliation/deeper rebuilds are exceptional, on demand or justified by measured drift/cost.
 
Logical categories (not a fixed hierarchy depth; `M9 (Post-Game Review & Historical Intelligence Pipeline)` derives these from `M8-2 (Relational SQLite storage & live migration)` tables):
- Per-game review, strategic turning points, engine evidence, recommendation exposure/explicit acceptance versus independent selection, dialogue and context. (**Foundation implemented in `M8-1 (Recommendation telemetry & unassisted coaching)`:** client tracking in `apps/web/src/go/recommendationTelemetry.ts`, `MatchView.tsx`, and `useGameController.ts` records `revealedDuringTurn`, `shownAtCommit`, deduplicated `shownCoords` union, `maxCountShown`, `source: 'live_client'`, matched move coordinate detection, and structured `recommendationsActive` state on turn/`Ask` requests; server validation and prompt enforcement in `apps/server/src/http/game-service.ts`, `apps/server/src/ai/prompt-builder.ts`, and `apps/server/src/ai/orchestrator.ts` inject `Unassisted Play Mode (Board Recommendations OFF)` rules when inactive and omit `Strongest continuations`, `Weaker board candidates`, and `best=[...]` coordinates across all turn slices so the mentor provides conceptual/directional advice without leaking exact next-move coordinates.)
- Concept-level evidence and comprehension (recognition, explanation, discovery, transfer, contextual mastery), including uncertainty and coverage *(pending `M9 (Post-Game Review & Historical Intelligence Pipeline)`)*.
- Longitudinal player tendencies, strengths, weaknesses and evolving hypotheses *(pending `M9 (Post-Game Review & Historical Intelligence Pipeline)`)*.
- Persona-specific relationship memories, real shared moments, banter and callbacks *(pending `M9 (Post-Game Review & Historical Intelligence Pipeline)`)*.
- Journal candidates and separate player-confirmed discoveries *(table provisioned in `M8-2 (Relational SQLite storage & live migration)`; UI & pipelines pending `M9 (Post-Game Review & Historical Intelligence Pipeline)`)*.
- Compact cross-category/player/persona context packs for future game-aware conversations *(pending `M9 (Post-Game Review & Historical Intelligence Pipeline)`)*.

Retain immutable analysis versions for unchanged source revisions; append new game evidence and new versions of affected interpretations, atomically advance latest pointers. Each interpretation records evidence references, previous version, confidence/coverage, and why it changed. A hypothesis may strengthen, weaken or be superseded; prior perceptions remain inspectable. Explicit corrections, privacy deletion and spoiler eligibility (`D8 (Spoiler Mode toggle)`) override historical retention. Player-confirmed journal entries must not be silently rewritten.

## 4. Persistence and job reliability
**Approved & Implemented Option A — Single-File Relational SQLite (`data/dao-of-go.sqlite`) (`M8-2 (Relational SQLite storage & live migration)`, `D5 (Persistence backend)`):**
- Uses Node 26 built-in `node:sqlite` (`WAL`, `synchronous=FULL`, `foreign_keys=ON`, `STRICT` schema v2 in `apps/server/src/repository/sqlite-schema.ts`, `SqliteGameRepository` in `apps/server/src/repository/sqlite-repository.ts`).
- Normalizes repeated data (e.g., storing `rules_json` once per game rather than twice per turn) while preserving lossless `StoredGame` round-trip (tested via `isDeepStrictEqual` on v1→v2 upgrade) and atomic read transactions in `loadGame`.
- Live migration completed on the owner's dataset: `5` legacy games (`500` moves, `252` turns, `447` banter entries) migrated to `1,757,184` bytes (`~1.76 MB` vs `2.54 MB` JSON) with original `data/games/*.json` preserved untouched and owner legacy recommendation backfill applied (`1st` game unassisted; later `4` games backfilled where prior `recommendedNextMoves` existed).
- **Schema v2 tables implemented:**
  - **Core game tables:** `schema_migrations`, `games`, `game_moves`, `game_turns` (with normalized player assessment + `rec_*` recommendation telemetry columns), and `banter_entries`.
  - **Post-game intelligence, job readiness & backup tables (schema ready; Issue `#1`–`#5` pipelines remain to be implemented in `M9 (Post-Game Review & Historical Intelligence Pipeline)`):** `artifacts`, `artifact_heads`, `artifact_dependencies`, `artifacts_fts` (`FTS5` with `porter unicode61`), `journal_entries`, `jobs` (lease-fenced with `lease_token`), `backup_meta` (`change_generation`), and `backup_runs`.

Keep canonical game records authoritative, derived artifacts separately identifiable, local-first and `.gitignore`d (`data/`, `*.sqlite*`). Exact `M9 (Post-Game Review & Historical Intelligence Pipeline)` model routing, hierarchy depth, and prompt budgets require an implementation spike.

Use stable game/revision/move IDs, artifact type/scope/version, source dependency references, model/prompt/schema versions, timestamps and idempotency keys. Durable job queue/state (`jobs` with `idempotency_key`, `attempts`, `run_after`, `lease_until`, `lease_token`), dependency watermarks (`artifact_dependencies`), atomic publication (`artifact_heads`), single-writer/concurrency controls, retry/resume, coalescing and crash recovery govern `M9 (Post-Game Review & Historical Intelligence Pipeline)` workers. A repeated event or rerun must not mutate already analyzed unchanged games or duplicate evidence. Explicit reanalysis produces a new version. Undo/edit/delete invalidates dependent outputs; stale or partial results are identified, never presented as fresh.

## 5. Retrieval and context
Retain Max-Context-First for the current game. In `M9 (Post-Game Review & Historical Intelligence Pipeline)`, consume precomputed compact artifacts by default; progressively expand via structured filters, game summaries, concept/persona/event indexes, selected original turns and optional deeper investigation. Schema v2 already provisions relational indexes and `artifacts_fts` (`FTS5` with `porter unicode61`); embeddings/vector RAG remain excluded unless benchmarked benefit warrants them. Avoid a subagent on every request; deterministic routing and cached context packs first, bounded cheap subagents when evidence is insufficient. Preserve provenance and distinguish unknown from absent. Apply `D8 (Spoiler Mode toggle)`, theme, and persona eligibility before retrieval and model exposure; explicit scoped sharing with connected LLMs, no private data in public source repository.

## 6. Backup and recovery — approved & implemented (`M8-3 (Private GitHub backup & integrity verification)`)
Back up **all** canonical games, dialogue, journal entries, analysis outputs, every post-processing artifact and historical interpretation version, job/dependency metadata and manifests needed for restoration in the single SQLite snapshot. Derived artifacts are not disposable: recomputation is disaster fallback, not normal restore.

- **Explicit Plain Unencrypted Git LFS Decision (`gvbgduh/dao-of-go-backups`):** After **Carbon** (`gemini-4-carbon-medium`) and **Astra 6.3** (`gpt-6.3-astra`) reviews, the owner reviewed the encryption trade-off and **explicitly chose plain unencrypted snapshots** for the private GitHub repository `gvbgduh/dao-of-go-backups` (no secrets or credentials are stored in SQLite; Git LFS tracks `dao-of-go.sqlite` alongside `manifest.json` and `.gitattributes` on `main` for direct clone/download recovery without key-management complexity).
- **Deployment Policy:** Required for the owner's deployment via `DAO_OF_GO_BACKUP_REPO`; optional and disabled by default for other installations when `DAO_OF_GO_BACKUP_REPO` is unset. Never copy a live WAL database blindly or store private data in any branch of the public `gvbgduh/dao-of-go` repository.
- **Implemented Safeguards (`apps/server/src/backup/backup-service.ts`):**
  - Online `node:sqlite` `backup()` snapshot -> read-only `PRAGMA integrity_check` & `PRAGMA foreign_key_check`.
  - Refusal to target public `gvbgduh/dao-of-go`, URL query/fragment rejection, push URL verification, and `gh repo view --json isPrivate` privacy enforcement when checkable.
  - Worktree ownership marker (`.dao-of-go-backup-worktree`) + `.git/info/exclude`, cross-process `.lock`, remote-verified no-op skip via `change_generation` (`backup_meta`), and clone + Git LFS + SHA-256 restore verification (`npm run backup:verify` / `verifyClonedBackupRepo`).
- **Implemented Operational Flow:**
  - Automatic non-blocking backup after game finalization (`GameService`), plus automatic catch-up on startup and game start (`catchUpIfNeeded`).
  - Generic `/api/health` warning + detailed `/api/backup/status` & `POST /api/backup/run` endpoints, surfaced via a visible `EntryHub` amber failure banner and `MatchSettingsDrawer` `Backup` status with manual `Retry Backup` / `Back Up Now` controls without losing local records or blocking play.

## 7. Validation and acceptance
- **Implemented (`M8-1 (Recommendation telemetry & unassisted coaching)`, `M8-2 (Relational SQLite storage & live migration)`, `M8-3 (Private GitHub backup & integrity verification)`):**
  - Lossless `StoredGame` v1->v2 SQLite migration (`isDeepStrictEqual`), atomic reads, WAL integrity (`PRAGMA integrity_check`, `PRAGMA foreign_key_check`), per-turn recommendation telemetry + unassisted prompt omission across all turn slices, and clone + Git LFS + SHA-256 backup restore verification (`npm run backup:verify` / `verifyClonedBackupRepo`) without model calls.
- **Remaining for `M9 (Post-Game Review & Historical Intelligence Pipeline)` (Issues `#1`–`#5`):**
  - Completion triggers review and every applicable category/level; start catches stale work within guardrails.
  - Duplicate events, retries, crashes and concurrent starts do not duplicate or overwrite unchanged evidence; publication is atomic.
  - New game updates affected interpretations with inspectable evolution; corrections/deletion propagate.
  - Compare incremental vs clean rebuild/full-history oracle where feasible, no-history and conventional retrieval baselines; measure evidence recall, groundedness, coverage, latency, tokens, drift and storage growth.
  - Validate blind vs engine-grounded explanations, counterfactuals, deterministic board facts and uncertainty; assess comprehension separately from assisted wins.
  - Preserve joyful, optional consumption of reviews/journal, no forced difficulty progression, streaks or lessons.

## 8. Implementation handoff
The storage, telemetry, and backup foundation (`M8-1 (Recommendation telemetry & unassisted coaching)`, `M8-2 (Relational SQLite storage & live migration)`, `M8-3 (Private GitHub backup & integrity verification)`) is implemented and live-migrated on WSL. Next work in `M9 (Post-Game Review & Historical Intelligence Pipeline)` covers the post-scoring review queue trigger and worker execution, incremental map-reduce pipelines, concept comprehension, persona memories, player journal UI, progressive retrieval over `artifacts` / `artifacts_fts`, and validation benchmarks for GitHub issues `#1`–`#5` via the [tracker](../trackers/issues.md). Keep public fixtures synthetic.
