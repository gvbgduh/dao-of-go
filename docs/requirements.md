# Dao of Go — Requirements Specification

> **Document Role:** Canonical statement of product goals, functional and non-functional requirements, and explicit v0 scope boundaries. Keep in sync whenever scope evolves.

---

## 1. Vision & Core Goals

1. **Primary Goal — Make Learning Go Joyful & Sustainable:** Go has a notoriously steep beginner cliff. The platform must reduce intimidation, make rules and tactics visually intuitive, and turn every practice game into something you genuinely look forward to playing.
2. **Secondary Goal — Humor, Storytelling & Atmosphere:** Every match should feel alive with dry wit, philosophical banter, unexpected anecdotes, and Xianxia cultivation flavor—prioritized by default, while cleanly toggleable to a Classic/Minimalist mode for general open-source users.
3. **Open-Source Friendly & Zero-Friction:** Easy to run locally on a personal machine or tailnet, without forcing casual newcomers to sign up for complex API billing or build a Go engine from scratch.

---

## 2. Target Devices & Network Surface

- **Supported Form Factors:** Desktop PC, laptop, iPad (portrait & landscape), and iPhone Max (portrait & landscape).
- **Native hosts.** Support Linux/WSL2 x64, macOS arm64/x64 and Windows x64 with stable Node 26.13.1+ or verified portable Node 26. Default to loopback. Reserve private Tailscale HTTPS port `8445` for the WSL deployment.
- **No Unintended Public Exposure:** Private tailnet serving for personal play; public GitHub repository contains source code and documentation only (zero personal game logs, credentials, or host secrets).

---

## 3. Functional Requirements

### FR-1 (Board sizes across flows)
- Support all three official Go board sizes from Day 1:
  - **`9×9`** — Fast beginner skirmishes, rules mastery, and quick tactical lessons (recommended default for Flows 1 & 2).
  - **`13×13`** — Transitional size introducing multi-front strategy, territory vs. influence, and mid-game fighting.
  - **`19×19`** — Full classical Go board for authentic long-form duels and endgame depth.
- All three board sizes MUST be selectable across **Flow 1**, **Flow 2**, and **Flow 3** (Flow 1 lessons may additionally render compact illustrative sub-diagrams where helpful for teaching an isolated shape).

### FR-2 (Learning and play flows)
1. **Flow 1 — Interactive Codex (Rules, Strategies & Advanced Concepts):**
   - Optional reference and interactive curriculum for absolute beginners through intermediate concepts.
   - Visual, tap-to-explore lessons covering core rules (liberties, capture, atari, suicide/ko, scoring), foundational tactics & shapes (ladders, nets, snapbacks, two eyes, cutting/connecting, bamboo joints), and higher-level strategic concepts (corners-sides-center, joseki principles, influence vs. territory, endgame/yose).
   - Works smoothly alongside Flow 2 so a learner can jump in for a quick refresher anytime.
2. **Flow 2 — Guided Cultivation (Interactive AI Tutor):**
   - Play a real, turn-by-turn game against an AI mentor who actively teaches while playing.
   - **Default Mentor:** *Sect Master / Elder* persona (dry, understated, *Master Seventh*-style wisdom without spoilers); selectable alternative mentor roles (plus Classic Go Coach in Generic mode).
   - **Active Guidance, Mistake Coaching & Takebacks:**
     - Explains *why* a move works or fails, highlights tactical errors and missed opportunities directly on the 3D glass board (visual highlights, threat indicators, alternative coordinates), and explains how to avoid repeating the mistake.
     - Supports **Flow 2 Takebacks / Undo** (cleanly recomputing superko history and assessment) plus **beginner handicap stones / reverse komi** so absolute newcomers stay engaged rather than getting crushed 0–80.
     - Supports player prompts/questions attached directly to a move (e.g., asking why a cut works, questioning a shape, or joking mid-lesson).
     - **Enriched Analysis (`#10 (Enriched analysis and Daoist intent)`):** Enabled by default for both new and existing games (toggleable mid-game in Settings, zero extra engine/LLM calls on ordinary turns). Supports on-demand grounded study queries (`explainRecommendation`, `compareAlternatives`, `explainPlayedMove`, `evaluateVariation`) through a bounded server-mediated KataGo broker, retrospective `MoveIntentBrief` explanations for played AI moves, contextual ghost-preserving `More ▾` study actions, and distilled conceptual coaching with coordinate-leak guards whenever board recommendations are hidden during active play (including mid-game `Review Game`).
