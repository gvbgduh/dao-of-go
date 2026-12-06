# Dao of Go — Technical Design & Architecture Overview

> **Document Role:** System architecture, Node.js TypeScript backend baseline, 3D glass frontend, deterministic Go rules/assessor integration, CLI-first AI orchestration, persistence schema, and Tailscale deployment blueprint. See [m1-1-go-stack-analysis.md](./m1-1-go-stack-analysis.md) for the full `M1-1 (Go rules & assessor analysis)` pros/cons trade-off report.

---

## 1. Architecture Summary

**Dao of Go** separates responsibilities into three clean layers so the LLM never hallucinates Go rules and can be swapped at any turn:

```text
+-------------------------------------------------------------------+
|  Browser Client (Desktop / Laptop / iPad / iPhone Max)            |
|  React + TypeScript + Vite + Tailwind + Three.js (R3F)            |
|  - 3D Glossy Glass Goban & Stones + Backdrops + Opponent Presence |
|  - Camera Presets + 1-Tap Top-Down Flip + Ghost Stone Confirm     |
|  - Flow 1 Codex / Flow 2 Tutor Overlays / Flow 3 Duel Banter UI   |
+---------------------------------+---------------------------------+
                                  | HTTP / SSE (JSON over Tailscale HTTPS)
+---------------------------------v---------------------------------+
|  Local Backend Server (WSL Ubuntu-24.04, Node.js 22+ TypeScript)  |
|                                                                   |
|  +-----------------------+   +---------------------------------+  |
|  | Deterministic Go Core |   | Pluggable AI Orchestrator       |  |
|  | - @sabaki/go-board    |   | - CLI-First: claude, codex,     |  |
|  | - @sabaki/sgf         |   |   agy, kimi, optional pi (+OSS) |  |
|  | - Position Assessor   |   | - Local Ollama / BYOK API / Demo|  |
|  |   (KataGo / Fallback) |   | - Structured Output + Legal     |  |
|  +-----------+-----------+   |   Coordinate Retry Guard        |  |
|              |               +----------------+----------------+  |
|              +----------------+---------------+                   |
|                               |                                   |
|              +----------------v----------------+                  |
|              | GameRepository (Local JSON ->   |                  |
|              | SQLite-ready + SGF export)      |                  |
|              | Stored in .gitignore'd data/    |                  |
|              +---------------------------------+                  |
+-------------------------------------------------------------------+
```

### Confirmed Backend Stack: Node.js (`v22.23.1`) + TypeScript
- **WSL Verified Baseline:** Node.js `v22.23.1` is already installed on the host, matching sibling projects (`letters-with-adrian`), Vite/React/Three.js frontend tooling, and npm Go libraries (`@sabaki/go-board`, `@sabaki/sgf`).
- **Why Node.js over Deno:** Zero dual-runtime friction, clean child-process piping for KataGo and CLI harnesses (`claude`, `codex`, `agy`, `kimi`, `pi`), built-in TypeScript stripping / `node:test` / `node:sqlite`, and effortless clone-and-run contributor onboarding. Full pros/cons in [m1-1-go-stack-analysis.md](./m1-1-go-stack-analysis.md).

### Proposed Monorepo Structure
- `apps/web/` — Responsive React + Three.js (`@react-three/fiber`) frontend.
- `apps/server/` — Fastify/Hono/Node TypeScript backend hosting the Go rules + assessor orchestration, AI adapters, and local persistence.
- `packages/shared/` — Shared TypeScript types (board coordinates, `TurnAssessment`, `AiTurnResponse`, persona & spoiler settings schemas, game record schema).
- `packages/go-core/` — Thin, strictly tested wrapper over `@sabaki/go-board` + `@sabaki/sgf` handling positional superko, liberties/atari facts, Chinese/Japanese scoring, and KataGo/fallback assessor orchestration.
- `data/` *(gitignored)* — Local game logs (`data/games/*.json`), optional SQLite DB later, and local assessor state.

