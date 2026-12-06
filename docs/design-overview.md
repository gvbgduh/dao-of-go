# Dao of Go — Technical Design & Architecture Overview

> **Document Role:** Locked system architecture, latest Node.js (`v26.13.1`+) TypeScript backend, 3D glass frontend, deterministic Go rules (`packages/go-core`), first-class `KataGo + Human-SL` engine/assessor integration, Max-Context-First CLI-first AI orchestration, persistence schema, and Tailscale blueprint. See [m1-1-go-stack-analysis.md](./m1-1-go-stack-analysis.md) for the `M1-1 (Go rules & assessor analysis)` pros/cons & `M1-5 (Cross-model design review)` resolution record.

---

## 1. Architecture Summary

**Dao of Go** strictly separates deterministic Go correctness/strength from LLM narrative creativity:

```text
+-----------------------------------------------------------------------+
|  Browser Client (Desktop / Laptop / iPad / iPhone Max)                |
|  React 19 + TypeScript + Vite 6 + Tailwind v4 + Three.js (R3F v9)     |
|  - Chamfered Crystal Glass Bezel + Clearcoat Obsidian Field & Stones  |
|  - 3D Angle Switcher + 1-Tap Top-Down Flip + Ask-vs-Place Controls    |
|  - Flow 1 Codex / Flow 2 Tutor Overlays / Flow 3 Duel Banter UI       |
+-----------------------------------+-----------------------------------+
                                    | HTTP / Resumable SSE (Tailscale HTTPS)
+-----------------------------------v-----------------------------------+
|  Local Backend Server (WSL Ubuntu-24.04, Latest Node.js v26.13.1+ TS) |
|                                                                       |
|  +-----------------------------+   +-------------------------------+  |
|  | Deterministic Go & Engine   |   | Pluggable AI Orchestrator     |  |
|  | - packages/go-core          |   | - CLI-First (private temp dir,|  |
|  |   (@sabaki/go-board + sgf,  |   |   tools/MCP/settings disabled,|  |
|  |   PSK, RulesConfig, Chinese |   |   isolation probe): claude,   |  |
|  |   scoring, 4-way coords)    |   |   codex, agy, kimi, opt. pi   |  |
|  | - First-Class KataGo +      |   | - Ollama / BYOK API / Demo    |  |
|  |   Human-SL (includePolicy,  |   | - Max-Context-First Packet    |  |
|  |   full move prefix, black   |   |   (budgeted verbatim banter + |  |
|  |   perspective, pondering)   |   |   per-turn annotations + grid)|  |
|  +--------------+--------------+   +---------------+---------------+  |
|                 +------------------+---------------+                  |
|                                    |                                  |
|                 +------------------v------------------+               |
|                 | GameRepository (Atomic fsync JSON on|               |
|                 | ext4 w/ gameRevision + turnId CAS   |               |
|                 | -> better-sqlite3 + SGF export)     |               |
|                 +-------------------------------------+               |
+-----------------------------------------------------------------------+
```

### Locked Backend Stack: Latest Node.js (`v26.13.1`+) + TypeScript (`D7 (Backend runtime: Node vs Deno)`)
- **Latest Versions Baseline:** Upgrade WSL Node to **`v26.13.1`+** at `M2-1 (TypeScript monorepo scaffold)` alongside latest stable Vite, React, Three.js, TypeScript, and `@sabaki/*` packages.
- **Execution & Workspaces:** Use `tsx` + `tsc --build` (`erasableSyntaxOnly`, avoiding TS `enum`s) across unified npm workspaces (`apps/web`, `apps/server`, `packages/shared`, `packages/go-core`), sharing deterministic rules cleanly between browser preview and server.

---

## 2. 3D Glossy Glass Frontend & Responsive Ergonomics

