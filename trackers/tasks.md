# Dao of Go — Actionable Tasks Tracker

> **Governance:** Follow subagent & multi-model assignments and `docs/` vs. `trackers/` rules in [AGENTS.md](../AGENTS.md). Always update this tracker when completing or splitting work.

**Legend:** `Done` | `In Progress` | `Todo` | `Blocked`

---

## Milestone 0 — Repository, Governance & Initial Design Foundation

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M0-1** | Initialize `/home/gvbgduh/dao-of-go`, `.gitignore` (`data/`, `*.sqlite*`, `.env*`), and MIT `LICENSE` | Neon / Hydrogen | **Done** | Local directory ready; `git check-ignore` blocks `data/games/test.json`. |
| **M0-2** | Create `AGENTS.md` and byte-identical `CLAUDE.md` with subagent policy, `docs/` vs `trackers/` rule, & guardrails | Neon | **Done** | `cmp -s AGENTS.md CLAUDE.md` succeeds; includes Neon/Hydrogen/Carbon/Fable/Opus/GPT rules, `trackers/` separation, privacy & zero-spoiler rules. |
| **M0-3** | Author `README.md` with project vision, 3 flows, all official sizes, CLI-first AI overview, and separated `docs/` / `trackers/` map | Neon | **Done** | Clear OSS landing page linking all files under `docs/` and `trackers/`. |
| **M0-4** | Author `docs/requirements.md`, `docs/game-overview.md`, and `docs/design-overview.md` | Neon | **Done** | Covers all user requirements: 3 flows, `9×9`/`13×13`/`19×19` everywhere, CLI-first + session vs replay design, 3D glass + camera flip, Xianxia + Generic toggle, JSON -> SQLite plan. |
| **M0-5** | Author `trackers/status.md`, `trackers/tasks.md`, `trackers/prompt.md` and push initial commit to public GitHub repo | Neon | **Done** | Clean `docs/` vs. `trackers/` separation verified; public repo `gvbgduh/dao-of-go` created on GitHub with `main` cleanly pushed and verified. |

---

## Milestone 1 — Research & Technical Validation Spikes

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M1-1** | **Go Rules & Assessor Spike:** Evaluate JS/TS rules libraries (`@sabaki/go-board`, `@sabaki/sgf`, `tenuki`) + local WSL assessors (`katago`, `gnugo`, `pachi`) across `9×9`, `13×13`, `19×19` | Hydrogen + Neon | **Todo** | Written recommendation in [docs/design-overview.md](../docs/design-overview.md) with latency benchmarks, install footprint, and concrete `TurnAssessment` schema. |
| **M1-2** | **CLI Adapters & Context Strategy Spike:** Probe `codex`, `gemini`, `kimi`, `claude` CLI invocation modes and benchmark **Stateless Canonical Replay** vs. **Native Stateful Sessions** | Hydrogen + Neon | **Todo** | Verified command flags, structured JSON reliability, mid-game model switching behavior, and final session strategy decision in [trackers/status.md](./status.md). |
| **M1-3** | **3D Glass & Camera-Flip Prototype:** Build throwaway/spike Three.js R3F scene testing glossy glass board & stones, starry void backdrop, Top-Down surface flip, and touch ghost-confirm on PC, iPad, and iPhone Max | Neon | **Todo** | Visual & FPS validation across Desktop, iPad, and iPhone Max; confirmed smooth camera flip and legible `19×19` touch interaction. |
| **M1-4** | **Curated Xianxia Roster & Prompt Voices:** Expand curated Flow 2 mentors & Flow 3 novel-inspired/original opponents with zero-spoiler bios, tone rules, and turn-quality reaction hooks | Neon | **Todo** | Roster spec added to [docs/game-overview.md](../docs/game-overview.md) (or dedicated roster doc under `docs/`) with verified zero-spoiler check. |
| **M1-5** | **Cross-Model Design Review:** Run independent reviews on finalized M0/M1 architecture docs using **Carbon** (selective oracle), **Opus 5.5** (anti-Gemini-bias check), and **GPT** (`codex` corroboration) | Carbon / Opus 5.5 / GPT | **Todo** | Review feedback logged in [trackers/status.md](./status.md); architectural blind spots resolved before M2 scaffolding. |

---

## Milestone 2 — Core Engine Plumbing

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M2-1** | Initialize TypeScript monorepo (`apps/web`, `apps/server`, `packages/shared`, tests & lint/typecheck scripts) | Hydrogen | **Todo** | Clean workspace build, typecheck, and test runner passing. |
| **M2-2** | Implement deterministic Go core service (`9×9`, `13×13`, `19×19` rules, captures, ko, scoring, atari/liberties + assessor sidecar wrapper) | Hydrogen + Neon | **Todo** | Comprehensive unit tests covering ko, suicide, capture, scoring, and `TurnAssessment` generation on all 3 board sizes. |
| **M2-3** | Implement `GameRepository` (atomic local JSON persistence in `data/games/` + `.sgf` export) | Hydrogen | **Todo** | Saves/loads moves, assessor snapshots, player messages, and AI replies across restarts; `data/` verified gitignored. |
| **M2-4** | Implement pluggable AI orchestrator (CLI adapters + Ollama + Demo/Assessor-only fallback + BYOK REST + legality retry guard) | Neon + Hydrogen | **Todo** | Can swap provider, model, and thinking level; guarantees legal coordinate or pass on every turn. |
| **M2-5** | Build backend HTTP/SSE turn & game management endpoints | Hydrogen | **Todo** | Full turn cycle tested end-to-end via automated API tests. |

