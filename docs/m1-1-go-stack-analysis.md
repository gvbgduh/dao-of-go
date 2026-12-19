# `M1-1 (Go rules & assessor analysis)` — Locked Architecture & Pros/Cons

> **Status:** **Locked** following `M1-5 (Cross-model design review)` (`Carbon`, `Opus 5.5`, `Sonnet 5.5`) and founder decisions (`2026-12-06`). **Historical Baseline Note:** This document preserves the `2026-12-06` architecture evaluation verbatim (`Node v22.23.1`, Chinese-only v0 scoring, planned `better-sqlite3`). All subsequent implementation upgrades have shipped: **`Node.js >= 26.13.1`** (`D7 (Backend runtime: Node vs Deno)`), five rulesets in `M6-4 (Additional Go rulesets: AGA & Japanese)` (`chinese`, `aga`, `japanese`, `new_zealand`, `tromp_taylor`), and built-in `node:sqlite` (`SQLITE_SCHEMA_VERSION = 2`) in `M8-2 (Relational SQLite migration)` (see [sqlite-schema.md](./sqlite-schema.md) and [backend-services.md](./backend-services.md)).

---

## 1. Context & Verified Host Baseline

All architecture choices must satisfy **both** our personal WSL host and external open-source contributors cloning `gvbgduh/dao-of-go`:

### Verified Host Facts (WSL Ubuntu-24.04)
- **CPU & RAM:** `x86_64`, 12 cores, 15 GiB RAM.
- **GPU:** **NVIDIA GeForce RTX 4070 (12,282 MiB VRAM)** directly visible inside WSL (`nvidia-smi` verified).
- **Runtime Baseline:** Currently `Node v22.23.1` in WSL; **due-diligence upgrade to latest Node.js (`v26.13.1`+)** and latest stable dependencies scheduled at `M2-1 (TypeScript monorepo scaffold)`.
- **Local AI Harnesses Found:** `claude`, `codex`, and `kimi` binaries exist locally; `agy` and optional `pi` are also targeted in `M1-2 (CLI harnesses & context strategy)`.

### Product & Scale Realities Driving This Design
1. **Richness Over Token Thrift (`Max-Context-First`):** Usage is ~1 thoughtful game per day rather than high-volume concurrent grinding. Every AI turn receives **full verbatim banter history**, **full ordered engine turn annotations**, and **current labeled board + recent grid transitions**—never aggressively stripping banter memory just to save pennies.
2. **Engine-Driven Play + LLM Narration:** LLMs play Go poorly and cannot reliably judge move strength. **Move choice and turn evaluation** belong deterministically to `packages/go-core` + **KataGo (`+ Human-SL`)**; the LLM supplies persona choice, coaching, storytelling, and humor.
3. **Open-Source Accessibility:** Runs instantaneously on our RTX 4070 (`-cuda`), and gracefully supports GPU-less laptops (`-eigenavx2` CPU + smaller net) as well as zero-binary offline demo play.

---

## 2. Part A — Deterministic Go Rules Engine (`packages/go-core`)

### Comparison Matrix

| Option | License & Language | Board Sizes (`9`/`13`/`19`) | Rules, Ko & Scoring | Coupling & Maintenance | Verdict |
| --- | --- | --- | --- | --- | --- |
| **`@sabaki/go-board` + `@sabaki/sgf`** *(in `packages/go-core`)* | MIT, modular JS/TS | Arbitrary boards (`9×9`, `13×13`, `19×19`) | Immutable board array (`-1/0/1`), captures, simple ko helper; wrapped with PSK, `RulesConfig`, coordinate mapper, Chinese scoring | Tiny, UI-agnostic, runs identically in Node & browser | **Locked (Runtime)** |
| **`online-go/goban`** | Apache-2.0 / MIT, strict TS | `9×9`, `13×13`, `19×19` | Multi-ruleset (Chinese/Japanese/AGA/Korean), superko, `ScoreEstimator` (`autoscore()` still needs external ownership) | Heavy OGS-coupled footprint; overkill for runtime | **Dev Test Oracle Only** |
| **`tenuki`** | MIT, JS | Standard boards | Includes headless `Game` class with positional/situational superko & area/territory scoring | Less modular than `@sabaki/*` for headless backend + SGF tree split | Not selected |
| **Custom Rules Engine** | N/A | Manual | High edge-case bug risk (ko/suicide/scoring) | Unjustified effort | Rejected |

