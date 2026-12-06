# Dao of Go — Project Status & Milestones

> **Update Policy:** Update this tracker at the end of every completed task or work session per [AGENTS.md](../AGENTS.md). Keep durable specs in [docs/](../docs/design-overview.md) and living trackers here in `trackers/`. Never write bare task/decision IDs without a short parenthetical disclosure.

**Current Phase:** `M1 (Validation & architecture spikes)` — **In Progress**  
**Active Focus:** `M1-1 (Go rules & assessor analysis)` **Locked** · `M1-3 (3D glass & camera-flip prototype)` **Done** (mechanics) · `M1-3b (3D glass material & proportion rework)` **Todo** (Astra 6.2 visual/material redo) · `M1-4 (Curated Xianxia roster)` **In Progress** (both `fellow-daoists/drafts/neon/` and `drafts/astra/` staged; convergence pending) · `M1-5 (Cross-model design review)` running **`Sol 6.2` & `Astra 6.2`**.
**Last Updated:** 2026-12-06

---

## Milestone Roadmap

| Milestone | Scope & Goal | Status |
| --- | --- | --- |
| **M0** | **Foundation & design:** WSL repository, public GitHub remote, `.gitignore`/MIT `LICENSE`, `AGENTS.md`/`CLAUDE.md`, `README.md`, separated `docs/` and `trackers/`. | **Complete** |
| **M1** | **Validation & architecture spikes:** `M1-1 (Go rules & assessor analysis)` (**Done**); `M1-3 (3D glass & camera-flip prototype)` (**Done** — mechanics & camera); `M1-3b (3D glass material & proportion rework)` (**Todo** — Astra 6.2 visual/material redo); `M1-4 (Curated Xianxia roster)` (**In Progress** — both parallel drafts staged; reconciliation logged, convergence pending); `M1-2 (CLI harnesses & context strategy)` (`claude`/`codex`/`agy`/`kimi`/optional `pi`); `M1-5 (Cross-model design review)` (**In Progress** — running `Sol 6.2` & `Astra 6.2`). | **In Progress** |
| **M2** | **Core engine plumbing:** Upgrade WSL Node to **`v26.13.1`+**, monorepo scaffold (`apps/web`, `apps/server`, `packages/shared`, `packages/go-core`), `@sabaki/*` + first-class `KataGo + Human-SL` (`KataGo Standard`, `Offline Demo`), JSON `GameRepository` + `.sgf` export, sandboxed CLI AI orchestrator with Max-Context-First prompts, and resumable HTTP/SSE API. | Planned |
| **M3** | **3D glass board & responsive shell:** Glossy glass slab + `InstancedMesh` clearcoat stones across `9×9`/`13×13`/`19×19`, selectable backdrops, opponent presence, camera presets + 1-tap Top-Down Surface flip + zoom/loupe/nudge + 2D Clarity fallback, chat & turn bubble across PC/iPad/iPhone Max. | Planned |
| **M4** | **Flow 2 (Tutor) & Flow 3 (Duel):** Guided Cultivation interactive tutor (visual error highlights, prevention explanations, Q&A, takebacks, handicap/reverse komi) + Daoist Duel free play (turn-quality-aware mood/tone banter, stories, curated roster + procedural cultivator generator + Classic & Spoiler toggles). | Planned |
| **M5** | **Flow 1 (Interactive Codex) & polish:** Visual interactive Go rules, tactics, and advanced concepts across `9×9`/`13×13`/`19×19` (using single shared WebGL canvas or SVG mini-boards) + Classic/Minimalist UI polish pass. | Planned |
| **M6** | **Tailscale & OSS launch:** Private Tailscale HTTPS serving on `:8445` with identity header verification, optional `better-sqlite3` `GameRepository` swap, contributor `.env.example` & quickstart verification. | Planned |

---

## Key Architectural Decisions & Open Questions

