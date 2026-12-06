# Dao of Go — Actionable Tasks Tracker

> **Governance:** Follow subagent/multi-model roles, `docs/` vs. `trackers/` rules, and the **Task & Decision ID Disclosure Rule** in [AGENTS.md](../AGENTS.md). Never write a bare task/decision ID in prose or acceptance criteria without a short parenthetical disclosure.

**Legend:** `Done` | `In Progress` | `Todo` | `Blocked`

---

## `M0 (Foundation & design)` — Repository, Governance & Initial Design

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M0-1** | Initialize `/home/gvbgduh/dao-of-go`, `.gitignore` (`data/`, `*.sqlite*`, `.env*`), and MIT `LICENSE` | Neon / Hydrogen | **Done** | Local directory ready; `git check-ignore` blocks `data/games/test.json`. |
| **M0-2** | Create `AGENTS.md` and byte-identical `CLAUDE.md` with model policy, `docs/` vs `trackers/` rule, ID disclosure rule, & guardrails | Neon | **Done** | `cmp -s AGENTS.md CLAUDE.md` succeeds; reflects Neon/Hydrogen/Carbon/Astra 6.2/Sol 6.2/critical Opus 5.5 (no Fable), ID disclosure, and default-OFF Spoiler Mode. |
| **M0-3** | Author `README.md` with project vision, 3 flows, all official sizes, CLI-first AI overview, and separated `docs/` / `trackers/` map | Neon | **Done** | Clean OSS landing page for **Dao of Go** linking all files under `docs/` and `trackers/`. |
| **M0-4** | Author `docs/requirements.md`, `docs/game-overview.md`, and `docs/design-overview.md` | Neon | **Done** | Covers all requirements: 3 flows, `9×9`/`13×13`/`19×19` everywhere, `claude`/`codex`/`agy`/`kimi`/`pi` CLI targets, 3D glass + camera flip, Xianxia/Classic/Spoiler toggles, JSON -> SQLite plan. |
| **M0-5** | Author `trackers/status.md`, `trackers/tasks.md`, `trackers/prompt.md` and push initial commit to public GitHub repo | Neon | **Done** | Clean `docs/` vs. `trackers/` separation verified; public repo `gvbgduh/dao-of-go` created on GitHub with `main` cleanly pushed and verified. |

---

## `M1 (Validation & architecture spikes)` — Research & Technical Validation

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M1-1** | **Go rules & assessor analysis:** Evaluate JS/TS rules libraries (`@sabaki/*`, `online-go/goban`, `tenuki`), local WSL assessors (`katago`, `gnugo`, `pachi`), and Node.js `v22+` TS vs. Deno pros/cons | Hydrogen + Neon (Review: Carbon, Opus 5.5, Sol 6.2, Astra 6.2) | **In Progress** | Draft report published at [docs/m1-1-go-stack-analysis.md](../docs/m1-1-go-stack-analysis.md); pending independent review feedback and empirical KataGo CUDA/Eigen latency check. |
| **M1-2** | **CLI harnesses & context strategy:** Probe `claude`, `codex`, `agy`, `kimi`, and optional `pi` invocation modes; benchmark **Stateless Canonical Replay** vs. **Native Stateful Sessions**; design open-harness extensibility | Hydrogen + Neon (Checker: Sol 6.2) | **Todo** | Verified CLI flags, structured JSON reliability, mid-game model switching behavior, and final session strategy decision locked under `D3 (AI session vs context replay)` in [trackers/status.md](./status.md). |
| **M1-3** | **3D glass & camera-flip prototype:** Build validation Three.js R3F scene testing glossy glass board & stones, starry void backdrop, Top-Down surface flip, and touch ghost-confirm on PC, iPad, and iPhone Max | Neon (Review: Astra 6.2) | **Todo** | Visual & FPS validation across Desktop, iPad, and iPhone Max; confirmed smooth camera flip and legible `19×19` touch interaction. |
| **M1-4** | **Curated Xianxia roster:** Expand curated Flow 2 mentors & Flow 3 novel-inspired/original opponents with spoiler-free default bios, tone rules, turn-quality reaction hooks, and opt-in Spoiler Mode packs | Neon (Review: Astra 6.2 / Opus 5.5) | **Todo** | Roster spec added to [docs/game-overview.md](../docs/game-overview.md) (or dedicated roster doc under `docs/`) with strict default-OFF spoiler separation. |
| **M1-5** | **Cross-model design review:** Run isolated independent reviews on finalized `M0 (Foundation & design)` / `M1 (Validation & architecture spikes)` docs using **Carbon** (oracle), **Astra 6.2** (design/visuals), **Sol 6.2** (technical rigor), and **Opus 5.5** (anti-Gemini-bias check, evaluated critically) | Carbon / Astra 6.2 / Sol 6.2 / Opus 5.5 | **Todo** | Review findings + accepted/rejected rationale logged in [trackers/status.md](./status.md); blind spots resolved before `M2 (Core engine plumbing)`. |

