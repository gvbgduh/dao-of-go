# Install Dao of Go with an AI Coding Agent

This guide gives AI coding agents (`codex`, `claude`, `agy`, Cursor, and similar CLI/IDE harnesses) a safe, deterministic playbook to **install, verify, start, and troubleshoot** **Dao of Go** locally with zero `sudo` and automatic NVIDIA GPU detection.

It pairs with the human-readable instructions in [README.md](README.md) and the contributor guide in [CONTRIBUTING.md](CONTRIBUTING.md).

> [!NOTE]
> **Platform Status & No Docker Image:**
> - **Linux / WSL2 x64:** Full zero-`sudo` `./install.sh --with-katago --yes` support including automatic NVIDIA CUDA 12.8 + cuDNN 9.8.0 wheel provisioning. Model weights (`~150 MB`) are downloaded and SHA256-verified at install time into `.gitignore`d `data/katago/` (never committed in Git).
> - **macOS & native Windows:** Currently use `--skip-katago --yes` (Offline Demo) or WSL2 on Windows. Optional zero-`sudo` portable Node.js 26 bootstrap (with cached security freshness checks), native macOS (Homebrew Metal GPU), and native Windows support are tracked in [`#13 (Portable Node & native macOS/Windows)`](https://github.com/gvbgduh/dao-of-go/issues/13).
> - **Isolated agent environments:** No separate Docker image is maintained for now (containerizing breaks host CLI harness logins like `codex`/`agy`/`claude`). If running inside an isolated Linux sandbox/container, bind locally on `127.0.0.1:8788` (or a free `PORT`) and forward that port to the user's host browser.

---

## Copy-Paste Prompt for Your Agent

Paste this into your coding agent after opening an empty folder where you want the repository cloned:

```text
Install and start Dao of Go (https://github.com/gvbgduh/dao-of-go.git) locally for me by following INSTALL_WITH_AGENT.md in the repo.
Keep everything strictly local with zero sudo unless I approve it, keep the checkout on a Linux ext4 path if we are on WSL2 (never /mnt/c), run ./install.sh --with-katago --yes on Linux/WSL x64 (or --skip-katago --yes on macOS/CPU-only demo), check whether I want SQLite enabled for Chronicle/Journal before editing .env.local, verify with npm run doctor and /api/health, inspect the [KataGo] startup log line to confirm backend/GPU/maxVisits/throughput, diagnose and fix any setup issues you hit using INSTALL_WITH_AGENT.md, and share the local URL (forwarding port 8788 to my host browser if you run inside an isolated environment) and summary.
```

Already installed and hitting an issue? Paste:

```text
Help me debug my Dao of Go setup by following the Troubleshooting & Diagnostics Playbook in INSTALL_WITH_AGENT.md. Check npm run doctor, /api/health, the [KataGo] startup log line, and npm run db:check (if SQLite is enabled) without exposing secrets or deleting saved games.
```

---

## Agent Execution Playbook

Follow these steps in order. Do **not** run `sudo`, do **not** modify unrelated system services or ports, and do **not** store secrets or personal data in Git.

### 1. Preflight Environment Checks

1. **Operating system & filesystem:**
   - Supported: Linux x64, WSL2 x64, or macOS.
   - **WSL2 rule:** Confirm the target path is on the Linux filesystem (e.g., `~/dao-of-go`), **not** under `/mnt/c/...` (Windows-mounted NTFS breaks SQLite durability, slows builds, and slows KataGo I/O).
2. **Required tools:**
   - Verify `node -v` is **`>= 26.13.1`** and `npm` is available.
     - If Node is older or missing, ask the user before installing, or suggest `nvm install 26 && nvm use 26`.
   - Verify `git` is installed.
   - On Linux/WSL x64 with KataGo, verify `curl` and `unzip` are available (required for KataGo downloads and zero-sudo NVIDIA runtime wheel extraction).
3. **Optional GPU check (Linux/WSL x64):**
   - Check `nvidia-smi` (or `/usr/lib/wsl/lib/nvidia-smi` on WSL2) and `/usr/lib/wsl/lib/libcuda.so.1` (or `libcuda.so.1` in `ldconfig -p`).
   - Do **not** install system CUDA/cuDNN packages via `apt` or `sudo` — `./install.sh` provisions SHA256-verified CUDA 12.8 + cuDNN 9.8.0 shared libraries strictly inside `data/katago/lib/` and passes a process-scoped `LD_LIBRARY_PATH` only to KataGo.

### 2. Clone and Run the Seamless Installer

```sh
git clone https://github.com/gvbgduh/dao-of-go.git
cd dao-of-go
```

Choose the right non-interactive command:

- **Linux / WSL2 x64 (recommended — KataGo + Human-SL with automatic GPU setup):**
  ```sh
  ./install.sh --with-katago --yes
  ```
  What this does automatically:
  - Copies `.env.example` to `.env.local` if missing (preserving any existing `.env.local`).
  - Installs locked npm dependencies (`npm ci`), builds all TypeScript workspaces, and builds `apps/web/dist`.
  - Detects an NVIDIA GPU (`nvidia-smi` / `/usr/lib/wsl/lib/nvidia-smi` + `libcuda.so.1`), downloads SHA256-verified CUDA 12.8 + cuDNN 9.8.0 PyPI runtime wheels into `data/katago/lib/` (skipping anything already present in `ldconfig` or verified cache), extracts the KataGo `v1.18.1` AppImage, verifies zero missing libraries via `ldd`, runs a real dual-net Human-SL smoke test + warm `9×9` benchmark, and falls back cleanly to CPU `eigenavx2` if GPU setup fails (a fresh successful CUDA install does not install a separate CPU binary).
  - **Existing CPU installs:** Re-running `./install.sh --upgrade-gpu --yes` upgrades an existing `eigenavx2`/`eigen` manifest to `cuda` while reusing verified neural-net weights and preserving the existing CPU binary as automatic startup fallback.

- **macOS, ARM64, or instant Offline Demo (no KataGo download):**
  ```sh
  ./install.sh --skip-katago --yes
  ```

### 3. Configure Storage and AI Providers (Ask User First)

Before modifying `.env.local` beyond defaults, confirm the user's preferences:

- **Storage (`DAO_OF_GO_STORAGE`):**
  - Default `json` stores games atomically under `data/games/` — sufficient for normal play.
  - Set `DAO_OF_GO_STORAGE=sqlite` (optionally `DAO_OF_GO_SQLITE_PATH=data/dao-of-go.sqlite`) to enable the full **Chronicle & Comprehension Journal** (background reviews, FTS5 search, Fellow Daoist memories, and journal notes).
- **AI dialogue provider:**
  - **Offline Demo** works immediately with zero accounts or keys.
  - **Local CLI harnesses** (`codex`, `agy`, or opt-in `claude` via `DAO_OF_GO_AUTO_PROBE_CLAUDE=true`): the user must sign in directly; the server runs fail-closed isolation probes on startup and exposes **Probe CLIs** in Settings.
  - **Ollama** (local loopback) or **BYOK API keys** (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`): let the user supply credentials privately inside `.env.local` — never print, log, or commit them.
- **Privacy defaults (do not weaken without explicit approval):**
  - Keep `DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM` unset/`false` unless the user explicitly opts in.
  - Keep `DAO_OF_GO_BACKUP_REPO` unset unless the user configures a separate **private** repository.
  - Never commit `.env.local`, `data/`, `*.sqlite*`, `*.db`, or `*.sgf`.
  - Keep **Spoiler Mode** OFF by default.

### 4. Verify Installation, Engine Backend, and Health

Run checks from the repository root:

```sh
npm run doctor
```

Confirm all required lines report `OK`, and verify `KataGo + Human-SL` shows `cuda · <GPU> · <VRAM> MiB` on GPU hosts (or `eigenavx2` on CPU hosts).

Start the server (in a background terminal or foreground session approved by the user):

```sh
npm start
```

Wait until the server prints both startup lines:

```text
[KataGo] backend=<cuda|eigenavx2|eigen|offline_demo> gpu="..." vram=... driver=... maxVisits=... warmThroughput="..." fallback="..."
dao-of-go server listening on http://127.0.0.1:8788
```

Verify the health endpoint (without changing the default port unless `8788` is already occupied):

```sh
curl -fsS http://127.0.0.1:8788/api/health
```

Confirm `"ok": true`. When KataGo is installed, expect `"kataGoAvailable": true` (with `"kataGoBackend": "cuda"` and default `"kataGoMaxVisits": 400` on GPU, or `"eigenavx2"` / `120` on CPU; override via `KATAGO_MAX_VISITS` in `.env.local`). For Offline Demo (`--skip-katago`), `"kataGoAvailable": false` is expected.

### 5. Report Back to the User

Give the user a concise summary containing:
- Checkout path and URL (`http://127.0.0.1:8788`)
- Node.js version and storage mode (`json` or `sqlite`)
- Exact `[KataGo]` line details (`backend`, `gpu`/`vram`, `maxVisits`, `warmThroughput`, and `fallback` reason if CPU was used)
- Which AI providers are ready (e.g., `Offline Demo`, `codex`, `agy`, `ollama`, BYOK) — remind them to click **Probe CLIs** in Settings after signing into a CLI harness
- Reminder that `npm test` runs the full offline regression suite anytime.

---

## Optional: Play from Other Devices with Tailscale (Free)

Run Dao of Go, KataGo and your local AI providers on one machine and play from your phone, tablet, second laptop or another PC over your private tailnet. Tailscale's [Personal plan is free](https://tailscale.com/pricing).

### Copy-Paste Prompt for Your Agent

```text
Help me set up private multi-device play for Dao of Go using Tailscale Serve. Follow the Tailscale section in INSTALL_WITH_AGENT.md. Check existing Serve mappings first, ask before changing anything, preserve all existing mappings, keep Dao of Go on loopback and never enable Funnel. Guide me through MagicDNS and HTTPS, ask whether I want an identity allowlist, verify the HTTPS health endpoint and give me the URL to open on my other devices.
```

### Agent Setup Playbook

1. **Check Tailscale and existing mappings.** Help the user [install Tailscale](https://tailscale.com/download) if needed and sign into the same tailnet on the host and their other devices. Before making any Serve changes, run:

   ```sh
   tailscale serve status
   ```

   **Never overwrite, remove or reset existing ports or mappings.** If Dao of Go already has a working mapping, reuse it. Otherwise, propose port `443` if available or an unused HTTPS port such as `8445`. Show the user the proposed mapping and **wait for confirmation before applying it**.

   **WSL2:** Tailscale usually runs on the Windows host. In that case, run all `tailscale serve` commands from Windows PowerShell or Windows Terminal using a PowerShell profile. Keep Dao of Go running inside WSL2.

2. **Verify the loopback server.** Keep `HOST=127.0.0.1` and use the configured `PORT` (default `8788`). If the server is already running, verify it instead of starting a second instance. Otherwise, start it from the repository root:

   ```sh
   HOST=127.0.0.1 PORT=8788 npm start
   ```

   Confirm `http://127.0.0.1:8788/api/health` returns `"ok": true` from the host running Tailscale. On WSL2 with Windows-hosted Tailscale, check this from PowerShell with `curl.exe -fsS http://127.0.0.1:8788/api/health`. If it fails, diagnose localhost forwarding before proceeding. Keep the server bound to loopback.

3. **Enable private HTTPS.** Guide the user through enabling MagicDNS and [HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) in their Tailscale admin settings. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) handles certificate provisioning and renewal automatically.

4. **Apply the approved mapping.** Recheck `tailscale serve status` immediately before making changes. If the proposed port is now occupied, stop and confirm a different free port with the user.

   For an available default HTTPS port (`443`):

   ```sh
   tailscale serve --bg http://127.0.0.1:8788
   ```

   If `443` is occupied and `8445` is available and approved:

   ```sh
   tailscale serve --bg --https=8445 http://127.0.0.1:8788
   ```

   Substitute the actual app `PORT` if different. Run only the command matching the approved mapping, then check `tailscale serve status` again to confirm existing mappings are intact.

   **Never use `tailscale funnel` for private play.** Funnel publishes the service to the public internet. Only consider it if the user explicitly requests public access.

5. **Offer an optional identity allowlist.** Ask whether the user wants to restrict access to specific Tailscale identities. With approval, add their Tailscale login to `.env.local` and restart Dao of Go:

   ```dotenv
   TAILSCALE_ALLOWED_USERS=you@example.com
   ```

   Replace the example with the user's actual Tailscale login. Keep `.env.local` private and out of Git.

   When the allowlist is set, every route except `/api/health` requires a verified `Tailscale-User-Login` header supplied by Serve that matches an allowed user. Direct browser requests to `http://127.0.0.1:8788` return `403` because they lack that header. This is expected. `/api/health` remains reachable for health checks.

   Keep the upstream server on loopback because it trusts the identity header supplied by Serve.

6. **Verify access and hand off the URL.** Use the actual HTTPS address printed by Serve. From a connected tailnet device, verify that the health endpoint returns `"ok": true`:

   ```text
   https://<your-machine>.<your-tailnet>.ts.net[:<port>]/api/health
   ```

   Omit the port for `443`. For the example alternate port, use `:8445`. Open the app's root URL as an allowed user and confirm Sanctuary Hall loads. A successful health check alone does not verify identity access.

   Share the working HTTPS URL with the user privately, confirm whether the allowlist is enabled and remind them to leave the host machine running. On iPhone or iPad, open the URL in Safari and choose **Share → Add to Home Screen**.

---

## Troubleshooting & Diagnostics Playbook

If the user asks you to debug an existing install, run these read-only checks first (never print `.env.local` contents, API keys, or personal game transcripts, and never delete `data/`):
1. `npm run doctor` — checks Node version (`>= 26.13.1`, matching [`.nvmrc`](.nvmrc)), `AGENTS.md === CLAUDE.md`, `.gitignore` hygiene, KataGo backend/`ldd` status, GPU availability, CLI binary presence, and build artifacts.
2. `curl -fsS http://127.0.0.1:8788/api/health` (or the user's configured `PORT`) — confirms `ok`, `nodeVersion`, `kataGoAvailable`, `kataGoBackend`, `kataGoMaxVisits`, `storage`, `dbIntegrityOk`, and `backupWarning`.
3. Inspect the server's `[KataGo]` startup log line (`backend`, `gpu`, `vram`, `driver`, `maxVisits`, `warmThroughput`, `fallback`).
4. If `DAO_OF_GO_STORAGE=sqlite` is enabled, run `npm run db:check` to confirm `ok: true` and `foreignKeyErrors: 0`.
5. Remember: if running inside an isolated Linux agent environment, verify the user's host browser has port forwarding to `127.0.0.1:8788` (or the chosen `PORT`).

| Symptom | Cause | Safe Fix |
| --- | --- | --- |
| `Node.js >= 26.13.1 is required` | Older system Node | Run `nvm install 26 && nvm use 26`, then re-run `./install.sh` |
| Slow I/O or SQLite errors on WSL2 | Checkout lives under `/mnt/c/` | Move/re-clone under Linux ext4 (e.g., `~/dao-of-go`) |
| `GPU Acceleration` shown as `OPTIONAL` in `npm run doctor` | Host has NVIDIA GPU, but KataGo uses CPU | Run `./install.sh --upgrade-gpu --yes` (zero sudo, keeps CPU fallback) |
| `[KataGo]` logs `fallback=...` with `eigenavx2` or `offline_demo` | Missing driver `libcuda.so.1`, low VRAM, or failed CUDA init | Check `nvidia-smi` (or `/usr/lib/wsl/lib/nvidia-smi`), confirm Windows/Linux NVIDIA driver is current, and retry `./install.sh --upgrade-gpu --yes` (`eigenavx2` startup fallback requires an existing CPU binary, e.g., from `--upgrade-gpu`; otherwise the server falls back to `offline_demo`) |
| `curl` or `unzip` not found | Missing minimal OS utility | Tell the user to install `curl` and `unzip` (e.g., via their OS package manager) |
| `codex` / `agy` shows `auth required` or `not installed` | CLI missing or unauthenticated | Play immediately on Offline Demo, or sign into the CLI and click **Probe CLIs** in Settings |
| Port `8788` already in use | Another local app holds `8788` | Do **not** kill unknown processes; ask the user for a free loopback `PORT` (e.g., `5179` or `8790`) in `.env.local` |
