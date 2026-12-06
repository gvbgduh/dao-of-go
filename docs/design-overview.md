# Dao of Go — Technical Design & Architecture Overview

> **Document Role:** Locked system architecture, latest Node.js (`v26.13.1`+) TypeScript backend, 3D glass frontend, deterministic Go rules (`packages/go-core`), first-class `KataGo + Human-SL` engine/assessor integration, Max-Context-First CLI-first AI orchestration, persistence schema, and Tailscale blueprint. See [m1-1-go-stack-analysis.md](./m1-1-go-stack-analysis.md) for the complete `M1-1 (Go rules & assessor analysis)` pros/cons & `M1-5 (Cross-model design review)` resolution record.

---

## 1. Architecture Summary

**Dao of Go** strictly separates deterministic Go correctness/strength from LLM narrative creativity:

```text
+-----------------------------------------------------------------------+
|  Browser Client (Desktop / Laptop / iPad / iPhone Max)                |
|  React + TypeScript + Vite + Tailwind + Three.js (R3F) + 2D Clarity   |
|  - Glossy Glass Slab + InstancedMesh Clearcoat Stones + Backdrops     |
|  - Camera Presets + 1-Tap Top-Down Flip + Zoom/Loupe + Ghost Confirm  |
|  - Flow 1 Codex / Flow 2 Tutor Overlays / Flow 3 Duel Banter UI       |
+-----------------------------------+-----------------------------------+
                                    | HTTP / Resumable SSE (Tailscale HTTPS)
+-----------------------------------v-----------------------------------+
|  Local Backend Server (WSL Ubuntu-24.04, Latest Node.js v26.13.1+ TS) |
|                                                                       |
|  +-----------------------------+   +-------------------------------+  |
|  | Deterministic Go & Engine   |   | Pluggable AI Orchestrator     |  |
|  | - packages/go-core          |   | - CLI-First (empty /tmp cwd,  |  |
|  |   (@sabaki/go-board + sgf,  |   |   tools/MCP disabled): claude,|  |
|  |   PSK, RulesConfig, Chinese |   |   codex, agy, kimi, opt. pi   |  |
|  |   scoring, 4-way coords)    |   | - Ollama / BYOK API / Demo    |  |
|  | - First-Class KataGo +      |   | - Max-Context-First Prompt    |  |
|  |   Human-SL (or Std / Demo)  |   |   (verbatim banter + per-turn |  |
|  |   Pondering + Full Telemetry|   |   engine annotations + grid)  |  |
|  +--------------+--------------+   +---------------+---------------+  |
|                 +------------------+---------------+                  |
|                                    |                                  |
|                 +------------------v------------------+               |
|                 | GameRepository (Atomic JSON on ext4 |               |
|                 | w/ per-gameId mutex -> better-      |               |
|                 | sqlite3 + SGF export, gitignored)   |               |
|                 +-------------------------------------+               |
+-----------------------------------------------------------------------+
```

### Locked Backend Stack: Latest Node.js (`v26.13.1`+) + TypeScript (`D7 (Backend runtime: Node vs Deno)`)
- **Latest Versions Baseline:** Target latest Node.js (`v26.13.1`+, upgrading WSL at `M2-1 (TypeScript monorepo scaffold)`) alongside latest stable Vite, React, Three.js, TypeScript, and `@sabaki/*` packages.
- **Execution & Workspaces:** Use `tsx` + `tsc --build` (`erasableSyntaxOnly`, avoiding TS `enum`s) across unified npm workspaces (`apps/web`, `apps/server`, `packages/shared`, `packages/go-core`), sharing deterministic rules cleanly between browser preview and server.

---

## 2. 3D Glossy Glass Frontend & Responsive Ergonomics

### Rendering Stack & Mobile Safari Safeguards (Validated in `M1-3 (3D glass & camera-flip prototype)`)
- **Core:** React + TypeScript + Vite + Tailwind CSS + `three` + `@react-three/fiber` + `@react-three/drei`.
- **Performance-Safe Glossy Glass Materials:**
  - **Board Slab:** Smoked translucent glass slab (`MeshPhysicalMaterial` clearcoat + specular reflection; `transmission` reserved for slab on higher GPU tiers and disabled on mobile battery tiers) over a luminous etched grid & glowing `hoshi` star points (`9×9`, `13×13`, `19×19`).
  - **Black & White Glass Stones:** **`InstancedMesh`** biconvex `LatheGeometry` stones using opaque `MeshPhysicalMaterial` (`clearcoat: 1.0`) + baked PMREM environment map reflections—**never** per-stone `transmission` (avoiding Safari thermal throttling on 361 stones). Add subtle luminous rim contrast on black stones so obsidian glass pops cleanly over dark voids.
  - **WebGL Context Discipline:** Cap `dpr` at `2`, handle `webglcontextlost`/`webglcontextrestored`, raycast stone taps against an **analytic mathematical board plane** (zero mesh-raycast jitter), and render Flow 1 mini-boards inside a **single shared WebGL canvas (`drei View`) or lightweight 2D SVG** so iOS Safari's WebGL context limit is never hit.
  - **Opponent Presence & Backdrops:** Mood-reactive spirit monolith/silhouette across the board + selectable lightweight shader/starfield backdrops (`Astral Starry Sky`, `Dark Void`, `Nine Serenities Abyss`, `Moonlit Jade Pavilion`, `Classic Obsidian Zen`).

