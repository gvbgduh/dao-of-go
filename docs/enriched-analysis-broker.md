# Enriched Analysis, Bounded KataGo Query Broker & Daoist Intent

> Companion to [design-overview.md](./design-overview.md), [backend-services.md](./backend-services.md), [mentor-validation.md](./mentor-validation.md), [Architecture Re-Evaluation](./reports/2026-12-28-architecture-mcp-enriched-analysis-review.md), and [Enriched Analysis Validation Report](./reports/2026-12-29-enriched-analysis-validation.md).

**Enriched Analysis** gives the mentor a deeper understanding of the board, lets the player investigate specific moves and variations, and allows a Fellow Daoist to explain the reasoning behind a played move using verifiable evidence.

The central architectural principle is simple. **The Go engine establishes what is true. The server determines what may be revealed. The language model makes that knowledge understandable, memorable, and entertaining.**

A beginner should be able to ask three very different questions and receive three appropriately grounded answers.

| Player question | What the system investigates |
| --- | --- |
| “Why is that strange move recommended?” | The displayed recommendation, a plausible continuation, and a more intuitive alternative. |
| “What happens if I play here and White responds there?” | The legality of the proposed sequence, its tactical consequences, and an optional KataGo assessment of the resulting position. |
| “Why did you play that move?” | The actual played move, its candidate shortlist, verified board changes, plausible purpose, and any measurable concession. |

All three use the same deterministic Go foundation and respect the player's current disclosure settings.

## Document Role & Implementation Commitments

This document describes the shipped architecture, implementation boundaries, evidence contracts, and extension points of **`#10 (Enriched Analysis, KataGo broker & Daoist intent)`**.

| Property | Implementation commitment |
| --- | --- |
| Default behavior | **Enabled for both new and existing saved games.** |
| Settings resolution | `settings?.enrichedAnalysis ?? true`, implemented through `isEnrichedAnalysisEnabled()` and `DEFAULT_ENRICHED_ANALYSIS`. |
| Persistence | Existing SQLite `settings_extra_json.extraFields` serialization. **Zero SQLite `ALTER TABLE` statements.** |
| Ordinary `playTurn` | **Zero extra KataGo or LLM calls for enrichment.** Existing analysis snapshots, assessments, shortlists, and principal variations are reused. |
| Interactive study | On-demand, server-mediated analysis through `GameService.askQuestion()`. |
| Engine budget | Shared `10,000 ms` Ask analysis deadline, with at most `2` broker probes on CPU or `3` on GPU. |
| Disclosure | `Recommend OFF` retains conceptual coaching while suppressing undisclosed move coordinates and raw recommendation evidence. |
| Provider compatibility | Shared server-side evidence and prompt construction across CLI, local-model, API, and offline providers. |
| Gameplay authority | `packages/go-core` owns legality and board state. KataGo supplies position assessments. The LLM supplies explanation and personality. |

The ordinary-turn call-count guarantee concerns enrichment itself. A provider that violates the unassisted output policy can still trigger the separate, bounded corrective retry described in Section 5.

### Implementation map

| File | Responsibility |
| --- | --- |
| `packages/shared/src/enriched-analysis.ts` | Shared settings helper, evidence types, query contracts, and intent types. |
| `apps/server/src/ai/analysis-broker.ts` | Request budgets, routing, planner validation, query execution, and evidence formatting. |
| `apps/server/src/ai/study-evidence.ts` | Safe principal variation replay, tactical differences, study branches, and assisted prompt enrichment. |
| `apps/server/src/ai/conceptual-distiller.ts` | Conceptual evidence, coordinate normalization, masking, leak detection, and safe fallback text. |
| `apps/server/src/ai/intent-card.ts` | Retrospective reconstruction of a played AI move's purpose and trade-offs. |
| `apps/server/src/ai/prompt-builder.ts` | Disclosure-aware assembly of the mentor's full context. |
| `apps/server/src/ai/orchestrator.ts` | Structured planner execution, provider orchestration, output validation, retry, and fallback. |
| `apps/server/src/ai/isolation-probe.ts` | CLI isolation contracts and permitted invocation settings. |
| `apps/server/src/http/game-service.ts` | Ask coordination, live board context, freshness checks, persistence, and ordinary-turn integration. |
| `apps/server/src/repository/json-file-repository.ts` | Atomic Ask deduplication and commit ownership. |
| `apps/server/src/repository/sqlite-repository.ts` | Lossless settings persistence through existing extra fields. |
| `apps/web/src/go/studyPrompts.ts` | Context-sensitive quick-study questions. |
| `apps/web/src/components/MatchView.tsx` | Study actions, disclosure selection, and the in-flight Recommend lock. |
| `apps/web/src/components/MatchSettingsDrawer.tsx` | Mid-game Enriched Analysis setting. |
| `apps/web/src/components/Flow2TutorSetup.tsx` | Default-enabled setup control. |

---

## 1. Why a Server-Mediated Bounded Broker Instead of MCP / CLI Native Tools

### 1.1 The architectural choice

Dao of Go already knows considerably more about the game than a general-purpose language model can reliably reconstruct from a board diagram.

The server has the authoritative move history, captures, liberties, ko state, legal move set, opponent calibration, previous assessments, displayed recommendations, and engine search results. Much of the evidence needed to explain a turn therefore exists before the player asks a question.

This makes **deterministic push** an excellent foundation. The server assembles relevant evidence and includes it in the model's prompt automatically.

There is, however, a natural limit to precomputed evidence. A player may ask about a move absent from the engine's leading candidates, a continuation that diverges from every stored principal variation, or a peculiar decision made by their opponent several turns ago.

The bounded broker fills that gap.

It gives the server a small vocabulary of read-only study operations. A deterministic router selects the appropriate operation whenever possible. An optional language-model planner can propose one structured query for more ambiguous questions. The server validates and executes that proposal before the mentor receives the resulting evidence.

The model never needs direct access to KataGo.

### 1.2 Architecture comparison

| Dimension | Deterministic Push | Pure MCP / Tool-Driven | Hybrid Server-Mediated Bounded Broker |
| --- | --- | --- | --- |
| Who decides whether grounding is available? | Server supplies it automatically. | Agent chooses whether to invoke tools. | Server always supplies available baseline evidence and controls additional investigation. |
| Ordinary-turn latency | Predictable, using existing analysis. | Depends on tool decisions and repeated calls. | Preserves the existing ordinary-turn path. |
| Unanticipated questions | Limited to available evidence. | Flexible investigation. | Four validated query kinds cover targeted study. |
| Selective tool-skipping | Eliminated for precomputed evidence. | Agent may answer without checking. | Deterministic routing handles recognized questions before any optional planning. |
| CLI isolation | Existing restrictions remain intact. | Requires additional tool permissions or transport integration. | Existing restrictions remain intact. |
| Provider parity | High. | Varies with native tool support and implementation. | Shared server implementation with optional structured planning. |
| Position freshness | Controlled by the server. | Requires explicit integration with every tool transaction. | Bound to the request's revision, move prefix, and relevant settings. |
| `Recommend OFF` | Server controls prompt disclosure. | Every tool response requires independent disclosure enforcement. | Centralized evidence redaction, prompt projection, and output inspection. |
| Engine resource consumption | Existing analysis cost. | Potentially open-ended. | Shared deadline, finite probe count, visit limits, and bounded variations. |
| Token consumption | Predictable prompt composition. | Tool schemas, transcripts, and repeated reasoning can accumulate. | Compact evidence, bounded query dimensions, and at most one optional planning pass. |
| Future external integration | Requires an adapter. | Native to the protocol. | A future MCP adapter can wrap the same validated broker. |

**Decision:** retain deterministic push as the foundation and use the server-mediated broker for interactive investigation.

### 1.3 Preserve fail-closed CLI isolation

The isolation work established under **`M1-2 (CLI harnesses & context strategy)`** deliberately restricts what CLI providers can access.

`apps/server/src/ai/isolation-probe.ts` defines the corresponding invocation contracts.

| Harness | Relevant isolation controls |
| --- | --- |
| `codex` | `--ephemeral`, `--ignore-user-config`, `--ignore-rules`, `--skip-git-repo-check`, an empty working directory, `-s read-only`, `features.hooks=false`, `features.shell_tool=false`, and `mcp_servers={}`. |
| `agy` | Stream-JSON transport, `--disable-slash-commands`, `--sandbox`, and a deny-all `--settings` configuration supplied through `AGY_ISOLATION_SETTINGS_JSON`. |

The `agy` settings establish strict tool permission handling, disable non-workspace access, enable terminal sandboxing, and explicitly deny file reading, file writing, commands, MCP, URL reading, URL execution, and downloads.

Giving these processes direct access to an engine executable, GTP socket, or MCP server would expand their authority and introduce provider-specific security and lifecycle requirements.

The server already owns the engine process and the game session. Keeping engine access there preserves the existing isolation boundary.

The planner needs only a prompt and a structured JSON response.

### 1.4 Eliminate selective grounding

An LLM can produce a confident explanation of a Go position while overlooking a ko restriction, a shortage of liberties, or a tactical reply that reverses its conclusion.

Deterministic push ensures the model receives available engine evidence even when it believes the question is obvious. The broker extends this property to recognized study questions by routing them automatically.

The earlier **`M9-1 (Mentor validation & grounded counterfactuals)`** study provides the empirical motivation. Across the reviewed `120` calls, blind models retracted `11–31` claims after engine lines were revealed.

That study established the benefit of grounding over blind reading. It did **not** directly benchmark an autonomous tool-using agent against the hybrid broker. The concern about selective tool-skipping is an architectural risk addressed by the design.

### 1.5 Preserve provider parity

The broker is ordinary server-side TypeScript. Its evidence contracts do not depend on a particular provider's function-calling protocol.

This keeps the same underlying architecture available to:

- `codex` and `agy` CLI harnesses.
- Ollama and other local-model adapters.
- Bring-your-own-key (BYOK) API providers.
- `offline_demo`.

The layers degrade independently.

A provider without generic structured JSON support can still receive deterministically routed evidence. An engine running in `offline_demo` mode can still support legal replay and deterministic tactical facts. Missing engine estimates remain unavailable rather than being invented by the narrator.

The provider setting and engine mode are separate concerns. Choosing `offline_demo` as the narration provider disables optional LLM planning. Choosing `offline_demo` as the engine mode prevents live KataGo investigation.

### 1.6 Keep investigation bounded and revision-aware

A useful study answer must refer to the position the player actually asked about.

During an asynchronous request, another device may submit a move, change the recommendation profile, disable enrichment, or undo the position. The broker therefore carries a request-scoped freshness check and shares the existing Ask analysis deadline.

The principal limits are:

- One deterministic query or one validated planner proposal.
- At most `3` candidate moves.
- At most `6` variation plies.
- At most `2` CPU or `3` GPU broker probes.
- A shared `10,000 ms` analysis deadline.
- At most one corrective provider retry following an unassisted coordinate leak.

