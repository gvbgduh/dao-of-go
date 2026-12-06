# Dao of Go — Project Status & Milestones

> **Update Policy:** Update this tracker at the end of every completed task or work session per [AGENTS.md](../AGENTS.md). Keep durable specs in [docs/](../docs/design-overview.md) and living trackers here in `trackers/`.

**Current Phase:** `M0 — Repository, Governance & Initial Design Foundation` **(Complete)**  
**Next Up:** `M1 — Validation & Architecture Spikes`  
**Last Updated:** 2026-12-06

---

## Milestone Roadmap

| Milestone | Scope & Goal | Status |
| --- | --- | --- |
| **M0 — Foundation & Design** | WSL repository, public GitHub remote, `.gitignore`/MIT `LICENSE`, `AGENTS.md`/`CLAUDE.md`, `README.md`, separated `docs/` (`requirements.md`, `game-overview.md`, `design-overview.md`) and `trackers/` (`status.md`, `tasks.md`, `prompt.md`). | **Complete** |
| **M1 — Validation & Architecture Spikes** | Investigate open-source Go rules + position assessor stack; benchmark CLI adapters (`codex`/`gemini`/`kimi`/`claude`) and Stateless Replay vs. Stateful Session; validate 3D glossy glass board + camera flip on Desktop/iPad/iPhone Max; curate Xianxia roster (spoiler-free); run cross-model design review (`Carbon` / `Opus 5.5` / `GPT`). | **Next** |
| **M2 — Core Engine Plumbing** | Monorepo scaffold (`apps/web`, `apps/server`, `packages/shared`), deterministic Go rules + assessor integration, JSON `GameRepository` + `.sgf` export, CLI-first AI orchestrator + Demo mode, and local server API. | Planned |
| **M3 — 3D Glass Board & Responsive Shell** | Glossy black/white glass goban & stones across `9×9`/`13×13`/`19×19`, selectable backdrops, opponent presence, camera presets + 1-tap Top-Down Surface flip + touch ghost-stone confirm, chat & turn bubble across PC/iPad/iPhone Max. | Planned |
| **M4 — Flow 2 (Tutor) & Flow 3 (Duel)** | Guided Cultivation interactive tutor (visual error highlights, prevention explanations, Q&A) + Daoist Duel free play (turn-quality-aware mood/tone banter, stories, curated roster + procedural cultivator generator + Classic toggle). | Planned |
| **M5 — Flow 1 (Interactive Codex) & Polish** | Visual interactive Go rules, tactics, and advanced concepts across `9×9`/`13×13`/`19×19` + Classic/Minimalist UI polish pass. | Planned |
| **M6 — Tailscale Deployment & OSS Launch** | Private Tailscale HTTPS serving on `:8445`, optional SQLite `GameRepository` swap, contributor `.env.example` & quickstart verification. | Planned |

---

## Key Architectural Decisions & Open Questions

| ID | Topic | Current Baseline | Open Question / Validation Trigger |
| --- | --- | --- | --- |
| **D1** | **Project Name** | Working title: `dao-of-go` | User may run a separate naming brainstorm; renaming repo/folder is low-friction prior to M2. |
| **D2** | **Go Rules + Position Assessor** | Open-source JS/TS rules (`@sabaki/*` candidates) + local WSL assessor (**KataGo** / **GNU Go** / **Pachi**) | Spike `M1-1`: verify WSL CPU/GPU latency and clean JSON assessment across `9×9`, `13×13`, `19×19`. |
| **D3** | **AI Session vs. Context Replay** | **Stateless Canonical Replay** baseline (authoritative board + assessor + sliding turn/message history) so mid-game model/thinking swaps work everywhere. | Spike `M1-2`: benchmark latency, token size, and native `--resume` behavior across `codex`, `gemini`, `kimi`, and `claude` CLIs. |
| **D4** | **3D Tech Stack** | React + Vite + Tailwind + Three.js (`@react-three/fiber`, `@react-three/drei`) | Spike `M1-3`: validate glossy glass aesthetics, 1-tap Top-Down flip, and 60fps iPhone Max/iPad Safari performance. |
| **D5** | **Persistence Backend** | Atomic local JSON files under `.gitignore`d `data/games/` behind `GameRepository` interface | Revisit SQLite (`better-sqlite3` / `node:sqlite`) in M6 or once game history warrants indexed search. |
| **D6** | **Tailscale Endpoint** | Reserve `https://darksteel.tailee1762.ts.net:8445/` | Configure only in M6; never modify existing `:8443`, `:8444`, `:8787`, or `:9119` mappings. |

---

## Risk Register

| Risk | Impact | Mitigation |
| --- | --- | --- |
| **LLM hallucinates board state or illegal moves** | Broken gameplay / confusing tutoring | Deterministic Day-1 rules engine + `TurnAssessment` context + strict move validation & auto-retry loop. |
| **Mobile 3D parallax mis-taps or Safari GPU lag** | Frustrating phone/tablet experience | Dedicated 1-tap Top-Down Surface flip, ghost-stone preview/confirm, and adaptive Three.js quality tiers verified in M1-3. |
| **CLI wrappers stall or break across subscriptions** | Failed AI turns | Standardized timeout/JSON parser, Stateless Canonical Replay fallback, Demo/Assessor-only fallback, M1-2 real CLI verification. |
| **Accidental commit of personal logs or credentials** | Privacy leak in public repo | `.gitignore` blocks `data/`, `*.sqlite*`, `*.sgf`, `.env*`; [AGENTS.md](../AGENTS.md) mandates `git status` check before every commit. |
| **Accidental novel spoilers in character dialogue** | Ruins reading experience | Strict zero-spoiler rule in [AGENTS.md](../AGENTS.md) and prompt templates; draw purely on general tone and archetypes. |
