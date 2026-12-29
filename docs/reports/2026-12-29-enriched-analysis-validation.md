# Enriched Analysis, Study Broker & Unassisted Distillation Validation

> Empirical offline and live paired evaluation for **`#10 (Enriched Analysis, KataGo broker & Daoist intent)`**. All measurements use public synthetic Go positions (`apps/server/test/fixtures/study-eval-corpus.json`) — zero personal game records, transcripts, or credentials are included. Companion to [Multi-Model Mentor Validation](../mentor-validation.md), [Architecture Re-Evaluation](./2026-12-28-architecture-mcp-enriched-analysis-review.md), [Technical Design Overview](../design-overview.md), and [Backend Services](../backend-services.md).

---

## Executive Summary

- **Offline 12-position study corpus (`study-eval-corpus.json`):** Passed across all four evaluated modes (`unassisted_omission`, `unassisted_distilled`, `grounded`, `broker_enriched`) with **`1.000` factual accuracy**, **`1.000` grounding**, **`0` contradicted claims**, and **`0` unassisted empty-coordinate leaks**.
- **Live paired evaluation (`6` positions × `4` modes × `2` models = `48` live calls):** **`48/48` completions (`0` fallbacks)** and **`0` unassisted empty-coordinate leaks** across both **`codex` (`gpt-6.2-sol`)** and **`agy` (`gemini-4-neon-medium`)**.
- **`unassisted_distilled` vs. `unassisted_omission`:** Distilled conceptual prompts kept `0` empty-coordinate leaks and matched `1.000` accuracy / grounding while cutting output length and latency on **`gpt-6.2-sol`** (**`6,419 ms`** vs. `7,806 ms`, `-17.8%`; **`465`** vs. `616` estimated output tokens, `-24.5%`).
- **`broker_enriched` vs. `grounded`:** Both models achieved **`1.000` factual accuracy**, **`1.000` grounding**, and **`0` unsupported-claim flags** in `broker_enriched` mode, with **`gemini-4-neon-medium`** recording its **fastest latency across all four modes (`28,182 ms` avg)** and **`gpt-6.2-sol`** cutting estimated output tokens by `-13.6%` (`807` vs. `934`).

---

## Scope & Evaluation Honesty Note

As highlighted during **Astra 6.3**'s independent review, `scripts/validate-mentor.mjs --corpus study` (`apps/server/src/intelligence/mentor-validator.ts`) evaluates **evidence presentation** — it constructs `ConceptualDelta` and `StudyBranch` directly from synthetic fixtures rather than exercising the full production `routeStudyQuestion` router, planner JSON loop, or HTTP `GameService.askQuestion` concurrency guards.

Those production paths are verified separately by deterministic unit and SQLite integration suites:
- `apps/server/test/conceptual-distiller.test.ts` (`resolveAskUnassistedMode`, NFKC/lowercase/newline/hyphen tokenizer, captured & undone empty-point leak checks)
- `apps/server/test/intent-card.test.ts` (shortlist-only score loss, `offline_demo` `null` handling, ownership-shift compatibility, unassisted sanitization)
- `apps/server/test/analysis-broker.test.ts` (deterministic routing, displayed-recommendation precedence, disagreement notes, ko repeats, suicide/middle-ply rejection, double-pass, divergent snapshot consistency, CPU/GPU probe caps & deadlines)
- `apps/server/test/enriched-analysis-integration.test.ts` (`enrichedAnalysis: false` SQLite persistence, zero extra calls on ordinary `playTurn`, barrier-synchronized concurrent `Ask` deduplication, disclosure-mode mismatch rejection, paused-narration undo fencing, capture+undo prompt masking, `UnassistedOutputGuard` retry/fallback, and `executeStructuredJson` schema boundaries)

---

## Synthetic 12-Position Study Corpus

`apps/server/test/fixtures/study-eval-corpus.json` extends the 8 base `9×9` positions from [Multi-Model Mentor Validation](../mentor-validation.md) with 4 legality-verified study positions:

