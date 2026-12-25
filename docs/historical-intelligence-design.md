# Historical Intelligence, Post-Game Review & Durable Memory

> Shipped architecture reference (updated `2026-12-26`). Built across `M8 (Telemetry, Relational SQLite & Private Backup)` and `M9 (Post-Game Review & Historical Intelligence Pipeline)` (`#1`–`#5`: `M9-1 (Mentor validation & grounded counterfactuals)` through `M9-5 (Player comprehension journal & replay)`), plus `m9-extractor-v4` (`coachingDigest`, endgame/terminal pass-scoring guard, post-game `Ask` streamlining, outcome-independent geometric `shape_efficiency` detection, cross-difficulty/timestamp/evaluated `concept` provenance, stratified exercise sampling), Classic/Xianxia content-hygiene parity, additive `Your Path` / `At a Glance` Chronicles landing, and flow-aware **Tutor vs. partner-isolated Daoist Duel** prompt scoping on `SQLITE_SCHEMA_VERSION = 2`. Companion to [design overview](design-overview.md), [backend services](backend-services.md), [SQLite schema](sqlite-schema.md), [mentor validation](mentor-validation.md), and [requirements](requirements.md); operational tracking lives in [trackers/status.md](../trackers/status.md) and [issues](../trackers/issues.md).

## 0. Entity Hierarchy & The 7 Artifact Categories

Everything persists in one relational SQLite database (`data/dao-of-go.sqlite`, `SQLITE_SCHEMA_VERSION = 2`). Derived artifacts are immutable versioned rows in `artifacts`, with latest pointers tracked in `artifact_heads`, provenance edges in `artifact_dependencies`, and full-text search indexed in `artifacts_fts` (`FTS5`, `porter unicode61`).

```mermaid
flowchart TD
    subgraph L0["Layer 0 — Raw Game State (authoritative during play)"]
        G["games (rules, settings, phase, revision, final_score)"]
        GM["game_moves (stone/pass sequence)"]
        GT["game_turns (assessments, tacticalFacts, rec_* telemetry, candidate selection)"]
        UE["undo_events (verbatim undone moves, turns, banter)"]
        BE["banter_entries (turn replies, in-game & post-game Asks)"]
    end

    subgraph L1["Layer 1 — Per-Game MAP Artifacts (scope: game:<gameId>)"]
        GR["game_review (coachingDigest, postGameDiscussion, gameplayFingerprint, mentorSummary)"]
        JC["journal_candidate (2–4 drafts, promotedEntryId & dismissed tombstones)"]
        PD["perception_delta (audit log per job commit)"]
    end

    subgraph L2["Layer 2 — Cross-Game REDUCE Rollups"]
        CO["concept (scope: concept:<conceptId>, up to 10 heads)"]
        TE["tendency (scope: global, unassisted vs assisted)"]
        PM["persona_memory (scope: personaId:theme:safe|spoilers)"]
    end

    subgraph L3["Layer 3 — Player-Owned Notes & Fast AI Context"]
        JE["journal_entries (independent mutable table; survives undo & delete)"]
        CP["context_pack (compact <= ~480-token digest per persona/theme/spoiler scope)"]
    end

    G & GM & GT & UE & BE -->|"lease-fenced post_game_review job"| GR & JC & PD
    GR --> CO & TE & PM
    CO & TE & PM & JE --> CP
```

