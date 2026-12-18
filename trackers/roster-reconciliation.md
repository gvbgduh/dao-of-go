# Roster drift and reconciliation

> Related: [GitHub issues tracker](issues.md) — optional mentor validation, comprehension, historical retrieval, persona memories and journal research; existing priorities remain unchanged.

Comparison and convergence record for `M1-4 (Curated Xianxia roster)`. The parallel Neon and Astra drafts are **now converged** into runtime package artifacts in [fellow-daoists/README.md](../fellow-daoists/README.md) (`types.ts`, `index.ts`, `roster.v1.json`) and durable product documentation in [docs/fellow-daoists-roster.md](../docs/fellow-daoists-roster.md). Historical draft directories and `scripts/verify-astra-roster.cjs` are retired following verification via `scripts/verify-fellow-daoists.cjs`.

## 2026-12-06 — Convergence Resolution (`M1-4 (Curated Xianxia roster)` Complete)

Both parallel drafts (`neon` and `astra`) were compared item-by-item against the user's seven preserved decisions. Every material difference was explicitly adjudicated below:

### Accepted / Rejected Decisions Across Both Drafts

| Topic | Neon Draft | Astra Draft | Converged Resolution & Rationale |
| --- | --- | --- | --- |
| **Rank scale & Flow 2 presets** | 15-rank subset; Flow 2 presets (`10k`, `18k`, `12k`, `8k`); no override-on-switch helper | Full 29 `HUMAN_SL_PROFILES` (`20k`..`9d`); `resolveHumanSLProfile(persona, override?)`; adopted Neon's Flow 2 presets | **Accepted Astra's 29-rank scale + Neon's Flow 2 presets; added `resolvePersonaRankOnSwitch` & `buildRankOverrideFraming`.** Switching persona preserves an explicit override until cleared; lowering a stronger persona surfaces `"Please go easy on <name>"` framing + grounded restraint cue. |
| **Dialogue generation vs. static lines** | Mixed concrete examples (`self-atari`, `ladder`) inside `turnReactions` prose | `dialogueMode: 'llm_generated'`, `examplesAreNonBinding: true`, separate directives (`turnReactions`) and `styleExamples`, ungrounded claims removed | **Accepted Astra's architecture; upgraded boilerplate.** Adopted `llm_generated`, strict grounding, and separate `styleExamples`. Replaced Astra's identical boilerplate `turnReactions` strings across all 20 personas with role- and persona-tailored behavioural directives (mentors pair humour with repair/next step; opponents banter without unsolicited coaching). |
| **Quality vs. capture/ko reactions** | `resolveTurnReactionKey` returned `'hugeCaptureOrKo'` instead of `moveQuality` on `capturedCount >= 4` or `isKoFight` | `resolveReactionContext` returns `{ quality, event }` independently | **Accepted Astra (`resolveReactionContext`).** Rejected Neon's replacement because a large capture or ko fight can still be a blunder or `null` (unknown verdict). |
| **Spoiler gating & history replay** | Initially gated by `spoilerAllowlist` + `spoilerGated === false` bypass (later updated in `3c2d19e`) | Single `SpoilerSettings = { spoilersEnabled: false }`, fail-closed `spoilerGated: true`, `status: 'metadata_only'`, content-only `seriesId`/`bookIds` | **Accepted Astra + added `filterEligibleHistory`.** One toggle (`spoilersEnabled`), default OFF, zero reading-log/completion/per-series locks. `filterEligibleHistory` removes `containsReminiscenceLore` records whenever OFF or Classic theme is active. |
| **Prompt isolation & Classic mode** | Suggested swapping name/bio in docs; no typed field whitelist | Explicit field-whitelisted `buildNarrationPersona(persona, theme)` stripping `inspirationSource` and `reminiscencePack` | **Accepted Astra + fixed Classic bios.** Preserved explicit whitelist projection (zero object spread) and replaced Astra's repetitive `"A aggressive fight..."` Classic bio template with individualized, grammatically clean Go club bios across all 20 personas. |
| **Original vs. inspired provenance** | `opp-scheming-sect-master` marked `original` while carrying a `jade-dynasty` pack | Strict discriminated `InspirationSource`: `original` enforces `seriesId: null` and `reminiscencePack: null`; `inspired-by` requires matching `seriesId` | **Accepted Astra (`assertRoster` enforcement).** Kept `opp-scheming-sect-master` as pure `original` (`seriesId: null`, `reminiscencePack: null`). |
| **Persona breadth & core/reserve split** | 4 mentors + 12 opponents (including `opp-apothecary-scholar`, no *Beyond the Timescape* Captain/Heir, no Big Senior Sister) | 4 mentors + 12 core opponents + 4 reserves + `expansionRequests` (`who-let-him-cultivate-immortal-ensemble`) | **Accepted Astra's 4 + 12 + 4 structure with Neon's refined naming & playstyle balance.** Absorbed `opp-apothecary-scholar` into `mentor-eccentric-alchemy-grandmaster` (`a-will-eternal`), kept `mentor-chaotic-sword-senior` `original` (`aggressive_fight`), retained `opp-audacious-captain` (`rank_2d`, `trickster`), `opp-unhurried-heir` (`rank_7d`, `balanced`), and `opp-big-senior-sister` (`rank_9d`, `balanced`, Yun Zhi provenance outside default prompts) as Core, and tuned Core playstyle spread (`3 territory`, `3 aggressive_fight`, `3 balanced`, `2 moyo`, `1 trickster`). |
| **Runtime packaging & portability** | Standalone `types.ts` + `roster.v1.json` | Standalone `types.ts` + `roster.v1.json` + `scripts/verify-astra-roster.cjs` | **Added `fellow-daoists/index.ts`.** Exports `parseRosterCatalog`, `getDefaultMentor`, `getCoreOpponents`, `getReserveOpponents`, `listPersonasByRole`, and `getPersonaById` with zero `node:fs` dependency for browser + Node portability. |