### Camera System, `19×19` Phone Precision & Optional 2D Clarity Mode
- **Camera Presets:** `Duel 3D`, `Elevated Tactical`, `Top-Down Surface` (orbit disabled while active), `Free Orbit`. Respect `prefers-reduced-motion`.
- **Touch & `iPhone Max` `19×19` Precision:**
  - On a `~430px` phone screen, `19×19` cells are `~21px` apart (<44px touch guideline). Pair the **1-tap Top-Down Surface flip** with **pinch-zoom / offset-drag loupe / fine directional nudge controls** plus translucent ghost-stone confirmation (`touch-action: none`, drag-vs-tap threshold).
  - Auto-Flip-Back defaults **ON** for dramatic `Duel 3D` return after turn confirm, or can default **OFF** / stay manual on quick `9×9` games.
  - Include an optional **2D Clarity Board** mode for accessibility, bright outdoor glare, and marathon `19×19` phone sessions.
- **Resumable Network UX:** Use dynamic viewport height (`dvh`) and **resumable turn state (`GET /games/:id/turns/:n`)** alongside SSE so backgrounding Mobile Safari mid-AI-turn never loses the reply.

---

## 3. Deterministic Go Rules (`packages/go-core`) & First-Class `KataGo + Human-SL`

### `packages/go-core` Hardening Specs
- Built on **`@sabaki/go-board` + `@sabaki/sgf`** (with `online-go/goban` & KataGo used strictly as **dev-only differential fuzz test oracles**).
- Force `@sabaki/go-board` `makeMove()` flags `{ preventOverwrite: true, preventSuicide: true, preventKo: true }` and return typed illegal reasons (`occupied | suicide | ko | superko`).
- Track positional superko hashes **only on non-pass stone placements** (never blocking `PASS`), recomputing cleanly on Flow 2 takebacks.
- **Single Canonical `RulesConfig`:** `{ koRule: 'POSITIONAL', scoring: 'AREA', suicideAllowed: false, komi, handicap, whiteHandicapBonus }` serialized into every KataGo query as an explicit JSON `rules` object—never vague preset strings.
- **Chinese Area Scoring Only for v0:** Pre-mark dead groups from KataGo `ownership[]` inside a 1-tap dead-group confirmation dialog, with Tromp-Taylor/area "play it out" dispute resolution. Japanese territory scoring deferred past v0; Monte Carlo `@sabaki/deadstones` dropped.
- **Branded 4-Way Coordinate Mapper:** `BoardVertex [x, y]` ↔ `SgfCoord` (`"aa"`, includes `'i'`, `tt`/`""` pass) ↔ `GtpCoord` (`"A1..T19"`, bottom-up, skips `'I'`) ↔ KataGo `ownership[y * size + x]`.

### First-Class `KataGo + Human-SL` Adapter (`GoEngineAdapter`)
**GNU Go is dropped from runtime.** The pre-game selector exposes a clean `GoEngineAdapter` preserving KataGo's **full native telemetry**:
1. **`KataGo + Human-SL` (Default Recommended):** Single persistent `katago analysis` daemon (`-model <std-net> -human-model <human-sl-net>`). Standard net supplies objective `winrate`, `scoreLead`, `moveInfos[]` + PVs, and `ownership[]`; `Human-SL` (`humanSLProfile`: `rank_20k` → `rank_9d`) supplies authentic human-level opponent play and `humanPolicy` plausibility.
2. **`KataGo Standard`:** Single-net objective analysis + candidate shortlist / full-strength sparring (`-cuda` + `b18c384nbt` on RTX 4070; `-eigenavx2` + lightweight `b10c128` for GPU-less CPU contributors).
3. **`Offline / Rules-Only Demo`:** Zero external binaries (`packages/go-core` heuristics for move + atari/liberty alerts, setting `moveQuality: null`).