| ID | Topic | Current Baseline | Status / Open Question |
| --- | --- | --- | --- |
| **D1** | **Project name** | **Dao of Go** (`dao-of-go`) | **Locked:** Confirmed with Neon & Astra. |
| **D2** | **Go rules & assessor choice** | `@sabaki/go-board` + `@sabaki/sgf` in `packages/go-core` (PSK skipping `PASS`, explicit `RulesConfig`, branded 4-way coordinates, **Chinese Area + Positional Superko + Suicide Disallowed + 7.5 komi** starter ruleset); **First-class `KataGo + Human-SL`** (`-cuda` RTX 4070 / `-eigenavx2` `b10c128` CPU) + `KataGo Standard` + `Offline Demo`; **GNU Go dropped from runtime** | **Locked (`M1-1 (Go rules & assessor analysis)`):** See [docs/m1-1-go-stack-analysis.md](../docs/m1-1-go-stack-analysis.md); calibrate thresholds on beginner SGFs during `M2 (Core engine plumbing)`; additional rulesets (`AGA`, `Japanese Territory`, etc.) tracked in `M6-4 (Additional Go rulesets: AGA & Japanese)`. |
| **D3** | **AI session vs context replay** | **Stateless Canonical Replay + Max-Context-First** (full verbatim banter history + full ordered per-turn engine annotations + labeled ASCII board + recent grid transitions; zero raw SGF noise) | **Baseline Locked; CLI Harness Probe Open (`M1-2 (CLI harnesses & context strategy)`):** Benchmark empty-`/tmp` sandboxed CLI flags & optional disposable session cache across `claude`, `codex`, `agy`, `kimi`, and optional `pi`. |
| **D4** | **3D rendering stack** | React 19 + Vite 6 + Tailwind v4 + Three.js (`@react-three/fiber` v9, `@react-three/drei` v10), thick crystal-teal glass bevel + piano-black core + Xianxia corner filigree, `InstancedMesh` clearcoat stones w/ under-stone reflections, **3D Angle Switcher (`Side 3/4` default, `Low Horizon`, `Front`, `Orbit`)** + 1-tap upright Top-Down flip (`1×`/`1.8×`/`2.6×` zoom + nudge) + **2D Clarity** | **Mechanics Validated (`M1-3 (3D glass & camera-flip prototype)`); Visual Rework Queued (`M1-3b (3D glass material & proportion rework)`):** Camera switching, Top-Down flip, mobile zoom/nudge, and 2D Clarity verified; material/clear-bevel/stone-proportion redo queued with **Astra 6.2**. |
| **D5** | **Persistence backend** | Atomic temp-rename local JSON files under `.gitignore`d `data/games/` on **WSL `ext4`** with per-`gameId` write mutex | **Locked for v0:** Drop-in upgrade to **`better-sqlite3`** when indexed queries are needed (`M6 (Tailscale & OSS launch)`). |
| **D6** | **Tailscale endpoint** | Reserve `https://darksteel.tailee1762.ts.net:8445/` with loopback bind + Tailscale identity allowlist | **Reserved:** Configure only in `M6 (Tailscale & OSS launch)`; never modify `:8443`, `:8444`, `:8787`, or `:9119`. |
| **D7** | **Backend runtime: Node vs Deno** | **Latest Node.js (`v26.13.1`+) + TypeScript** (`tsx` / `tsc --build` with `erasableSyntaxOnly`) + latest stable packages | **Locked:** Upgrade WSL Node from `v22.23.1` to `v26.13.1`+ at `M2-1 (TypeScript monorepo scaffold)`. |
| **D8** | **Spoiler Mode toggle** | **Settings → Spoiler / Novel Lore Toggle** (**OFF by default**; one user-controlled ON override; no reading-log/completion/series locks) | **Confirmed:** Default stays 100% spoiler-free; opt-in lore gated behind Settings in `M4-4 (Atmosphere & spoiler toggles)`. |

---

## `M1-5 (Cross-model design review)` Swarm Log (`2026-12-06`)

