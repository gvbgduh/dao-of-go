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
6. **3D Crystal-Glass Rework & Live Preview (`M1-3b (3D glass material & proportion rework)` — In Progress, awaiting physical iOS sign-off):**
   - `Astra 6.2` (`f3ae981`, `f3a9882`) implemented the chamfered hollow crystal bezel (`10.25` outer / `9.55` opening / `0.50` thick / 45° chamfers), `#080b10` clearcoat field with embedded silver grid/`hoshi`/Xianxia corner scrolls, `r=0.43, h=0.30 × cellStep` crystal stones over a `#10141b` charcoal table, `65° Compare` camera, `Ask` vs `Place <coord>`, reduced-motion freeze, and rolling `p95` DPR scaling.
   - `Sol 6.2` (`8c32a0c`) hardened single-`pointerId` capture + multitouch/Orbit abort, analytic `BOARD_PLANE` re-picking, bounds/superko validation + preset resets, `webglcontextlost`/`webglcontextrestored` cleanup + **Retry 3D**, and outward bezel normals.
   - Configured Vite `allowedHosts` (`cb09191`), launched Vite on `127.0.0.1:5179`, and exposed Tailscale Serve `:8445` (`:8443`, `:8444`, `:8787`, `:9119` untouched). Verified `tsc --noEmit`, `vite build`, and headless SwiftShader Chromium (`1440×900` & `430×932`) with `0` console errors and `0` horizontal overflow.

---

## Best Next Steps (Start of Next Session)

Open your next session with `/home/gvbgduh/dao-of-go` set as the active workspace and run:

1. **Finish `M1-3b (3D glass material & proportion rework)` Sign-Off:**
   - Incorporate any visual/touch feedback from the physical iPhone/iPad Safari inspection over `https://darksteel.tailee1762.ts.net:8445` (check hardware `19×19` `p95 <= 33 ms`, touch gestures, and whether `GPU: Mobile`'s non-transmissive bezel shader should be darkened toward `GPU: High`'s clear crystal tone). Once satisfied, mark `M1-3b (3D glass material & proportion rework)` `Done` in [trackers/tasks.md](./tasks.md) and turn off the temporary spike preview (`tailscale serve --https=8445 off`) if desired until `M6-1 (Tailscale Serve deployment)`.
2. **`M1-2 (CLI harnesses & context strategy)`:**
   - Probe `codex` (already logged in), `claude` (log in at PC), `agy`, `kimi`, and optional `pi` with `Sol 6.2`'s uniform isolation probe, test `Max-Context-First` window budgeting, and finalize `D3 (AI session vs context replay)`.
3. **Transition to `M2 (Core engine plumbing)`:**
   - Upgrade WSL Node to **`v26.13.1`+** (`M2-1 (TypeScript monorepo scaffold)`), build `packages/go-core` + `KataGo + Human-SL` supervisor (`M2-2 (Deterministic Go core & KataGo)`), `gameRevision`-safe JSON `GameRepository` (`M2-3 (Local JSON GameRepository)`), sandboxed AI orchestrator (`M2-4 (Pluggable CLI-first AI orchestrator)`), and resumable SSE API (`M2-5 (Backend HTTP & resumable SSE API)`), checked by **`Sol 6.2`**.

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
