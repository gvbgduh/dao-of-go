# Dao of Go — Actionable Tasks Tracker

> **Governance:** Follow subagent/multi-model roles, `docs/` vs. `trackers/` rules, Commit Often, and the **Task & Decision ID Disclosure Rule** in [AGENTS.md](../AGENTS.md). Never write a bare task/decision ID in prose or acceptance criteria without a short parenthetical disclosure.

**Legend:** `Done` | `In Progress` | `Todo` | `Blocked`

---

## `M0 (Foundation & design)` — Repository, Governance & Initial Design

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M0-1** | Initialize `/home/gvbgduh/dao-of-go`, `.gitignore` (`data/`, `*.sqlite*`, `.env*`), and MIT `LICENSE` | Neon / Hydrogen | **Done** | Local directory ready; `git check-ignore` blocks `data/games/test.json`. |
| **M0-2** | Create `AGENTS.md` and byte-identical `CLAUDE.md` with model policy, `docs/` vs `trackers/` rule, ID disclosure rule, commit-often, & guardrails | Neon | **Done** | `cmp -s AGENTS.md CLAUDE.md` succeeds; reflects Neon/Hydrogen/Carbon/Astra 6.2/Sol 6.2/critical Opus 5.5 (no Fable), ID disclosure, latest versions (`Node v26.13.1+`), Max-Context-First, and default-OFF Spoiler Mode. |
| **M0-3** | Author `README.md` with project vision, 3 flows, all official sizes, `KataGo + Human-SL`, Max-Context-First overview, and separated `docs/` / `trackers/` map | Neon | **Done** | Clean OSS landing page for **Dao of Go** linking all files under `docs/` and `trackers/`. |
| **M0-4** | Author `docs/requirements.md`, `docs/game-overview.md`, and `docs/design-overview.md` | Neon | **Done** | Covers all requirements: 3 flows, `9×9`/`13×13`/`19×19` everywhere, `claude`/`codex`/`agy`/`kimi`/`pi` CLI targets, 3D glass + camera flip, Xianxia/Classic/Spoiler toggles, JSON -> `better-sqlite3` plan. |
| **M0-5** | Author `trackers/status.md`, `trackers/tasks.md`, `trackers/prompt.md` and push initial commit to public GitHub repo | Neon | **Done** | Clean `docs/` vs. `trackers/` separation verified; public repo `gvbgduh/dao-of-go` created on GitHub with `main` cleanly pushed and verified. |

---

