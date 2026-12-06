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
| **M1-1** | **Go rules & assessor analysis:** Evaluate JS/TS rules libraries, Go engines, and Node.js `v26+` TS vs. Deno pros/cons; lock first-class `KataGo + Human-SL` & `packages/go-core` specs | Hydrogen + Neon (Review: Carbon, Opus 5.5, Sonnet 5.5) | **Done** | Locked in [docs/m1-1-go-stack-analysis.md](../docs/m1-1-go-stack-analysis.md) & [docs/design-overview.md](../docs/design-overview.md): `@sabaki/*` wrapped in `packages/go-core`, first-class `KataGo + Human-SL` / `KataGo Standard` / `Offline Demo` (no runtime GNU Go), Chinese area scoring v0, latest `Node v26.13.1+`. |
| **M1-2** | **CLI harnesses & context strategy:** Probe `claude`, `codex`, `agy`, `kimi`, and optional `pi` invocation modes with empty-`/tmp` zero-tool sandboxing; test Max-Context-First prompt packet & optional disposable session cache | Hydrogen + Neon (Checker: Sol 6.2) | **Todo** | Verified sandboxed CLI flags, structured JSON reliability, mid-game model switching behavior, and final session caching policy under `D3 (AI session vs context replay)` in [trackers/status.md](./status.md). |
| **M1-3** | **3D glass & camera-flip prototype:** Crystal-teal beveled glass board, piano-black core, cloud-scroll corners, `InstancedMesh` clearcoat stones + under-stone reflections, **3D Angle Switcher (`Side 3/4`, `Low Horizon`, `Front`, `Orbit`)**, Top-Down flip + zoom + nudge, & 2D Clarity | Neon (Review: Astra 6.2 queued at PC) | **Done** | Refined spike built & verified in headless Chrome across `1440×900` (`Side 3/4`, `Low Horizon`, upright `19×19` Top-Down) and `430×932` iPhone Max (`1.8×` zoom, 0 console errors, 0 overflow). (`D4 (3D rendering stack)` validated.) |
| **M1-3b** | **3D glass material & proportion rework:** Redo the 3D glass aesthetic (giving **Astra 6.2** a direct shot)—make the board look/feel genuinely like real clear & dark glossy glass (fixing matte-vs-gloss contrast), replace the opaque/painted teal rim with true clear/refractive beveled glass edges, tighten stone proportions (slightly smaller than current `0.475` radius), and refine crystal stone reflections | Astra 6.2 + Neon | **Todo** | Passes visual inspection against `ref_board` clarity: unmistakable clear beveled glass rim, deep glossy dark glass interior, refined smaller-proportioned crystal stones, preserving mobile `60fps`/2D Clarity ergonomics. |
| **M1-4** | **Curated Xianxia roster:** Expand curated Flow 2 mentors & Flow 3 novel-inspired/original opponents with spoiler-free default bios, tone rules, turn-quality reaction hooks, and opt-in Spoiler Mode packs | Neon (Review: Astra 6.2 / Opus 5.5) | **In Progress** | Draft 1 staged in `fellow-daoists/drafts/neon/` (`README.md`, `types.ts`, `roster.v1.json`) following [fellow-daoists/README.md](../fellow-daoists/README.md); Draft 2 now staged in `fellow-daoists/drafts/astra/`, with validated types/data and user feedback captured in [roster reconciliation](./roster-reconciliation.md). Both drafts ready for comparison; final convergence, immortal-ensemble source review and durable-doc factoring remain open. |
| **M1-5** | **Cross-model design review:** High-level `/swarm` pass (`Carbon`, `Opus 5.5`, `Sonnet 5.5`) logged; run targeted mid/low-level **`Sol 6.2` & `Astra 6.2`** review once back at PC | Carbon / Opus 5.5 / Astra 6.2 / Sol 6.2 | **In Progress** | High-level findings & adjudications logged in [trackers/status.md](./status.md) & [docs/m1-1-go-stack-analysis.md](../docs/m1-1-go-stack-analysis.md); pending mid/low-level `Sol 6.2` & `Astra 6.2` review when back at PC. |

---

