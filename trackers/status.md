# Dao of Go — Project Status & Milestones

> **Update Policy:** Update this tracker at the end of every completed task or work session per [AGENTS.md](../AGENTS.md). Keep durable specs in [docs/](../docs/design-overview.md) and living trackers here in `trackers/`. Never write bare task/decision IDs without a short parenthetical disclosure.

**Current Phase:** `M1 (Validation & architecture spikes)` — **In Progress**  
**Active Focus:** `M1-5 (Cross-model design review)` **Done** (`Carbon`, `Opus 5.5`, `Sonnet 5.5`, **`Sol 6.2`**, **`Astra 6.2`**) · `M1-4 (Curated Xianxia roster)` **In Progress** (both `fellow-daoists/drafts/neon/` and `drafts/astra/` staged; convergence pending) · Next up: **`M1-3b (3D glass material & proportion rework)`** with Astra 6.2 blueprint & **`M1-2 (CLI harnesses & context strategy)`**.  
**Last Updated:** 2026-12-06

---

## Milestone Roadmap

| Milestone | Scope & Goal | Status |
| --- | --- | --- |
| **M0** | **Foundation & design:** WSL repository, public GitHub remote, `.gitignore`/MIT `LICENSE`, `AGENTS.md`/`CLAUDE.md`, `README.md`, separated `docs/` and `trackers/`. | **Complete** |
| **M1** | **Validation & architecture spikes:** `M1-1 (Go rules & assessor analysis)` (**Done**); `M1-3 (3D glass & camera-flip prototype)` (**Done** — mechanics & camera); `M1-5 (Cross-model design review)` (**Done** — all 5 reviewers complete); `M1-4 (Curated Xianxia roster)` (**In Progress** — both parallel drafts staged; [reconciliation](./roster-reconciliation.md) logged, convergence pending); `M1-3b (3D glass material & proportion rework)` (**Todo** — Astra 6.2 blueprint ready); `M1-2 (CLI harnesses & context strategy)` (**Todo** — Codex CLI ready). | **In Progress** |
| **M2** | **Core engine plumbing:** Upgrade WSL Node to **`v26.13.1`+**, monorepo scaffold (`apps/web`, `apps/server`, `packages/shared`, `packages/go-core`), `@sabaki/*` + first-class `KataGo + Human-SL` (`includePolicy: true` sampling, `gameRevision` concurrency), atomic `ext4` `GameRepository` + `.sgf` export, isolation-probed CLI AI orchestrator (`Max-Context-First`), and resumable HTTP/SSE API. | Planned |
| **M3** | **3D glass board & responsive shell:** Chamfered crystal bezel + clearcoat dark insert + realistic crystal stones across `9×9`/`13×13`/`19×19`, selectable backdrops, opponent presence, 3D angle switcher + 1-tap upright Top-Down flip + zoom/loupe/nudge + **Ask vs Place** + 2D Clarity fallback across PC/iPad/iPhone Max. | Planned |
| **M4** | **Flow 2 (Tutor) & Flow 3 (Duel):** Guided Cultivation interactive tutor (9×9 gentle start, visual liberty/error highlights, prevention tips, `Ask` anytime, takebacks, handicap/reverse komi) + Daoist Duel free play (turn-quality-aware banter, postgame bookmarking, curated roster + procedural generator + Classic & Spoiler toggles). | Planned |
| **M5** | **Flow 1 (Interactive Codex) & polish:** Visual interactive Go rules (`9×9` 1-liberty capture opener), tactics, and concepts across `9×9`/`13×13`/`19×19` (single shared WebGL canvas `drei View` or SVG mini-boards) with lossless return to live game + Classic/Minimalist UI polish. | Planned |
| **M6** | **Tailscale & OSS launch:** Private Tailscale HTTPS serving on `:8445` with identity header verification, optional `better-sqlite3` `GameRepository` swap, contributor `.env.example`, quickstart verification, & `M6-4 (Additional Go rulesets: AGA & Japanese)`. | Planned |

---

## Key Architectural Decisions & Open Questions

