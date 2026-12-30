<p align="center">
  <img src="assets/icons/icon-512.png" alt="Dao of Go crystal-glass app icon" width="108" />
</p>

# Dao of Go

<p align="center">
  <a href="https://gvbgduh.github.io/dao-of-go/"><b>Live Showcase &amp; Demo Video</b></a> ·
  <a href="https://gvbgduh.github.io/dao-of-go/guide/"><b>Player Guide</b></a> ·
  <a href="https://gvbgduh.github.io/dao-of-go/tutorials/"><b>Interactive Walkthroughs</b></a>
</p>

Learn Go (Weiqi / Baduk), explore a 3D crystal-glass board, and question an adaptive AI tutor backed by KataGo Human-SL and personalized game reviews.

Dao of Go is a local-first Go application pairing a deterministic rules engine with KataGo + Human-SL sparring (`20k–9d`), interactive Enriched Analysis (`Why`, `Compare`, `Recommend OFF`), and SQLite-backed personalized game reviews — available in both grounded **Classic** coaching and playful **Xianxia** cultivation prose.

Play a quick 9×9 game over coffee, spend an evening on a full-sized board, or hand your phone to a friend and settle an argument about who actually understands liberties.

You don't need to know Go to get started. You don't need to become good at it on a schedule, either.

## Getting started

Clone the repository with Git and run the installer from its root. On WSL2 use the Linux filesystem. Choose the command for your host.

```sh
# Linux, WSL2 or macOS
./install.sh --with-katago
```

```powershell
# Windows x64
.\install.ps1 -WithKataGo
```

For a smaller Offline Demo install, substitute `--skip-katago` or `-SkipKataGo`. Setup installs dependencies and builds the server and web client. You can add the engine later with `npm run setup:katago`.