---

## `M2 (Core engine plumbing)` — Deterministic Go Core, CLI AI & Persistence

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M2-1** | **TypeScript monorepo scaffold:** Initialize `apps/web`, `apps/server`, `packages/shared`, `packages/go-core`, tests & lint/typecheck scripts on Node.js `v22+` | Hydrogen | **Todo** | Clean workspace build, typecheck, and test runner passing. |
| **M2-2** | **Deterministic Go core & assessor:** Implement `packages/go-core` (`9×9`, `13×13`, `19×19` rules, captures, positional superko, scoring, atari/liberties + KataGo CUDA/Eigen & Rules-Only fallback) | Hydrogen + Neon (Checker: Sol 6.2) | **Todo** | Comprehensive unit tests covering ko, superko, suicide, capture, coordinate normalization, scoring, and `TurnAssessment` generation on all 3 board sizes. |
| **M2-3** | **Local JSON `GameRepository`:** Implement atomic local JSON persistence in `data/games/` + `.sgf` export | Hydrogen (Checker: Sol 6.2) | **Todo** | Saves/loads moves, assessor snapshots, player messages, and AI replies across restarts; `data/` verified gitignored. |
| **M2-4** | **Pluggable CLI-first AI orchestrator:** Implement `claude`, `codex`, `agy`, `kimi`, optional `pi` adapters + open-harness registry + Ollama / Demo fallback / BYOK REST + legality retry guard | Neon + Hydrogen (Checker: Sol 6.2 & Opus 5.5) | **Todo** | Can swap provider, model, and thinking level; guarantees legal coordinate or pass on every turn. |
| **M2-5** | **Backend HTTP/SSE turn & game API:** Build server endpoints for turn processing, assessor updates, and game persistence | Hydrogen (Checker: Sol 6.2) | **Todo** | Full turn cycle tested end-to-end via automated API tests. |

---

## `M3 (3D glass board & responsive shell)` — Visuals, Camera & Cross-Device UX

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M3-1** | **3D glossy glass goban & stones:** Implement glossy black/white glass slab, glowing grid/hoshi, and biconvex glass stones (`9×9`, `13×13`, `19×19`) | Neon (Review: Astra 6.2) | **Todo** | Crisp glass refraction/clearcoat reflections; smooth board-size switching. |
| **M3-2** | **Selectable backdrops & opponent presence:** Implement Starry Sky, Dark Void, Nine Serenities Abyss, Jade Pavilion, Obsidian Zen & mood-reactive opponent presence | Neon (Review: Astra 6.2) | **Todo** | Opponent silhouette/spirit presence reacts visibly to mood states; backdrops switch live without reload. |
| **M3-3** | **Camera presets & Top-Down flip:** Implement camera presets, 1-tap Top-Down Surface flip, Auto-Flip-Back toggle, and touch-safe ghost stone confirmation | Neon (Review: Astra 6.2) | **Todo** | Accurate placement on `19×19` tested via pointer and touch emulation on iPhone Max & iPad dimensions. |
| **M3-4** | **Chat stream & turn message bubble:** Build dialogue stream, turn-finishing input bubble, and live provider/model/thinking-level selector | Hydrogen + Neon | **Todo** | Smooth UX to attach thoughts/questions/jokes with a move and switch models mid-game. |
| **M3-5** | **Responsive polish & adaptive GPU tiers:** Tune layout & shader quality across Desktop (`>=1280px`), iPad, and iPhone Max (`~430px`) | Neon (Checker: Sol 6.2) | **Todo** | Verified layout & smooth frame rate across Desktop, iPad, and iPhone Max. |

