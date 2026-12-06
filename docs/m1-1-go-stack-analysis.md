# `M1-1 (Go rules & assessor analysis)` — Technical Stack Pros & Cons

> **Document Role:** Decision-ready pros/cons evaluation for `M1-1 (Go rules & assessor analysis)` and `D7 (Backend runtime: Node vs Deno)`. Prepared for independent review by **Carbon**, **Opus 5.5**, **Sol 6.2**, and **Astra 6.2** before `M2 (Core engine plumbing)` begins.

---

## 1. Context & Verified Host Baseline

All architecture choices must satisfy **both** our personal WSL host and external open-source contributors cloning `gvbgduh/dao-of-go`:

### Verified Host Facts (WSL Ubuntu-24.04)
- **CPU & RAM:** `x86_64`, 12 cores, 15 GiB RAM.
- **GPU:** **NVIDIA GeForce RTX 4070 (12,282 MiB VRAM)** directly visible inside WSL (`nvidia-smi` verified).
- **Node.js:** `v22.23.1` already installed (`/home/gvbgduh/.local/bin/node`), consistent with sibling WSL projects (`letters-with-adrian`).
- **Package Availability (`apt`):** `gnugo` (`3.8-11build2`) and `pachi` (`1:1.0-10`) are available via `apt`. KataGo provides official Linux `-cuda` and `-eigen` (CPU-only) release binaries with a native JSON Analysis Engine (`katago analysis`).
- **Local AI Harnesses Found:** `claude`, `codex`, and `kimi` binaries exist locally; `agy` and optional `pi` are also targeted in `M1-2 (CLI harnesses & context strategy)`.

### Product Requirements Driving This Choice
1. **Day-1 Deterministic Correctness:** Zero custom Go engine from scratch; rules, captures, ko/superko, liberties, atari detection, and scoring must be exact across **`9×9`**, **`13×13`**, and **`19×19`** in all 3 flows.
2. **Rich Teaching & Turn-Aware Signals:** Flow 2 (*Guided Cultivation*) needs move quality verdicts, better alternatives, and mistake explanations; Flow 3 (*Daoist Duel*) needs objective blunder/brilliancy signals to drive Xianxia humor and mood shifts.
3. **Open-Source Accessibility:** While our WSL host has an RTX 4070, a contributor cloning the repo on a GPU-less laptop must still be able to run the app smoothly (via CPU presets or zero-binary graceful fallback).

---

## 2. Part A — Deterministic Go Rules Engine (JS/TS Libraries)

### Comparison Matrix

| Option | License & Language | Board Sizes (`9`/`13`/`19`) | Rules, Ko & Scoring | Bundle / Coupling | Verdict |
| --- | --- | --- | --- | --- | --- |
| **`@sabaki/go-board` + `@sabaki/sgf` (+ `@sabaki/deadstones`)** | MIT, modular JS/TS ecosystem | Arbitrary rectangular & square boards (`9×9`, `13×13`, `19×19`) | Immutable board array (`-1/0/1`), captures, ko checks, SGF tree, Monte Carlo dead stones | Tiny, zero UI lock-in, easy to wrap | **Recommended** |
| **`online-go/goban`** | Apache-2.0 / MIT (OGS), strict TypeScript | `9×9`, `13×13`, `19×19` + variants | Full Chinese, Japanese, AGA, Korean, NZ, Ing rules; positional/situational superko; `ScoreEstimator` + `autoscore()` | Heavyweight; bundles OGS networking/tree conventions | Strong runner-up |
| **`tenuki`** | MIT, JS (limited TS types) | Standard boards | Casual rules & immediate ko; interactive DOM/SVG coupling | Lightweight widget, less suited as headless backend core | Not ideal for server core |
| **Custom Rules Implementation** | N/A | Manual | Prone to subtle ko/superko, suicide, and territory/dead-stone edge-case bugs | High maintenance risk | Rejected |

### Detailed Pros & Cons

#### Option A1: `@sabaki/go-board` + `@sabaki/sgf` *(Wrapped in `packages/go-core`)*
- **Pros:**
  - Battle-tested across years of Sabaki desktop releases; MIT licensed and cleanly decoupled from UI rendering (perfect since we render our own 3D Three.js glass board).
  - Immutable board state makes computing `before`/`after` move diffs, liberties, atari groups, captures, and full positional superko history (`Set<string>` of board position hashes) trivial and pure.
  - `@sabaki/sgf` gives clean `.sgf` import/export for Flow 1 (*Interactive Codex*) lessons and match archiving.
  - Small footprint and works identically in Node backend and React/Vite browser previews (e.g., instant client-side legality ghost-stone validation!).