## `M2 (Core engine plumbing)` — Deterministic Go Core, `KataGo + Human-SL` & CLI AI

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M2-1** | **TypeScript monorepo scaffold:** Upgrade WSL Node to **`v26.13.1`+**; initialize `apps/web`, `apps/server`, `packages/shared`, `packages/go-core` with latest stable packages (`tsx`, `tsc --build`, `erasableSyntaxOnly`) | Hydrogen | **Todo** | Node `v26.13.1+` active in WSL; clean workspace build, typecheck, and test runner passing. |
| **M2-2** | **Deterministic Go core & `KataGo + Human-SL`:** Implement `packages/go-core` (`RulesConfig`, PSK skipping `PASS`, branded 4-way coords, Chinese scoring v0, differential fuzz tests vs `online-go/goban`) + dual-model KataGo supervisor (`-cuda` RTX 4070 / `-eigenavx2` `b10c128`, `reportAnalysisWinratesAs = BLACK`, speculative pondering, `Offline Demo` fallback) | Hydrogen + Neon (Checker: Sol 6.2) | **Todo** | Unit & fuzz tests pass on `9×9`, `13×13`, `19×19`; KataGo supervisor passes stress/timeout/cancel/deadlock checks and exposes full `Human-SL` + standard telemetry. |
| **M2-3** | **Local JSON `GameRepository`:** Implement atomic temp-rename JSON persistence on WSL `ext4` (`data/games/`) with per-`gameId` write mutex, undo/takeback state recompute, & `.sgf` export | Hydrogen (Checker: Sol 6.2) | **Todo** | Saves/loads moves, `TurnAssessment` snapshots, player messages, and AI replies safely across concurrent requests; `data/` verified gitignored. |
| **M2-4** | **Pluggable CLI-first AI orchestrator:** Implement sandboxed (`empty /tmp cwd`, tools/MCP disabled) `claude`, `codex`, `agy`, `kimi`, optional `pi` adapters + open-harness registry + Ollama / Demo fallback / BYOK REST using **Max-Context-First** prompt packets | Neon + Hydrogen (Checker: Sol 6.2 & Opus 5.5) | **Todo** | Swaps provider/model/thinking mid-game; streams narration immediately after engine move lands; zero prompt-injection tool surface. |
| **M2-5** | **Backend HTTP & resumable SSE API:** Build server endpoints (`GET /games/:id/turns/:n`, optimistic `expectedMoveNumber` concurrency, pre-game engine/rank selector) | Hydrogen (Checker: Sol 6.2) | **Todo** | Full turn cycle & Safari-backgrounding resume verified via automated API tests. |

---

## `M3 (3D glass board & responsive shell)` — Visuals, Camera & Cross-Device UX

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M3-1** | **3D glossy glass goban & stones:** Port & refine validated `spikes/m1-3-3d-glass/` into production (`InstancedMesh` opaque clearcoat stones, angled `<Lightformer>`s, `webglcontextlost`, `9×9`, `13×13`, `19×19`) | Neon (Review: Astra 6.2) | **Todo** | Crisp glass reflections & rim contrast; smooth board-size switching without Safari thermal throttling. |
| **M3-2** | **Selectable backdrops & opponent presence:** Implement Starry Sky, Dark Void, Nine Serenities Abyss, Jade Pavilion, Obsidian Zen & mood-reactive opponent presence | Neon (Review: Astra 6.2) | **Todo** | Opponent silhouette/spirit presence reacts visibly to mood states; backdrops switch live without reload. |
| **M3-3** | **Camera presets, Top-Down flip & 2D Clarity:** Implement camera presets, 1-tap Top-Down Surface flip, Auto-Flip-Back toggle, analytic raycast, zoom (`1×`/`1.8×`/`2.6×` + loupe/nudge) for `19×19`, ghost-stone confirm, & optional 2D Clarity mode | Neon (Review: Astra 6.2) | **Todo** | Accurate placement on `19×19` tested via pointer and touch emulation on iPhone Max & iPad dimensions. |
| **M3-4** | **Chat stream & turn message bubble:** Build dialogue stream, turn-finishing input bubble, and live provider/model/thinking-level selector | Hydrogen + Neon | **Todo** | Smooth UX to attach thoughts/questions/callbacks/jokes with a move and switch models mid-game. |
| **M3-5** | **Responsive polish & adaptive GPU tiers:** Tune layout, `dvh` sizing, & shader quality across Desktop (`>=1280px`), iPad, and iPhone Max (`~430px`) | Neon (Checker: Sol 6.2) | **Todo** | Verified layout & smooth frame rate across Desktop, iPad, and iPhone Max. |

---

## `M4 (Flow 2 Tutor & Flow 3 Duel)` — Coaching, Banter & Settings Toggles

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M4-1** | **Flow 2 Guided Cultivation tutor:** Implement interactive mentor mode (visual board error highlights, better-move markers, prevention tips, mid-game Q&A, Flow 2 takebacks, beginner handicap/reverse komi, mentor roles) | Neon (Review: Astra 6.2 & Opus 5.5) | **Todo** | Mentor catches blunders/atari, highlights glass coordinates, explains prevention, handles takebacks cleanly, and answers move-attached questions. |
| **M4-2** | **Flow 3 Daoist Duel banter:** Implement turn-quality-aware banter, mood transitions, full-history callbacks, and storytelling loop | Neon | **Todo** | Opponent commentary tone reacts measurably to `TurnAssessment` (`scoreLoss` + `humanPolicy`) and recalls earlier turns accurately. |
| **M4-3** | **Curated roster & cultivator generator:** Implement curated opponents + procedural cultivator generator wired to `Human-SL` strength profiles | Hydrogen + Neon | **Todo** | Users can pick curated characters or roll fresh cultivators with distinct voice, quirks, and play rank. |
| **M4-4** | **Atmosphere & spoiler toggles:** Implement first-class **Xianxia / Classic** toggle + **Settings → Spoiler / Novel Lore Toggle** (**OFF by default**, opt-in per book/global) | Hydrogen (Checker: Sol 6.2) | **Todo** | Classic mode removes cultivation lore cleanly; Spoiler Mode defaults OFF with zero leaks and cleanly unlocks opt-in reminiscence callbacks when enabled. |