The deadline governs analysis work and determines whether optional investigation may begin. It does not impose a `10`-second end-to-end response guarantee on the language-model provider.

### 1.7 A future MCP integration

A future external MCP server could expose the same four study operations through a thin transport adapter.

That adapter would still need to resolve an authorized game session, construct a `RequestAnalysisContext`, validate the request, enforce disclosure and freshness, execute the bounded query, and return a suitably projected result.

Raw KataGo commands, arbitrary engine configuration, unrestricted GTP access, and engine binaries remain outside that interface.

The internal broker is the reusable capability. MCP would be one possible transport.

---

## 2. Architecture & End-to-End Flow

### 2.1 Component & data-flow diagram

The following diagram shows the logical components of an enriched study request. `AnalysisBroker` describes the subsystem implemented by functions in `analysis-broker.ts`. It is not a separate engine process or a provider-native tool server.

```mermaid
flowchart TD
    UI["Browser UI"] --> MENU["More ▾ and studyPrompts.ts"]
    UI --> MATCH["MatchView.tsx"]
    UI --> SETTINGS["MatchSettingsDrawer.tsx"]

    MENU --> MATCH
    SETTINGS --> MATCH
    MATCH --> ASK["GameService.askQuestion()"]

    ASK --> SESSION["GoGameSession and stored game"]
    ASK --> DISC["resolveAskUnassistedMode()"]
    SESSION --> CTX["RequestAnalysisContext"]
    DISC --> CTX

    CTX --> ROUTE["routeStudyQuestion()"]
    CTX --> LIVE["buildLiveAskBoardContext()"]

    ROUTE --> CHOICE{"Deterministic match?"}
    CHOICE -->|Yes| EXEC["executeBrokerQuery()"]
    CHOICE -->|No| PLAN{"Planner eligible?"}

    PLAN -->|Yes| LLM["AiOrchestrator.planBrokerQuery()"]
    LLM --> VALID["validatePlannerQuery()"]
    VALID -->|Accepted| EXEC
    VALID -->|No query| PROMPT["buildMaxContextPrompt()"]
    PLAN -->|No| PROMPT

    LIVE --> ENGINE["KataGoSupervisor"]
    LIVE --> EXEC
    LIVE --> DISTILL["conceptual-distiller.ts"]

    EXEC --> ENGINE
    EXEC --> RULES["GoGameSession replay"]
    RULES --> STUDY["study-evidence.ts"]
    RULES --> INTENT["intent-card.ts"]
    ENGINE --> STUDY
    STUDY --> EVIDENCE["formatBrokerEvidenceForPrompt()"]
    INTENT --> EVIDENCE
    DISTILL --> PROMPT
    EVIDENCE --> PROMPT
    LIVE --> PROMPT

    PROMPT --> AI["AiOrchestrator.answerQuestion()"]
    AI --> GUARD["UnassistedOutputGuard"]
    GUARD --> APPEND["appendAskBanter()"]
    APPEND --> COMMIT{"Committed?"}

    COMMIT -->|Yes| SSE["SseHub and ask_completed"]
    COMMIT -->|No| WINNER["Return canonical saved answer"]

    SSE --> UI
    WINNER --> UI
```

The live baseline and broker serve complementary purposes. `buildLiveAskBoardContext()` supplies the general position reading. `executeBrokerQuery()` investigates the specific question using that baseline, compatible stored evidence, and optional additional probes.

### 2.2 Ask study sequence

The deterministic route handles ordinary study questions without a planner call. More ambiguous questions may use one structured planning pass.

```mermaid
sequenceDiagram
    participant UI as Browser
    participant GS as GameService
    participant Repo as Repository
    participant BR as AnalysisBroker
    participant KG as KataGoSupervisor
    participant AI as AiOrchestrator
    participant SSE as SseHub

    UI->>GS: Ask question with revision and disclosure mode
    GS->>Repo: Load game and reconstruct session
    Repo-->>GS: Stored game
    GS->>GS: Resolve disclosure and check existing Ask

    alt Compatible request already committed
        GS-->>UI: Return canonical answer
    else New request
        GS->>GS: Check expected revision
        GS->>BR: Create request analysis context
        GS->>BR: routeStudyQuestion()
        BR-->>GS: Deterministic query or null

        opt Live mid-game analysis available
            GS->>KG: Request baseline within remaining budget
            KG-->>GS: Position analysis or unavailable
        end

        alt Deterministic query found
            GS->>GS: Continue with zero planner calls
        else Unresolved question and planner eligible
            GS->>AI: planBrokerQuery()
            AI-->>GS: Structured proposal or null
            GS->>BR: validatePlannerQuery()
            BR-->>GS: Validated query or null
        else No study query needed
            GS->>GS: Continue with available context
        end

        opt Validated broker query
            GS->>BR: assertFresh()
            BR->>Repo: Reload current game
            Repo-->>BR: Latest revision and settings

            alt Position changed
                BR-->>GS: Freshness check failed
                GS->>GS: Resolve duplicate or raise RevisionConflictError
            else Position remains current
                GS->>BR: executeBrokerQuery()
                BR->>BR: Reuse evidence and replay legal moves

                opt Missing evidence and budget available
                    BR->>BR: Check probe count and freshness
                    BR->>KG: Bounded candidate or leaf analysis
                    KG-->>BR: Search result or unavailable
                end

                BR-->>GS: AnalysisBrokerEvidence
            end
        end

        GS->>BR: Recheck freshness for mid-game Ask

        alt Stale request
            GS->>GS: Resolve duplicate or abort with RevisionConflictError
        else Current request
            GS->>AI: answerQuestion() with projected evidence
            AI->>AI: Build prompt and validate provider output

            opt Unassisted coordinate leak
                AI->>AI: One corrective retry when eligible

                opt Retry fails or still leaks
                    AI->>AI: Build safe conceptual fallback
                end
            end

            AI-->>GS: Validated answer
            GS->>Repo: appendAskBanter()

            alt First successful commit
                Repo-->>GS: Game and committed true
                GS->>SSE: Broadcast ask_completed once
                GS-->>UI: Committed answer
            else Concurrent duplicate
                Repo-->>GS: Game and committed false
                GS-->>UI: Canonical winner without another SSE event
            end
        end
    end
```

The final repository revision check protects the interval spent waiting for narration. An intervening undo or move must prevent a stale answer from being appended even when the earlier broker freshness checks passed.

### 2.3 Unassisted disclosure & leak-defense pipeline

The disclosure policy operates at several independent points. Each layer addresses a different way an exact move could escape into the player's answer.

```mermaid
flowchart LR
    MODE["resolveAskUnassistedMode()"] --> GATE{"Unassisted?"}

    GATE -->|No| ASSIST["Assisted evidence and legal PVs"]
    GATE -->|Yes| DELTA["ConceptualDelta"]

    DELTA --> VERIFIED["Verified board facts"]
    DELTA --> ESTIMATED["Estimated ownership"]
    DELTA --> INFERRED["Inferred lessons"]

    VERIFIED --> MASK["Prompt projection"]
    ESTIMATED --> MASK
    INFERRED --> MASK

    HISTORY["Banter and coaching"] --> MASK
    UNDO["Undo headers and playerMessage"] --> MASK
    REVIEW["buildGameReviewSummary()"] --> MASK

    MASK --> TOKEN["Shared coordinate tokenizer"]
    TOKEN --> PROMPT["buildMaxContextPrompt()"]
    ASSIST --> PROMPT

    PROMPT --> MODEL["Provider response"]
    MODEL --> GUARD["UnassistedOutputGuard"]
    TOKEN --> GUARD

    GUARD --> CHECK{"Unauthorized empty coordinate?"}
    CHECK -->|No| ACCEPT["Accept validated output"]
    CHECK -->|Yes| RETRY["One bounded corrective retry"]

    RETRY --> RECHECK{"Clean retry?"}
    RECHECK -->|Yes| ACCEPT
    RECHECK -->|No| SAFE["Safe conceptual fallback"]
    SAFE --> PRESERVE["Preserve selectedCandidateId on turns"]
```

The retry applies to eligible non-demo providers. A leaking offline response proceeds directly to safe fallback handling.

---

## 3. How `AnalysisBroker` Works

### 3.1 Shared query and evidence contracts

`packages/shared/src/enriched-analysis.ts` defines the vocabulary shared between the server's analysis, narration, and validation layers.

```ts
export type AnalysisBrokerQueryKind =
  | 'explainRecommendation'
  | 'compareAlternatives'
  | 'explainPlayedMove'
  | 'evaluateVariation';

export interface AnalysisBrokerQuery {
  readonly kind: AnalysisBrokerQueryKind;
  readonly moves?: readonly string[];
  readonly variation?: readonly string[];
  readonly moveNumber?: number | null;
  readonly source?: 'deterministic' | 'planner';
}
```

Every query represents a read-only investigation. It cannot submit a move, edit a game, change a setting, issue arbitrary engine commands, or execute another query.

The result uses `AnalysisBrokerEvidence`.

| Field | Meaning |
| --- | --- |
| `evidenceId` | Internal evidence identifier. The current executor uses `P1`. |
| `kind` | The operation that produced the evidence. |
| `status` | `ok`, `partial`, `rejected`, or `unavailable`. |
| `headline` | Concise description of the investigation. |
| `details` | Prepared evidence lines suitable for prompt formatting. |
| `branches` | Optional structured `StudyBranch` records. |
| `intentBrief` | Optional retrospective `MoveIntentBrief`. |
| `disagreementNote` | Optional explanation of a shift between displayed and fresh analysis. |
| `redactedForUnassisted` | Indicates that the evidence has been prepared under unassisted disclosure rules. |

The model receives formatted evidence. The internal evidence object can retain additional structured information required by server-side logic.

### 3.2 `RequestAnalysisContext`

`createRequestAnalysisContext()` constructs the budget and freshness boundary for one Ask request.

The implementation defines three exported constants.

```ts
export const DEFAULT_ASK_DEADLINE_MS = 10_000;
export const BROKER_MAX_MOVES = 3;
export const BROKER_MAX_VARIATION_PLIES = 6;
```

The context itself contains the following fields and methods.

| Member | Value or behavior |
| --- | --- |
| `game` | The loaded `StoredGame` at request creation. |
| `session` | The reconstructed `GoGameSession`. |
| `deadlineMs` | Explicit absolute deadline if supplied, otherwise `Date.now() + DEFAULT_ASK_DEADLINE_MS`. |
| `isGpu` | Backend capability determined by `kataGo.isGpuBackend()` when available, otherwise `false`. |
| `maxProbes` | GPU `3`, CPU `2`. |
| `maxPly` | `BROKER_MAX_VARIATION_PLIES`, currently `6`. |
| `probeVisits` | GPU `120`, CPU `40`. |
| `unassistedMode` | Resolved disclosure policy for the request. |
| `recommendationProfile` | Effective recommendation profile at request creation. |
| `probeCount` | Mutable counter initialized to `0`. |
| `remainingMs()` | `Math.max(0, deadlineMs - Date.now())`. |
| `canProbe(minMs = 1_000)` | Requires an unused probe slot and at least `minMs` remaining. |
| `assertFresh()` | Asynchronously checks whether the request still describes the current game. |