| Artifact Category | `scope_key` | Producer | Main Contents | Primary Consumers |
| --- | --- | --- | --- | --- |
| **`game_review`** | `game:<gameId>` | `extractGameEvidence` + optional 1 LLM summary call (`runPostGameReviewJob`) | `gameplayFingerprint` (`m9-extractor-v4`), `recommendationMetrics`, `turningPoints`, `strongMoments`, `conceptObservations`, `undoStats`, `postGameDiscussion`, `coachingDigest`, `mentorSummary` | Chronicles (`Your Path` / `Game Reviews`), `tendency` / `concept` reduce, `buildLongitudinalProgressReview` (`structured_heads`) |
| **`journal_candidate`** | `game:<gameId>` | MAP extraction (optional zero-extra-call LLM `candidateReflections` polish) | Up to 4 optional drafts (post-game reflection, turning points, bright spot, Q&A / clean or loss fallback) with preserved `promotedEntryId` & `dismissed` flags | `Game Reviews` & `My Journal` promotion UI |
| **`perception_delta`** | `game:<gameId>` | Recorded during job commit | Audit list of artifacts created, updated, or `noop` (`vPrev → vNext`, `whyChanged`) | Collapsed technical update log in `Game Reviews` |
| **`concept`** | `concept:<conceptId>` | REDUCE across finished games + server-issued exercises (`comprehension.ts`) | Qualitative stage (`recognition` → `contextual_mastery`), unassisted vs assisted sample counts & sound rates, `distinctGameIds`, per-turn `distinctDifficulties` / `unassistedDifficulties`, `firstObservedAt` / `lastObservedAt`, `evaluated`-tagged `recentEvidence`, `awardedExercises` | `Comprehension & Progress` rubric (`Ranks` / `Cross-rank unassisted` / collapsed `Evidence & game moves` disclosure), Tutor `context_pack` |
| **`tendency`** | `global` | REDUCE across finished `game_review` heads (`retrieval.ts`) | `gamesAnalyzed`, `unassistedGamesCount`, avg loss assisted vs unassisted, `byDifficulty` buckets, recurring focus areas & strengths | `Comprehension & Progress`, `Your Path` focus pills, Tutor `context_pack` |
| **`persona_memory`** | `<personaId>:<theme>:<safe\|spoilers>` | REDUCE per persona/theme/spoiler (`persona-memory.ts`) | Grounded shared moments, callback rotation, durable player edits, `suppressedMemoryIds`, `deletedMemoryIds`, `disabled` | `Fellow Daoists` UI, Tutor **and** partner-isolated Daoist Duel prompts |
| **`context_pack`** | `<personaId>:<theme>:<safe\|spoilers>` | Assembled from `tendency` + `concept` + `persona_memory` + top 4 confirmed `journal_entries` | Pre-budgeted compact summary (`~345–480` tokens) wrapped in `<historical_data>` | Fast Tier 0 live Tutor prompts |

*(Separate from `artifacts`, **`journal_entries`** is a mutable player-owned table — confirmed discoveries survive takebacks, game deletions, and extractor rebuilds.)*

## Final approved architecture — at a glance

The following architecture combines the `M8-1 (Recommendation telemetry & unassisted coaching)` / `M8-2 (Relational SQLite migration)` / `M8-3 (Private backup verification)` foundation with the shipped `M9 (Historical intelligence pipeline)` execution flow (`IntelligenceService`, `DeterministicExtractor`, `MentorValidator`, `ComprehensionTracker`, `PersonaMemoryService`, `ProgressiveRetrievalService`, HTTP `/api/intelligence/*` & `/api/journal*` routes, and the optional `InsightsView` UI). Automated backups continue to run independently on game finalization and startup/game-start catch-up.

```mermaid
flowchart TD
    START["Next game starts"] --> CHECK["Freshness and dependency checks"]
    CHECK -->|"Stale or missing, bounded catch-up"| QUEUE["Durable idempotent job queue"]
    CHECK --> PLAY["Play: KataGo + LLM mentor"]
    PLAY -->|"Scoring finalized"| RAW["Persist canonical game revision"]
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
    RAW -->|"Current trigger: finalize + catch-up (M8-3 (Private backup verification))"| BACKUP["Consistent SQLite LFS/Git backup"]
    STORE -.->|"Snapshot includes stored artifacts when available"| BACKUP
    BACKUP --> PRIVATE["Separate private repository"]
    PRIVATE -.->|"Disaster recovery"| RESTORE["Verified restore of raw and derived data"]
    RESTORE -.-> STORE
    REVIEW --> START
```