### Refined Rendering Blueprint (`M1-3 (3D glass & camera-flip prototype)` + `M1-3b (3D glass material & proportion rework)`)
- **Core:** React 19 + TypeScript + Vite 6 + Tailwind v4 + `three` + `@react-three/fiber` v9 + `@react-three/drei` v10.
- **True Crystal-Glass Material & Proportion Specs (validated on Desktop, iPad, and iPhone):**
  - **Hollow Faceted Crystal Bezel:** Single indexed hollow square ring around the playing field (`10.25` outer width over `9.55` field, `0.50` thickness, `0.10` top / `0.06` bottom 45° chamfers, `0.035` inner lip bevel). Default **`GPU: High`** across all platforms uses `MeshPhysicalMaterial` (`transmission=0.96` on the bezel only, `ior=1.5`, `roughness=0.055`, pale ice tint `#e0faff`, calibrated cyan attenuation, zero emission) with Retina **`dpr={[1, 2]}`** and warmed-up frame-time hysteresis (`p95 > 36 ms` step-down, `p95 < 24 ms` step-back-up); optional `GPU: Low` uses a single-pass Fresnel/environment-refraction shader (`dpr={[1, 1.5]}`).
  - **Single Dark Clearcoat Insert + 360° Visible Backdrops:** One opaque `#080b10` clearcoat insert (`clearcoat=1`, `clearcoatRoughness=0.16`) with a 2048px mipmapped/anisotropic silver grid, `hoshi`, and optional Xianxia corner filigree composited beneath the clearcoat. Ground the slab on a radial-vignetted textured plinth (`17×17` tinted per backdrop) + soft contact shadow so smooth nebula skies and crisp 3D `<Stars />` remain visible 360° around and beneath the board.
  - **Single-Pass Crystal Stones (`InstancedMesh`):** Scale radius down to **`0.43 × cellStep`** and height to **`0.30 × cellStep`** (14% daylight between neighbors) with a flattened foot and view-offset under-stone reflections. Both smoked obsidian-teal black stones and translucent clear-ice white stones use single-pass Fresnel + cube-env refraction `onBeforeCompile` shaders (zero per-stone `transmission` passes, keeping dense `19×19` 3D boards fast and stable on mobile Safari without WebGL context loss).
  - **Input, Pointer & WebGL Lifecycle (`Sol 6.2` fixes):** Observe gestures passively via `BoardPointerInput` (`8px` tap threshold in Orbit & Top-Down, single-`pointerId` tracking, multitouch/drag/cancel/wheel abort), re-pick against the analytic `BOARD_PLANE` using the active camera, validate bounds & superko, clear hover/draft cleanly on preset resets, clean up WebGL loss listeners properly, and allow explicit **Retry 3D** remounting from **2D Clarity**. Render Flow 1 mini-boards inside one shared canvas (`drei View`) or SVG.

### Camera System, Unified Submit UX & Mobile Precision
- **Orbit Default & Movable Views (`D4 (3D rendering stack)`):** **`Orbit`** (hero 3/4 framing) is the default on all platforms. Selecting any angle (`Orbit (Hero)`, `65° Compare`, `Side 3/4`, `Low Horizon`, `Front`) from the collapsed **`View`** popover smoothly glides and yields immediately on user touch/drag/wheel so the board is always movable. **1-tap upright Top-Down Surface** snapshots/restores the active 3D pose on flip-back and supports 1-finger pan + 2-finger pinch/wheel zoom + a single-cell zoom `<select>` (`1×`/`1.8×`/`2.6×`/`Custom`) with no `Auto-flip`.
- **Zoom/Pan `2D Clarity`, Auto-Collapsing Chat, Always-On Arrows & Unified `Send` / `Place <coord>`:** **`2D Clarity`** supports SVG `viewBox` drag panning, pinch/wheel zoom, and a single-cell zoom `<select>`. Resting dialogue collapses to a compact corner **Conversation** icon with 4.5s auto-collapsing pop-up toasts and an expandable two-party history drawer (`You` + opponent + mood toggle). Always-accessible `← ↑ ↓ →` stone-navigation arrows sit inline with `Reset` above a compact half-height status bar and unified input + **`Send` / `Place <coord>`** submit action (attaching optional messages to a move, or sending standalone when no ghost stone is selected).
- **Resumable Network UX:** Dynamic `dvh` sizing + turn timeline keyed by `(gameRevision, branch, turnNumber)` + resumable snapshot/cursor sync so Safari backgrounding never loses replies or streams.
- **PWA / Add-to-Home-Screen Icon Set (`assets/icons/`):** Canonical `1024×1024` 3D crystal-glass icon and derived `180×180` (`apple-touch-icon.png`), `192×192`, `512×512` (standard & maskable), `32×32`, and multi-size `.ico` assets plus `manifest.webmanifest` / Apple web-app meta tags wired in `spikes/m1-3-3d-glass/` for `M4 (Frontend & UI)` and `M6 (Tailscale & OSS launch)` reuse.