#### Freshness fencing

At initialization, the implementation captures:

1. `gameRevision`.
2. The ordered move prefix, serialized from each move's color and GTP coordinate.
3. The effective recommendation profile.
4. `settings.engineMode`.
5. `settings.enrichedAnalysis ?? true`.

`assertFresh()` reloads the game through `loadLatestGame` and compares these values. The latest recommendation profile defaults to `'superhuman'` when missing.

A changed value or failed reload returns `false`. When no reload callback is supplied, the helper returns `true`, allowing isolated use in deterministic tests and other controlled contexts.

The production `GameService` supplies the repository reload callback.

`assertFresh()` returns a boolean. The service owns the decision to resolve a concurrently completed duplicate or throw `RevisionConflictError`.

#### Budget accounting

The Ask coordinator and broker share the same absolute analysis deadline.

| Operation | Minimum remaining time to start | Maximum operation timeout | Visits |
| --- | ---: | ---: | ---: |
| Live baseline through `buildLiveAskBoardContext()` | `500 ms` | `min(6,000 ms, remaining)` | Engine default |
| Additional live pass assessment | `1,000 ms` | `min(4,000 ms, remaining)` | `40` |
| Optional planner eligibility | `2,500 ms` | Provider execution policy | N/A |
| Broker candidate probe | `1,000 ms` | `min(4,000 ms, remaining)` | CPU `40`, GPU `120` |
| Broker variation leaf assessment | `1,200 ms` | `min(4,000 ms, remaining)` | CPU `40`, GPU `120` |

`probeCount` accounts for additional broker probes. The live baseline and existing pass or legacy asked-move assessment paths use the shared remaining time separately.

Consequently, the CPU/GPU limits describe broker probes, not every possible KataGo invocation performed while constructing an Ask response.

A single candidate probe can evaluate several missing moves together. The broker does not spend one probe per coordinate.

The optional planner also checks the remaining analysis budget before starting. The current planner invocation does not receive an explicit `ctx.remainingMs()` timeout, so external provider execution may outlast that budget. Subsequent engine work remains constrained by the remaining time.

### 3.3 Deterministic routing

`routeStudyQuestion()` handles the common study vocabulary without an additional planner call.

It returns `null` for blank questions and games outside the `playing` phase. `GameService.askQuestion()` additionally excludes `game_review` requests from broker routing.

Routing order matters. An explicit sequence containing several coordinates should be replayed in order. A question about an already played AI stone should be interpreted as retrospective even when its coordinate is occupied.

| Priority | Recognized question | Query |
| ---: | --- | --- |
| 1 | Explicit variation containing at least two recognized tokens. | `evaluateVariation` |
| 2 | A matching AI move number or recognized question about a played AI move. | `explainPlayedMove` |
| 3 | An assisted question about why passing is recommended. | `explainRecommendation` with `PASS` |
| 4 | At least two legal named coordinates with comparison language. | `compareAlternatives` |
| 5 | Exactly one legal named coordinate with assisted explanation language. | `explainRecommendation` |
| 6 | One or more remaining legal named coordinates. | `compareAlternatives` |
| 7 | No deterministic match. | `null` |

Named candidates are checked with `gtpToVertex()` and `session.validateVertex()` for the current mover.

Comparison language includes `vs`, `versus`, `compare`, `instead of`, `over`, `difference between`, and `better`.

Single-move explanation language includes `why`, `explain`, `recommended`, `purpose`, `idea`, and `good here`.

A question about an AI move can identify a stored `aiMoveNumber`, name a coordinate in a recognized retrospective phrase, or refer to the latest AI move.

#### Ordered variation extraction

`extractExplicitVariation()` recognizes explicit separators including:

- `->` and `→`.
- Hyphens and en dashes.
- Commas.
- The word `then`.

It also recognizes variation-oriented phrases such as “what if”, “suppose”, “variation”, “sequence”, and “line”, while distinguishing common comparison wording.

`extractOrderedVariationTokens()` performs NFKC normalization, finds valid board-coordinate occurrences, finds standalone `PASS` tokens case-insensitively, merges them by source position, and takes the first six plies by default.

**Repeated coordinates are deliberately preserved.**

This is essential for ko study. A sequence can return to an intersection after intervening moves change its legality. Deduplicating the sequence would destroy the intended reading.

The same applies to `PASS -> PASS`. Both passes must survive because they change the game phase.

The ordered extractor and the ordinary coordinate extractor serve different purposes. The former preserves the chronology of a proposed line. The latter supplies distinct coordinates for candidate investigation and disclosure allowlists.

### 3.4 The live baseline

`GameService.buildLiveAskBoardContext()` supplies general evidence before the broker executes.

It returns a null baseline outside active play and for `game_review` requests.

During ordinary active-play Ask requests, it can:

- Obtain a live KataGo assessment.
- Construct a current-position guide.
- Summarize board groups and overall balance.
- Assess whether passing is reasonable.
- Supply live recommendations when disclosure permits.
- Evaluate player-named moves through the existing assessment path.

The baseline uses the effective recommendation profile. For `'superhuman'`, the engine receives the game's Human-SL profile without the additional exploration option. A different recommendation profile is supplied directly with `humanSLRootExploreProbWeightless: 0.5`.

If the deterministic router already selected a broker query, the coordinator supplies:

```ts
skipAskedMoveEvals: Boolean(enriched && brokerQuery)
```

This avoids duplicating the existing named-move assessment work for a query that the broker will handle.

The baseline remains useful even when every candidate named by the player already exists in stored evidence. It can establish the current score reference, reveal a fresh search preference, and support conceptual distillation.

### 3.5 Optional structured planning

Some questions are semantically meaningful without matching a deterministic pattern.

A player might ask whether the previous strategy still makes sense, whether a follow-up is urgent, or what an earlier opponent decision was trying to accomplish.

`GameService.askQuestion()` considers `AiOrchestrator.planBrokerQuery()` only when **all** of the following conditions hold:

- Enriched Analysis is enabled.
- The game is actively playing.
- The request is not classified as `game_review`.
- Deterministic routing returned no query.
- `game.settings.aiConfig.providerId !== 'offline_demo'`.
- `ctx.remainingMs() >= 2_500`.
- The question matches the study-language expression below or contains at least one normalized board coordinate.

The exact study-language trigger is:

```ts
/\b(?:why|compare|instead|better|what\s+if|suppose|variation|sequence|line|reply|follow[- ]?up|aim(?:ing)?|plan|move\s*#?\d+|should\s+i)\b/i
```

The alternative coordinate trigger is:

```ts
extractNormalizedBoardCoords(
  question,
  game.rules.boardSize,
).length > 0
```

This prevents ordinary conversation from routinely incurring an extra provider round-trip.

#### Planner prompt

`buildBrokerPlannerPrompt()` supplies a compact description of the board size, side to play, most recent AI move, disclosure mode, available operations, and player question.

The planner may select one operation or return `"none"`.

In unassisted mode, it is instructed never to propose board coordinates that the player did not supply. General requests for suggestions or guidance should return `"none"`.

The planner receives no direct engine access.

#### Structured JSON schema

`planBrokerQuery()` delegates to `executeStructuredJson()` using a closed object schema.

| Property | Required type and constraints |
| --- | --- |
| `query` | String enum containing `none`, `explainRecommendation`, `compareAlternatives`, `explainPlayedMove`, and `evaluateVariation`. |
| `moves` | Array with at most `3` string items. Each string has length `2–4`. |
| `variation` | Array with at most `6` string items. Each string has length `2–4`. |
| `moveNumber` | Integer or `null`. |

All four properties are required. `additionalProperties` is `false`.

An illustrative valid response is:

```json
{
  "query": "evaluateVariation",
  "moves": [],
  "variation": ["D4", "E5", "F4"],
  "moveNumber": null
}
```

The generic structured execution path checks provider support, the estimated prompt size, JSON validity, duplicate keys, and schema constraints before applying the operation-specific parser.

Its structured prompt allowance is calculated as:

```ts
Math.max(512, windowTokens - 1024)
```

An unavailable provider, an unsupported generic JSON interface, an invalid response, or `"none"` produces no usable broker proposal. The ordinary grounded answer path remains available.

#### Server-side semantic validation

A structurally valid proposal still requires `validatePlannerQuery()`.

| Query | Validation behavior |
| --- | --- |
| `explainRecommendation` | Rejected entirely in unassisted mode. Otherwise accepts up to two normalized, board-valid coordinate tokens or `PASS`. |
| `compareAlternatives` | Keeps at most three valid candidates, checks ordinary coordinates for current-mover legality, and enforces the unassisted question-coordinate allowlist. |
| `explainPlayedMove` | Resolves an explicitly supplied AI move number against stored turns, or selects the most recent AI move when no valid number was supplied by the parser. |
| `evaluateVariation` | Takes at most six plies, validates every coordinate token in order, preserves `PASS`, and rejects any unauthorized non-pass coordinate in unassisted mode. |

The recommendation validator checks coordinate syntax and board bounds. It does not perform the same current-mover legality filtering as `compareAlternatives`. Safe replay still validates any branch it constructs.

For planner comparisons, `PASS` passes the general coordinate and legality filters. The unassisted comparison allowlist is built from extracted board coordinates. Variation validation explicitly exempts `PASS` from that coordinate allowlist.

**A variation is an ordered sequence, never a bag of candidate moves.**

Suppose a planner supplies three alternating plies and the middle token is invalid or disallowed. Silently removing it would assign the third move to the wrong color. `validatePlannerQuery()` rejects the entire proposed sequence in that situation.

After token validation, actual Go legality is established by move-by-move replay.

### 3.6 Shared evidence lookup and candidate probing

`executeBrokerQuery()` begins by constructing a set of reusable evidence sources.

#### Fresh baseline

The executor sorts `baseline.moveInfos` by KataGo's `order`, ignores non-finite leads, and converts Black-perspective score estimates to the current mover's perspective through `convertBlackScoreLeadToPerspective()`.

It records:

- `baselineMap`, keyed by normalized move.
- `baselineTopCoord`, the leading ordered coordinate with finite evidence.
- `baselineBestLead`, the highest finite mover-perspective lead.

When no candidate provides a finite score, a finite `baseline.rootInfo.scoreLead` can supply the reference.

#### Stored recommendations

`getFreshStoredRecs()` accepts the latest turn's `recommendedNextMoves` only when the current move count matches that turn's associated move number.

The relevant number is:

```ts
latestTurn.aiMoveNumber ?? latestTurn.playerMoveNumber
```

The implementation also requires either a local human opponent or a recorded AI move.

This prevents recommendations saved for a previous position from being reused after the position has advanced.

The executor builds a separate `storedMap` and `storedBestLead`.