3. **Flow 3 — Daoist Duel (Free Play & Turn-Aware Banter):**
   - Play full games against colorful AI opponents where **every turn is framed by dialogue**:
     - The player can attach a message bubble alongside their move (commentary, game question, philosophical musing, or cracking a joke).
     - The AI opponent responds in character with a move + story, dry remark, trash talk, or cultivation wisdom.
   - **Turn-Quality Awareness:** Deterministic move evaluation (blunder, mistake, inaccuracy, solid, brilliant, decisive capture, ko fight) visibly influences the opponent's mood, emotional tone, and dialogue style.
   - **Curated Roster & Generator:** Includes a curated roster of notable Xianxia personas (original archetypes plus carefully curated, strictly spoiler-free-by-default novel-inspired characters) **and** a procedural cultivator generator (*Old Monster of the Nine Serenities*, *Apothecary Scholar*, *Scheming Sect Master*, *Outer-Sect Junior*, etc.).

### FR-3 (Themes and spoiler controls)
- **Xianxia / Cultivation Mode (Default):** Prioritized across UI copy, opponent bios, mood states, backdrop names, and AI prompt templates.
- **Classic / Generic Mode Toggle:** One-click toggle that switches terminology, persona archetypes (e.g., *Patient Club Teacher*, *Stoic Pro*), and backdrop labels cleanly to traditional/minimalist Go without losing any gameplay, tutoring, or chat features.
- **Settings → Spoiler / Novel Lore Toggle (OFF by Default):**
  - By default (**OFF**), every persona, prompt, and UI string stays **100% spoiler-free** for *Beyond the Timescape* and all other cultivation novels.
  - One explicit Settings toggle lets the player turn **Spoiler / Reminiscence Mode ON** directly, without reading-history checks, completion acknowledgements, or a second per-series lock, enabling nostalgic lore callbacks, late-series banter, and reminiscent humor without endangering unspoiled defaults.

### FR-4 (Glass board and touch controls)
- **3D Glass Board & Stones:** Glossy black and white glass board slab with recessed glowing grid lines and star points (hoshi), paired with glossy black and white biconvex glass stones rendered in 3D perspective.
- **Opponent Presence:** Stylistic visual presence of the opponent seated/positioned on the far side of the board that reflects active persona and mood.
- **Selectable Backdrops:** Dark Void, Starry Sky, Nine Serenities Abyss, Moonlit Jade Pavilion, and Classic Obsidian Zen.
- **Integrated Turn Chat & Message Bubble:** Clean chat stream paired with an unobtrusive message input bubble where the player writes thoughts/questions/jokes as they finish and confirm their turn.
- **Camera Presets, 1-Tap Top-Down Flip & Phone `19×19` Precision:**
  - Multiple selectable 3D camera presets (e.g., *Duel Perspective*, *Close Tactical Angle*, *Low Dramatic*, *Free Orbit*).
  - Dedicated **Flip to Top-Down Surface** button for crisp, parallax-free move placement on touchscreens (`iPhone Max`, `iPad`) and dense `19×19` grids, with optional Auto-Flip-Back after confirming a turn.
  - **Touch-Safe `19×19` Placement:** Ghost-stone preview + explicit confirm step, **zoom / offset-drag loupe / directional nudge controls** for `~21px` `19×19` touch cells on `iPhone Max`, plus an optional **2D Clarity Board** mode for battery/accessibility.

### FR-5 (Rules and engine selection)
- Do **NOT** build a custom Go AI engine from scratch.
- Do **NOT** rely on LLMs to enforce Go rules, invent coordinates unchecked, or judge turn quality.
- Use `@sabaki/go-board` and `@sabaki/sgf` in `packages/go-core`. Default to Chinese area, positional superko, suicide disallowed and 7.5 komi. Support AGA, Japanese territory, New Zealand and Tromp-Taylor. Allow dead-group confirmation and resumption of disputed games.
- Provide a **Pre-Game Engine & Challenge Selector** behind a generic `GoEngineAdapter` interface that preserves KataGo's **full native telemetry** without lowest-common-denominator truncation:
  1. **`KataGo + Human-SL` (Default Primary):** Dual-model KataGo providing rank-calibrated human-like opponent moves (`20k` → `9d`), `humanPolicy` plausibility, `winrate`, `scoreLead`, top-K candidate PVs, and `ownership` territory maps.
  2. **`KataGo Standard`:** Full-strength or candidate-shortlisted sparring & objective evaluation.
  3. **`Offline / Rules-Only Demo`:** Zero-binary deterministic heuristic play so any fresh clone runs immediately.