| Decision | Approved contract |
| --- | --- |
| Trigger | Every completed scored game and equivalent terminal outcome (`IntelligenceService` enqueues `post_game_review` on finalization + bounded startup/game-start catch-up) |
| Review | Automatic generation mandatory; reading optional; next game non-blocking |
| Processing | Every applicable category and level after each game; explicit no-op when unchanged |
| History | Append evidence and version interpretations; preserve unchanged analyses |
| Perception | Inspectable evolution with provenance, confidence and coverage |
| Game start | Bounded freshness checks and catch-up, no redundant processing (backup catch-up `catchUpIfNeeded` live via `M8-3 (Private backup verification)` when `DAO_OF_GO_BACKUP_AUTO=true`) |
| Retrieval | Precomputed context first; progressive evidence expansion; subagents only as needed |
| Persistence | Option A — single-file relational SQLite (`data/dao-of-go.sqlite`, `node:sqlite`, `STRICT` schema v2) implemented in `M8-2 (Relational SQLite migration)` under `D5 (Persistence backend)` |
| Telemetry | Per-turn recommendation exposure & unassisted coaching mode implemented in `M8-1 (Recommendation telemetry & unassisted coaching)` |
| Backup | All raw and derived data (`games`, `game_moves`, `game_turns`, `banter_entries`, `artifacts`, `artifact_heads`, `artifact_dependencies`, `journal_entries`, `jobs`, `backup_meta`, `backup_runs`) via online snapshot |
| Destination | Separate private GitHub repository (`<owner>/<private-backup-repo>` for owner deployments) storing plain unencrypted Git LFS snapshots recommended (`dao-of-go.sqlite`, `manifest.json`, `.gitattributes` on `main`, with ordinary Git fallback if LFS is unavailable); optional and disabled by default unless `DAO_OF_GO_BACKUP_REPO` is set (and `DAO_OF_GO_BACKUP_AUTO=true` for auto triggers) |
| Recovery | Clone + Git LFS checkout + SHA-256 verification (`npm run backup:verify` / `verifyClonedBackupRepo`) validates snapshots without mutating live DB; manual restore replaces SQLite from verified clone before recomputation |
| Implementation & ongoing tuning | Shipped in `M9 (Historical intelligence pipeline)` (`avgFactualAccuracy: 1.0`, `avgGroundingScore: 1.0`, `70.5%` retrieval token reduction across progressive Tiers 0/1/2, `0` schema bumps, `m9-extractor-v4` `coachingDigest` + geometric `shape_efficiency` + cross-difficulty provenance, Classic/Xianxia parity, Tutor vs. Duel partner isolation); future tuning covers hierarchy depth, backup retention pruning, and live playtesting feedback |

## 1. Purpose and boundaries
Entertainment through character banter and comprehension through play, not rank, win rate, deadlines or compulsory lessons. Assisted 9×9 play is a complete experience; larger boards and existing flows remain supported. Deterministic Go rules and KataGo remain authoritative for board facts and engine estimates; LLMs interpret evidence, never invent tactical facts or claim engine estimates prove strategic causation. No required Scripture Pavilion or roster expansion.

## 2. Approved lifecycle
Every completed scored game MUST automatically enter a post-game review workflow and enqueue processing across all applicable artifact categories and hierarchy levels. Mandatory means automatic generation, not compulsory reading or blocking the next game. Show pending/processing/ready/failed review states, with retry and access to the original game. Play can continue while processing. For resignation or other terminal outcomes, define equivalent finalization without inventing a score. Game start checks missing/stale artifacts and may enqueue catch-up subject to freshness thresholds, bounded workload, retry backoff and concurrency guardrails; it must not redo unchanged work or block play.