### Engine-Driven `MoveSource` + `TurnAssessment` v1
- **Decoupled Move Selection:** The Go engine selects the opponent's move (or provides a persona-/rank-calibrated `aiCandidates` shortlist for the LLM to pick from), so **the opponent's stone lands immediately** while the LLM streams dialogue—eliminating LLM blunder/retry loops.
- **Supervisor Guarantees:** Lock `reportAnalysisWinratesAs = BLACK` (explicitly converted to mover `perspective`), speculatively ponder $S_{t-1}$ during human think time (`0 ms` baseline lookup), drain `stderr`, probe `query_version`, verify CUDA+cuDNN (`cuda` → `eigenavx2` fallback), cap VRAM (`nnMaxBatchSize = 16`, `nnCacheSizePowerOfTwo = 18`), terminate stale queries on cancel/takeback (`{"action":"terminate"}`), and reap process groups cleanly.
- **Size-Calibrated Quality & `TurnAssessment` v1:** Primary metric = **board-size-scaled `scoreLoss`** (`9×9` / `13×13` / `19×19` scales), `wrDrop` secondary inside `[0.15, 0.85]` winrate, `visits` confidence gate (`null` / `unknown` if `<15` visits or Offline Demo), `brilliant` gated on `visits >= 100` + top-1 + large `#2` gap + low `humanPolicy` (`<0.05`). Do **not** store raw 361-float `ownership[]` arrays in per-turn JSON records.

---

## 4. Pluggable AI Orchestrator (CLI-First + Max-Context-First)

### Uniform `AiProvider` & Max-Context-First Enrichment
- **Inputs:** `providerId`, `model`, `thinkingLevel` (`minimal | low | medium | high`), `flow`, `themeMode` (`xianxia | classic`), `spoilerSettings` (`{ spoilersEnabled: false, spoilerAllowlist: [] }`), `persona`, **Max-Context-First Match Packet**:
  - Static persona, Flow rules & spoiler gating placed **first** (prompt-cache friendly);
  - **Full verbatim banter history** (every player & opponent message across the match so callbacks like *"12 turns ago you mocked my triangle"* work accurately);
  - **Full ordered per-turn engine annotations** (`TurnAssessment` summaries: move quality, score/winrate swing, missed best moves, `humanPolicy` signals, overall momentum arc);
  - **Current labeled ASCII board grid + recent turn grid transitions** (omitting raw SGF from LLM prompts to avoid token noise without losing spatial clarity).
  - Compact/summarize earlier history *only* if a long `19×19` match approaches a chosen model's hard context ceiling.
- **Outputs (Validated JSON):** `{ selectedCandidateId?, move: GtpCoord | "PASS" | "RESIGN" | null, mood, message, coaching? }`.

### Adapter Tiers & CLI Sandboxing (`M1-2 (CLI harnesses & context strategy)`)
1. **Tier 1 — Local CLI Harnesses (Primary):** `claude`, `codex`, `agy`, `kimi`, optional `pi` + extensible open-harness registry.
   - **Security & Cold-Start Isolation:** Always spawn CLI harnesses inside an empty `/tmp` working directory with **tools, MCP servers, and repo `AGENTS.md` auto-discovery disabled** (e.g., `claude -p --tools "" --setting-sources "" --no-session-persistence`), passing player turn chat strictly as untrusted quoted data—preventing prompt injection over Tailscale and eliminating 5–15s repo-bootstrap latency.
2. **Tier 2 — Zero-Key OSS:** Ollama local open-weights + Offline Demo scripted banter.
3. **Tier 3 — Optional BYOK HTTP APIs:** Direct REST adapters via `.env.local`.

### Context Strategy (`D3 (AI session vs context replay)`):
- **Stateless Canonical Replay with Max-Context-First** as the universal rock-solid baseline (enabling mid-game provider/model/thinking-level switches with zero amnesia or state drift). Benchmark optional **disposable native CLI session cache** in `M1-2 (CLI harnesses & context strategy)`.

---

## 5. Persistence & Concurrency (`data/` on WSL `ext4`)

- **`GameRepository` Interface** (`saveGame`, `loadGame`, `listGames`, `appendTurn`, `undoToTurn`, `exportSgf`):
  - **v0 Backend:** Atomic temp-file-rename JSON files under `.gitignore`d `data/games/<gameId>.json` on **WSL `ext4`** (never `/mnt/c`) guarded by a per-`gameId` write mutex + optimistic turn sequencing (`expectedMoveNumber`) and `awaiting_ai` / `ai_failed` state transitions.
  - **Future Backend:** Drop-in **`better-sqlite3`** adapter (`data/dao-of-go.sqlite`) when query indexing warrants it.

---

## 6. Deployment & Tailscale Plan (`M6 (Tailscale & OSS launch)`)

- Canonical checkout stays in WSL at `/home/gvbgduh/dao-of-go`.
- Bind server cleanly to loopback + verify Tailscale Serve identity headers (`Tailscale-User-Login`) against an allowlist alongside existing Windows bridge (`https://darksteel.tailee1762.ts.net:8445/`), leaving `:8443`, `:8444`, `:8787`, and `:9119` completely untouched.
