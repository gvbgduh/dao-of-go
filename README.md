# Dao of Go

> **A glossy 3D glass Go (Weiqi) learning & sparring platform powered by pluggable AI models, deterministic open-source Go rules & position assessment, and humorous Xianxia cultivation storytelling.**

Learning Go takes serious time and mental investment. **Dao of Go** turns every move into an atmospheric, interactive, and genuinely funny duel—whether you are placing your very first stone on a `9×9` board or trading philosophical banter with an eccentric Nine Serenities elder across a `19×19` starry void.

> [!NOTE]
> **Project Status:** `M0 (Foundation & design)` is **Complete**; `M1 (Validation & architecture spikes)` is **In Progress**—starting with `M1-1 (Go rules & assessor analysis)` (draft ready for cross-model review), followed by `M1-2 (CLI harnesses & context strategy)` and `M1-3 (3D glass & camera-flip prototype)` across desktop, iPad, and iPhone Max.

---

## Core Highlights

- **Three Progressive Learning & Play Flows**
  1. **Interactive Codex (Rules, Tactics & Concepts):** Optional, visual, hands-on reference lessons covering rules, basic strategies, and advanced shapes across `9×9`, `13×13`, and `19×19`.
  2. **Guided Cultivation (Interactive AI Tutor):** Play live games with an AI mentor (default: dry, wise *Sect Master*, plus selectable roles) who teaches as you play, visually highlights mistakes and better continuations on the board, explains how to avoid pitfalls, and answers questions attached to your moves.
  3. **Daoist Duel (Free Play & Turn-Aware Banter):** Every stone you and your opponent place is paired with dialogue—stories, dry remarks, philosophy, questions, or jokes. Opponent tone, mood, and commentary respond directly to deterministic move-quality signals.
- **All Official Board Sizes Everywhere:** Supports **`9×9`**, **`13×13`**, and **`19×19`** across all three flows from Day 1 (`9×9` recommended default for beginners, `13×13` and `19×19` always one click away).
- **Cultivation Atmosphere + Classic & Spoiler Toggles:** Prioritizes rich Xianxia humor, curated novel-inspired character archetypes, and procedural cultivators—while offering a first-class **Classic / Minimalist** mode toggle for pure Go aesthetics and a **Spoiler / Novel Lore Toggle** in Settings (**OFF by default** so books are never spoiled; switch ON once you finish a series to unlock nostalgic reminiscence).
- **Glossy 3D Glass Board & Responsive Precision:**
  - Black & white glossy glass board and stones rendered in 3D perspective against selectable backdrops (Dark Void, Starry Sky, Moonlit Jade Pavilion, Obsidian Zen), with an opponent presence across the board.
  - **1-Tap Top-Down Flip + Camera Presets:** Flip smoothly into a crisp top-down surface view for mistake-free placement on **iPhone Max**, **iPad**, **laptop**, or **desktop**, with optional auto-flip back after submitting your turn.
- **Deterministic Go Stack from Day 1 (No Custom Engine):** Pairs open-source Go rules enforcement and open-source position assessment with the LLM so board state, captures, ko, liberties, and move quality are mathematically grounded—not hallucinated.
- **Pluggable, CLI-First AI Layer (Node.js 22+ TypeScript):** Select your **Provider**, **Model**, and **Thinking Level** per game (or mid-game). Targets **local CLI harnesses first** (`claude`, `codex`, `agy`, `kimi`, and optionally `pi`, with an extensible open-harness adapter interface) so you can play through existing subscriptions without pasting raw API keys, alongside optional local models (`Ollama`), BYOK HTTP APIs, and a zero-setup Demo mode.
- **Local-First Persistence & Privacy:** Every game's moves, assessor snapshots, and turn-by-turn messages are stored locally (JSON first, SQLite-ready) inside `.gitignore`d `data/`.

---

## Documentation & Trackers Map

### Architecture & Design (`docs/`)
| Document | Purpose |
| --- | --- |
| [docs/requirements.md](docs/requirements.md) | Functional & non-functional requirements, flows, AI/CLI pluggability, toggles, and v0 boundaries (YAGNI) |
| [docs/game-overview.md](docs/game-overview.md) | Go sizes (`9×9`/`13×13`/`19×19`), 3 flows walkthrough, turn loop, curated Xianxia roster & generator, themes |
| [docs/design-overview.md](docs/design-overview.md) | System architecture: R3F/Three.js glass stack, Node.js TS backend, Go stack, CLI-first AI adapters, persistence, Tailscale plan |
| [docs/m1-1-go-stack-analysis.md](docs/m1-1-go-stack-analysis.md) | `M1-1 (Go rules & assessor analysis)` — detailed pros/cons for rules libraries, KataGo/GNU Go/Pachi, and Node.js vs. Deno |

### Project Trackers & Handoff (`trackers/`)
| Document | Purpose |
| --- | --- |
| [trackers/status.md](trackers/status.md) | Milestone roadmap (`M0 (Foundation & design)` through `M6 (Tailscale & OSS launch)`), decisions, and risk register |
| [trackers/tasks.md](trackers/tasks.md) | Actionable task tracker with model/subagent routing and acceptance criteria |
| [trackers/prompt.md](trackers/prompt.md) | Living continuation prompt / session handoff |

### Repository Rules
| Document | Purpose |
| --- | --- |
| [AGENTS.md](AGENTS.md) | Governance, `docs/` vs. `trackers/` rules, ID disclosure rule, multi-model policy, privacy & spoiler guardrails (mirrored identically in [CLAUDE.md](CLAUDE.md)) |

---

## Quick Orientation for Contributors

1. Read [AGENTS.md](AGENTS.md) and [trackers/prompt.md](trackers/prompt.md) first.
2. Check [trackers/status.md](trackers/status.md) and [trackers/tasks.md](trackers/tasks.md) for active `M1 (Validation & architecture spikes)` work.
3. Keep personal game data under `data/` (already `.gitignore`d) and keep default docs/prompts strictly spoiler-free.

---

## License

Released under the [MIT License](LICENSE).