## 3. Incremental map/reduce and evolving perception
At each game end, map the new game into evidence and summary artifacts, then incrementally reduce into all affected higher-level artifacts. Every game triggers the full applicable pipeline; unchanged or inapplicable outputs can be explicitly recorded as no-op. Do not default to batching every 3–5 games or full-history reanalysis. Periodic reconciliation/deeper rebuilds are exceptional, on demand or justified by measured drift/cost.
 
Logical categories (not a fixed hierarchy depth; `M9 (Post-Game Review & Historical Intelligence Pipeline)` derives these from `M8-2 (Relational SQLite storage & live migration)` tables):
- Per-game review, strategic turning points, engine evidence, recommendation exposure/explicit acceptance versus independent selection, dialogue and context. (**Foundation implemented in `M8-1 (Recommendation telemetry & unassisted coaching)`:** client tracking in `apps/web/src/go/recommendationTelemetry.ts`, `MatchView.tsx`, and `useGameController.ts` records `revealedDuringTurn`, `shownAtCommit`, deduplicated `shownCoords` union, `maxCountShown`, `source: 'live_client'`, matched move coordinate detection, and structured `recommendationsActive` state on turn/`Ask` requests; server validation and prompt enforcement in `apps/server/src/http/game-service.ts`, `apps/server/src/ai/prompt-builder.ts`, and `apps/server/src/ai/orchestrator.ts` inject `Unassisted Play Mode (Board Recommendations OFF)` rules when inactive and omit `Strongest continuations`, `Weaker board candidates`, and `best=[...]` coordinates across all turn slices so the mentor provides conceptual/directional advice without leaking exact next-move coordinates.)
- Concept-level evidence and comprehension (recognition, explanation, discovery, transfer, contextual mastery), including uncertainty and coverage (**implemented** in `apps/server/src/intelligence/comprehension.ts` via `M9-2 (Comprehension tracking & transfer mastery)` with outcome-independent `classifyMoveConcepts` + geometric `detectBoardShapeSignal`, per-turn `distinctDifficulties` / `unassistedDifficulties`, post-game-`Ask`-invariant `getGameplayObservedAt` chronological ordering, out-of-order `recentEvidence` retention, `NOVEL_POSITIONS`, dihedral transfer transforms, pass-anomaly filtering, alphabetically sorted `candidateOptions`, concept-tailored prompts, stratified >8-game exercise sampling with overflow pass, `isPrivateHistorySharingAllowed` gating on optional exercise LLM feedback, and legacy `m9-extractor-v1`/`v2`/`v3` exercise preservation via `matchesExerciseGameplayFingerprint`).
- Longitudinal player tendencies, strengths, weaknesses and evolving hypotheses (**implemented** in `apps/server/src/intelligence/retrieval.ts` via `M9-3 (Longitudinal feedback & shared retrieval)` with accurate `unassistedGamesCount`, human-readable focus labels, sample floors, and `coachingDigest`-driven progress reviews).
- Persona-specific relationship memories, real shared moments, banter and callbacks (**implemented** in `apps/server/src/intelligence/persona-memory.ts` via `M9-4 (Fellow Daoist relationships & memories)` with same-game superseded auto-memory pruning, non-evicting protection for `editedByPlayer`/suppressed rows under the 24-item cap, topic/word-boundary/CJK-bigram + rotation + diversity scoring in `selectMemoriesForPrompt`, live finished-game filtering in `retrieval.ts`, CAS-retried invalidation with procedural display-name resolution, durable edit/suppress/restore/delete/disable controls, and `Played Together` / procedural-opponent / `All / Active / Suppressed` UI in `MemoriesTabPanel`).
- Journal candidates and separate player-confirmed discoveries (**implemented** via `M9-5 (Player comprehension journal & replay)` with `cand_<id>_postgame` post-game reflection drafts, win/loss multi-angle drafts, tombstone retention across re-extraction, CAS-first atomic candidate claim with rollback on write failure, role-aware Classic persona projection via `preferredPersonaId`, `journal_updated` auto-backup triggers on CRUD, player-entries-first `My Journal` layout with search/`humanizeText` indexing, concept-tag filter, inline custom-tag-preserving concept editing, `Show all` draft collapsing w/ `aria-expanded`, and replay deep-links `?game=<id>&review=1&move=<n>`).
- Compact cross-category/player/persona context packs for future game-aware conversations (**implemented** via `assembleContextPackPayload` and `retrieveHistoricalContext`).

