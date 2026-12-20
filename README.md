<p align="center">
  <img src="assets/icons/icon-512.png" alt="Dao of Go crystal-glass app icon" width="108" />
</p>

# Dao of Go

Learn Go, play a few games, and trade insults with an eccentric immortal.

Dao of Go is a local-first Go (Weiqi) app with a crystal-glass board, KataGo-powered opponents and AI characters who can explain your moves, answer questions and occasionally question your wisdom.

Play a quick 9×9 game over coffee, spend an evening on a full-sized board, or hand your phone to a friend and settle an argument about who actually understands liberties.

You don't need to know Go to get started. You don't need to become good at it on a schedule, either.

## Getting started

### Requirements

- Node.js **26.13.1 or newer**, with npm.
- Linux, macOS or WSL2. On WSL, keep the checkout on the Linux filesystem.
- `curl` and `unzip` for automatic KataGo installation on Linux/WSL x64.

### Install and run

```sh
git clone https://github.com/gvbgduh/dao-of-go.git
cd dao-of-go
./install.sh
npm start
```

Open **http://127.0.0.1:8788** in your browser.

The installer creates `.env.local` if needed, installs dependencies, builds the app and checks your setup. It can also download and verify KataGo and the Human-SL weights. Existing configuration is preserved.

For a non-interactive installation with KataGo:

```sh
./install.sh --with-katago --yes
```

Or jump straight into Offline Demo:

```sh
./install.sh --skip-katago --yes
```

You can install KataGo later with `npm run setup:katago`.

To run the test suite and check your installation:

```sh
npm test
npm run doctor
```

### Choose your AI

**Offline Demo** works without an account, API key or external engine.

For engine-powered play, choose **KataGo Standard** or **KataGo + Human-SL**. Human-SL provides human-like opponents at different playing strengths.

For generated dialogue and coaching, sign into a supported local CLI such as `codex` or `agy`, use Ollama, or configure an OpenAI or Anthropic API key in `.env.local`. Additional CLI adapters depend on availability and isolation checks.

The Go rules engine keeps track of the board. KataGo assesses positions and selects moves. Your language model gives the characters their voices.

You can change those choices independently.

---

## Screenshots

### Full-Sized 19×19 Crystal-Glass Goban

<p align="center">
  <img src="docs/screenshots/desktop-match-19x19.png" alt="Desktop 19 by 19 Guided Cultivation match on the Starry Sky backdrop with chamfered crystal bezel, translucent stones and Turn Timeline" width="960" />
  <br />
  <sub><b>Desktop · 19×19 Classical Board</b> · Chamfered crystal-glass bezel, corner filigree, opponent presence and full-game Turn Timeline.</sub>
</p>

### Sanctuary Hall

<p align="center">
  <img src="docs/screenshots/desktop-sanctuary-hall.png" alt="Sanctuary Hall with Interactive Codex, Guided Cultivation, Daoist Duel, Pass and Play and the saved games ledger" width="960" />
  <br />
  <sub><b>Sanctuary Hall</b> · Choose a lesson, practice with a mentor, challenge a fellow Daoist, play a friend or resume a saved game.</sub>
</p>

### Guided Cultivation (9×9)

<p align="center">
  <img src="docs/screenshots/desktop-match-9x9-tutor.png" alt="Desktop 9 by 9 Guided Cultivation match with graded recommendation rings, liberty dots and the Turn Timeline" width="960" />
  <br />
  <sub><b>Desktop · 9×9 Guided Cultivation</b> · Seven-tier recommendation rings, liberty dots and a Turn Timeline for revisiting the game.</sub>
</p>

### Take the board with you

<table align="center">
  <tr>
    <td align="center" valign="top" width="60%">
      <img src="docs/screenshots/ipad-match-13x13.png" alt="iPad 13 by 13 Daoist Duel on the Moonlit Jade Pavilion backdrop" width="430" />
      <br />
      <sub><b>iPad · 13×13 Daoist Duel</b><br />Moonlit Jade Pavilion, opponent banter and touch-friendly controls.</sub>
    </td>
    <td align="center" valign="top" width="40%">
      <img src="docs/screenshots/iphone-match-9x9.png" alt="iPhone 9 by 9 Guided Cultivation with active recommendation and liberty aids and one-hand placement controls" width="286" />
      <br />
      <sub><b>iPhone · 9×9 Guided Cultivation</b><br />Graded recommendations, active learning aids and one-hand stone placement.</sub>
    </td>
  </tr>
</table>

---

## How to play

Start in **Sanctuary Hall**. If you're completely new to Go, try the Interactive Codex or pick a patient mentor and begin on a 9×9 board.