---

## `M4 (Flow 2 Tutor & Flow 3 Duel)` — Coaching, Banter & Settings Toggles

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M4-1** | **Flow 2 Guided Cultivation tutor:** Implement interactive mentor mode (visual board error highlights, better-move markers, prevention tips, mid-game Q&A, mentor roles) | Neon (Review: Astra 6.2 & Opus 5.5) | **Todo** | Mentor catches blunders/atari, highlights glass coordinates, explains prevention, and answers move-attached questions. |
| **M4-2** | **Flow 3 Daoist Duel banter:** Implement turn-quality-aware banter, mood transitions, and storytelling loop | Neon | **Todo** | Opponent commentary tone reacts measurably to `TurnAssessment` move quality and board swings. |
| **M4-3** | **Curated roster & cultivator generator:** Implement curated opponents + procedural cultivator generator | Hydrogen + Neon | **Todo** | Users can pick curated characters or roll fresh cultivators with distinct voice, quirks, and play bias. |
| **M4-4** | **Atmosphere & spoiler toggles:** Implement first-class **Xianxia / Classic** toggle + **Settings → Spoiler / Novel Lore Toggle** (**OFF by default**, opt-in per book/global) | Hydrogen (Checker: Sol 6.2) | **Todo** | Classic mode removes cultivation lore cleanly; Spoiler Mode defaults OFF with zero leaks and cleanly unlocks opt-in reminiscence callbacks when enabled. |

---

## `M5 (Flow 1 Interactive Codex & polish)` — Visual Lessons & Polish

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M5-1** | **Interactive curriculum engine:** Support `9×9`, `13×13`, `19×19` and illustrative mini-boards for safe interactive exploration | Neon + Hydrogen (Checker: Sol 6.2) | **Todo** | Learners can tap, make mistakes safely, reset, and see instant visual feedback on rules & tactics. |
| **M5-2** | **Rules, tactics & strategy lessons:** Author visual lessons (Foundation Rules, Basic Tactics/Shapes, Strategic Concepts) in dual Xianxia + Classic copy | Neon (Review: Astra 6.2) | **Todo** | Covers liberties, capture, ko, two eyes, ladders, nets, snapbacks, cuts/connections, corners-sides-center, and scoring. |
| **M5-3** | **Codex ↔ Tutor deep links:** Connect Flow 2 tutor coaching tips directly to relevant Flow 1 Codex lessons | Hydrogen | **Todo** | Players can open relevant Codex concepts directly from Flow 2 coaching cards. |

---

## `M6 (Tailscale & OSS launch)` — Deployment, Storage Upgrade & Onboarding

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M6-1** | **Tailscale Serve deployment:** Set up WSL systemd service / Windows bridge & Tailscale Serve on `:8445` (matching `letters-with-adrian` safety pattern) | Hydrogen + Neon (Checker: Sol 6.2) | **Todo** | Accessible over `https://darksteel.tailee1762.ts.net:8445/` on PC, iPad, and iPhone Max; existing `:8443`, `:8444`, `:8787`, `:9119` untouched. |
| **M6-2** | **SQLite upgrade & SGF polish:** Optional SQLite `GameRepository` adapter (`node:sqlite` / `better-sqlite3`) + `.sgf` import/export polish | Hydrogen (Checker: Sol 6.2) | **Todo** | Clean migration/adapter keeping `data/` gitignored. |
| **M6-3** | **OSS contributor onboarding:** Add `.env.example`, KataGo setup helper, quickstart checks, `CONTRIBUTING` notes, and E2E verification | Neon + Hydrogen (Checker: Sol 6.2 & Opus 5.5) | **Todo** | Fresh clone launches cleanly in Demo mode and with CLI harnesses. |
