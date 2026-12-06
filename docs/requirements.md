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
- **Serving Model:** Hosted inside WSL (`/home/gvbgduh/dao-of-go`) and exposed privately over **Tailscale Serve HTTPS** (reserved port `:8445` on `darksteel.tailee1762.ts.net` once deployed in `M6 (Tailscale & OSS launch)`) so any personal device on the tailnet can connect immediately.
- **No Unintended Public Exposure:** Private tailnet serving for personal play; public GitHub repository contains source code and documentation only (zero personal game logs, credentials, or host secrets).

---

## 3. Functional Requirements

### FR-1: All Official Board Sizes Across All Flows (Day 1)
- Support all three official Go board sizes from Day 1:
  - **`9×9`** — Fast beginner skirmishes, rules mastery, and quick tactical lessons (recommended default for Flows 1 & 2).
  - **`13×13`** — Transitional size introducing multi-front strategy, territory vs. influence, and mid-game fighting.
  - **`19×19`** — Full classical Go board for authentic long-form duels and endgame depth.
- All three board sizes MUST be selectable across **Flow 1**, **Flow 2**, and **Flow 3** (Flow 1 lessons may additionally render compact illustrative sub-diagrams where helpful for teaching an isolated shape).

### FR-2: Three Learning & Play Flows
1. **Flow 1 — Interactive Codex (Rules, Strategies & Advanced Concepts):**
   - Optional reference and interactive curriculum for absolute beginners through intermediate concepts.
   - Visual, tap-to-explore lessons covering core rules (liberties, capture, atari, suicide/ko, scoring), foundational tactics & shapes (ladders, nets, snapbacks, two eyes, cutting/connecting, bamboo joints), and higher-level strategic concepts (corners-sides-center, joseki principles, influence vs. territory, endgame/yose).
   - Works smoothly alongside Flow 2 so a learner can jump in for a quick refresher anytime.
2. **Flow 2 — Guided Cultivation (Interactive AI Tutor):**
   - Play a real, turn-by-turn game against an AI mentor who actively teaches while playing.
   - **Default Mentor:** *Sect Master / Elder* persona (dry, understated, *Master Seventh*-style wisdom without spoilers); selectable alternative mentor roles (plus Classic Go Coach in Generic mode).
   - **Active Guidance & Mistake Coaching:**
     - Explains *why* a move works or fails, highlights tactical errors and missed opportunities directly on the 3D glass board (visual highlights, threat indicators, alternative coordinates), and explains how to avoid repeating the mistake.
     - Supports player prompts/questions attached directly to a move (e.g., asking why a cut works, questioning a shape, or joking mid-lesson).
3. **Flow 3 — Daoist Duel (Free Play & Turn-Aware Banter):**
   - Play full games against colorful AI opponents where **every turn is framed by dialogue**:
     - The player can attach a message bubble alongside their move (commentary, game question, philosophical musing, or cracking a joke).
     - The AI opponent responds in character with a move + story, dry remark, trash talk, or cultivation wisdom.
   - **Turn-Quality Awareness:** Deterministic move evaluation (blunder, mistake, inaccuracy, solid, brilliant, decisive capture, ko fight) visibly influences the opponent's mood, emotional tone, and dialogue style.
   - **Curated Roster & Generator:** Includes a curated roster of notable Xianxia personas (original archetypes plus carefully curated, strictly spoiler-free-by-default novel-inspired characters) **and** a procedural cultivator generator (*Old Monster of the Nine Serenities*, *Apothecary Scholar*, *Scheming Sect Master*, *Outer-Sect Junior*, etc.).

### FR-3: Cultivation Theme Priority, Classic Toggle & Settings Spoiler Toggle
- **Xianxia / Cultivation Mode (Default):** Prioritized across UI copy, opponent bios, mood states, backdrop names, and AI prompt templates.
- **Classic / Generic Mode Toggle:** One-click toggle that switches terminology, persona archetypes (e.g., *Patient Club Teacher*, *Stoic Pro*), and backdrop labels cleanly to traditional/minimalist Go without losing any gameplay, tutoring, or chat features.
- **Settings → Spoiler / Novel Lore Toggle (OFF by Default):**
  - By default (**OFF**), every persona, prompt, and UI string stays **100% spoiler-free** for *Beyond the Timescape* and all other cultivation novels.
  - An explicit Settings option lets the player turn **Spoiler / Reminiscence Mode ON** (globally or per completed book/series) once they finish reading, unlocking nostalgic lore callbacks, late-series banter, and reminiscent humor without endangering unspoiled defaults.

