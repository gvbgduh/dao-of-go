# Architecture Re-Evaluation: KataGo MCP/Tools, `Enriched Analysis`, Unassisted Distillation, Fellow Daoist Intent & GPU/`brilliant` Audit

> **Date:** `2026-12-28`
> **Reviewers:** Independent read-only consultations with **Opus 5.5** (`claude-opus-5-5-medium`), **Astra 6.3** (`gpt-6.3-astra`), and **Carbon** (`gemini-4-carbon-medium`), plus live WSL2 host hardware & CPU `KataGo v1.18.1` probes.
> **Related:** [Reports Index](./README.md) · [Multi-Model Mentor Validation (`M9-1 (Mentor validation & grounded counterfactuals)`)](../mentor-validation.md) · [Technical Design Overview](../design-overview.md) · `#7 (Player Game Guide & tutorials)` · `#8 (GitHub Pages blog & launch)` · `#9 (GPU auto-discovery, brilliant & Platinum)` · `#10 (Enriched Analysis, KataGo broker & Daoist intent)`.

---

## Executive Verdict

**All three reviewers unanimously recommend keeping the deterministic core (`packages/go-core`) and pre-pushed engine grounding as the always-on hot-path foundation**, evolving it into a **Hybrid Server-Mediated Bounded Query Architecture** behind a single **`Enriched Analysis`** setting — rather than switching to a pure MCP/tool-driven architecture or puncturing fail-closed CLI sandboxes (`codex`, `agy`).

Key decisions converged across all three reviews:

1. **Do NOT replace deterministic push with pure MCP/tool-calling.** Pre-pushed engine state guarantees `0` tool-skipping regressions, preserves `3`-way orthogonality (`Opponent Rank` / `Recommendation Level` / objective `TurnAssessment`), keeps turn latency to `1` LLM round-trip, and guarantees parity across `codex`, `agy`, Ollama, and BYOK.
2. **Add bounded KataGo queries via the server, not raw MCP inside CLI sandboxes.** Expose an internal `AnalysisBroker` / 2-pass structured JSON query loop (`probes` / `engineQueries`) gated by `go-core` legality checks, hard caps, position-revision binding, and disclosure policy. An optional native MCP transport can wrap that exact same broker in a later phase if external integration needs arise.
3. **Solve `Recommend OFF` accuracy via Deterministic Conceptual Distillation.** Compile KataGo's top PV and ownership diffs into coordinate-free tactical/strategic facts referencing only already-placed groups/stones, paired with a lightweight leak-guard backstop and banded quality outputs on explicit `"Analyze <coord>"` probes. Reject raw Private PV + regex guard as primary design due to semantic leaks.
4. **Let Fellow Daoists explain their own imperfect moves via a `Move Intent Card` (`DaoistIntentBrief`).** Anchor self-explanations to the move actually played using **rank-matched `humanSLProfile` continuation PVs**, 9-zone `ownership` deltas, `go-core` liberty/connectivity shifts, `sente`/`gote` urgency, and selection-time intent recording — surfacing `1–2` salient band-based facts (never raw winrate prose).
5. **Avoid flag sprawl with one `"Enriched Analysis"` preference.** Orthogonal to `Opponent Rank`, `Recommendation Level`, and `Recommend ON/OFF`.
6. **Fix two concrete root causes first (`#9 (GPU auto-discovery, brilliant & Platinum)`):** unlock the host's idle **RTX 4070 (`12 GiB` VRAM)** without requiring system-wide `ldconfig` CUDA installs, replace hardcoded `>= 100` visit gates in `brilliant` classification, and elevate `brilliant` visually with a luminous **Platinum** accent.

---

## Host Hardware & CPU/GPU Findings (Measured `2026-12-28`)

### Why the Host Was Running CPU `eigenavx2` Instead of the RTX 4070
Live probe of the WSL2 host:
- **GPU visible:** `NVIDIA GeForce RTX 4070`, `12,282 MiB` VRAM, compute capability `8.9`, driver `610.88` (`nvidia-smi` succeeds).
- **WSL driver library present:** `/usr/lib/wsl/lib/libcuda.so.1` exists.
- **Missing user-space CUDA runtime libraries:** `ldconfig -p` contains **neither** `libcudart.so`, `libcublas.so`, nor `libcudnn.so`, and `/etc/OpenCL/vendors` does not exist (WSL2 NVIDIA does not expose OpenCL ICDs).
- **Root cause:** `scripts/setup-katago.mjs` already pins `katago-v1.18.1-cuda12.8-cudnn9.8.0` (`sha256` verified), yet `autoBackend()` requires preinstalled `libcudart.so`, `libcublas.so`, and `libcudnn.so` in `ldconfig`, so it silently fell back to CPU `eigenavx2` (`data/katago/install.json`).