| ID | Topic | Current Baseline | Status / Open Question |
| --- | --- | --- | --- |
| **D1** | **Project name** | **Dao of Go** (`dao-of-go`) | **Locked:** Confirmed with Neon & Astra. |
| **D2** | **Go rules & assessor choice** | `@sabaki/go-board` + `@sabaki/sgf` in `packages/go-core` (PSK from setup board skipping `PASS`, full retained move prefix + explicit `RulesConfig` JSON, branded 4-way coords + policy pass slot, **Chinese Area + 7.5 komi** starter ruleset, `playing -> scoring -> finished` w/ `gameRevision`); **First-class `KataGo + Human-SL`** (`includePolicy: true` sampling for rank play; `-cuda` RTX 4070 / `-eigenavx2` `b10c128` CPU) + `KataGo Standard` + `Offline Demo` | **Locked (`M1-1 (Go rules & assessor analysis)`):** Contract hardened by `Sol 6.2`; see [docs/design-overview.md](../docs/design-overview.md) & [docs/m1-1-go-stack-analysis.md](../docs/m1-1-go-stack-analysis.md); additional rulesets tracked in `M6-4 (Additional Go rulesets: AGA & Japanese)`. |
| **D3** | **AI session vs context replay** | **Stateless Canonical Replay + `Max-Context-First`** (budgeted full verbatim banter + per-turn engine annotations + labeled ASCII board + recent grid transitions; strict shortlist-ID output without raw coordinate override; isolation-probed CLIs) | **Baseline Locked; Harness Probe Pending (`M1-2 (CLI harnesses & context strategy)`):** Probe `codex` (now logged in), `claude`, `agy`, `kimi`, and optional `pi` with uniform isolation tests. |
| **D4** | **3D rendering stack** | React 19 + Vite 6 + Tailwind v4 + Three.js (`@react-three/fiber` v9, `@react-three/drei` v10); **Astra 6.2 Rework Blueprint:** hollow chamfered clear crystal bezel (`transmission=0.96` high / env shader mobile), single `#080b10` clearcoat field w/ embedded silver grid, smaller crystal stones (`r=0.43, h=0.30 × cellStep`) on charcoal table + 3D Angle Switcher + upright Top-Down flip + 2D Clarity | **Mechanics Validated (`M1-3 (3D glass & camera-flip prototype)`); Material/Proportion Rework Blueprint Ready (`M1-3b (3D glass material & proportion rework)`):** Ready to execute cleanly in fresh session. |
| **D5** | **Persistence backend** | Atomic temp-file + `fsync` JSON under `.gitignore`d `data/games/` on **WSL `ext4`** with `gameRevision` + `turnId` + `requestId` CAS and `engine_pending -> narration_pending -> complete` state machine | **Locked for v0 (`Sol 6.2` Hardened):** Drop-in upgrade to **`better-sqlite3`** transactions in `M6-2 (SQLite upgrade & SGF polish)`. |
| **D6** | **Tailscale endpoint** | Reserve `https://darksteel.tailee1762.ts.net:8445/` with loopback bind + Tailscale identity allowlist | **Reserved:** Configure only in `M6 (Tailscale & OSS launch)`; never modify `:8443`, `:8444`, `:8787`, or `:9119`. |
| **D7** | **Backend runtime: Node vs Deno** | **Latest Node.js (`v26.13.1`+) + TypeScript** (`tsx` / `tsc --build` with `erasableSyntaxOnly`) + latest stable packages | **Locked:** Upgrade WSL Node from `v22.23.1` to `v26.13.1`+ at `M2-1 (TypeScript monorepo scaffold)`. |
| **D8** | **Spoiler Mode toggle** | **Settings → Spoiler / Novel Lore Toggle** (**OFF by default**; one user-controlled ON override; no reading-log/completion/series locks) | **Confirmed:** Default stays 100% spoiler-free; opt-in lore gated behind Settings in `M4-4 (Atmosphere & spoiler toggles)`. |

---

## `M1-5 (Cross-model design review)` Complete Review Log (`2026-12-06`)

### Pass 1 — High-Level `/swarm` Architecture Review (`Carbon`, `Opus 5.5`, `Sonnet 5.5`)
- **Accepted:** Decoupled engine move choice (`KataGo + Human-SL`) from LLM narration; canonical `RulesConfig` JSON; PSK skipping `PASS`; Chinese Area v0 scoring; `reportAnalysisWinratesAs = BLACK`; speculative pondering on $S_{t-1}$; empty-temp-dir CLI isolation; `InstancedMesh` clearcoat stones + Top-Down zoom/nudge + 2D Clarity; Flow 2 takebacks & beginner handicap/reverse komi.
- **Rejected / Adjusted:** Dropped GNU Go from runtime; superseded Node 24 upward to **latest Node `v26.13.1`+**; inverted token-trimming into **`Max-Context-First`**; scoped critique cap to Flow 3 auto-interrupts.