### Post-Game `Ask` Streamlining, `coachingDigest`, Geometric Shape Detection (`m9-extractor-v4`) & Pass Guard
- **Canonical `gameplayFingerprint`:** Hashes rules, terminal state, moves, turns (including `tacticalFacts`, top 3 alternatives, `winrateAfter`, `rootScoreSwing`, recommendation telemetry), `undoSummary`, and `EXTRACTOR_CLASSIFIER_VERSION` (`m9-extractor-v4`), excluding post-game banter and revision bookkeeping so post-game `Ask` chats never falsely mark gameplay analysis stale.
- **Outcome-independent geometric `shape_efficiency` (`detectBoardShapeSignal`):** Uses throw-free `parseGtpCoordsXY` over replayed `signMapAfter` boards to recognize empty triangles (non-capture `2×2` block with 3 friendly + 1 empty), strictly interior tiger's mouths, horizontal/vertical bamboo joints, and midgame contact hanes—never consulting `scoreLoss`, `moveQuality`, or `rootScoreSwing`.
- **Cross-difficulty, timestamp & evaluated provenance (`comprehension.ts`, `pipeline-service.ts`):** Tracks per-turn `distinctDifficulties` / `unassistedDifficulties` (from `playerAssessment.humanSLProfile` rather than only final game settings), `firstObservedAt` / `lastObservedAt` anchored to `getGameplayObservedAt` (latest turn `createdAt`, invariant to post-game `Ask` edits), out-of-order `recentEvidence` retention, and `evaluated` flags on `ConceptEvidenceSnippet` so `InsightsView` distinguishes `Unevaluated` from `Sound`/`Slip`. Exercise generation skips `isPassScoringAnomaly` turns, sorts `candidateOptions` alphabetically, provides concept-tailored explanation prompts, stratifies across up to `24` finished games prioritizing fresh/evaluated review heads (with an overflow pass when needed), and gates optional LLM feedback behind `isPrivateHistorySharingAllowed`.
- **Debounced coalescing refresh:** Finished-game `Ask` messages call `schedulePostGameDiscussionRefresh` (`30_000 ms` debounce) using atomic `supersedeAndEnqueuePostGameReview` and `COALESCE(game_rev, -1) DESC` ordering. Post-game extraction anchors to the latest `finished` checkpoint so scoring-phase `Ask` turns are excluded. Boilerplate `Review Game` prompts skip redundant LLM calls, and same-gameplay refreshes never double-count board concepts.
- **Compact `coachingDigest` (~250–400 tokens/game):** Precomputes `headline`, `peakLead`, `phaseArc` (opening/middle/endgame sound rates), `breakthroughSummary`, `keyDecisionSummary`, `urgencyClusterCount`, `undoHotspots`, `passAnomalyCount`, Classic/Spoiler-filtered `playerVoiceHighlights`, and an evidence-based `nextGameCue` so both in-app progress reviews and future analysis sessions skip raw game fetches.
- **Endgame/terminal pass-scoring guard (`isPassScoringAnomaly`):** Leaves live `assessment.ts` unchanged while correcting endgame/last-turn passes whose `|rootScoreSwing| < 0.8` yet `scoreLoss >= 2.0` (midgame passes are never relabeled), preventing terminal pass scoring quirks from distorting loss averages or turning into false slips.
- **Zero-LLM deterministic upgrade:** `POST /api/intelligence/catch-up` accepts optional validated `{ maxGames, refreshOutdatedExtractors, preserveLlmSummaries }` to upgrade outdated `game_review` digests and rollups without external LLM calls while preserving matching-theme summaries, candidate tombstones, and awarded exercise credit.

