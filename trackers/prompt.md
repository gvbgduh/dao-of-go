# Current Handoff

## Status

**`M0 (Foundation & design)` is complete**, the name **Dao of Go** (`dao-of-go`) is locked, and **`M1 (Validation & architecture spikes)` is underway**:
- Repository initialized in WSL (`/home/gvbgduh/dao-of-go`) and pushed to public GitHub (`https://github.com/gvbgduh/dao-of-go`).
- Governance updated in [AGENTS.md](../AGENTS.md) and byte-identical [CLAUDE.md](../CLAUDE.md): enforces `docs/` vs. `trackers/` separation, the **Task & Decision ID Disclosure Rule**, **Spoiler Mode = OFF by default** (opt-in Settings toggle), and updated model roles (**Neon**, **Hydrogen**, **Sol 6.2** checker, **Astra 6.2** design/visuals, selective **Carbon**, critical **Opus 5.5** without blind agreement, **no Fable**).
- **`M1-1 (Go rules & assessor analysis)` draft completed:** [docs/m1-1-go-stack-analysis.md](../docs/m1-1-go-stack-analysis.md) compares `@sabaki/go-board` + `@sabaki/sgf` vs. `online-go/goban` vs. `tenuki`, evaluates KataGo (`-cuda` on verified WSL **RTX 4070** + `-eigen` CPU for GPU-less users) vs. GNU Go/Pachi/Rules-Only fallback, and locks **Node.js `v22.23.1` + TypeScript** over Deno (`D7 (Backend runtime: Node vs Deno)`).

## Best Next Step

1. **Review & Lock `M1-1 (Go rules & assessor analysis)` + `M1-5 (Cross-model design review)`:**
   - Have **Carbon**, **Opus 5.5** (critically evaluated—do not blindly accept objections), **Sol 6.2**, and **Astra 6.2** review [docs/m1-1-go-stack-analysis.md](../docs/m1-1-go-stack-analysis.md) and [docs/design-overview.md](../docs/design-overview.md).
   - Log review resolutions in [trackers/status.md](./status.md) and lock `D2 (Go rules & assessor choice)` and `D7 (Backend runtime: Node vs Deno)`.
2. **Run `M1-2 (CLI harnesses & context strategy)`:**
   - Probe non-interactive invocation, JSON schema output, thinking-level flags, and `--resume` behavior across **`claude`**, **`codex`**, **`agy`**, **`kimi` CLI**, and optional **`pi`**, plus design the open-harness registry.
   - Settle `D3 (AI session vs context replay)` (Stateless Canonical Replay baseline vs. optional Native Stateful CLI Sessions).
3. **Run `M1-3 (3D glass & camera-flip prototype)`:**
   - Build a quick Three.js R3F validation spike for the glossy black/white glass board & stones, starry void backdrop, **1-tap Top-Down Surface flip + Auto-Flip-Back**, and touch ghost-stone confirmation across Desktop, iPad, and iPhone Max (with **Astra 6.2** visual review).
4. **Run `M1-4 (Curated Xianxia roster)`:**
   - Expand the curated Xianxia character roster with default spoiler-free bios and opt-in post-read Spoiler Mode reminiscence packs.

## Non-Negotiable Watch-Outs

- **Task & Decision ID Disclosure Rule:** NEVER emit bare IDs like `M1-1` or `D2` in prose, headings, commit messages, or replies—always include a short parenthetical disclosure like `M1-1 (Go rules & assessor analysis)`.
- **Model Governance:** Use **Sol 6.2** as implementation checker, **Astra 6.2** for design/architecture/visuals review when reasonable, **Carbon** selectively as oracle, **Opus 5.5** critically on both design and implementation (never blindly agree), **Neon** as orchestrator/implementer, **Hydrogen** for bulk underlying work, and **never use Fable**.
- **Spoiler Mode OFF by Default:** Keep all repository docs, default personas, and default prompts 100% spoiler-free for *Beyond the Timescape* and other novels; gate reminiscence lore strictly behind Settings (`D8 (Spoiler Mode toggle)`).
- **Docs vs. Trackers Separation:** Keep durable specs in `docs/` and living trackers in `trackers/` per [AGENTS.md](../AGENTS.md).
- **Public Repo Privacy:** Never commit personal game logs, chat records, CLI credentials, or `.env` files. Keep all runtime persistence under `.gitignore`d `data/`.
- **Sync Invariant:** Keep `AGENTS.md` and `CLAUDE.md` byte-for-byte identical (`cmp -s AGENTS.md CLAUDE.md`), and update `trackers/tasks.md`, `trackers/status.md`, and `trackers/prompt.md` at the end of every task/session.
- **Board Sizes Everywhere:** All 3 flows MUST support all 3 official Go sizes (`9×9`, `13×13`, `19×19`) from Day 1.
- **Tailscale Safety:** Existing mappings on `darksteel.tailee1762.ts.net` (`:8443`, `:8444`, `:8787`, `:9119`) belong to Adrian, David, and the agent runtime—never touch them. Reserve `:8445` for `dao-of-go` in `M6 (Tailscale & OSS launch)`.