- **Cons:**
  - Does not bundle full regional tournament ruleset differences (Japanese vs. AGA vs. Ing) out of the box; we write a small (~150–250 line) well-tested wrapper in `packages/go-core` for positional superko, Chinese area scoring, and optional Japanese territory scoring.
  - `@sabaki/deadstones` uses lightweight Monte Carlo playouts when no neural assessor is active; when KataGo is running, KataGo's ownership map is far more accurate for dead-stone marking.

#### Option A2: `online-go/goban`
- **Pros:**
  - Native strict TypeScript from the ground up; implements Chinese, Japanese, AGA, Korean, NZ, and Ing rulesets plus positional/situational superko and `autoscore()`.
  - Zero ambiguity on obscure tournament corner cases.
- **Cons:**
  - Substantially heavier and tightly shaped around OGS's internal `GobanSocket` / `MoveTree` / canvas architecture—overkill when our beginner-first platform primarily needs clean rules, superko, and Chinese/Japanese scoring, while KataGo already handles deep assessment.

### Part A Recommendation
Use **`@sabaki/go-board` + `@sabaki/sgf`** inside a clean, unit-tested **`packages/go-core`** wrapper (`@sabaki/deadstones` optional for offline scoring without KataGo). Default to **Chinese area scoring** (simplest for absolute beginners: your stones + surrounded empty points = score, no prisoner-counting anxiety, passing mistakes are harmless), while supporting **Japanese territory scoring** in Settings.

> *Open for `Sol 6.2` / `Opus 5.5` scrutiny:* Should we default strictly to positional superko, and are there any edge cases in `@sabaki/go-board`'s coordinate ordering (SGF `[x, y]` vs GTP `"D4"` skipping `I`) that `packages/go-core` must normalize at the boundary? (Yes—coordinate normalization `A1..T19` skipping `I` vs `0..N-1` must live behind a single tested mapper!)

---

## 3. Part B — Open-Source Go Position Assessor

### Comparison Matrix

| Assessor | Protocol & Backend | `9×9` / `13×13` / `19×19` Support | Teaching Signals Returned | Setup Footprint | Verdict |
| --- | --- | --- | --- | --- | --- |
| **KataGo (`katago analysis`)** | Persistent async JSON stdin/stdout (`-cuda` GPU or `-eigen` CPU) | Native dynamic sizing across `9×9`, `13×13`, `19×19` using one network | Winrate, score lead, visit counts, top-K candidate moves + PV lines, per-intersection ownership map | Binary + ~30–100 MB `.bin.gz` neural network weights | **Recommended Primary** |
| **GNU Go (`gnugo --mode gtp`)** | Stateful text GTP stdin/stdout (`apt` `3.8-11build2`) | Supports `9×9`, `13×13`, `19×19` | Move selection, rough score estimate, basic tactical status (~10–12 kyu) | Trivial `apt install gnugo`; tiny CPU footprint | Optional lightweight GTP adapter |
| **Pachi (`apt` `1:1.0-10`)** | GTP / MCTS engine | Supports `9×9`, `13×13`, `19×19` | MCTS move & basic winrate via GTP extensions; slower on `19×19` without tuning | Easy `apt install pachi` | Less suitable than KataGo |
| **Rules-Only Tactical Heuristics** | In-process TypeScript (`@sabaki/go-board`) | All sizes, sub-millisecond | Legal moves, captures, groups in atari, 2-liberty warnings, suicide/ko flags | **Zero external dependencies** | **Recommended Zero-Setup Fallback** |

### Detailed Pros & Cons

#### Option B1: KataGo JSON Analysis Engine (`katago analysis`)
- **Pros:**
  - **Built specifically for apps like ours:** Unlike GTP (designed for one move at a time), `katago analysis` stays alive as a single long-lived process reading JSON lines on `stdin` and streaming rich JSON evaluations on `stdout` (`id`, `rootInfo.winrate`, `rootInfo.scoreLead`, `moveInfos[]` with PVs, and `ownership[]`).
  - **Single Model Covers All Sizes:** One standard KataGo network evaluates **`9×9`**, **`13×13`**, and **`19×19`** dynamically without swapping model files.
  - **Scales Across Hardware:** On our WSL host's **RTX 4070 (`-cuda`)**, `50–200` visits evaluate in milliseconds—practically instantaneous. For open-source users without an NVIDIA GPU, **`katago -eigen` (CPU)** with modest visit caps (e.g., `20–50` visits for quick banter, `100` for Flow 2 coaching) still gives superhuman-for-beginners blunder detection on `9×9` and `13×13`.
  - **Unlocks Accurate Ownership & Dead Stones:** Ownership arrays (`-1..+1` per intersection) power Flow 1 territorial heatmaps, Flow 2 weak-group diagnosis, and effortless end-of-game dead-stone scoring.
  - **Handles Non-Master Play Naturally:** Setting low `maxVisits` or passing `rootInfo` deltas lets the AI mentor see what a human-friendly solid move is vs. an unreasonable pro-only overplay.