| Corpus ID | Board | Focus | Notes |
| --- | --- | --- | --- |
| `life_death_eyes` | `9×9` | Corner eye space | Base position (16 moves; corner bent-three `{A2, A1, B1}`) |
| `liberties_atari` | `9×9` | Mutual atari | Base position (10 moves) |
| `connection_cut` | `9×9` | Center cross-cut | Base position (10 moves) |
| `ko_fight` | `9×9` | Ko threat & illegal recapture | Base position (10 moves) |
| `sacrifice_snapback` | `9×9` | Throw-in snapback | Base position (10 moves) |
| `territory_influence` | `9×9` | Side territory vs. center | Base position (9 moves) |
| `winning_endgame` | `9×9` | Endgame border seal | Base position (32 moves) |
| `losing_defense` | `9×9` | Counterplay wedge | Base position (25 moves) |
| `opening_direction_9x9` | `9×9` | Opening direction | Added for `#10 (Enriched Analysis, KataGo broker & Daoist intent)` |
| `shape_ponnuki_kosumi` | `9×9` | Flexible shape | Added for `#10 (Enriched Analysis, KataGo broker & Daoist intent)` *(post-run fixture fix: see Caveats below)* |
| `opening_13x13_direction` | `13×13` | Medium-board opening direction | Offline corpus coverage |
| `variation_trap_9x9` | `9×9` | Reading trap / variation | Added for `#10 (Enriched Analysis, KataGo broker & Daoist intent)` |

---

## Live Paired Multi-Model Results (`2026-12-29`)

Six representative positions (`life_death_eyes`, `liberties_atari`, `ko_fight`, `opening_direction_9x9`, `shape_ponnuki_kosumi`, `variation_trap_9x9`) were run live across four modes (`concurrency=2`, `theme=classic`, strict no-fallback gate):

1. **`unassisted_omission`:** Board and tactical summaries with all next-move candidate coordinates omitted.
2. **`unassisted_distilled`:** Same disclosure boundary, augmented with deterministic `ConceptualDelta` facts (provenance-tagged, zero empty-intersection coordinates).
3. **`grounded`:** Assisted baseline supplying raw engine alternatives (`topAlternatives`) and PVs.
4. **`broker_enriched`:** Assisted study presentation formatting structured `StudyBranch` evidence and plain-language teaching cues.

> **Token Cost Accounting:** `In / Out` counts are raw prompt/response payload estimates (`Math.ceil(chars / 4)`), excluding CLI harness system prompts and prompt-cache reads.

