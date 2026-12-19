# Dao of Go — GitHub Issues Tracker

> Living index; GitHub Issues are authoritative for status and detailed acceptance criteria. This is an optional research backlog, not a milestone commitment. See [tasks](tasks.md), [status](status.md), [handoff](prompt.md), and [roster reconciliation](roster-reconciliation.md).

## Open research issues (2026-12-18; `M9 (Post-Game Review & Historical Intelligence Pipeline)`)

| Issue | Scope | Status |
| --- | --- | --- |
| [#1 — Mentor validation](https://github.com/gvbgduh/dao-of-go/issues/1) | Blind/grounded explanations, counterfactuals, retrieval validation (`M9 (Post-Game Review & Historical Intelligence Pipeline)`) | Open |
| [#2 — Comprehension](https://github.com/gvbgduh/dao-of-go/issues/2) | Recognition, explanation, discovery, transfer, contextual mastery (`M9 (Post-Game Review & Historical Intelligence Pipeline)`) | Open |
| [#3 — Longitudinal feedback](https://github.com/gvbgduh/dao-of-go/issues/3) | Recommendation telemetry (`M8-1 (Recommendation telemetry & unassisted coaching)` foundation shipped), historical evidence, shared retrieval (`M9 (Post-Game Review & Historical Intelligence Pipeline)`) | Open |
| [#4 — Fellow Daoist relationships](https://github.com/gvbgduh/dao-of-go/issues/4) | Persona-specific shared memories and banter (`M9 (Post-Game Review & Historical Intelligence Pipeline)`) | Open |
| [#5 — Comprehension journal](https://github.com/gvbgduh/dao-of-go/issues/5) | Optional player-owned discoveries and replay (`journal_entries` table provisioned in `M8-2 (Relational SQLite storage & live migration)`; UI & pipelines in `M9 (Post-Game Review & Historical Intelligence Pipeline)`) | Open |

## Foundation shipped (`M8-1 (Recommendation telemetry & unassisted coaching)`, `M8-2 (Relational SQLite storage & live migration)`, `M8-3 (Private GitHub backup & integrity verification)`) & remaining `M9 (Post-Game Review & Historical Intelligence Pipeline)` scope

Following **Carbon** (`gemini-4-carbon-medium`) and **Astra 6.3** (`gpt-6.3-astra`) reviews on `2026-12-19`, the owner approved and shipped the persistence, telemetry, and backup foundation (`M8-1 (Recommendation telemetry & unassisted coaching)`, `M8-2 (Relational SQLite storage & live migration)`, `M8-3 (Private GitHub backup & integrity verification)`):

### Shipped foundation (`2026-12-19`)
- **Option A — Single-File Relational SQLite (`data/dao-of-go.sqlite`, `M8-2 (Relational SQLite storage & live migration)`, `D5 (Persistence backend)`):**
  - Implemented `STRICT` schema v2 (`apps/server/src/repository/sqlite-schema.ts`) and `SqliteGameRepository` (`apps/server/src/repository/sqlite-repository.ts`) on Node 26 built-in `node:sqlite` (`WAL`, `synchronous=FULL`, `foreign_keys=ON`).
  - Normalizes repeated fields (e.g., `rules_json` stored once per game rather than twice per turn) while preserving lossless `StoredGame` round-trip (`isDeepStrictEqual` verified on v1→v2 upgrade) and atomic read transactions in `loadGame`.
  - Live-migrated `5` legacy games (`500` moves, `252` turns, `447` banter entries) into `1,757,184` bytes (`~1.76 MB` vs `2.54 MB` JSON), keeping original `data/games/*.json` untouched.
  - Core game tables active (`schema_migrations`, `games`, `game_moves`, `game_turns` with normalized player assessment and `rec_*` telemetry columns, `banter_entries`), plus `M9 (Post-Game Review & Historical Intelligence Pipeline)` & backup readiness tables provisioned in v2 (`artifacts`, `artifact_heads`, `artifact_dependencies`, `artifacts_fts` with `FTS5` `porter unicode61`, `journal_entries`, lease-fenced `jobs` with `lease_token`, `backup_meta` with `change_generation`, `backup_runs`).
- **Per-Turn Recommendation Telemetry & Unassisted Coaching (`M8-1 (Recommendation telemetry & unassisted coaching)`):**
  - Client (`apps/web/src/go/recommendationTelemetry.ts`, `MatchView.tsx`, `useGameController.ts`) tracks `revealedDuringTurn`, `shownAtCommit`, deduplicated `shownCoords` union, `maxCountShown`, `source: 'live_client'`, matched move coordinate detection, and `recommendationsActive` on turn/`Ask` requests.
  - Server (`apps/server/src/http/game-service.ts`, `apps/server/src/ai/prompt-builder.ts`, `apps/server/src/ai/orchestrator.ts`) validates telemetry server-side, injects `Unassisted Play Mode (Board Recommendations OFF)` rules when inactive, and omits `Strongest continuations`, `Weaker board candidates`, and `best=[...]` coordinates across all turn slices.
  - Owner legacy recommendation backfill applied across the `5` migrated games (`1st` game unassisted; later `4` games backfilled where prior `recommendedNextMoves` existed).
- **Private GitHub Backup via Plain Unencrypted Git LFS (`M8-3 (Private GitHub backup & integrity verification)`):**
  - Owner explicitly reviewed the encryption trade-off and **chose plain unencrypted snapshots** for `gvbgduh/dao-of-go-backups` (no secrets/credentials are stored in SQLite; Git LFS tracks `dao-of-go.sqlite`, `manifest.json`, and `.gitattributes` on `main` for direct clone/download recovery without key-management complexity). Optional and disabled by default when `DAO_OF_GO_BACKUP_REPO` is unset.
  - Implemented safeguards in `apps/server/src/backup/backup-service.ts`: online `node:sqlite` `backup()` snapshot -> read-only `PRAGMA integrity_check` & `PRAGMA foreign_key_check` -> refusal to target public `gvbgduh/dao-of-go`, URL query/fragment rejection, push URL verification, `gh repo view --json isPrivate` check, `.dao-of-go-backup-worktree` marker + `.git/info/exclude`, cross-process `.lock`, remote-verified no-op skip via `change_generation`, and clone + Git LFS + SHA-256 restore verification (`npm run backup:verify` / `verifyClonedBackupRepo`).
  - Automatic non-blocking backup after game finalization (`GameService`), startup & game-start catch-up (`catchUpIfNeeded`), `/api/health` warning + `/api/backup/status` & `POST /api/backup/run`, and `EntryHub` failure banner + `MatchSettingsDrawer` `Backup` status with `Retry Backup` / `Back Up Now` controls.

### Remaining work in `M9 (Post-Game Review & Historical Intelligence Pipeline)` (Issues `#1`–`#5`)
- Post-scoring review queue trigger & durable lease-fenced worker execution over `jobs`.
- Incremental map-reduce artifact pipeline (`artifacts`, `artifact_heads`, `artifact_dependencies`) across per-game reviews, concept comprehension, longitudinal tendencies, persona memories, journal candidates, and compact context packs.
- Player journal UI over `journal_entries`, progressive retrieval over `artifacts_fts` / structured indexes (with `D8 (Spoiler Mode toggle)` and theme gating before retrieval/exposure), and evaluation benchmarks (incremental vs full-history oracle, no-history, and conventional retrieval baselines; blind vs engine-grounded explanations & counterfactuals).

## Product guardrails

Entertainment through banter and comprehension over win rate. Self-paced 9×9 play is sufficient; no forced difficulty, lessons, streaks, XP, deadlines, roster expansion or Scripture Pavilion work. Keep Max-Context-First for the current game, enforce local-first privacy (`data/`, `*.sqlite*` `.gitignore`d; public fixtures synthetic), and keep `D8 (Spoiler Mode toggle)` OFF by default.

## Maintenance

Refresh this index when issues are created, closed or materially changed. Keep detailed discussion in GitHub and link implementation tasks here when scheduled. Next step: begin `M9 (Post-Game Review & Historical Intelligence Pipeline)` vertical slice over the implemented `M8-1 (Recommendation telemetry & unassisted coaching)` / `M8-2 (Relational SQLite storage & live migration)` / `M8-3 (Private GitHub backup & integrity verification)` foundation.

## Approved decisions — 2026-12-19

The [durable historical intelligence design](../docs/historical-intelligence-design.md) records the approved and shipped `2026-12-19` architecture:
- **Option A — Single-File Relational SQLite (`data/dao-of-go.sqlite`):** Live-migrated via `node:sqlite` (`STRICT` schema v2) with normalized game/move/turn/banter/telemetry tables plus pre-provisioned `M9 (Post-Game Review & Historical Intelligence Pipeline)` artifact, FTS5, journal, job, and backup metadata tables (`M8-2 (Relational SQLite storage & live migration)`).
- **Per-Turn Recommendation Telemetry & Unassisted Coaching:** Live client exposure tracking + server validation + `Unassisted Play Mode (Board Recommendations OFF)` prompt coordinate omission (`M8-1 (Recommendation telemetry & unassisted coaching)`).
- **Private GitHub Backup via Plain Unencrypted Git LFS (`gvbgduh/dao-of-go-backups`):** Owner explicitly selected plain unencrypted LFS snapshots (`dao-of-go.sqlite`, `manifest.json`, `.gitattributes` on `main`) over client-side encryption, backed by online snapshots, integrity/privacy/worktree/lock checks, automatic post-game & catch-up runs, UI retry controls, and clone + LFS + SHA-256 restore verification (`M8-3 (Private GitHub backup & integrity verification)`).
- **Deferred to `M9 (Post-Game Review & Historical Intelligence Pipeline)`:** Automatic post-scoring review queue trigger & worker execution, incremental map-reduce artifacts, concept comprehension, persona memories, player journal UI, progressive retrieval, and Issue `#1`–`#5` validation benchmarks.
