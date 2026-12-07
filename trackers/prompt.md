# Current Handoff — Ready for Fresh Session

## Project State at Handoff

**Repository:** `/home/gvbgduh/dao-of-go` (`https://github.com/gvbgduh/dao-of-go`, branch `main`)

### Completed in Phase `M0 (Foundation & design)` & `M1 (Validation & architecture spikes)`
1. **Governance & Repo Setup (`M0 (Foundation & design)` — Complete):**
   - [AGENTS.md](../AGENTS.md) & byte-identical [CLAUDE.md](../CLAUDE.md): `docs/` vs. `trackers/` separation, **Task & Decision ID Disclosure Rule**, **Commit Often**, **Latest Versions (`Node v26.13.1+`)**, **`Max-Context-First`**, default-OFF **`Spoiler Mode`**, and multi-model roles (**Neon**, **Hydrogen**, **Sol 6.2** checker, **Astra 6.2** design/visuals, selective **Carbon**, critical **Opus 5.5**, **no Fable**).
2. **Locked Stack & Rules (`M1-1 (Go rules & assessor analysis)` — Complete):**
   - **Starter Go Rules:** **Chinese Area + Positional Superko (skipping `PASS`) + Suicide Disallowed + `7.5` komi**, wrapped in `packages/go-core` (`@sabaki/go-board` + `@sabaki/sgf`) with `RulesConfig`, branded 4-way coords, and `playing -> scoring -> finished` state machine. Additional rulesets (`AGA`, `Japanese Territory`) queued in `M6-4 (Additional Go rulesets: AGA & Japanese)`.
   - **First-Class Engine:** **`KataGo + Human-SL`** (`includePolicy: true`, policy sampling for `20k`→`9d` rank play, `-cuda` on RTX 4070 / `-eigenavx2` `b10c128` CPU) + `KataGo Standard` + `Offline Demo` (**zero GNU Go runtime**).
   - **Backend Runtime (`D7 (Backend runtime: Node vs Deno)`):** Latest **Node.js (`v26.13.1`+) + TypeScript** (`tsx` / `tsc --build`), upgrading WSL Node at `M2-1 (TypeScript monorepo scaffold)`.
3. **3D Camera Mechanics Spike (`M1-3 (3D glass & camera-flip prototype)` — Complete):**
   - Built `spikes/m1-3-3d-glass/` (React 19, Vite 6, Three.js / R3F v9, Drei v10, Tailwind v4) validating **3D Angle Switcher** (`Side 3/4` default, `Low Horizon`, `Front`, `Orbit`), upright **1-tap Top-Down Surface flip** remembering `last3dAngle`, `1×`/`1.8×`/`2.6×` zoom, arrow nudge, and **2D Clarity** fallback.
4. **Full Multi-Model Review (`M1-5 (Cross-model design review)` — Complete):**
   - Synthesized isolated critiques from **Carbon**, **Opus 5.5**, **Sonnet 5.5** (`/swarm`), plus **Sol 6.2** (`gpt-6.2-sol`) & **Astra 6.2** (`gpt-6.2-astra`) via authenticated WSL `codex exec`.
   - All `Sol 6.2` engineering hardenings (`gameRevision` CAS, `includePolicy: true` sampling, CLI isolation probe, `selectedCandidateId`-only contract, pointer-capture fixes) and `Astra 6.2` visual/UX fixes (`Ask` vs `Place`, Flow 1 `9×9` capture opener, chamfered crystal bezel blueprint) are integrated into [docs/design-overview.md](../docs/design-overview.md), [trackers/status.md](./status.md), and [trackers/tasks.md](./tasks.md).
5. **Curated Roster Convergence (`M1-4 (Curated Xianxia roster)` — Complete):**
   - Converged parallel Neon & Astra drafts into [fellow-daoists/](../fellow-daoists/README.md) (`types.ts`, `index.ts`, `roster.v1.json` — 5 Flow 2 mentors incl. `rank_9d` Big Senior Sister, 12 Flow 3 core opponents, 4 reserves, 1 `source_review_required` expansion request) and factored durable specs into [docs/fellow-daoists-roster.md](../docs/fellow-daoists-roster.md).
   - Locked single default-OFF `D8 (Spoiler Mode toggle)` (`spoilersEnabled` + `filterEligibleHistory`), overridable 29-rank presets (`resolvePersonaRankOnSwitch`), LLM-generated non-binding example contracts, independent quality/event handling, and Classic-mode isolation, verified via `tsc` + `scripts/verify-fellow-daoists.cjs` (parallel drafts retired; reconciliation recorded in [trackers/roster-reconciliation.md](./roster-reconciliation.md)).
