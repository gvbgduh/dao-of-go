# Current Handoff

## Status

**`M0 (Foundation & design)` is complete**, **`M1-1 (Go rules & assessor analysis)` is locked**, and **`M1-3 (3D glass & camera-flip prototype)` is built & visually validated**:
- **3D Glass Spike (`spikes/m1-3-3d-glass/`):** Refined crystal-teal beveled glass board, piano-black core, Xianxia corner filigree, `InstancedMesh` reflective crystal stones, **3D Angle Switcher** (`Side 3/4` default, `Low Horizon`, `Front`, `Orbit`), upright 1-tap Top-Down flip remembering your last 3D angle, `1×`/`1.8×`/`2.6×` zoom, nudge arrows, & **2D Clarity** fallback. Re-verified across `1440×900` and `430×932` with 0 console errors & 0 overflow (`D4 (3D rendering stack)` validated). Starter ruleset locked to Chinese Area (`7.5` komi, PSK), with additional rulesets tracked in `M6-4 (Additional Go rulesets: AGA & Japanese)`.
- **Locked Engine & Rules (`M1-1 (Go rules & assessor analysis)`):** `@sabaki/go-board` + `@sabaki/sgf` (`packages/go-core`, Chinese area scoring v0) + first-class **`KataGo + Human-SL`** (`KataGo Standard`, `Offline Demo`; zero production GNU Go) + latest **Node.js `v26.13.1`+** (`D7 (Backend runtime: Node vs Deno)`) + **Max-Context-First** prompt packets.
- **Curated Roster Staging (`M1-4 (Curated Xianxia roster)`):** Initialized root `fellow-daoists/` workspace (`fellow-daoists/README.md`) and staged Draft 1 in `fellow-daoists/drafts/neon/` (`README.md`, `types.ts`, `roster.v1.json`) with strict `defaultSafe` vs. gated `reminiscencePack` separation (`D8 (Spoiler Mode toggle)`).

## Best Next Step

1. **`M1-4 (Curated Xianxia roster)`:** Both parallel drafts are staged. Read [the reconciliation log](./roster-reconciliation.md), compare `fellow-daoists/drafts/neon/` with `fellow-daoists/drafts/astra/`, resolve core/reserve and schema choices, and source-review the requested immortal ensemble. Then converge final runtime files into `fellow-daoists/` and factor durable roster docs into `docs/`.
2. **`M1-2 (CLI harnesses & context strategy)`:** Design & test sandboxed (`empty /tmp cwd`, tools/MCP/settings disabled) non-interactive JSON invocation across `claude`, `codex`, `agy`, `kimi`, and optional `pi`, verify `Max-Context-First` continuity, and finalize `D3 (AI session vs context replay)`.
3. **At PC (`M1-5 (Cross-model design review)` & `M2 (Core engine plumbing)`):**
   - Run targeted **`Sol 6.2`** and **`Astra 6.2`** mid/low-level reviews on the spike & engine/orchestrator design.
   - Upgrade WSL Node to `v26.13.1`+ and start `M2-1 (TypeScript monorepo scaffold)`.

## Non-Negotiable Watch-Outs

- **Commit Often:** Make small, focused, verified commits at each logical checkpoint and push cleanly ([AGENTS.md](../AGENTS.md)).
- **Latest Versions Policy:** Use latest stable dependencies (`Node v26.13.1+`, React 19, Vite 6, R3F v9, Drei v10, Three.js, TypeScript) and keep local WSL tooling updated.
- **Max-Context-First:** Keep full verbatim banter history + per-turn engine annotations + board transitions in LLM turns (no premature banter summarization).
- **Task & Decision ID Disclosure Rule:** NEVER emit bare IDs like `M1-1` or `D2` in prose, headings, commit messages, or replies—always include a short parenthetical disclosure like `M1-1 (Go rules & assessor analysis)`.
- **Model Governance:** **Sol 6.2** (implementation checker), **Astra 6.2** (design/architecture/visuals), **Carbon** (selective oracle), **Opus 5.5** (critical cross-family reviewer on both design & code—never blindly agree), **Neon** (orchestrator/implementer), **Hydrogen** (bulk work), **never use Fable**.
- **Spoiler Mode OFF by Default:** Keep default docs, personas, and prompts 100% spoiler-free; gate reminiscence lore strictly behind Settings (`D8 (Spoiler Mode toggle)`).
- **Docs vs. Trackers Separation & Sync:** Keep durable specs in `docs/` and living trackers in `trackers/`, keep `AGENTS.md` byte-for-byte identical to `CLAUDE.md`, and keep `data/` strictly `.gitignore`d on WSL `ext4`.
- **Tailscale Safety:** Never modify `:8443`, `:8444`, `:8787`, or `:9119`; reserve `:8445` for `dao-of-go` in `M6 (Tailscale & OSS launch)`.

## Latest roster handoff

Astra draft is staged and checked (strict TypeScript, JSON, rank overrides, spoiler gates, Classic/safe projections, and quality/event coexistence). User confirmed Big Senior Sister Yun Zhi. Do not implement canned speech: examples are non-binding guidance for generated dialogue. Keep explicit rank overrides independent of role choice. Preserve both drafts until convergence; use [the reconciliation log](./roster-reconciliation.md) rather than losing unique candidates or re-opening accepted feedback.

## Spoiler policy correction — single default-off toggle

User feedback supersedes the earlier completion/allowlist design: `spoilersEnabled` is the only player permission. OFF by default; ON directly enables reminiscence guidance. Neither personal reading logs nor completion records control access. Both parallel drafts, shared docs and gating checks now reflect this. See [reconciliation](./roster-reconciliation.md). Final roster convergence remains pending.