Retain immutable analysis versions for unchanged source revisions; append new game evidence and new versions of affected interpretations, atomically advance latest pointers. Each interpretation records evidence references, previous version, confidence/coverage, and why it changed. A hypothesis may strengthen, weaken or be superseded; prior perceptions remain inspectable. Explicit corrections, privacy deletion and spoiler eligibility (`D8 (Spoiler Mode toggle)`) override historical retention. Player-confirmed journal entries must not be silently rewritten.

## 4. Persistence and job reliability
**Approved & Implemented Option A — Single-File Relational SQLite (`data/dao-of-go.sqlite`) (`M8-2 (Relational SQLite migration)`, `D5 (Persistence backend)`):**
- Uses Node 26 built-in `node:sqlite` (`WAL`, `synchronous=FULL`, `foreign_keys=ON`, `STRICT` schema v2 in `apps/server/src/repository/sqlite-schema.ts`, `SqliteGameRepository` in `apps/server/src/repository/sqlite-repository.ts`).
- Normalizes repeated fields (for example storing `rules_json` once per game rather than twice per turn) while preserving lossless `StoredGame` round-trip (`isDeepStrictEqual` verified on `v1 -> v2` upgrades), optional legacy telemetry backfill, and atomic read transactions in `loadGame` while leaving source JSON files untouched (`npm run migrate:sqlite`). *(Owner dataset migration counts and host runtime details live in [trackers/status.md](../trackers/status.md).)*
- **Schema v2 tables implemented:**
  - **Core game tables:** `schema_migrations`, `games`, `game_moves`, `game_turns` (with normalized player assessment + `rec_*` recommendation telemetry columns), and `banter_entries`.
  - **Post-game intelligence, job readiness & backup tables (implemented and active via `M9 (Historical intelligence pipeline)`):** `artifacts`, `artifact_heads`, `artifact_dependencies`, `artifacts_fts` (`FTS5` with `porter unicode61`), `journal_entries`, `jobs` (lease-fenced with `lease_token`), `backup_meta` (`change_generation`), and `backup_runs`.

Keep canonical game records authoritative, derived artifacts separately identifiable, local-first and `.gitignore`d (`data/`, `*.sqlite*`). Exact `M9 (Post-Game Review & Historical Intelligence Pipeline)` model routing, hierarchy depth, and prompt budgets require an implementation spike.

Use stable game/revision/move IDs, artifact type/scope/version, source dependency references, model/prompt/schema versions, timestamps and idempotency keys. Durable job queue/state (`jobs` with `idempotency_key`, `attempts`, `run_after`, `lease_until`, `lease_token`), dependency watermarks (`artifact_dependencies`), atomic publication (`artifact_heads`), single-writer/concurrency controls, retry/resume, coalescing and crash recovery govern `M9 (Post-Game Review & Historical Intelligence Pipeline)` workers. A repeated event or rerun must not mutate already analyzed unchanged games or duplicate evidence. Explicit reanalysis produces a new version. Undo/edit/delete invalidates dependent outputs; stale or partial results are identified, never presented as fresh.

## 5. Retrieval, Flow-Aware Prompt Scoping & Privacy
Retain Max-Context-First for the current game. Live turns consume precomputed compact artifacts first (`~345` tokens via `context_pack`), expanding via `artifacts_fts` (`FTS5` `porter unicode61`) for any query with `>= 2` characters or a CJK ideograph, wrapped inside `<historical_data>` untrusted-data boundaries.