6. **3D Crystal-Glass Rework & iPad/iPhone Polish (`M1-3b (3D glass material & proportion rework)` — Complete):**
   - `Astra 6.2` & `Sol 6.2` (`f3ae981`, `8c32a0c`, `f3a9882`) delivered the indexed chamfered crystal bezel, `#080b10` clearcoat insert with silver grid/`hoshi`/Xianxia corner scrolls, `r=0.43, h=0.30 × cellStep` crystal stones, single-`pointerId` passive observation, analytic picking, bounds/superko validation, and `Retry 3D` recovery.
   - Iterated through live iPad & iPhone testing (`9c311a5`, `59b63e8`, `bbc4ff0`, `1cc41ea`, `802f456`): `Orbit` default + always-movable views + collapsed `View` popover (`Orbit` icon), pan/pinch-zoom `Top-Down` & `2D Clarity`, auto-collapsing 4.5s toast + two-party history drawer, always-on `← ↑ ↓ →` arrows + inline `Reset` (demo board reset), unified **`Send` / `Place <coord>`**, `GPU: High` default, bezel-only `transmission=0.96` + single-pass Fresnel crystal stones (fixing iPhone `19×19` 3D), Retina `dpr={[1, 2]}` hysteresis, crisp 3D `<Stars />`, and 360° visible backdrops.
   - Real-device verified on iPhone (`46 FPS · p95 27.0 ms`) and iPad `19×19` (`39 FPS · p95 31.0 ms`), plus `tsc --noEmit`, `vite build`, headless Chromium (`0` errors, `0` overflow), and Windows Chrome D3D11 hardware-GPU (`240 FPS · p95 4.3 ms`). Added the 3D crystal-glass PWA / *Add to Home Screen* icon set (`assets/icons/` + `spikes/m1-3-3d-glass/public/`) and real `GPU: High` screenshots (`docs/screenshots/`) to [README.md](../README.md). User signed off on both `M1-3b (3D glass material & proportion rework)` UI and `M1-4 (Curated Xianxia roster)` characters; the `127.0.0.1:5179` / `:8445` preview stays running for now per user request (`tailscale serve --https=8445 off` stops it anytime; `:8443`, `:8444`, `:8787`, `:9119` untouched).

7. **CLI Harnesses & Context Strategy (`M1-2 (CLI harnesses & context strategy)` — Complete; closes `M1 (Validation & architecture spikes)`):**
   - Built and verified `spikes/m1-2-cli-harness/` (`7/7` tests) and locked `D3 (AI session vs context replay)` in [docs/design-overview.md](../docs/design-overview.md).
   - Validated fail-closed isolation probing (`codex` `0.174.0` passed with `0` `cwd` files and strict schema; `claude` `2.1.201` `auth_required`; `kimi` `0.27.0` fail-closed due to `argv` `-p` + missing tool/FS isolation flags; `agy`/`pi` `not_installed`), separated `empty-cwd` vs `TMPDIR` vs `control` dirs, stdin-closed prompting, `O_NOFOLLOW` bounded file reads, detached process-group reaping, `filterTurnsBySpoilers` full-turn drop, and deterministic `Max-Context-First` overflow compaction after resolving all `Sol 6.2` review findings.

