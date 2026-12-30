# Contributing to Dao of Go

Use Git and a [supported native host](README.md#native-engine-support). Prefer stable Node.js 26.13.1+ with npm. The installers can bootstrap portable Node 26 without elevated privileges.

## Build and run locally

Run `./install.sh` or Windows `.\install.ps1`. See [agent setup](INSTALL_WITH_AGENT.md) for portable shell activation and updates. With a supported runtime already active, the manual build is:

```sh
npm ci
npm run build
npm --workspace=@dao-of-go/web run build
npm run doctor
npm run test:smoke
npm test -- apps/server/test
```

Use `npm start` to serve the built UI and API together (default `http://127.0.0.1:8788`, serving `apps/web/dist`). For development hot-reload, run `npm run dev:server` and `npm run dev:web` in separate terminals. Setting `DAO_OF_GO_STATIC_DIR=apps/web/dist` in `.env.local` also serves both together when launching `node apps/server/dist/index.js` directly. The server binds to loopback and uses port `8788` by default. An available `5179` can also serve the combined app.

For `M6-1 (Tailscale Serve deployment)`, point Tailscale Serve at the loopback listener on its own backend port. Use HTTPS port `:8445` for `D6 (Tailscale endpoint)` and set `TAILSCALE_ALLOWED_USERS` to the permitted comma-separated login names. Preserve existing mappings on `:8443`, `:8444`, `:8787`, and `:9119`.

## Choose an engine and provider

Offline Demo works immediately with deterministic Go rules and requires no models, CLI logins, or API keys. To enable KataGo + Human-SL, run `./install.sh --with-katago` (Windows `.\install.ps1 -WithKataGo`, or `npm run setup:katago`). On Linux/WSL2 x64 hosts with an NVIDIA GPU (`nvidia-smi` / `/usr/lib/wsl/lib/nvidia-smi` + `libcuda.so.1`), the installer automatically provisions SHA256-verified CUDA 12.8 + cuDNN 9.8.0 runtime libraries into `data/katago/lib/` with zero `sudo`, extracts the AppImage for `ldd` verification, runs a dual-net Human-SL smoke test + warm benchmark, and falls back to CPU `eigenavx2` if GPU setup fails (a fresh successful CUDA install does not install a separate CPU binary). Existing CPU installs can upgrade cleanly via `./install.sh --upgrade-gpu` or `npm run setup:katago -- --upgrade-gpu`, reusing verified weights and preserving the existing CPU binary as automatic startup fallback. Default server search budgets are `120` visits on CPU and `400` visits on GPU (override via `KATAGO_MAX_VISITS` in `.env.local`). Use `npm run setup:katago -- --help` for backend, install directory, and reinstall options. The server reads `data/katago/install.json`. For agent-assisted onboarding, see [INSTALL_WITH_AGENT.md](INSTALL_WITH_AGENT.md).

CLI providers require a local installation and an authenticated account. A CLI must pass the isolation probe for its binary and model before it can receive game prompts. Keep prompts on stdin, run in an empty temporary working directory with a minimal environment, and disable tools and shell or filesystem access through the harness's verified flags. When verification fails, the provider stays disabled. Startup probes installed, verified harnesses in the background and caches results under `data/` for up to 24 hours. Startup excludes `claude`, `kimi` and `pi`.

## Storage and privacy

The sole game store is `SqliteGameRepository` (`node:sqlite`, `SQLITE_SCHEMA_VERSION = 2`). It opens `data/dao-of-go.sqlite` by default. Individual games can still be exported as `.sgf`. Run `npm run db:check` after first startup. Setting `DAO_OF_GO_BACKUP_REPO` enables manual and automatic backups together. Only use a verified private destination. See [configuration](README.md#configuration).

## Repository rules

- Keep `AGENTS.md` and `CLAUDE.md` byte-for-byte identical. Verify with `cmp -s AGENTS.md CLAUDE.md`.
- Follow the **Task & Decision ID Disclosure Rule**. Pair each ID with a short parenthetical title, such as `M6-3 (OSS contributor onboarding)` or `D8 (Spoiler Mode toggle)`. A dedicated table ID cell may use a bare ID when the adjacent cell gives its title.
- Keep game data, logs, SGF exports, credentials, and `.env.local` out of commits. Keep the default experience spoiler-free.
- Use feature branches (`feat/...`, `fix/...`, `ci/...`, `docs/...`) and Pull Requests targeting `main` — never push directly to `main`. Every Pull Request and push to `main` runs `.github/workflows/ci.yml` (`build-and-test`, `native-install-smoke` across `ubuntu-latest` / `macos-latest` / `windows-latest`, and `security-audit` with `npm audit --audit-level=moderate` and tracked-file privacy checks), with weekly Dependabot updates configured in `.github/dependabot.yml`.
