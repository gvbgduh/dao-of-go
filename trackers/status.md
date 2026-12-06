# Dao of Go — Project Status & Milestones

> **Update Policy:** Update this tracker at the end of every completed task or work session per [AGENTS.md](../AGENTS.md). Keep durable specs in [docs/](../docs/design-overview.md) and living trackers here in `trackers/`. Never write bare task/decision IDs without a short parenthetical disclosure.

**Current Phase:** `M2 (Core engine plumbing)` — **Ready to Start** (`M1 (Validation & architecture spikes)` **Complete**)  
**Active Focus:** `M1-2 (CLI harnesses & context strategy)` **Done & Checked (`Sol 6.2`)** — uniform isolation probe & deterministic `Max-Context-First` window budgeter verified in `spikes/m1-2-cli-harness/` (`7/7` tests; `codex` `0.174.0` passed; `claude`/`kimi`/`agy`/`pi` fail-closed); starting **`M2-1 (TypeScript monorepo scaffold)`** (`:8445 -> 127.0.0.1:5179` preview stays live untouched).  
**Last Updated:** 2026-12-06

---

## Milestone Roadmap

| Milestone | Scope & Goal | Status |
| --- | --- | --- |
| **M0** | **Foundation & design:** WSL repository, public GitHub remote, `.gitignore`/MIT `LICENSE`, `AGENTS.md`/`CLAUDE.md`, `README.md`, separated `docs/` and `trackers/`. | **Complete** |
| **M1** | **Validation & architecture spikes:** `M1-1 (Go rules & assessor analysis)` (**Done**); `M1-2 (CLI harnesses & context strategy)` (**Done & Checked** — `spikes/m1-2-cli-harness/`, `Sol 6.2` findings resolved); `M1-3 (3D glass & camera-flip prototype)` (**Done**); `M1-3b (3D glass material & proportion rework)` (**Done & Signed Off**); `M1-4 (Curated Xianxia roster)` (**Done & Signed Off**); `M1-5 (Cross-model design review)` (**Done**). | **Complete** |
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
| **D3** | **AI session vs context replay** | **Stateless Canonical Replay + `Max-Context-First`** (budgeted full verbatim eligible banter via `filterTurnsBySpoilers` + per-turn engine annotations + labeled ASCII board + recent transitions; deterministic overflow compaction; duplicate-key-checked `selectedCandidateId` JSON contract requiring all fields in OpenAI/Codex `required`; fail-closed isolation probes with separate `empty-cwd`/`TMPDIR`/`control` dirs, stdin-closed prompting, `O_NOFOLLOW` bounded output reads, and detached process-group reaping) | **Locked (`M1-2 (CLI harnesses & context strategy)`):** Validated in `spikes/m1-2-cli-harness/RESULTS.md` (`codex` `0.174.0` passed; `claude` `auth_required`; `kimi` fail-closed due to `argv` `-p` + missing tool/FS flags; `agy`/`pi` `not_installed`). See [docs/design-overview.md](../docs/design-overview.md) Section 4. |
| **D4** | **3D rendering stack** | React 19 + Vite 6 + Tailwind v4 + Three.js (`@react-three/fiber` v9, `@react-three/drei` v10); bezel-only chamfered crystal (`transmission=0.96` default `GPU: High`), `#080b10` clearcoat field, single-pass Fresnel crystal stones (`r=0.43, h=0.30 × cellStep`) on radial plinth + 360° backdrops, `Orbit` default + movable presets + pan/zoom `Top-Down` & `2D Clarity`, unified `Send` / `Place <coord>` | **Validated (`M1-3b (3D glass material & proportion rework)` Done):** Confirmed sharp and smooth on real iPhone (`46 FPS / p95 27.0 ms`), iPad `19×19` (`39 FPS / p95 31.0 ms`), and headless Chromium. |
| **D5** | **Persistence backend** | Atomic temp-file + `fsync` JSON under `.gitignore`d `data/games/` on **WSL `ext4`** with `gameRevision` + `turnId` + `requestId` CAS and `engine_pending -> narration_pending -> complete` state machine | **Locked for v0 (`Sol 6.2` Hardened):** Drop-in upgrade to **`better-sqlite3`** transactions in `M6-2 (SQLite upgrade & SGF polish)`. |
| **D6** | **Tailscale endpoint** | Reserve `https://darksteel.tailee1762.ts.net:8445/` with loopback bind + Tailscale identity allowlist | **Spike Preview Active (per user request):** `:8445 -> http://127.0.0.1:5179` kept running for *Add to Home Screen* preview (`tailscale serve --https=8445 off` stops it anytime; `:8443`, `:8444`, `:8787`, `:9119` untouched); production setup tracked in `M6-1 (Tailscale Serve deployment)` under `M6 (Tailscale & OSS launch)`. |
| **D7** | **Backend runtime: Node vs Deno** | **Latest Node.js (`v26.13.1`+) + TypeScript** (`tsx` / `tsc --build` with `erasableSyntaxOnly`) + latest stable packages | **Locked:** Upgrade WSL Node from `v22.23.1` to `v26.13.1`+ at `M2-1 (TypeScript monorepo scaffold)`. |
| **D8** | **Spoiler Mode toggle** | **Settings → Spoiler / Novel Lore Toggle** (**OFF by default**; one user-controlled ON override; no reading-log/completion/series locks; `seriesId`/`bookIds` are content tags only) | **Locked & Contracted (`M1-4 (Curated Xianxia roster)`):** Default stays 100% spoiler-free; `selectReminiscenceDirective` and `filterEligibleHistory` enforce single-toggle gating & replay filtering ahead of `M4-4 (Atmosphere & spoiler toggles)` UI wiring. |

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