### Completed in Phase `M2 (Core engine plumbing)` (Closed & Verified `2026-12-07`)
1. **`M2-1 (TypeScript monorepo scaffold)` — Done:** WSL Node upgraded to `v26.14.0` (`npm 11.21.3`); workspaces `fellow-daoists`, `packages/shared`, `packages/go-core`, `apps/server`, and `apps/web` building and typechecking cleanly (`tsc --build`, `erasableSyntaxOnly: true`).
2. **`M2-2 (Deterministic Go core & KataGo)` — Done (`Sol 6.2` checked):** `packages/go-core` (`@sabaki/go-board` browser root, `./sgf` Node subpath, `./katago` dual-model `KataGoSupervisor` + `OfflineDemoEngineAdapter`) verified with differential fuzzing vs `online-go/goban` across `9×9`, `13×13`, and `19×19`.
3. **`M2-3 (Local JSON GameRepository)` — Done (`Sol 6.2` checked):** Atomic `O_CREAT|O_EXCL` + `fsync` + `rename` + dir-`fsync` persistence under `.gitignore`d `data/games/` with `gameRevision` CAS, `attemptId` worker fencing, `requestId` idempotency, checkpoint undo, and SGF export.
4. **`M2-4 (Pluggable CLI-first AI orchestrator)` — Done (`Sol 6.2` & `Astra 6.2` checked; `Opus 5.5` deferred — `claude` unsubscribed):** Isolation-probed CLI runner/registry with live-verified **`agy` (`1.5.25`, `stream-json` + `--sandbox` + deny-all `--settings` + `--effort`)** and **`codex` (`0.174.0`)** (`claude`/`kimi`/`pi` optional/parked), strict duplicate-key & `required`-key `selectedCandidateId` validator, `Max-Context-First` compaction, Ollama (`num_ctx`) & HTTPS/no-redirect BYOK REST providers, and `fellow-daoists/` Classic/Spoiler-OFF lore gating.
5. **`M2-5 (Backend HTTP & resumable SSE API)` — Done (`Sol 6.2` checked):** Loopback HTTP + SSE server (`127.0.0.1:8788`, optional `Tailscale-User-Login` allowlist, reserved-port protection), move-first staged turn execution, separate zero-move `Ask` endpoint, enriched `GET /api/games` (`GameListSummary` status/won/lost/margin/flow/rank), CAS `409` snapshots, scoring (`propose`, connected-group `set_dead`, `dispute`, `finalize`), live persona/rank/provider/Classic/Spoiler switching, and pre-persisted `Last-Event-ID` resumable SSE (`10/10` Vitest files, `23/23` tests passing; `apps/web` Vite build + `verify:roster` + `127.0.0.1:5179` HTTP `200` untouched).

---

### Completed in Phase `M3 (3D glass board & responsive shell)` — Playable Vertical Slice (`2026-12-07`)
1. **`M3-0 (Entry screen, flow setup & saved games hub)` — Done (`Astra 6.2`, `Opus 5.5`, `Sol 6.2`):**
   - Built Sanctuary Hall in `apps/web/src/components/` (`EntryHub.tsx`, `Flow1PreviewPanel.tsx`, `Flow2TutorSetup.tsx`, `Flow3DuelSetup.tsx`, `SavedGamesLedger.tsx`) styled in switchable **`Azure Dark Pavilion`** (default) and **`Azure Light Pavilion`** themes (`apps/web/src/styles/theme.css`).
   - Wired shared browser-safe API DTOs (`packages/shared/src/types.ts`), `GET /api/roster?theme=xianxia|classic&spoilers=true|false`, `GET /api/games` (`Won · B+…` / `Lost · W+…` / `Playing` / `Scoring` -> `Continue` / `Review` / `Export .sgf`), `POST /api/games`, and `Probe CLIs` (`agy` & `codex` `passed`; `claude` & `kimi` fail-closed/disabled; `D8 (Spoiler Mode toggle)` OFF by default).