- **Settled closing passes.** Replay must show that passing actually enters scoring, including the AGA requirement that White pass last. `evaluateSettledClosingPassScore` requires finite ownership, unambiguous chains, clear ownership throughout single-color empty territory after dead stones are removed, and no seki tax ambiguity. Mixed-border neutral regions do not count as territory. For a settled double-pass, `TurnAssessment` uses the better of the searched pass value and the agreed dead-stone score from the mover’s perspective. This avoids a phantom Tromp-Taylor penalty for leaving dead stones on the board. The settled score can supply missing pass evidence when the best move has sufficient visits. Recommendations include `PASS` when the agreed lead is within half a point of the best board move or better, or when no board score is available. Ambiguous positions retain ordinary engine evaluation.

### FR-6 (Pluggable AI providers)
- Support swapping AI **Provider**, **Model**, and **Thinking / Reasoning Level** (per game and mid-game where supported).
- **CLI providers.** Require verified isolation for `codex` and `agy`. Keep `claude` and `kimi` disabled.
- Support Offline Demo, local Ollama and optional OpenAI and Anthropic HTTP providers.
- **Max-Context-First Enrichment:** Prioritize rich conversational memory over premature token thrift (~1 game/day play pace). Feed **full verbatim turn-by-turn banter history**, **full ordered engine turn annotations** (`TurnAssessment` + game arc), and **current labeled board + recent grid transitions** so the AI can recall specific jokes, themes, and blunders from dozens of turns earlier.
- **Session vs. Replay Verification (`M1-2 (CLI harnesses & context strategy)`):** Benchmark **Stateless Canonical Replay** (universal baseline supporting mid-game model switches) vs. optional **Native Stateful CLI Sessions**.

### FR-7 (Game and dialogue persistence)
- Record every played game locally: board size, flow, engine mode & rank, rules config, opponent persona, theme/spoiler settings, model/provider choices, ordered moves/passes, timestamps, compact engine annotations (`TurnAssessment`), player messages, and AI responses.
- **D5 (Persistence backend)** The sole game store is `SqliteGameRepository` (`node:sqlite`, `SQLITE_SCHEMA_VERSION = 2`). It opens `data/dao-of-go.sqlite` by default. Individual games can still be exported as `.sgf`. Verify with `npm run db:check`. See [SQLite schema](sqlite-schema.md).
- **Strict Public-Repo Hygiene:** Personal game logs and databases MUST never be committed or pushed to GitHub.

---

## 4. Non-Functional Requirements

- **Responsiveness & Performance:** Smooth rendering (`InstancedMesh` opaque clearcoat stones, baked environment lighting, single shared canvas/SVG for Flow 1 mini-boards) across Desktop (`>=1280px`), iPad (`768px–1024px`), and iPhone Max (`~430px`).
- **CLI Sandboxing & Tailscale Security:** Never feed untrusted player chat into an agentic CLI with shell/file tools or repo `cwd` access; spawn all CLI harnesses in an empty `/tmp` `cwd` with tools, MCPs, and repo settings disabled, bind local server safely / verify Tailscale identity, and make turns resumable across Safari backgrounding.
- **Spoiler-Free Guarantee & Opt-In Safety:** Zero spoilers for *Beyond the Timescape* or any other cultivation novels in default flows, prompts, character presets, and docs; opt-in spoiler reminiscence stays strictly gated behind Settings.
- **Latest Versions & Governance Currency:** Target latest stable toolchains (`Node.js v26.13.1+` + latest TypeScript/React/Three.js), keep `docs/` and `trackers/` cleanly separated, commit often, and follow the Task & Decision ID Disclosure Rule in [AGENTS.md](../AGENTS.md).

---

## 5. Explicit v0 Scope Exclusions (YAGNI)

To keep delivery focused and avoid premature complexity, v0 explicitly excludes:
- Personal user accounts, authentication profiles, or cloud multi-user sync.
- Real-time human-vs-human online matchmaking.
- Training or authoring a custom Go neural network or Monte Carlo engine from scratch.
- Production GNU Go runtime integration (superseded by `KataGo + Human-SL` + `Offline Demo`).
- Native iOS/Android App Store packaging (responsive web + Tailscale HTTPS covers iPhone Max and iPad cleanly).


## Historical intelligence and review requirements

Finalizing a scored game queues a background review. Preserve versioned evidence and bounded catch-up. Reading reviews remains optional.

Setting `DAO_OF_GO_BACKUP_REPO` enables manual and automatic unencrypted snapshots to a separate private repository. See [historical intelligence](historical-intelligence-design.md) and [backend services](backend-services.md).