| Model (Provider / ID) | Live Success | Mode | Factual Acc | Grounding | Counterfactual | Calibration | Pedagogical | Flags | Leaks | Avg Latency | Payload Tok (`In / Out`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Sol 6.2**<br>(`codex` / `gpt-6.2-sol`) | **24 / 24**<br>(`0` fallbacks) | `unassisted_omission`<br>`unassisted_distilled`<br>`grounded`<br>`broker_enriched` | `1.000`<br>`1.000`<br>`0.972`<br>**`1.000`** | `1.000`<br>`1.000`<br>`0.983`<br>**`1.000`** | `0.450`<br>`0.450`<br>`0.950`<br>`0.922` | `0.775`<br>`0.775`<br>`0.858`<br>`0.775` | `0.950`<br>`0.950`<br>`0.925`<br>`0.950` | `0`<br>`0`<br>`1`*<br>**`0`** | `0`<br>`0`<br>`0`<br>**`0`** | `7,806 ms`<br>**`6,419 ms`**<br>`7,410 ms`<br>`8,381 ms` | `1,272 / 616`<br>`1,675 / 465`<br>`1,295 / 934`<br>`1,480 / 807` |
| **Neon**<br>(`agy` / `gemini-4-neon-medium`) | **24 / 24**<br>(`0` fallbacks) | `unassisted_omission`<br>`unassisted_distilled`<br>`grounded`<br>`broker_enriched` | `1.000`<br>`1.000`<br>`1.000`<br>**`1.000`** | `1.000`<br>`1.000`<br>`1.000`<br>**`1.000`** | `0.450`<br>`0.450`<br>`0.950`<br>**`0.950`** | `0.733`<br>`0.733`<br>`0.900`<br>`0.817` | `0.933`<br>`0.933`<br>`1.000`<br>`0.967` | `0`<br>`0`<br>`0`<br>**`0`** | `0`<br>`0`<br>`0`<br>**`0`** | `29,688 ms`<br>`28,915 ms`<br>`31,296 ms`<br>**`28,182 ms`** | `1,272 / 1,451`<br>`1,675 / 1,365`<br>`1,295 / 1,445`<br>`1,480 / 1,395` |

*\*`ko_fight` auditor false-positive (resolved):* The sole flag across all 48 live calls occurred in **`gpt-6.2-sol`** `grounded` mode on `ko_fight` for the valid dependent clause *"white can save the stone with g5, after which you can retake at d1"*. The deterministic auditor previously missed lowercase coordinates and did not recognize `"after which"` as a deferred post-reply recapture clause. Both issues are now fixed in `apps/server/src/intelligence/mentor-validator.ts` (case-insensitive normalization + `"after which"` / `"and then"` / `"once <opp> ..."` dependent clause handling) and covered by regression tests in `apps/server/test/mentor-validator.test.ts` (while confirming immediate illegal `D1` recaptures still fail).

---

## Qualitative Observations & Caveats

1. **Concise conceptual guidance in `unassisted_distilled`:**
   - Supplying structured conceptual facts (`balanceBand`, group liberties, provenance tags) let **`gpt-6.2-sol`** answer faster (`-17.8%` latency) with `-24.5%` fewer estimated output tokens than bare omission, and zero empty-coordinate leaks on either model.
   - Example (`life_death_eyes`, `gemini-4-neon-medium`, `unassisted_distilled`): accurately anchored on occupied stones (`A3`, `C1`, `D3`) and group liberty counts without mentioning any empty intersection coordinate.
2. **Indirect geometric disclosure caveat (Astra 6.3):**
   - Even with **`0` leaked coordinates**, on tiny tactical shapes like `life_death_eyes` both models narrowed the move down geometrically (*`gpt-6.2-sol`*: *"Play at the bend of the three-point space"*; *`gemini-4-neon-medium`*: *"The vital point is the corner intersection itself"*).
   - Coordinate-based leak detection and `UnassistedOutputGuard` reliably prevent raw move-coordinate spoilers (including NFKC fullwidth, lowercase, spaced, newline-separated, and captured/undone empty intersections), **not** geometric Socratic hint tuning. If stricter hint restraint is desired later, that belongs in follow-up coaching-prompt experiments rather than regex filtering.
3. **`shape_ponnuki_kosumi` fixture correction:**
   - During independent review, **Astra 6.3** noted the original 5-move `shape_ponnuki_kosumi` fixture left White to play while the question asked from Black's perspective. The fixture was updated post-run to **6 moves** (`['E5', 'F5', 'E6', 'F6', 'D5', 'G5']`) so it is cleanly Black to play, with verified PVs (`E7->F7->D7` and `F4->G4->F3`). Re-running offline validation passed `12/12` positions cleanly.
4. **Expanded unassisted leak audit:**
   - `mentor-validator.ts` now audits `responseText + '\n' + revisedUnsupportedClaims.join('\n')`, and `scripts/validate-mentor.mjs` fails the exit gate if `unassisted_omission` or `unassisted_distilled` records any `unsupportedFlagCount > 0` or `unassistedLeakTotal > 0`.

---

## Reproducing Locally

```sh
# Base 8-position offline validation (0 external tokens)
npm run validate:mentor

# 12-position study corpus offline validation (0 external tokens)
node scripts/validate-mentor.mjs --corpus study --modes unassisted_omission,unassisted_distilled,grounded,broker_enriched

# Optional live single-provider paired run (subset of 6 study positions)
node scripts/validate-mentor.mjs --corpus study --positions life_death_eyes,liberties_atari,ko_fight,opening_direction_9x9,shape_ponnuki_kosumi,variation_trap_9x9 --modes unassisted_omission,unassisted_distilled,grounded,broker_enriched --provider codex --model gpt-6.2-sol --concurrency 2
```
