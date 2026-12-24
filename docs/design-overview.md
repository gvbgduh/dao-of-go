# Dao of Go — Technical Design & Architecture Overview

> **Document Role:** System architecture, latest Node.js (`v26.13.1`+) TypeScript backend, 3D glass frontend, deterministic Go rules (`packages/go-core`), first-class `KataGo + Human-SL` engine/assessor integration, Max-Context-First CLI-first AI orchestration, persistence schema, and Tailscale blueprint. See [backend-services.md](./backend-services.md) for `GameService`, `SseHub`, `BackupService`, and runtime flow diagrams, [sqlite-schema.md](./sqlite-schema.md) for the relational SQLite `v2` ER diagram, and [m1-1-go-stack-analysis.md](./m1-1-go-stack-analysis.md) for the `M1-1 (Go rules & assessor analysis)` pros/cons & `M1-5 (Cross-model design review)` resolution record.

---

## 1. Architecture Summary

**Dao of Go** strictly separates deterministic Go correctness/strength from LLM narrative creativity:

```text
+-----------------------------------------------------------------------+
|  Browser Client (Desktop / Laptop / iPad / iPhone Max)                |
|  React 19 + TypeScript + Vite 8 + Tailwind v4 + Three.js (R3F v9)     |
|  - Chamfered Crystal Glass Bezel + Clearcoat Obsidian Field & Stones  |
|  - 3D Angle Switcher + 1-Tap Top-Down Flip + Ask-vs-Place Controls    |
|  - Flow 1 Codex / Flow 2 Tutor Overlays / Flow 3 Duel Banter UI       |
+-----------------------------------+-----------------------------------+
                                    | HTTP / Resumable SSE (Tailscale HTTPS)
+-----------------------------------v-----------------------------------+
|  Local Backend Server (WSL Ubuntu-24.04, Latest Node.js v26.13.1+ TS) |
|                                                                       |
|  +-----------------------------+   +-------------------------------+  |
|  | Deterministic Go & Engine   |   | Pluggable AI Orchestrator     |  |
|  | - packages/go-core          |   | - CLI-First (private temp dir,|  |
|  |   (@sabaki/go-board + sgf,  |   |   tools/MCP/settings disabled,|  |
|  |   PSK, RulesConfig, Chinese |   |   isolation probe): claude,   |  |
|  |   scoring, 4-way coords)    |   |   codex, agy, kimi, opt. pi   |  |
|  | - First-Class KataGo +      |   | - Ollama / BYOK API / Demo    |  |
|  |   Human-SL (includePolicy,  |   | - Max-Context-First Packet    |  |
|  |   full move prefix, black   |   |   (budgeted verbatim banter + |  |
|  |   perspective, pondering)   |   |   per-turn annotations + grid)|  |
|  +--------------+--------------+   +---------------+---------------+  |
|                 +------------------+---------------+                  |
|                                    |                                  |
|                 +------------------v------------------+               |
|                 | GameRepository (Atomic fsync JSON on|               |
|                 | ext4 w/ gameRevision + turnId CAS   |               |
|                 | or built-in node:sqlite v2 + SGF)   |               |
|                 +-------------------------------------+               |
+-----------------------------------------------------------------------+
```

### Locked Backend Stack: Latest Node.js (`v26.13.1`+) + TypeScript (`D7 (Backend runtime: Node vs Deno)`)
- **Latest Versions Baseline:** Run on Node.js **`v26.13.1`+** alongside current Vite 8, React 19, Three.js, TypeScript, and `@sabaki/*` packages (`package.json` enforces `"node": ">=26.13.1"`).
- **Execution & Workspaces:** Use `tsx` + `tsc --build` (`erasableSyntaxOnly`, avoiding TS `enum`s) across unified npm workspaces (`apps/web`, `apps/server`, `packages/shared`, `packages/go-core`), sharing deterministic rules cleanly between browser preview and server.

---

## 2. 3D Glossy Glass Frontend & Responsive Ergonomics

