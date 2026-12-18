# Historical Intelligence, Post-Game Review & Durable Memory

> Approved product/architecture direction, 2026-12-19 (Australia). Implementation details and benchmarks remain open. Companion to [design overview](design-overview.md) and [requirements](requirements.md); operational work tracked in [issues](../trackers/issues.md).

## Final approved architecture — at a glance

The following is the approved logical design, not a claim of implemented components. Categories are logical outputs; their physical schemas and hierarchy depth remain open.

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
    STORE --> BACKUP["Consistent encrypted backup"]
    RAW --> BACKUP
    BACKUP --> PRIVATE["Separate private repository"]
    PRIVATE -.->|Disaster recovery| RESTORE["Verified restore of raw and derived data"]
    RESTORE -.-> STORE
    REVIEW --> START
```

| Decision | Approved contract |
| --- | --- |
| Trigger | Every completed scored game; equivalent finalization for other terminal outcomes |
| Review | Automatic generation mandatory; reading optional; next game non-blocking |
| Processing | Every applicable category and level after each game; explicit no-op when unchanged |
| History | Append evidence and version interpretations; preserve unchanged analyses |
| Perception | Inspectable evolution with provenance, confidence and coverage |
| Game start | Bounded freshness checks and catch-up, no redundant processing |
| Retrieval | Precomputed context first; progressive evidence expansion; subagents only as needed |
| Backup | All raw and derived artifacts, including historical versions and job metadata |
| Destination | Separate private encrypted backup repository required for owner; optional for others |
| Recovery | Restore first; recomputation only as exceptional fallback |
| Open engineering choices | Schema, hierarchy depth, model routing, thresholds, budgets, backup retention and key management |

## 1. Purpose and boundaries
Entertainment through character banter and comprehension through play, not rank, win rate, deadlines or compulsory lessons. Assisted 9×9 play is a complete experience; larger boards and existing flows remain supported. Deterministic Go rules and KataGo remain authoritative for board facts and engine estimates; LLMs interpret evidence, never invent tactical facts or claim engine estimates prove strategic causation. No required Scripture Pavilion or roster expansion.

## 2. Approved lifecycle
Every completed scored game MUST automatically enter a post-game review workflow and enqueue processing across all applicable artifact categories and hierarchy levels. Mandatory means automatic generation, not compulsory reading or blocking the next game. Show pending/processing/ready/failed review states, with retry and access to the original game. Play can continue while processing. For resignation or other terminal outcomes, define equivalent finalization without inventing a score. Game start checks missing/stale artifacts and may enqueue catch-up subject to freshness thresholds, bounded workload, retry backoff and concurrency guardrails; it must not redo unchanged work or block play.

## 3. Incremental map/reduce and evolving perception
At each game end, map the new game into evidence and summary artifacts, then incrementally reduce into all affected higher-level artifacts. Every game triggers the full applicable pipeline; unchanged or inapplicable outputs can be explicitly recorded as no-op. Do not default to batching every 3–5 games or full-history reanalysis. Periodic reconciliation/deeper rebuilds are exceptional, on demand or justified by measured drift/cost.
 
Logical categories (not a fixed schema or hierarchy depth):
- Per-game review, strategic turning points, engine evidence, recommendation exposure/explicit acceptance versus independent selection, dialogue and context.
- Concept-level evidence and comprehension (recognition, explanation, discovery, transfer, contextual mastery), including uncertainty and coverage.
- Longitudinal player tendencies, strengths, weaknesses and evolving hypotheses.
- Persona-specific relationship memories, real shared moments, banter and callbacks.
- Journal candidates and separate player-confirmed discoveries.
- Compact cross-category/player/persona context packs for future game-aware conversations.

Retain immutable analysis versions for unchanged source revisions; append new game evidence and new versions of affected interpretations, atomically advance latest pointers. Each interpretation records evidence references, previous version, confidence/coverage, and why it changed. A hypothesis may strengthen, weaken or be superseded; prior perceptions remain inspectable. Explicit corrections, privacy deletion and spoiler eligibility override historical retention. Player-confirmed journal entries must not be silently rewritten.

## 4. Persistence and job reliability
Existing architecture documents optional built-in node:sqlite SqliteGameRepository and JSON migration support. Verify actual WSL configuration and schemas before implementation; reuse existing SQLite if active rather than assuming a second store. Keep canonical game records authoritative, derived artifacts separately identifiable, local-first and gitignored. Exact tables, artifact shapes, hierarchy depth, model routing and budgets require a spike.

Use stable game/revision/move IDs, artifact type/scope/version, source dependency references, model/prompt/schema versions, timestamps and idempotency keys. Durable job queue/state, dependency watermarks, atomic publication, single-writer/concurrency controls, retry/resume, coalescing and crash recovery. A repeated event or rerun must not mutate already analyzed unchanged games or duplicate evidence. Explicit reanalysis produces a new version. Undo/edit/delete invalidates dependent outputs; stale or partial results are identified, never presented as fresh.

## 5. Retrieval and context
Retain Max-Context-First for the current game. Consume precomputed compact artifacts by default; progressively expand via structured filters, game summaries, concept/persona/event indexes, selected original turns and optional deeper investigation. SQLite indexes and FTS5 are candidates; embeddings/vector RAG only if benchmarked benefit warrants them. Avoid a subagent on every request; deterministic routing and cached context packs first, bounded cheap subagents when evidence is insufficient. Preserve provenance and distinguish unknown from absent. Apply spoiler/theme and persona eligibility before retrieval and model exposure; explicit scoped sharing with connected LLMs, no private data in public source repository.

## 6. Backup and recovery — approved
Back up **all** canonical games, dialogue, journal entries, analysis outputs, every post-processing artifact and historical interpretation version, job/dependency metadata and manifests needed for restoration. Derived artifacts are not disposable: recomputation is disaster fallback, not normal restore. Use consistent SQLite snapshots via supported online backup or equivalent, checksums, versioned manifests, encryption before off-host transfer, separate key custody, retention and restore tests. Never copy a live WAL database blindly or store private data in a branch of the public repository.

A separate private GitHub repository for encrypted backup exports is approved and required for the owner's deployment; optional, opt-in and disabled by default for other installations. Private repo is a backup destination, not the live database. Verify destination privacy, authentication, encryption, repository growth/size limits and restore workflow before enabling uploads. Exclude credentials and keys. Backup failure must be visible and retryable without losing local records or blocking play. Exact repository name, credentials, encryption/key recovery and retention schedule remain to be configured locally; no data transfer is authorized merely by this design document.

## 7. Validation and acceptance
- Completion triggers review and every applicable category/level; start catches stale work within guardrails.
- Duplicate events, retries, crashes and concurrent starts do not duplicate or overwrite unchanged evidence; publication is atomic.
- New game updates affected interpretations with inspectable evolution; corrections/deletion propagate.
- Compare incremental vs clean rebuild/full-history oracle where feasible, no-history and conventional retrieval baselines; measure evidence recall, groundedness, coverage, latency, tokens, drift and storage growth.
- Validate blind vs engine-grounded explanations, counterfactuals, deterministic board facts and uncertainty; assess comprehension separately from assisted wins.
- Restore raw and derived data from encrypted backup and verify checksums, history and review availability without model calls.
- Preserve joyful, optional consumption of reviews/journal, no forced difficulty progression, streaks or lessons.

## 8. Implementation handoff
Inspect actual WSL SQLite configuration, GameRepository, scoring finalization, existing Review Game path, recommendation telemetry and context assembly. Propose schema and job lifecycle, review with existing multi-model governance, then implement a small vertical slice and test recovery before expanding categories. Keep public fixtures synthetic. See GitHub issues #1–#5 via the [tracker](../trackers/issues.md).