### FR-4: Glossy 3D Glass Visuals, Backdrops & Precision Camera Controls
- **3D Glass Board & Stones:** Glossy black and white glass board slab with recessed glowing grid lines and star points (hoshi), paired with glossy black and white biconvex glass stones rendered in 3D perspective.
- **Opponent Presence:** Stylistic visual presence of the opponent seated/positioned on the far side of the board that reflects active persona and mood.
- **Selectable Backdrops:** Dark Void, Starry Sky, Nine Serenities Abyss, Moonlit Jade Pavilion, and Classic Obsidian Zen.
- **Integrated Turn Chat & Message Bubble:** Clean chat stream paired with an unobtrusive message input bubble where the player writes thoughts/questions/jokes as they finish and confirm their turn.
- **Camera Presets & 1-Tap Top-Down Surface Flip:**
  - Multiple selectable 3D camera presets (e.g., *Duel Perspective*, *Close Tactical Angle*, *Low Dramatic*, *Free Orbit*).
  - Dedicated **Flip to Top-Down Surface** button that smoothly rotates/moves the camera directly overhead for crisp, parallax-free move placement on touchscreens (`iPhone Max`, `iPad`) and dense `19×19` grids.
  - **Smart Return:** Automatically flips back to the chosen 3D Duel perspective upon turn confirmation (configurable toggle) or via pressing the same button again.
  - **Touch-Safe Placement:** Ghost-stone preview and explicit confirm step on touch devices so accidental taps never drop a permanent stone.

### FR-5: Deterministic Go Rules & Position Assessor (Day 1)
- Do **NOT** build a custom Go AI engine from scratch.
- Do **NOT** rely on LLMs alone to enforce Go rules or judge board quality.
- Integrate battle-tested open-source dependencies from Day 1 for:
  1. **Deterministic Go Rules Engine:** Legal move generation, captures, ko/superko, suicide prevention, liberty counts, atari detection, dead-stone/territory scoring, and `.sgf` representation.
  2. **Deterministic Go Position Assessor:** Objective move quality delta, winrate/score estimate, top candidate moves, and critical tactical threats—used both to ground Flow 2 coaching and to drive Flow 3 turn-aware opponent banter.

### FR-6: Pluggable AI Layer (CLI-First + Zero-Key Accessibility)
- Support swapping AI **Provider**, **Model**, and **Thinking / Reasoning Level** (per game and mid-game where supported).
- **Target Local CLI Harnesses First:** Wrap locally authenticated CLI harnesses starting with **`claude`**, **`codex`**, **`agy`**, **`kimi` CLI**, and optionally **`pi`**, designed behind an extensible open-harness adapter interface so users can add other CLI harnesses cleanly without pasting raw API keys.
- **Open-Source Accessibility:** Also support zero-key local open-weights models (e.g., `Ollama`), optional BYOK HTTP APIs (Gemini, OpenAI, Anthropic, Moonshot/Kimi, OpenRouter), and a built-in **Demo / Offline Evaluator Mode** so anyone cloning the repo can test the UI and Go flows immediately without credentials.
- **Session vs. Full Context Strategy:** Explicitly benchmark and settle during `M1-2 (CLI harnesses & context strategy)` whether CLI adapters run via **Stateless Canonical Replay** (sending canonical board + assessor state + sliding message history each turn) or **Stateful Native CLI Sessions**, ensuring full move, message, and assessor continuity even when switching models mid-game.

### FR-7: Game, Move & Message Persistence
- Record every played game locally: board size, flow, opponent persona, theme/spoiler settings, model/provider choices, ordered moves/passes, timestamps, assessor snapshots, player messages, and AI responses.
- **Storage Progression:** Start with clean local JSON files under `.gitignore`d `data/games/` behind a repository interface designed for an effortless later migration to local SQLite (plus standard `.sgf` export).
- **Strict Public-Repo Hygiene:** Personal game logs and databases MUST never be committed or pushed to GitHub.

---

## 4. Non-Functional Requirements

- **Responsiveness & Performance:** Smooth rendering and legible controls across Desktop (`>=1280px`), iPad (`768px–1024px`), and iPhone Max (`~430px` portrait/landscape), with adaptive 3D quality tiers so mobile Safari stays responsive and cool.
- **Spoiler-Free Guarantee & Opt-In Safety:** Zero spoilers for *Beyond the Timescape* or any other cultivation novels in default flows, prompts, character presets, and docs; opt-in spoiler reminiscence stays strictly gated behind Settings.
- **Reliability of AI Turns:** Structured output validation + deterministic legality check with automatic retry/fallback so an LLM never leaves the board in an illegal state.
- **Documentation & Governance Currency:** Keep `docs/` specifications and `trackers/` (`status.md`, `tasks.md`, `prompt.md`) cleanly separated and continuously updated, and enforce the Task & Decision ID Disclosure Rule per [AGENTS.md](../AGENTS.md).

---

## 5. Explicit v0 Scope Exclusions (YAGNI)

To keep delivery focused and avoid premature complexity, v0 explicitly excludes:
- Personal user accounts, authentication profiles, or cloud multi-user sync.
- Real-time human-vs-human online matchmaking.
- Training or authoring a custom Go neural network or Monte Carlo engine from scratch.
- Native iOS/Android App Store packaging (responsive web + Tailscale HTTPS covers iPhone Max and iPad cleanly).