### Refined Rendering Blueprint (`M1-3 (3D glass & camera-flip prototype)` + `M1-3b (Glass material refinement)`)
- **Core:** React 19 + TypeScript + Vite 8 + Tailwind v4 + `three` + `@react-three/fiber` v9 + `@react-three/drei` v10.
- **True Crystal-Glass Material & Proportion Specs (validated on Desktop, iPad, and iPhone):**
  - **Hollow Faceted Crystal Bezel:** Single indexed hollow square ring around the playing field (`10.25` outer width over `9.55` field, `0.50` thickness, `0.10` top / `0.06` bottom 45° chamfers, `0.035` inner lip bevel, `renderOrder={0}`). Material identity stays **locked** to the selected GPU tier so the bezel never flips mid-game: **`GPU: High`** keeps `MeshPhysicalMaterial` (`transmission=0.96`, `transparent={false}`, `ior=1.5`, `roughness=0.055`, `metalness=0`, pale ice tint `#e0faff`, calibrated cyan attenuation, zero emission, `THREE.FrontSide`) while `HIGH_PERF_STEPS` scales `gl.transmissionResolutionScale` (`0.50 → 0.35 → 0.25`) and DPR (`[1, 2] → [1, 1]`); **`GPU: Low`** uses a genuinely translucent single-pass Fresnel + 45°-chamfer alpha shader (`mobile-crystal-bezel-v2`, `color="#82c9df"`, `opacity=0.18`, `transparent`, `depthWrite={false}`, `NormalBlending`, `THREE.FrontSide`) while `MOBILE_PERF_STEPS` scales DPR (`[1, 1.75] → [1, 1]`). `FpsMonitor` samples disjoint `1000ms` windows (`144` max samples, `2.5s` warmup, skipping `document.hidden` frames and resetting on `paused`/`visibilitychange`) with `8s` cooldown (`p95 > 50ms` ×2 severe, `> 36ms` ×3 slow, `> 33ms` ×8 marginal downgrade; `< 23ms` ×10 upgrade).
  - **Single Dark Clearcoat Insert + 360° Visible Backdrops:** One opaque `#080b10` clearcoat insert (`clearcoat=1`, `clearcoatRoughness=0.16`) with a 2048px mipmapped/anisotropic silver grid, `hoshi`, and optional Xianxia corner filigree composited beneath the clearcoat. Ground the slab on a radial-vignetted textured plinth (`17×17` tinted per backdrop) + soft contact shadow so smooth nebula skies and crisp 3D `<Stars />` remain visible 360° around and beneath the board.
  - **Single-Pass Crystal Stones (`InstancedMesh`):** Scale radius down to **`0.43 × cellStep`** and height to **`0.30 × cellStep`** (14% daylight between neighbors) with a flattened foot and `192×192` `blur(1px)` view-offset under-stone reflections. Both smoked obsidian-teal black stones and crisp translucent crystal white stones (`#dce8f2`) use single-pass Fresnel + cube-env refraction `onBeforeCompile` shaders (zero per-stone `transmission` passes, keeping dense `19×19` 3D boards fast and stable on mobile Safari without WebGL context loss), with a backing ring behind ghost stone reticles.
  - **Input, Pointer & WebGL Lifecycle (`Sol 6.2` fixes):** Observe gestures passively via `BoardPointerInput` (`6px` mouse / `10px` touch tap threshold in Orbit & Top-Down, single-`pointerId` tracking, multitouch/drag/cancel/wheel abort, `cameraDrifted` position `> 0.02` & quaternion `> 0.005` rejection checked **before** `downCoord === upCoord` early return, 2D `ClarityBoard2D` reset on `zoomRevision`, and `busy` tap-diagnostics logging), re-pick against the analytic `BOARD_PLANE` using the active camera, validate bounds & superko, clear hover/draft cleanly on preset resets, clean up WebGL loss listeners properly, and allow explicit **Retry 3D** remounting from **2D Clarity**. Render Flow 1 mini-boards inside one shared canvas (`drei View`) or SVG.