---

## Milestone 3 — Glossy 3D Board, Environments & Responsive Shell

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M3-1** | Implement production 3D glossy black/white glass goban, glowing grid/hoshi, and biconvex glass stones (`9×9`, `13×13`, `19×19`) | Neon | **Todo** | Crisp glass refraction/clearcoat reflections; smooth board-size switching. |
| **M3-2** | Implement selectable backdrops (Starry Sky, Dark Void, Nine Serenities Abyss, Jade Pavilion, Obsidian Zen) & opponent presence | Neon | **Todo** | Opponent silhouette/spirit presence reacts visibly to mood states; backdrops switch live without reload. |
| **M3-3** | Implement camera presets, 1-tap Top-Down Surface flip, Auto-Flip-Back toggle, and touch-safe ghost stone confirmation | Neon | **Todo** | Accurate placement on `19×19` tested via pointer and touch emulation on iPhone Max & iPad dimensions. |
| **M3-4** | Build chat stream, turn-finishing message bubble, and live model/provider/thinking-level selector | Hydrogen + Neon | **Todo** | Smooth UX to attach thoughts/questions/jokes with a move and switch models mid-game. |
| **M3-5** | Cross-device responsive polish & adaptive GPU quality tiers | Neon | **Todo** | Verified layout & performance across Desktop (`>=1280px`), iPad, and iPhone Max (`~430px`). |

---

## Milestone 4 — Flow 2 (Tutor) & Flow 3 (Daoist Duel)

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M4-1** | Implement **Flow 2 — Guided Cultivation** tutor mode (visual board error highlights, better-move markers, prevention tips, mid-game Q&A, mentor roles) | Neon | **Todo** | Mentor catches blunders/atari, highlights glass coordinates, explains prevention, and answers move-attached questions. |
| **M4-2** | Implement **Flow 3 — Daoist Duel** turn-quality-aware banter, mood transitions, and storytelling loop | Neon | **Todo** | Opponent commentary tone reacts measurably to `TurnAssessment` move quality and board swings. |
| **M4-3** | Implement curated opponent roster + procedural cultivator generator | Hydrogen + Neon | **Todo** | Users can pick curated characters or roll fresh cultivators with distinct voice, quirks, and play bias. |
| **M4-4** | Implement first-class **Xianxia / Classic** atmosphere toggle across UI, personas, and prompts | Hydrogen | **Todo** | Toggling Classic mode cleanly removes cultivation lore without breaking tutoring, chat, or presets. |

---

## Milestone 5 — Flow 1 (Interactive Visual Codex) & Polish

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M5-1** | Design and implement interactive curriculum engine supporting `9×9`, `13×13`, `19×19` and illustrative mini-boards | Neon + Hydrogen | **Todo** | Learners can tap, make mistakes safely, reset, and see instant visual feedback on rules & tactics. |
| **M5-2** | Author interactive lessons: Foundation Rules, Basic Tactics/Shapes, and Strategic Concepts (dual Xianxia + Classic copy) | Neon | **Todo** | Covers liberties, capture, ko, two eyes, ladders, nets, snapbacks, cuts/connections, corners-sides-center, and scoring. |
| **M5-3** | Seamless jump links between Flow 1 Codex lessons and Flow 2 live practice | Hydrogen | **Todo** | Players can open relevant Codex concepts directly from Flow 2 tutor tips. |

---

## Milestone 6 — Tailscale Multi-Device Deployment & OSS Launch Polish

| ID | Task | Owner / Tier | Status | Acceptance Criteria |
| --- | --- | --- | --- | --- |
| **M6-1** | Set up WSL systemd service / Windows bridge & Tailscale Serve on port `:8445` (matching `letters-with-adrian` safety pattern) | Hydrogen + Neon | **Todo** | Accessible over `https://darksteel.tailee1762.ts.net:8445/` on PC, iPad, and iPhone Max; existing `:8443`, `:8444`, `:8787`, `:9119` untouched. |
| **M6-2** | Optional SQLite `GameRepository` upgrade + `.sgf` import/export polish | Hydrogen | **Todo** | Clean migration script/adapter keeping `data/` gitignored. |
| **M6-3** | Open-source contributor onboarding (`.env.example`, quickstart screenshots/checks, `CONTRIBUTING` notes, full E2E pass) | Neon + Hydrogen | **Todo** | Fresh clone launches cleanly in Demo mode and with CLI adapters. |
