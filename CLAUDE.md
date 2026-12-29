# Dao of Go — Agent & Contributor Guide

> **Sync Invariant:** `AGENTS.md` and `CLAUDE.md` MUST ALWAYS remain byte-for-byte identical. Whenever you edit one, copy it to the other and verify with `cmp -s AGENTS.md CLAUDE.md` before committing.

## Purpose

Build **Dao of Go** (`dao-of-go`), an open-source, visually striking 3D glass Go (Weiqi) learning and sparring platform hosted from WSL (`~/dao-of-go`) and designed to make learning Go genuinely joyful, sustainable, and hilarious for an absolute beginner across desktop, laptop, iPad, and iPhone Max.

Use stable Node.js 26.13.1+ and TypeScript. Follow [native installation](README.md#native-engine-support) for Linux/WSL2, macOS and Windows, including verified portable Node 26 under `data/node/current/`. Use `codex` or `agy` after isolation checks. Keep `claude` and `kimi` disabled. Preserve deterministic Go rules, KataGo + Human-SL, the Xianxia theme and Classic mode.

The sole game store is `SqliteGameRepository` (`node:sqlite`, `SQLITE_SCHEMA_VERSION = 2`). It opens `data/dao-of-go.sqlite` by default. Individual games can still be exported as `.sgf`. Keep the twelve settings in [.env.example](.env.example) authoritative. Setting `DAO_OF_GO_BACKUP_REPO` enables both manual and automatic backups to a dedicated private Git remote.

---

## Docs vs. Trackers Separation Rule

Keep durable product/architecture documentation strictly separate from living operational trackers:

- **`docs/` — Durable Specifications & Architecture** *(update only when scope, gameplay design, or technical architecture changes)*:
  - `docs/requirements.md` — Product goals, functional/non-functional requirements, v0 boundaries
  - `docs/game-overview.md` — Go sizes (`9×9`/`13×13`/`19×19`), 3 flows, turn loop, character roster & themes
  - `docs/design-overview.md` — Technical architecture, 3D glass stack, deterministic Go stack, CLI-first AI layer, persistence, deployment
  - `docs/backend-services.md` — `GameService` coordinator, HTTP/SSE contracts, two-stage turns, unassisted coaching, scoring, and backup orchestration
  - `docs/sqlite-schema.md` — Relational SQLite `v2` ER schema, `STRICT` tables, PRAGMAs, indexes, lossless round-trip serialization, and snapshots
  - `docs/historical-intelligence-design.md` — Post-game intelligence pipeline, memory/retrieval direction, and SQLite/Git backup architecture
  - `docs/mentor-validation.md` — Live multi-model mentor validation methodology, trust verdict, and empirical results
  - `docs/m1-1-go-stack-analysis.md` — `M1-1 (Go rules & assessor analysis)` pros/cons trade-offs & backend runtime decision
- **`trackers/` — Living Operational Trackers & Handoff** *(update continuously on every completed task or session)*:
  - `trackers/status.md` — Current milestone phase, roadmap (`M0 (Foundation & design)` through `M6 (Tailscale & OSS launch)`), open architectural decisions, risk register
  - `trackers/tasks.md` — Actionable task backlog, model/subagent routing, statuses, acceptance criteria
  - `trackers/prompt.md` — Living continuation prompt / session handoff
  - `trackers/issues.md` — living GitHub issue index

**Rule:** Never place living status/task/handoff trackers inside `docs/` or at repo root, and never bury durable requirements or architecture specs inside `trackers/`.

---

## Task & Decision ID Disclosure Rule

**Rule:** Never leave a milestone, issue, decision, requirement, slice or task ID without a title.

- ALWAYS pair every ID with a concise 2–5 word parenthetical disclosure stating what it refers to:
  - **Correct:** `M1-1 (Go rules & assessor analysis)`, `D2 (Go rules & assessor choice)`, `M6 (Tailscale & OSS launch)`
- Only a dedicated single-cell `ID` column in a markdown table whose adjacent column immediately states the item's title/topic may show the bare ID itself.

---

## Session Startup Checklist

Before planning, editing code, or modifying architecture, every agent or contributor session MUST:

0. **Auto-Bootstrap & Sync:** Run `git fetch --all --prune` and `git status -sb` (fast-forward if clean and behind `origin/main` after reviewing offline/other-agent commits). Never require the user to paste a manual continuation prompt—load the current state from `trackers/` below and adapt immediately to any new user priorities, live-play feedback, or offline updates.
1. Read `trackers/prompt.md` for the current handoff, priorities, runtime/restart/verification checklist, and watch-outs.
2. Read `trackers/status.md` for current milestone phase, active risks, and open decisions.
3. Read `trackers/tasks.md` for the prioritized task backlog and acceptance criteria, plus `trackers/issues.md` for GitHub issue tracking.
4. Read the relevant sections of `docs/requirements.md`, `docs/game-overview.md`, `docs/design-overview.md`, `docs/backend-services.md`, `docs/sqlite-schema.md`, `docs/historical-intelligence-design.md`, `docs/mentor-validation.md`, and `docs/m1-1-go-stack-analysis.md` for the area being touched.
5. **Post-Compaction Re-Read Rule:** Whenever a conversation resumes after context compaction or receives a truncated context summary handoff, immediately re-read `trackers/prompt.md`, `trackers/status.md`, `trackers/tasks.md`, and `trackers/issues.md` before taking further actions, so live state, completed milestones, and user priorities are never lost or stale.
6. Check git status (`git status`, `git log -n 5 --oneline`) to confirm a clean starting point.

---

## Continuous Tracker & Documentation Update Contract

Trackers (`trackers/status.md`, `trackers/tasks.md`, `trackers/issues.md`, and `trackers/prompt.md`) and affected specs are a mandatory part of every deliverable—not an afterthought. Update them **regularly at every intermediate logical checkpoint (after each completed subtask/slice, architecture decision, review round, or migration step—not only at session end)** so context compaction never loses state, re-read them immediately after any compaction (per the **Post-Compaction Re-Read Rule** above), and refresh them at the end of every work session:

1. Update `trackers/tasks.md` (mark completed tasks `Done`, add newly discovered subtasks, refine acceptance criteria).
2. Update `trackers/status.md` (advance milestone progress, log verified decisions, update the risk/open-decision register).
3. Update `trackers/prompt.md` regularly with an accurate live continuation handoff: what is finished, what was verified, what changed mid-session, and the exact best next step.
4. Update `docs/requirements.md`, `docs/game-overview.md`, `docs/design-overview.md`, `docs/historical-intelligence-design.md`, or `docs/m1-1-go-stack-analysis.md` whenever scope, flows, schemas, or architecture change.
5. Verify `cmp -s AGENTS.md CLAUDE.md` if either governance file was touched.
6. Verify `git status` contains zero local personal data, secrets, or logs before committing.
7. **PR-First & Commit Often:** Work on focused feature, fix, CI, or docs branches (`feat/...`, `fix/...`, `ci/...`, `docs/...`), make small verified commits at each logical checkpoint, open a Pull Request targeting `main`, and verify multi-OS GitHub Actions CI (`build-and-test`, `native-install-smoke` across Linux/macOS/Windows, and `security-audit`) passes before merging — never push directly to `main`.

---

## Subagent & Multi-Model Governance Policy

To balance engineering craft, throughput, quota efficiency, and cross-model objectivity, follow this role split:

| Role / Model Tier | Primary Responsibility | Usage & Judgment Rules |
| --- | --- | --- |
| **Neon** (Orchestrator & Primary Implementer) | Architecture, task decomposition, 3D glass UI/UX craft, nuanced prompt/persona design, integration, and coordination. | Default driver for orchestration and high-craft implementation. |
| **Helium** (Proactive Subagent & Bulk Worker — Antigravity `flash` / `gemini-helium-*`) | Scaffolding, boilerplate, deterministic Go rules/assessor plumbing, CLI adapter wiring, unit/integration tests, and tracker/docs updates. | Proactively delegate well-scoped subagent tasks and bulk verification work here to keep momentum high. |
| **Carbon** (Selective Oracle) | High-stakes architecture validation, tricky technical trade-offs, and finalized design reviews. | Invoke selectively and sparingly; reserve for consequential decisions rather than routine edits. |
| **Astra 6.3** (`gpt-6.3-astra`) (Design, Architecture & Docs Reviewer) | High-level review discussions, architecture critique, visual/3D UX review, and documentation polishing. | Invoke for high-level architecture alignment, aesthetic/camera UX, and docs quality checks. |
| **Sol 6.2** (`gpt-6.2-sol`) (Implementation Checker) | Verification & implementation review: code correctness, edge cases, schema integrity, Go rules/assessor rigor, and error handling. | Use as the primary checker on implemented modules, concurrency, and test coverage. |
| **Opus 5.5** (Cross-Family Critical Reviewer) | Independent critique on **both** design/architecture AND implementation to detect Gemini-family blind spots or assumptions. | Run isolated with fresh context. **Do NOT blindly agree with Opus 5.5—evaluate every objection on technical merit, evidence, and project constraints before accepting or rejecting it.** |
| **Fable** *(Excluded)* | **Do not use.** | Explicitly excluded from this repository's workflow. |

### Independent Review Protocol
- When requesting a **Carbon**, **Astra 6.3**, **Sol 6.2**, or **Opus 5.5** review, provide the finalized documents or concrete diff without leading questions or prior conclusions so the critique stays unbiased.
- Critically evaluate all review feedback (especially **Opus 5.5** objections) against verified host facts and requirements rather than accepting changes automatically.
- Record material findings, accepted changes, and rejected critiques (with rationale) in `trackers/status.md` (and `docs/design-overview.md` if architecture changes).

---

## Non-Negotiable Guardrails

### 1. Public-Repo Privacy & Local Data Isolation
- This repository is **public** on GitHub (`gvbgduh/dao-of-go`).
- NEVER commit personal game histories, move/chat logs, SGF exports, local CLI auth tokens, `.env` files, API keys, user profiles, or private Tailscale/host secrets.
- All runtime persistence MUST live under `.gitignore`d directories (`data/`, `*.sqlite*`, `*.db`, `*.sgf`, `.env*`).
- Verify `git check-ignore` and inspect `git status` / `git diff --cached` before every commit.

### 2. Spoiler-Free Default & Opt-In Spoiler Mode Toggle
- **D8 (Spoiler Mode toggle) defaults to OFF.** ALL repository docs, UI copy, default character bios, and default AI prompt templates MUST remain **100% spoiler-free** for *Beyond the Timescape* (including Master Seventh and any plot twists) and all other Xianxia/cultivation novels. Draw strictly on surface tone, archetypes, dry humor, and general cultivation tropes.
- **Opt-In (`Spoiler Mode = ON` in Settings):** A player may explicitly enable the single **Spoiler / Reminiscence Mode** toggle in Settings without reading-log checks, completion acknowledgements, or a second per-series lock to unlock opt-in lore callbacks and reminiscent banter in local play. Any spoiler-tagged lore pack MUST stay strictly gated behind that setting and never leak into default flows or documentation.

### 3. Deterministic Go Correctness & Engine-Driven Play
- Never rely on an LLM alone to track board state, captures, ko, suicide rules, liberties, or judge turn quality.
- Always decouple **move selection & assessment** (deterministic `packages/go-core` + first-class **KataGo + Human-SL** / `KataGo Standard` / `Offline Demo` adapter) from **LLM narration & coaching**.

For settled closing passes, preserve the [agreed dead-stone assessment](docs/backend-services.md) and AGA final-pass replay checks.

### 4. Device, Responsiveness & 3D Ergonomics
- Every UI and 3D board milestone MUST be verified across **Desktop**, **iPad**, and **iPhone Max** viewports (touch and pointer).
- Maintain touch-safe stone placement (1-tap top-down camera flip + zoom/loupe/nudge + ghost stone preview/confirm, plus optional 2D Clarity mode) so 3D perspective never degrades playability on phones.
- Support all three official board sizes (`9×9`, `13×13`, `19×19`) across all three learning/play flows.

### 5. Local Infrastructure & Tailscale Safety
- Canonical checkout lives in WSL at `/home/gvbgduh/dao-of-go`.
- Existing host Tailscale Serve mappings (`:8443`, `:8444`, `:8787`, `:9119`) belong to sibling projects and the agent runtime—**never modify or disrupt them**.
- Reserve Tailscale Serve port `:8445` for `dao-of-go` when deployment is configured in `M6 (Tailscale & OSS launch)`.

### 6. Latest Versions, Due Diligence & Max-Context-First Enrichment
- **Latest Stable Versions:** Target latest stable toolchains and dependencies across the stack (Node.js `v26.13.1`+, latest React, Vite, Three.js, TypeScript, and `@sabaki/*`) and keep local WSL runtimes updated rather than anchoring to aging baselines.
- **Max-Context-First:** Prioritize rich conversational and instructional continuity over premature token thrift (~1 game/day personal play profile). Feed full verbatim banter history, turn-by-turn engine annotations, and board transitions to AI models unless approaching hard model context limits.