### Measured CPU `eigenavx2` Latency (`60` vs. `120` Visits)
Synthetic benchmark via persistent `KataGo v1.18.1` (`eigenavx2`, `b18c384nbt` + `b18c384nbt-humanv0`, `includePolicy: true`, `includeOwnership: true`, `humanSLProfile: 'rank_10k'`), run sequentially on the same board position (so the `120`-visit call reuses the `60`-visit search tree and measures the *incremental* second `+60` visits):

| Position & Budget | Elapsed Time | Root Visits | Top Move Visits | Returned `moveInfos` |
| --- | ---: | ---: | ---: | ---: |
| `9×9` · `60` visits (cold) | `4,890 ms` | `63` | `55` | `4` |
| `9×9` · `120` visits (warm `+60` reuse) | `4,282 ms` *(~`9.2 s` cold est.)* | `123` | `116` | `3` |
| `19×19` · `60` visits (cold) | `5,139 ms` | `63` | `28` | `7` |
| `19×19` · `120` visits (warm `+60` reuse) | `4,569 ms` *(~`9.7 s` cold est.)* | `123` | `65` | `11` |

### Why `brilliant` Was Never Triggered
In `packages/go-core/src/engine/assessment.ts`, `classifyMoveQuality` requires `bestMoveVisits >= 100 && playedMoveVisits >= 100` (plus `secondBestVisits >= 15`, `secondBestGap >= 2.5`, and `humanPolicy < 0.05`).
- At the CPU default of `60` visits (`apps/server/src/index.ts`), `>= 100` is **mathematically unreachable**.
- Even doubling total root visits to `120` on `19×19` yielded `topVisits = 65` — **still unreachable**, and even on CUDA at `120` total visits requiring `100` on `#1` plus `15` on `#2` leaves only `5` visits for the rest of the board.

---

## 1. Whole-Architecture Comparison: Push vs. Pure MCP vs. Hybrid Broker

| Dimension | Deterministic Push (Current) | Pure MCP / Tool-Driven | Hybrid Bounded Broker (Recommended) |
| --- | --- | --- | --- |
| Rules & legality correctness | Excellent (`go-core`) | Depends on enforcement | Excellent (`go-core`) |
| Guaranteed grounding | Excellent (`1.000` in `M9-1 (Mentor validation & grounded counterfactuals)`) | Model-dependent (tool-skipping risk) | Excellent |
| Ordinary turn latency | Predictable (`1` LLM call) | Variable (`2–4` LLM rounds) | Predictable (`1` call on normal turns) |
| Open-ended `Ask` & counterfactuals | Limited to root + named single moves | Excellent | Excellent |
| Computational cost & timeout control | Excellent | Difficult | Excellent |
| Unassisted (`Recommend OFF`) safety | Excellent | Difficult | Excellent (server disclosure gate) |
| Cross-provider parity (`codex`/`agy`/Ollama/BYOK) | Excellent | Uneven tool-calling quality | Excellent (structured JSON loop) |
| Fail-closed CLI sandbox | Intact (`deny-all`) | Punctured | Intact (`deny-all`) |

### Why Pre-Pushed State Remains the Right Baseline
- **Eliminates selective tool-skipping:** In the `120`-call empirical study (`M9-1 (Mentor validation & grounded counterfactuals)`), blind LLMs retracted `11–31` claims once engine lines were revealed. Pure tool-driving puts the model back in charge of *whether* to check the board — weaker models (or heavily styled personas) skip calls on "obvious-looking" traps and guess fluently. *(Note from **Astra 6.3**: for the blog post, be precise — the study directly proves engine grounding prevents contradictions vs. blind reading; it does not directly benchmark an autonomous tool-using agent.)*
- **Preserves the invariant:** *"Changing the narrator should never change the underlying Go truth."*
- **Preserves `3`-way orthogonality & rank calibration:** Pre-computing `candidateShortlist` at the opponent's `humanSLProfile` guarantees legal, rank-faithful play before the persona writes a word.