### Converged Runtime Roster Summary

- **Flow 2 Mentors (`5` Core):** `mentor-seventh-peak-master` (Default, `rank_10k`, `balanced`), `mentor-gentle-academy-elder` (`rank_18k`, `territory`), `mentor-eccentric-alchemy-grandmaster` (`rank_12k`, `trickster`), `mentor-chaotic-sword-senior` (`rank_8k`, `aggressive_fight`), `mentor-big-senior-sister` (`rank_9d`, `balanced`, Yun Zhi provenance kept outside default prompts; honors `"Please go easy on <name>"` when dialed down).
- **Flow 3 Core Opponents (`12` Core):** `opp-outer-sect-junior` (`rank_20k`, `balanced`), `opp-valley-farmer-daoist` (`rank_18k`, `territory`), `opp-melodramatic-young-master` (`rank_16k`, `aggressive_fight`), `opp-spirit-stone-senior` (`rank_10k`, `territory`), `opp-teahouse-storyteller` (`rank_8k`, `moyo`), `opp-scheming-sect-master` (`rank_1k`, `territory`), `opp-apologetic-training-fanatic` (`rank_1d`, `aggressive_fight`), `opp-audacious-captain` (`rank_2d`, `trickster`), `opp-nine-serenities-monster` (`rank_5d`, `moyo`), `opp-unhurried-heir` (`rank_7d`, `balanced`), `opp-big-senior-sister` (`rank_9d`, `balanced`), `opp-benefit-calculator` (`rank_9d`, `aggressive_fight`).
- **Flow 3 Reserves (`4` Reserve):** `opp-steady-senior` (`rank_5k`, `territory`), `opp-mist-loom-musician` (`rank_3k`, `moyo`), `opp-smiling-advisor` (`rank_2d`, `trickster`), `opp-self-appointed-immortal-tutor` (`rank_3d`, `trickster`).
- **Tracked Future Expansion (`1` `source_review_required`):** `who-let-him-cultivate-immortal-ensemble`.

### Convergence Verification & Cleanup

- Verified `fellow-daoists/types.ts` and `fellow-daoists/index.ts` under `tsc --strict --erasableSyntaxOnly`, checked `fellow-daoists/roster.v1.json` with `satisfies CuratedRosterCatalog`, and ran `scripts/verify-fellow-daoists.cjs` (structural invariants, all 29 rank overrides + persona-switch override retention/reset, quality/capture coexistence, Classic isolation, single-toggle spoiler gate + `filterEligibleHistory`, pure catalog helpers, and malformed-data regressions).
- Retired `fellow-daoists/drafts/` and superseded `scripts/verify-astra-roster.cjs` after converged verification passed.

---

## 2026-12-06 — User correction: one spoiler lock

**Accepted and implemented in both drafts:** one `spoilersEnabled` toggle, default OFF, directly overridable by the player. The personal reading log must not influence access. Remove completion records, reading-scope unlocks, and mandatory per-series allowlists. Series/book IDs remain content metadata only.

This supersedes the initial allowlist/completion/reviewed-scope permission proposals and their historical validation notes below. Editorial review and source grounding are content-quality work, not additional player locks. Metadata briefs can be selected immediately when ON; the drafts still do not contain actual deep-lore payloads. Classic remains lore-free by theme choice. Switching OFF removes reminiscence from subsequent generation and eligible replay.

Both draft helpers and metadata guidance now follow this policy. Checks verify OFF by default, ON without any reading data, legacy empty allowlist/completion fields not blocking ON, OFF after ON, and invalid/nonboolean toggle values remaining disabled. No personal reading data was imported.