## `M1 (Validation & architecture spikes)` — Research & Technical Validation

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M1-1** | **Go rules & assessor analysis:** Evaluate JS/TS rules libraries, Go engines, and Node.js `v26+` TS vs. Deno pros/cons; lock first-class `KataGo + Human-SL` & `packages/go-core` specs | Hydrogen + Neon (Review: Carbon, Opus 5.5, Sonnet 5.5, Sol 6.2) | **Done** | Locked in [docs/m1-1-go-stack-analysis.md](../docs/m1-1-go-stack-analysis.md) & [docs/design-overview.md](../docs/design-overview.md): `@sabaki/*` wrapped in `packages/go-core`, first-class `KataGo + Human-SL` (`includePolicy: true`) / `KataGo Standard` / `Offline Demo` (no runtime GNU Go), Chinese Area starter ruleset, latest `Node v26.13.1+`. |
| **M1-2** | **CLI harnesses & context strategy:** Probe `claude`, `codex`, `agy`, `kimi`, and optional `pi` invocation modes with uniform isolation tests; test `Max-Context-First` window budgeting & optional disposable session cache | Hydrogen + Neon (Checker: Sol 6.2) | **Done** | Validated in `spikes/m1-2-cli-harness/` (`RESULTS.md`, `7/7` tests): fail-closed `verifiedSandboxFlags` probe gate (`codex` `0.174.0` passed stdin/empty-cwd/schema check; `claude` `auth_required`; `kimi` fail-closed due to `argv` `-p` + missing tool/FS flags; `agy`/`pi` `not_installed`), separated `empty-cwd` / `TMPDIR` / `controlDir`, bounded `O_NOFOLLOW` output reads, detached process-group reaping, `Max-Context-First` deterministic compaction + `filterTurnsBySpoilers`, strict duplicate-key-checked `selectedCandidateId` schema, and `Sol 6.2` review fixes applied under `D3 (AI session vs context replay)`. |
| **M1-3** | **3D glass & camera-flip prototype:** Initial Three.js R3F scene validating **3D Angle Switcher (`Side 3/4`, `Low Horizon`, `Front`, `Orbit`)**, upright Top-Down flip + zoom (`1×`/`1.8×`/`2.6×`) + nudge (`19×19`), & 2D Clarity fallback | Neon | **Done** | Mechanics & responsive camera flow verified in headless Chrome across `1440×900` and `430×932` with 0 console errors & 0 overflow (`D4 (3D rendering stack)` mechanics validated). |
| **M1-3b** | **3D glass material & proportion rework:** Let **Astra 6.2** implement its crystal-glass blueprint in `spikes/m1-3-3d-glass/` against [docs/references/m1-3b-board-ref.png](../docs/references/m1-3b-board-ref.png)—indexed hollow square ring w/ 45° top/bottom chamfers (`transmission=0.96` desktop / env-reflection shader mobile), single `#080b10` clearcoat field w/ embedded silver grid & corner filigree, smaller crystal stones (`r=0.43, h=0.30 × cellStep`) w/ edge fresnel + grid refraction hint, grounded `#10141b` charcoal table, `65°` comparison camera, single-`pointerId` gesture capture, & frame-time DPR scaling (+ live `:8445` Tailscale preview) | Astra 6.2 + Neon (Checker: Sol 6.2) | **Done** | Verified across Desktop (`1440×900`), iPad (`820×1180`, `39 FPS · p95 31.0 ms` on `19×19`), and iPhone (`430×932`, `46 FPS · p95 27.0 ms`), plus `tsc --noEmit`, `vite build`, and headless Chromium (`0` console/page errors, `0` overflow, `19×19` 3D stability on iPhone, Retina `dpr={[1, 2]}` sharpness, Orbit default + movable views, pan/zoom `Top-Down` & `2D Clarity`, auto-collapsing toast + two-party history, always-on arrows + `Reset`, and unified `Send` / `Place <coord>`). Live on `127.0.0.1:5179` via Tailscale `:8445`. |
| **M1-4** | **Curated Xianxia roster:** Expand curated Flow 2 mentors & Flow 3 novel-inspired/original opponents with spoiler-free default bios, tone rules, turn-quality reaction hooks, and opt-in Spoiler Mode packs | Neon + Astra 6.2 | **Done** | Converged into `fellow-daoists/` (`types.ts`, `index.ts`, `roster.v1.json`, `README.md` — 5 mentors incl. `rank_9d` Big Senior Sister + `"Please go easy on <name>"` override framing, 12 core opponents, 4 reserves, 1 `source_review_required` expansion), durable spec factored to [docs/fellow-daoists-roster.md](../docs/fellow-daoists-roster.md), decisions logged in [trackers/roster-reconciliation.md](./roster-reconciliation.md), verified via `tsc` + `scripts/verify-fellow-daoists.cjs`; parallel drafts retired. Live LLM dialogue orchestration & leakage checks tracked under `M4-3 (Curated roster & cultivator generator)` / `M4-4 (Atmosphere & spoiler toggles)`. |
| **M1-5** | **Cross-model design review:** High-level `/swarm` pass (`Carbon`, `Opus 5.5`, `Sonnet 5.5`) + mid/low-level Codex CLI passes (`Sol 6.2` & `Astra 6.2`) | Carbon / Opus 5.5 / Sonnet 5.5 / Sol 6.2 / Astra 6.2 | **Done** | All 5 independent reviews completed, critically adjudicated, and integrated into [docs/design-overview.md](../docs/design-overview.md), [trackers/status.md](./status.md), `M1-3b (3D glass material & proportion rework)`, and `M2 (Core engine plumbing)` acceptance criteria. |

---