- **Flow-Aware Prompt Scoping (`getPromptContext` → `retrieveHistoricalContext`):**
  - **Guided Tutor (`flow: 'tutor'`, `scopeMode: 'tutor'`):** Receives global `Tendencies`, `Concept progress`, this mentor's `Shared persona callbacks`, confirmed `journal_entries` (content-hygiene projected across themes), and Tier 2 FTS5 hits.
  - **Daoist Duel (`flow: 'duel'`, `scopeMode: 'duel_partner_only'`):** Strictly isolated per Daoist partner (`personaId`). Receives **only** this exact partner's `Shared persona callbacks` (plus `persona_memory` / `game_review` FTS hits and raw-fallback banter from this same `personaId`). Global `Tendencies`, `Concept progress`, confirmed `journal_entries`, and memories from other partners are **never** injected into Duel.
  - **Local Human Pass-and-Play (`opponentMode: 'human_local'`):** Returns `null` so private study records never enter a two-player local game.
- **External-LLM Privacy Consent (`isPrivateHistorySharingAllowed`):** Shared across `game-service.ts`, `pipeline-service.ts`, and `retrieval.ts`. `offline_demo` and loopback-only `ollama_local` (`127.0.0.1` / `localhost` / `::1`) receive private reflections, journal notes, and callbacks by default; external CLI/API providers (including remote `OLLAMA_BASE_URL` hosts) receive them **only** when `DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM=true`. *(Known caveat: `banter_entries` does not yet carry per-message private-history provenance, so replies generated during an Ollama turn may remain in the current match's verbatim history if the player switches providers mid-game.)*
- **Content-Hygiene Classic/Xianxia Parity & Chronicles UI:** `listJournal`, `getGameReviewStatus`, `projectJournalCandidate`, and `buildLongitudinalProgressReview` filter strictly by content hygiene plus `spoilerEligible` rather than blanket cross-theme hiding — applying case-insensitive role-aware `projectClassicPersonaNames`, richer Classic `projectClassicSummary`, and read-only `playerNoteProjected` edit protection while blocking spoiler-eligible review quotes whenever `D8 (Spoiler Mode toggle)` is OFF. The Chronicles UI (`InsightsView`) leads with the additive **`Your Path`** (`At a Glance` in Classic) landing tab (with `ResizeObserver`-measured inline `"Show full note"` expansion) alongside the 4 deep-dive tabs (`Game Reviews`, `Comprehension & Progress`, `Fellow Daoists`, `My Journal`).

## 6. Backup and recovery — approved & implemented (`M8-3 (Private backup verification)`)
Back up **all** canonical games, dialogue, journal entries, analysis outputs, every post-processing artifact and historical interpretation version, job/dependency metadata and manifests needed for restoration in the single SQLite snapshot. Derived artifacts are not disposable: recomputation is disaster fallback, not normal restore.

- **Explicit Plain Unencrypted Git Decision (`<owner>/<private-backup-repo>`):** After **Carbon** (`gemini-4-carbon-medium`) and **Astra 6.3** (`gpt-6.3-astra`) reviews, the owner reviewed the encryption trade-off and **explicitly chose plain unencrypted snapshots** for the dedicated private GitHub backup repository without key-management complexity. Credentials and API tokens are never intended database fields, though unencrypted game records, player chat, and journal notes can contain sensitive free-form text—operators MUST confirm destination repository privacy independently before uploading snapshots. Git LFS (`dao-of-go.sqlite` with `manifest.json` and `.gitattributes` on `main`) is recommended; `BackupService` falls back to ordinary Git objects when `git-lfs` is unavailable on PATH.
- **Deployment Policy:** Required for the owner's deployment via `DAO_OF_GO_BACKUP_REPO` + `DAO_OF_GO_BACKUP_AUTO=true`; optional and disabled by default for other installations when `DAO_OF_GO_BACKUP_REPO` is unset (`DAO_OF_GO_BACKUP_AUTO=true` is also required for automatic finalize/startup/game-start triggers). Never copy a live WAL database blindly or store private data in any branch of the public `gvbgduh/dao-of-go` repository.
- **Implemented Safeguards (`apps/server/src/backup/backup-service.ts`):**
  - Online `node:sqlite` `backup()` snapshot -> read-only `PRAGMA integrity_check` & `PRAGMA foreign_key_check`.
  - Refusal to target public `gvbgduh/dao-of-go`, URL query/fragment rejection, push URL verification, and conditional `gh repo view --json isPrivate` privacy enforcement when `gh` is available and authenticated (otherwise continuing with URL checks only).
  - Worktree ownership marker (`.dao-of-go-backup-worktree`) + `.git/info/exclude`, cross-process `.lock`, pending-change catch-up detection via `change_generation` (`backup_meta`), remote no-op detection via `remoteMatchesSnapshot` (`snapshotSha256` and `lfsEnabled`), and clone + LFS + SHA-256 verification (`npm run backup:verify` / `verifyClonedBackupRepo`) in temporary storage.
- **Implemented Operational Flow:**
  - When `DAO_OF_GO_BACKUP_AUTO=true`, automatic non-blocking backup after game finalization (`GameService`) and journal CRUD (`journal_updated`), plus catch-up on startup and game start (`catchUpIfNeeded`).
  - Generic `/api/health` warning + detailed `/api/backup/status` & `POST /api/backup/run` endpoints, surfaced via a visible `EntryHub` amber failure banner and `MatchSettingsDrawer` `Backup` status with manual `Retry Backup` / `Back Up Now` controls without losing local records or blocking play.

## 7. Validation and acceptance
- **Implemented & Verified (`M8 (Telemetry, Relational SQLite & Private Backup)` & `M9 (Historical intelligence pipeline)`):**
  - Lossless `StoredGame` v1→v2 SQLite migration (`isDeepStrictEqual`), atomic reads, WAL integrity (`PRAGMA integrity_check`, `PRAGMA foreign_key_check`), `undo_events` verbatim history, per-turn recommendation telemetry + unassisted prompt omission, and clone + LFS + SHA-256 backup verification (`npm run backup:verify`).
  - Automatic post-scoring review queuing, bounded catch-up, zero-LLM extractor refresh (`refreshOutdatedExtractors` + `preserveLlmSummaries`), lease fencing, optimistic head-version locking, idempotency, undo/delete invalidation, and `journal_entries` persistence.
  - 5-model live mentor validation ([mentor-validation.md](mentor-validation.md), `avgFactualAccuracy: 1.0`, `avgGroundingScore: 1.0`, `0` unsupported claims on grounded/reconciled modes), `benchmark:intelligence` parity (`parity.passed: true`, `tendencyDeepEqual: true`, `conceptsAllDeepEqual: true`, `71.1%` token reduction), Tutor vs. partner-isolated Duel scoping tests, Classic/Xianxia parity tests, and 3-viewport dual-theme Playwright Chromium E2E (`0` errors, `0` overflow, `0` controls `< 44px`).
- **Ongoing optional tuning:** All five `M9 (Post-Game Review & Historical Intelligence Pipeline)` GitHub Issues (`#1`–`#5`) are closed; ongoing optional tuning centers on backup retention pruning policy, conceptual coaching defaults when board recommendations are ON (`M8-1 (Recommendation telemetry & unassisted coaching)`), Three.js bundle splitting, and physical Safari hardware QA (`M3-5 (Responsive polish & mobile frame-time QA)`).

## 8. Companion Documentation
Durable backend topology, APIs, and table schemas live in [backend-services.md](./backend-services.md), [sqlite-schema.md](./sqlite-schema.md), [design-overview.md](./design-overview.md), and [mentor-validation.md](./mentor-validation.md). Live session execution state and GitHub issue closeout tracking live in [trackers/status.md](../trackers/status.md), [trackers/tasks.md](../trackers/tasks.md), [trackers/issues.md](../trackers/issues.md), and [trackers/prompt.md](../trackers/prompt.md). Keep all public fixtures synthetic and never commit personal transcripts or game IDs.