#### Missing candidates

The internal `ensureProbeResults()` helper:

1. Normalizes requested coordinates.
2. Removes duplicates and `PASS`.
3. Excludes moves already present in the baseline or stored recommendations.
4. Checks engine availability and engine mode.
5. Requires `ctx.canProbe(1_000)`.
6. Calls `ctx.assertFresh()`.
7. Increments `ctx.probeCount`.
8. Calls `kataGo.probeCandidateMoves()` with the missing candidates, visit limit, and remaining-time timeout.

This structure gives existing evidence priority and batches the outstanding work.

### 3.7 Query 1 — `explainRecommendation`

**Teaching goal:** help a beginner understand why a surprising recommendation works.

The recommendation already displayed to the player is the subject of the question. A subsequent search is allowed to disagree, but it must not silently replace the evidence the player is asking about.

#### Target selection

The executor selects the first available target in this order:

1. `query.moves?.[0]`.
2. The first fresh stored recommendation.
3. `baselineTopCoord`.

An absent target produces `status: 'unavailable'`.

An unassisted recommendation query produces `status: 'rejected'` with `redactedForUnassisted: true`.

#### Displayed snapshot precedence

When the target exists in `storedMap`, its branch uses the stored recommendation's score and principal variation.

Its loss is calculated against `storedBestLead`.

```ts
Math.max(0, storedBestLead - stored.scoreLead)
```

Fresh visits and human-policy values are not attached to that stored target branch.

This distinction matters whenever two searches produce slightly different estimates. A stored candidate evaluated against a later search's best score could appear to have lost points that were never present in the original comparison.

For the displayed target, the score, principal variation, and reference score therefore come from the same stored search snapshot.

#### Finding an intuitive contrast

A second move supplied by the query takes precedence.

Otherwise, `findIntuitiveContrastMove()` looks for a distinct legal move with the highest finite positive probability in `baseline.humanPolicy`.

The candidate must reach a probability of at least `0.08`.

If that search produces no qualifying contrast, the helper falls back to:

1. The first distinct legal candidate in the baseline's engine order, including a distinct `PASS`.
2. The first distinct stored recommendation.

The automatically selected contrast receives source `'intuitive_contrast'`. An explicitly requested contrast receives source `'named'`.

The contrast is read from available fresh baseline or probe evidence before falling back to stored evidence. Its reference uses `baselineBestLead ?? storedBestLead`.

The Human-SL contrast is a teaching aid. It helps explain why a move that feels natural to a learner may lose a tactical opportunity.

#### Honest disagreement

The broker adds a `disagreementNote` only when:

- The target is a displayed stored recommendation.
- A fresh `baselineTopCoord` exists.
- The fresh leading coordinate differs from the displayed target.
- The fresh baseline also contains a finite evaluation of the displayed target.
- The gap between `baselineBestLead` and that fresh target evaluation is at least `0.8` points.

The gap is calculated entirely within fresh search evidence.

The mentor can then acknowledge that the search shifted while continuing to explain the recommendation the player actually saw.

Small search fluctuations do not automatically become dramatic tactical revelations.

### 3.8 Query 2 — `compareAlternatives`

**Teaching goal:** compare candidate moves the player is actively considering.

The executor accepts up to `BROKER_MAX_MOVES` candidates.

For each candidate, it determines whether a fresh baseline or probe result exists.

| Evidence available | Score and PV source | Reference score |
| --- | --- | --- |
| Fresh baseline | Baseline candidate | `baselineBestLead ?? storedBestLead` |
| Fresh candidate probe | Probe candidate | `baselineBestLead ?? storedBestLead` |
| Stored evidence only | Stored candidate | `storedBestLead` |
| No usable score | Deterministic move replay where possible | No fabricated loss |

The fresh/stored distinction is made per candidate. In particular, a stored-only candidate is evaluated against the stored reference, avoiding an artificial loss created by a later baseline.

An assisted branch can contain up to four replayed plies.

#### Unassisted comparison

When the player has hidden recommendations, an explicitly named move can still be discussed.

The broker evaluates it internally but projects a narrower explanation:

- No raw score lead.
- No raw score loss.
- No human-policy value.
- No engine continuation.
- One replayed ply.
- Up to two sanitized verified facts.
- A qualitative quality band when a comparable score exists.

`formatQualityBand()` implements the following boundaries.

| Score drop | Quality band |
| --- | --- |
| `< 0.8` | `strong / sound` |
| `0.8` to `< 2.0` | `playable / slight inaccuracy` |
| `2.0` to `< 4.5` | `mistake` |
| `≥ 4.5` | `blunder` |
| Unavailable | `tactical facts only` |

The candidate coordinate is explicitly allowed when sanitizing its factual description because the player supplied it.

This enables a useful response to “Is my idea reasonable?” while withholding an undisclosed better move.

### 3.9 Query 3 — `explainPlayedMove`

**Teaching goal:** let the Fellow Daoist explain a decision already made on the board.

The executor resolves the requested AI turn by `moveNumber`, falling back to the latest recorded AI move when necessary.

It then invokes:

```ts
buildRetrospectiveMoveIntentBrief({
  game,
  targetTurn,
})
```

If no appropriate AI turn exists, or the brief cannot be reconstructed, the result is `unavailable`.

Otherwise, the evidence contains the structured `intentBrief` and a prompt-ready explanation produced by `formatMoveIntentBriefForPrompt()`.

The current broker supplies the played coordinate as an allowed coordinate for formatting the retrospective description.

The detailed reconstruction and its confidence limits are covered in Section 6.

### 3.10 Query 4 — `evaluateVariation`

**Teaching goal:** let the player investigate a proposed continuation without changing the live game.

The executor first creates an isolated session:

```ts
GoGameSession.replayFromPrefix(
  game.rules,
  game.moves,
  { targetPhase: 'playing' },
)
```

It captures the original side to play, normalizes the proposed sequence, and limits it to `ctx.maxPly`.

Each move is passed to `sim.playGtp()` in alternating color order.

The deterministic rules engine remains responsible for:

- Occupied intersections.
- Ko restrictions.
- Suicide.
- Captures.
- Passing.
- Scoring transitions.
- Other applicable legality constraints.

#### Termination behavior

| Condition | Result |
| --- | --- |
| Empty variation | `unavailable` |
| Illegal first move | `rejected` |
| Illegal later move | Keep the legal prefix, include the rejection reason, and return `partial`. |
| Two consecutive passes | Stop at scoring and return `ok`. |
| Legal sequence reaches its supplied end | Return `ok`. |
| Additional assessment unavailable | Retain the legal replay and verified facts. |

The simulation never writes moves back to the actual game.

`replayPvSafely()` supplies a tactical trace of the accepted sequence. Up to three verified facts are included in the variation details.

In unassisted mode, those facts are sanitized using the accepted sequence as the explicit coordinate allowlist.

#### Optional leaf evaluation

A leaf assessment is attempted only when:

- The sequence has not entered scoring.
- `kataGo` is available.
- The engine mode is not `offline_demo`.
- `ctx.canProbe(1_200)` succeeds.
- `ctx.assertFresh()` succeeds.

The executor increments `probeCount` and analyzes the simulated position using the simulated side to play.

KataGo's raw `scoreLead` uses Black's perspective. The broker converts the result back to the **original mover's perspective**.

```ts
const moverLead = convertBlackScoreLeadToPerspective(
  rawLead,
  originalMover,
)
```

This conversion is especially important for variations with an odd number of plies. The side to move at the leaf may differ from the player who proposed the sequence.

When assisted, the executor can also report the difference from the current top-line reference:

```ts
moverLead - (baselineBestLead ?? storedBestLead)
```

When unassisted, it supplies a qualitative balance description.

| Absolute mover-perspective lead | Variation balance description |
| --- | --- |
| `< 1.5` | Roughly even |
| `1.5` to `< 4.0` | Slight edge |
| `4.0` to `< 10.0` | Comfortable edge |
| `≥ 10.0` | Decisive edge |

If the leaf assessment throws, the broker retains the legal sequence facts and includes the timeout fallback message.

A limited engine budget can reduce the depth of the answer without invalidating a deterministic legality result.

### 3.11 Converting evidence into a teaching prompt

`formatBrokerEvidenceForPrompt()` turns the broker's result objects into compact prompt text.

The formatter:

- Returns `null` for absent or empty evidence.
- Skips `unavailable` and `rejected` results.
- Includes `ok` and `partial` results.
- Emits the internal evidence identifier, headline, and prepared detail lines.
- Includes `disagreementNote` only in assisted mode.
- Appends mode-specific teaching instructions.

**Assisted teaching instructions** ask the mentor to answer directly, explain the move's idea in plain language, include one plausible reply when useful, prefer natural move wording, and finish with one useful takeaway.

**Unassisted teaching instructions** ask the mentor to use conceptual facts naturally, avoid repeating board information, suppress internal identifiers and raw scores, and avoid naming coordinates the player did not explicitly ask about.

Both modes discourage exposing internal evidence tags to the player.

---

## 4. Safe PV Replay & `StudyBranch` Evidence

### 4.1 Why replay principal variations?

A KataGo principal variation (PV) describes a plausible continuation explored by the search.

For a beginner, the list of coordinates often matters less than the consequence.

A line that joins two weak groups, forces an opponent into atari, or makes a previously vulnerable chain safe contains a practical lesson. `study-evidence.ts` extracts those consequences through deterministic replay.

The replay also protects against stale, malformed, truncated, or incompatible search lines.

### 4.2 `replayPvSafely()`

The entry point is:

```ts
replayPvSafely(
  session,
  rootMoveGtp,
  rawPv,
  maxPlies = 4,
)
```

The requested limit is clamped to the inclusive range `1–8`.

The helper:

1. Normalizes the root move and PV tokens.
2. Rebuilds a simulation from the existing move prefix.
3. Records the initial board and side to play.
4. Removes a duplicate PV head when KataGo already included the root move.
5. Replays the root and subsequent moves in alternating order.
6. Stops at an illegal move, scoring transition, or the ply limit.
7. Compares the original chains with the resulting chains.
8. Returns the accepted continuation, verified facts, stop information, and simulated leaf session.

Only a duplicate **PV head** is removed. Later repetitions remain available for legitimate ko sequences.

`ReplayedPvTrace` defines the following stop reasons:

- `max_plies`
- `end_of_pv`
- `illegal`
- `scoring`
- `no_pv`

The trace may also contain `illegalAt`, identifying the coordinate at which replay failed.

### 4.3 Verified tactical facts

The helper combines two complementary forms of inspection.

#### First-move facts

For a non-pass root move, replay can identify:

- Board shape patterns through `detectBoardShapePatterns()`.
- Self-atari without a capture.
- Ko captures.
- Snapback captures.
- A transition to scoring after consecutive passes.

Shape detection receives the board state before and after the root move, its coordinate and color, capture count, and an indication of whether the position is in the midgame.

The midgame boundaries used by this replay helper are:

| Board | Opening cutoff | Endgame start |
| --- | ---: | ---: |
| `9×9` | `10` | `46` |
| `13×13` | `16` | `90` |
| `19×19` | `24` | `160` |

These thresholds belong to shape-pattern classification. The retrospective intent classifier uses its own endgame thresholds.

#### Existing-chain differences

`collectChainSnapshot()` records each chain's color, sorted stone coordinates, and liberty count.

`describeExistingChainDiff()` compares the original and simulated positions using surviving stones as anchors.

It can identify:

| Observed change | Evidence produced |
| --- | --- |
| Previously separate friendly chains share a resulting chain. | A connection between existing groups. |
| No stone from an original group survives. | A captured group and its stone count. |
| A group falls from at least two liberties to one. | Atari. |
| A group rises from one liberty to at least two. | Rescue from atari. |
| A group of at least two stones gains at least two liberties. | Strengthening of an existing group. |

The chain-difference helper returns up to four facts. The complete replay trace retains up to five verified facts.

Capture totals can supplement the chain description when no capture fact has already been recorded.

A chain difference describes the change between the original position and the simulated leaf. A multi-ply effect should therefore be explained as a consequence of the plausible line unless it was independently established on the first move.

### 4.4 The `StudyBranch` evidence model

`buildStudyBranch()` combines the replay trace with available search metadata.

| Field | Purpose |
| --- | --- |
| `move` | Normalized root coordinate. |
| `source` | `displayed`, `named`, `played`, or `intuitive_contrast`. |
| `visits` | Available search visits. |
| `scoreLead` | Comparable position estimate. |
| `scoreLoss` | Difference from the relevant best reference. |
| `humanPolicy` | Available human-policy probability. |
| `continuation` | Legally replayed line, including its root move. |
| `verifiedFacts` | Deterministically established consequences. |
| `estimatedFacts` | Supplied engine estimates. |
| `inferredFacts` | Qualified strategic or human-policy interpretations. |
| `uncertaintyNote` | Missing continuation, low search confidence, or replay limitation. |

The helper adds uncertainty notes under specific conditions:

- The PV stopped at an illegal coordinate.
- A recorded visit count is below `10`.
- A non-pass move has no continuation beyond the root.

When explicit inferred facts are absent, available human-policy evidence can supply additional interpretation.

| Human-policy condition | Inference |
| --- | --- |
| `≥ 0.25` | A very natural or intuitive human choice at the relevant rank. |
| `< 0.04` for a `displayed` branch | An unusual or counter-intuitive move that typical kyu players may overlook. |

These descriptions are inferences about intuitive play. They do not establish move quality independently of the engine assessment.

### 4.5 Compact evidence formatting

`formatStudyBranchLine()` builds a concise explanation containing:

- A plausible line, one move, or an indication that no legal continuation exists.
- The score loss when available.
- Up to two verified facts.
- Up to two estimated facts.
- The first inferred fact.
- An optional uncertainty note.

A score loss of `0.15` points or less is formatted as a top choice with approximately zero loss.

This gives the narrator enough material to explain a move without repeatedly inserting entire engine responses into the prompt.

### 4.6 Additive enrichment of ordinary turns

`formatAssistedRecommendationsWithPvs()` preserves the existing compact recommendation representation.

It returns three fields:

```ts
{
  soundLine,
  riskyLine,
  pvLinesSection,
}
```

The first two remain available independently of enrichment.

| Existing line | Included recommendation tiers |
| --- | --- |
| `soundLine` | `optimal`, `strong`, `solid`, `playable` |
| `riskyLine` | `mistake`, `bad`, `blunder` |

When enrichment is disabled, `pvLinesSection` is `null`.

When enabled, the helper examines the first `maxPvItems` recommendations, defaulting to `5`. It skips entries without a PV and safely replays up to four plies for each remaining entry.

A recommendation contributes a PV note when it has a continuation beyond the first move or useful verified facts. Each note includes up to two verified facts.

`buildMaxContextPrompt()` adds this section alongside the existing compact lines.

`buildLatestMoveBreakdown()` can also explain the player's most recent move using their existing `TurnAssessment` and the pre-move session.

It handles sound moves and meaningful deviations differently:

- A `brilliant` or `good` move can receive verified effects and a plausible continuation.
- A matching top move with loss below `0.8` can receive the same treatment.
- A different move losing at least `0.8` points can be contrasted with the supplied top alternative.
- Missing assessments, missing alternatives, and `offline_demo` assessments do not produce a fabricated breakdown.

All of this work uses already available evidence. It requires no extra engine search or narration pass during ordinary turn enrichment.

---

## 5. Unassisted Conceptual Distillation & Defense-in-Depth

### 5.1 The design principle

> *Never give the LLM a secret it isn't allowed to say.*

A prompt that contains a list of excellent next moves and then asks the model to avoid mentioning them creates unnecessary disclosure risk.

The conceptual distiller takes a different approach. The server examines the engine evidence internally and constructs lessons that can be safely shared without revealing the recommended empty intersection.

A useful mentor can still tell a beginner:

- An existing group has only one liberty.
- Two nearby friendly groups need to remain connected.
- A corner remains unsettled.
- Local tactical pressure deserves attention before another territorial expansion.
- A previous move neglected the most urgent region.

The player retains responsibility for finding the move.

### 5.2 Disclosure is independent of enrichment

`resolveAskUnassistedMode()` defines the authoritative Ask disclosure behavior.

```ts
export function resolveAskUnassistedMode(
  game: Pick<StoredGame, 'phase'>,
  recommendationsActive: boolean | undefined,
): boolean {
  if (game.phase === 'finished' || game.phase === 'scoring') {
    return false;
  }
  return recommendationsActive === false;
}
```

| Game situation | `recommendationsActive` | Unassisted mode |
| --- | --- | --- |
| Active play | `false` | Yes |
| Active play | `true` | No |
| Active play | Omitted | No |
| Scoring | Either value | No |
| Finished game | Either value | No |

The `Enriched Analysis` setting controls the availability of richer evidence. The `Recommend` setting controls what the mentor may disclose during active play.

Disabling enrichment does not disable the existing unassisted disclosure protections.

### 5.3 Conceptual mid-game `Review Game`

A review request can occur while a game is still in progress.

The service excludes `game_review` requests from live broker investigation. This does not grant permission to reveal stronger alternatives.

`buildMaxContextPrompt()` resolves unassisted mode independently of the review classification. During active play with `Recommend OFF`, it selects the conceptual review instructions and `buildGameReviewSummary()` applies the corresponding projection.

The mentor can discuss:

- The flow of the game so far.
- Played turning points.
- Existing tactical and shape problems.
- One or two conceptual habits to practice next.

The review suppresses stronger alternative coordinates and raw loss values in its unassisted assessment descriptions.

Scoring and finished-game reviews can use the assisted retrospective path.

### 5.4 `ConceptualDelta`

`distillConceptualPosition()` converts available engine analysis and deterministic board observations into a `ConceptualDelta`.

```ts
export interface ConceptualDelta {
  readonly balanceBand: string;
  readonly urgencyRegion: string;
  readonly facts: readonly ConceptualFact[];
  readonly playedVsBestSummary?: string;
}
```

Each `ConceptualFact` carries an identifier, provenance, category, group anchors, and sanitized summary.

The shared category vocabulary is:

`liberty`, `capture`, `connection`, `cut`, `eye_space`, `territory`, `urgency`, `shape`, and `balance`.

The current distiller returns up to five facts.

#### Three levels of provenance

| Provenance | Evidence source | Appropriate language |
| --- | --- | --- |
| `verified` | Deterministic board inspection or rules-based replay. | “This group has one liberty.” |
| `estimated` | KataGo ownership or other search-derived estimates. | “This group appears unsettled.” |
| `inferred` | A teaching interpretation derived from a plausible continuation. | “Keeping these stones connected looks more urgent than expanding.” |

The distinction prevents a plausible interpretation of an engine line from being promoted into a certainty about the position.

#### Balance and urgency

The distiller selects the leading ordered move information when available, with a finite root score as a fallback. If neither a top move nor root information exists, it returns `null`.

The score is converted to the mover's perspective and expressed qualitatively.

| Absolute lead | Conceptual balance |
| --- | --- |
| `< 2.0` | Close / roughly even |
| `2.0` to `< 6.0` | Slight edge |
| `≥ 6.0` | Comfortable edge |

`coordToBoardRegion9()` converts the highest-priority move into a general board region. When there is no top move, the urgency region is the whole board.

The conceptual balance thresholds are intentionally distinct from the variation-result bands used by `evaluateVariation`.

#### Verified liberty pressure

The distiller inspects current chains directly.

Groups with at most two liberties are ordered by ascending liberty count and then descending stone count. Up to two vulnerable groups are described.

A group with one liberty receives a verified atari fact. A group with two liberties receives a verified shortage-of-liberties fact.

The group label uses an occupied stone as its anchor.

#### Estimated group safety

When `analysis.ownership` has exactly `boardSize × boardSize` entries, the distiller computes the mean ownership of each existing chain from that chain's color perspective.

A mean strictly between `-0.35` and `0.35` qualifies the group as unsettled or contested.

Up to two such group labels are included in the estimated eye-space fact.

#### Inferred directional lesson

When the leading move is not `PASS` and supplies a PV, the distiller replays up to four plies internally.

It looks for connection, capture, atari, rescue, and strengthening evidence.

The resulting lesson prioritizes:

1. Keeping separated stones linked.
2. Addressing tactical liberty pressure.
3. Stabilizing an existing group.
4. Recognizing the broader directional priority.

The leading move's empty coordinate is replaced by its region in the conceptual explanation.

#### Played-versus-best lesson

When a pre-move session and a non-demo assessment are supplied, a loss of at least `1.5` points with an available alternative can produce `playedVsBestSummary`.

This summary describes the neglected region and conceptual priority without printing the alternative's coordinate.

### 5.5 Shared coordinate recognition

The same coordinate-recognition logic supports extraction, prompt masking, evidence sanitization, and output inspection.

The central helpers are:

- `findNormalizedBoardCoordMatches()`
- `replaceBoardCoordMatches()`
- `extractNormalizedBoardCoords()`
- `extractOrderedVariationTokens()`

The coordinate matcher uses:

```ts
/(?<![A-Za-z0-9])([A-HJ-Ta-hj-t])(?:[ \t\r\n\u00A0]+)?(1[0-9]|[1-9])(?![0-9A-Za-z])/g
```

The tokenizer applies Unicode NFKC normalization and validates recognized coordinates against the actual board size using `gtpToVertex()`.

It recognizes:

| Representation | Handling |
| --- | --- |
| `D4` | Standard coordinate. |
| `d4` | Lowercase coordinate. |
| `Ｄ４` | Fullwidth characters normalized through NFKC. |
| `D 4` | Whitespace-separated coordinate. |
| Letter and row separated by a newline | Recognized as one coordinate. |
| `D4-E5` | Both hyphen-adjacent coordinates are recognized. |
| Coordinates outside the current board | Excluded by board-size validation. |