## `M2 (Core engine plumbing)` — Deterministic Go Core, `KataGo + Human-SL` & CLI AI

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M2-1** | **TypeScript monorepo scaffold:** Upgrade WSL Node to **`v26.13.1`+**; initialize `apps/web`, `apps/server`, `packages/shared`, `packages/go-core` with latest stable packages (`tsx`, `tsc --build`, `erasableSyntaxOnly`) | Hydrogen | **Done** | WSL Node upgraded to verified `v26.14.0` (`npm 11.21.3`); workspaces `fellow-daoists`, `packages/shared`, `packages/go-core`, `apps/server`, and `apps/web` build and pass `tsc --build`, `tsc --build --noEmit`, `vitest run` (`3/3`), Vite build (`8.4.1` + React `19.3.1`), `npm run verify:roster`, and `:5179` HTTP `200`. |
| **M2-2** | **Deterministic Go core & `KataGo + Human-SL`:** Implement `packages/go-core` (bounds checks, PSK seeded from setup board skipping `PASS`, full retained move prefix + explicit `RulesConfig`, branded 4-way coords + pass policy slot, `playing -> scoring -> finished` Chinese Area scoring, differential fuzz tests vs `online-go/goban`) + dual-model KataGo supervisor (`includePolicy: true` `Human-SL` sampling, `{daemonGeneration, queryId, turnNumber}`, history-keyed ponder cache, `terminate` ack + late `noResults`, CUDA/VRAM measurement, `Offline Demo` fallback) | Hydrogen + Neon (Checker: Sol 6.2) | **Done** | Implemented in `packages/go-core/` (browser-safe `@dao-of-go/go-core` root verified with `esbuild --platform=browser`, Node `./sgf`, Node `./katago`); `14/14` Vitest tests passing (4-way coords, differential fuzzing vs `online-go/goban` across `9×9`/`13×13`/`19×19`, PSK/ko/snapback/suicide/scoring/SGF, `TurnAssessment` perspective/null/brilliant checks, fault-injected `KataGoSupervisor`, `OfflineDemoEngineAdapter`); `Sol 6.2` High/Medium/Low findings resolved. |
| **M2-3** | **Local JSON `GameRepository`:** Atomic same-dir temp + `fsync` file + `rename` + `fsync` dir JSON persistence on WSL `ext4` (`data/games/`) with monotonic `gameRevision` + `turnId` + `requestId` CAS, staged `engine_pending -> narration_pending -> complete` transitions, undo/takeback prefix replay, & `.sgf` export | Hydrogen (Checker: Sol 6.2) | **Done** | Implemented `JsonFileGameRepository` (`apps/server/src/repository/`): exclusive `O_CREAT|O_EXCL` same-dir temp -> `fsync` file -> `rename` -> strict `fsync` dir, single-flight `init()` + per-`gameId` async mutex, `O_NOFOLLOW` + embedded `gameId` checks, monotonic `gameRevision` + `attemptId` worker fencing + `requestId` payload-checked idempotency across restarts, `undoToRevision` & partial `undoToMoveCount`, and SGF export (`17/17` Vitest tests, `Sol 6.2` findings resolved; `git check-ignore` verified). |
| **M2-4** | **Pluggable CLI-first AI orchestrator:** Implement isolation-probed `claude`, `codex`, `agy`, `kimi`, optional `pi` adapters + open-harness registry + Ollama / Demo fallback / BYOK REST using **Max-Context-First** budgeted packets & strict `selectedCandidateId` output validation | Neon + Hydrogen (Checker: Sol 6.2 & Opus 5.5) | **Todo** | Passes isolation probe, cold-start/timeout recovery, deterministic overflow compaction, and mid-game provider switching while keeping engine move decoupled from narration. |
| **M2-5** | **Backend HTTP & resumable SSE API:** Build server endpoints (`GET /games/:id/snapshot`, monotonic SSE event IDs, `gameRevision` CAS, pre-game engine/rank selector, separate `Ask` endpoint) | Hydrogen (Checker: Sol 6.2) | **Todo** | Full turn cycle, `Ask` without moving, duplicate `requestId` idempotency, and Safari backgrounding/resume verified via automated API tests. |

---

