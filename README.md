<p align="center">
  <img src="assets/icons/icon-512.png" alt="Dao of Go crystal-glass app icon" width="108" />
</p>

# Dao of Go

Learn Go, play a few games, and trade insults with an eccentric immortal.

Dao of Go is a local-first Go (Weiqi) app with a crystal-glass board, KataGo-powered opponents and AI characters who can explain your moves, answer questions and occasionally question your wisdom.

Play a quick 9×9 game over coffee, spend an evening on a full-sized board, or hand your phone to a friend and settle an argument about who actually understands liberties.

You don't need to know Go to get started. You don't need to become good at it on a schedule, either.

## Getting started

> [!TIP]
> **Best way to install or troubleshoot:** **Dao of Go** is designed to work smoothly alongside local AI coding agents and CLI harnesses (`codex`, `claude`, `agy`, Cursor, etc.). Paste the prompt below into your coding agent (or point it at [INSTALL_WITH_AGENT.md](INSTALL_WITH_AGENT.md)) so it can handle **setup, verification, and diagnosing any issues** for you.
>
> Optional portable Node.js 26 bootstrap (zero `sudo`, with freshness/security update checks), native macOS (Homebrew Metal), and native Windows support are tracked in [`#13 (Portable Node & native macOS/Windows)`](https://github.com/gvbgduh/dao-of-go/issues/13). No separate Docker image is planned for now — agents running in an isolated Linux environment can run the server locally and forward port `8788` to your host browser.

### Requirements

- Node.js **26.13.1 or newer**, with npm (see [`.nvmrc`](.nvmrc)).
- Linux, macOS or WSL2. On WSL, keep the checkout on the Linux filesystem.
- `curl` and `unzip` for automatic KataGo installation on Linux/WSL x64 (model weights are downloaded and SHA256-verified at install time, never committed in Git).

### Install and run

```sh
git clone https://github.com/gvbgduh/dao-of-go.git
cd dao-of-go
./install.sh
npm start
```

Open **http://127.0.0.1:8788** in your browser.

The installer creates `.env.local` if needed, installs dependencies, builds the app and checks your setup. On Linux/WSL2 x64 it can also download and verify KataGo + Human-SL, automatically detect NVIDIA GPUs, provision SHA256-verified CUDA 12.8 and cuDNN 9.8 runtime libraries inside `data/katago/lib/` with zero `sudo`, fall back to CPU `eigenavx2` if GPU setup fails, and print backend/GPU/VRAM/throughput details at server startup. A fresh successful CUDA install does not install a separate CPU binary; upgrading an existing CPU install (`--upgrade-gpu`) preserves the CPU binary as an automatic startup fallback. Existing configuration is preserved.

For a non-interactive installation with KataGo (and automatic GPU setup when an NVIDIA GPU is present):

```sh
./install.sh --with-katago --yes
```

Already installed on CPU and later added or unlocked an NVIDIA GPU? Upgrade in place while reusing verified model weights and keeping the CPU fallback:

```sh
./install.sh --upgrade-gpu --yes
```

Or jump straight into Offline Demo:

```sh
./install.sh --skip-katago --yes
```

You can install KataGo later with `npm run setup:katago` (or run `npm run setup:katago -- --upgrade-gpu`).

### Install with your AI coding agent

Using `codex`, `claude`, `agy`, Cursor, or another coding agent? Paste this prompt in the parent folder where you want the project cloned (full playbook: [INSTALL_WITH_AGENT.md](INSTALL_WITH_AGENT.md)):

```text
Install and start Dao of Go (https://github.com/gvbgduh/dao-of-go.git) locally for me by following INSTALL_WITH_AGENT.md in the repo.
Keep everything strictly local with zero sudo unless I approve it, keep the checkout on a Linux ext4 path if we are on WSL2 (never /mnt/c), run ./install.sh --with-katago --yes on Linux/WSL x64 (or --skip-katago --yes on macOS/CPU-only demo), check whether I want SQLite enabled for Chronicle/Journal before editing .env.local, verify with npm run doctor and /api/health, inspect the [KataGo] startup log line to confirm backend/GPU/maxVisits/throughput, diagnose and fix any setup issues you hit using INSTALL_WITH_AGENT.md, and share the local URL (forwarding port 8788 to my host browser if you run inside an isolated environment) and summary.
```

Quick checklist the agent follows (details and troubleshooting in [INSTALL_WITH_AGENT.md](INSTALL_WITH_AGENT.md)):
1. **Preflight:** Check Linux/WSL2 `ext4` (not `/mnt/c`), `node -v >= 26.13.1`, `git`, `curl`, and `unzip` — no `sudo` or system CUDA installs.
2. **Install:** Run `./install.sh --with-katago --yes` (auto-detects NVIDIA GPUs, extracts verified CUDA 12.8/cuDNN 9.8 libs into `data/katago/lib/`, runs smoke + warm benchmark, and falls back to CPU `eigenavx2` if GPU setup fails; fresh CUDA-only installs do not add a separate CPU binary, while `--upgrade-gpu` preserves an existing CPU fallback) or `./install.sh --skip-katago --yes` for macOS/Offline Demo.
3. **Configure (confirm with you first):** Optional `DAO_OF_GO_STORAGE=sqlite` for Chronicle/Journal, plus your preferred AI provider (`Offline Demo`, signed-in `codex`/`agy`, local Ollama, or private BYOK keys in `.env.local`).
4. **Verify:** Run `npm run doctor`, start with `npm start`, inspect the `[KataGo]` startup log (`backend`, `gpu`, `vram`, `maxVisits`, `warmThroughput`, `fallback`), verify `http://127.0.0.1:8788/api/health`, and report the URL and status.

To run the test suite and check your installation:

```sh
npm test
npm run doctor
```

### Choose your AI

**Offline Demo** works without an account, API key or external engine.

For engine-powered play, choose **KataGo Standard** or **KataGo + Human-SL**. Human-SL provides human-like opponents at different playing strengths. Default search budgets are **`120` visits on CPU** and **`400` visits on GPU** (override anytime via `KATAGO_MAX_VISITS` in `.env.local`).

For generated dialogue and coaching, sign into a supported local CLI such as `codex` or `agy`, use Ollama, or configure an OpenAI or Anthropic API key in `.env.local`. Additional CLI adapters depend on availability and isolation checks.

The Go rules engine keeps track of the board. KataGo assesses positions and selects moves. Your language model gives the characters their voices.

You can change those choices independently. For supported models in `codex` and `agy`, the grouped **Reasoning Level** picker lets you choose how much thought goes into a reply.

### Play from anywhere with Tailscale

Dao of Go and Tailscale are a match made in heaven. Run KataGo (GPU or CPU) and your local AI providers on one machine, then pick up the same game from your phone, tablet, second laptop or another PC anywhere on your private tailnet.

Your desktop does the thinking. Your phone gets the credit.

Tailscale's [Personal plan is free](https://tailscale.com/pricing). [Install Tailscale](https://tailscale.com/download) on your devices and sign into the same tailnet.

1. Start Dao of Go on the host machine with `HOST=127.0.0.1 PORT=8788 npm start`.
2. Enable MagicDNS and [HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) in your Tailscale admin settings.
3. Check `tailscale serve status`, then use [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) to give the app a private HTTPS address:

   ```sh
   tailscale serve --bg http://127.0.0.1:8788
   ```

   If port `443` is already in use, choose a free port instead:

   ```sh
   tailscale serve --bg --https=8445 http://127.0.0.1:8788
   ```

   Leave existing mappings alone. Never use `tailscale funnel` for private play.

4. **Optional:** To restrict access to your Tailscale account, set `TAILSCALE_ALLOWED_USERS=you@example.com` in `.env.local` and restart Dao of Go. All routes except `/api/health` now require Tailscale's verified `Tailscale-User-Login` header for an allowed user. Opening `http://127.0.0.1:8788` directly returns `403`, while `/api/health` stays reachable for health checks.

Open the HTTPS address printed by Serve on any of your devices. Tailscale handles HTTPS automatically. On iPhone or iPad, open it in Safari and choose **Share → Add to Home Screen**.

Prefer to let your coding agent handle the setup and walk you through it? See [INSTALL_WITH_AGENT.md](INSTALL_WITH_AGENT.md).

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
| **Interactive Codex** | Learn the rules through 22 interactive lessons or browse the Scriptures Pavilion. |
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

KataGo evaluates every move you play, including moves outside its recommendations and even a pass. Opponents choose from engine-verified candidates for more natural play and take recent undos into account.

### Learn at your own pace

- **Liberties** shows where groups can breathe and helps you spot stones in danger.
- **Recommend** displays 3, 5, 7 or 9 candidate moves using seven point-loss tiers from **Gold to Dark Red** shared across board rings, chat quality tags and the `ⓘ` board-size legend (with exact lower-exclusive point-loss ranges for `9×9`, `13×13` and `19×19`). Exceptional played moves can earn a separate glowing **Platinum `Brilliant`** badge.
- **Ask** lets you question your mentor without committing a move.
- **Enriched Analysis** *(on by default for new and existing games; toggle anytime in Settings)* unlocks quick-study buttons in **More ▾** — **Why \<move\>?** / **Explain \<move\>**, **Compare \<ghost\> vs \<topRec\>** (keeping your ghost stone on the board), **Why pass now?**, and **Why did you play \<move\>?** — and grounds freeform questions like *"What if E6 -> D6 -> F5?"* in verified KataGo continuations and plain-language contrasts, with zero extra engine or LLM calls on ordinary turns.
- **Turn Timeline** lets you revisit earlier positions and commentary.
- **Undo** gives you another chance when an inspired sacrifice turns out to be a mistake.

Want to work things out yourself? Turn off **Recommend**.

During ordinary unassisted play (and mid-game **Review Game** requests while the match is still in progress), coaching prompts distill verified tactical/conceptual facts and instruct the mentor to focus on concepts, threats and shape while omitting suggested empty-intersection coordinates and engine continuations. Full coordinate reviews unlock once scoring or finished.

The app records recommendation exposure for each turn, including whether hints were displayed and whether a played move matched a shown suggestion. The Chronicle uses this record to distinguish assisted play from moves you found on your own.

### Make yourself comfortable

The crystal-glass board and stones stay crisp on desktop, tablet and phone. Move the 3D camera, switch to Top-Down, or use **2D Clarity** when you want a simpler view.

Preview a stone before placing it. On smaller screens, use the directional controls to adjust the selected intersection before confirming.

The chat box grows as you type a longer question and shrinks back when you click or tap away.

Choose **Xianxia** for cultivation humor or **Classic** for a quieter game. Select full commentary or **Short & Witty** remarks.

**Spoiler Mode is off by default.** Novel-inspired characters draw on surface personality, humor and timeless archetypes. Optional reminiscence is available through a single setting.

---

## Chronicle & Comprehension Journal

With [SQLite enabled](#local-storage), open **Sanctuary Hall → Chronicle & Journal** or choose **Insights** beside a game in the **Saved Games Ledger**. In Classic, look for **Study Insights & Journal**.

**Your Path** (**At a Glance** in Classic) opens with a quick snapshot and three cards. **What You've Discovered** brings back ideas you've picked up. **Your Latest Game** celebrates the highlights and lets you revisit your own post-game words. **One Idea for Your Next Game** gives you something to try when you feel like playing again.

### Revisit a game

**Game Reviews** queues a review in the background after scoring and catches up at startup. It prepares a compact coaching digest and, when available, a mentor summary. Follow a move link to replay the exact position on the board.

Still wondering whether that sacrifice was inspired? Use **Ask** after the game. **Post-Game Reflections** folds the conversation into the review automatically, without counting the same concept twice.

### See what sticks

**Comprehension & Progress** uses a **10-Concept Go Rubric** to track tendencies across games. It separates unassisted play (board recommendations off) from assisted play, checks whether ideas carry over against opponents of different ranks and spots shapes in the stones whether the move scored well or poorly.

Request a **Longitudinal Progress Review** to see what's changing over time, or try **Reflection Exercises** to see if you recognize an idea in a different corner. Exercises draw on positions from your games, rotations and reflections of the board, and a collection of 12 fresh positions. Both are optional and run only when you ask.

No streaks, compulsory lessons or rank targets. No XP or deadlines, either. If you enjoy playing 9×9, there's no reason to move on until you want to.

### Decide what to remember

**Fellow Daoists** (**Study Partners** in Classic) keeps shared memories and relationship milestones for each character. Each prose style (Xianxia or Classic) and each Spoiler Mode setting (off or on) has its own history, so banter, quotes and spoilers stay in their original setting.

Look under **Played Together** to find familiar faces. A label tells you when you met in the other style. Filter memories by **All**, **Active** or **Suppressed**, edit, suppress or delete individual memories, or turn memory off for a character.

**My Journal** is yours to keep or ignore. Your entries come first, above collapsible drafts suggested by the AI after completed games. Search your notes, filter by concept, edit notes and tags in place or follow a link back to the move. When Classic shows an adapted version of a note, that version is read-only to protect your original wording.

### Who remembers what?

- **Guided Cultivation (Tutor)** can draw on your tendencies, concept comprehension, earlier exchanges with your mentor and confirmed journal entries.
- **Daoist Duel** draws only on shared memories and games with your current opponent.
- **Pass & Play (2P)** keeps the match self-contained. Your friend doesn't need a briefing on your habits.

---

## Your games, your data

Dao of Go stores games, moves, dialogue, engine assessments and recommendation exposure locally.

### Local storage

The default installation uses atomic JSON files under `data/games/`.

Set `DAO_OF_GO_STORAGE=sqlite` in `.env.local` to enable the full local Chronicle, background reviews, FTS5 full-text retrieval, character memories and your journal.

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

### What your AI provider can see

Your chosen provider can receive the current game and conversation to generate replies. **Sharing private history, post-game reflections and journal notes with external providers is off by default.** This includes `codex`, `agy`, the OpenAI and Anthropic APIs and Ollama outside the loopback interface. Local Ollama on loopback can use this context on your machine.

To opt in to external sharing, add `DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM=true` to `.env.local`.

If you switch providers mid-game, earlier replies from local Ollama may still contain private details in the conversation sent to the new provider.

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

With `DAO_OF_GO_BACKUP_AUTO=true`, the application schedules backups after game finalization and journal updates. It checks for pending changes at startup and when creating a game.

**Privacy matters.** Backup snapshots are unencrypted and can contain your complete game history and conversations. Git LFS is recommended. Ordinary Git storage may be used when LFS is unavailable.

Always verify that your destination repository is private. Never use this public source repository as a backup destination.

---

## Documentation

| Document | What's inside |
| --- | --- |
| [Install with an AI agent](INSTALL_WITH_AGENT.md) | Copy-paste prompts, zero-sudo GPU/KataGo installation, private Tailscale setup and troubleshooting for CLI/IDE agents |
| [Requirements](docs/requirements.md) | Product goals, requirements and scope |
| [Game overview](docs/game-overview.md) | Play modes, rules, turn loop and themes |
| [Technical design](docs/design-overview.md) | Rendering, Go engine, AI orchestration and deployment |
| [Enriched Analysis & KataGo broker](docs/enriched-analysis-broker.md) | Why a bounded server-mediated broker beats MCP/CLI tools, with Mermaid diagrams, disclosure guards, retrospective intent and enrichment hooks |
| [Architecture & evaluation reports](docs/reports/README.md) | Empirical reviews, GPU/CPU audits and multi-model architecture evaluations |
| [Backend services](docs/backend-services.md) | `GameService`, HTTP and SSE contracts, turn processing, scoring and backup orchestration |
| [SQLite schema](docs/sqlite-schema.md) | Relational `v2` ER diagram, `STRICT` tables, PRAGMAs, indexes, serialization and integrity checks |
| [Historical intelligence](docs/historical-intelligence-design.md) | Post-game review, memory, retrieval and recovery architecture |
| [Mentor validation](docs/mentor-validation.md) | Live 5-model mentor validation methodology, trust verdict and empirical benchmarks |
| [Go stack analysis](docs/m1-1-go-stack-analysis.md) | Rules libraries, engine selection and technical trade-offs |
| [Fellow Daoists](docs/fellow-daoists-roster.md) | Character roster and spoiler-safety design |
| [Roster package](fellow-daoists/README.md) | Runtime character definitions |
| [Glass board prototype](spikes/m1-3-3d-glass/README.md) | Rendering and interaction experiments |
| [Issues tracker](trackers/issues.md) | Research and feature issue history |
| [Status](trackers/status.md) · [Tasks](trackers/tasks.md) · [Handoff](trackers/prompt.md) | Development progress and next steps |

### Chronicle implementation and verification

All five core Chronicle features shipped, passed verification, and their issues are closed.

| Feature | Implementation |
| --- | --- |
| [#1 Mentor explanations and alternative moves](https://github.com/gvbgduh/dao-of-go/issues/1) | Engine-grounded coaching · [5-model validation](docs/mentor-validation.md) |
| [#2 Comprehension and progress](https://github.com/gvbgduh/dao-of-go/issues/2) | Independent learning and transfer across ranks |
| [#3 Game reviews and retrieval](https://github.com/gvbgduh/dao-of-go/issues/3) | Background reviews and context tailored to each mode |
| [#4 Fellow Daoists](https://github.com/gvbgduh/dao-of-go/issues/4) | Shared memories and relationship milestones |
| [#5 Comprehension journal](https://github.com/gvbgduh/dao-of-go/issues/5) | Player notes, suggested drafts and board replay |

## Contributing

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md), mirrored in [CLAUDE.md](CLAUDE.md). Check the trackers before starting work.

The project uses Node.js, TypeScript, React, Vite, Tailwind CSS, Three.js and React Three Fiber.

For a development installation without the optional engine download:

```sh
./install.sh --skip-katago --yes
npm test
npm run doctor
```

`npm run validate:mentor` runs offline by default. Pass `--provider` to evaluate a live provider. `npm run benchmark:intelligence` benchmarks historical retrieval.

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