2. **`M3-1 (3D glossy glass goban & stones)` & `M3-4 (Turn timeline, Ask vs Place, & model switcher)` — Done (`Astra 6.2`, `Opus 5.5`, `Sol 6.2` audit & fixes):**
   - Fast-ported `spikes/m1-3-3d-glass/` into `apps/web/src/components/board/` (`GlassGobanScene.tsx`, `ClarityBoard2D.tsx`, `crystalSurfaces.ts`, `boardTypes.ts`) with dead-stone & coaching-highlight overlays, wired via `apps/web/src/api/{client,sse}.ts`, `go/boardState.ts`, and `hooks/useGameController.ts`.
   - Built `MatchView.tsx`, `TurnTimelinePanel.tsx` (`(gameRevision, branch, turnNumber)`-keyed stream + move scrubbing), `ScoringOverlay.tsx` (Chinese Area dead-group proposal/tap/dispute/finalize), and `MatchSettingsDrawer.tsx` (live provider/model/thinking, persona + rank-override retention, engine, coaching, Classic/Xianxia, and default-OFF `D8 (Spoiler Mode toggle)`).
   - **Verified & Live (`:8445` Switched to Full-Stack App):** `11/11` Vitest test files (`62/62` tests incl. `29/29` web unit tests & `13/13` server HTTP/SSE tests), `npm run verify:roster`, `@dao-of-go/web` Vite build, and headless Chromium Playwright E2E across `1440×900`, `820×1180`, and `430×932` (`0` console/page errors, `0` horizontal overflow). Switched `127.0.0.1:5179` (`https://darksteel.tailee1762.ts.net:8445/`) from the `M1-3b (3D glass material & proportion rework)` spike over to the live playable `apps/web` (`vite preview` on `127.0.0.1:5179`) proxying `/api` to `apps/server` (`127.0.0.1:8788`, `DAO_OF_GO_DATA_DIR=data/games/`); verified `200` on `/`, `/api/health`, `/api/providers`, `/api/roster`, `/api/games`, `/apple-touch-icon.png`, and `/manifest.webmanifest` over both loopback and Tailscale HTTPS (`:8443`, `:8444`, `:8787`, `:9119` untouched).

---

## Best Next Steps — Remaining `M3 (3D glass board & responsive shell)` through `M6 (Tailscale & OSS launch)` Work

- **Live Preview Note:** `https://darksteel.tailee1762.ts.net:8445/` currently points to `apps/web` (`127.0.0.1:5179`) + `apps/server` (`127.0.0.1:8788`). When modifying server or web code in the next session, rebuild (`npm run build && npm --workspace=@dao-of-go/web run build`) and restart those two processes cleanly until `M6-1 (Tailscale Serve deployment)` sets up a systemd user service. Never touch `:8443`, `:8444`, `:8787`, or `:9119`.
- **WSL Project Workspace Tip:** Remember that mobile file previews require the user to open/attach `\\wsl.localhost\Ubuntu-24.04\home\gvbgduh\dao-of-go` as the active project workspace in Antigravity.

1. **Finish `M3 (3D glass board & responsive shell)` Polish + Deferred `Opus 5.5` Cross-Family Check:**
   - Run the deferred `Opus 5.5` (`agy --model claude-opus-5-5-medium`) read-only critique on `apps/web/src/` (`M3-0 (Entry screen, flow setup & saved games hub)`, `M3-1 (3D glossy glass goban & stones)`, `M3-4 (Turn timeline, Ask vs Place, & model switcher)`) and evaluate/resolve valid findings alongside the remaining `Sol 6.2` Low items (e.g. aligning Top-Down vs `2D Clarity` pan/zoom limits).
   - Complete `M3-2 (Selectable backdrops & opponent presence)` (backdrop polish & mood presence refinement), `M3-3 (Camera presets, Top-Down flip & 2D Clarity)` (unified pan/zoom bounds + mobile keyboard nudge clearance), and `M3-5 (Responsive polish & mobile frame-time QA)` (physical iPad/iPhone `p95 <= 33 ms` verification on `19×19`).
2. **Build `M4 (Flow 2 Tutor & Flow 3 Duel)` & `M5 (Flow 1 Interactive Codex & polish)`:**
   - Wire `M4-1 (Flow 2 Guided Cultivation tutor)` visual liberty/atari/error highlights & prevention tips, `M4-2 (Flow 3 Daoist Duel banter)` turn-quality-aware banter + optional proverb/humor hooks + postgame bookmarking, `M4-3 (Curated roster & cultivator generator)` (plus `who-let-him-cultivate-immortal-ensemble` source review), and `M4-4 (Atmosphere & spoiler toggles)` runtime leakage tests.
   - Build full `M5-1 (Interactive curriculum engine)`, `M5-2 (Rules, tactics & strategy lessons)`, **`M5-2b (Scriptures Pavilion: reading, slang, history & wisdom)`** (`Simple` ↔ `Comprehensive`, `中文` glossary + pinyin, Weiqi history, master wisdom & situational humor pool), and `M5-3 (Lossless Codex ↔ Live Game deep links)`.
