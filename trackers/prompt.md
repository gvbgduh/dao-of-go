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

## Best Next Steps — Playable-First `M3 (3D glass board & responsive shell)` & Quota-Balanced Dispatch

Keep `:8445` (`127.0.0.1:5179`) running untouched unless requested otherwise (never touch `:8443`, `:8444`, `:8787`, or `:9119`).

### Playable-First Execution Order (Get Playing Immediately, Polish & Automate Concurrently)
Because the 3D crystal-glass goban, stones, camera flip, top-down loupe, nudge, and 2D Clarity are **already built and verified in `spikes/m1-3-3d-glass/` (`M1-3b (3D glass material & proportion rework)`)**, do **NOT** rebuild `M3` from scratch—fast-port the validated spike into `apps/web` and wire it directly to `apps/server` (`M2-5 (Backend HTTP & resumable SSE API)`):

1. **`M3-0 (Entry screen, flow setup & saved games hub)`:** Build the Sanctuary Hall landing screen in `apps/web` backed by enriched `GET /api/games` (`status: playing | scoring | won | lost | draw`, `resultLabel`, `flow`, `boardSize`, `personaId`) and `POST /api/games`:
   - **Visual Themes Aligned to the 3D Glass Board:** Dual **`Azure Dark Pavilion`** (default dark `#080b10` / `#10141b` smoked-glass + silver + azure accents) and **`Azure Light Pavilion`** (frosted porcelain/mist-azure light mode with deep ink text) appearance toggle orthogonal to Xianxia/Classic prose.
   - 3 distinct Flow portals: **Flow 1** (*Jade Slip Trial & Scriptures Pavilion* preview — zero match-form friction), **Flow 2** (*Guided Courtyard Setup* — mentor, `9×9` default, rank override / `"Please go easy"`, handicap/reverse komi, coaching freq, theme, Spoiler toggle `OFF` default, AI provider), and **Flow 3** (*Challenge Hall Arena Setup* — opponent carousel / generator, arena size & backdrop, banter-first coaching cap, theme, Spoiler toggle, AI provider/model/thinking).
   - **Saved Games / Match Ledger:** Shows started & finished matches with **Continue**, **Review**, and **Export `.sgf`**.
2. **`M3-1 (3D glossy glass goban & stones)` + `M3-4 (Turn timeline, Ask vs Place, & model switcher)` *(Playable Vertical Slice)*:**
   - Fast-port `spikes/m1-3-3d-glass/` board, chamfered bezel, crystal stones, gestures, WebGL recovery, and 2D Clarity into `apps/web` wired cleanly to `POST /api/games/:id/turns`, `/ask`, `/undo`, `/scoring`, `/settings`, `/sgf`, and `GET /api/games/:id/events` (resumable SSE w/ `Last-Event-ID`).
   - Expose separate **`Ask`** vs **`Place <coord>`**, live **`agy` / `codex` / `Offline Demo` / Ollama / BYOK** switching, persona + rank override, Classic/Spoiler toggle, and end-game Chinese Area scoring confirmation so full matches are playable end-to-end immediately.
3. **Ongoing Polish, Content & Automation (`M3-2`/`M3-3`/`M3-5` -> `M4` -> `M5` incl. `M5-2b (Scriptures Pavilion: reading, slang, history & wisdom)` -> `M6`):**
   - Layer visual backdrop switcher, opponent mood presence, and iPad/iPhone frame-time QA (`M3-2`/`M3-3`/`M3-5`).
   - Build **`M5-2b (Scriptures Pavilion: reading, slang, history & wisdom)`** (`Simple` ↔ `Comprehensive` reading guides, Chinese-character `中文` glossary + pinyin, Weiqi history, master wisdom & classic Go humor—with the situational proverb/humor pool wired into `M4-2 (Flow 3 Daoist Duel banter)`).
   - Productionize `M6 (Tailscale & OSS launch)` (automated `KataGo + Human-SL` setup script, systemd/Tailscale `:8445` integration, `better-sqlite3` optional swap).

### Quota-Balanced Multi-Model Workload Dispatch (Conserve Weekly Gemini Budget!)
- **Weekly Gemini Quota Alert:** Only ~40% weekly Gemini quota remains for >5 days! Act as a **lean orchestrator**—avoid burning Gemini output tokens on long raw boilerplate generation or multi-file ports. Actively share implementation & review burden across authenticated local CLI quotas:
  - **Use `Codex CLI` (`codex exec -m gpt-6.2-astra -C /home/gvbgduh/dao-of-go -s workspace-write ...`)** for **`Astra 6.2`**: visual UI/UX design & implementation (`M3-0 (Entry screen, flow setup & saved games hub)`, porting `spikes/m1-3-3d-glass/`, backdrops, opponent mood presence, responsive iPad/iPhone CSS).
  - **Use `Codex CLI` (`codex exec -m gpt-6.2-sol -C /home/gvbgduh/dao-of-go -s workspace-write` / `-s read-only`)** for **`Sol 6.2`**: heavy TypeScript client state/SSE/CAS/idempotency/scoring plumbing (`apps/web/src/api/`), backend/automation scripts (`M6-3 (OSS contributor onboarding)`), and strict post-edit code verification.
  - **Use `AGY CLI` (`agy -p "..." --model claude-opus-5-5-medium` or `-high`)** for **`Opus 5.5`**: critical cross-family code/architecture reviews, curating `M5-2` & `M5-2b (Scriptures Pavilion: reading, slang, history & wisdom)` bilingual EN/中文 content + proverbs/humor, and checking banter/spoiler tone quality. *(Run `agy` inside clean prompts; prefer `codex exec` for bulk TypeScript edits to offload Gemini quota most effectively.)*
  - *Keep Gemini (`Neon`/`Hydrogen`) focused on:* orchestrating steps, stitching/reviewing small diffs, running `npm run build` / `vitest` / Playwright checks, git commits/pushes, and summarizing cleanly. Remember **never use Fable**, and keep `claude` / `kimi` off (`unsubscribed`).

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