## 2026-12-06 — `M1-2 (CLI harnesses & context strategy)` Complete (`M1 (Validation & architecture spikes)` Closed)

- Built `spikes/m1-2-cli-harness/` (`schema.json`, `context-budget.mjs`, `isolation-runner.mjs`, `probe-runner.mjs`, `m1-2.test.mjs`, `RESULTS.md`) and updated `D3 (AI session vs context replay)` specs in [docs/design-overview.md](../docs/design-overview.md).
- **`Sol 6.2` Implementation Check Findings & Fixes:**
  - *Accepted & Fixed:* Enforced fail-closed `verifiedSandboxFlags === true` gating before spawning harnesses; bounded Codex `last-message.json` reads with `lstat` + `O_NOFOLLOW` + size limit checked before timeout return; enforced detached process-group reaping on both normal exit and timeout plus hard post-kill resolve caps when detached grandchildren hold pipes; aligned `filterTurnsBySpoilers` to drop tagged entries across all fields (`speaker`, `banterMessage`, `tacticalFacts`); added finite-int validation, UTF-8-byte token upper bound, and dense-digest overflow fallback; added duplicate JSON key rejection, `Ask`-mode `selectedCandidateId: null` support, and OpenAI strict `required`-key schema parity (`coaching` nullable in `required`); sanitized `RESULTS.md` diagnostics and removed global canary races.
- **Verification:** `node --test spikes/m1-2-cli-harness/m1-2.test.mjs` (`7/7` passing) and live WSL probe (`codex` `0.174.0` passed in `5672 ms`, `0` `cwd` files; `claude` `auth_required`; `kimi` `isolation_failed` fail-closed; `agy`/`pi` `not_installed`).

## 2026-12-06 — `M1-4 (Curated Xianxia roster)` Convergence Complete