The expression excludes the letter `I`, consistent with GTP coordinate notation.

#### The narrow lowercase article exception

Natural Go commentary frequently contains phrases such as “a 2-stone group”.

Without a narrow exception, that phrase could be interpreted as the coordinate `A2`.

The implementation applies the exception only when:

- There is whitespace between the letter and number.
- The original matched letter is lowercase `'a'`.
- The following text begins with a recognized unit or a hyphen followed by an alphabetic character.

Recognized units include stones, liberties, points, moves, turns, plies, groups, eyes, cuts, times, seconds, and abbreviated points.

The matcher inspects the next `24` characters for this purpose.

Compact `a2`, uppercase `A 2`, and other lowercase column letters retain ordinary coordinate recognition.

### 5.6 Current occupancy is authoritative

`collectOccupiedCoordSet()` builds its allowlist from stones occupying the present board.

This is a crucial distinction for long-running games.

A coordinate may appear in authentic historical commentary while currently being empty because:

- Its stone was captured.
- The player undid the move.
- A branch was explored and subsequently abandoned.
- Earlier assisted commentary recommended it without the player ever occupying it.

Historical occurrence alone does not grant permission to disclose the point.

`detectUnassistedCoordLeak()` reports coordinates that are neither currently occupied nor explicitly allowed for the current request.

For Ask requests, the explicit empty-coordinate allowlist is derived from the current question through `extractNormalizedBoardCoords()`.

### 5.7 Prompt projection and historical hygiene

`projectBanterForUnassisted()` replaces unauthorized coordinates with:

```text
[earlier intersection hidden]
```

`sanitizeToOccupiedCoordsOnly()` replaces them with:

```text
a nearby area
```

Both helpers preserve occupied coordinates and any explicitly supplied allowances.

They serve different presentation needs. The first makes omitted historical context visible to the narrator. The second produces natural wording inside a teaching fact.

`prompt-builder.ts` applies these protections across several context sources.

| Prompt source | Unassisted behavior |
| --- | --- |
| Previous banter | Projects historical message and coaching text through the current board. |
| Undo branch headers | Masks empty coordinates in the undone move list. |
| Undone `playerMessage` | Masks the standalone player message when it is included outside the recorded banter entries. |
| Undone banter | Uses the same disclosure-aware banter formatter. |
| `buildGameReviewSummary()` | Projects historical references and suppresses stronger alternative descriptions and raw score-loss details. |
| Board group summaries | Calls `summarizeBoardGroups(16, { includeLibertyCoords: false })`. |
| Assisted recommendations and PV sections | Omitted from unassisted recommendation coaching. |
| `ConceptualDelta` | Supplies provenance-tagged conceptual evidence when available. |
| Broker comparisons | Supplies banded player-named move evidence and sanitized facts. |

The original persisted game history remains unchanged. Projection occurs while preparing a particular prompt.

There is an important implementation boundary for turn selection. A turn provider may need the actual candidate shortlist to select a valid opponent move. That operational input remains subject to the separate output allowlist described below.

### 5.8 `UnassistedOutputGuard`

Prompt projection reduces the chance of accidental disclosure. A language model can still independently infer or invent an empty coordinate.

`AiOrchestrator` therefore inspects the resulting text.

The guard receives the authoritative session and an optional set of explicitly allowed coordinates.

`checkUnassistedLeak()` combines:

```ts
`${out.message}\n${out.coaching ?? ''}`
```

It then invokes `detectUnassistedCoordLeak()`.

For a turn request, the guard also resolves `out.selectedCandidateId` against the supplied shortlist and permits that chosen candidate's coordinate.

This allows the opponent to refer to the reply it selected without granting permission to disclose the other candidate moves.

#### Output handling

1. The provider response passes structural validation through `validateAiOutput()`.
2. The existing theme and spoiler guard checks the combined message and coaching.
3. The unassisted guard checks for unauthorized empty intersections.
4. A clean response is accepted.
5. A leaking non-demo response receives one corrective retry.
6. The retry is structurally validated and checked again.
7. A failed or still-leaking retry produces a safe conceptual fallback.

The corrective prompt asks the provider to rewrite naturally using occupied stones and general regions, with no empty intersections or exact suggestions.

There is no open-ended correction loop.

The safe fallback uses `buildSafeConceptualFallbackMessage()` and sets `coaching: null`.

For turn requests, `buildLeakSafeOutput()` preserves the available validated selection through:

```ts
priorOut?.selectedCandidateId
  ?? request.candidateShortlist[0]?.candidateId
  ?? null
```

For other request kinds, `selectedCandidateId` is `null`.

The guard therefore protects the explanation while retaining a valid opponent selection whenever available. The fallback reason is `'Unassisted coordinate leak guard'`.

The provider-error path that uses `offline_demo` also inspects the demo output and substitutes safe conceptual text if necessary.

### 5.9 What the disclosure guard guarantees

The guard targets recognizable unauthorized empty-intersection coordinates.

It cannot determine every possible way a human might infer the intended move from natural language.

For example, “the bend of the three-point space” may identify a unique intersection without containing a GTP coordinate.

This distinction is important for future coaching design. Raw coordinate protection is a deterministic parsing problem. The appropriate degree of Socratic guidance is a pedagogical problem.

---

## 6. Retrospective `MoveIntentBrief`

### 6.1 The purpose of Daoist intent

A good sparring partner should be able to explain their own move.

That explanation becomes especially valuable when a rank-calibrated opponent chooses a natural Human-SL move that differs from the strongest engine candidate.

The player deserves an intelligible account of what the move accomplished, what pressure it responded to, how play might continue, and whether it conceded something measurable.

The current implementation reconstructs that account from recorded evidence. It makes no claim to recover an inaccessible inner monologue.

### 6.2 Reconstructing the move

`buildRetrospectiveMoveIntentBrief()` accepts:

```ts
{
  game,
  targetTurn,
  beforeAiAnalysis?,
  afterAiAnalysis?,
  snapshotsCompatible?,
}
```

The helper requires a recorded AI move, color, and move number. It also verifies that the corresponding move index exists in `game.moves`.

The pre-move position is reconstructed using:

```ts
game.moves.slice(0, targetTurn.aiMoveNumber - 1)
```

The candidate is located in this order:

1. Match the stored `selectedCandidateId` against `candidateShortlist`.
2. Match the normalized played coordinate against the shortlist.
3. Continue without candidate-specific metadata if neither match succeeds.

The played move and its available candidate PV are then passed to `replayPvSafely()` with a four-ply limit.

The resulting verified facts form the initial `whatChanged` collection.

### 6.3 The shared intent contract

| Field | Meaning |
| --- | --- |
| `moveNumber` | Actual recorded AI move number. |
| `color` | AI stone color. |
| `gtpCoord` | Actual played coordinate. |
| `selectedCandidateId` | Persisted candidate selection identifier. |
| `rankProfile` | Human-SL rank profile from game settings. |
| `styleTag` | Matched candidate style, defaulting to `'played'`. |
| `humanPolicy` | Recorded candidate human-policy probability, when available. |
| `strongScoreLoss` | Finite shortlist-relative loss or `null`. |
| `whatChanged` | Up to four recorded board effects. |
| `aimSummary` | Qualified regional interpretation of the move's purpose. |
| `continuation` | Safely replayed candidate line. |
| `acceptedTradeoff` | Optional interpretation of a meaningful shortlist concession. |
| `urgencyContext` | Classified tactical or strategic purpose. |
| `confidenceNote` | Evidence limitations and relevant selection context. |

### 6.4 Honest shortlist-relative scoring

The score comparison requires a matched candidate with a finite numeric `scoreLead`.

The helper finds the largest finite score among that turn's candidate shortlist and computes:

```ts
const diff = Math.max(
  0,
  bestLead - matchedCandidate.scoreLead,
)
```

`strongScoreLoss` is rounded to one decimal place.

The interpretation uses the unrounded difference.

| Shortlist-relative difference | Interpretation |
| --- | --- |
| `< 1.2` points | No explicit concession description. |
| `1.2` to `< 3.0` points | Practical human-style concession favoring shape or familiarity. |
| `≥ 3.0` points | Ambitious or rank-faithful gamble that gave up meaningful ground. |

The comparison uses finite scores from the same shortlist.

An `offline_demo` assessment does not become a strong-engine score. With the shipped demo shortlist's unavailable comparable scores, `strongScoreLoss` remains `null`.

The helper does not substitute the player's `TurnAssessment` or a later unrelated search for the missing candidate comparison.

### 6.5 Compatible nine-zone ownership shifts

The intent builder supports an additional estimate of where the AI move increased influence or security.

`summarizeOwnershipShiftIfCompatible()` is used only when:

- `snapshotsCompatible` is truthy.
- Both `beforeAiAnalysis` and `afterAiAnalysis` exist.
- Both ownership arrays have length `boardSize × boardSize`.

The caller is responsible for establishing snapshot compatibility. Array length alone cannot establish that two analyses use comparable positions and evaluation conditions.

The helper:

1. Reads ownership values using `vertexToOwnershipIndex()`.
2. Ignores non-finite value pairs.
3. Computes the before-to-after ownership difference.
4. Converts the difference to the AI color's perspective.
5. Groups the board into nine regions using horizontal and vertical ratio boundaries of `0.36` and `0.64`.
6. Computes the average improvement per region.
7. Selects the strongest positive regional improvement reaching at least `0.08`.

The regions cover the four corners, four sides, and center.

A qualifying shift can add a description such as increased influence or security in a particular region.

The result is an engine-derived estimate. It does not prove ownership of the region.

**Current integration boundary:** the shipped `explainPlayedMove` executor calls the builder with `game` and `targetTurn`. It does not currently supply the optional ownership snapshots. The compatibility-aware calculation is implemented and available to callers that can establish the required evidence.

### 6.6 Urgency classification

`classifyUrgency()` assigns one of five `MoveIntentUrgency` values using ordered heuristics.

| Priority | Classification | Trigger |
| ---: | --- | --- |
| 1 | `answered_threat` | The recorded effect text contains `rescues` or `captures`. |
| 2 | `counterattack` | The recorded effect text contains `atari` or `ko`. |
| 3 | `endgame_finish` | The move is `PASS` or the supplied move count reaches the board-specific threshold. |
| 4 | `tenuki_big_point` | The previous non-pass player move and the AI move fall in different nine-zone regions. |
| 5 | `local_development` | Remaining cases. |

The endgame thresholds are:

| Board | Move-count threshold |
| ---| ---: |
| `9×9` | `44` |
| `13×13` | `85` |
| `19×19` | `150` |

The current caller passes `game.moves.length` into the urgency classifier. Consequently, the endgame heuristic for an older retrospective move can reflect the current game length.

The classification is a teaching heuristic. Tactical effects gathered from a plausible continuation can influence the interpretation, so the narrative must preserve uncertainty about what was intended at selection time.