## 2026-12-06 — User feedback, recorded before convergence

| Feedback | Accepted interpretation | Astra implementation | Remaining convergence work |
|---|---|---|---|
| Assigned rank makes sense even for Flow 2; it should be overridable. | Rank is a role preset, not a restriction or canon power measurement. | Adopts Neon's mentor defaults: 10k / 18k / 12k / 8k. Full 20k–9d override helper; null/absent override restores the preset. | UI must distinguish preset and effective rank; retain explicit setup override when switching personas; persist effective rank per game. No silent mid-game change. |
| More Beyond the Timescape, including Captain and Heir Apparent. | Add distinct inspired voices without biographies or identity lore. | Captain and Heir-inspired core opponents alongside the default Seventh-Peak mentor. | Heir-specific voice is an original reserved-dignity proposal, not verified canon characterisation. Review surface tone without using late-story material. |
| Who Let Him Cultivate: all immortals, especially “Big system (yu zhi?)”. | User subsequently confirmed **Big Senior Sister Yun Zhi**. Keep the full ensemble request open. | Big Senior Sister is a core opponent; self-appointed immortal tutor is a reserve tone pilot; explicit ensemble expansion request in JSON. | Source-review an edition-scoped ensemble inventory and distinct voices. The pilot is not a claim to exhaustive coverage or a canonical identity. Avoid revealing immortal membership/status or relationships in default metadata. |
| No hardcoded speeches; LLM generation with helpful style examples. | Runtime dialogue is generated; examples illustrate cadence and comic mechanics. | Behavioural `turnReactions`, separately labeled `styleExamples`, `dialogueMode: llm_generated`, safe prompt projection. | Wire examples as non-binding demonstrations, not a template/random-line bank. Ground board claims in assessment and filter generated lore claims. |
| Combine colliding characters; retain unique entries. | Merge by comic and gameplay function, not merely shared series. | Three overlapping groups combined; twelve core opponents plus four reserves. | Review the crosswalk below; decide final breadth and which reserves become selectable. |

## Merge crosswalk

| Inputs | Astra destination | Why / disposition |
|---|---|---|
| Both Seventh-Peak masters | `mentor-seventh-peak-master` | Same role; retain canonical default ID, Neon's 10k preset, Astra's economical examples and grounded reactions. |
| Both gentle elders | `mentor-gentle-academy-elder` | Same learning role; original rather than weakly tied to a novel. Preserve Forge of Destiny's more distinctive musical guest separately. |
| Eccentric alchemist + absent-minded apothecary + Astra safety officer | `mentor-eccentric-alchemy-grandmaster` | One laboratory-comedy voice with longevity-anxiety accent. Remove duplicate selectable rows; the hypothetical warning voice does not need its own slot. |
| Both chaotic sword seniors | `mentor-chaotic-sword-senior` | Retain an original exuberant tactical coach. Do not attribute every absurd joke to Who Let Him Cultivate. |
| Original spirit-stone accountant + Astra contract scholar + Neon spirit-stone senior | `opp-spirit-stone-senior` | One inspired scholar-treasurer; bargaining plus endgame thrift. |
| Both juniors / farmers / young masters / storytellers / sect masters / old monsters / profit calculators | Matching Neon `opp-*` IDs | Merge equivalents; retain voice contrast, consistent IDs and proposed preset ladder. Sect master is original with no borrowed-series pack. |
| Astra apologetic training fanatic + Neon smiling advisor | Keep separately: core learner, reserve advisor | Earnest repetition and breezy unsolicited advice create different conversations; same series is not duplication. |
| Neon steady senior + valley farmer | Keep separately: reserve planner, core farmer | Risk avoidance and contentment are distinct motivations; remove canon technique references from default planner. |
| Neon musical cultivator | Reserve `opp-mist-loom-musician` | Unique contemplative musical voice and moyo preference. |
| Requested Captain / Heir / Big Senior Sister | Three new core entries | Opportunistic expedition enthusiasm / composed examination / precise absurdity-resistant authority. All use original Go-facing surface copy. |
| Requested immortals ensemble | Reserve tutor pilot + explicit source-review expansion | Do not fabricate a complete canon roster or conflate different immortals. Later entries should earn distinct voices rather than multiply titles. |

## Initial technical drift (spoiler-lock proposals superseded below)

