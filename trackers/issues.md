# Dao of Go — GitHub Issues Tracker

> Living index; GitHub Issues are authoritative for status and detailed acceptance criteria. This is an optional research backlog, not a milestone commitment. See [tasks](tasks.md), [status](status.md), [handoff](prompt.md), and [roster reconciliation](roster-reconciliation.md).

## Open research issues (2026-12-18)

| Issue | Scope | Status |
| --- | --- | --- |
| [#1 — Mentor validation](https://github.com/gvbgduh/dao-of-go/issues/1) | Blind/grounded explanations, counterfactuals, retrieval validation | Open |
| [#2 — Comprehension](https://github.com/gvbgduh/dao-of-go/issues/2) | Recognition, explanation, discovery, transfer, contextual mastery | Open |
| [#3 — Longitudinal feedback](https://github.com/gvbgduh/dao-of-go/issues/3) | Recommendation telemetry, historical evidence, shared retrieval spike | Open |
| [#4 — Fellow Daoist relationships](https://github.com/gvbgduh/dao-of-go/issues/4) | Persona-specific shared memories and banter | Open |
| [#5 — Comprehension journal](https://github.com/gvbgduh/dao-of-go/issues/5) | Optional player-owned discoveries and replay | Open |

## Proposed shared historical memory spike (not an architecture decision)

- Preserve canonical local JSON GameRepository and Max-Context-First for the current game. Inspect existing schemas and recommendation telemetry before changes.
- Compare rebuildable SQLite sidecar (structured indexes, FTS5, optional embeddings) with simple JSON indexes. Keep raw games/dialogue immutable where appropriate; derived summaries versioned, provenance-linked, invalidated on edits/undo/deletion.
- Incrementally derive game summaries, concept/event evidence and cross-game rollups. Progressive retrieval: structured filters and recent context, summaries, selected original turns, then deeper search if evidence is insufficient. Track coverage and uncertainty.
- Prefer deterministic routing, caching and bounded context packs; optional cheap subagents for difficult queries, not every request. Benchmark against full-history oracle where feasible, no-history and conventional vector RAG baselines; measure recall, grounding, latency and token cost.
- Separate learning analytics, persona memories and player-confirmed journal entries. Enforce local-first privacy, explicit model sharing, spoiler/theme filtering before retrieval, deletion and provenance.
- Validate with synthetic long histories and actual local games without committing private data. No storage migration or vector database commitment before review.

## Product guardrails

Entertainment through banter and comprehension over win rate. Self-paced 9×9 play is sufficient; no forced difficulty, lessons, streaks, XP, deadlines, roster expansion or Scripture Pavilion work. Existing milestone priorities remain unchanged.

## Maintenance

Refresh this index when issues are created, closed or materially changed. Keep detailed discussion in GitHub and link implementation tasks here when scheduled. Next step: inspect local persistence and context assembly, then propose a small retrieval spike for review.

## Incremental post-game materialization and backup (follow-up design considerations)
- Inspect actual runtime persistence first: SQLite may already be operational; do not assume JSON is canonical or introduce a second database unnecessarily. Verify schema, migrations and WSL deployment locally via CLI.
- On game completion, enqueue durable asynchronous enrichment: game summary, move/concept evidence, recommendation usage, persona events, journal candidates and higher-scale player/history interpretations. Prefer updating affected hierarchy levels incrementally after every game over periodic bulk reductions; compare with every 3–5 games/on-demand only if measurements justify it. Number and shape of levels remain open.
- Make artifacts append-only/versioned with stable game/revision IDs, source references, schema/model/prompt versions and idempotency keys. Re-running must not rewrite already analyzed unchanged games or duplicate evidence; append new-game interpretations and new versions of affected rollups, atomically advance current pointers. Explicit corrections/deletions invalidate or supersede affected derived data and honor privacy deletion. Keep raw data authoritative.
- Durable job state, retry/resume, concurrency control, atomic publication, dependency watermarks and crash recovery. At game start, detect stale/missing artifacts and enqueue catch-up without blocking play. Coalesce duplicate jobs; expose freshness and distinguish pending/failed/ready. Game review can show a processing state until artifacts are ready; ordinary play and current-game coaching continue.
- Game-aware chats consume precomputed compact artifacts and retrieve original evidence progressively; avoid routine per-request subagent calls. Benchmark incremental cost, latency, quality drift, and periodic rebuild/reconciliation needs; use bounded deep analysis only as needed.
- Backup is a separate concern: never store private game data in any branch of the public repo. Evaluate encrypted, consistent SQLite snapshots (online backup API or equivalent; do not blindly copy live WAL database), versioned manifests/checksums, retention, automated restore tests and off-host backup. A separate private repository is a candidate for encrypted exports/snapshots, not a live database; compare with encrypted object storage or dedicated backup tools. No upload or remote backup configuration without explicit approval; exclude credentials and keep encryption keys separate.
- Acceptance: repeated completion/start events are idempotent; new games incrementally update affected levels; interruption resumes safely; review becomes available when ready; stale data is identified; restore recovers raw games and optionally derived artifacts.


## Approved decisions — 2026-12-19

The [durable historical intelligence design](../docs/historical-intelligence-design.md) supersedes earlier tentative lifecycle and backup choices above: automatic mandatory post-scoring review generation and incremental processing at every applicable level after every game; versioned evolving perception; bounded game-start catch-up; backup all analysis and derived artifacts, not only raw games; separate private encrypted backup repository required for owner deployment, optional for others. Existing SQLite support is documented; verify active runtime before choosing schema. Implementation and exact hierarchy remain open.