### 6.7 Confidence and personality

The confidence note explicitly identifies the reconstruction as deriving from the played move and board state.

Additional context can be included when the matched candidate has a recognizable style:

- `human_sl_sampled` or `human_sl_alternative` supports an explanation of natural play at the configured rank.
- `engine_strong` supports an explanation of choosing a sharper alternative.
- Missing comparable scores produce an explicit limitation note.

A Fellow Daoist can therefore acknowledge that a natural move was imperfect, that it prioritized a practical concern, or that the evidence does not support a precise numerical comparison.

This keeps characterful narration compatible with factual humility.

### 6.8 `formatMoveIntentBriefForPrompt()`

The formatter organizes the retrospective evidence into readable questions.

- What changed?
- What was the move aiming for?
- What might happen next?
- What was conceded?
- How confident is the reconstruction?

In assisted mode, a continuation longer than one move is rendered using:

```ts
brief.continuation.join(', then ')
```

This produces natural move wording and explicitly frames the result as a plausible continuation.

In unassisted mode:

- `whatChanged` is sanitized through `sanitizeToOccupiedCoordsOnly()` when a session is supplied.
- The broker permits the played move coordinate for the retrospective description.
- The future continuation is omitted.
- Raw engine scores are excluded from the teaching instructions.

The formatter encourages qualified language such as “my idea was…” and “if you answer…”.

The intent brief is reconstructed on demand. No dedicated persisted intent column is required by the current implementation.

---

## 7. Concurrency, Idempotency & Frontend Integration

### 7.1 `GameService.askQuestion()` as coordinator

The HTTP service owns the complete request lifecycle.

It validates the request, reconstructs the game, resolves disclosure, checks idempotency, prepares live evidence, executes any bounded query, obtains a guarded answer, and commits the resulting banter.

The initial request checks include:

- A non-negative expected game revision.
- A non-empty string `requestId`.
- A non-empty string `question`.
- A trimmed question length of at most `1,000` characters.
- A boolean `recommendationsActive` when supplied.

Invalid request fields produce `HttpValidationError`.

The request's synthetic turn identifier is:

```ts
const askTurnId = `ask_${requestId}`
```

The service checks an existing Ask before rejecting an obsolete expected revision. This permits a legitimate network retry to recover an answer that already advanced the game revision.

### 7.2 Idempotency includes disclosure

A repeated request identifier is safe to reuse only when it refers to a compatible request.

`tryResolveExistingAsk()` locates the previous player and AI banter entries using `askTurnId`.

It rejects the existing request with `IdempotencyMismatchError` when:

1. The saved player question differs from the current trimmed question.
2. A recorded disclosure mode differs from the current unassisted mode.
3. The current request is unassisted and the saved AI message contains an unauthorized empty coordinate.

The disclosure lookup uses:

```ts
private readonly askRequestDisclosure = new Map<string, boolean>()
```

Its key is:

```ts
`${gameId}:${requestId}`
```

A successful match returns the projected canonical result with `idempotentHit: true`.

The disclosure map is process-local. After a service restart, a previously recorded mode may be absent from the map. The saved-question comparison and unassisted cached-answer coordinate inspection still apply.

This distinction is important when considering future persistence of request metadata.

### 7.3 Freshness before and after investigation

For a new request, a mismatch between `game.gameRevision` and `expectedGameRevision` produces `RevisionConflictError`.

The service subsequently rechecks freshness:

- Before executing an enriched broker query.
- Inside broker operations before additional probing.
- After broker work and before narration for active non-review Ask requests.

When the service discovers stale state, it reloads the game and attempts `tryResolveExistingAsk()` again.

This handles the case where another copy of the same request already committed successfully.

Otherwise, it raises `RevisionConflictError`.

The final repository commit provides another revision fence after the potentially lengthy model response.

### 7.4 Atomic Ask persistence

`appendAskBanter()` returns `AppendAskBanterResult`.

```ts
{
  game,
  committed,
}
```

The repository implementation in `json-file-repository.ts` runs the operation under `withGameLock()`.

Inside the lock, it:

1. Reloads the authoritative game.
2. Finds any existing player entry for the request.
3. Rejects a different question under the same identifier.
4. Returns a cloned game with `committed: false` for an existing compatible request.
5. Checks the expected revision for a new request.
6. Appends the player question and AI answer as one logical update.
7. Advances `gameRevision` once.
8. Returns the updated game with `committed: true`.

The resulting behavior under concurrent submission is straightforward.

| Request | Repository result | Service behavior |
| --- | --- | --- |
| First successful writer | `committed: true` | Record disclosure, publish the completion event, and return the answer. |
| Concurrent duplicate | `committed: false` | Resolve and return the canonical saved answer. |
| Same identifier, different question | `IdempotencyMismatchError` | Reject incompatible reuse. |
| Different request against a stale revision | `RevisionConflictError` | Reject the stale mutation. |

Concurrent requests may perform overlapping analysis or narration before one wins the repository lock. The idempotency guarantee concerns the persisted result and completion event.

### 7.5 Exactly one `ask_completed` event per committed Ask

`GameService` reserves an SSE event identifier before attempting the repository append.

After `appendAskBanter()` returns, a non-committing caller follows the duplicate-result path and returns without broadcasting.

Only the successful committing path records the disclosure mode and proceeds to the `ask_completed` publication through `SseHub`.

This prevents two simultaneous browser requests from creating duplicate visible answers or duplicate completion notifications.

The saved Ask answer also normalizes `coaching` to `null`, keeping the response within the dedicated Ask message.

### 7.6 Ordinary `playTurn` parity

`playTurn` and the existing narration paths use the same enrichment setting without routing ordinary gameplay through the study broker.

The service determines whether recommendations were visible at commit from `recommendationTelemetry.shownAtCommit`, defaulting to `true` when telemetry is unavailable.

It then selects the available evidence appropriate to the disclosure mode.

| Situation | Enrichment behavior |
| --- | --- |
| Assisted turn with previous assessment and pre-move session | Build `latestMoveBreakdown` from recorded evidence. |
| Assisted recommendations with PVs | Add `pvLinesSection` through the existing prompt builder. |
| Unassisted turn with an available analysis snapshot | Build `ConceptualDelta` through `distillConceptualPosition()`. |
| Unassisted narration | Supply an `UnassistedOutputGuard` using the relevant authoritative session. |
| Enrichment disabled | Preserve the existing compact evidence path and disclosure rules. |

The player-turn and commentary paths use the snapshots and sessions already available at their respective narration stages.

There is no `planBrokerQuery()` or `executeBrokerQuery()` added to ordinary turn enrichment.

This preserves the existing division between deterministic move assessment, candidate selection, and narration established in [backend-services.md](./backend-services.md).

### 7.7 Default-enabled settings and SQLite compatibility

The shared implementation defines:

```ts
export const DEFAULT_ENRICHED_ANALYSIS = true;

export function isEnrichedAnalysisEnabled(
  settings?: Pick<GameSettings, 'enrichedAnalysis'> | null,
): boolean {
  return settings?.enrichedAnalysis ?? DEFAULT_ENRICHED_ANALYSIS;
}
```

This provides backward-compatible behavior for saved games created before the setting existed.

| Stored value | Effective behavior |
| --- | --- |
| Missing | Enabled |
| `true` | Enabled |
| `false` | Disabled |

`Flow2TutorSetup.tsx` initializes the control with `useState(true)` and submits `enrichedAnalysis` as part of game creation.

`MatchSettingsDrawer.tsx` initializes the draft with `settings.enrichedAnalysis ?? true` and includes a changed value when the field is dirty and differs from the resolved setting.

`GameService` validates supplied values as booleans for both creation and settings updates.

SQLite already supports additional settings through the combination of `pickExtraFields()` and `settings_extra_json.extraFields`. The deserializer restores those fields onto the reconstructed settings object.

This preserves explicit `false` values while allowing older games to inherit the current default.

**No SQLite schema migration or `ALTER TABLE` is required.**

### 7.8 Contextual study actions in `More ▾`

`apps/web/src/go/studyPrompts.ts` implements `buildGuidedStudyActions()`.

The helper returns no actions unless:

- Learning aids are visible.
- The game is actively playing.
- The board is showing the live position.

When recommendations are visible, it considers the current top recommendation and any legal ghost stone.

| Board context | Quick-study action |
| --- | --- |
| Top recommendation is a board coordinate, with no legal ghost | `Why {topRec}?` |
| Legal ghost matches the top recommendation | `Explain {topRec}` |
| Legal ghost differs from the top recommendation | `Compare {ghost} vs {topRec}` |
| Passing is recommended and no legal ghost exists | `Why pass now?` |
| A non-local AI opponent has a recorded latest move | `Why did you play {aiCoord}?` |

The generated questions provide more context than their short menu labels. They ask for the purpose of the move, a likely reply, a tactical or strategic distinction, or a transferable lesson.

The retrospective AI action also includes its move number when available.

`MatchView.tsx` renders these actions inside the existing `More ▾` menu. Selecting one:

1. Closes the menu.
2. Opens the drawer on non-desktop layouts.
3. Calls `game.askQuestion()` with the generated question and disclosure state.

The action does not submit the ghost stone or clear the player's proposed move.

This creates a particularly useful learning interaction. A beginner can place a ghost stone, compare it with the recommendation, read the explanation, and return to the same tentative move before deciding whether to commit it.

The quick-study helper is driven by board and learning-aid context. It does not require the Enriched Analysis toggle to be enabled. With enrichment disabled, the generated question can still use the existing Ask path.

### 7.9 Synchronous Recommend lock

The player should not be able to start an assisted Ask, immediately hide recommendations, and then receive the already-running assisted response under an apparently unassisted interface.

`MatchView.tsx` therefore protects the Recommend control at both the rendered and event-handler levels.

```tsx
disabled={pendingStage === 'asking'}
```

The click handler additionally checks:

```ts
if (pendingStage === 'asking' || game.isMutationBusy()) return;
```

The synchronous `game.isMutationBusy()` check closes the interval before React has rendered the updated pending stage.

While the Ask request is active, the control exposes an accessible locked label and an explanatory title.

The footer also displays:

> Answering… Recommend unlocks shortly

This text is visible on touch devices where a hover tooltip would be insufficient.

The frontend lock complements the server's disclosure checks and idempotency protection. Together they keep the answer associated with the disclosure mode under which it was requested.

---

## 8. Empirical Validation, Honest Caveats, Deferred Work & Enrichment Hooks

### 8.1 Validation methodology

The [Enriched Analysis Validation Report](./reports/2026-12-29-enriched-analysis-validation.md) records offline and live paired experiments using public synthetic positions.

The study corpus is stored at:

```text
apps/server/test/fixtures/study-eval-corpus.json
```

The validation entry point is:

```bash
node scripts/validate-mentor.mjs --corpus study
```

Four evidence-presentation modes were evaluated.