### Camera System, Unified Submit UX & Mobile Precision
- **Orbit Default & Movable Views (`D4 (3D rendering stack)`):** **`Orbit`** (hero 3/4 framing) is the default on all platforms. Selecting any angle (`Orbit (Hero)`, `65° Compare`, `Side 3/4`, `Low Horizon`, `Front`) from the collapsed **`View`** popover smoothly glides and yields immediately on user touch/drag/wheel so the board is always movable. **1-tap upright Top-Down Surface** snapshots/restores the active 3D pose on flip-back and supports 1-finger pan + 2-finger pinch/wheel zoom + a single-cell zoom `<select>` (`1×`/`1.8×`/`2.6×`/`Custom`) with no `Auto-flip`.
- **Zoom/Pan `2D Clarity`, Auto-Collapsing Chat, Always-On Arrows & Slack-Style Multi-Line `MatchComposer`:** **`2D Clarity`** supports SVG `viewBox` drag panning, pinch/wheel zoom, and a single-cell zoom `<select>`. Resting dialogue collapses to a compact corner **Conversation** icon with auto-collapsing pop-up toasts and an expandable two-party history drawer (`You` + opponent + mood toggle). Always-accessible `← ↑ ↓ →` stone-navigation arrows sit inline with `Reset` above a compact status bar and an auto-growing multi-line `<textarea>` **`MatchComposer`** (`rows={1}`, content-based mobile expansion preventing narrow-width wrap oscillation, empty resting height clamped to `44px` with single-line placeholder ellipsis, caret restored to end when refocusing after inspecting the board via `focus`/`pointerup`/`click` while keeping mid-text edits intact once focused, latched `Done` keyboard-dismiss control on touch, unified IME-safe `enterSends` policy with `sr-only` hint, zoomed `visualViewport` clearance, and separate **`Ask`** vs **`Place <coord>`** actions).
- **Resumable Network UX:** Dynamic `dvh` sizing + turn timeline keyed by `(gameRevision, branch, turnNumber)` + resumable snapshot/cursor sync so Safari backgrounding never loses replies or streams.
- **PWA / Add-to-Home-Screen Icon Set (`assets/icons/`):** Canonical `1024×1024` 3D crystal-glass icon and derived `180×180` (`apple-touch-icon.png`), `192×192`, `512×512` (standard & maskable), `32×32`, and multi-size `.ico` assets plus `manifest.webmanifest` / Apple web-app meta tags wired in `spikes/m1-3-3d-glass/` for `M4 (Frontend & UI)` and `M6 (Tailscale & OSS launch)` reuse.

---

## 3. Deterministic Go Rules (`packages/go-core`) & First-Class `KataGo + Human-SL`

### `packages/go-core` Hardening Specs
- Built on **`@sabaki/go-board` + `@sabaki/sgf`** (with `online-go/goban` & KataGo as **dev-only differential fuzz oracles**).
- Validate integer bounds before indexing `board[row * size + col]`; force `{ preventOverwrite: true, preventSuicide: true, preventKo: true }` returning typed rejection reasons (`occupied | suicide | ko | superko`).
- **Positional Superko & Takebacks:** Seed PSK `Set<string>` from the setup board (`initialStones`), compare post-capture layouts **strictly on non-pass stone placements**, and rebuild deterministically from the retained move prefix on Flow 2 takebacks.
- **Canonical `RulesConfig` & Multi-Ruleset Support (`M6-4 (Additional Go rulesets: AGA & Japanese)`):** Persist `{ schemaVersion, boardSize, rulesetPreset, initialStones, initialPlayer, koRule, scoring, suicideAllowed, tax, hasButton, friendlyPassOk, komi, handicap, whiteHandicapBonus }` supporting **Chinese Area** (default `7.5`), **AGA** (pass stones + White final closing pass), **Japanese Territory** (territory + prisoner/dead counts + `tax: 'SEKI'` seki detection), **New Zealand**, and **Tromp-Taylor** (`7.5`), sending the full retained move prefix + explicit JSON `rules` object to every KataGo query (never grid-only). Treat KataGo rule warnings as incompatible failures.
- **Branded 4-Way Coordinate Mapper:** `BoardVertex [x, y]` ↔ `SgfCoord` (`"aa"`, includes `'i'`, canonical `[]` pass output, legacy `tt` input accepted on `<=19`) ↔ `GtpCoord` (`"A1..T19"`, bottom-up, skips `'I'`) ↔ KataGo `ownership[y * size + x]` + separate policy pass slot (`size * size`).
- **Scoring State Machine (`playing -> scoring -> finished`, `scoring -> playing` on dispute):** Supports all five ruleset presets (area counting vs. territory + captures/dead + seki handling; AGA White final closing pass). Bind dead-group proposals to `gameRevision`, remove agreed dead stones on a scoring copy, flood-fill empty regions, apply `komi` + `whiteHandicapBonus` once, and resume disputes cleanly on the live board without switching KataGo to `suicide: true`.