- **Cons:**
  - Requires downloading a KataGo release binary and a neural net weight file (e.g., an 18-block/15-block b18c384nbt network) via a one-time setup script (`scripts/setup-katago.mjs`).
  - On weak CPU-only machines (`-eigen`), `19×19` analysis at high visit counts can take several seconds unless `maxVisits` is tuned per board size and hardware profile.
  - Needs a clean Node subprocess supervisor (request ID correlation, startup readiness probe, timeout handling, and auto-restart on crash).

#### Option B2: GNU Go (`gnugo --mode gtp`) / Pachi (`pachi`)
- **Pros:**
  - `sudo apt install gnugo` installs in seconds on Ubuntu/WSL with zero GPU or weight downloads.
  - ~10–12 kyu strength is already plenty strong to beat absolute beginners and catch basic ladders/captures.
- **Cons:**
  - Speaks **GTP**, not JSON analysis: querying top-3 candidate moves, exact winrate drops, PV explanations, and ownership maps is clunky or unavailable compared to KataGo.
  - Would force brittle GTP text parsing for Flow 2 coaching and Flow 3 turn-quality humor.

#### Option B3: Rules-Only Tactical Heuristics (`@sabaki/go-board` in TypeScript)
- **Pros:**
  - Zero external binaries—works instantly out of the box if an open-source contributor just runs `npm install && npm run dev`.
  - Still gives the LLM **100% accurate** board coordinates, legal move sets, captures, and groups in 1–2 liberties (atari warnings) so the LLM cannot hallucinate board state!
- **Cons:**
  - Cannot measure positional mistakes (e.g., playing a bad direction or losing 15 points in the corner without immediate atari), weakening Flow 2 strategic tips and Flow 3 blunder detection.

### Part B Recommendation: Tiered Pluggable Assessor
Implement a clean `PositionAssessor` interface in `apps/server`:
1. **Tier 1 (Default Primary): `KataGoAssessor`** (`katago analysis` persistent JSON worker, auto-configured for CUDA on our RTX 4070 or Eigen CPU preset via setup script).
   - *Suggested Size/Hardware Visit Budgets (to validate empirically in `M1-1 (Go rules & assessor analysis)` implementation):*
     - CUDA (`RTX 4070`): `maxVisits: 150` across `9×9` / `13×13` / `19×19` (<250 ms target).
     - Eigen CPU preset: `9×9` → `50` visits; `13×13` → `35` visits; `19×19` → `20–25` visits (plus configurable timeout so turns never stall).
2. **Tier 2 (Optional): `GnuGoAssessor`** (trivial `apt` install fallback if someone wants an offline engine without neural weights).
3. **Tier 3 (Always-On Zero-Setup Fallback): `RulesOnlyAssessor`** (computes liberties, atari, captures, legal moves directly from `packages/go-core` when no external binary is present).

### Concrete `TurnAssessment` Schema & Move-Quality Thresholds
Note that winrate sensitivity differs by board size (`1` point on `9×9` swings winrate far less/more nonlinearly than on `19×19`, and late-game 99% vs 95% positions behave differently from 50/50 openings). Therefore, classify `moveQuality` using **both score-lead loss (points lost vs. best move) AND winrate delta**:

| `moveQuality` | Point Loss (`scoreLoss`) OR Winrate Drop (`wrDrop`) | UX / Narrative Effect |
| --- | --- | --- |
| **`brilliant`** | Matches top-1/top-2 candidate in a sharp/swing position (`delta >= 0` & tactical complexity) | Respectful surprise / ancient master comparison |
| **`good`** | `scoreLoss <= 0.8` AND `wrDrop <= 0.03` | Calm approval, storytelling, steady flow |
| **`inaccuracy`** | `0.8 < scoreLoss <= 2.5` OR `0.03 < wrDrop <= 0.08` | Light teasing / gentle Flow 2 nudge |
| **`mistake`** | `2.5 < scoreLoss <= 6.0` OR `0.08 < wrDrop <= 0.18` | Clear warning + visual board highlight in Flow 2; dry roast in Flow 3 |
| **`blunder`** | `scoreLoss > 6.0` OR `wrDrop > 0.18` (or unforced self-atari loss) | Full Flow 2 prevention breakdown; spit-take / dramatic humor in Flow 3 |

