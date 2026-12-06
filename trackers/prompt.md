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

---

## Best Next Steps (Start of Next Session)

Open the next session with `/home/gvbgduh/dao-of-go` set as the active workspace, read [AGENTS.md](../AGENTS.md), [trackers/status.md](./status.md), and [trackers/tasks.md](./tasks.md), leave the live `:8445` preview running (or stop it only if switching ports cleanly), and execute in order:

1. **Finish `M1-2 (CLI harnesses & context strategy)` (completes `M1 (Validation & architecture spikes)`):**
   - Run `Sol 6.2`'s uniform isolation probe across available local CLIs (`codex`, `claude`, `agy`, `kimi`, and optional `pi`): empty temp dir, restricted FS/proc, minimal env, disabled tools/MCPs/settings, structured `selectedCandidateId`-only JSON output, and cold-start/timeout measurements.
   - Prototype deterministic `Max-Context-First` window budgeting and overflow compaction, lock findings under `D3 (AI session vs context replay)` in [docs/design-overview.md](../docs/design-overview.md), mark `M1-2 (CLI harnesses & context strategy)` and `M1 (Validation & architecture spikes)` complete, and get a **`Sol 6.2`** check before committing.
2. **Start `M2 (Core engine plumbing)` (`M2-1 (TypeScript monorepo scaffold)` -> `M2-5 (Backend HTTP & resumable SSE API)`):**
   - **`M2-1 (TypeScript monorepo scaffold)`:** Upgrade WSL Node to **`v26.13.1`+** (`D7 (Backend runtime: Node vs Deno)`), initialize `apps/web`, `apps/server`, `packages/shared`, and `packages/go-core` (`tsx`, `tsc --build`, `erasableSyntaxOnly`, latest stable deps).
   - **`M2-2 (Deterministic Go core & KataGo)`:** Build `packages/go-core` (`@sabaki/go-board` + `@sabaki/sgf`, bounds checks, PSK skipping `PASS`, full retained move prefix + `RulesConfig`, branded 4-way coords + pass policy slot, `playing -> scoring -> finished` Chinese Area scoring, differential fuzz tests vs `online-go/goban`) + dual-model `KataGo + Human-SL` supervisor (`includePolicy: true`, `{daemonGeneration, queryId, turnNumber}`, history-keyed ponder cache, `terminate` ack + late `noResults`, `Offline Demo` fallback), checked by **`Sol 6.2`**.
   - **`M2-3 (Local JSON GameRepository)` -> `M2-5 (Backend HTTP & resumable SSE API)`:** Implement `gameRevision` + `requestId` CAS JSON storage under `.gitignore`d `data/games/` + `.sgf` export, the isolation-probed AI orchestrator + curated `fellow-daoists/` prompt adapter, and resumable HTTP/SSE endpoints (`GET /games/:id/snapshot` + `Ask` endpoint), verified by **`Sol 6.2`** and isolated **`Opus 5.5`**.
3. **Downstream `M3 (3D glass board & responsive shell)` note:** Port the signed-off `spikes/m1-3-3d-glass/` crystal-glass scene, single-pass stones, mobile/desktop UX controls, and `assets/icons/` PWA icon set directly into `apps/web` once `M2 (Core engine plumbing)` APIs are live.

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