### First-Class `KataGo + Human-SL` Adapter (`GoEngineAdapter`)
**GNU Go is dropped from runtime.** Pre-game selector supports:
1. **`KataGo + Human-SL` (Default):** Single persistent `katago analysis` daemon (`-model <std-net> -human-model <human-sl-net>`). Request `overrideSettings.humanSLProfile` (`rank_20k` → `rank_9d`) AND **`includePolicy: true`**—select opponent moves by **sampling the Human-SL policy head** (filtered through local legality + explicit pass slot), *not* `moveInfos[0]` (which remains standard superhuman search!). Meanwhile, the standard net supplies ground-truth `winrate`, `scoreLead`, `moveInfos[]` + PVs, and `ownership[]`.
2. **`KataGo Standard`:** Single-net analysis + candidate shortlist / full-strength sparring (`-cuda` + `b18c384nbt` on RTX 4070; `-eigenavx2` + `b10c128` for CPU).
3. **`Offline / Rules-Only Demo`:** Zero external binaries (`moveQuality: null`, `unknownReason: 'offline_demo'`).

### Engine-Driven `MoveSource`, Pondering & `TurnAssessment` v1
- **First-Class `KataGo + Human-SL` Adapter & Graded Recommendations:** Supports `katago_human_sl` (`20k`→`9d`), `katago_standard`, and `offline_demo`. Post-AI and post-human `recommendedNextMoves` store up to `MAX_RECOMMENDATION_COUNT` (`9`) legal non-pass candidates per turn and grade them via `gradeRecommendedMoves` (`packages/shared/src/recommendations.ts`, default `5` with `3 / 5 / 7 / 9` setup & `MatchSettingsDrawer` presets) across 7 board-size point-drop tiers (**Gold** optimal `#fbbf24`, **Purple** strong `#c084fc`, **Blue** solid `#38bdf8`, **Green** playable `#34d399`, **Grey** mistake `#94a3b8`, **Light Red** bad `#fca5a5`, **Dark Red** severe blunder `#dc2626`).
- **Local 2-Player Pass & Play (`M7-1 (Local Human vs. Human Pass-and-Play)`):** When `settings.opponentMode === 'human_local'`, `GameService` skips AI opening/reply moves (`aiMoveGtp: null`), evaluates each human turn for move quality and next-player `recommendedNextMoves`, gates referee commentary (`shouldCommentTurn` across `active` / `mistakes_only` / `on_demand`), supports half-move `Undo`, and exports `PB[Black]PW[White]` SGFs.
- **Supervisor Guarantees:** Lock `reportAnalysisWinratesAs = BLACK` (explicitly converted to `perspective`), correlate replies by `{ daemonGeneration, queryId, turnNumber }`, key ponder results by `(historyHash, mover, rules, modelVersions, searchSettings)`, send `{ id, action: "terminate", terminateId }` after invalidating jobs (handling late final/`noResults` packets cleanly), drain both `stdout`/`stderr`, bound line buffers/queues, honor stdin backpressure, warm up with real inference before readiness, verify CUDA+cuDNN (`cuda` → `eigenavx2` fallback), cap VRAM (`nnMaxBatchSize`, `nnCacheSizePowerOfTwo` measured with both models loaded), and reap process groups on exit.
- **`TurnAssessment` v1 Calibration (Full Coverage, Zero Hard Self-Atari Guardrails):** Evaluate played moves explicitly for **all** turns (including non-recommended moves and `pass`) using shared `MIN_ASSESSMENT_VISITS = 15` and `COMPARABLE_VISIT_RATIO = 0.25`, issuing bounded targeted `allowMoves` probes (`<= 12s` shared `probeDeadline`, `includePolicy: false`, `includeOwnership: false`, coordinate-match guard) whenever `bestMove` or `playedMove` is absent or thin. Compute **best-versus-played `scoreLoss`** under comparable visits (recording root swing separately), preserve `humanPolicy: number | null` (never coerce missing policy to `0`), gate `brilliant` on actual top-move identity + `>=100` visits + measured `#2` gap + low `humanPolicy`, store `unknownReason` when `visits < 15` or Offline Demo, and omit raw 361-float `ownership[]` from per-turn disk logs. **No global `avoidSelfAtari` filter is applied:** natural lower-kyu play and strategic self-atari (throw-in, snapback, ko, squeeze) remain unimpeded. Instead, `Human-SL` builds a generic **6-candidate** engine-verified menu (`cand_1` untouched default `human_sl_sampled`, up to `2` reserved distinct top `engine_strong` moves, remaining `human_sl_alternative` moves, each with read-only `GoGameSession.probeMoveTacticalFacts`) so the LLM genuinely selects `selectedCandidateId` — defaulting to `[DEFAULT PICK]` (`cand_1`) while able to steer when asked or after an **Undo**.

