# Dao of Go — Agent & Contributor Guide

> **Sync Invariant:** `AGENTS.md` and `CLAUDE.md` MUST ALWAYS remain byte-for-byte identical. Whenever you edit one, copy it to the other and verify with `cmp -s AGENTS.md CLAUDE.md` before committing.

## Purpose

Build an open-source, visually striking 3D glass Go (Weiqi) learning and sparring platform (`dao-of-go`, working title) hosted from WSL (`~/dao-of-go`) and designed to make learning Go genuinely joyful, sustainable, and hilarious for an absolute beginner across desktop, laptop, iPad, and iPhone Max.

The platform sits on top of pluggable AI models (CLI-first so users can leverage existing subscriptions without raw API-key friction, plus optional local models and APIs) paired with deterministic open-source Go rules and position assessment from Day 1. The default atmosphere celebrates humorous Xianxia cultivation lore (with a first-class toggle to switch to a clean Classic/Minimalist Go theme).

---

## Docs vs. Trackers Separation Rule

Keep durable product/architecture documentation strictly separate from living operational trackers:

- **`docs/` — Durable Specifications & Architecture** *(update only when scope, gameplay design, or technical architecture changes)*:
  - `docs/requirements.md` — Product goals, functional/non-functional requirements, v0 boundaries
  - `docs/game-overview.md` — Go sizes (`9×9`/`13×13`/`19×19`), 3 flows, turn loop, character roster & themes
  - `docs/design-overview.md` — Technical architecture, 3D glass stack, deterministic Go stack, CLI-first AI layer, persistence, deployment
- **`trackers/` — Living Operational Trackers & Handoff** *(update continuously on every completed task or session)*:
  - `trackers/status.md` — Current milestone phase, roadmap (`M0`–`M6`), open architectural decisions, risk register
  - `trackers/tasks.md` — Actionable task backlog, model/subagent routing, statuses, acceptance criteria
  - `trackers/prompt.md` — Living continuation prompt / session handoff

**Rule:** Never place living status/task/handoff trackers inside `docs/` or at repo root, and never bury durable requirements or architecture specs inside `trackers/`.

---

## Session Startup Checklist

Before planning, editing code, or modifying architecture, every agent or contributor session MUST:

1. Read `trackers/prompt.md` for the current handoff, priorities, and watch-outs.
2. Read `trackers/status.md` for current milestone phase, active risks, and open decisions.
3. Read `trackers/tasks.md` for the prioritized task backlog and acceptance criteria.
4. Read the relevant sections of `docs/requirements.md`, `docs/game-overview.md`, and `docs/design-overview.md` for the area being touched.
5. Check git status (`git status`, `git log -n 5 --oneline`) to confirm a clean starting point.

---

## Continuous Tracker & Documentation Update Contract

Trackers and affected specs are a mandatory part of every deliverable—not an afterthought. At the end of every completed task or work session:

1. Update `trackers/tasks.md` (mark completed tasks `Done`, add newly discovered subtasks, refine acceptance criteria).
2. Update `trackers/status.md` (advance milestone progress, log verified decisions, update the risk/open-decision register).
3. Update `trackers/prompt.md` with an accurate continuation handoff: what was finished, what was verified, and the exact best next step.
4. Update `docs/requirements.md`, `docs/game-overview.md`, or `docs/design-overview.md` whenever scope, flows, schemas, or architecture change.
5. Verify `cmp -s AGENTS.md CLAUDE.md` if either governance file was touched.
6. Verify `git status` contains zero local personal data, secrets, or logs before committing.

---

## Subagent & Multi-Model Governance Policy

To balance engineering craft, throughput, quota efficiency, and cross-model objectivity, follow this role split:

| Role / Model Tier | Primary Responsibility | Usage Notes |
| --- | --- | --- |
| **Neon** (Orchestrator & Primary Implementer) | Architecture, task decomposition, 3D glass UI/UX craft, nuanced prompt/persona design, integration, and final code review. | Default driver for orchestration and high-craft implementation. |
| **Hydrogen** (Bulk Worker) | Scaffolding, boilerplate, deterministic Go rules/assessor plumbing, adapter wiring, unit/integration tests, and tracker/docs synchronization. | Delegate well-scoped underlying work here to keep momentum high. |
| **Carbon** (Oracle) | High-stakes architecture validation, tricky technical trade-offs, and finalized design reviews. | Invoke selectively and sparingly; reserve for consequential decisions rather than routine edits. |
| **Fable** (Adversarial Reviewer) | Deep adversarial critique on genuinely complex or contested systems. | Extremely rare; use only when facing truly subtle correctness or security hazards. |
| **Opus 5.5** (Anthropic Cross-Family Bias Check) | Independent critique on finalized design docs and major architectural milestones to detect Gemini-family blind spots or assumptions. | Run as an isolated review pass with fresh context (no shared draft reasoning). |
| **GPT** (e.g., via `codex` CLI) | Secondary independent verification and corroboration around Gemini-family design choices and edge cases. | Double-check critical architecture, data schemas, and Go rules/assessor contracts. |

### Independent Review Protocol
- When requesting a **Carbon**, **Opus 5.5**, **GPT**, or **Fable** review, provide the finalized documents or concrete diff without leading questions or prior conclusions so the critique stays unbiased.
- Record material findings and resolutions in `trackers/status.md` (and `docs/design-overview.md` if architecture changes).

---

## Non-Negotiable Guardrails

### 1. Public-Repo Privacy & Local Data Isolation
- This repository is **public** on GitHub (`gvbgduh/dao-of-go`).
- NEVER commit personal game histories, move/chat logs, SGF exports, local CLI auth tokens, `.env` files, API keys, user profiles, or private Tailscale/host secrets.
- All runtime persistence MUST live under `.gitignore`d directories (`data/`, `*.sqlite*`, `*.db`, `*.sgf`, `.env*`).
- Verify `git check-ignore` and inspect `git status` / `git diff --cached` before every commit.

### 2. Zero-Spoiler Content Rule
- Keep ALL documentation, system prompts, curated character rosters, flavor text, and example dialogues **100% spoiler-free** for *Beyond the Timescape* (including Master Seventh and any plot events/twists) and all other Xianxia/cultivation novels.
- Draw strictly on general tone, archetypes, dry humor, and cultivation tropes—never reveal story arcs, secret identities, or late-book lore.

### 3. Deterministic Go Correctness
- Never rely on an LLM alone to track board state, captures, ko, suicide rules, liberties, or move legality.
- Always pair AI calls with the deterministic open-source Go rules layer and position assessor, and validate/retry illegal AI coordinates before committing a move.

### 4. Device, Responsiveness & 3D Ergonomics
- Every UI and 3D board milestone MUST be verified across **Desktop**, **iPad**, and **iPhone Max** viewports (touch and pointer).
- Maintain touch-safe stone placement (top-down camera flip + ghost preview/confirm) so 3D perspective never degrades playability on phones.
- Support all three official board sizes (**9x9**, **13x13**, **19x19**) across all three learning/play flows.

### 5. Local Infrastructure & Tailscale Safety
- Canonical checkout lives in WSL at `/home/gvbgduh/dao-of-go`.
- Existing host Tailscale Serve mappings (`:8443`, `:8444`, `:8787`, `:9119`) belong to sibling projects and the agent runtime—**never modify or disrupt them**.
- Reserve Tailscale Serve port `:8445` for `dao-of-go` when deployment is configured in Milestone 6.