### Locked Hardening Specs for `packages/go-core`
1. **Explicit `makeMove()` Guard Flags:** `@sabaki/go-board`'s `makeMove()` defaults `preventOverwrite`, `preventSuicide`, and `preventKo` to `false`. `packages/go-core` MUST explicitly force `{ preventOverwrite: true, preventSuicide: true, preventKo: true }` and return typed rejection reasons (`occupied | suicide | ko | superko`) so Flow 2 can explain illegal attempts cleanly.
2. **Positional Superko (PSK) Without Breaking `PASS`:** Maintain a post-capture Zobrist/canonical board hash history `Set<string>`, checked **strictly on non-pass stone placements** (so consecutive or strategic `PASS` moves are never falsely flagged as superko). Recompute history cleanly on Flow 2 takebacks.
3. **Single Source of Truth `RulesConfig`:**
   ```ts
   export interface RulesConfig {
     koRule: 'POSITIONAL';
     scoring: 'AREA'; // Chinese area scoring locked for v0
     suicideAllowed: false;
     komi: number; // e.g., 7.5 (or reverse komi / handicap adjustment for beginners)
     handicap: number; // 0..9
     whiteHandicapBonus: 'N' | '0';
   }
   ```
   Serialize `RulesConfig` into **every** KataGo query as an explicit JSON `rules` object (`{ ko: "POSITIONAL", scoring: "AREA", suicide: false, tax: "NONE", whiteHandicapBonus: "N" }`)—**never** pass vague string presets like `"chinese"`, which can diverge on ko/suicide semantics.
4. **Branded 4-Way Coordinate Mapper:** Isolate every representation behind branded types (`BoardVertex [x, y]` top-left; `SgfCoord "aa"` top-left including `'i'` + `tt`/`""` pass; `GtpCoord "A1..T19"` bottom-up skipping `'I'`; and KataGo flat row-major `ownership[y * size + x]`) with property-based round-trip tests across `9×9`, `13×13`, and `19×19` (including the `13×13` `N` column, `19×19` `T` column, and `I`-skip).
5. **Chinese Area Scoring Only for v0 (Japanese Deferred):** True Japanese territory scoring requires seki detection, prisoner accounting across takebacks, and dead-stone disputes, while Monte Carlo `@sabaki/deadstones` is non-deterministic in seki (therefore dropped). For v0:
   - Use **Chinese area scoring** (`stones + surrounded empty intersections + komi`).
   - On two passes, pre-mark dead groups from KataGo `ownership[]` (`|own| > 0.85` alive/dead, `|own| <= 0.3` flagged ambiguous/seki) in a **1-tap dead-group confirmation modal**, with Tromp-Taylor/area **"play it out"** dispute resolution as a foolproof fallback.
6. **Differential Fuzz Oracle (`M2 (Core engine plumbing)`):** Cross-check `packages/go-core` against `online-go/goban` (dev dependency) and KataGo illegal-move assertions over thousands of randomized games on `9×9`, `13×13`, and `19×19`.

---

## 3. Part B — First-Class `KataGo + Human-SL` Engine & Assessor