3. **Productionize `M6 (Tailscale & OSS launch)`:**
   - Automated SHA256-verified `KataGo + Human-SL` setup script (`M6-3 (OSS contributor onboarding)`), systemd + Tailscale Serve `:8445` deployment w/ `Tailscale-User-Login` allowlist (`M6-1 (Tailscale Serve deployment)`), optional `better-sqlite3` adapter (`M6-2 (SQLite upgrade & SGF polish)`), and `M6-4 (Additional Go rulesets: AGA & Japanese)`.

### Multi-Model Workload Dispatch (Preserve Gemini Quota)
- **Use `Codex CLI` (`codex exec -m gpt-6.2-astra` / `gpt-6.2-sol`)** and **`AGY CLI` (`agy -p ... --model claude-opus-5-5-medium`)** in parallel on disjoint files via typed prop contracts (`entryTypes.ts` / `matchTypes.ts`) so Gemini (`Neon`) stays a lean orchestrator running builds, tests, Playwright checks, and git checkpoints. Always keep `claude` / `kimi` disabled (`unsubscribed`) and never use `Fable`.

---

## Non-Negotiable Watch-Outs

- **Task & Decision ID Disclosure Rule:** NEVER emit bare IDs like `M1-3` or `D4` in prose, headings, commits, or replies—always include a short parenthetical disclosure (`M1-3b (3D glass material & proportion rework)`).
- **Commit Often & Keep Workspace Clean:** Small, verified, logical commits pushed to `origin/main` ([AGENTS.md](../AGENTS.md)).
- **Latest Versions & `Max-Context-First`:** Target Node `v26.13.1+` and latest stable deps; feed full verbatim banter + turn annotations unless hitting hard window limits.
- **Model Governance:** **Sol 6.2** (`gpt-6.2-sol`) implementation checker; **Astra 6.2** (`gpt-6.2-astra`) design/architecture/visuals; **Carbon** selective oracle; **Opus 5.5** critical cross-family review (never blindly agree); **Neon** orchestrator/implementer; **Hydrogen** bulk worker; **never use Fable**.
- **Spoiler Mode OFF by Default (`D8 (Spoiler Mode toggle)`):** Keep default docs, bios, and prompts 100% spoiler-free; gate reminiscence lore strictly behind Settings.
- **Docs vs. Trackers & Sync:** Durable specs in `docs/`, living trackers in `trackers/`, `AGENTS.md === CLAUDE.md` (`cmp -s`), `.gitignore`d `data/` on WSL `ext4`.
- **Tailscale Safety:** Never touch `:8443`, `:8444`, `:8787`, or `:9119`; reserve `:8445` for `dao-of-go` in `M6 (Tailscale & OSS launch)`.

## Roster Convergence & Downstream Handoff (`M1-4 (Curated Xianxia roster)` Complete)

Converged runtime artifacts live in [fellow-daoists/README.md](../fellow-daoists/README.md) (`types.ts`, `index.ts`, `roster.v1.json`) and durable specs live in [docs/fellow-daoists-roster.md](../docs/fellow-daoists-roster.md) (5 mentors, 12 core opponents, 4 reserves; parallel drafts retired). When wiring `M4-3 (Curated roster & cultivator generator)` and `M4-4 (Atmosphere & spoiler toggles)`:
- Treat `examplesAreNonBinding: true` examples as cadence demos for fresh LLM generation, not canned speech.
- Retain explicit `Human-SL` rank overrides across persona switches via `resolvePersonaRankOnSwitch`, and surface `"Please go easy on <name>"` framing via `buildRankOverrideFraming` when dialing a stronger persona down.
- Enforce the single default-OFF `D8 (Spoiler Mode toggle)` (`spoilersEnabled`) via `selectReminiscenceDirective` and `filterEligibleHistory`, plus runtime lore-claim leakage checks.
- Source-review `who-let-him-cultivate-immortal-ensemble` (`status: source_review_required`) before adding further immortal ensemble personas.