| Topic | Observed difference | Astra proposal / status |
|---|---|---|
| Rank set | Neon enumerates a subset of valid profiles; earlier Astra draft made every mentor 20k. | Full 29 rank strings; diverse mentor presets plus override. User feedback supersedes the earlier all-20k proposal. |
| Hook semantics | Neon prioritizes capture/ko over quality; earlier Astra used dialogue strings as hooks. | Preserve quality and event separately; directives and examples are separate. A blunder can capture many stones. No new assessment thresholds. |
| Spoiler allowlist | Earlier Astra prose proposed pack IDs; repo contract uses series IDs. | Preserve series IDs in existing `SpoilerSettings`. Completion scope is separate explicit local state. |
| Fail-closed gating | Neon's helper returns a pack immediately when `spoilerGated` is false. | Type literal `true`, runtime rejection of false, series matching, global opt-in, completion scope, reviewed metadata and Xianxia mode required. Neon files left untouched for comparison. |
| Reminiscence content | Metadata directives must not become permission to hallucinate a whole novel. | All current packs are metadata-only and unavailable. A later reviewed payload interface and exact book manifests remain required. |
| Default provenance | Passing a canon name/source into a prompt invites model-memory lore. | Safe projection omits `inspirationSource`, packs, and canonical source notes. This mitigates leakage; it is not a guarantee against pretrained associations. Runtime output checks remain required. |
| Classic | Name-only substitutions can leave fantasy speech in the prompt. | Project Classic name/bio and generic Go generation instructions only; no Xianxia examples or pack directives. |
| Grounding | Some earlier examples assert a ladder, self-atari, count, or dead group without turn-specific evidence. | Generic style examples plus explicit fact-only directives. The LLM can mention a concrete tactic only when provided by assessment. |
| Original vs inspired | Neon's original sect master also declares a Jade Dynasty source/pack. | Originals have null series and no pack; consciously inspired variants must be labeled inspired. |
| Full-history replay | Earlier unlocked lore may persist after toggling off. | Filter eligible history, summaries, retrieval, cached prompts and resumed transcript views whenever permissions change. Preserve full eligible history, not forbidden content. |
| Scope | Initial ask: 4 mentors + 10–12 opponents; later asks broaden source coverage. | Four mentors + twelve core opponents + four fully specified reserves. Whole immortals ensemble still needs source review. No final selection-size decision implied. |

## Initial validation record (historical; completion gates since removed)

- Strict TypeScript 5.9.3 compilation with `erasableSyntaxOnly`; complete JSON literal checked with `satisfies CuratedRosterCatalog`.
- Runtime validator passed on four mentors and sixteen opponents (twelve core, four reserve), unique IDs, required fields/hooks, valid ranks/backdrops, original/inspired consistency and pack/series matches.
- Executable checks passed: all 29 override ranks and preset reset; blunder/unknown quality coexisting with capture events; Classic and safe prompt projections; all shipped packs remaining unavailable; synthetic reviewed-scope allow/deny combinations; rejection of eight malformed-data regressions.
- This validates draft shape and helper behaviour. It does not validate actual engine strength, implement an LLM dialogue service, certify semantic spoiler detection, or constitute Gemini convergence.
- Independent Sol review found a safe-projection object spread that could forward unexpected keys, and completion IDs that were not bound to the acknowledged book set. Accepted both findings: explicit field/key projection now excludes unexpected properties; completion acknowledgements match series and exact edition-specific books as well as an immutable scope ID. Added regressions for extra-field injection, scope expansion, cross-series scope collision and nonboolean spoiler settings. Clarified that presets need not be globally unique. No changes were requested to Neon files during this parallel review.

## Remaining Downstream Work (`M4-3 (Curated roster & cultivator generator)` & `M4-4 (Atmosphere & spoiler toggles)`)

1. Complete the tracked `who-let-him-cultivate-immortal-ensemble` inventory (`status: source_review_required`) under spoiler-safe source review; do not invent canon names, ranks, or late-book facts.
2. Wire `buildNarrationPersona`, `resolvePersonaRankOnSwitch`, `resolveReactionContext`, `selectReminiscenceDirective`, and `filterEligibleHistory` into the live AI orchestrator (`M2-4 (Pluggable CLI-first AI orchestrator)` / `M4-3 (Curated roster & cultivator generator)` / `M4-4 (Atmosphere & spoiler toggles)`) alongside runtime lore-claim leakage checks.
3. Calibrate `playstyleBias` candidate sampling and board-size difficulty across `9×9`, `13×13`, and `19×19` during `M2 (Core engine plumbing)`.

## Repeatable Verification

From the repo root, using the spike's already-installed compiler (no installation or dependency change):

```sh
check_dir=$(mktemp -d)
node spikes/m1-3-3d-glass/node_modules/typescript/bin/tsc --strict --erasableSyntaxOnly --target ES2022 --module commonjs --outDir "$check_dir" fellow-daoists/types.ts fellow-daoists/index.ts
node scripts/verify-fellow-daoists.cjs "$check_dir/types.js" "$check_dir/index.js" fellow-daoists/roster.v1.json
rm -rf "$check_dir"
```