### Why Drop GNU Go & Make `KataGo + Human-SL` First-Class?
- **GNU Go Dropped from Runtime:** GNU Go speaks plain-text GTP, tops out around ~10–12 kyu, lacks modern winrate/scoreLead/ownership maps, and adds a second brittle text protocol to maintain. We do **not** need GNU Go in production.
- **`KataGo + Human-SL` Solves Every Problem at Once:** Standard KataGo even at 1 visit plays at amateur dan strength (crushing beginners 81–0). KataGo's official **Human Supervised Learning (`Human-SL`, `v1.15+`)** network runs inside the **exact same `katago analysis` process** (`-model <std-net> -human-model <human-sl-net>`), giving us:
  1. **Rank-Calibrated Opponent Play (`20k` → `9d`):** Authentic human-like moves, shapes, and rank-appropriate errors via `humanSLProfile` (`rank_20k`, `rank_15k`, `rank_10k`, `rank_5k`, `rank_1d`, `rank_9d`).
  2. **Ground-Truth Position Telemetry:** Standard net provides `winrate`, `scoreLead`, `moveInfos[]` + principal variations (PVs), `policy`, and `ownership[]`.
  3. **Human Plausibility Telemetry:** `humanPolicy` reveals whether a beginner's move is a natural human instinct vs. an overlooked blunder vs. a genuinely surprising brilliant find!

### Pre-Game Selectable Engine Modes (`GoEngineAdapter`)
Expose a generic pre-game selector while preserving KataGo's **full rich telemetry** rather than lowest-common-denominator truncation:

| Selectable Mode | Engine Configuration | Move Source | Telemetry Exposed to App & LLM |
| --- | --- | --- | --- |
| **`KataGo + Human-SL`** *(Default Recommended)* | Dual-model `katago analysis` (`-model` + `-human-model`), rank slider `20k` → `9d` | Rank-calibrated `Human-SL` move (or curated top-K candidate shortlist matching persona style) | Full standard KataGo + `Human-SL` output (`winrate`, `scoreLead`, `scoreLoss`, `moveInfos`, `pv`, `humanPolicy`, `humanRankMatch`, ownership summary) |
| **`KataGo Standard`** | Single-model `katago analysis` (`-cuda` RTX 4070 or `-eigenavx2` CPU) | Candidate shortlist / persona-sampled `moveInfos` or full-strength sparring | Full `winrate`, `scoreLead`, `scoreLoss`, `moveInfos`, `pv`, ownership summary |
| **`Offline / Rules-Only Demo`** | Zero external binaries (`packages/go-core` only) | Legal heuristic / center-out / capture-aware demo move | Exact legal moves, captures, groups in atari, 1–2 liberty alerts (`moveQuality: null` so LLM never invents strategic verdicts) |

### Hardware Profiles (RTX 4070 vs. GPU-less Contributors)
- **Host Profile (`RTX 4070 12 GB`):** `-cuda` binary + `b18c384nbt` standard net + `Human-SL` net (`150` visits across `9×9`/`13×13`/`19×19`; conservative `nnMaxBatchSize = 16`, `nnCacheSizePowerOfTwo = 18` so VRAM coexists peacefully with WebGL / local tools). Verify CUDA + cuDNN runtime libs in `scripts/setup-katago.mjs`, falling back automatically to `-eigenavx2` if missing.
- **CPU Open-Source Profile (`-eigenavx2`):** Lighter official **`b10c128`** standard net (~10 MB) + optional `Human-SL` net (`50` visits on `9×9`, `35` on `13×13`, `25` on `19×19`) so GPU-less laptops analyze cleanly without multi-second freezes.
- **SHA256-Verified Setup:** Pin release versions and SHA256 checksums in `scripts/setup-katago.mjs`.

