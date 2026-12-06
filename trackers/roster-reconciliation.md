# Roster drift and reconciliation

Living comparison log for `M1-4 (Curated Xianxia roster)`. The final runtime roster and durable specification are **not yet converged**. Drafts remain separately reviewable in [Neon](../fellow-daoists/drafts/neon/README.md) and [Astra](../fellow-daoists/drafts/astra/README.md).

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

## Next convergence pass

1. Have Neon compare both drafts and this log; accept/reject each material difference explicitly.
2. Complete the requested immortal-ensemble inventory under spoiler-safe source review; do not invent names, power ranks, or late-book facts.
3. Choose core/reserve promotions, one final set of IDs, and rank presets; retain explicit override behaviour.
4. Integrate generation directives and eligible-history handling, then calibrate engine styles and board-size difficulty.
5. Promote agreed runtime artifacts to `fellow-daoists/`, factor durable prose into `docs/`, and only then retire parallel drafts.

## Repeatable helper verification

From the repo root, using the spike's already-installed compiler (no installation or dependency change):

```sh
check_dir=$(mktemp -d)
node spikes/m1-3-3d-glass/node_modules/typescript/bin/tsc --strict --erasableSyntaxOnly --target ES2022 --module commonjs --outDir "$check_dir" fellow-daoists/drafts/astra/types.ts
node scripts/verify-astra-roster.cjs "$check_dir/types.js" fellow-daoists/drafts/astra/roster.v1.json
```

The helper output is temporary and is not committed. The three-file draft convention remains intact; the repeatable regression check lives under `scripts/`.
