# Current Handoff

## Status

**`M0 (Foundation & design)` is complete**, **`M1-1 (Go rules & assessor analysis)` is locked**, and high-level **`M1-5 (Cross-model design review)`** critiques from `Carbon`, `Opus 5.5`, and `Sonnet 5.5` are integrated and pushed on `main`:
- **Rules Core (`packages/go-core`):** `@sabaki/go-board` + `@sabaki/sgf` with forced `makeMove()` safety flags, positional superko excluding `PASS`, canonical `RulesConfig` serialized as explicit JSON `rules` to KataGo, branded 4-way coordinate mapper, **Chinese area scoring v0** (1-tap dead-stone confirmation + "play it out" fallback; Japanese scoring deferred), and dev-only differential fuzz testing against `online-go/goban`.
- **First-Class `KataGo + Human-SL` Engine:** Dual-model `katago analysis` worker (`-cuda` on WSL RTX 4070 / `-eigenavx2` `b10c128` on CPU) + `KataGo Standard` + `Offline / Rules-Only Demo` (**GNU Go dropped from production**). Move selection is decoupled from LLM narration (stone lands immediately while banter streams), `reportAnalysisWinratesAs = BLACK` prevents sign-flips, and speculative pondering on $S_{t-1}$ eliminates baseline latency.
- **Latest Runtime & Rich Prompt Policy:** Locked **latest Node.js (`v26.13.1`+) + TypeScript** (`D7 (Backend runtime: Node vs Deno)`), upgrading WSL at `M2-1 (TypeScript monorepo scaffold)`. Adopted **Max-Context-First** (full verbatim banter + full ordered per-turn engine annotations + labeled ASCII board + recent grid transitions).

## Best Next Step

1. **Choose the Next `M1 (Validation & architecture spikes)` Track:**
   - **`M1-2 (CLI harnesses & context strategy)`:** Probe sandboxed (`empty /tmp cwd`, tools/MCP/settings disabled) non-interactive JSON execution across `claude`, `codex`, `agy`, `kimi`, and optional `pi`, verify `Max-Context-First` prompt continuity, and finalize `D3 (AI session vs context replay)` (note: `codex`/`claude` require local PC login when back home, while `kimi` credentials and sandbox design can be prepped now).
   - **`M1-3 (3D glass & camera-flip prototype)`:** Prototype the Three.js R3F glossy glass slab + `InstancedMesh` opaque clearcoat stones + 1-tap Top-Down Surface flip + zoom/loupe/nudge (`19×19` iPhone Max) + optional 2D Clarity toggle.
   - **`M1-4 (Curated Xianxia roster)`:** Expand curated Flow 2 mentors & Flow 3 novel-inspired opponents with strict default-OFF Spoiler Mode separation.
2. **Deferred Checkpoint Once Back at PC:** Run targeted mid/low-level **`Sol 6.2`** and **`Astra 6.2`** reviews as prototype/core implementation starts (`M1-5 (Cross-model design review)`).

## Non-Negotiable Watch-Outs

- **Commit Often:** Make small, focused, verified commits at each logical checkpoint and push cleanly (`AGENTS.md`).
- **Latest Versions Policy:** Use latest stable dependencies (`Node v26.13.1+`, React, Vite, Three.js, TypeScript) and keep local WSL tooling updated.
- **Max-Context-First:** Keep full verbatim banter history + per-turn engine annotations + board transitions in LLM turns (no premature banter summarization).
- **Task & Decision ID Disclosure Rule:** NEVER emit bare IDs like `M1-1` or `D2` in prose, headings, commit messages, or replies—always include a short parenthetical disclosure like `M1-1 (Go rules & assessor analysis)`.
- **Model Governance:** **Sol 6.2** (implementation checker), **Astra 6.2** (design/architecture/visuals), **Carbon** (selective oracle), **Opus 5.5** (critical cross-family reviewer on both design & code—never blindly agree), **Neon** (orchestrator/implementer), **Hydrogen** (bulk work), **never use Fable**.
- **Spoiler Mode OFF by Default:** Keep default docs, personas, and prompts 100% spoiler-free; gate reminiscence lore strictly behind Settings (`D8 (Spoiler Mode toggle)`).
- **Docs vs. Trackers Separation & Sync:** Keep durable specs in `docs/` and living trackers in `trackers/`, keep `AGENTS.md` byte-for-byte identical to `CLAUDE.md`, and keep `data/` strictly `.gitignore`d on WSL `ext4`.
- **Tailscale Safety:** Never modify `:8443`, `:8444`, `:8787`, or `:9119`; reserve `:8445` for `dao-of-go` in `M6 (Tailscale & OSS launch)`.
