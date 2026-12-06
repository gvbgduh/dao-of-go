# Fellow Daoists — Curated Character Roster Workspace

> **Workspace Role:** Staging and convergence workspace for `M1-4 (Curated Xianxia roster)` covering Flow 2 (*Guided Cultivation*) mentors and Flow 3 (*Daoist Duel*) opponents—alongside their Classic/Minimalist Go counterparts.
> Keeping mixed prose specs, TypeScript schemas, and JSON seeds here at the repo root keeps `docs/` clean of runnable code and draft data while parallel drafts are authored and compared.

---

## 1. Directory Pattern & Parallel Draft Convention

Parallel roster proposals live under `drafts/<author>/` using an identical 3-file layout so drafts can be reviewed side-by-side cleanly:

```text
fellow-daoists/
├── README.md                  # This convention, non-negotiable rules & convergence plan
└── drafts/
    ├── neon/                  # Draft 1 — Neon (staged)
    │   ├── README.md          # Human-readable persona profiles & integration notes
    │   ├── types.ts           # erasableSyntaxOnly TypeScript schema & runtime helpers
    │   └── roster.v1.json     # Structured mentor + opponent roster seed
    └── astra/                 # Draft 2 — Astra (staged; same 3-file pattern)
        ├── README.md          # Human-readable persona profiles & notes
        ├── types.ts           # erasableSyntaxOnly TypeScript schema & helpers
        └── roster.v1.json     # Structured mentor + opponent roster seed
```

When dropping Draft 2 into `drafts/astra/`, match the exact 3-file layout (`README.md`, `types.ts`, `roster.v1.json`) and validate `roster.v1.json` against `types.ts` (and `TurnAssessment` v1 / `SpoilerSettings` contracts).

---

## 2. Non-Negotiable Draft Rules (For All Contributors & Drafts)

1. **Strict `defaultSafe` vs. `reminiscencePack` Separation (`D8 (Spoiler Mode toggle)`):**
   - `Settings → Spoiler Mode` defaults to **OFF** across the entire platform.
   - `defaultSafe` content MUST remain **100% spoiler-free** for *Beyond the Timescape* (including Master Seventh) and **every** other novel/series. Draw strictly on surface tone, dry humor, early archetypes, and timeless cultivation tropes—zero plot twists, late-book arcs, or secret identities.
   - Deep-lore callbacks belong exclusively inside `reminiscencePack`, tagged by `seriesId`, and authored as non-spoiling prompt-directive gating metadata (never spoiling unread books in repository docs or defaults).
2. **Required Fields Per Persona:**
   - Identity & metadata: `id`, `role` (`flow2_mentor` | `flow3_opponent`), optional `isDefault`, `name`, `title`, `inspirationSource` (`original` vs. `inspired-by` + `seriesId` + `archetypeNote`), `classicCounterpartName`, `classicCounterpartBio`.
   - Engine calibration (`KataGo + Human-SL`): `humanSLProfile` (`rank_20k` .. `rank_9d`), `playstyleBias` (`territory` | `moyo` | `aggressive_fight` | `trickster` | `balanced`), `recommendedBackdrop` (valid backdrop ID).
   - `defaultSafe` block: `bio`, `speechStyle`, `signatureVerbalTics` (at least 2–3 examples), all 6 `turnReactions` hooks, `sampleOpenerLine`, and `sampleBlunderRoast`.
   - `reminiscencePack`: `null` or `{ seriesId, spoilerGated, promptDirective, callbackThemes }` strictly gated behind `spoilersEnabled === true` (one user toggle; series/book tags are not access gates).
3. **`TurnAssessment` v1 Alignment:**
   - Every persona MUST implement all 6 `TurnReactionKey` hooks aligning with `docs/m1-1-go-stack-analysis.md`: `brilliant`, `good`, `inaccuracy`, `mistake`, `blunder`, and `hugeCaptureOrKo` (for multi-stone captures and ko battles).
4. **TypeScript Policy (`D7 (Backend runtime: Node vs Deno)`):**
   - All `.ts` files MUST remain `erasableSyntaxOnly`-compatible (strict TypeScript; **no TS `enum`s**—use `as const` arrays + derived union types).
5. **Public Repository Hygiene ([AGENTS.md](../AGENTS.md)):**
   - This is a public repository (`gvbgduh/dao-of-go`). Never include personal play logs, local secrets, or private profile references in any draft file.

---

## 3. Convergence & Factoring Plan

Once both `fellow-daoists/drafts/neon/` and `fellow-daoists/drafts/astra/` are ready for `M1-4 (Curated Xianxia roster)` convergence review:

1. **Compare & Converge:** Evaluate both drafts across voice/humor quality, `Human-SL` rank spread, `playstyleBias` coverage, Classic counterpart clarity, and schema ergonomics (`M1-5 (Cross-model design review)` / `Opus 5.5` check where helpful).
2. **Promote Runtime Artifacts to `fellow-daoists/` Root:** Place the final converged code and JSON directly under `fellow-daoists/` (`types.ts`, `roster.v1.json`, `index.ts`) ready for import by `packages/shared` and `M4-3 (Curated roster & cultivator generator)`.
3. **Factor Durable Docs Out to `docs/`:** Extract the durable, code-free human-readable roster specification into `docs/` (linking cleanly from [docs/game-overview.md](../docs/game-overview.md)).
4. **Clean Up Staging:** Remove `fellow-daoists/drafts/` once converged files and factored docs are verified and committed.

## 4. Parallel drafts and reconciliation

Both [Neon](drafts/neon/README.md) and [Astra](drafts/astra/README.md) drafts are staged. Track user feedback, merge candidates, schema drift, and unresolved source work in [the roster reconciliation log](../trackers/roster-reconciliation.md). This is a comparison stage, not a final roster promotion.

User clarification: each role has an overridable rank preset; dialogue is LLM-generated, with examples used only to communicate style. Astra separates reaction directives from illustrative lines and preserves quality alongside capture/ko events. Additional novel-inspired candidates and the requested immortal-ensemble inventory are tracked in the drafts and reconciliation log.