### Pass 2 — Mid/Low-Level Rigor & Visual Rework Check (`Sol 6.2` & `Astra 6.2` via Codex CLI)
- **`Sol 6.2` (`gpt-6.2-sol`) Findings Integrated into [docs/design-overview.md](../docs/design-overview.md) & `M2 (Core engine plumbing)`:**
  1. **Concurrency & Crash Recovery:** Replaced bare `expectedMoveNumber` (breaks after takebacks) with monotonic `gameRevision`, `turnId`, `requestId`, `attemptId`, staged turn phases (`engine_pending -> narration_pending -> complete`), directory-fsynced JSON writes, and snapshot-cursor SSE resume.
  2. **KataGo + `Human-SL` Exactness:** Explicitly request `includePolicy: true` and sample `humanPolicy` (not `moveInfos[0]`) for rank play; pass full retained move prefix + `initialStones` + `hasButton` + `friendlyPassOk` + `whiteHandicapBonus`; key ponder cache by `(historyHash, mover, rules, modelVersions, searchSettings)`; handle `terminate` async ack + late `noResults`; separate root vs. played-move visits; compute best-vs-played `scoreLoss`; never coerce missing `humanPolicy` to `0`.
  3. **CLI Contract & Isolation:** Require uniform harness isolation probe; remove conflicting raw `move` fallback when `selectedCandidateId` candidate-menu mode is active; budget prompt window deterministically.
  4. **Spike Bugs Logged for Porting:** Single-`pointerId` gesture capture & cancel handling, bounds-checked flattening, preset hover reset, WebGL listener cleanup & explicit 2D→3D retry.
- **`Astra 6.2` (`gpt-6.2-astra`) Findings Integrated into `M1-3b (3D glass material & proportion rework)` & UX Specs:**
  1. **Visual Diagnosis & Blueprint:** Replace overlapping square boxes & opaque teal frame with a **single indexed hollow square ring w/ 45° top/bottom chamfers** (`transmission=0.96` desktop / env-reflection shader mobile), one `#080b10` clearcoat playing insert w/ grid composited underneath, smaller crystal stones (`r=0.43, h=0.30 × cellStep`) on an opaque `#10141b` charcoal table, neutral studio strips, and a `65°` comparison camera + frame-time-based quality scaling (`p95 <= 33 ms`).
  2. **Beginner UX Fixes:** Split **`Ask`** (ask before moving) from **`Place D4`**, open Flow 1 with a `9×9` 1-liberty capture puzzle, preserve live game turn/camera/draft when visiting Flow 1, key UI turn timeline by `(gameRevision, branch, turnNumber)`, and freeze opponent bobbing under `prefers-reduced-motion`.

---

## Risk Register

| Risk | Impact | Mitigation |
| --- | --- | --- |
| **Prompt injection or stale/conflicting CLI move responses** | Host exposure or erratic moves | Uniform CLI isolation probe (empty temp dir, disabled tools/MCPs/settings, minimal env, process-group reaping) + immutable `selectedCandidateId`-only contract + Tailscale identity header check. |
| **Takeback revision aliasing or Safari mid-turn disconnect** | Stale KataGo/CLI commit or lost reply | Monotonic `gameRevision` + `requestId` CAS, staged turn persistence (`engine_pending -> narration_pending -> complete`), fsync directory atomic JSON, and cursor-resumable SSE. |
| **KataGo `Human-SL` mis-sampling, pipe deadlock, or sign flips** | Dan-level crushes, hung turns, or wrong grades | Explicitly sample `humanPolicy` (`includePolicy: true`), send full move prefix + `RulesConfig`, lock `reportAnalysisWinratesAs = BLACK`, correlate `{daemonGeneration, queryId, turnNumber}`, drain streams, handle `terminate` ack + late `noResults`. |
| **3D glass reads as matte/teal plastic or throttles iPad/iPhone Safari** | Poor aesthetics or frame drops | Execute `M1-3b (3D glass material & proportion rework)` per Astra 6.2 blueprint (chamfered clear bezel, composite clearcoat insert, `r=0.43` stones, charcoal table, DPR `1.25->1.0`, `p95 <= 33 ms` real-device test + 2D Clarity). |
| **Accidental commit of personal logs or novel spoilers** | Privacy leak or reading spoilers | `.gitignore` blocks `data/`, `*.sqlite*`, `*.sgf`, `.env*`; strict `Spoiler Mode = OFF` default (`D8 (Spoiler Mode toggle)`). |

## 2026-12-06 — `M1-4 (Curated Xianxia roster)` Astra parallel draft

Added the three-file Astra draft with four mentors, twelve core opponents and four reserve candidates. Incorporated user feedback on rank presets/overrides, generated dialogue, overlap merging, Captain/Heir-inspired roles and user-confirmed Big Senior Sister Yun Zhi. The requested whole immortals ensemble remains an explicit source-review expansion; the pilot does not claim complete coverage. Strict TypeScript/JSON validation and executable rank, gate, projection and reaction checks passed. See [roster reconciliation](./roster-reconciliation.md) for crosswalk, technical drift, validation limits and next steps. Neon artifacts remain unchanged; final convergence and durable-doc factoring remain open.

## Spoiler policy correction — single default-off toggle

User feedback supersedes the earlier completion/allowlist design: `spoilersEnabled` is the only player permission. OFF by default; ON directly enables reminiscence guidance. Neither personal reading logs nor completion records control access. Both parallel drafts, shared docs and gating checks now reflect this. See [reconciliation](./roster-reconciliation.md). Final roster convergence remains pending.