---

## 2. 3D Glossy Glass Frontend & Responsive Ergonomics

### Rendering Stack (Validated in `M1-3 (3D glass & camera-flip prototype)`)
- **Core:** React + TypeScript + Vite + Tailwind CSS.
- **3D Scene:** `three` + `@react-three/fiber` + `@react-three/drei` (with selective lightweight bloom/environment reflections tuned via adaptive GPU quality tiers).
- **Glossy Glass Material Design:**
  - **Board Slab:** Multi-layered glass aesthetic—deep smoked translucent slab (`MeshPhysicalMaterial` with clearcoat, specular reflections, and subtle edge bevel) over an interior luminous grid plane and soft-glow `hoshi` star points. Supports `9×9`, `13×13`, and `19×19` dynamic grid scaling without rebuilding the scene.
  - **Black & White Glass Stones:** Biconvex `LatheGeometry` meshes (`MeshPhysicalMaterial`)—obsidian-black glossy glass with crisp white/cool rim highlights vs. milky translucent alabaster/frosted-white glass stones with soft subsurface sheen.
  - **Opponent Visual Presence:** Seated/floating stylized silhouette or spirit-tablet monolith across the far side of the board with subtle emissive mood shifts (calm jade, amused amber, startled crimson, exasperated violet) reacting to turn quality.
  - **Backdrops:** Modular environment presets (`Astral Starry Sky`, `Dark Void`, `Nine Serenities Abyss`, `Moonlit Jade Pavilion`, `Classic Obsidian Zen`) driven by lightweight shaders/instanced starfields so mobile Safari runs smoothly.

### Camera System & Mobile Precision (PC / iPad / iPhone Max)
- **Camera Presets:**
  - `Duel 3D` (default seated perspective looking slightly across the glass slab toward the opponent).
  - `Elevated Tactical` (steeper 3D angle for reading shapes while keeping depth).
  - `Top-Down Surface` (true overhead orthographic-feeling view for zero parallax).
  - `Free Orbit` (bounded damped orbit/zoom).
- **1-Tap Top-Down Flip Workflow:**
  1. Player taps the persistent **Top-Down Flip** button (convenient thumb reach on iPhone Max & iPad).
  2. Camera smoothly animates directly overhead; board fills optimal screen area.
  3. On touch devices (or whenever enabled), tapping an intersection places a **translucent ghost stone** + clear coordinate pill (`C4`) rather than committing immediately—preventing fat-finger mis-taps on `19×19`.
  4. Player writes an optional message/question/joke in the turn bubble and taps **Confirm Move**.
  5. If **Auto-Flip-Back** is active (default ON), camera smoothly returns to `Duel 3D` as the opponent evaluates and replies. Pressing the same flip button manually toggles back anytime.
- **Responsive Layout:**
  - *Desktop/Laptop:* Wide split or floating translucent glass HUD (3D canvas dominates; sleek collapsible side drawer for chat log, Flow 2 coaching cards, and turn input).
  - *iPad:* Adaptive side/bottom glass sheet with generous touch targets (`>=44px`).
  - *iPhone Max:* Full-height 3D canvas with compact top status bar (turn, captures, Flip button, Camera/Theme menu) and collapsible bottom turn-message sheet + latest opponent bubble overlay so the board stays unobstructed.

---

## 3. Deterministic Go Rules & Position Assessor (Day 1)

