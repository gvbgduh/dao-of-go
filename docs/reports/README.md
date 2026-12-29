# Dao of Go — Architecture & Evaluation Reports

Index of empirical evaluations, multi-model architecture reviews, and hardware/stack analyses for **Dao of Go**. Companion to [Enriched Analysis & Bounded KataGo Broker](../enriched-analysis-broker.md), [Technical Design Overview](../design-overview.md), and [Backend Services](../backend-services.md).

## Reports Index

| Date | Report | Scope & Key Outcome |
| --- | --- | --- |
| `2026-12-29` | [Enriched Analysis, Study Broker & Unassisted Distillation Validation](./2026-12-29-enriched-analysis-validation.md) | Offline 12-position corpus + 48-call live paired evaluation (**Sol 6.2** `gpt-6.2-sol` & **Neon** `gemini-4-neon-medium`) for `#10 (Enriched Analysis, KataGo broker & Daoist intent)`: `48/48` completions, `0` unassisted empty-coord leaks, `1.000` `broker_enriched` accuracy & `0` flags on both models, `-24.5%` output tokens on `gpt-6.2-sol` `unassisted_distilled`, plus honest scope/indirect-disclosure caveats. |
| `2026-12-28` | [RTX 4070 CUDA vs. CPU `eigenavx2` KataGo + Human-SL Benchmark](./2026-12-28-rtx4070-gpu-benchmark.md) | Empirical GPU vs. CPU benchmark (`#9 (GPU auto-discovery, brilliant & Platinum)`): matched 3-position CUDA `120v` **`~55.1×`** faster than CPU `120v` (`178 ms` vs. `9,814 ms` median); locks `GPU_DEFAULT_MAX_VISITS = 400` (matched `463 ms` / `~21.2×` vs. CPU `120v`, sample max `539 ms`, **`855.3 visits/s`**, **`+428 MiB`** estimated VRAM delta) and `CPU_DEFAULT_MAX_VISITS = 120`. |
| `2026-12-28` | [Architecture Re-Evaluation: KataGo MCP/Tools, Enriched Analysis, Unassisted Distillation, Fellow Daoist Intent & GPU/Brilliant Audit](./2026-12-28-architecture-mcp-enriched-analysis-review.md) | 3-model review (**Opus 5.5**, **Astra 6.3**, **Carbon**) + measured WSL2 RTX 4070 / CPU `eigenavx2` findings; recommends keeping deterministic push + adding a server-mediated bounded query broker behind one `Enriched Analysis` setting, deterministic conceptual distillation for `Recommend OFF`, `Move Intent Card` for Fellow Daoists, and GPU auto-discovery + scale-invariant `brilliant` calibration (Platinum accent). Tracks `#9 (GPU auto-discovery, brilliant & Platinum)` and `#10 (Enriched Analysis, KataGo broker & Daoist intent)`. |
| `2026-12-20` | [Multi-Model Mentor Validation & Trust Evaluation](../mentor-validation.md) | `120` live evaluations across **Opus 5.5**, **Neon**, **Carbon**, **Sol 6.2**, and **Astra 6.3** (`M9-1 (Mentor validation & grounded counterfactuals)`); `1.000` grounded factual accuracy and `0` contradicted claims vs. `11–31` blind retractions per model. |
| `2026-12-19` | [Go Rules & Engine Stack Analysis](../m1-1-go-stack-analysis.md) | Deterministic Go core library evaluation, `KataGo + Human-SL` architecture lock, and cross-model review record (`M1-1 (Go rules & assessor analysis)` / `M1-5 (Cross-model design review)`). |

## Maintenance

- Add every new empirical benchmark, hardware probe report, or multi-model architectural review to this folder with a `YYYY-MM-DD-<slug>.md` filename and add its row to the table above.
- Keep all reports strictly privacy-safe (synthetic fixtures and aggregate host specs only — zero personal game records, transcripts, or credentials).
- Always pair task/decision/issue IDs with a concise 2–5 word description outside dedicated table `ID` columns.