### KataGo Subprocess Supervisor Checklist
1. **Lock Perspective (`reportAnalysisWinratesAs = BLACK`):** Forces consistent Black-perspective `winrate`, `scoreLead`, and `ownership[]`; convert explicitly in TypeScript relative to the active mover (`perspective`).
2. **Speculative Pondering on $S_{t-1}$:** Immediately after the AI moves, start evaluating $S_{t-1}$ in the background while the human thinks/types. When the player submits or taps *Consult Elder*, the baseline `winrateBefore` / `scoreLeadBefore` / `playerAlternatives` are already cached (**0 ms critical-path latency**).
3. **Drain `stderr` Continuously:** Prevent silent 64 KB pipe deadlocks during startup and tuning logs.
4. **`query_version` Readiness Probe:** Allow generous first-start timeout for CUDA/OpenCL/TRT autotune and per-board-size warmup.
5. **ID-Keyed Async Map + Cancellation:** Handle out-of-order responses cleanly; send `{"action":"terminate","terminateId":...}` on undo/takebacks/timeouts; track per-game sequencing (`expectedMoveNumber`) against concurrent tailnet tabs.
6. **Clean Lifecycle Reaping:** Kill child process group cleanly on `SIGINT`, `SIGTERM`, `stdin` EOF, and hot-reloads (`tsx watch`), plus stale PID cleanup on boot.

### `TurnAssessment` v1 & Size-Calibrated Move-Quality Thresholds
- **Primary Signal = Size-Scaled `scoreLoss`:** Winrate saturates in lopsided beginner games and spikes near komi on `9×9`. Use **`scoreLoss`** (points lost vs. engine best move) as primary, with `wrDrop` only as a secondary check inside `[0.15, 0.85]` winrate.
- **Board-Size Scaling & Visit Confidence Gate:** Below minimum `visits` (`<15`) or in `Offline / Rules-Only` mode, set `moveQuality: null` (`unknown`) so noisy evaluations never generate fake criticism. Suggested initial cutoffs (calibrated during `M2 (Core engine plumbing)` with real beginner SGFs):
  - **`9×9`:** `good` (`<= 0.8`), `inaccuracy` (`0.8–2.0`), `mistake` (`2.0–4.0`), `blunder` (`> 4.0` or unforced self-atari)
  - **`13×13`:** `good` (`<= 1.0`), `inaccuracy` (`1.0–2.5`), `mistake` (`2.5–5.5`), `blunder` (`> 5.5`)
  - **`19×19`:** `good` (`<= 1.2`), `inaccuracy` (`1.2–3.0`), `mistake` (`3.0–6.5`), `blunder` (`> 6.5`)
  - **`brilliant`:** Strictly gated on `visits >= 100`, top-1 move (`scoreLoss <= 0`), large gap over `#2` (`>= 2.5` pts), AND low `humanPolicy` prior (`< 0.05`)—preventing false `brilliant` tags on obvious recaptures.
- **Full Rich Schema (Compact on Disk):** Store `schemaVersion`, `assessorTier`, `engineMode`, `humanSLProfile`, `rules`, `komi`, `perspective`, `visits`, `winrateBefore/After`, `scoreLeadBefore/After`, `scoreLoss`, `humanPolicyOfPlayedMove`, `moveQuality`, `topPlayerAlternatives[]`, `aiCandidates[]`, and `tacticalFacts` (atari/liberties/captures). Do **not** store raw 361-float `ownership[]` arrays inside every turn in game JSONs (compute/summarize ownership region tags on demand).

---

## 4. Part C — Backend Runtime Locked: Latest Node.js (`v26.13.1`+) + TypeScript (`D7 (Backend runtime: Node vs Deno)`)