---

## `M5 (Flow 1 Interactive Codex & polish)` — Visual Lessons & Polish

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M5-1** | **Interactive curriculum engine:** Support `9×9`, `13×13`, `19×19` and single shared WebGL canvas (`drei View`) / SVG illustrative mini-boards for safe interactive exploration | Neon + Hydrogen (Checker: Sol 6.2) | **Todo** | Learners can tap, make mistakes safely, reset, and see instant visual feedback without hitting iOS WebGL context limits. |
| **M5-2** | **Rules, tactics & strategy lessons:** Author visual lessons (Foundation Rules, Basic Tactics/Shapes, Strategic Concepts) in dual Xianxia + Classic copy | Neon (Review: Astra 6.2) | **Todo** | Covers liberties, capture, ko, two eyes, ladders, nets, snapbacks, cuts/connections, corners-sides-center, and Chinese area scoring. |
| **M5-3** | **Codex ↔ Tutor deep links:** Connect Flow 2 tutor coaching tips directly to relevant Flow 1 Codex lessons | Hydrogen | **Todo** | Players can open relevant Codex concepts directly from Flow 2 coaching cards. |

---

## `M6 (Tailscale & OSS launch)` — Deployment, Storage Upgrade & Onboarding

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M6-1** | **Tailscale Serve deployment:** Set up WSL systemd service / Windows bridge & Tailscale Serve on `:8445` with loopback bind & identity header check (matching `letters-with-adrian` safety pattern) | Hydrogen + Neon (Checker: Sol 6.2) | **Todo** | Accessible over `https://darksteel.tailee1762.ts.net:8445/` on PC, iPad, and iPhone Max; existing `:8443`, `:8444`, `:8787`, `:9119` untouched. |
| **M6-2** | **SQLite upgrade & SGF polish:** Optional `better-sqlite3` `GameRepository` adapter + `.sgf` import/export polish | Hydrogen (Checker: Sol 6.2) | **Todo** | Clean migration/adapter keeping `data/` gitignored. |
| **M6-3** | **OSS contributor onboarding:** Add `.env.example`, SHA256-verified `scripts/setup-katago.mjs`, quickstart checks, `CONTRIBUTING` notes, and E2E verification | Neon + Hydrogen (Checker: Sol 6.2 & Opus 5.5) | **Todo** | Fresh clone launches cleanly in Offline Demo mode, `-eigenavx2` CPU mode, CUDA mode, and with CLI harnesses. |
| **M6-4** | **Additional Go rulesets:** Extend `packages/go-core` & KataGo `RulesConfig` (`AGA`, `Japanese Territory`, `New Zealand`, `Tromp-Taylor`) behind a pre-game Settings ruleset picker | Hydrogen + Neon (Checker: Sol 6.2) | **Todo** | Supports `tax: "SEKI"`, situational superko, AGA pass-stone equivalence, & Japanese prisoner/dead-stone territory scoring verified by differential tests against KataGo without regressing v0 Chinese Area default. |

## Roster convergence follow-through

- **Done — Astra parallel draft:** three-file artifact, distinct role presets with full override, generated-dialogue directives/examples, merge proposals and checked runtime helpers.
- **Todo — Converge roster:** evaluate both drafts against [user feedback and reconciliation](./roster-reconciliation.md); decide core/reserve entries and final IDs.
- **Todo — Immortal ensemble source review:** verify requested Who Let Him Cultivate coverage and surface voices without exposing identities or status reveals in defaults.
- **Todo — Generation integration:** implement grounded fresh dialogue, spoiler-output checks, Classic projection, and permission-aware history replay; metadata helpers alone do not supply lore payloads.

## Spoiler policy correction — single default-off toggle

User feedback supersedes the earlier completion/allowlist design: `spoilersEnabled` is the only player permission. OFF by default; ON directly enables reminiscence guidance. Neither personal reading logs nor completion records control access. Both parallel drafts, shared docs and gating checks now reflect this. See [reconciliation](./roster-reconciliation.md). Final roster convergence remains pending.
