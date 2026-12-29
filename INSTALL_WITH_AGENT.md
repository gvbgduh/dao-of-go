# Install Dao of Go with a coding agent

> Install Dao of Go on this host. Preserve my existing settings, games and network mappings. Use the native installer, verify the database and engine, and report the local URL and any fallback. Leave remote access, external history sharing and backups off unless I request them.

## Prepare the checkout

Use an existing checkout if available. For a fresh install, run

```sh
git clone https://github.com/gvbgduh/dao-of-go.git
cd dao-of-go
```

On WSL2 keep the checkout on the Linux filesystem. Use Git and a stable system or version-manager Node.js 26.13.1+ with npm when available. Otherwise the installer can bootstrap portable Node 26 without sudo or administrator rights. Unix bootstrap needs curl, tar and a SHA-256 utility. The installers verify the archive checksum and binary before activating the version under `data/node/current/`, with rollback on activation failure.

## Choose a native installation

| Host | KataGo installation and fallback |
| --- | --- |
| Linux or WSL2 x64 | Install curl and unzip. With a compatible NVIDIA driver, setup provisions CUDA 12.8 and cuDNN 9.8 runtime libraries under `data/katago/lib/` without sudo. CPU options are `eigenavx2` and `eigen`. |
| macOS arm64 or x64 | Setup uses Homebrew KataGo with Apple Metal GPU acceleration and verifies that the reported backend matches the requested backend. Install Homebrew first. |
| Windows x64 | Setup downloads the official KataGo ZIP. Auto mode tries `opencl` GPU, then CPU `eigenavx2` and `eigen`. Select `-Backend cuda` explicitly for CUDA. |

Run one command from the repository root. Use the demo column to skip model downloads.

| Shell | KataGo + Human-SL | Offline Demo |
| --- | --- | --- |
| Linux, WSL2, macOS | `./install.sh --with-katago --yes` | `./install.sh --skip-katago --yes` |
| Windows PowerShell | `.\install.ps1 -WithKataGo -Yes` | `.\install.ps1 -SkipKataGo -Yes` |

With npm available, `npm run setup -- --with-katago --yes` also invokes setup. Setup creates `.env.local` from `.env.example` if absent, preserves existing settings, installs dependencies, compiles the workspaces and builds the web bundle. Engine setup verifies weights with SHA-256 at install time. Keep the default manifest at `data/katago/install.json`.

## Activate portable Node

If the installer used portable Node, prepend its directory in each new shell from the checkout root.

```sh
export PATH="$PWD/data/node/current/bin:$PATH"
```

```powershell
$env:PATH = "$PWD\data\node\current;$env:PATH"
```

## Verify the installation

```sh
node -v
npm run doctor
npm start
```

After the first startup creates the database, run `npm run db:check` in a second terminal with the same runtime and configuration.

Open [the app](http://127.0.0.1:8788) and [health](http://127.0.0.1:8788/api/health) using the configured host and port. Expect `ok: true`, `storage: "sqlite"` and `dbIntegrityOk: true`. A healthy server can still have `kataGoAvailable: false`. For an engine installation, check `kataGoAvailable`, `kataGoBackend` and `kataGoMaxVisits` against the setup result. Report the actual backend and any warnings without printing credentials or private history.

The sole game store is `SqliteGameRepository` (`node:sqlite`, `SQLITE_SCHEMA_VERSION = 2`). It opens `data/dao-of-go.sqlite` by default. Individual games can still be exported as `.sgf`. No storage selection is needed. See [the twelve settings](README.md#configuration) before changing `.env.local`. For optional [Tailscale access](README.md#play-from-anywhere-with-tailscale), preserve all existing mappings and use reserved HTTPS port 8445 on the shared WSL host. Keep the backend on loopback.

## Runtime updates

Server startup launches a non-blocking Node 26 freshness check. `npm run doctor` checks the same cache. After at least 24 hours the guard refreshes [the Node release index](https://nodejs.org/dist/index.json) and scans all newer stable Node 26 releases for `security: true`, including intermediate patches. Offline checks can reuse stale results. A warning never installs software.

- `npm run upgrade:node` refreshes the check. It upgrades a running portable runtime or an existing portable installation with a manifest. With only system Node it reports updates for your version manager.
- `npm run upgrade:node -- --portable` explicitly installs or updates portable Node. Add `--force` after `--portable` to reinstall the latest Node 26 even if current.
- Restart the server with the intended runtime and check `node -v` and `npm run doctor` again.

## Troubleshooting

- **Missing build outputs.** Run `npm run setup -- --skip-katago` to rebuild the application. The root TypeScript build alone does not bundle the UI.
- **Engine unavailable.** Check the manifest and driver diagnostics. Run `npm run setup:katago -- --help` for backend options or `npm run setup:katago -- --force` to reinstall. For an existing Linux CPU installation with a compatible NVIDIA GPU use `npm run setup:katago -- --upgrade-gpu`.
- **Provider unavailable.** Check local authentication and isolation for `codex` or `agy`. Windows probes direct `.exe` or `.com` files without a shell and uses `taskkill` for tree cleanup. The `claude` and `kimi` harnesses are disabled.
- **Backup requested.** Verify the destination is private before setting `DAO_OF_GO_BACKUP_REPO`. This enables manual and automatic backups together. Follow [backup verification](README.md#optional-private-backup). Snapshots are unencrypted.