### Recommended Stack (Pending `M1-1 (Go rules & assessor analysis)` Cross-Model Review)
- **Deterministic Rules & SGF (`packages/go-core`):** `@sabaki/go-board` + `@sabaki/sgf` wrapped with positional superko validation, liberty/atari extraction, and beginner-friendly Chinese area scoring (plus optional Japanese territory scoring).
- **Position Assessor (Tiered Pluggable Sidecar):**
  - **Primary — KataGo JSON Analysis Engine (`katago analysis`):** Single neural net natively handles `9×9`, `13×13`, and `19×19`; runs on **NVIDIA RTX 4070 (`-cuda`)** on this WSL host and **`-eigen` CPU preset** for GPU-less open-source setups. Provides winrate, score lead, top-K candidate moves + PVs, and ownership maps (powering dead-stone detection & coaching overlays).
  - **Zero-Binary Fallback — Rules-Only Tactical Heuristics:** Computes legal moves, captures, groups in atari, and liberty warnings purely from `@sabaki/go-board` when no external engine binary is installed.
  - **Optional Lightweight Alternative — GNU Go (`gnugo --mode gtp`) / Pachi:** Easy `apt` CPU installs if a user prefers lightweight GTP play without neural-net weights.

### Enriched `TurnAssessment` Context Object
After every player move, the backend computes a compact, human-and-LLM-readable summary:
```json
{
  "boardSize": 9,
  "moveNumber": 18,
  "lastMove": { "color": "B", "coord": "E5", "captured": [] },
  "legalMoveCount": 63,
  "tacticalFacts": {
    "groupsInAtari": [{ "color": "W", "stones": ["D5", "D6"], "liberties": 1, "atariPoints": ["C5"] }],
    "weakGroups": [],
    "koPoint": null
  },
  "assessment": {
    "assessor": "katago",
    "winrateBefore": 0.54,
    "winrateAfter": 0.31,
    "scoreLeadAfter": -4.2,
    "moveQuality": "blunder",
    "topAlternatives": [
      { "coord": "C5", "winrate": 0.58, "pv": ["C5", "E4", "D4"] },
      { "coord": "F5", "winrate": 0.52, "pv": ["F5", "C5"] }
    ]
  }
}
```

---

## 4. Pluggable AI Orchestrator (CLI-First)

### Uniform `AiProvider` Contract
Every adapter implements a single interface:
- **Inputs:** `providerId`, `model`, `thinkingLevel` (`minimal | low | medium | high`), `flow` (`tutor | duel`), `themeMode` (`xianxia | classic`), `spoilerSettings` (`{ spoilersEnabled: boolean, spoilerAllowlist: string[] }`, defaulting to `false` / `[]`), `persona`, `boardState` (ASCII/coord snapshot + SGF), `turnAssessment`, `legalMoves`, `conversationHistory`.
- **Outputs (Validated JSON):**
  ```json
  {
    "move": "C5",
    "mood": "amused",
    "message": "Ah. You stared right at the dragon's mouth and decided to offer it snacks.",
    "coaching": {
      "verdict": "blunder",
      "explanation": "Your D5 stones only had two liberties; playing E5 left C5 wide open.",
      "preventionTip": "Before playing elsewhere, check if your neighbor stones dropped to 1–2 liberties.",
      "highlightCoords": ["C5", "D5", "D6"],
      "betterMoves": ["C5"]
    }
  }
  ```
- **Legality Guardrail:** Before committing the AI's move, the server verifies `move` against the deterministic rules engine. If an LLM proposes an occupied/illegal/ko coordinate, the server immediately issues up to 2 concise correction retries listing nearby legal moves (or falls back to the assessor's top move in an emergency while still preserving the banter).

### Adapter Tiers (Priority Order)
1. **Tier 1 — Local CLI Harnesses (Primary Target):**
   - **`claude`** CLI (verified installed at `/home/gvbgduh/.local/bin/claude`)
   - **`codex`** CLI (verified installed at `/home/gvbgduh/.local/bin/codex`)
   - **`agy`** CLI (Antigravity CLI harness)
   - **`kimi`** CLI (verified installed at `/home/gvbgduh/.kimi-code/bin/kimi`)
   - **`pi`** CLI (optional target harness)
   - *Extensible Open-Harness Interface:* Declarative/pluggable CLI driver registry so open-source users can hook up other open CLI harnesses with minimal boilerplate and zero raw API-key copy-pasting.