| Mode | What to expect |
| --- | --- |
| **Interactive Codex** | Learn the rules through 19 interactive lessons or browse the Scriptures Pavilion. |
| **Guided Cultivation** | Practice with a mentor, ask why a move works, inspect liberties and explore graded recommendations. |
| **Daoist Duel** | Challenge a fellow Daoist. Choose your opponent, difficulty and preferred amount of banter. |
| **Pass & Play (2P)** | Share a board with another human, with optional AI referee commentary. |

Your **Saved Games Ledger** lets you continue unfinished matches, revisit completed games and export SGF records.

### Choose your board

| Board | Good for |
| --- | --- |
| **9×9** | Learning the rules, spotting captures and playing short games. |
| **13×13** | Practicing shape, direction and the occasional ambitious invasion. |
| **19×19** | Full-sized games, long-term strategy and finding out where the evening went. |

Playable matches support all three board sizes and five rulesets — Chinese, Japanese, AGA, New Zealand and Tromp-Taylor.

KataGo + Human-SL offers difficulty settings from **20 kyu to 9 dan**.

### Learn at your own pace

- **Liberties** shows where groups can breathe and helps you spot stones in danger.
- **Recommend** displays 3, 5, 7 or 9 candidate moves using a seven-tier color scale from gold to dark red.
- **Ask** lets you question your mentor without committing a move.
- **Turn Timeline** lets you revisit earlier positions and commentary.
- **Undo** gives you another chance when an inspired sacrifice turns out to be a mistake.

Want to work things out yourself? Turn off **Recommend**.

During ordinary unassisted play, coaching prompts instruct the mentor to focus on concepts, threats and shape while omitting suggested coordinates and engine continuations. You can still ask questions and request a game review.

The app records recommendation exposure for each turn, including whether hints were displayed and whether a played move matched a shown suggestion. This preserves the distinction between assisted and independent play for future learning analysis.

### Make yourself comfortable

The crystal-glass board works across desktop, tablet and phone. Move the 3D camera, switch to Top-Down, or use **2D Clarity** when you want a simpler view.

Preview a stone before placing it. On smaller screens, use the directional controls to adjust the selected intersection before confirming.

Choose **Xianxia** for cultivation humor or **Classic** for a quieter game. Select full commentary or **Short & Witty** remarks.

**Spoiler Mode is off by default.** Novel-inspired characters draw on surface personality, humor and timeless archetypes. Optional reminiscence is available through a single setting.

---

## Your games, your data

Dao of Go stores games, moves, dialogue, engine assessments and recommendation exposure locally.

### Local storage

The default installation uses atomic JSON files under `data/games/`.

For relational storage, enable SQLite in `.env.local`:

```dotenv
DAO_OF_GO_STORAGE=sqlite
DAO_OF_GO_SQLITE_PATH=data/dao-of-go.sqlite
```

SQLite uses Node's built-in `node:sqlite` module and relational schema version 2. No separate database server is required.

If you already have JSON games, stop the running server before migrating. Keep a copy of your existing data until you have checked the migration.

```sh
npm run migrate:sqlite
npm run db:check
npm start
```

The migration imports your existing games into SQLite and performs integrity checks. You can run `npm run db:check` again whenever you want to check the database.

SGF export is available for individual games.

### Optional private backup

SQLite installations can back up the database to a separate private GitHub repository.

**Backup is disabled by default.** You can use the entire application without configuring a backup remote.

To enable it, create a dedicated private repository, confirm its visibility, configure Git authentication and install Git LFS.

Add the following to `.env.local`, replacing the example repository with your own:

```dotenv
DAO_OF_GO_STORAGE=sqlite
DAO_OF_GO_BACKUP_REPO=https://github.com/YOUR_USERNAME/YOUR_PRIVATE_BACKUP_REPO.git
DAO_OF_GO_BACKUP_AUTO=true
```

Run a manual backup and verify it:

```sh
npm run backup
npm run backup:verify
```

The backup service creates a consistent SQLite snapshot, checks database integrity and records a SHA-256 checksum. Verification clones the backup and validates the recovered snapshot against its manifest in temporary storage without replacing your active database.

With `DAO_OF_GO_BACKUP_AUTO=true`, the application schedules backups after game finalization and checks for pending changes at startup and when creating a game.

**Privacy matters.** Backup snapshots are unencrypted and can contain your complete game history and conversations. Git LFS is recommended. Ordinary Git storage may be used when LFS is unavailable.

Always verify that your destination repository is private. Never use this public source repository as a backup destination.