Converged parallel Neon and Astra drafts into runtime artifacts under `fellow-daoists/` (`types.ts`, `index.ts`, `roster.v1.json`, `README.md` — 5 Flow 2 mentors incl. `rank_9d` Big Senior Sister w/ `"Please go easy on <name>"` override framing, 12 core opponents, 4 reserves, and 1 `source_review_required` expansion request `who-let-him-cultivate-immortal-ensemble`) and factored durable specs into [docs/fellow-daoists-roster.md](../docs/fellow-daoists-roster.md). Enforces single default-OFF `D8 (Spoiler Mode toggle)` (`spoilersEnabled` + `filterEligibleHistory` with zero reading-log/completion/per-series locks), overridable 29-rank presets (`resolvePersonaRankOnSwitch`), LLM-generated non-binding example contracts, independent quality/capture handling, and individualized Classic isolation. Verified via `tsc --strict --erasableSyntaxOnly` and `scripts/verify-fellow-daoists.cjs`; parallel drafts retired. See [roster reconciliation](./roster-reconciliation.md).

## 2026-12-06 — `M1-3b (3D glass material & proportion rework)` Complete & Saved Checkpoint

- **Visual Rework & Hardening (`f3ae981`, `8c32a0c`, `f3a9882`):** `Astra 6.2` built the indexed 56-triangle hollow chamfered crystal bezel (`10.25` outer, `9.55` bore, `0.50` thick, 45° chamfers), `#080b10` clearcoat insert, `r = 0.43 × cellStep` / `h = 0.30 × cellStep` crystal stones, and `65° Compare` preset; `Sol 6.2` hardened single-`pointerId` tracking, analytic `BOARD_PLANE` picking, superko/bounds validation, `webglcontextlost`/`Retry 3D` recovery, and outward bezel normals.
- **iPad & iPhone UX Polish (`9c311a5`, `59b63e8`, `bbc4ff0`, `1cc41ea`, `802f456`):**
  - Replaced overlapping static dialogue with an auto-collapsing 4.5s toast + compact two-party **Conversation** icon/drawer (`You` + opponent + mood toggle).
  - Made `Orbit` default with all 3D views movable, `View` popover collapsed (`Orbit` icon), pan/pinch-zoomable `Top-Down` (restoring saved 3D pose on flip-back) & **`2D Clarity`** SVG `viewBox` zoom/pan with single-cell zoom `<select>`, and removed `Auto-flip`.
  - Added always-accessible `← ↑ ↓ →` stone-nudge arrows + inline `Reset` (resets demo board), compact half-height status bar, and unified **`Send` / `Place <coord>`** submission.
  - Defaulted `GPU: High` across all devices, moved crystal refraction to bezel-only `transmission=0.96` + single-pass Fresnel crystal stones (fixing iPhone `19×19` 3D stability), restored Retina `dpr={[1, 2]}` with warmed-up hysteresis (`GPU: Low` at `[1, 1.5]`), switched to smooth 1024×512 nebula skies + crisp 3D `<Stars />` + radial-vignetted plinth for 360° visible backdrops.
- **Verification, App Icon & Active Preview (`cb09191`, `5e461db`, `6132f76`):** Real-device confirmed on iPhone (`46 FPS · p95 27.0 ms`) and iPad `19×19` (`39 FPS · p95 31.0 ms`), plus `tsc --noEmit`, `vite build`, headless Chromium (`1440×900`, `820×1180`, `430×932`, `0` errors, `0` overflow), and Windows Chrome D3D11 hardware-GPU screenshots (`1440×900`, `240 FPS · p95 4.3 ms`). Added the 3D crystal-glass PWA / *Add to Home Screen* icon set (`assets/icons/` + `spikes/m1-3-3d-glass/public/`) and real `GPU: High` screenshots (`docs/screenshots/`) to [README.md](../README.md). User signed off on both `M1-3b (3D glass material & proportion rework)` UI and `M1-4 (Curated Xianxia roster)` characters; `127.0.0.1:5179` / Tailscale `:8445` preview (`HTTP 200` on `/`, `/apple-touch-icon.png`, `/manifest.webmanifest`) stays running per user request (`:8443`, `:8444`, `:8787`, `:9119` untouched).