---

## 4. Pluggable AI Orchestrator (CLI-First + Max-Context-First)

### Uniform `AiProvider` & Max-Context-First Enrichment (`D3 (AI session vs context replay)`)
- **Locked Context Strategy (`D3 (AI session vs context replay)`):** **Stateless Canonical Replay + `Max-Context-First`** is the sole active conversation source of truth across all providers so mid-game model switches, takebacks, and crash recoveries remain deterministic (optional native CLI session IDs are never relied on as authoritative memory).
- **Prompt Packet (`Max-Context-First` + Verbatim Undo Memory):** Protected static prefix (persona, Flow rules, `spoilerSettings: { spoilersEnabled: false }`, and strict output contract) placed first; followed by **full verbatim eligible banter history** (with `filterEligibleHistory` stripping reminiscence entries when `spoilersEnabled === false` or Classic mode is active), **verbatim undone branch history** (`=== UNDONE BRANCHES / TAKEBACKS (VERBATIM HISTORY) ===`, filtering all `undoneBanter` and orphaned pre-narration player notes through Classic/Spoiler checks and trimming oldest undo branches before compacting live turns), **full ordered per-turn `TurnAssessment` summaries**, and a protected dynamic suffix (**current labeled ASCII grid + recent grid transitions** + current turn's generic 6-candidate menu / `Ask` question — zero raw SGF noise, zero 361-float ownership arrays).
- **Deterministic Window Budgeting & Overflow Compaction:** Compute `usableBudget = contextWindowTokens - reservedOutputTokens - harnessOverheadTokens` using a conservative UTF-8-byte upper bound (`Math.max(Math.ceil(utf8Bytes / 2.8), Math.ceil(chars / 2.8)) + 8`), validating finite positive integers. Under normal `9×9`, `13×13`, and `19×19` matches, 100% of eligible history and assessments stay verbatim (`compacted: false`). Only when `estimatedTokens > usableBudget`, deterministically compact oldest turns first into `CompactedTurnBlock` records preserving `sourceTurnIds`, turn range, notable turns (`brilliant`/`mistake`/`blunder`/`hugeCaptureOrKo`), and recent banter echoes (falling back to a dense turn-range digest if extreme turn counts still overflow) while leaving the static prefix, current board/transitions, and newest turn(s) intact (`ContextBudgetExceededError` if protected sections alone exceed budget).
- **Strict Output Contract & Natural In-Character Replies:** Return `{ selectedCandidateId, mood, message, coaching }` (`selectedCandidateId` is validated with duplicate-key rejection against the turn's `gameRevision`-bound 6-candidate `CandidateMove[]` menu on live `'turn'` requests — defaulting to `cand_1` `[DEFAULT PICK]` unless steered — locked to `cand_1` on `narration_pending` recovery with `replyAlreadyCommitted: true`, or `null` on `'comment'` and `'ask'` requests; never a raw coordinate fallback into an engine turn! All properties are listed in `required` using `["string", "null"]` / `"null"` for nullable fields to satisfy OpenAI/Codex `--output-schema` strict JSON Schema validation). Prompt contracts enforce 100% in-character narration (zero mentions of `"KataGo"`, `"engine"`, `"shortlist"`, or telemetry fields), separate sound continuations from weaker Grey/Red options in tutor prompts, unify coaching inside one cohesive `message` (`coaching: null`), and omit separate rendered coaching tip boxes from `TurnTimelinePanel` in favor of on-demand `Coaching Tip` in `More ▾`.
- **Global Short Turn Remarks (`M7-2 (Global short turn remarks mode)`):** `remarkStyle: 'standard' | 'short_subtext'` applies across Flow 2, Flow 3, and `human_local` turn/comment prompts (`output-validator.ts` enforces `message <= 360` chars and `coaching: null` under `short_subtext`, while keeping direct `Ask` / `Review Game` / `Coaching Tip` responses unrestricted).

### CLI Sandbox & Isolation Probe (`M1-2 (CLI harnesses & context strategy)`)
1. **Tier 1 — Local CLI Harnesses:** `claude`, `codex`, `agy`, `kimi`, optional `pi` + open-harness registry (validated in `spikes/m1-2-cli-harness/`).
   - **Enforceable Isolation Boundary:** Fail-closed gate (`verifiedSandboxFlags === true` required before execution; every harness MUST pass `spikes/m1-2-cli-harness/RESULTS.md` before appearing `enabled: true`):
     - **Separated Sandbox Directories:** Empty private `/tmp` working directory (`cwd` MUST stay at `0` created files) kept **strictly separate** from a sibling `TMPDIR` (required because CLIs such as `claude` create `$TMPDIR/claude-<uid>` runtime sockets) and sibling control dir for schema/output files (read with `O_NOFOLLOW` + regular-file + byte-cap checks).
     - **Minimal Clean Env & Closed Stdin:** Pass only `PATH`, `HOME`, `USER`, `LANG`, `TERM=dumb`, `TMPDIR`/`TMP`/`TEMP`, and explicit harness auth keys (proven to strip arbitrary parent variables); pass prompt via stdin (`usesStdinPrompt: true`) and close `stdin` immediately (`child.stdin.end()`) so non-interactive runners never block waiting on stdin or expose prompts in `argv`.
     - **Per-Harness Invocation Contracts:**
       - `agy` (isolation-probed, grouped **Reasoning Level** picker): groups effort-suffixed Gemini CLI models behind exact raw `thinkingLevelModelIds` (`supportsThinkingLevel: true`, keeping standalone models verbatim, deduplicating base + suffixed entries, passing already-resolved `--model` without re-resolving) via `agy --input-format stream-json --output-format stream-json --disable-slash-commands --sandbox --settings <deny-all-tools-json> --json-schema <schemaFile> --model <model> [-p ...]` sending NDJSON on stdin under explicit auth and `toolPermission: "strict"`, `allowNonWorkspaceAccess: false`, `enableTerminalSandbox: true`, and wildcard deny rules blocking `read_file`, `write_file`, `command`, `mcp`, and URL tools (extracting raw `result.structured_output` while preserving duplicate-key detection).
       - `codex` (isolation-probed): `codex exec --ephemeral --ignore-user-config --ignore-rules --skip-git-repo-check -C <emptyCwd> -s read-only --color never -c features.hooks=false -c features.shell_tool=false -c mcp_servers={} --output-schema <schemaFile> -o <outFile> -` verifying structured schema output, `0` `cwd` writes, stripped canary env, and disabled hooks/shell/MCPs under the user's `CODEX_HOME` auth context.
       - `claude`, `kimi`, & `pi` (optional / fail-closed): `claude` uses `-p --safe-mode --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence --output-format json --json-schema <schemaJson>` when explicitly enabled/authenticated (`disabled` by default when unsubscribed); `kimi` remains fail-closed without native isolation flags; `pi` remains parked in the open-harness registry. Live CLI availability on any host is determined by startup/on-demand isolation probes (`POST /api/providers/probe`, cached in `.gitignore`d `data/cli-probes.json`).
     - **Bounded Deadlines & Process-Group Reaping:** Continuous bounded `stdout`/`stderr` draining (`512 KiB` default cap), separate `startupTimeoutMs` (`20 s`), `idleTimeoutMs` (`30 s`), and `totalTimeoutMs` (`60 s`) deadlines, plus detached process-group reaping (`SIGTERM` -> `SIGKILL` on `-pid`) and hard post-kill resolve caps so callers never hang past timeout even if a child forks a detached descendant retaining pipes.
2. **Tier 2 — Zero-Key OSS:** Ollama + Offline Demo scripted banter.
3. **Tier 3 — Optional BYOK HTTP APIs:** Direct REST adapters via `.env.local`.

---

## 5. Persistence, Compare-and-Swap & Concurrency (`data/` on WSL `ext4`)

- **`GameRepository` Interface** (`saveGame`, `loadGame`, `listGames`, `createOrResumeTurn`, `undoToRevision`, `exportSgf`):
  - **Idempotent Turn State Machine (`gameRevision` + `turnId` + `requestId` + `attemptId`):** Replace bare `expectedMoveNumber` (which aliases after takebacks!) with monotonic **`gameRevision`**. Persist staged phases **`engine_pending -> narration_pending -> complete`** (reusing committed move on narration retries; returning original result on duplicate `requestId`).
  - **Durability on WSL `ext4` (`M6-2 (SQLite upgrade & SGF polish)`, `M8-2 (Relational SQLite migration)`):** Single writer process supporting both atomic JSON persistence (`fsync` temp file -> atomic `rename` -> `fsync` dir) and relational built-in Node **`node:sqlite`** (`SqliteGameRepository`, `SQLITE_SCHEMA_VERSION = 2` when `DAO_OF_GO_STORAGE=sqlite`), sharing identical `gameRevision`, `turnId`, `requestId`, and `attemptId` CAS invariants. See [SQLite Schema (`v2`)](./sqlite-schema.md) for the full `erDiagram` and round-trip guarantees, and [Backend Services](./backend-services.md) for `GameService` topology, HTTP/SSE contracts, and the `BackupService` restore pipeline.
- **Committed SSE Watermark (`sse-hub.ts`):** Separates in-memory `nextEventId` reservations from `committedEventId` so snapshots fetched mid-flight never advertise uncommitted SSE cursors, while `completeTurnNarration` publishes SSE narration deltas only once on `narration_pending -> complete` transitions and re-projects against current `theme` & `spoilerSettings`.
  - **Browser API contracts** live in `@dao-of-go/shared`. `GET /api/roster` accepts optional `theme=xianxia|classic` and `spoilers=true|false` query parameters. Defaults are Xianxia and spoilers disabled. Invalid values return HTTP 400. Classic returns each persona’s Classic counterpart and always disables reminiscence flags.
  - **Saved turn recovery:** The browser can resume a pending turn with its saved request ID, pre-turn revision, and projected payload, or take back the pending move. An explicit resume reuses the original saved message server-side when the browser snapshot filters it.
  - **Resumable SSE:** Assign monotonic SSE event IDs; on iPhone/iPad Safari reconnect or replay gap, fetch the authoritative game snapshot + cursor before discarding disposable partial text.

---

## 6. Deployment & Tailscale Plan (`M6-1 (Tailscale Serve deployment)`)

- Canonical clone stays in WSL at `~/dao-of-go` (Linux filesystem, not `/mnt/c`).
- `apps/server` serves static UI bundles directly from `DAO_OF_GO_STATIC_DIR` (`apps/web/dist`), launched on loopback (`127.0.0.1:5179`) by `scripts/run-dao-of-go-service.sh` and systemd user service `~/.config/systemd/user/dao-of-go.service` behind `https://<your-machine>.<your-tailnet>.ts.net:8445/` (optional `Tailscale-User-Login` allowlist via `TAILSCALE_ALLOWED_USERS`), leaving sibling host ports untouched.
- Automated `KataGo + Human-SL` onboarding (`scripts/setup-katago.mjs`, SHA256-verified, `data/katago/install.json`), one-command contributor install (`install.sh`, `scripts/setup.mjs`), local runner (`scripts/start.mjs`), and health checks (`scripts/doctor.mjs`, `.env.example`, `CONTRIBUTING.md`) support `Offline Demo`, CPU `eigenavx2`, and CLI harnesses cleanly (`M6-3 (OSS contributor onboarding)`).


## Historical intelligence and post-game materialization

See [Historical Intelligence, Post-Game Review & Durable Memory](historical-intelligence-design.md) for the approved automatic post-scoring review pipeline, incremental versioned perception, progressive retrieval and private backup design. This extends the existing persistence and Max-Context-First architecture; implementation details remain open.