The installers prefer stable Node.js **26.13.1 or newer** with npm from your system or version manager. Otherwise they reuse or install portable Node 26 under `data/node/` without sudo or administrator rights. Downloads are checked against SHA-256 before activation, with rollback protection for `data/node/current/`. If using portable Node, follow the [shell instructions](INSTALL_WITH_AGENT.md#activate-portable-node) before running npm in a new terminal.

```sh
npm run doctor
npm start
```

Open [Dao of Go](http://127.0.0.1:8788). See [agent-assisted setup and troubleshooting](INSTALL_WITH_AGENT.md) for verification and upgrades.

### Native engine support

Setup verifies model weights with SHA-256 at install time. The server reads `data/katago/install.json`.

| Host | KataGo installation and fallback |
| --- | --- |
| Linux or WSL2 x64 | Install curl and unzip. With a compatible NVIDIA driver, setup provisions CUDA 12.8 and cuDNN 9.8 runtime libraries under `data/katago/lib/` without sudo. CPU options are `eigenavx2` and `eigen`. |
| macOS arm64 or x64 | Setup uses Homebrew KataGo with Apple Metal GPU acceleration and verifies that the reported backend matches the requested backend. Install Homebrew first. |
| Windows x64 | Setup downloads the official KataGo ZIP. Auto mode tries `opencl` GPU, then CPU `eigenavx2` and `eigen`. Select `-Backend cuda` explicitly for CUDA. |

### Install with your AI coding agent

> Read INSTALL_WITH_AGENT.md, install Dao of Go for this host, then verify the build, SQLite and engine status. Preserve existing configuration and keep access local.

### Choose your AI

**Offline Demo** works without an account, API key or external engine.

For engine-powered play, choose **KataGo Standard** or **KataGo + Human-SL**. Human-SL provides human-like opponents at different playing strengths. Default search budgets are **`120` visits on CPU** and **`400` visits on GPU** (override anytime via `KATAGO_MAX_VISITS` in `.env.local`).

For generated dialogue and coaching, sign into a supported local CLI such as `codex` or `agy`, use Ollama, or configure an OpenAI or Anthropic API key in `.env.local`. The `claude` and `kimi` harnesses are disabled.

The Go rules engine keeps track of the board. KataGo assesses positions and selects moves. Your language model gives the characters their voices.

You can change those choices independently. For supported models in `codex` and `agy`, the grouped **Reasoning Level** picker lets you choose how much thought goes into a reply.

### Play from anywhere with Tailscale

Dao of Go and Tailscale are a match made in heaven. Run KataGo (GPU or CPU) and your local AI providers on one machine, then pick up the same game from your phone, tablet, second laptop or another PC anywhere on your private tailnet.

Your desktop does the thinking. Your phone gets the credit.

Tailscale's [Personal plan is free](https://tailscale.com/pricing). [Install Tailscale](https://tailscale.com/download) on your devices and sign into the same tailnet.

1. Start Dao of Go on the host machine with `npm start`.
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
  <img src="docs/screenshots/desktop-match-19x19.png" alt="Desktop 19 by 19 Focused Sparring match on the Starry Sky backdrop with chamfered crystal bezel, translucent stones and Turn Timeline" width="960" />
  <br />
  <sub><b>Desktop · 19×19 Crystal-Glass Board</b> · Chamfered glass bezel, translucent crystal stones, opponent presence and full-game Turn Timeline.</sub>
</p>

### Chronicle & Personalized Game Reviews

<table align="center">
  <tr>
    <td align="center" valign="top" width="66%">
      <img src="docs/screenshots/desktop-chronicle-your-path.png" alt="Study Insights & Journal showing What You've Discovered, Moments to Celebrate, Decisions to Revisit and longitudinal comprehension notes" width="620" />
      <br />
      <sub><b>Chronicle &amp; Study Insights</b><br />Patterns spotted, moments to celebrate, decisions to revisit and journal board replays.</sub>
    </td>
    <td align="center" valign="top" width="34%">
      <img src="docs/screenshots/iphone-match-9x9.png" alt="Mobile 9 by 9 Guided Tutor with 7-tier recommendation rings, coach reply and one-hand placement controls" width="260" />
      <br />
      <sub><b>Mobile · 9×9 Guided Tutor</b><br />Seven-tier recommendation rings, coach dialogue and touch-friendly controls.</sub>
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

A settled closing pass can earn **Pass ★**. Leave agreed dead stones in place and confirm them during scoring. Under AGA rules White must pass last.

### Learn at your own pace

- **Liberties** shows where groups can breathe and helps you spot stones in danger.
- **Recommend** displays 3, 5, 7 or 9 candidate moves using seven point-loss tiers from **Gold to Dark Red** shared across board rings, chat quality tags and the `ⓘ` board-size legend (with exact lower-exclusive point-loss ranges for `9×9`, `13×13` and `19×19`). Exceptional played moves can earn a separate glowing **Platinum `Brilliant`** badge.
- **Ask** lets you question your mentor without committing a move.
- **Quick-study & Enriched Analysis:** During live Guided Tutor or 2P Local play, **More ▾** exposes **Why \<move\>?** / **Explain \<move\>**, **Compare \<ghost\> vs \<topRec\>** (keeping your ghost stone on the board), **Why pass now?** (when `PASS` is top-recommended and no legal ghost stone is selected), and **Why did you play \<move\>?** With **Enriched Analysis** enabled *(on by default for new and existing games; toggle anytime in Settings)*, the server runs a bounded KataGo counterfactual broker to ground those prompts and freeform questions like *"What if E6 -> D6 -> F5?"* in verified continuations and plain-language contrasts, with zero extra engine or LLM calls on ordinary turns.
- **Turn Timeline** lets you revisit earlier positions and commentary.
- **Undo** gives you another chance when an inspired sacrifice turns out to be a mistake.

Want to work things out yourself? Turn off **Recommend**.

During ordinary unassisted play (and mid-game **Review Game** requests while the match is still in progress), coaching prompts distill verified tactical/conceptual facts and instruct the mentor to focus on concepts, threats and shape while omitting suggested empty-intersection coordinates and engine continuations. Full coordinate reviews unlock once scoring or finished.

The app records recommendation exposure for each turn, including whether hints were displayed and whether a played move matched a shown suggestion. The Chronicle uses this record to distinguish assisted play from moves you found on your own.

### Make yourself comfortable

**D8 (Spoiler Mode toggle)** is off by default. Enable it in Settings only if you want lore callbacks.

The crystal-glass board and stones stay crisp on desktop, tablet and phone. Move the 3D camera, switch to Top-Down, or use **2D Clarity** when you want a simpler view.

Preview a stone before placing it. On smaller screens, use the directional controls to adjust the selected intersection before confirming.

The chat box grows as you type a longer question and shrinks back when you click or tap away.

Choose **Xianxia** for cultivation humor or **Classic** for a quieter game. Select full commentary or **Short & Witty** remarks.

**Spoiler Mode is off by default.** Novel-inspired characters draw on surface personality, humor and timeless archetypes. Optional reminiscence is available through a single setting.

---

## Chronicle & Comprehension Journal

Open **Sanctuary Hall → Chronicle & Journal** or choose **Insights** beside a game in the **Saved Games Ledger**. In Classic, look for **Study Insights & Journal**.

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

The sole game store is `SqliteGameRepository` (`node:sqlite`, `SQLITE_SCHEMA_VERSION = 2`). It opens `data/dao-of-go.sqlite` by default. Individual games can still be exported as `.sgf`. Chronicle, journal and background reviews use the same database. Run `npm run db:check` after the first server start to verify integrity.

### Configuration

All twelve settings are optional. Use [.env.example](.env.example) as a reference for local overrides in `.env.local`. Restart after changes.

| Setting | Default or effect |
| --- | --- |
| `HOST`, `PORT` | Loopback on `127.0.0.1:8788` |
| `DAO_OF_GO_STATIC_DIR` | `npm start` serves `apps/web/dist` by default |
| `DAO_OF_GO_SQLITE_PATH` | Database file, default `data/dao-of-go.sqlite` |
| `KATAGO_MAX_VISITS` | Positive integer override for the engine budget |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | `http://127.0.0.1:11434` and `qwen2.5:14b` |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Optional credentials for the respective HTTP providers |
| `TAILSCALE_ALLOWED_USERS` | Comma-separated login allowlist, unset by default |
| `DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM` | External history sharing defaults to false |
| `DAO_OF_GO_BACKUP_REPO` | A dedicated private remote enables both manual and automatic SQLite Git backups |

### What your AI provider can see

Your chosen provider can receive the current game and conversation to generate replies. **Sharing private history, post-game reflections and journal notes with external providers is off by default.** This includes `codex`, `agy`, the OpenAI and Anthropic APIs and Ollama outside the loopback interface. Local Ollama on loopback can use this context on your machine.

To opt in to external sharing, add `DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM=true` to `.env.local`.

If you switch providers mid-game, earlier replies from local Ollama may still contain private details in the conversation sent to the new provider.

### Optional private backup

You can back up the database to a separate private GitHub repository.

**Backup is disabled by default.** You can use the entire application without configuring a backup remote.

To enable it, create a dedicated private repository, confirm its visibility, configure Git authentication and install Git LFS.

Add the following to `.env.local`, replacing the example repository with your own:

```dotenv
DAO_OF_GO_BACKUP_REPO=https://github.com/YOUR_USERNAME/YOUR_PRIVATE_BACKUP_REPO.git
```

Run a manual backup and verify it:

```sh
npm run backup
npm run backup:verify
```

The backup service creates a consistent SQLite snapshot, checks database integrity and records a SHA-256 checksum. Verification clones the backup and validates the recovered snapshot against its manifest in temporary storage without replacing your active database.

With the remote configured, the application schedules backups after game finalization and journal updates. It checks for pending changes at startup and when creating a game.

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
| [#1 (Mentor explanations and alternative moves)](https://github.com/gvbgduh/dao-of-go/issues/1) | Engine-grounded coaching · [5-model validation](docs/mentor-validation.md) |
| [#2 (Comprehension and progress)](https://github.com/gvbgduh/dao-of-go/issues/2) | Independent learning and transfer across ranks |
| [#3 (Game reviews and retrieval)](https://github.com/gvbgduh/dao-of-go/issues/3) | Background reviews and context tailored to each mode |
| [#4 (Fellow Daoists)](https://github.com/gvbgduh/dao-of-go/issues/4) | Shared memories and relationship milestones |
| [#5 (Comprehension journal)](https://github.com/gvbgduh/dao-of-go/issues/5) | Player notes, suggested drafts and board replay |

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