2. **Tier 2 — Zero-Key Open-Source UX:**
   - **Ollama / Local Open-Weights Adapter** (for offline contributors).
   - **Demo / Assessor-Only Mode** (built-in scripted Xianxia + Classic quips paired with KataGo/GNU Go/heuristic play so anyone can preview the entire 3D platform out of the box with zero AI credentials).
3. **Tier 3 — Optional BYOK HTTP API Adapters:**
   - Direct REST adapters (Gemini, OpenAI, Anthropic, Moonshot/Kimi, OpenRouter) configured optionally via `.env.local` for cloud/API-key users.

### Open Architectural Decision for `M1-2 (CLI harnesses & context strategy)`: Session Persistence vs. Stateless Canonical Replay
When wrapping CLI harnesses (`claude`, `codex`, `agy`, `kimi`, `pi`), there are two ways to manage multi-turn context:

| Strategy | How It Works | Pros | Cons / Risks |
| --- | --- | --- | --- |
| **A. Stateless Canonical Replay *(Recommended Baseline)*** | Every turn sends a structured prompt containing: system persona + spoiler gating + rules, authoritative board state + `TurnAssessment`, rolling summary of earlier turns, and the last *N* full turn+message pairs. | Works identically across ALL CLI harnesses and APIs; lets the user **switch Provider, Model, or Thinking Level mid-game** with zero amnesia; zero drift between CLI memory and deterministic board state. | Slightly larger per-turn prompt on long `19×19` games (mitigated cleanly with sliding window + summary). |
| **B. Native Stateful CLI Sessions** | Maintains a harness-specific session ID (`--resume` / session store) and sends only the delta (new move + assessor snapshot + player message). | Smaller delta prompts on long games; leverages provider prompt caching. | Breaks or fragments if user changes model/provider/thinking mid-game; each harness has different session flags and compaction quirks; risk of stale hallucinated board state lingering in session memory. |

**Baseline Design Choice:** Build **Stateless Canonical Replay** as the universal rock-solid foundation so mid-game model/thinking swaps and cross-harness parity work seamlessly on Day 1, and benchmark **Native Stateful Sessions** in `M1-2 (CLI harnesses & context strategy)` (recording the final decision in [trackers/status.md](../trackers/status.md)) as an optional per-adapter optimization where a harness cleanly supports it.

---

## 5. Persistence & Data Schema

- **`GameRepository` Interface** (`saveGame`, `loadGame`, `listGames`, `appendTurn`, `exportSgf`):
  - **v0 Backend:** Atomic local JSON files stored in `data/games/<gameId>.json` (easy to inspect, zero setup, gitignored).
  - **Future Backend:** Drop-in SQLite adapter (`data/dao-of-go.sqlite` via `node:sqlite` or `better-sqlite3`) when game counts or analytics queries warrant indexing.
- **Captured Per Game:**
  - `id`, `createdAt`, `updatedAt`, `flow`, `boardSize` (`9 | 13 | 19`), `themeMode` (`xianxia | classic`), `spoilersEnabled`, `backdrop`, `playerColor`, `personaId`, `status`, `result`
  - `turns[]`: ordered array of `{ turnNumber, actor, move, capturedStones, timestamp, playerMessage, aiMessage, mood, provider, model, thinkingLevel, turnAssessment, coaching }`

---

## 6. Deployment & Tailscale Plan (`M6 (Tailscale & OSS launch)`)

- Canonical clone stays in WSL at `/home/gvbgduh/dao-of-go`.
- Follow the proven pattern documented in `~/letters-with-adrian/DEPLOYMENT.md`:
  - Local Node backend serves app + API inside WSL/Windows bridge (e.g., loopback port `8768` / `18768`).
  - **Tailscale Serve** exposes HTTPS on dedicated port **`:8445`** (`https://darksteel.tailee1762.ts.net:8445/`) for PC, laptop, iPad, and iPhone Max on the private tailnet.
  - Existing ports (`:8443`, `:8444`, `:8787`, `:9119`) remain completely untouched.
