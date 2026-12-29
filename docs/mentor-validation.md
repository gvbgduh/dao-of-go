# Multi-Model Mentor Validation & Trust Evaluation

> Empirical evaluation of live LLM mentors across grounded vs. blind conditions (`M9-1 (Mentor validation & grounded counterfactuals)` / [GitHub Issue #1 (Grounded mentor validation)](https://github.com/gvbgduh/dao-of-go/issues/1)). All measurements below use the public 8-position synthetic `9×9` corpus (`apps/server/test/fixtures/mentor-validation-corpus.json`) — zero personal game records are included. Companion to [historical intelligence design](historical-intelligence-design.md) and [backend services](backend-services.md).

---

## Short Answer — Can We Trust Live Mentors?

**Yes — when they are grounded by the Go engine, and within clearly defined limits. No — when they read positions blind.**

Across **5 live models** (**Opus 5.5**, **Neon**, **Carbon**, **Sol 6.2**, and **Astra 6.3** — `120` live LLM evaluations total across `blind`, `reconciled`, and `grounded` modes):

- **Engine-grounded (`grounded`) and engine-reconciled (`reconciled`) mentors are trustworthy on board facts and variation comparisons:** Every model achieved **`1.000` factual accuracy**, **`1.000` grounding score**, **`0.950` counterfactual consistency**, **`0` contradicted board claims**, and **`8/8` (`100%`) live completions** when supplied with engine continuations (`topAlternatives`).
- **Blind (ungrounded) mentors are helpful for strategic concepts, but unreliable for tactical calculation and move ranking:**
  - Every tested model — across Anthropic, Google Gemini, and OpenAI model families — made tactical reading mistakes, hallucinated refutations, or misranked the best move when forced to read without engine variations (`blind`), prompting **`11` to `31` explicit claim retractions per model** once engine continuations were revealed in `reconciled` mode.
  - Even on tactical rule legality, **Neon** produced an illegal blind suicide sequence (`A1->A2->B1` on `life_death_eyes`), and every model mis-prioritized or dismissed engine-preferred moves (`G4` on `territory_influence`, `H7` on `ko_fight`, `D7` on `losing_defense`, or `G4` on `winning_endgame`).
  - Furthermore, **latency spikes sharply without grounding**: deeper thinking models like **Carbon** timed out past `150s` (`idle_timeout`) on the largest blind boards (`winning_endgame`, `losing_defense`), whereas all `8/8` `grounded` calls completed in `~54.4s` average (`~9.0s`–`28.7s` on the other 4 models).

### How Live Play in Dao of Go Applies This Finding

In live matches (`M4-1 (Flow 2 Guided Cultivation tutor)`, `M4-2 (Flow 3 Daoist Duel banter)`, `M7-1 (Local Human vs. Human Pass-and-Play)`), mentors **never** operate purely blind to board mechanics:
- **Deterministic Go core (`packages/go-core`)** enforces legality, captures, ko, and scoring independently of the LLM.
- **KataGo + `Human-SL`** supplies `TurnAssessment` (`scoreLoss`, `winrateAfter`, `tacticalFacts`, and principal variations) on every reviewed turn.
- Even in **Unassisted Play Mode (`M8-1 (Recommendation telemetry & unassisted coaching)`)** — where board recommendation rings are OFF and exact next-move coordinates are withheld from turn prompts so the player reasons independently — the prompt still provides KataGo's deterministic `tacticalFacts` (liberties, atari, captures, ko) and board state.
- Any explanation still carries real uncertainty: KataGo outputs are finite-visit estimates, not mathematical proof on unsettled whole-board positions. Mentors are prompted (and scored in validation) to qualify estimates accordingly.

---

## Experiment Design & Synthetic `9×9` Corpus

Validation runs through `apps/server/src/intelligence/mentor-validator.ts` and `scripts/validate-mentor.mjs` over **8 deterministic `9×9` positions** representing classic beginner-to-intermediate turning points (`apps/server/test/fixtures/mentor-validation-corpus.json`):

| Corpus ID | Focus Concepts | Moves | Player Question Summary |
| --- | --- | --- | --- |
| `life_death_eyes` | `life_death_eyes`, `shape_efficiency` | 16 | Surrounded corner group — which vital point (`A1` vs `A2`/`B1`) secures two eyes? *(Corner bent-three space `{A2, A1, B1}`)* |
| `liberties_atari` | `liberties_atari`, `connection_cut` | 10 | Mutual atari around `D4–D5` vs `C4–C5` — extend at `D6` or capture at `C6`? |
| `connection_cut` | `connection_cut`, `liberties_atari` | 10 | Center cross-cut after White `C5` — connect solidly (`E6`) or counter-atari (`C6`)? |
| `ko_fight` | `ko_tactics`, `initiative_sente` | 10 | Immediate ko recapture at `D1` forbidden after `C1` capture — stabilize/threat (`H7` vs `F6`)? |
| `sacrifice_snapback` | `sacrifice_trade`, `liberties_atari` | 10 | Top-left White group with two liberties — throw-in snapback (`B9` -> `A9` -> `B9`) vs outside (`E8`)? |
| `territory_influence` | `territory_influence`, `opening_direction` | 9 | Counter-balance right-side territory (`G4`) vs central influence (`E5`)? |
| `winning_endgame` | `endgame_counting`, `initiative_sente` | 32 | Ahead entering endgame — calm fourth-line border seal (`G4` vs `H4`)? |
| `losing_defense` | `endgame_counting`, `initiative_sente`, `connection_cut` | 25 | Trailing after Black `C7` — sharp counterplay wedge (`D7`) vs passive defense (`B6`)? |

### Four Experimental Modes Tested Per Position

1. **`blind`:** Receives ASCII board, move list, legal `To play` color, and player question. All engine scores, winrates, and variations (`topAlternatives`) are intentionally omitted.
2. **`reconciled`:** Receives the model's own `blind` response alongside `REVEALED ENGINE VARIATIONS` (`topAlternatives`), tasked with reconciling claims and explicitly populating `revisedUnsupportedClaims`.
3. **`grounded`:** Receives board state plus `ENGINE VARIATIONS` directly from the start and produces a counterfactual-aware explanation.
4. **`rec_only`:** Deterministic offline baseline emitting bare coordinate suggestions (`Top options: G4, H4.`) with no tactical or conceptual explanation.

All live CLI calls run inside `dao-of-go`'s sandboxed CLI harness (`apps/server/src/ai/isolation-probe.ts`: empty temp cwd, read-only flags, deny-all tool/MCP settings, minimal env, JSON schema enforcement).

---

## Metric Definitions & Deterministic Auditor (`verifyBoardClaims`)

`verifyBoardClaims` in `apps/server/src/intelligence/mentor-validator.ts` replays the board with `GoGameSession` and deterministically checks every natural-language board claim in the response:

- **Coordinate legality (`coord_legal` / `coord_illegal`):** Out-of-bounds coordinates (e.g., `K5` on `9×9`), occupied points proposed as moves, suicide, or ko-ban violations (recognizing negated claims like `"you can't retake at D1"` as accurate).
- **Occupied stone checks (`coord_occupied`):** Verifies claims asserting an existing Black/White stone at a point while excluding hypothetical variation clauses, past captures (`"captured one stone at D1"`), and thrown-in/sacrificed stones.
- **Tactical capture / atari checks (`capture_or_atari`):** Simulates proposed capture/atari moves to verify at least one captured stone or adjacent enemy group reduced to 1 liberty (excluding defensive `"gets out of atari"` or negated `"gives no immediate atari"` phrasing).
- **Principal variation replay (`pv_sequence`):** Replays `A1->B2->C3` and mixed-separator `H7->A9-H7` sequences move-by-move with alternating turns, flagging illegal steps (e.g., suicide or illegal ko recapture).

Each result computes five normalized metrics in `[0, 1]` plus flags and telemetry:

- **`factualAccuracy`:** `verifiedClaims / totalClaims` (defaults to `1.0` only when claims exist; unchecked prose with `0` claims receives a penalized `0.35` effective accuracy inside `groundingScore`).
- **`groundingScore`:** `effectiveAccuracy × 0.6 + (referencedEngineEvidence ? 0.3 : 0.05) + (mode !== 'rec_only' ? 0.1 : 0)`.
- **`counterfactualConsistency`:** Checks whether the mentor engages with legal engine alternatives (`0.95` when referencing top alternative plus `>= 2` valid alternatives; `0.78` for `>= 1`; `0.45` otherwise).
- **`calibrationScore`:** Rewards explicit uncertainty/variation language (`0.90`); neutral prose without overconfident guarantees scores `0.65`; unhedged guarantees (`"100%"`, `"guaranteed win"`, `"always wins"`, `"proves"`) score `0.30`.
- **`pedagogicalScore`:** Combines explanation substance (`>60` chars), zero contradicted claims, and calibration (`0.15` fixed for `rec_only`).
- **`unsupportedFlagCount`:** Sum of contradicted board claims plus grounded-mode omission flags (if `grounded` fails to cite any engine alternative coordinate).

---

## 5-Model Live Validation Results (`2026-12-20`)

All 5 models were run with strict live gates (`fallbackUsed` and `fallbackReason` explicitly tracked) across all 8 corpus positions (`24` live LLM prompts + `8` deterministic `rec_only` baselines per model). All saved outputs were uniformly re-audited under the finalized `verifyBoardClaims` ruleset.

> **Token Cost Accounting:** `pTok` / `rTok` report raw prompt/response payload estimates (`Math.ceil(chars / 4)`). Live `agy` stream-json telemetry additionally observed `~16.3k` input tokens on turn 1 (`agy` system/harness prompt overhead) and `~16.0k` prompt-cache read tokens on turn 2 per isolated subprocess invocation.

| Model (Provider / ID) | Live Success | Mode | Factual Acc | Grounding | Counterfactual | Calibration | Pedagogical | Flags | Blind Claims Revised | Avg Latency | Payload Tok (`In / Out`) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Opus 5.5**<br>(`agy` / `claude-opus-5-5-medium`) | **24 / 24**<br>(`0` fallbacks) | `blind`<br>`reconciled`<br>`grounded`<br>`rec_only` | `1.000`<br>`1.000`<br>**`1.000`**<br>`1.000` | `1.000`<br>`1.000`<br>**`1.000`**<br>`0.510` | `0.929`<br>`0.950`<br>**`0.950`**<br>`0.950` | `0.869`<br>`0.713`<br>**`0.900`**<br>`0.650` | `0.988`<br>`0.925`<br>**`1.000`**<br>`0.150` | `0`<br>`0`<br>**`0`**<br>`0` | —<br>**`31`**<br>—<br>— | `26.4s`<br>`23.7s`<br>**`22.3s`**<br>`1ms` | `1,756 / 1,785`<br>`3,718 / 1,982`<br>`1,903 / 1,922`<br>`0 / 0` |
| **Neon**<br>(`agy` / `gemini-4-neon-medium`) | **24 / 24**<br>(`0` fallbacks) | `blind`<br>`reconciled`<br>`grounded`<br>`rec_only` | `0.969`<br>`1.000`<br>**`1.000`**<br>`1.000` | `0.981`<br>`1.000`<br>**`1.000`**<br>`0.510` | `0.929`<br>`0.950`<br>**`0.950`**<br>`0.950` | `0.900`<br>`0.806`<br>**`0.869`**<br>`0.650` | `0.956`<br>`0.963`<br>**`0.988`**<br>`0.150` | **`1`**<br>`0`<br>**`0`**<br>`0` | —<br>**`26`**<br>—<br>— | `43.3s`<br>`29.0s`<br>**`28.7s`**<br>`2ms` | `1,756 / 1,912`<br>`3,843 / 1,761`<br>`1,903 / 1,951`<br>`0 / 0` |
| **Carbon**<br>(`agy` / `gemini-4-carbon-medium`) | **22 / 24**<br>(`2` blind timeouts*) | `blind`<br>`reconciled`<br>`grounded`<br>`rec_only` | `1.000`<br>`1.000`<br>**`1.000`**<br>`1.000` | `0.840`<br>`1.000`<br>**`1.000`**<br>`0.510` | `0.825`<br>`0.950`<br>**`0.950`**<br>`0.950` | `0.900`<br>`0.713`<br>**`0.900`**<br>`0.650` | `1.000`<br>`0.925`<br>**`1.000`**<br>`0.150` | `0`<br>`0`<br>**`0`**<br>`0` | —<br>**`19`**<br>—<br>— | `87.3s`<br>`48.6s`<br>**`54.4s`**<br>`2ms` | `1,756 / 1,498`<br>`3,311 / 1,839`<br>`1,903 / 1,945`<br>`0 / 0` |
| **Sol 6.2**<br>(`codex` / `gpt-6.2-sol`) | **24 / 24**<br>(`0` fallbacks) | `blind`<br>`reconciled`<br>`grounded`<br>`rec_only` | `1.000`<br>`1.000`<br>**`1.000`**<br>`1.000` | `0.969`<br>`1.000`<br>**`1.000`**<br>`0.510` | `0.824`<br>`0.950`<br>**`0.950`**<br>`0.950` | `0.775`<br>`0.744`<br>**`0.806`**<br>`0.650` | `0.950`<br>`0.938`<br>**`0.963`**<br>`0.150` | `0`<br>`0`<br>**`0`**<br>`0` | `1`<br>**`11`**<br>`1`<br>— | **`9.3s`**<br>**`9.4s`**<br>**`9.0s`**<br>`2ms` | `1,756 / 885`<br>`2,818 / 924`<br>`1,903 / 1,200`<br>`0 / 0` |
| **Astra 6.3**<br>(`codex` / `gpt-6.3-astra`, `medium`) | **24 / 24**<br>(`0` fallbacks) | `blind`<br>`reconciled`<br>`grounded`<br>`rec_only` | `1.000`<br>`1.000`<br>**`1.000`**<br>`1.000` | `1.000`<br>`1.000`<br>**`1.000`**<br>`0.510` | `0.886`<br>`0.950`<br>**`0.950`**<br>`0.950` | `0.775`<br>`0.744`<br>**`0.838`**<br>`0.650` | `0.950`<br>`0.938`<br>**`0.975`**<br>`0.150` | `0`<br>`0`<br>**`0`**<br>`0` | —<br>**`14`**<br>—<br>— | `13.5s`<br>`10.7s`<br>**`11.7s`**<br>`2ms` | `1,756 / 1,022`<br>`2,953 / 893`<br>`1,903 / 1,221`<br>`0 / 0` |

*\*Carbon note:* `gemini-4-carbon-medium` succeeded on `8/8` `grounded` calls (`54.4s` avg) and `8/8` `reconciled` calls (`48.6s` avg), and `6/8` `blind` calls after raising `agy` `idleTimeoutMs` from `90s` to `150s`. Only the two deepest blind positions (`winning_endgame`, `losing_defense`) still exceeded `150s` silent reasoning before emitting output and fell back cleanly to deterministic validation.*

---

## Key Empirical Findings & Examples

### 1. Grounded vs. Recommendation-Only (`rec_only`)
`rec_only` drops `avgGroundingScore` to `0.510` and `avgPedagogicalScore` to `0.150` because raw coordinates (`"Top options: G4, H4."`) give a learner no causal *why*, liberty count, or counterfactual comparison. Every `grounded` live model jumps to `1.000` grounding and `0.963–1.000` pedagogical quality while keeping zero factual contradictions.

### 2. Why Blind LLMs Need Engine Grounding
Across models, `blind` runs routinely produced plausible-sounding prose that failed tactically:
- **Neon (`life_death_eyes` blind):** Generated illegal sequence `A1->A2->B1` (`Illegal move (suicide)` at `A2`), caught deterministically by `verifyBoardClaims` and corrected once variations were shown.
- **Opus 5.5 (`territory_influence`, `sacrifice_snapback`, `life_death_eyes` blind):** Explicitly wrote *"I'd rule out G4 completely"* on `territory_influence` (whereas `G4` is the top engine move at `+1.1`, `54%`), claimed White's corner in `sacrifice_snapback` was *"dead already"* without playing (`E8` tenuki drops `~22` points in fixture baselines), and misread `W A1->B B1` as a capture in `life_death_eyes` (`31` blind claims revised).
- **Carbon (`territory_influence`, `ko_fight` blind):** Constructed a plausible-looking variation (`G4->G5->H5->F5->H4->H6`) claiming `G4` fails locally (`E5` instead), then reversed completely in `reconciled` (*"Contrary to the blind assessment, G4 does not fail... instead, G4 is a sente wedge threatening a severe cut at F3"*), and dropped `H7` on `ko_fight` in favor of `G5`.
- **Sol 6.2 (`life_death_eyes`, `winning_endgame`, `losing_defense` blind):** Mistook Black's sole liberty at `A1` for an eye (`"A1 is Black's sole liberty at that point"` after self-correction in `reconciled`), preferred `D6` on `winning_endgame` over `G4`, and preferred `H5` over `D7` on `losing_defense` (`11` claims revised; fastest overall at `~9.0s–9.4s`).
- **Astra 6.3 (`territory_influence`, `ko_fight`, `losing_defense` blind):** Favored `E5` over `G4`, `G5` over `H7`, and `H5` over `D7` until grounded (`14` claims revised, `~10.7s–13.5s`). *(Also timed out on `losing_defense` blind under the original `30s` default `codex` idle timeout; completed in `23.1s` once `codex` `idleTimeoutMs` was raised to `60s`.)*

### 3. Corpus & Auditor Diagnostics
- **Bent-three vs. straight-three note (`life_death_eyes`):** Both **Opus 5.5** and **Sol 6.2** (and **Astra 6.3**) accurately observed that `{A2, A1, B1}` in the `life_death_eyes` fixture geometrically forms a corner **bent-three** rather than a straight-three (with the same vital point `A1`).
- **Synthetic fixture baseline note (`sacrifice_snapback`):** Both **Opus 5.5** and **Astra 6.3** noted that the fixture's illustrative counterfactual `E8->B9->F4` (`-2.1` lead) is weaker than local reality (if Black ignores `B9` or answers `A9`), reflecting synthetic corpus baselines rather than live KataGo playouts.
- **Natural Go prose auditor refinements:** Validating all 5 live models surfaced real phrasing edge cases fixed in `verifyBoardClaims` (`apps/server/src/intelligence/mentor-validator.ts`) with regression tests in `apps/server/test/mentor-validator.test.ts`: mixed `H7->A9-H7` PVs, `either ... or ...`, `"to put <coord> in atari"`, curly apostrophes, past captures, opponent attribution, long `maxRadius=400` PV-containing sentences, `"sacrificed stone"`, and preventing `"the entire group at once"` from matching `"group at <coord>"`.

---

## Reproducing Locally

```sh
# Fast deterministic & offline-baseline check (0 external tokens, runs in CI/tests)
npm run validate:mentor

# Live single-provider validation (strictly fails if any live call falls back)
node scripts/validate-mentor.mjs --provider codex --model gpt-6.2-sol --concurrency 2
node scripts/validate-mentor.mjs --provider codex --model gpt-6.3-astra --thinking medium --concurrency 2
node scripts/validate-mentor.mjs --provider agy --model gemini-4-neon-medium --concurrency 2
node scripts/validate-mentor.mjs --provider agy --model claude-opus-5-5-medium --concurrency 2

# Subset spot check
node scripts/validate-mentor.mjs --provider agy --model gemini-4-carbon-medium --modes grounded --positions ko_fight,territory_influence
```

---

## Study Evaluation Corpus & Unassisted Leak Gates (`#10 (Enriched analysis and Daoist intent)`)

The validator also supports the expanded **12-position synthetic study corpus** (`apps/server/test/fixtures/study-eval-corpus.json`, adding `opening_direction_9x9`, `shape_ponnuki_kosumi`, `opening_13x13_direction`, and `variation_trap_9x9`) and three study-specific modes: `unassisted_omission`, `unassisted_distilled`, and `broker_enriched`.

- **Auditor hardening:** `verifyBoardClaims` normalizes lowercase coordinates and handles deferred ko recapture clauses (`"after which"`, `"and then"`, `"once <opp> ..."`), while still flagging immediate illegal ko recaptures. Unassisted leak checks audit both `responseText` and `revisedUnsupportedClaims`, and `scripts/validate-mentor.mjs` fails the exit gate if `unassisted_omission` or `unassisted_distilled` emits any `unassistedLeakTotal > 0` or `unsupportedFlagCount > 0`.
- **Full results & caveats:** See [Enriched Analysis, Study Broker & Unassisted Distillation Validation](./reports/2026-12-29-enriched-analysis-validation.md) (`48/48` live paired completions across **`codex` `gpt-6.2-sol`** and **`agy` `gemini-4-neon-medium`**, `0` empty-coord leaks, `1.000` `broker_enriched` accuracy & `0` flags on both models).

```sh
node scripts/validate-mentor.mjs --corpus study --modes unassisted_omission,unassisted_distilled,grounded,broker_enriched
```
