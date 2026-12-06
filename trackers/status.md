# Dao of Go — Project Status & Milestones

> **Update Policy:** Update this tracker at the end of every completed task or work session per [AGENTS.md](../AGENTS.md). Keep durable specs in [docs/](../docs/design-overview.md) and living trackers here in `trackers/`. Never write bare task/decision IDs without a short parenthetical disclosure.

**Current Phase:** `M1 (Validation & architecture spikes)` — **In Progress**  
**Active Focus:** `M1-1 (Go rules & assessor analysis)` draft completed; ready for **Carbon**, **Opus 5.5**, **Sol 6.2**, and **Astra 6.2** review  
**Last Updated:** 2026-12-06

---

## Milestone Roadmap

| Milestone | Scope & Goal | Status |
| --- | --- | --- |
| **M0** | **Foundation & design:** WSL repository, public GitHub remote, `.gitignore`/MIT `LICENSE`, `AGENTS.md`/`CLAUDE.md`, `README.md`, separated `docs/` and `trackers/`. | **Complete** |
| **M1** | **Validation & architecture spikes:** Complete `M1-1 (Go rules & assessor analysis)` pros/cons + review; run `M1-2 (CLI harnesses & context strategy)` (`claude`/`codex`/`agy`/`kimi`/optional `pi`); build `M1-3 (3D glass & camera-flip prototype)`; finish `M1-4 (Curated Xianxia roster)`; complete `M1-5 (Cross-model design review)`. | **In Progress** |
| **M2** | **Core engine plumbing:** Monorepo scaffold (`apps/web`, `apps/server`, `packages/shared`, `packages/go-core`), deterministic Go rules + assessor integration, JSON `GameRepository` + `.sgf` export, CLI-first AI orchestrator + Demo mode, and Node HTTP/SSE API. | Planned |
| **M3** | **3D glass board & responsive shell:** Glossy black/white glass goban & stones across `9×9`/`13×13`/`19×19`, selectable backdrops, opponent presence, camera presets + 1-tap Top-Down Surface flip + touch ghost-stone confirm, chat & turn bubble across PC/iPad/iPhone Max. | Planned |
| **M4** | **Flow 2 (Tutor) & Flow 3 (Duel):** Guided Cultivation interactive tutor (visual error highlights, prevention explanations, Q&A) + Daoist Duel free play (turn-quality-aware mood/tone banter, stories, curated roster + procedural cultivator generator + Classic & Spoiler toggles). | Planned |
| **M5** | **Flow 1 (Interactive Codex) & polish:** Visual interactive Go rules, tactics, and advanced concepts across `9×9`/`13×13`/`19×19` + Classic/Minimalist UI polish pass. | Planned |
| **M6** | **Tailscale & OSS launch:** Private Tailscale HTTPS serving on `:8445`, optional SQLite `GameRepository` swap, contributor `.env.example` & quickstart verification. | Planned |

---

## Key Architectural Decisions & Open Questions

| ID | Topic | Current Baseline | Status / Open Question |
| --- | --- | --- | --- |
| **D1** | **Project name** | **Dao of Go** (`dao-of-go`) | **Resolved:** Locked with Neon & Astra. |
| **D2** | **Go rules & assessor choice** | `@sabaki/go-board` + `@sabaki/sgf` in `packages/go-core`; **KataGo JSON Analysis Engine** (`-cuda` on RTX 4070 / `-eigen` CPU) primary + **Rules-Only Heuristic** fallback | **Draft Ready (`M1-1 (Go rules & assessor analysis)`):** See [docs/m1-1-go-stack-analysis.md](../docs/m1-1-go-stack-analysis.md); pending Carbon, Opus 5.5, Sol 6.2 & Astra 6.2 review. |
| **D3** | **AI session vs context replay** | **Stateless Canonical Replay** baseline (authoritative board + assessor + sliding turn/message history) so mid-game model/thinking swaps work across all harnesses. | **Open (`M1-2 (CLI harnesses & context strategy)`):** Benchmark CLI flags, JSON reliability, and `--resume` behavior across `claude`, `codex`, `agy`, `kimi`, and optional `pi`. |
| **D4** | **3D rendering stack** | React + Vite + Tailwind + Three.js (`@react-three/fiber`, `@react-three/drei`) | **Open (`M1-3 (3D glass & camera-flip prototype)`):** Validate glossy glass aesthetics, 1-tap Top-Down flip, and 60fps iPhone Max/iPad Safari performance. |
| **D5** | **Persistence backend** | Atomic local JSON files under `.gitignore`d `data/games/` behind `GameRepository` interface | **Baseline Locked for v0:** Revisit SQLite (`node:sqlite` / `better-sqlite3`) in `M6 (Tailscale & OSS launch)`. |
| **D6** | **Tailscale endpoint** | Reserve `https://darksteel.tailee1762.ts.net:8445/` | **Reserved:** Configure only in `M6 (Tailscale & OSS launch)`; never modify `:8443`, `:8444`, `:8787`, or `:9119`. |
| **D7** | **Backend runtime: Node vs Deno** | **Node.js `v22.23.1` + TypeScript** (already installed in WSL; unified npm/Vite/`@sabaki/*` workspace; zero dual-runtime friction) | **Proposed Lock:** Documented in [docs/m1-1-go-stack-analysis.md](../docs/m1-1-go-stack-analysis.md); pending final sign-off in `M1-1 (Go rules & assessor analysis)` review. |
| **D8** | **Spoiler Mode toggle** | **Settings → Spoiler / Novel Lore Toggle** (**OFF by default**; opt-in ON globally or per completed book/series for post-read reminiscence) | **Confirmed:** Default stays 100% spoiler-free; opt-in lore gated behind Settings in `M4-4 (Atmosphere & spoiler toggles)`. |

---

## Risk Register

| Risk | Impact | Mitigation |
| --- | --- | --- |
| **LLM hallucinates board state or illegal moves** | Broken gameplay / confusing tutoring | Deterministic Day-1 rules engine + `TurnAssessment` context + strict move validation & auto-retry loop. |
| **Mobile 3D parallax mis-taps or Safari GPU lag** | Frustrating phone/tablet experience | Dedicated 1-tap Top-Down Surface flip, ghost-stone preview/confirm, and adaptive Three.js quality tiers verified in `M1-3 (3D glass & camera-flip prototype)`. |
| **CLI wrappers stall or break across harnesses** | Failed AI turns | Standardized timeout/JSON parser, Stateless Canonical Replay fallback, Demo/Assessor-only fallback, verified across `claude`/`codex`/`agy`/`kimi`/`pi` in `M1-2 (CLI harnesses & context strategy)`. |
| **Accidental commit of personal logs or credentials** | Privacy leak in public repo | `.gitignore` blocks `data/`, `*.sqlite*`, `*.sgf`, `.env*`; [AGENTS.md](../AGENTS.md) mandates `git status` check before every commit. |
| **Accidental novel spoilers in default play** | Ruins ongoing reading | Strict `Spoiler Mode = OFF` default (`D8 (Spoiler Mode toggle)`); any deep-lore reminiscence packs must stay isolated behind explicit opt-in Settings toggle. |
