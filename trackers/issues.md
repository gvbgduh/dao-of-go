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