*(Concrete thresholds will be tuned once real `9×9`/`13×13`/`19×19` beginner test games run against KataGo.)*

---

## 4. Part C — Backend Runtime: Node.js (`v22.23.1`) + TypeScript vs. Deno

The user asked whether Deno is worth the hassle compared to Node.js + TypeScript for the backend.

### Comparison Matrix

| Criterion | Node.js (`v22.23.1`) + TypeScript *(Recommended)* | Deno (v2.x) |
| --- | --- | --- |
| **WSL Host Readiness** | Already installed (`v22.23.1`), powers sibling `letters-with-adrian` server & Windows bridge. | Not installed; adds extra toolchain setup on WSL + Windows. |
| **Shared Stack with Frontend** | **Single toolchain:** Vite + React + Three.js + `@sabaki/*` + backend share one `package.json` / workspace and `packages/shared` + `packages/go-core`. | Split tooling (`deno.json` + npm `package.json` for Vite/R3F), occasional npm/ESM interop friction. |
| **Native TypeScript & Modern Built-ins** | Node 22 supports native TypeScript (`--experimental-strip-types`), built-in `node:test`, built-in Web `fetch`, and experimental `node:sqlite`. | First-class native TS/test runner (Deno's historic advantage is largely matched by Node 22 + `tsx`). |
| **Subprocess Orchestration (`katago`, `claude`, `codex`, `agy`, `kimi`, `pi`)** | `node:child_process` (`spawn` + line-buffered `readline` + signal/timeout handling) works with zero permission-flag boilerplate. | Requires explicit `--allow-run` / `--allow-read` / `--allow-write` permission juggling for every CLI binary & PATH lookup. |
| **Open-Source Contributor Friction** | Every JS/TS developer already has Node installed (`npm install && npm run dev`). | Forces contributors to install Deno in addition to Node (needed anyway for React/Vite). |

### Part C Recommendation
**Lock `Node.js 22+ TypeScript` (`D7 (Backend runtime: Node vs Deno)`). Deno is not worth the hassle here.** Because our frontend already requires Node/npm for Vite + React + Three.js and our backend's heaviest job is spawning local binaries (`katago` + CLI harnesses `claude`, `codex`, `agy`, `kimi`, `pi`) and sharing `packages/go-core` with the browser, a unified Node.js TypeScript workspace gives maximum velocity and minimum friction.

---

## 5. Part D — Questions for Independent Review (`Carbon`, `Opus 5.5`, `Sol 6.2`, `Astra 6.2`)

Before finalizing `M1-1 (Go rules & assessor analysis)` and moving into `M2 (Core engine plumbing)`, we want independent, unvarnished critique on these exact questions:

1. **Rules Library Trade-off (`Sol 6.2` / `Opus 5.5` / `Carbon`):** Is wrapping `@sabaki/go-board` + `@sabaki/sgf` in a thin `packages/go-core` TypeScript module (positional superko, coordinate normalization, Chinese/Japanese scoring) the right sweet spot, or do subtle edge cases (e.g., suicide rules, seki/dead stones, Japanese territory quirks) justify pulling in `online-go/goban` despite its OGS coupling?
2. **Assessor & GPU-less Experience (`Carbon` / `Opus 5.5`):** Does the tiered **KataGo (`-cuda` / `-eigen`) → Rules-Only Fallback** architecture handle both our RTX 4070 host and casual GPU-less open-source clones cleanly? What failure modes exist in supervising a persistent `katago analysis` child process over stdin/stdout (backpressure, memory/VRAM limits, hung queries, board resize warmups)?
3. **Scoring & Thresholds for Beginners (`Astra 6.2` / `Sol 6.2`):** Is defaulting beginners to **Chinese area scoring** (with Japanese optional) the best UX? Are our `scoreLoss` + `wrDrop` thresholds calibrated cleanly across `9×9`, `13×13`, and `19×19`, or do small boards vs. large boards need separate point-loss scales?
4. **Runtime Choice (`Opus 5.5` / `Carbon`):** Any hidden pitfalls with **Node.js `v22.23.1` + TypeScript** (monorepo workspace tooling, process lifecycle across Windows/WSL Tailscale bridge, or SQLite readiness) that would reconsider Deno or Python?
