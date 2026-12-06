# Current Handoff

## Status

**Milestone 0 (`M0`) is complete.** The repository is initialized in WSL at `/home/gvbgduh/dao-of-go` and pushed to the public GitHub repository `https://github.com/gvbgduh/dao-of-go`.

Established foundation:
- Governance & multi-model workflow rules in [AGENTS.md](../AGENTS.md) and byte-identical [CLAUDE.md](../CLAUDE.md)
- Public-repo hygiene (`.gitignore` excluding `data/`, `*.sqlite*`, `*.db`, `*.sgf`, `.env*`, plus MIT `LICENSE`)
- Strictly separated durable docs under `docs/` ([requirements.md](../docs/requirements.md), [game-overview.md](../docs/game-overview.md), [design-overview.md](../docs/design-overview.md)) and living trackers under `trackers/` ([status.md](./status.md), [tasks.md](./tasks.md), [prompt.md](./prompt.md))

## Best Next Step

Begin **Milestone 1 (`M1`) — Research & Technical Validation Spikes** before writing full application code:

1. **Spike `M1-1` (Go Rules + Position Assessor):**
   - Inspect and benchmark open-source JS/TS Go rules packages (`@sabaki/go-board`, `@sabaki/sgf`, `@sabaki/deadstones`, `tenuki`) and local WSL assessors (`katago`, `gnugo`, `pachi`) across `9×9`, `13×13`, and `19×19`.
   - Confirm install footprint, latency, and finalize the `TurnAssessment` payload in [docs/design-overview.md](../docs/design-overview.md).
2. **Spike `M1-2` (CLI-First AI Adapters & Context Strategy):**
   - Probe locally installed CLIs (`codex`, `claude`, plus `gemini` / `kimi` availability in WSL) for non-interactive structured JSON execution, thinking-level flags, and session behavior.
   - Benchmark **Stateless Canonical Replay** (recommended universal baseline supporting mid-game model switching) vs. **Native Stateful CLI Sessions**, and lock the decision in [trackers/status.md](./status.md).
3. **Spike `M1-3` (3D Glass Board & Camera Flip Prototype):**
   - Build a quick Three.js / React Three Fiber validation prototype testing glossy black/white glass board & stones, starry void backdrop, **1-tap Top-Down Surface flip + Auto-Flip-Back**, and touch ghost-stone placement across Desktop, iPad, and iPhone Max viewports.
4. **Spike `M1-4` & `M1-5` (Roster Curation + Cross-Model Review):**
   - Expand the curated Xianxia character roster (including strictly spoiler-free novel-inspired archetypes) and run independent design reviews via **Carbon**, **Opus 5.5**, and **GPT** (`codex`) before scaffolding M2.
   - Confirm whether to keep `dao-of-go` or rename the repository after any external naming brainstorm.

## Non-Negotiable Watch-Outs

- **Docs vs. Trackers Separation:** Keep durable architecture/requirements/game specs in `docs/` and living status/tasks/handoffs in `trackers/` per [AGENTS.md](../AGENTS.md).
- **Zero Spoilers:** Never include plot spoilers for *Beyond the Timescape* (Master Seventh) or any other cultivation novels in docs, prompts, or character profiles.
- **Public Repo Privacy:** Never commit personal game logs, chat records, CLI credentials, or `.env` files. Keep all runtime persistence under `.gitignore`d `data/`.
- **Doc Sync Invariants:**
  - `AGENTS.md` and `CLAUDE.md` must stay **byte-for-byte identical** (`cmp -s AGENTS.md CLAUDE.md`).
  - Update `trackers/tasks.md`, `trackers/status.md`, and this `trackers/prompt.md` at the end of every task/session.
- **Board Sizes Everywhere:** All 3 flows MUST support all 3 official Go sizes (`9×9`, `13×13`, `19×19`) from Day 1.
- **Tailscale Safety:** Existing mappings on `darksteel.tailee1762.ts.net` (`:8443`, `:8444`, `:8787`, `:9119`) belong to Adrian, David, and the agent runtime—never touch them. Reserve `:8445` for `dao-of-go` in Milestone 6.