## `M3 (3D glass board & responsive shell)` — Visuals, Camera & Cross-Device UX

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M3-1** | **3D glossy glass goban & stones:** Port validated `M1-3b (3D glass material & proportion rework)` crystal bezel, composite clearcoat field, smaller crystal stones, charcoal table, single-`pointerId` gestures, `webglcontextlost` cleanup + 2D→3D retry, & frame-time adaptive quality | Neon (Review: Astra 6.2 & Sol 6.2) | **Todo** | Passes `Sol 6.2` pointer-cancel/multitouch/resource-retention checks and `Astra 6.2` visual acceptance across `9×9`, `13×13`, and `19×19`. |
| **M3-2** | **Selectable backdrops & opponent presence:** Implement Starry Sky, Dark Void, Nine Serenities Abyss, Jade Pavilion, Obsidian Zen & mood-reactive opponent presence (freezing bob/rotation under `prefers-reduced-motion`) | Neon (Review: Astra 6.2) | **Todo** | Opponent spirit presence reacts smoothly and respects reduced motion; backdrops switch live without washing out board readability. |
| **M3-3** | **Camera presets, Top-Down flip & 2D Clarity:** Implement **3D Angle Switcher** (`Side 3/4`, `Low Horizon`, `Front`, `Orbit`), 1-tap upright Top-Down flip preserving zoom when Auto-Flip is off, zoom/loupe/nudge (`>=44px` above mobile keyboard), & optional 2D Clarity preserving turn/ghost state | Neon (Review: Astra 6.2) | **Todo** | Verified on Desktop, physical/emulated iPad, and iPhone Max (with keyboard open on corner placements). |
| **M3-4** | **Turn timeline, `Ask` vs `Place`, & model switcher:** Build `(gameRevision, branch, turnNumber)`-keyed timeline/chat stream (desktop preview rail / mobile collapsible sheet), separate **`Ask`** vs **`Place D4`** buttons, & live provider/model/thinking selector | Hydrogen + Neon | **Todo** | Players can ask questions *before* choosing a stone, preview earlier turns safely, attach callbacks/jokes with moves, and switch models mid-game. |
| **M3-5** | **Responsive polish & mobile frame-time QA:** Verify `dvh` layout & warmed `19×19` frame times (`p95 <= 33 ms` target) across Desktop, iPad, and iPhone Max | Neon (Checker: Sol 6.2 & Astra 6.2) | **Todo** | Verified smooth frame times and clean layout across Desktop, iPad, and iPhone Max. |

---

## `M4 (Flow 2 Tutor & Flow 3 Duel)` — Coaching, Banter & Settings Toggles

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M4-1** | **Flow 2 Guided Cultivation tutor:** Default `9×9` gentle onboarding w/ takebacks & beginner handicap/reverse komi, single board-linked explanations (`Show liberty`, `Try again`, `Ask why`), dead-group confirmation & area-counting visuals, & mentor roles | Neon (Review: Astra 6.2 & Opus 5.5) | **Todo** | Mentor catches blunders/atari, highlights glass coordinates, handles takebacks cleanly, and guides beginners through scoring without confusion. |
| **M4-2** | **Flow 3 Daoist Duel banter:** Turn-quality-aware banter (separate opponent strength vs. coaching frequency controls, capping unprompted auto-coaching while keeping full banter & postgame moment bookmarking) | Neon | **Todo** | Opponent tone reacts to `TurnAssessment`, recalls earlier turns accurately, and respects coaching frequency preferences. |
| **M4-3** | **Curated roster & cultivator generator:** Wire converged `fellow-daoists/` curated mentors/opponents, explicit rank-override retention on persona switch, & procedural cultivator generator to `Human-SL` strength profiles | Hydrogen + Neon | **Todo** | Users can pick converged curated characters (retaining explicit rank overrides across persona switches) or roll fresh cultivators with distinct voice, quirks, and rank profile. |
| **M4-4** | **Atmosphere & spoiler toggles:** Implement first-class **Xianxia / Classic** toggle + single **Settings → Spoiler / Novel Lore Toggle** (`spoilersEnabled`, **OFF by default**, no reading-log/per-series locks) | Hydrogen (Checker: Sol 6.2) | **Todo** | Classic mode removes cultivation lore cleanly; `spoilersEnabled` defaults OFF with zero leaks and directly unlocks reminiscence callbacks when ON. |

---