Configured AI providers may receive game context and conversation text to generate responses. Choose your provider according to your privacy preferences.

---

## What Dao of Go is becoming

The idea is to make learning Go feel like spending time with a good teacher.

KataGo understands the position. Your mentor explains it, answers questions and brings a little personality to the board. Over time, the goal is for that mentor to remember what you've learned together.

| Capability | Status |
| --- | --- |
| Deterministic Go rules, KataGo and Human-SL opponents | Available |
| Interactive lessons, mentors, rivals and in-game conversation | Available |
| Local two-player Pass & Play | Available |
| Graded recommendations, liberty aids and on-demand review | Available |
| Recommendation exposure tracking and unassisted coaching | Available |
| Local JSON storage and relational SQLite schema v2 | Available |
| SQLite migration, integrity checks and SGF export | Available |
| Optional private GitHub backup and snapshot verification | Available |
| [#1 — Validate mentor explanations and explore alternatives](https://github.com/gvbgduh/dao-of-go/issues/1) | Available ([5-model validation](docs/mentor-validation.md)) |
| [#2 — Track strategic comprehension and independent learning](https://github.com/gvbgduh/dao-of-go/issues/2) | Planned |
| [#3 — Automatic post-scoring review and longitudinal retrieval](https://github.com/gvbgduh/dao-of-go/issues/3) | Planned — SQLite schema ready |
| [#4 — Fellow Daoist relationships and shared memories](https://github.com/gvbgduh/dao-of-go/issues/4) | Planned |
| [#5 — Personal comprehension journal](https://github.com/gvbgduh/dao-of-go/issues/5) | Planned — SQLite schema ready |

The database already provides storage for versioned analysis, background jobs, retrieval and journal entries. Automatic post-game processing, cross-game mentor memory and the player-facing journal are still planned.

Read the [historical intelligence design](docs/historical-intelligence-design.md) for the proposed architecture and how these features fit together.

No streaks, compulsory lessons or rank targets. If you enjoy playing 9×9, there's no reason to move on until you want to.

---

## Documentation

| Document | What's inside |
| --- | --- |
| [Requirements](docs/requirements.md) | Product goals, requirements and scope |
| [Game overview](docs/game-overview.md) | Play modes, rules, turn loop and themes |
| [Technical design](docs/design-overview.md) | Rendering, Go engine, AI orchestration and deployment |
| [Backend services](docs/backend-services.md) | `GameService`, HTTP and SSE contracts, turn processing, scoring and backup orchestration |
| [SQLite schema](docs/sqlite-schema.md) | Relational `v2` ER diagram, `STRICT` tables, PRAGMAs, indexes, serialization and integrity checks |
| [Historical intelligence](docs/historical-intelligence-design.md) | Post-game review, memory, retrieval and recovery architecture |
| [Mentor validation](docs/mentor-validation.md) | Live 5-model mentor validation methodology, trust verdict and empirical benchmarks |
| [Go stack analysis](docs/m1-1-go-stack-analysis.md) | Rules libraries, engine selection and technical trade-offs |
| [Fellow Daoists](docs/fellow-daoists-roster.md) | Character roster and spoiler-safety design |
| [Roster package](fellow-daoists/README.md) | Runtime character definitions |
| [Glass board prototype](spikes/m1-3-3d-glass/README.md) | Rendering and interaction experiments |
| [Issues tracker](trackers/issues.md) | Open research and feature issues |
| [Status](trackers/status.md) · [Tasks](trackers/tasks.md) · [Handoff](trackers/prompt.md) | Development progress and next steps |

## Contributing

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md), mirrored in [CLAUDE.md](CLAUDE.md). Check the trackers before starting work.

The project uses Node.js, TypeScript, React, Vite, Tailwind CSS, Three.js and React Three Fiber.

For a development installation without the optional engine download:

```sh
./install.sh --skip-katago --yes
npm test
npm run doctor
```

Run the development server and web client in separate terminals:

```sh
npm run dev:server
```

```sh
npm run dev:web
```

### Public repository rules

- Keep personal games, move histories, chat logs, databases and SGF exports out of Git.
- Keep `.env.local`, credentials, API keys, authentication tokens and private deployment details out of Git.
- Keep runtime data, engine weights and private backup worktrees in ignored locations.
- Use synthetic game records for public examples, tests and screenshots.
- Keep public documentation, default character content and default prompts spoiler-free.
- Preserve deterministic Go rules and engine-driven move assessment.

Contributions that make the first few games kinder, clearer or funnier are especially welcome.

## License

[MIT](LICENSE).
