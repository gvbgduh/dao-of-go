<p align="center">
  <img src="assets/icons/icon-192.png" alt="Dao of Go 3D Crystal-Glass App Icon" width="108" />
</p>

# Dao of Go

> **A glossy 3D glass Go (Weiqi) learning & sparring platform powered by pluggable AI models, first-class KataGo + Human-SL play & assessment, and humorous Xianxia cultivation storytelling.**

Learning Go takes serious time and mental investment. **Dao of Go** turns every move into an atmospheric, interactive, and genuinely funny duel—whether you are placing your very first stone on a `9×9` board or trading philosophical banter with an eccentric Nine Serenities elder across a `19×19` starry void.

> [!NOTE]
> **Project Status:** Core **Dao of Go** experience complete (**Interactive Codex**, **Guided Cultivation**, **Daoist Duel**, **Local 2-Player Pass & Play**, **Short & Witty Turn Remarks**, **5 Go rulesets**, **`KataGo + Human-SL`**, **SQLite/JSON storage**, and **3D/2D crystal-glass boards**).

---

## What Dao of Go is becoming

A beautiful board is the starting point. The longer-term vision is a living cultivation journey: computational Go understanding, entertaining fellow Daoists, and a growing record of what the player has personally discovered. Two players may eventually develop very different relationships with the same mentor through their own games and shared history.

