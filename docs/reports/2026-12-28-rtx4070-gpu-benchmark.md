# RTX 4070 CUDA vs. CPU `eigenavx2` KataGo + Human-SL Benchmark

> **Date:** `2026-12-28`
> **Related:** [Reports Index](./README.md) · [Architecture Re-Evaluation (`2026-12-28`)](./2026-12-28-architecture-mcp-enriched-analysis-review.md) · `#9 (GPU auto-discovery, brilliant & Platinum)` · `#10 (Enriched Analysis, KataGo broker & Daoist intent)`

## Hardware & Runtime Configuration

| Property | Value |
| --- | --- |
| **Host Environment** | WSL2 (`Ubuntu-24.04`, Linux x64) |
| **GPU** | `NVIDIA GeForce RTX 4070` (`12,282 MiB` VRAM, compute cap `8.9`, driver `610.88`) |
| **KataGo Version** | `v1.18.1` (`kata1-b18c384nbt-s9996604416-d4316597426.bin.gz` + `b18c384nbt-humanv0.bin.gz`) |
| **GPU Backend & Libs** | `cuda` (`cuda12.8-cudnn9.8.0` AppImage extracted, SHA256-verified PyPI runtime wheels in `data/katago/lib/`, zero `sudo`) |
| **GPU Config (`analysis.cfg`)** | `numAnalysisThreads = 1`, `numSearchThreads = 8`, `nnMaxBatchSize = 16`, `nnCacheSizePowerOfTwo = 18` |
| **CPU Fallback Config (`analysis.cpu.cfg`)** | `eigenavx2`, `numAnalysisThreads = 1`, `numSearchThreads = 4`, `nnMaxBatchSize = 8`, `nnCacheSizePowerOfTwo = 16` |
| **Baseline Desktop VRAM** | `4,292 MiB` used before CUDA load (`~7,990 MiB` free) |

Reproduce anytime via `node scripts/benchmark-katago.mjs` (synthetic positions only: `9×9`, `13×13`, `19×19` opening and midgame, fresh daemon per budget to prevent tree-cache bias, `includePolicy: true`, `includeOwnership: true`, `humanSLProfile: 'rank_10k'`).

---

## Aggregate Results

| Backend | `maxVisits` | Cold Startup | Median Latency | p95 Latency | Throughput | Peak VRAM (Total / Δ vs. idle) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `cuda` (RTX 4070) | `120` | `2,816 ms` | **`179 ms`** | **`192 ms`** | `718.9 visits/s` | `4,720 MiB` (`+428 MiB`) |
| `cuda` (RTX 4070) | `200` | `2,816 ms` | **`263 ms`** | **`286 ms`** | `792.6 visits/s` | `4,720 MiB` (`+428 MiB`) |
| `cuda` (RTX 4070) | `300` | `2,816 ms` | **`380 ms`** | **`499 ms`** | `793.6 visits/s` | `4,720 MiB` (`+428 MiB`) |
| **`cuda` (RTX 4070)** | **`400`** | `2,816 ms` | **`495 ms`** | **`539 ms`** | **`855.3 visits/s`** | **`4,720 MiB` (`+428 MiB`)** |
| `eigenavx2` (CPU) | `60` | `4,049 ms` | `6,045 ms` | `6,198 ms` | `11.3 visits/s` | — |
| `eigenavx2` (CPU) | **`120`** | `4,049 ms` | `9,814 ms` | `9,937 ms` | `13.2 visits/s` | — |

### Per-Position Latency & Visit Distribution (`cuda` `400` visits vs. `eigenavx2` `120` visits)

| Position | `cuda` `400v` Latency | Root / Top / Runner Visits | `cuda` Throughput | `eigenavx2` `120v` Latency |
| --- | ---: | --- | ---: | ---: |
| `9×9` opening | `463 ms` | `407 / 180 / 180` | `879.0 visits/s` | `9,937 ms` |
| `9×9` midgame | `342 ms` | `407 / 355 / 46` | `1,190.1 visits/s` | `8,172 ms` |
| `13×13` opening | `539 ms` | `407 / 175 / 175` | `755.1 visits/s` | *(omitted)* |
| `13×13` midgame | `498 ms` | `407 / 63 / 85` | `817.3 visits/s` | *(omitted)* |
| `19×19` opening | `491 ms` | `407 / 140 / 140` | `828.9 visits/s` | `9,814 ms` |
| `19×19` midgame | `522 ms` | `407 / 101 / 40` | `779.7 visits/s` | *(omitted)* |

---

## Key Conclusions & Chosen Defaults

1. **Speedup:** At `120` visits, RTX 4070 `cuda` is **~54.5× faster** (`179 ms` vs. `9,814 ms` median; `718.9` vs. `13.2 visits/s`). Even at `400` visits (`3.3×` deeper search), CUDA is **~19.8× faster** than CPU `120` visits.
2. **VRAM Headroom:** Peak dual-net CUDA VRAM held steady at **`4,720 MiB`** (`+428 MiB` above the `4,292 MiB` desktop idle baseline), leaving **`~7.5 GiB` free** on the `12 GiB` RTX 4070 alongside browser WebGL.
3. **Note on `nvidia-smi` delta sampling:** In back-to-back daemon runs (`gpu-120` → `gpu-400`), the first run measured `+361 MiB` delta relative to its immediate pre-spawn snapshot; subsequent runs started before the driver finished reclaiming prior process memory, so peak total VRAM (`4,720 MiB`) minus the settled post-CPU idle baseline (`4,292 MiB`) gives the accurate steady-state delta of **`+428 MiB`**.
4. **Locked Server Visit Defaults (`apps/server/src/index.ts`):**
   - **`GPU_DEFAULT_MAX_VISITS = 400`** (`p95 = 539 ms` single query; ~`1.0 s` for a full `beforeAnalysis` + `afterAnalysis` turn, well below the `<= 1.5 s` target and strong enough for reliable `topVisits`/`runnerVisits` on `19×19`).
   - **`CPU_DEFAULT_MAX_VISITS = 120`** (owner-confirmed linear `~9.8 s` cost on `eigenavx2`, paired with scale-invariant two-stage `brilliant` verification).
   - Override anytime via `KATAGO_MAX_VISITS` in `.env.local`.
5. **Implications for `#10 (Enriched Analysis, KataGo broker & Daoist intent)`:** With single-query latency around `0.2–0.5 s` on RTX 4070, KataGo search is no longer the bottleneck for bounded `AnalysisBroker` counterfactual queries (`2–3` multi-ply variation probes add `< 1.5 s` on GPU).