Isolated read-only reviews run via `/swarm` (`carbon-oracle` on `Gemini 4 Carbon (High)`, `opus-critic` on `Claude Opus 5.5 (High)`, `sonnet-rigor` on `Claude Sonnet 5.5 (High)`):
- **Accepted Revisions:** Decoupled engine move choice (`KataGo + Human-SL` / `KataGo Standard` / `Offline Demo`) from LLM narration; unified `RulesConfig` serialized as JSON `rules` to KataGo; PSK excluding `PASS`; branded 4-way coordinate mapper; Chinese area scoring only for v0 (dropping `@sabaki/deadstones`, deferring Japanese scoring); `reportAnalysisWinratesAs = BLACK` + size-scaled `scoreLoss` primary thresholds + speculative pondering on $S_{t-1}$ + KataGo supervisor checklist; empty-`/tmp` zero-tool CLI sandboxing + resumable SSE + optimistic concurrency; `InstancedMesh` opaque clearcoat stones + `19×19` mobile zoom/loupe/nudge + 2D Clarity option; Flow 2 takebacks + beginner handicap/reverse komi.
- **Critically Rejected / Adjusted:** Rejected keeping GNU Go as a production GTP engine (`KataGo + Human-SL` covers rank `20k`→`9d` cleanly via one JSON adapter); superseded Opus's Node 24 suggestion upward to **latest Node `v26.13.1`+**; inverted token-trimming into **Max-Context-First** (full verbatim banter + per-turn engine annotations + grid transitions for ~1 game/day richness); scoped Opus's 2–3 critique cap to Flow 3 auto-interrupts while preserving full interactive coaching in Flow 2.
- **Next Review Checkpoint:** Mid/low-level implementation & visual passes with **`Sol 6.2`** and **`Astra 6.2`** once user is back at PC.

---

## Risk Register

| Risk | Impact | Mitigation |
| --- | --- | --- |
| **Prompt injection via tailnet player chat into agentic CLIs** | Shell/file execution under host user | Spawn CLIs in empty `/tmp` `cwd` with tools, MCPs & repo settings disabled; pass player chat strictly as untrusted quoted data; check Tailscale identity header. |
| **KataGo pipe deadlock, VRAM contention, or sign flips** | Hung turns or backwards coaching | Lock `reportAnalysisWinratesAs = BLACK`; drain `stderr`; send `terminate` on timeout/undo; cap VRAM batch/cache; kill process group on exit. |
| **iPhone Max `19×19` mis-taps & Safari WebGL thermal throttle** | Frustrating mobile play or tab crash | Top-Down flip + zoom (`1×`/`1.8×`/`2.6×`) + nudge + optional 2D Clarity board; `InstancedMesh` opaque clearcoat stones + angled `<Lightformer>`s + shared canvas/SVG for Flow 1. |
| **Accidental commit of personal logs or credentials** | Privacy leak in public repo | `.gitignore` blocks `data/`, `*.sqlite*`, `*.sgf`, `.env*`; [AGENTS.md](../AGENTS.md) mandates `git status` check before every commit. |
| **Accidental novel spoilers in default play** | Ruins ongoing reading | Strict `Spoiler Mode = OFF` default (`D8 (Spoiler Mode toggle)`); deep-lore packs strictly gated behind Settings. |

## 2026-12-06 — `M1-4 (Curated Xianxia roster)` Astra parallel draft

Added the three-file Astra draft with four mentors, twelve core opponents and four reserve candidates. Incorporated user feedback on rank presets/overrides, generated dialogue, overlap merging, Captain/Heir-inspired roles and user-confirmed Big Senior Sister Yun Zhi. The requested whole immortals ensemble remains an explicit source-review expansion; the pilot does not claim complete coverage. Strict TypeScript/JSON validation and executable rank, gate, projection and reaction checks passed. See [roster reconciliation](./roster-reconciliation.md) for crosswalk, technical drift, validation limits and next steps. Neon artifacts remain unchanged; final convergence and durable-doc factoring remain open.

## Spoiler policy correction — single default-off toggle

User feedback supersedes the earlier completion/allowlist design: `spoilersEnabled` is the only player permission. OFF by default; ON directly enables reminiscence guidance. Neither personal reading logs nor completion records control access. Both parallel drafts, shared docs and gating checks now reflect this. See [reconciliation](./roster-reconciliation.md). Final roster convergence remains pending.