## `M5 (Flow 1 Interactive Codex & polish)` — Visual Lessons & Polish

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M5-1** | **Interactive curriculum engine:** Open with `9×9` 1-liberty capture opener; support `9×9`, `13×13`, `19×19` and single shared WebGL canvas (`drei View`) / SVG mini-boards with "Try this in a guided game" handoff | Neon + Hydrogen (Checker: Sol 6.2) | **Todo** | Learners start with an intuitive 1-liberty tap-and-confirm puzzle without hitting iOS WebGL context limits. |
| **M5-2** | **Rules, tactics & strategy lessons:** Author visual lessons (Foundation Rules, Basic Tactics/Shapes, Strategic Concepts) in dual Xianxia + Classic copy | Neon (Review: Astra 6.2) | **Todo** | Covers liberties, capture, ko, two eyes, ladders, nets, snapbacks, cuts/connections, corners-sides-center, and Chinese area scoring. |
| **M5-3** | **Lossless Codex ↔ Live Game deep links:** Connect Flow 2 tutor tips directly to Flow 1 Codex lessons and return cleanly to the exact turn, camera, and draft question | Hydrogen | **Todo** | Opening a Codex lesson from a live game restores exact turn, camera preset, and unsent draft on return. |

---

## `M6 (Tailscale & OSS launch)` — Deployment, Storage Upgrade, Onboarding & Extra Rulesets

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M6-1** | **Tailscale Serve deployment:** Set up WSL systemd service / Windows bridge & Tailscale Serve on `:8445` with loopback bind & identity header check (matching `letters-with-adrian` safety pattern) | Hydrogen + Neon (Checker: Sol 6.2) | **Todo** | Accessible over `https://darksteel.tailee1762.ts.net:8445/` on PC, iPad, and iPhone Max; existing `:8443`, `:8444`, `:8787`, `:9119` untouched. |
| **M6-2** | **SQLite upgrade & SGF polish:** Optional `better-sqlite3` `GameRepository` adapter preserving `gameRevision` CAS & idempotency + `.sgf` import/export polish | Hydrogen (Checker: Sol 6.2) | **Todo** | Replay migration test matches JSON revisions/results; `data/` remains gitignored. |
| **M6-3** | **OSS contributor onboarding:** Add `.env.example`, SHA256-verified `scripts/setup-katago.mjs`, quickstart checks, `CONTRIBUTING` notes, and E2E verification | Neon + Hydrogen (Checker: Sol 6.2 & Opus 5.5) | **Todo** | Fresh clone launches cleanly in Offline Demo mode, `-eigenavx2` CPU mode, CUDA mode, and with CLI harnesses. |
| **M6-4** | **Additional Go rulesets:** Extend `packages/go-core` & KataGo `RulesConfig` (`AGA`, `Japanese Territory`, `New Zealand`, `Tromp-Taylor`) behind a pre-game Settings ruleset picker | Hydrogen + Neon (Checker: Sol 6.2) | **Todo** | Supports `tax: "SEKI"`, situational superko, AGA pass-stone equivalence, & Japanese prisoner/dead-stone territory scoring verified by differential tests against KataGo without regressing v0 Chinese Area default. |

## Roster convergence follow-through

- **Done — Astra parallel draft:** three-file artifact, distinct role presets with full override, generated-dialogue directives/examples, merge proposals and checked runtime helpers.
- **Done — Converge roster:** reconciled both drafts against [user feedback and reconciliation](./roster-reconciliation.md), promoted runtime artifacts to `fellow-daoists/`, factored durable prose to [docs/fellow-daoists-roster.md](../docs/fellow-daoists-roster.md), verified via `scripts/verify-fellow-daoists.cjs`, and retired parallel drafts.
- **Todo — Immortal ensemble source review (`M4-3 (Curated roster & cultivator generator)`):** verify requested *Who Let Him Cultivate* coverage and surface voices without exposing identities or status reveals in defaults (`expansionRequests`: `who-let-him-cultivate-immortal-ensemble`).
- **Todo — Generation integration (`M4-3 (Curated roster & cultivator generator)` / `M4-4 (Atmosphere & spoiler toggles)`):** implement grounded fresh dialogue, spoiler-output checks, Classic projection, and permission-aware history replay (`filterEligibleHistory`); metadata helpers alone do not supply lore payloads.

## Spoiler policy correction — single default-off toggle

User feedback supersedes the earlier completion/allowlist design: `spoilersEnabled` is the only player permission. OFF by default; ON directly enables reminiscence guidance. Neither personal reading logs nor completion records control access. Converged runtime code (`fellow-daoists/types.ts`), shared docs ([docs/fellow-daoists-roster.md](../docs/fellow-daoists-roster.md)), and gating checks (`scripts/verify-fellow-daoists.cjs`) enforce this. See [reconciliation](./roster-reconciliation.md).
