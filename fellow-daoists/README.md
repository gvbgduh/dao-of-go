# Fellow Daoists — Curated Character Roster Runtime Package

> **Package Role:** Converged `M1-4 (Curated Xianxia roster)` runtime schema, pure helpers, and JSON catalog for Flow 2 (*Guided Cultivation*) mentors and Flow 3 (*Daoist Duel*) opponents—paired with Classic/Minimalist Go counterparts.
> Durable, code-free prose specifications live in [docs/fellow-daoists-roster.md](../docs/fellow-daoists-roster.md), and the Neon/Astra comparison history is preserved in [trackers/roster-reconciliation.md](../trackers/roster-reconciliation.md).

---

## 1. Layout & Exports

```text
fellow-daoists/
├── README.md        # Package contracts, helper overview & verification instructions
├── types.ts         # erasableSyntaxOnly schema, prompt projections, rank/reaction/spoiler helpers
├── index.ts         # Pure catalog query helpers (portable across web & server, zero node:fs deps)
└── roster.v1.json   # Converged catalog: 5 mentors + 12 core opponents + 4 reserves + 1 expansion request
```

---

## 2. Core Contracts & Pure Helpers

1. **Overridable Preset Ranks & Go-Easy Framing (`resolveHumanSLProfile`, `resolvePersonaRankOnSwitch`, `compareHumanSLRanks`, `buildRankOverrideFraming`):**
   - Every persona—including all 5 Flow 2 mentors—carries a role preset (`humanSLProfile` across all 29 `KataGo + Human-SL` profiles from `rank_20k` through `rank_9d`).
   - Players may freely override rank at game setup. `resolvePersonaRankOnSwitch(nextPersona, explicitOverride)` preserves an active explicit override across persona switches; `null`/`undefined` restores `nextPersona.humanSLProfile`.
   - `buildRankOverrideFraming(persona, effectiveRank, { playerName, theme })` supplies playful UI framing (`"Please go easy on <name>"` when dialing a stronger persona down, or `"No holding back"` when dialing up) plus a grounded narration cue.
2. **LLM-Generated Dialogue & Non-Binding Examples (`buildNarrationPersona`):**
   - `dialogueMode: 'llm_generated'` and `examplesAreNonBinding: true` across all personas.
   - `turnReactions` are role- and persona-tailored behavioural directives; `styleExamples`, `signatureVerbalTics`, `sampleOpenerLine`, and `sampleBlunderRoast` demonstrate voice cadence rather than serving as canned output lines.
   - `buildNarrationPersona(persona, theme)` performs explicit field-whitelisted projection:
     - **Xianxia (`theme: 'xianxia'`):** Omits `inspirationSource`, `reminiscencePack`, and unexpected extra keys so canonical sources never bleed into default prompts.
     - **Classic (`theme: 'classic'`):** Projects `classicCounterpartName`, individualized `classicCounterpartBio`, `role`, and plain-Go generation rules—zero Xianxia examples, verbal tics, or reminiscence packs.
3. **Independent Move Quality & Tactical Events (`resolveReactionContext`):**
   - Keeps engine-verified `MoveQuality | null` (`brilliant | good | inaccuracy | mistake | blunder | null`) completely separate from `event: 'hugeCaptureOrKo' | null` (triggered on `isKoFight` or `capturedCount >= largeCaptureThreshold`, default `4`).
   - A massive capture or ko battle never masks a `blunder` or fabricates a verdict when engine quality is `null`.
4. **Single Default-OFF Spoiler Toggle (`D8 (Spoiler Mode toggle)`, `selectReminiscenceDirective`, `filterEligibleHistory`):**
   - Controlled solely by `{ spoilersEnabled: boolean }` (`DEFAULT_SPOILER_SETTINGS = { spoilersEnabled: false }`).
   - Zero reading-log checks, completion acknowledgements, or per-series access locks (`seriesId` and `bookIds` remain editorial content tags only; current packs are `status: 'metadata_only'`).
   - `filterEligibleHistory(entries, settings, theme)` excludes `containsReminiscenceLore` turns whenever Spoiler Mode is OFF or Classic theme is selected so toggled-off lore never lingers in replay or subsequent prompts.
5. **Portable Query & Validation Helpers ([index.ts](./index.ts), [types.ts](./types.ts)):**
   - `parseRosterCatalog(raw)` runs `assertRoster(raw)` (strict key/count/rank/source/pack validation) and returns typed `CuratedRosterCatalog`.
   - `getDefaultMentor(catalog)`, `getCoreOpponents(catalog)`, `getReserveOpponents(catalog)`, `listPersonasByRole(catalog, role)`, and `getPersonaById(catalog, id)`.

---

## 3. Repeatable Verification

From the repository root using the already-installed TypeScript compiler in `spikes/m1-3-3d-glass/`:

```sh
check_dir=$(mktemp -d)
node spikes/m1-3-3d-glass/node_modules/typescript/bin/tsc --strict --erasableSyntaxOnly --target ES2022 --module commonjs --outDir "$check_dir" fellow-daoists/types.ts fellow-daoists/index.ts
node scripts/verify-fellow-daoists.cjs "$check_dir/types.js" "$check_dir/index.js" fellow-daoists/roster.v1.json
rm -rf "$check_dir"
```

---

## 4. Scope Boundaries (`M1-4 (Curated Xianxia roster)`)

- **Runtime integration:** The server projects curated and procedural personas into prompts and applies theme and spoiler settings to match dialogue and replay.
- **Tracked Expansion (`source_review_required`):** Additional immortal ensemble members from *Who Let Him Cultivate* are recorded in `expansionRequests` (`who-let-him-cultivate-immortal-ensemble`) pending spoiler-safe source review.

### Ensemble review disposition

The catalog retains `who-let-him-cultivate-immortal-ensemble` at `status: source_review_required`.
The expansion request supplies no default dialogue or reminiscence content. Review the primary
novel before promoting any ensemble voice to an `active` persona.
