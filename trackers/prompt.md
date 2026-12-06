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

---

## Best Next Steps (Start of Next Session)

Open your next session with `/home/gvbgduh/dao-of-go` set as the active workspace and run:

1. **`M1-3b (3D glass material & proportion rework)` *(Great First Coding Task — `Astra 6.2` Implementation + Live Tailscale Preview)*:**
   - **Visual Reference Image:** [docs/references/m1-3b-board-ref.png](../docs/references/m1-3b-board-ref.png) (canonical crystal-glass board reference).
   - **Execution & Delegation:**
     - Let **`Astra 6.2`** (`gpt-6.2-astra`, passing `docs/references/m1-3b-board-ref.png` via `codex exec -i` or a multimodal swarm worker) implement **Astra 6.2**'s concrete blueprint inside `spikes/m1-3-3d-glass/`, using **`Sol 6.2`** (`gpt-6.2-sol`) as needed for pointer-capture, WebGL context recovery, and TypeScript verification:
       - Replace overlapping rim/slab boxes with a **single indexed hollow square ring** (`10.25` outer, `9.55` field, `0.50` thick, `0.10` top / `0.06` bottom **45° chamfers** + inner lip bevel): clear refractive glass on High (`transmission=0.96, ior=1.5, roughness=0.055`, pale ice tint `#d8f0ef`, zero teal paint/emission) and env-reflection shader on mobile.
       - Single `#080b10` clearcoat playing insert with silver grid, `hoshi`, and Xianxia corner filigree composited beneath the clearcoat.
       - Ground the board on an opaque `#10141b` charcoal table with contact shadow.
       - Shrink stones to **`r=0.43 × cellStep, h=0.30 × cellStep`** with flattened foot, neutral studio lighting, and crystal edge sheen/refraction hint (no cyan rings).
       - Add **`Ask`** vs **`Place D4`** (board coordinate confirmation) separation, `65°` comparison camera, frame-time DPR scaling (`p95 <= 33 ms`), and `Sol 6.2`'s single-`pointerId` gesture capture + WebGL retry fixes.
     - **Parallel Live Preview Server & Tailscale Endpoint:** Have the coordinator run the `spikes/m1-3-3d-glass` server on `127.0.0.1:5179` (setting Vite `server.allowedHosts` / `preview.allowedHosts` so Vite 6 accepts the `.ts.net` `Host` header) and stand up the reserved Tailscale HTTPS endpoint `:8445` (`tailscale serve --bg --https=8445 http://127.0.0.1:5179`, strictly never touching `:8443`, `:8444`, `:8787`, or `:9119`) so the user can live-preview the board immediately on desktop, iPhone, and iPad.
   - Verify via `tsc --noEmit`, `vite build`, headless Chrome comparison vs [docs/references/m1-3b-board-ref.png](../docs/references/m1-3b-board-ref.png), and physical iPhone/iPad Safari check over the live `:8445` Tailscale URL.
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
