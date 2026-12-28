# RTX 4070 CUDA vs. CPU `eigenavx2` KataGo + Human-SL Benchmark

> **Date:** `2026-12-28`
> **Related:** [Reports Index](./README.md) · [Architecture Re-Evaluation (`2026-12-28`)](./2026-12-28-architecture-mcp-enriched-analysis-review.md) · `#9 (GPU auto-discovery, brilliant & Platinum)` · `#10 (Enriched Analysis, KataGo broker & Daoist intent)`

## Hardware & Runtime Configuration

| Property | Value |
| --- | --- |
| **Host Environment** | WSL2 (`Ubuntu-24.04`, Linux x64) |
| **CPU** | `11th Gen Intel(R) Core(TM) i5-11600KF @ 3.90GHz` (`12` vCPUs) |
| **GPU** | `NVIDIA GeForce RTX 4070` (`12,282 MiB` VRAM, compute cap `8.9`, driver `610.88`) |
| **KataGo Version** | `v1.18.1` (`kata1-b18c384nbt-s9996604416-d4316597426.bin.gz` + `b18c384nbt-humanv0.bin.gz`) |
| **GPU Backend & Libs** | `cuda` (`cuda12.8-cudnn9.8.0` AppImage extracted, SHA256-verified PyPI runtime wheels in `data/katago/lib/`, zero `sudo`) |
| **GPU Config (`analysis.cfg`)** | `numAnalysisThreads = 1`, `numSearchThreads = 8`, `nnMaxBatchSize = 16`, `nnCacheSizePowerOfTwo = 18` |
| **CPU Fallback Config (`analysis.cpu.cfg`)** | `eigenavx2`, `numAnalysisThreads = 1`, `numSearchThreads = 4`, `nnMaxBatchSize = 8`, `nnCacheSizePowerOfTwo = 16` |
| **Settled Baseline Desktop VRAM** | `4,292 MiB` used before CUDA load (`~7,990 MiB` free) |

Reproduce against a dual-backend `data/katago/install.json` (both `cuda` and `eigenavx2` fallback installed, e.g., after `./install.sh --upgrade-gpu`) via `node scripts/benchmark-katago.mjs` (default matched 3-position set: `9×9` opening, `9×9` midgame, `19×19` opening) or `--all-positions` (`6` synthetic positions across `9×9`, `13×13`, `19×19`). Fresh daemon per budget prevents tree-cache bias (`includePolicy: true`, `includeOwnership: true`, `humanSLProfile: 'rank_10k'`).

---

## Aggregate Results

| Backend | `maxVisits` | Samples (`n`) | Cold Startup (rep.) | Median Latency | Max Latency (sample) | Mean Throughput | Max Sampled Device VRAM (Total / Δ vs. settled idle) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `cuda` (RTX 4070) | `120` | `6` | `2,816 ms` | **`179 ms`** | **`192 ms`** | `718.9 visits/s` | `4,720 MiB` (`+428 MiB`) |
| `cuda` (RTX 4070) | `200` | `6` | `2,816 ms` | **`263 ms`** | **`286 ms`** | `792.6 visits/s` | `4,720 MiB` (`+428 MiB`) |
| `cuda` (RTX 4070) | `300` | `6` | `2,816 ms` | **`380 ms`** | **`499 ms`** | `793.6 visits/s` | `4,720 MiB` (`+428 MiB`) |
| **`cuda` (RTX 4070)** | **`400`** | `6` | `2,816 ms` | **`495 ms`** | **`539 ms`** | **`855.3 visits/s`** | **`4,720 MiB` (`+428 MiB`)** |
| `eigenavx2` (CPU) | `60` | `3` | `4,049 ms` | `6,045 ms` | `6,198 ms` | `11.3 visits/s` | — |
| `eigenavx2` (CPU) | **`120`** | `3` | `4,049 ms` | `9,814 ms` | `9,937 ms` | `13.2 visits/s` | — |

### Per-Position Latency & Visit Distribution (`cuda` `400v` vs. `cuda` `120v` vs. `eigenavx2` `120v`)