| Criterion | Latest Node.js (`v26.13.1`+) + TypeScript *(Locked)* | Deno (v2.x) |
| --- | --- | --- |
| **Latest Version Policy** | Upgrade WSL Node cleanly to **`v26.13.1`+** (latest Node line) alongside latest Vite, React, Three.js, and `@sabaki/*` packages. | Extra separate runtime alongside Node (still required for Vite/R3F tooling). |
| **Single Monorepo Toolchain** | `apps/web`, `apps/server`, `packages/shared`, and `packages/go-core` share one workspace, lockfile, and `npm run dev` command. | Splits `deno.json` and `package.json` tooling for minimal benefit (note: Deno's `-A` flag eliminates runtime permission friction, so **unified frontend/backend workspace**—not permissions—is the true decisive advantage of Node). |
| **TS Execution & Storage** | Use **`tsx`** + **`tsc --build`** cleanly across workspaces (don't rely on experimental `--experimental-strip-types` quirks with TS enums/extensions). Persist v0 games via atomic temp-rename JSON + per-`gameId` mutex on **WSL `ext4`** (never `/mnt/c`), moving to `better-sqlite3` when SQLite is needed. | Built-in TS works well, but Vite/R3F still pull contributors back into Node anyway. |

---

## 5. Part D — `M1-5 (Cross-model design review)` Resolution Log

Summary of independent critiques from **`Carbon`**, **`Opus 5.5`**, and **`Sonnet 5.5`**, plus our critical adjudications:

- **Accepted High-Impact Fixes:**
  1. Decouple Move Selection (`KataGo + Human-SL` / `KataGo Standard` / `Offline Demo`) from LLM narration & coaching (`Carbon`, `Opus 5.5`, `Sonnet 5.5`).
  2. Canonical `RulesConfig` serialized as explicit JSON `rules` to KataGo, PSK skipping `PASS`, explicit `makeMove()` guard flags, branded 4-way coordinate mapper (`Carbon`, `Opus 5.5`, `Sonnet 5.5`).
  3. Chinese area scoring only for v0; drop Monte Carlo `@sabaki/deadstones`; interactive 1-tap dead-stone confirmation + "play it out" fallback (`Carbon`, `Opus 5.5`, `Sonnet 5.5`).
  4. Lock `reportAnalysisWinratesAs = BLACK`, primary size-scaled `scoreLoss` thresholds, speculative pondering on $S_{t-1}$, dual-weight `b10c128` CPU preset, full KataGo supervisor checklist (`Carbon`, `Opus 5.5`, `Sonnet 5.5`).
  5. Empty `/tmp` CLI sandboxing with tools/MCPs/settings disabled (preventing prompt injection over Tailscale + removing 5–15s startup tax), optimistic turn concurrency, resumable SSE/polling (`Carbon`, `Opus 5.5`, `Sonnet 5.5`).
  6. Mobile 3D optimization (`InstancedMesh` opaque clearcoat stones, baked PMREM, single shared canvas/SVG for Flow 1 mini-boards, zoom/loupe/nudge + optional 2D Clarity board for `19×19` on iPhone Max) (`Sonnet 5.5`).
  7. Beginner handicap / reverse komi & Flow 2 takebacks (`Opus 5.5`, `Sonnet 5.5`), plus factual fixes on `tenuki` headless support and Deno `-A` nuance (`Opus 5.5`).
- **Rejected or Founder-Adjusted Critiques:**
  1. *GNU Go as runtime tier (`Opus 5.5`, `Sonnet 5.5`):* **Rejected.** `KataGo + Human-SL` handles rank calibration (`20k`→`9d`) and full telemetry through one JSON adapter, eliminating GTP maintenance.
  2. *Target Node 24 LTS instead of 22 (`Opus 5.5`):* **Superseded upward.** Rather than anchoring to either Node 22 or 24, lock **latest Node.js (`v26.13.1`+)** and keep dependencies current.
  3. *Token-thrift prompt trimming (`Opus 5.5`, `Carbon`):* **Inverted via `Max-Context-First`.** At ~1 game/day, drop raw SGF noise, **but keep full verbatim banter history + per-turn engine annotations + recent grid transitions** for maximum conversational continuity and memory.
  4. *Hard cap coaching to 2–3 moves per game (`Opus 5.5`):* **Scoped to Flow 3 auto-interrupts only.** Flow 2 (*Guided Cultivation*) keeps active teaching + on-demand Q&A throughout the match, distinguishing major highlighted blunders from lighter steady guidance.
- **Historical Follow-Up Reviews Completed:** Independent `Sol 6.2` and `Astra 6.2`/`Astra 6.3` reviews have since been completed across `M1-3b (Glass material refinement)` through `M8 (Telemetry, Relational SQLite & Private Backup)`; see [trackers/status.md](../trackers/status.md) for current verification records.
