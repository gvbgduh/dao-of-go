<p align="center">
  <img src="assets/icons/icon-192.png" alt="Dao of Go app icon" width="108" />
</p>

# Dao of Go

Learn Go, play a few games, and trade insults with an eccentric immortal.

Dao of Go is a local-first Go (Weiqi) app with a crystal-glass board, KataGo-powered opponents and AI characters who can explain your moves, answer questions and occasionally question your wisdom. It is built for people who enjoy learning through play, whether that means a quick 9×9 game or an evening on a full-sized board.

You don't need to know Go to get started. You don't need to become good at it on a schedule, either.

## Getting started

### Requirements

- Node.js **26.13.1 or newer**, with npm.
- Linux, macOS or WSL2. On WSL, keep the checkout on the Linux filesystem rather than a mounted Windows drive.
- For automatic KataGo installation on Linux/WSL x64: `curl` and `unzip`.

### Install and run

```sh
git clone https://github.com/gvbgduh/dao-of-go.git
cd dao-of-go
./install.sh
npm start
```

Open **http://127.0.0.1:8788** in your browser.

The installer creates `.env.local` if it doesn't exist, installs dependencies, builds the app and checks your setup. It can also download the verified KataGo engine and Human-SL weights. Existing configuration is preserved.

If you prefer a non-interactive installation:

```sh
./install.sh --with-katago
# Or try the app without downloading KataGo:
./install.sh --skip-katago --yes
```

You can install KataGo later with `npm run setup:katago`. Run `npm run doctor` if something isn't working.

### Choose your AI

**Offline Demo** works without an account, API key or external engine. For real engine-powered play, select KataGo or KataGo + Human-SL. For generated dialogue and coaching, sign into a supported local CLI such as `codex` or `agy`, use Ollama, or configure an OpenAI or Anthropic API key in `.env.local`. Engine and language-model choices are separate; the engine plays Go, while the language model handles conversation. Other CLI adapters are subject to availability and isolation checks.

For development, run `npm run dev:server` and `npm run dev:web` in separate terminals.

---

## Screenshots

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


## How to play

| Mode | What to expect |
| --- | --- |
| **Interactive Codex** | Learn the rules, explore 19 interactive lessons, or browse the Scriptures Pavilion. |
| **Guided Cultivation** | Play with a mentor, ask why a move works, inspect liberties and get graded recommendations. |
| **Daoist Duel** | Challenge a fellow Daoist and enjoy the banter. Choose your opponent and difficulty. |
| **Pass & Play** | Share a board with another human, optionally with an AI referee and commentator. |

All modes support 9×9, 13×13 and 19×19 boards. Choose from Chinese, Japanese, AGA, New Zealand and Tromp-Taylor rules. KataGo + Human-SL offers human-like difficulty settings from 20k to 9d.

The board works on desktop, tablet and phone, with movable 3D cameras, a top-down view and a 2D clarity mode. You can switch between Xianxia and Classic presentation, and choose full commentary or short, witty remarks. Novel spoilers are off by default.

Games, dialogue and engine annotations are stored locally in atomic JSON or SQLite (`DAO_OF_GO_STORAGE=sqlite`). SGF export is available. Your game history is not committed to this public repository.

## What Dao of Go is becoming

The idea is to make learning Go feel like spending time with a good teacher rather than completing a course. KataGo understands the board; the language model explains it and brings the characters to life. Over time, the mentor should also learn from the games you've played together.

| Capability | Status |
| --- | --- |
| KataGo + Human-SL, deterministic rules and calibrated opponents | Done |
| LLM mentors, rivals and in-game conversation | Done |
| Guided discovery, recommendations and on-demand review | Done |
| Local game history and current-game context | Done |
| [Validate mentor explanations](https://github.com/gvbgduh/dao-of-go/issues/1) | Planned |
| [Track strategic comprehension rather than wins](https://github.com/gvbgduh/dao-of-go/issues/2) | Planned |
| [Automatic post-game analysis and historical intelligence](https://github.com/gvbgduh/dao-of-go/issues/3) | Planned — design approved |
| [Persistent relationships and shared memories](https://github.com/gvbgduh/dao-of-go/issues/4) | Planned — design approved |
| [Personal comprehension journal](https://github.com/gvbgduh/dao-of-go/issues/5) | Planned |
| Encrypted private backup of games and all analysis | Planned — design approved |

The planned memory system will process each completed game, preserve its analysis and update the mentor's evolving understanding of the player. Future conversations can draw on that history without rereading every game. Private backup will be optional for general installations.

No streaks, compulsory lessons or rank targets. If you enjoy playing 9×9, there's no reason to move on until you want to.

Read the [historical intelligence design and architecture diagram](docs/historical-intelligence-design.md#final-approved-architecture--at-a-glance) for the details. These planned features are not implemented yet.

## Documentation

| Document | What's inside |
| --- | --- |
| [Requirements](docs/requirements.md) | Product goals and requirements |
| [Game overview](docs/game-overview.md) | Play modes, turn loop and themes |
| [Technical design](docs/design-overview.md) | Engine, AI orchestration, rendering and persistence |
| [Historical intelligence](docs/historical-intelligence-design.md) | Post-game processing, memory, retrieval and backup |
| [Go stack analysis](docs/m1-1-go-stack-analysis.md) | Rules and engine selection |
| [Fellow Daoists](docs/fellow-daoists-roster.md) | Character roster and spoiler rules |
| [Roster package](fellow-daoists/README.md) | Runtime character definitions |
| [Glass board prototype](spikes/m1-3-3d-glass/README.md) | Rendering and interaction experiments |
| [Issues tracker](trackers/issues.md) | Open research and feature issues |
| [Status](trackers/status.md) · [Tasks](trackers/tasks.md) · [Handoff](trackers/prompt.md) | Development progress and next steps |

## Contributing

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) (mirrored in [CLAUDE.md](CLAUDE.md)). Check the trackers before starting work.

```sh
./install.sh --skip-katago
npm test
npm run doctor
```

Keep personal game records, logs, credentials, engine weights and SGF exports out of Git. Keep default character content spoiler-free.

## License

[MIT](LICENSE).
