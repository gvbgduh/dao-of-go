# Dao of Go

> **A glossy 3D glass Go (Weiqi) learning & sparring platform powered by pluggable AI models, first-class KataGo + Human-SL play & assessment, and humorous Xianxia cultivation storytelling.**

Learning Go takes serious time and mental investment. **Dao of Go** turns every move into an atmospheric, interactive, and genuinely funny duel—whether you are placing your very first stone on a `9×9` board or trading philosophical banter with an eccentric Nine Serenities elder across a `19×19` starry void.

> [!NOTE]
> **Project Status:** `M0 (Foundation & design)` is **Complete**, `M1-1 (Go rules & assessor analysis)` is **Locked**, and `M1 (Validation & architecture spikes)` continues with `M1-2 (CLI harnesses & context strategy)` and `M1-3 (3D glass & camera-flip prototype)`.

---

## Core Highlights

- **Three Progressive Learning & Play Flows**
  1. **Interactive Codex (Rules, Tactics & Concepts):** Optional, visual, hands-on reference lessons covering rules, basic strategies, and advanced shapes across `9×9`, `13×13`, and `19×19`.
  2. **Guided Cultivation (Interactive AI Tutor):** Play live games (with optional handicap/reverse komi and takebacks) against an AI mentor (default: dry, wise *Sect Master*, plus selectable roles) who highlights errors directly on the board, explains prevention, and answers move-attached questions.
  3. **Daoist Duel (Free Play & Turn-Aware Banter):** Every stone you and your opponent place is paired with dialogue—stories, dry remarks, philosophy, questions, or jokes. Opponent mood and banter react directly to deterministic engine move-quality signals.
- **All Official Board Sizes Everywhere:** Supports **`9×9`**, **`13×13`**, and **`19×19`** across all three flows from Day 1 (`9×9` recommended default for beginners, `13×13` and `19×19` always one click away).
- **First-Class `KataGo + Human-SL` Engine & Assessor (No Custom Go Engine):**
  - Pre-game selector supports **`KataGo + Human-SL`** (`20k` → `9d` authentic human-like difficulty calibration + full standard KataGo evaluation), **`KataGo Standard`**, and **`Offline / Rules-Only Demo`** (zero external binaries), backed by `@sabaki/go-board` + `@sabaki/sgf` deterministic rules and Chinese area scoring.
  - Moves come from the Go engine so opponent strength is consistent and moves land instantly while banter streams.
- **Max-Context-First Conversational Richness:** Built for thoughtful daily play (~1 game/day)—every AI turn receives **full verbatim banter history**, **turn-by-turn engine annotations**, and **board transitions** so your opponent remembers jokes and blunders from dozens of turns ago.
- **Cultivation Atmosphere + Classic & Spoiler Toggles:** Prioritizes Xianxia humor, curated novel-inspired character archetypes, and procedural cultivators—while offering a first-class **Classic / Minimalist** toggle and a **Settings Spoiler / Novel Lore Toggle** (**OFF by default**; switch ON once you finish a series to unlock nostalgic reminiscence).
- **Glossy 3D Glass Board & Responsive Precision:**
  - Black & white glossy glass board and stones rendered in 3D perspective against selectable backdrops (Dark Void, Starry Sky, Moonlit Jade Pavilion, Obsidian Zen), with an opponent presence across the board.
  - **1-Tap Top-Down Flip + Zoom/Loupe + 2D Clarity Fallback:** Smooth overhead placement on **iPhone Max**, **iPad**, **laptop**, or **desktop** (even on dense `19×19` grids), with optional auto-flip back after confirming your turn.
- **Pluggable, CLI-First AI Layer (Latest Node.js `v26.13.1`+ TypeScript):** Select your **Provider**, **Model**, and **Thinking Level** per game or mid-game. Targets **local CLI harnesses first** (`claude`, `codex`, `agy`, `kimi`, and optionally `pi`, sandboxed safely without tools) alongside Ollama, BYOK HTTP APIs, and Demo mode.
- **Local-First Persistence & Privacy:** Every game's moves, engine annotations, and turn-by-turn messages are stored locally (atomic JSON first, SQLite-ready) inside `.gitignore`d `data/`.

---

## Documentation & Trackers Map

### Architecture & Design (`docs/`)
| Document | Purpose |
| --- | --- |
| [docs/requirements.md](docs/requirements.md) | Functional & non-functional requirements, flows, AI/CLI pluggability, toggles, and v0 boundaries (YAGNI) |
| [docs/game-overview.md](docs/game-overview.md) | Go sizes (`9×9`/`13×13`/`19×19`), 3 flows walkthrough, turn loop, curated Xianxia roster & generator, themes |
| [docs/design-overview.md](docs/design-overview.md) | System architecture: R3F/Three.js glass stack, Node.js `v26.13.1+` TS backend, `KataGo + Human-SL`, Max-Context-First CLI AI, persistence, Tailscale |
| [docs/m1-1-go-stack-analysis.md](docs/m1-1-go-stack-analysis.md) | `M1-1 (Go rules & assessor analysis)` — locked rules core, `KataGo + Human-SL` first-class design, Node vs. Deno, & `M1-5 (Cross-model design review)` log |
| [docs/fellow-daoists-roster.md](docs/fellow-daoists-roster.md) | `M1-4 (Curated Xianxia roster)` — converged spec for 5 Flow 2 mentors, 12 core + 4 reserve Flow 3 opponents, Classic counterparts, overridable ranks (`"Please go easy on <name>"` framing) & `D8 (Spoiler Mode toggle)` rules |

### Curated Character Roster Runtime (`fellow-daoists/`)
| Artifact | Purpose |
| --- | --- |
| [fellow-daoists/README.md](fellow-daoists/README.md) | Converged `M1-4 (Curated Xianxia roster)` runtime package (`types.ts`, `index.ts`, `roster.v1.json`), rank/reaction/spoiler helpers & verification command |

### Project Trackers & Handoff (`trackers/`)
| Document | Purpose |
| --- | --- |
| [trackers/status.md](trackers/status.md) | Milestone roadmap (`M0 (Foundation & design)` through `M6 (Tailscale & OSS launch)`), decisions, and risk register |
| [trackers/tasks.md](trackers/tasks.md) | Actionable task tracker with model/subagent routing and acceptance criteria |
| [trackers/prompt.md](trackers/prompt.md) | Living continuation prompt / session handoff |

### Repository Rules
| Document | Purpose |
| --- | --- |
| [AGENTS.md](AGENTS.md) | Governance, `docs/` vs. `trackers/` rules, ID disclosure rule, commit-often & latest-versions rules, multi-model policy, privacy & spoiler guardrails (mirrored identically in [CLAUDE.md](CLAUDE.md)) |

---

## Quick Orientation for Contributors

1. Read [AGENTS.md](AGENTS.md) and [trackers/prompt.md](trackers/prompt.md) first.
2. Check [trackers/status.md](trackers/status.md) and [trackers/tasks.md](trackers/tasks.md) for active `M1 (Validation & architecture spikes)` work.
3. Keep personal game data under `data/` (already `.gitignore`d) and keep default docs/prompts strictly spoiler-free.

---

## License

Released under the [MIT License](LICENSE).