### Where Bounded Queries Strictly Outperform Push
Pre-pushed context covers the root position and top continuations, not arbitrary branching (`b ≈ 200`):
- Open-ended `Ask` (*"What if I attach, they hane, and I crosscut?"* — multi-ply hypothetical sequences).
- Comparing multiple user-named branches (*"A vs. B vs. C"*).
- Strategic tenuki/local-vs-global urgency (`avoidMoves` over the active quadrant).
- Deep post-game turning-point counterfactuals (*"Why did this fail 20 moves later?"*).
- Fellow Daoist follow-ups (*"Why not X?"* or *"What if I ignored your probe?"*).

### Server-Mediated Bounded Query Protocol (Zero Sandbox Puncture)
Do **not** expose raw KataGo MCP, GTP sockets, or binaries inside `codex` / `agy` sandboxes. Instead implement a provider-neutral internal **`AnalysisBroker`** using the existing strict JSON output mechanism:
1. **Pass 1 (Optional Query Intent):** Schema allows either `finalAnswer` or a capped list of typed requests (`explainPlayedMove`, `compareAlternatives`, `evaluateVariation`, `regionalAssessment`, `reviewTurningPoints`).
2. **Deterministic Gate:** Server validates every hypothetical move via `go-core` (including PSK), enforces hard caps (e.g., `1` extra round, `<= 3–4` probes, `<= 6–10` ply, server-chosen visit budget & deadline), binds to `gameRevision`, cancels on game advance, and filters outputs through `Recommend OFF` disclosure policy.
3. **Pass 2 (Final Grounded Synthesis):** Server removes the query field from the schema and supplies tagged evidence IDs; claims must cite pushed-fact or probe IDs, with graceful fallback to baseline evidence on timeout/error.
4. **Native MCP (Optional Phase 2):** If external MCP clients ever matter, wrap the exact same validated `AnalysisBroker` — never raw KataGo.

---

## 2. Unassisted Play Mode (`Recommend OFF`) — Accuracy Without Coordinate Leaks

| Approach | Pedagogical Grounding | Leak Resistance | Verdict |
| --- | --- | --- | --- |
| (a) Current omission | Moderate (LLM knows `scoreLoss`, guesses *why*) | High | Fallback only |
| (b) **Deterministic Conceptual Distillation** | **High** (PV & ownership diffs translated via `go-core`) | **Very high** (empty coords never enter prompt) | **Adopt as primary always-on baseline** |
| (c) Private PV + runtime leak guard | Highest internally | Low–medium (semantic leaks like *"the 3-3 point"* bypass regexes) | Reject as primary; keep regex check only as defense-in-depth |
| (d) Bounded tool + redaction | High on user-initiated `Ask` | High when distilled + banded | Pair with (b) under `Enriched Analysis` |

**Core design rule (Opus 5.5 & Astra 6.3):** *Never give the LLM a secret it isn't allowed to say.*
- **Reference existing stones/groups only** (e.g., *"your 4-stone southwest group containing C3"*), never empty intersections or future move targets.
- **3-tier provenance taxonomy (Astra 6.3):** distinguish **Verified** deterministic board facts (`go-core` captures, connections, liberties), **Estimated** KataGo evaluations (`scoreLoss`, ownership shifts), and **Inferred** strategic themes (variation consensus). Never promote an inference into a verified tactical fact.
- **Prevent binary-search mining on `"Analyze <coord>"` (Opus 5.5):** When `Recommend OFF` is active, return quality **bands** (*reasonable / questionable / mistake*) rather than *"this is the best move"* or exact ranking, and keep recommended continuations withheld.
- **Cross-turn hygiene (Astra 6.3):** Apply disclosure policy to conversation history, tool outputs, cached summaries, retries, and streamed responses so earlier assisted turns don't bleed hidden coordinates into later unassisted prompts.

---

## 3. Fellow Daoists Explaining Their Own Moves (`Move Intent Card` / `DaoistIntentBrief`)

When an `18k–9d` persona plays a human-like (sometimes non-superhuman) move `M`, feeding superhuman KataGo hindsight makes them sound robotic (*"My move was suboptimal"*). Anchor explanations to **`M` itself**:

