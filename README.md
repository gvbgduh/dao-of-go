<p align="center">
  <img src="assets/icons/icon-192.png" alt="Dao of Go 3D Crystal-Glass App Icon" width="108" />
</p>

# Dao of Go

> **A glossy 3D glass Go (Weiqi) learning & sparring platform powered by pluggable AI models, first-class KataGo + Human-SL play & assessment, and humorous Xianxia cultivation storytelling.**

Learning Go takes serious time and mental investment. **Dao of Go** turns every move into an atmospheric, interactive, and genuinely funny duel—whether you are placing your very first stone on a `9×9` board or trading philosophical banter with an eccentric Nine Serenities elder across a `19×19` starry void.

> [!NOTE]
> **Project Status:** `M0 (Foundation & design)` and `M1-1 (Go rules & assessor analysis)` are **Complete / Locked**; `M1-3 (3D glass & camera-flip prototype)`, `M1-3b (3D glass material & proportion rework)`, and `M1-4 (Curated Xianxia roster)` are **Complete & Signed Off** (verified across Desktop, iPad, and iPhone on `GPU: High`, with an installable 3D crystal-glass PWA / Add-to-Home-Screen icon). Next up in `M1 (Validation & architecture spikes)`: `M1-2 (CLI harnesses & context strategy)` → `M2 (Core engine plumbing)`.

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
- **Glossy 3D Crystal-Glass Board & Responsive Precision:**
  - Chamfered translucent crystal-glass bezel (`GPU: High` default across desktop, iPad, and iPhone), `#080b10` clearcoat playing field with silver grid and optional Xianxia corner filigree, and single-pass Fresnel biconvex crystal stones across selectable 360° backdrops (`Starry Void`, `Dark Void`, `Nine Serenities`, `Moonlit Jade Pavilion`, `Obsidian Zen`), with a floating opponent presence across the board.
  - **Orbit Default + 1-Tap Top-Down + Zoom/Pan `2D Clarity` + Installable App Icon:** Movable 3D camera presets, 1-tap upright Top-Down flip & pinch/dropdown zoom, pan/zoomable **2D Clarity** mode, always-accessible `← ↑ ↓ →` stone arrows, auto-collapsing chat toast + two-party conversation drawer, unified **Send / Place `<coord>`** controls, and a full 3D crystal-glass PWA / **Add to Home Screen** icon set (`assets/icons/`).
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

### Prototype, Icons & Visual References (`spikes/`, `assets/`, `docs/screenshots/`)
| Artifact | Purpose |
| --- | --- |
| [spikes/m1-3-3d-glass/README.md](spikes/m1-3-3d-glass/README.md) | Validated `M1-3 (3D glass & camera-flip prototype)` + `M1-3b (3D glass material & proportion rework)` 3D crystal-glass & PWA spike |
| [assets/icons/apple-touch-icon.png](assets/icons/apple-touch-icon.png) | Canonical `1024×1024` 3D crystal-glass app icon + `180×180` iOS/iPadOS *Add to Home Screen*, PWA `192`/`512`/maskable PNGs, and `.ico` favicons under `assets/icons/` |
| [docs/screenshots/desktop-19x19-gpu-high.png](docs/screenshots/desktop-19x19-gpu-high.png) | Real `GPU: High` screenshots for Desktop (`19×19` Starry Void, `13×13` Moonlit Jade Pavilion + Conversation) and real iPhone under `docs/screenshots/` |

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