| Position | `cuda` `120v` Latency | `cuda` `400v` Latency | `cuda` `400v` Root / Top / Runner Visits | `cuda` `400v` Throughput | `eigenavx2` `120v` Latency |
| --- | ---: | ---: | --- | ---: | ---: |
| `9×9` opening | `165 ms` | `463 ms` | `407 / 180 / 180` | `879.0 visits/s` | `9,937 ms` |
| `9×9` midgame | `178 ms` | `342 ms` | `407 / 355 / 46` | `1,190.1 visits/s` | `8,172 ms` |
| `13×13` opening | `179 ms` | `539 ms` | `407 / 175 / 175` | `755.1 visits/s` | *(omitted)* |
| `13×13` midgame | `192 ms` | `498 ms` | `407 / 63 / 85` | `817.3 visits/s` | *(omitted)* |
| `19×19` opening | `189 ms` | `491 ms` | `407 / 140 / 140` | `828.9 visits/s` | `9,814 ms` |
| `19×19` midgame | *(not printed in summary)* | `522 ms` | `407 / 101 / 40` | `779.7 visits/s` | *(omitted)* |

---

## Key Conclusions & Chosen Defaults

1. **Matched 3-Position Speedup (`9×9` opening, `9×9` midgame, `19×19` opening):**
   - CPU `eigenavx2` `120v` (`n=3`): median **`9,814 ms`** (`13.2 visits/s` mean).
   - GPU `cuda` `120v` (same 3 positions: `165 / 178 / 189 ms`): median **`178 ms`** (**`~55.1×` faster** than CPU `120v`; all-6 GPU median `179 ms`).
   - GPU `cuda` `400v` (same 3 positions: `463 / 342 / 491 ms`): median **`463 ms`** (**`~21.2×` faster** than CPU `120v` while running `3.3×` deeper search; all-6 GPU median `495 ms`).
2. **VRAM Headroom:** Max sampled total device VRAM held at **`4,720 MiB`** (`+428 MiB` estimated delta above the `4,292 MiB` settled desktop idle baseline), leaving **`~7.5 GiB` free** on the `12 GiB` RTX 4070 alongside browser WebGL. Because `nvidia-smi` reports whole-device memory, this reflects estimated delta rather than isolated process RSS.
3. **Note on `nvidia-smi` delta sampling & startup timing:** In back-to-back daemon runs (`gpu-120` → `gpu-400`), the first run measured `+361 MiB` relative to its immediate pre-spawn snapshot; subsequent runs started before the driver finished reclaiming prior process memory, so max sampled total VRAM (`4,720 MiB`) minus the settled post-CPU idle baseline (`4,292 MiB`) gives the estimated steady-state delta of **`+428 MiB`**. Cold startup timings (`2,816 ms` GPU / `4,049 ms` CPU) are representative single-daemon figures from this run.
4. **Locked Server Visit Defaults (`apps/server/src/index.ts`):**
   - **`GPU_DEFAULT_MAX_VISITS = 400`** (sample max **`539 ms`** over `n=6` single queries; ~`0.9–1.0 s` estimated for two sequential `400`-visit analyses from single-query medians, before LLM narration or targeted probes, comfortably within our `<= 1.5 s` single-turn engine target; in the single `19×19` midgame sample, `topVisits = 101` and `runnerVisits = 40` met the `80` / `40` clamped floors).
   - **`CPU_DEFAULT_MAX_VISITS = 120`** (owner-confirmed linear `~9.8 s` cost on `eigenavx2`, paired with scale-invariant two-stage `brilliant` verification).
   - Override anytime via `KATAGO_MAX_VISITS` in `.env.local`.
5. **Implications for `#10 (Enriched Analysis, KataGo broker & Daoist intent)`:** With single-query latency around `0.2–0.5 s` on RTX 4070, KataGo search looks fast enough for bounded `AnalysisBroker` counterfactual queries (`2–3` uncached single-query probes of `~0.2–0.5 s` each would add roughly `0.5–1.5 s` on GPU, not yet benchmarked end-to-end).