| Signal | What It Unlocks |
| --- | --- |
| **Human-SL PV after `M` (at opponent's rank, 3–4 ply)** | The plan a player of that strength actually intends (not a `9p` refutation neither player saw). |
| **Strong-net `scoreLoss` & refutation** | Honesty guardrail: distinguishes original plan from retrospective concession (e.g., playful admission when greedy). |
| **9-zone `ownership` delta (before → after `M`)** | Big-picture trade-off: territory secured, influence built, enemy group pressured. |
| **`go-core` liberty & connectivity changes** | Concrete tactics: stabilizing a weak group, cutting, escaping atari, connecting. |
| **Opponent's prior threat & `sente`/`gote` urgency** | *"Answered your threat"* vs. *"ignored it to take a big point elsewhere"*. |
| **Human-SL prior concentration across ranks** | Authentic flavor: orthodox proverb vs. fighting gamble vs. classic kyu habit. |

**Selection-time intent persistence (Astra 6.3):** Record `{ selectedCandidateId, intent, supportingFactIds, acceptedTradeoff }` when the persona picks its move, validated against candidate evidence — so answering *"Why did you play there?"* later distinguishes original intent from deeper retrospective reading. Pass only **1–2 salient band-based facts** (no raw winrates or floats) mapped into Xianxia or Classic vocabulary so replies stay natural and characterful.

---

## 4. UX Packaging — Single `"Enriched Analysis"` Setting

With GPU acceleration, KataGo root search stops being the scarce resource; **LLM round-trips and latency** become the real budget. Keep four clean orthogonal controls — zero flag sprawl:
1. **`Opponent Rank`** (`Rank Override`) — who you play.
2. **`Recommendation Level`** (`Superhuman` or `20k–9d`) — whose board hints you see.
3. **`Recommend ON/OFF`** — fairness / spoiler disclosure policy.
4. **`Enriched Analysis`** *(new single toggle)* — analytical depth & multi-branch investigation.

| Capability | Always-On Baseline | `"Enriched Analysis"` ON |
| --- | :---: | :---: |
| Deterministic rules, scoring & `3`-way orthogonality | ✓ | ✓ |
| Auto-GPU (`~150–400` visits) / CPU fallback (`~60–80` visits) | ✓ | Higher deep-probe budgets |
| Scale-invariant `brilliant` classification + Platinum badge | ✓ | Extra top-2 verification probes |
| Verified groups/liberties + basic conceptual distillation (`Recommend OFF`) | ✓ | Tenuki / quadrant `avoidMoves` urgency probe |
| Explicit named-move probe (`"Analyze D4"`) | ✓ | Multi-branch 2-pass bounded `AnalysisBroker` loop |
| Basic played-move self-explanation (`DaoistIntentBrief`) | ✓ | Post-`M` Human-SL plan, `Δownership`, *"if ignored"* branch |
| Standard post-game review | ✓ | Deep counterfactual turning-point re-analysis |

On CPU-only hosts, `Enriched Analysis` stays usable with reduced internal caps and a concise one-line note — no extra sliders or flags.

---

## 5. Blog Post Narrative & Model-by-Model Highlights

### Sharp Thesis Lines for `#8 (GitHub Pages blog & launch)`
- **Headline (Astra 6.3):** *"The LLM Doesn't Know How to Play Go. That's Why Our Go Teacher Works."*
- **Core line (Opus 5.5):** *"The LLM is the voice, not the referee."*
- **Closing line (Astra 6.3):** *"Let the engine read the board. Let the language model read the room."*
- **Five-authority table:** deterministic core (*what is legal?*), KataGo (*what is strong?*), Human-SL (*what is human at this rank?*), server disclosure policy (*what may the learner discover alone?*), LLM persona (*how should the lesson feel?*).
- **Signature story arc (Carbon):** solving the *Unassisted-Play Paradox* — how conceptual distillation preserves grounded mentoring without spoiling the move.

### Reviewer-Specific Nuances
- **Opus 5.5 (`claude-opus-5-5-medium`):** Highlighted binary-search coordinate mining via `"Analyze <coord>"` in `Recommend OFF` (solved via quality bands), server-run probe citation validation, and shipping GPU CUDA/cuDNN redistributables into app-local cache with no `sudo`/`ldconfig`.
- **Astra 6.3 (`gpt-6.3-astra`):** Highlighted the blog precision note (grounded-vs-blind ≠ autonomous tool-calling benchmark), 3-tier evidence provenance (`Verified` / `Estimated` / `Inferred`), cross-turn disclosure hygiene (preventing old assisted turns from leaking into later unassisted prompts), selection-time persona intent persistence, and two-stage `brilliant` verification so identical played/best visits aren't double-counted.
- **Carbon (`gemini-4-carbon-medium`):** Highlighted concrete `ConceptualDelta` schema (existing-group anchors only), 9-zone `Δownership` + `avoidMoves` quadrant tenuki-urgency valuation, `tensorrt -> cuda -> eigenavx2` fallback ordering, and scale-invariant `brilliant` criteria spanning `60`, `120`, and `400` visits.

---

## 6. Converged Ticket Scopes (Next Session Starting Point)

- **`#9 (GPU auto-discovery, brilliant & Platinum)` — High Priority:** WSL2/Linux GPU auto-discovery wired directly into `./install.sh` / `scripts/setup.mjs` (upgrading existing CPU installs when GPU is present) + portable user-space CUDA/cuDNN (or TensorRT) redistributables with process-scoped `LD_LIBRARY_PATH` and CPU fallback; explicit server/`dao-of-go.service` startup logs (backend, GPU/VRAM, `maxVisits`, warm visits/sec, fallback reason); **CPU default `120` visits** + benchmark-driven GPU budgets; scale-invariant two-stage `brilliant` calibration; **Platinum** glowing light silver/white `brilliant` accent + **unified board/timeline color recalibration** (aligning `TurnTimelinePanel.tsx`'s `brilliant` Cyan / `good` Emerald / identical Rose `mistake`+`blunder` with `#board-legend-popover`'s `Gold → Purple → Blue → Green → Grey → Light Red → Dark Red` ladder and clarifying the `ⓘ` legend copy).
- **`#10 (Enriched Analysis, KataGo broker & Daoist intent)` — Scope Confirmed (Ready to Refine/Slice):** Deterministic conceptual distillation (`Recommend OFF` + leak guard + banded probes), **first-class `explainRecommendation`** (contrasting baffling `9d`/`Superhuman` recommendations against the learner's intuitive / lower-kyu `Human-SL` move via real PVs & leaf-node diffs), Fellow Daoist `Move Intent Card` (`DaoistIntentBrief` + selection-time intent), single **`Enriched Analysis`** setting, server-mediated bounded `AnalysisBroker` (2-pass structured JSON loop — explicitly still needed even at `120` CPU / `200–400` GPU root visits), and extended `mentor-validation.md` parity tests across `codex`, `agy`, Ollama, and BYOK. *(Native MCP explicitly deferred to optional phase 2.)*

### Owner Scope Refinements (`2026-12-28`)
- **CPU visit budget:** Owner accepted `~9s` cold linear scaling on weaker hardware — CPU default set to **`120`** visits (still requiring scale-invariant two-stage `brilliant` verification since `19×19` `topVisits` was `65` at `120` total visits).
- **Installer & observability:** GPU auto-discovery/provisioning must hook into `./install.sh` (`scripts/setup.mjs`), with crisp backend/GPU/throughput/fallback logs on server startup.
- **Color mismatch caught:** Previously `MatchView.tsx`'s `ⓘ` `#board-legend-popover` showed `Gold` optimal → `Purple` strong → `Blue` solid → `Green` playable/small inaccuracy → `Grey` mistake → `Light Red` bad → `Dark Red` severe blunder, while `TurnTimelinePanel.tsx` used a separate `MoveQuality` palette (`brilliant` Cyan, `good` Emerald, `mistake` & `blunder` identical Rose). Both scales will be unified around **Platinum** (`brilliant`) → **Gold** (`optimal`) with clearer `ⓘ` legend descriptions.
- **Why `120+` root visits does NOT replace `AnalysisBroker`:** **Astra 6.3**'s review confirms deeper root search only improves the *current root estimate* — it cannot anticipate arbitrary hypothetical branches or contrast a baffling `9d`/`Superhuman` recommendation against whichever intuitive move a learner had in mind. On-demand bounded broker queries (`explainRecommendation` + `explainPlayedMove` + `evaluateVariation`) directly serve the app's core goal of helping players *learn why*.
- **`Enriched Analysis` default & retirement path:** Ship **ON by default** (`enrichedAnalysis: true`) with an explicit UI description noting **higher token use / extra round-trips** (toggleable OFF anytime for lean usage or slower CPU hosts); if live play and validation show a dramatic leap in learning quality, retire the non-enriched fallback toggle later to avoid lasting flag sprawl.