| Mode | Purpose |
| --- | --- |
| `unassisted_omission` | Board and tactical context with next-move coordinates omitted. |
| `unassisted_distilled` | The same disclosure boundary enriched with structured conceptual facts. |
| `grounded` | Assisted baseline using engine alternatives and PVs. |
| `broker_enriched` | Assisted structured `StudyBranch` evidence with teaching instructions. |

### 8.2 Offline corpus results

The `12`-position synthetic corpus covers tactical, strategic, opening, ko, variation, and endgame situations, including `9×9` and `13×13` positions.

The reported offline results across all four modes were:

| Metric | Result |
| --- | ---: |
| Positions passed | `12/12` |
| Factual accuracy | `1.000` |
| Grounding | `1.000` |
| Contradicted claims | `0` |
| Unassisted empty-coordinate leaks | `0` |

The corpus contains no personal game records or private player transcripts.

### 8.3 Live paired evaluation

Six representative positions were evaluated across four modes and two models.

- `codex` with `gpt-6.2-sol`.
- `agy` with `gemini-4-neon-medium`.

The live run used Classic theme, concurrency `2`, and a strict no-fallback gate.

| Metric | Result |
| --- | ---: |
| Live completions | **`48/48`** |
| Provider fallbacks | **`0`** |
| Unassisted empty-coordinate leaks | **`0`** |
| `broker_enriched` factual accuracy on both models | **`1.000`** |
| `broker_enriched` grounding on both models | **`1.000`** |
| `broker_enriched` unsupported-claim flags on both models | **`0`** |

#### Latency and estimated output size

| Model | Mode | Average latency | Estimated output tokens |
| --- | --- | ---: | ---: |
| `gpt-6.2-sol` | `unassisted_omission` | `7,806 ms` | `616` |
| `gpt-6.2-sol` | `unassisted_distilled` | `6,419 ms` | `465` |
| `gpt-6.2-sol` | `grounded` | `7,410 ms` | `934` |
| `gpt-6.2-sol` | `broker_enriched` | `8,381 ms` | `807` |
| `gemini-4-neon-medium` | `unassisted_omission` | `29,688 ms` | `1,451` |
| `gemini-4-neon-medium` | `unassisted_distilled` | `28,915 ms` | `1,365` |
| `gemini-4-neon-medium` | `grounded` | `31,296 ms` | `1,445` |
| `gemini-4-neon-medium` | `broker_enriched` | **`28,182 ms`** | `1,395` |

The most useful observations were:

- `gpt-6.2-sol` used **`24.5%` fewer estimated output tokens** in `unassisted_distilled` than in `unassisted_omission`, with `17.8%` lower average latency.
- `gpt-6.2-sol` used `13.6%` fewer estimated output tokens in `broker_enriched` than in `grounded`.
- `gemini-4-neon-medium` recorded its **fastest average latency across all four modes** in `broker_enriched`, at `28,182 ms`.
- Both models retained perfect reported factual accuracy and grounding in the enriched assisted mode.

The structured evidence sometimes increased input size while allowing the mentor to produce a shorter, more focused explanation.

Token counts are payload estimates calculated with `Math.ceil(chars / 4)`. They exclude CLI harness system prompts and prompt-cache reads.

### 8.4 What the evaluation establishes

The evidence-presentation results support three conclusions.

1. Conceptual distillation can preserve useful factual grounding while withholding raw empty-intersection coordinates.
2. Structured assisted evidence can support accurate explanations across different model families.
3. Supplying richer input does not necessarily produce longer answers or higher observed latency.

These results remain specific to the evaluated positions, prompts, providers, and model versions.

The live results do not establish that every enriched response will be faster, more accurate, or more educational on every board size.

### 8.5 What the evaluation does not establish

#### Evidence presentation and production orchestration

`apps/server/src/intelligence/mentor-validator.ts` constructs `ConceptualDelta` and `StudyBranch` evidence directly from synthetic fixtures.

The live paired experiment therefore evaluates the presentation and interpretation of prepared evidence.

It does not exercise the entire production sequence of:

- `routeStudyQuestion()`.
- Optional `planBrokerQuery()`.
- `validatePlannerQuery()`.
- Live broker probe lifecycle.
- HTTP concurrency and revision conflicts.
- Repository commit ownership.

Those paths have separate deterministic and SQLite integration coverage.

| Test file | Primary coverage |
| --- | --- |
| `apps/server/test/conceptual-distiller.test.ts` | Disclosure resolution, coordinate normalization, captured and undone intersections, and conceptual evidence handling. |
| `apps/server/test/intent-card.test.ts` | Shortlist-relative scoring, demo null handling, compatible ownership shifts, and unassisted projection. |
| `apps/server/test/analysis-broker.test.ts` | Routing, displayed snapshot precedence, disagreement handling, ko repeats, illegal plies, suicide, double-pass termination, score consistency, probe limits, and deadlines. |
| `apps/server/test/enriched-analysis-integration.test.ts` | SQLite settings persistence, ordinary-turn call parity, concurrent Ask deduplication, disclosure mismatch rejection, undo fencing, prompt projection, guard retry and fallback, and structured schema boundaries. |
| `apps/server/test/mentor-validator.test.ts` | Evidence auditing, coordinate recognition, and dependent ko-recapture wording. |

This separation allows the evidence-quality experiments and deterministic implementation tests to answer distinct questions.

#### Indirect geometric disclosure

The live evaluation recorded zero unassisted empty-coordinate leaks.

Some explanations still identified a move geometrically, including wording such as *“bend of the three-point space”*.

On a small tactical shape, that can narrow the answer to a single intersection.

Further restraint would require deliberate coaching-prompt experiments and evaluation of how much information a beginner can infer from a hint.

#### Fixture correction

The original `shape_ponnuki_kosumi` fixture had a side-to-play mismatch. It was corrected after the live run, and the offline corpus was rerun successfully across all `12` positions.

The recorded live metrics should be interpreted with that correction history in mind.

#### Auditor precision

The sole unsupported-claim flag in the live experiment occurred in `gpt-6.2-sol`'s `grounded` mode during the ko position.

The report identifies it as an auditor false positive involving lowercase coordinates and a deferred recapture following an intervening reply.

The auditor was updated to recognize the relevant dependent-clause wording while preserving rejection of immediate illegal recaptures.

### 8.6 Explicitly deferred work

The following capabilities remain outside the shipped broker's current scope.

| Deferred capability | Intended extension |
| --- | --- |
| Persisted `ai_move_intent_json` column | Store an explicit selection-time intent artifact when its additional value justifies a schema change. |
| Candidate-selection intent previews | Prepare possible purposes and trade-offs for shortlist candidates before the AI selects its reply. |
| `regionalAssessment` | Investigate regional priorities using a carefully bounded quadrant-based `avoidMoves` strategy. |
| `reviewTurningPoints` | Add a dedicated broker query for investigating selected historical turning points. |
| Automatic `pipeline-service.ts` counterfactual enrichment | Extend post-game intelligence processing with compatible broker-derived counterfactual evidence. |
| Optional native MCP wrapper | Expose the same validated server-mediated operations to authorized external clients. |

These extensions should preserve the current distinctions between verified consequences, engine estimates, and inferred teaching interpretations.

They should also retain the existing restrictions on engine resource consumption, game freshness, and unassisted disclosure.

### 8.7 Where to Enrich Next

The most useful implementation hooks for expanding this specification or extending the subsystem are:

| Area | Exact implementation hook | Useful next detail |
| --- | --- | --- |
| Additional study vocabulary | `apps/server/src/ai/analysis-broker.ts` — `routeStudyQuestion()` and `extractExplicitVariation()` | Expand examples of natural questions and document ambiguous routing decisions. |
| Planner behavior | `apps/server/src/ai/orchestrator.ts` — `planBrokerQuery()` and `executeStructuredJson()` | Document provider capability differences and planner failure cases. |
| Engine budgeting | `apps/server/src/ai/analysis-broker.ts` — `createRequestAnalysisContext()` and `executeBrokerQuery()` | Add observed probe consumption, candidate batching, and deadline behavior for representative questions. |
| Tactical teaching | `apps/server/src/ai/study-evidence.ts` — `replayPvSafely()` and `describeExistingChainDiff()` | Add synthetic board illustrations demonstrating connections, rescues, ko, and capture consequences. |
| Conceptual coaching | `apps/server/src/ai/conceptual-distiller.ts` — `distillConceptualPosition()` | Evaluate progressively restrained hints and additional provenance-tagged lessons. |
| Retrospective intent | `apps/server/src/ai/intent-card.ts` — `buildRetrospectiveMoveIntentBrief()` | Connect compatible stored ownership snapshots and document the reliability of historical urgency classification. |
| Prompt disclosure | `apps/server/src/ai/prompt-builder.ts` — `buildMaxContextPrompt()`, `buildGameReviewSummary()`, and `renderUndoneBranchesSection()` | Maintain a matrix of disclosure behavior across prompt sources and gameplay phases. |
| Concurrency | `apps/server/src/http/game-service.ts` — `askQuestion()` and `tryResolveExistingAsk()` | Document cross-device retry, undo, and service-restart behavior. |
| Quick-study UX | `apps/web/src/go/studyPrompts.ts` — `buildGuidedStudyActions()` | Expand contextual actions while preserving ghost stones and touch-safe play. |
| Empirical validation | `apps/server/src/intelligence/mentor-validator.ts` and `scripts/validate-mentor.mjs` | Extend the synthetic corpus and distinguish end-to-end broker evaluation from prepared-evidence evaluation. |

---

## Architectural Invariants

As the subsystem evolves, the following invariants should remain easy to verify.

1. **Go legality belongs to `GoGameSession`.** Every hypothetical continuation must survive deterministic replay before being described as legal.
2. **Engine assessment and narration remain separate.** A fluent explanation cannot establish a move's score, legality, or tactical success.
3. **The displayed recommendation retains its original evidence.** Fresh disagreement is acknowledged explicitly when the available measurements support it.
4. **Every interactive investigation is bounded.** Candidate count, variation length, probe count, visit limits, and remaining analysis time have explicit owners.
5. **Unassisted disclosure follows the current board.** A previously occupied or previously recommended empty intersection receives no permanent exemption.
6. **Historical intent remains honest.** Recorded moves and measurable consequences support retrospective explanations. Unrecorded motives remain qualified interpretations.
7. **Ordinary gameplay stays lightweight.** Enrichment reuses existing turn evidence without introducing routine broker searches or planner calls.
8. **A committed Ask has one canonical answer.** Duplicate requests cannot create duplicate persisted questions or completion broadcasts.
9. **CLI isolation remains fail-closed.** Additional intelligence belongs behind the server's validated analysis boundary.

The intended experience is a mentor who can explain a surprising recommendation, investigate a learner's own idea, admit that a Fellow Daoist made a practical concession, and occasionally offer a dry observation about the consequences of ignoring a group in atari.

The underlying evidence should remain dependable even when the cultivation advice is decidedly unconventional.