| Capability | Role in the experience | Status |
| --- | --- | --- |
| KataGo + Human-SL and deterministic Go rules | Computational understanding, legal play and calibrated opposition | **Done** |
| Pluggable LLM mentors and rivals | Interpretation, personality, teaching and banter | **Done** |
| Player-driven discovery | Ask questions, experiment, receive recommendations and review games at your own pace | **Done** (core experience) |
| Local game persistence and current-game context | Preserve games, dialogue and engine annotations | **Done** |
| Mentor explanation validation | Verify explanations against engine evidence and counterfactuals | **Planned** ([#1](https://github.com/gvbgduh/dao-of-go/issues/1)) |
| Strategic comprehension | Track understanding and transfer rather than just wins or rank | **Planned** ([#2](https://github.com/gvbgduh/dao-of-go/issues/2)) |
| Historical intelligence | Automatic post-scoring review, incremental analysis and progressive retrieval | **Planned — design approved** ([#3](https://github.com/gvbgduh/dao-of-go/issues/3)) |
| Persistent fellow Daoist relationships | Shared memories, evolving perception and grounded callbacks across games | **Planned — design approved** ([#4](https://github.com/gvbgduh/dao-of-go/issues/4)) |
| Dao Comprehension Journal | Optional player-owned discoveries, original positions and reflections | **Planned** ([#5](https://github.com/gvbgduh/dao-of-go/issues/5)) |
| Durable private backup | Preserve all original games and derived intelligence, including historical versions | **Planned — design approved** |

**Entertainment through personality. Progress through comprehension.** No compulsory lessons, streaks, rank targets or deadlines. Enjoy a humble 9×9 board for as long as you wish.

The approved future architecture automatically processes every completed game, incrementally updates historical artifacts, and makes precomputed intelligence available to subsequent conversations. Private encrypted backup is opt-in for general installations. See the [architecture diagram and decision matrix](docs/historical-intelligence-design.md#final-approved-architecture--at-a-glance) and [living issues tracker](trackers/issues.md). Planned capabilities are not yet implemented.

---

## Quick Start

### Prerequisites
- **Node.js `>= 26.13.1`** and **npm** (`git clone https://github.com/gvbgduh/dao-of-go.git && cd dao-of-go`)
- Linux, macOS, or **WSL2** (keep the checkout on the Linux `ext4` filesystem on WSL; optional local `KataGo + Human-SL` auto-install supports Linux/WSL x64 with `curl` + `unzip`)

### 1. One-Command Setup
```sh
./install.sh                  # or: npm run setup
```
- Creates `.env.local` from `.env.example` (never overwrites existing config), installs dependencies (`npm ci`), builds the TypeScript server and Vite web bundle, optionally installs SHA256-verified `KataGo v1.18.1 + Human-SL`, and runs `npm run doctor`.
- Non-interactive flags: `./install.sh --with-katago` (auto-install KataGo + weights) or `./install.sh --skip-katago --yes`.

### 2. Start Playing
```sh
npm start
```
Open **`http://127.0.0.1:8788`** in your browser.
- **Hot-reload dev mode:** Run `npm run dev:server` and `npm run dev:web` in separate terminals.
- **AI & Engine Options:** `Offline Demo` works out of the box with zero API keys or extra downloads. For full AI sparring & commentary, sign into local `codex` or `agy` CLIs, run local **Ollama**, or set `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` in `.env.local`.

---

## Real Screenshots (`GPU: High`)

<p align="center">
  <img src="docs/screenshots/desktop-19x19-gpu-high.png" alt="Dao of Go Desktop 19x19 Starry Void GPU High" width="880" />
  <br />
  <sub><b>Desktop <code>19×19</code> · Starry Void · <code>GPU: High</code></b> (chamfered crystal bezel, single-pass Fresnel stones, floating opponent presence)</sub>
</p>

<p align="center">
  <img src="docs/screenshots/desktop-13x13-pavilion-gpu-high.png" alt="Dao of Go Desktop 13x13 Moonlit Jade Pavilion with Conversation Drawer" width="880" />
  <br />
  <sub><b>Desktop <code>13×13</code> · Moonlit Jade Pavilion · <code>GPU: High</code></b> with expandable two-party Xianxia <b>Conversation</b> drawer</sub>
</p>

<table align="center">
  <tr>
    <td align="center" valign="top">
      <img src="docs/screenshots/iphone-13x13-gpu-high.png" alt="Dao of Go Real iPhone 13x13 GPU High" width="280" />
      <br />
      <sub><b>Real iPhone <code>13×13</code> · <code>GPU: High</code></b><br />(<code>46 FPS · p95 27.0 ms</code>, one-hand stone arrows &amp; unified <code>Place</code>)</sub>
    </td>
    <td align="center" valign="middle">
      <img src="assets/icons/icon-512.png" alt="Dao of Go 3D Crystal-Glass App Icon" width="240" />
      <br />
      <sub><b>3D Crystal-Glass App Icon</b><br />(<code>assets/icons/</code> · PWA &amp; iOS/iPadOS <i>Add to Home Screen</i>)</sub>
    </td>
  </tr>
</table>

---

## Core Highlights

- **Three Progressive Learning Flows + Local 2-Player Pass & Play**
  1. **Interactive Codex (Full-Page Rules, Tactics, Strategy & Scriptures Pavilion):** Dedicated `?view=codex` page featuring **19 hands-on lessons** across `9×9`, `13×13`, and `19×19` (`rules`, two eyes, ladders, nets, snapbacks, shape, opening/endgame) paired with the **Scriptures Pavilion** (`Simple` ↔ `Comprehensive` reading guides, **26-term `中文` glossary** with pinyin/EN/JP, Weiqi history, and master wisdom) plus lossless modal return during live matches.
  2. **Guided Cultivation (Interactive AI Tutor):** Play live games as Black or White (with optional handicap stones / reverse komi, `Liberties`/atari overlays, configurable **7-tier grade-colored** `Recommend` rings spanning **Gold → Purple → Blue → Green → Grey → Light Red → Dark Red** across `3 / 5 (default) / 7 / 9` candidates, `Elder`/`Hint`, `Ask Why`, on-demand `Coaching Tip`, `Review Game`, and `Undo` takebacks) against a mentor who speaks naturally in character.
  3. **Daoist Duel (Free Play & Turn-Aware Banter):** Every stone and optional message pair together against curated rivals or rolled **procedural cultivators**; opponent mood, banter, situational proverbs, and turn bookmarks react to deterministic engine move-quality signals.
  4. **Local 2-Player Pass & Play (`M7-1 (Local Human vs. Human Pass-and-Play)`):** Alternating Black & White human moves on one shared board with full Go rules enforcement, `Liberties` & `Recommend` aids, `Auto-Mark` dead-stone scoring, half-move `Undo`, `.sgf` export, and a chosen persona acting as referee & commentator (`Active` / `Mistakes only` / `On demand` + `Ask` / `Coaching Tip` / `Review Game`).
- **Global Short & Witty Turn Remarks (`M7-2 (Global short turn remarks mode)`):** Switch orthogonally between **`Standard`** (full explanations/commentary) and **`Short & Witty`** (1–2 punchy sentences with dry subtext tailored to each persona) across Flow 2, Flow 3, and 2P Pass & Play.
- **Five Go Rulesets & All Official Board Sizes Everywhere:** Supports **`9×9`**, **`13×13`**, and **`19×19`** across all three flows alongside **Chinese Area** (default `7.5`), **AGA** (pass stones & White closing pass), **Japanese Territory** (seki detection & territory + capture scoring), **New Zealand**, and **Tromp-Taylor**.
- **First-Class `KataGo + Human-SL` Engine & Assessor (No Custom Go Engine):**
  - Pre-game selector supports **`KataGo + Human-SL`** (`20k` → `9d` authentic human-like difficulty calibration + full standard KataGo evaluation; automated SHA256 install via `npm run setup:katago`), **`KataGo Standard`**, and **`Offline / Rules-Only Demo`** (zero external binaries), backed by `@sabaki/go-board` + `@sabaki/sgf`.
  - Moves come from the Go engine so opponent strength is consistent and moves land instantly while banter streams.
- **Max-Context-First Conversational Richness:** Built for thoughtful daily play (~1 game/day)—every AI turn receives **full verbatim banter history**, **turn-by-turn engine annotations**, and **board transitions** so your opponent remembers jokes and blunders from dozens of turns ago.
- **Cultivation Atmosphere + Classic & Spoiler Toggles:** Prioritizes Xianxia humor, curated novel-inspired character archetypes, and procedural cultivators—while offering a first-class **Classic / Minimalist** toggle and a **Settings Spoiler / Novel Lore Toggle** (**OFF by default**; switch ON once you finish a series to unlock nostalgic reminiscence).
- **Glossy 3D Crystal-Glass Board & Responsive Precision:**
  - Chamfered translucent crystal-glass bezel (`GPU: High` default across desktop, iPad, and iPhone), `#080b10` clearcoat playing field with silver grid and optional Xianxia corner filigree, and single-pass Fresnel biconvex crystal stones across selectable 360° backdrops (`Starry Void`, `Dark Void`, `Nine Serenities`, `Moonlit Jade Pavilion`, `Obsidian Zen`), with a floating opponent presence across the board.
  - **Orbit Default + 1-Tap Top-Down + Zoom/Pan `2D Clarity` + Installable App Icon:** Movable 3D camera presets, 1-tap upright Top-Down flip & pinch/dropdown zoom, pan/zoomable **2D Clarity** mode, always-accessible `← ↑ ↓ →` stone arrows, auto-collapsing chat toast + two-party conversation drawer, unified **Send / Place `<coord>`** controls, and a full 3D crystal-glass PWA / **Add to Home Screen** icon set (`assets/icons/`).
- **Pluggable, CLI-First AI Layer (Latest Node.js `v26.13.1`+ TypeScript):** Select your **Provider**, **Model**, and **Thinking Level** per game or mid-game. Targets **local CLI harnesses first** (`claude`, `codex`, `agy`, `kimi`, and optionally `pi`, sandboxed safely without tools) alongside Ollama, BYOK HTTP APIs, and Demo mode.
- **Local-First Persistence & Privacy (`node:sqlite` or Atomic JSON):** Every game's moves, engine annotations, and turn-by-turn messages persist locally under `.gitignore`d `data/` via either atomic temp+`fsync` JSON (default) or Node's built-in **`node:sqlite`** (`DAO_OF_GO_STORAGE=sqlite`), with full `.sgf` export.

---

## Documentation & Trackers Map

### Architecture & Design (`docs/`)
| Document | Purpose |
| --- | --- |
| [docs/requirements.md](docs/requirements.md) | Functional & non-functional requirements, flows, AI/CLI pluggability, toggles, and v0 boundaries (YAGNI) |
| [docs/game-overview.md](docs/game-overview.md) | Go sizes (`9×9`/`13×13`/`19×19`), 3 flows walkthrough, turn loop, curated Xianxia roster & generator, themes |
| [docs/historical-intelligence-design.md](docs/historical-intelligence-design.md) | Approved historical intelligence architecture, post-game processing, evolving perception, retrieval and private backup |
| [docs/design-overview.md](docs/design-overview.md) | System architecture: R3F/Three.js glass stack, Node.js `v26.13.1+` TS backend, `KataGo + Human-SL`, Max-Context-First CLI AI, persistence, Tailscale |
| [docs/m1-1-go-stack-analysis.md](docs/m1-1-go-stack-analysis.md) | `M1-1 (Go rules & assessor analysis)` — locked rules core, `KataGo + Human-SL` first-class design, Node vs. Deno, & `M1-5 (Cross-model design review)` log |
| [docs/fellow-daoists-roster.md](docs/fellow-daoists-roster.md) | `M1-4 (Curated Xianxia roster)` — converged spec for 5 Flow 2 mentors, 12 core + 4 reserve Flow 3 opponents, Classic counterparts, overridable ranks (`"Please go easy on <name>"` framing) & `D8 (Spoiler Mode toggle)` rules |

### Curated Character Roster Runtime (`fellow-daoists/`)
| Artifact | Purpose |
| --- | --- |
| [fellow-daoists/README.md](fellow-daoists/README.md) | Converged `M1-4 (Curated Xianxia roster)` runtime package (`types.ts`, `index.ts`, `roster.v1.json`), rank/reaction/spoiler helpers & verification command |

### Prototype, Icons & Visual References (`spikes/`, `assets/`, `docs/screenshots/`)
| Artifact | Purpose |
| --- | --- |
| [spikes/m1-3-3d-glass/README.md](spikes/m1-3-3d-glass/README.md) | Validated `M1-3 (3D glass & camera-flip prototype)` + `M1-3b (3D glass material & proportion rework)` 3D crystal-glass & PWA spike |
| [assets/icons/apple-touch-icon.png](assets/icons/apple-touch-icon.png) | Canonical `1024×1024` 3D crystal-glass app icon + `180×180` iOS/iPadOS *Add to Home Screen*, PWA `192`/`512`/maskable PNGs, and `.ico` favicons under `assets/icons/` |
| [docs/screenshots/desktop-19x19-gpu-high.png](docs/screenshots/desktop-19x19-gpu-high.png) | Real `GPU: High` screenshots for Desktop (`19×19` Starry Void, `13×13` Moonlit Jade Pavilion + Conversation) and real iPhone under `docs/screenshots/` |

### Project Trackers & Handoff (`trackers/`)
| Document | Purpose |
| --- | --- |
| [trackers/issues.md](trackers/issues.md) | GitHub issue index and historical intelligence implementation backlog |
| [trackers/status.md](trackers/status.md) | Milestone roadmap (`M0 (Foundation & design)` through `M6 (Tailscale & OSS launch)`), decisions, and risk register |
| [trackers/tasks.md](trackers/tasks.md) | Actionable task tracker with model/subagent routing and acceptance criteria |
| [trackers/prompt.md](trackers/prompt.md) | Living continuation prompt / session handoff |

### Repository Rules
| Document | Purpose |
| --- | --- |
| [AGENTS.md](AGENTS.md) | Governance, `docs/` vs. `trackers/` rules, ID disclosure rule, commit-often & latest-versions rules, multi-model policy, privacy & spoiler guardrails (mirrored identically in [CLAUDE.md](CLAUDE.md)) |

---

## Quick Orientation for Contributors

1. Read [AGENTS.md](AGENTS.md), [CONTRIBUTING.md](CONTRIBUTING.md), and [trackers/prompt.md](trackers/prompt.md) first (`./install.sh --skip-katago && npm test`).
2. Run `npm run setup:katago` to enable local `KataGo + Human-SL` (`Offline Demo` works out of the box), `npm run doctor`, and `npm start`.
3. Check [trackers/status.md](trackers/status.md) and [trackers/tasks.md](trackers/tasks.md) for current milestone status and active roadmap items.
4. Keep personal game data, `KataGo` weights, logs, `.env.local`, and SGF exports under `.gitignore`d `data/` and keep default docs/prompts strictly spoiler-free (`D8 (Spoiler Mode toggle)` OFF by default).

---

## License

Released under the [MIT License](LICENSE).