---

## 3. Deterministic Go Rules (`packages/go-core`) & First-Class `KataGo + Human-SL`

### `packages/go-core` Hardening Specs
- Built on **`@sabaki/go-board` + `@sabaki/sgf`** (with `online-go/goban` & KataGo as **dev-only differential fuzz oracles**).
- Validate integer bounds before indexing `board[row * size + col]`; force `{ preventOverwrite: true, preventSuicide: true, preventKo: true }` returning typed rejection reasons (`occupied | suicide | ko | superko`).
- **Positional Superko & Takebacks:** Seed PSK `Set<string>` from the setup board (`initialStones`), compare post-capture layouts **strictly on non-pass stone placements**, and rebuild deterministically from the retained move prefix on Flow 2 takebacks.
- **Canonical `RulesConfig` & Exact KataGo Query Alignment:** Persist `{ schemaVersion, boardSize, initialStones, initialPlayer, koRule: 'POSITIONAL', scoring: 'AREA', suicideAllowed: false, tax: 'NONE', hasButton: false, friendlyPassOk: true, komi, handicap, whiteHandicapBonus }` and send the **full retained move prefix** + explicit JSON `rules` object to every KataGo query (never string presets, and never grid-only without move history). Treat KataGo rule warnings as incompatible failures.
- **Branded 4-Way Coordinate Mapper:** `BoardVertex [x, y]` ↔ `SgfCoord` (`"aa"`, includes `'i'`, canonical `[]` pass output, legacy `tt` input accepted on `<=19`) ↔ `GtpCoord` (`"A1..T19"`, bottom-up, skips `'I'`) ↔ KataGo `ownership[y * size + x]` + separate policy pass slot (`size * size`).
- **Scoring State Machine (`playing -> scoring -> finished`, `scoring -> playing` on dispute):** Chinese Area scoring only for v0 (`M6-4 (Additional Go rulesets: AGA & Japanese)` tracks post-v0 rulesets). Bind dead-group proposals to `gameRevision`, mark whole connected groups only when signed `ownership` relative to stone color is unambiguous (leave mixed/seki groups unmarked), remove agreed dead stones on a scoring copy, flood-fill empty regions (mixed-border neutral), and apply `komi` + `whiteHandicapBonus` once. Disputed games resume cleanly on the board ("play it out") without switching KataGo to `suicide: true`.

### First-Class `KataGo + Human-SL` Adapter (`GoEngineAdapter`)
**GNU Go is dropped from runtime.** Pre-game selector supports:
1. **`KataGo + Human-SL` (Default):** Single persistent `katago analysis` daemon (`-model <std-net> -human-model <human-sl-net>`). Request `overrideSettings.humanSLProfile` (`rank_20k` → `rank_9d`) AND **`includePolicy: true`**—select opponent moves by **sampling the Human-SL policy head** (filtered through local legality + explicit pass slot), *not* `moveInfos[0]` (which remains standard superhuman search!). Meanwhile, the standard net supplies ground-truth `winrate`, `scoreLead`, `moveInfos[]` + PVs, and `ownership[]`.
2. **`KataGo Standard`:** Single-net analysis + candidate shortlist / full-strength sparring (`-cuda` + `b18c384nbt` on RTX 4070; `-eigenavx2` + `b10c128` for CPU).
3. **`Offline / Rules-Only Demo`:** Zero external binaries (`moveQuality: null`, `unknownReason: 'offline_demo'`).

### Engine-Driven `MoveSource`, Pondering & `TurnAssessment` v1
- **Strict Separation:** Engine selects the move (or provides a `gameRevision`-bound immutable shortlist for persona flavor); LLM never generates unconstrained coordinates.
- **Supervisor Guarantees:** Lock `reportAnalysisWinratesAs = BLACK` (explicitly converted to `perspective`), correlate replies by `{ daemonGeneration, queryId, turnNumber }`, key ponder results by `(historyHash, mover, rules, modelVersions, searchSettings)`, send `{ id, action: "terminate", terminateId }` after invalidating jobs (handling late final/`noResults` packets cleanly), drain both `stdout`/`stderr`, bound line buffers/queues, honor stdin backpressure, warm up with real inference before readiness, verify CUDA+cuDNN (`cuda` → `eigenavx2` fallback), cap VRAM (`nnMaxBatchSize`, `nnCacheSizePowerOfTwo` measured with both models loaded), and reap process groups on exit.
- **`TurnAssessment` v1 Calibration:** Evaluate played move explicitly (querying played move if unsampled in `moveInfos` so `playedMove` visits are known), compute **best-versus-played `scoreLoss`** under comparable visits (recording root swing separately), preserve `humanPolicy: number | null` (never coerce missing policy to `0`), gate `brilliant` on actual top-move identity + `>=100` visits + measured `#2` gap + low `humanPolicy`, store `unknownReason` when `visits < 15` or Offline Demo, and omit raw 361-float `ownership[]` from per-turn disk logs.

---

## 4. Pluggable AI Orchestrator (CLI-First + Max-Context-First)

### Uniform `AiProvider` & Max-Context-First Enrichment
- **Prompt Packet (`Max-Context-First`):** Static persona, Flow rules & `spoilerSettings` (`{ spoilersEnabled: false }`) placed first; followed by **full verbatim banter history**, **full ordered per-turn `TurnAssessment` summaries**, and **current labeled ASCII grid + recent grid transitions** (zero raw SGF noise). Budget the fully rendered prompt against the chosen model's context window (reserving output + harness overhead); only compact oldest turns deterministically (keeping source turn IDs, current board, latest turns, and instruction boundaries) if a marathon `19×19` match approaches the window ceiling.
- **Strict Output Contract:** Return `{ selectedCandidateId?, mood, message, coaching? }` (with optional `candidateId` validated strictly against the turn's immutable shortlist—never a raw coordinate fallback into an engine turn!).

### CLI Sandbox & Isolation Probe (`M1-2 (CLI harnesses & context strategy)`)
1. **Tier 1 — Local CLI Harnesses:** `claude`, `codex`, `agy`, `kimi`, optional `pi` + open-harness registry.
   - **Enforceable Isolation Boundary:** Every harness MUST pass an automated isolation probe before appearing enabled: private empty temp work dir, minimal clean env (`PATH`/auth only), disabled tools/MCPs/filesystem/repo `AGENTS.md` auto-discovery, separate startup/idle/total deadlines, and process-group reaping on abort.
2. **Tier 2 — Zero-Key OSS:** Ollama + Offline Demo scripted banter.
3. **Tier 3 — Optional BYOK HTTP APIs:** Direct REST adapters via `.env.local`.

---

## 5. Persistence, Compare-and-Swap & Concurrency (`data/` on WSL `ext4`)

- **`GameRepository` Interface** (`saveGame`, `loadGame`, `listGames`, `createOrResumeTurn`, `undoToRevision`, `exportSgf`):
  - **Idempotent Turn State Machine (`gameRevision` + `turnId` + `requestId` + `attemptId`):** Replace bare `expectedMoveNumber` (which aliases after takebacks!) with monotonic **`gameRevision`**. Persist staged phases **`engine_pending -> narration_pending -> complete`** (reusing committed move on narration retries; returning original result on duplicate `requestId`).
  - **Durability on WSL `ext4`:** Single writer process; write JSON via same-directory temp file -> `fsync` file -> atomic `rename` -> `fsync` directory. Preserve identical CAS & idempotency invariants when adding **`better-sqlite3`** later (`M6-2 (SQLite upgrade & SGF polish)`).
  - **Resumable SSE:** Assign monotonic SSE event IDs; on iPhone/iPad Safari reconnect or replay gap, fetch the authoritative game snapshot + cursor before discarding disposable partial text.

---

## 6. Deployment & Tailscale Plan (`M6 (Tailscale & OSS launch)`)

- Canonical clone stays in WSL at `/home/gvbgduh/dao-of-go`.
- Bind server strictly to loopback + verify Tailscale Serve identity headers (`Tailscale-User-Login`) against an allowlist alongside the Windows bridge (`https://darksteel.tailee1762.ts.net:8445/`), leaving `:8443`, `:8444`, `:8787`, and `:9119` completely untouched.
