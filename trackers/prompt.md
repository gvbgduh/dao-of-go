# Current Handoff — Next Session: `M7 (Human vs. Human & Turn Remarks)`

## Project State at Handoff (`2026-12-15`)

**Repository:** `/home/gvbgduh/dao-of-go` (`https://github.com/gvbgduh/dao-of-go`, branch `main`, HEAD at `78c9813` + tracker update)

### Completed Milestones (`M0 (Foundation & design)` through `M6 (Tailscale & OSS launch)`)
1. **`M0 (Foundation & design)` & `M1 (Validation & architecture spikes)` — Complete:**
   - Governance (`AGENTS.md` === `CLAUDE.md`), stack/rules locks (`D2 (Go rules & assessor choice)` through `D8 (Spoiler Mode toggle)`), 3D crystal-glass rework (`M1-3b (3D glass material & proportion rework)`), CLI isolation spikes (`M1-2 (CLI harnesses & context strategy)`), multi-model review (`M1-5 (Cross-model design review)`), and converged roster (`M1-4 (Curated Xianxia roster)`).
2. **`M2 (Core engine plumbing)` — Complete:**
   - WSL Node `v26.14.0`, TypeScript monorepo (`@dao-of-go/*`), deterministic `packages/go-core` (`@sabaki/*`, `KataGoSupervisor`, `OfflineDemoEngineAdapter`), atomic JSON `GameRepository`, isolation-probed AI orchestrator, and HTTP/SSE API (`M2-1 (TypeScript monorepo scaffold)` through `M2-5 (Backend HTTP & resumable SSE API)`).
3. **`M3 (3D glass board & responsive shell)` — Complete:**
   - Sanctuary Hall (`M3-0 (Entry screen, flow setup & saved games hub)` with dedicated full-page `?view=codex` Flow 1 launch and closeable `Close`/`Cancel`/`Escape` Flow 2/3 setup forms).
   - 3D crystal-glass goban + 5 selectable backdrops + reduced-motion opponent presence (`M3-1 (3D glossy glass goban & stones)`, `M3-2 (Selectable backdrops & opponent presence)`), unified `1×`–`2.6×` Top-Down / `2D Clarity` pan/zoom parity + `visualViewport` keyboard clearance (`M3-3 (Camera presets, Top-Down flip & 2D Clarity)`), turn timeline w/ bookmarks + live settings drawer w/ draft roster projection (`M3-4 (Turn timeline, Ask vs Place, & model switcher)`), and responsive Chromium Playwright QA across `1440×900`, `820×1180`, and `430×932` (`M3-5 (Responsive polish & mobile frame-time QA)`).
4. **`M4 (Flow 2 Tutor & Flow 3 Duel)` — Complete:**
   - Guided Cultivation (`M4-1 (Flow 2 Guided Cultivation tutor)`: `9×9` default, `Show Liberties`/atari overlays, `Consult Elder`, `Try Again`, `Ask Why`, `Learn: <topic>` Codex links, human Black handicap stones + AI White opening move, half-integer komi validation).
   - Daoist Duel (`M4-2 (Flow 3 Daoist Duel banter)`: `shouldCoach` caps, `selectSituationalWisdom` proverb/humor hooks, turn bookmarking), procedural cultivator generator + curated roster (`M4-3 (Curated roster & cultivator generator)`), and synced `Xianxia`/`Classic` prose + single default-OFF `D8 (Spoiler Mode toggle)` (`M4-4 (Atmosphere & spoiler toggles)`).
5. **`M5 (Flow 1 Interactive Codex & polish)` — Complete:**
   - Dedicated full-page `?view=codex` Interactive Codex (`9×9`/`13×13`/`19×19`, `M5-1 (Interactive curriculum engine)`), `19` interactive rules/tactics/strategy lessons (`M5-2 (Rules, tactics & strategy lessons)`), **`M5-2b (Scriptures Pavilion: reading, slang, history & wisdom)`** (`8` chapters `Simple` ↔ `Comprehensive`, `26`-term searchable `中文` glossary w/ pinyin/EN/JP, `4` Weiqi history epochs, `18` master wisdom entries), and lossless modal Codex ↔ Live Match return (`M5-3 (Lossless Codex ↔ Live Game deep links)`).
6. **`M6 (Tailscale & OSS launch)` — Complete (`41acf91`):**
   - **`M6-1 (Tailscale Serve deployment)`:** Systemd user unit `~/.config/systemd/user/dao-of-go.service` (`scripts/run-dao-of-go-service.sh`) runs `apps/server` on `127.0.0.1:5179` (`DAO_OF_GO_STATIC_DIR=apps/web/dist`) behind `https://darksteel.tailee1762.ts.net:8445/` (`:8443`, `:8444`, `:8787`, `:9119` untouched).
   - **`M6-2 (SQLite upgrade & SGF polish)`:** Optional Node built-in `node:sqlite` `SqliteGameRepository` + JSON migration helper (`migrate.ts`) + enhanced SGF export across all rulesets.
   - **`M6-3 (OSS contributor onboarding)`:** `.env.example`, `CONTRIBUTING.md`, `scripts/doctor.mjs`, concurrent startup CLI probing w/ 24h `data/cli-probes.json` cache, and SHA256-verified `scripts/setup-katago.mjs`; `KataGo v1.18.1` (`eigenavx2`) + `b18c384nbt` + `b18c384nbt-humanv0` installed and verified live (`npm run doctor` OK, live `KataGo + Human-SL` + `agy` turn tested).
   - **`M6-4 (Additional Go rulesets: AGA & Japanese)`:** `chinese`, `aga` (pass stones + White final pass), `japanese` (territory + seki detection), `new_zealand`, and `tromp_taylor`.

### Latest UX, 3D & AI Polish Pass (`ced6d2e` → current)
- **Astra 6.3 (`gpt-6.3-astra`) Review & Match Interface Compaction (`M3-1 (3D glossy glass goban & stones)`, `M3-3 (Camera presets, Top-Down flip & 2D Clarity)`, `M3-4 (Turn timeline, Ask vs Place, & model switcher)`, `M3-5 (Responsive polish & mobile frame-time QA)`):**
  - Updated WSL `codex` CLI to `0.177.4` (`gpt-6.3-astra` unlocked & `passed` isolation probe alongside `agy: passed`; single Astra 6.3 review used `4.0%` of 5h quota).
  - Compacted `MatchView` to a single-row `53px` header (`Export .sgf` + live 3D `FPS · p95 ms` telemetry moved into `MatchSettingsDrawer`; `2D Clarity Mode` inside `◎ View`) and a `2`-row (`105px` Desktop/iPad) / `3`-row (`149px` iPhone) footer (combining `Try Again` into `Undo`, tucking `Ask Why`/`Review Game`/`Learn` + mobile `Pass`/`Undo` into `More ▾`, and moving the inline `Teal dots: liberties...` legend behind a `44×44` `ⓘ` hover/focus/tap/`Escape` `#board-legend-popover`).
  - Fixed bottom-right 2D/3D control overlap (`ClarityBoard2D` zoom `<select>` unified into `MatchView`'s toolbar, expanding `2D Clarity` to `712×712` Desktop / `786×786` iPad with midpoint-anchored pinch zoom), narrowed desktop timeline rail (`w-[clamp(18.5rem,22vw,21.5rem)]`) with single-mount breakpoint (`isDesktop`), restored `>=44px` hit targets + exclusive `Live` scrubber + `TurnCard` live return + `memo(TurnTimelinePanel)`, and added mobile drawer `inert`/Tab-trap/focus-restore + `min-h-11` toast.
  - Refined 3D glass scene (`GlassGobanScene.tsx`): projected 8-corner crystal bezel framing (`compare65` resize fix), instanced liberty/atari/dead-stone overlays, opaque white crystal stones, stronger black stone rim, clamped under-stone reflections, higher-contrast last-move/ghost reticles (suppressing occupied ghost preview & coincident recommendation ring), and differentiated backdrop star counts + `starTint` fill.
- **Post-AI `recommendedNextMoves` Alignment (`M4-1 (Flow 2 Guided Cultivation tutor)`, `D3 (AI session vs context replay)`):**
  - Fixed root cause where `extractRecommendedNextMoves` fell back to unplayed AI `candidateShortlist` moves (`F6`, `G8`, `D6`, `D7`, `C8`) on Black's board while the LLM saw superhuman KataGo `topPlayerAlternatives`. Added post-AI `KataGoSupervisor.analyzePosition` persistence (`recommendedNextMoves` on `TurnRecord` + prompt injection in `prompt-builder.ts`) and removed the fallback leak in `boardState.ts`.
- **iPhone PWA Polish, Collapsible Scoring Bar & Color Picker (`M3-4 (Turn timeline, Ask vs Place, & model switcher)`, `M3-5 (Responsive polish & mobile frame-time QA)`, `M4-1 (Flow 2 Guided Cultivation tutor)`):**
  - Fixed iOS 26 WebKit top-of-screen blur causes (`apple-mobile-web-app-status-bar-style="black"`, opaque `--bg-header-solid`, `fixed inset-x-0 top-0` header w/ safe-area spacer, `fixed inset-0` mobile drawer, opaque `html`/`body` w/ `body:has(.sanctuary)` gradient isolation, removed transparent `body::before` overlay and root `<main>` `overflow-hidden`, `.codex-bar` & `.sanctuary` safe-area spacing).
  - Moved `ScoringBar` out of absolute overlay positioning into a docked, collapsible (`Hide`/`Expand`) bar directly above `<section aria-label="Go board">` (`0px` overlap), added an inline `?` dead-stone scoring explainer, trimmed verbose copy into **`Auto-Mark` / `Apply` / `Play On` / `Confirm & Score`**, and hid playing-only footer buttons during `scoring`.
  - Exposed **`Your color`** (`Black (moves first)` / `White (+komi)`) in Flow 2 & Flow 3 setup with matching `minUndoMoves` guard on `Undo`.

---

## Live Runtime & Next Session Focus (`M7 (Human vs. Human & Turn Remarks)`)

- **Systemd Service (`M6-1 (Tailscale Serve deployment)`):** `dao-of-go.service` runs on `127.0.0.1:5179` serving `apps/web/dist` behind `https://darksteel.tailee1762.ts.net:8445/`. After modifying server or web code, run `npm run build && npm --workspace=@dao-of-go/web run build` and `systemctl --user restart dao-of-go.service`, and verify HTTP `200` on `:8445`. Never touch `:8443`, `:8444`, `:8787`, or `:9119`.
- **WSL Project Workspace Tip:** Remember that mobile file previews require attaching `\\wsl.localhost\Ubuntu-24.04\home\gvbgduh\dao-of-go` as the active workspace in Antigravity.

### Primary Goals for Next Session
1. **Implement `M7-1 (Local Human vs. Human Pass-and-Play)`:**
   - Add a local 2-player mode (`human_local` or equivalent `opponentMode`) accessible from Sanctuary Hall (`EntryHub`) and persisted cleanly across JSON & SQLite `GameRepository` (`packages/shared`, `apps/server`, `apps/web`).
   - Keep **all** existing Go mechanics identical to Flow 2/3: `9×9`/`13×13`/`19×19`, all 5 rulesets, full PSK/ko/suicide/capture rule enforcement, handicap/komi, `Liberties` & `Recommend` move hints, KataGo turn assessment & `Auto-Mark` dead-stone scoring, `.sgf` export, `Undo` (one half-move at a time when no AI response follows), timeline scrubbing, and 3D / Top-Down / `2D Clarity` views.
   - Alternate Black and White moves cleanly (`aiMoveGtp: null`) while letting a chosen persona act as **referee & turn commentator/guide**—supporting `active`, `mistakes_only`, and `on_demand` frequency controls (mirroring Flow 3/Flow 2 controls), mid-turn `Ask`, and post-game `Review Game`.
2. **Implement `M7-2 (Global short turn remarks mode)`:**
   - Add a **global** option available across Flow 2, Flow 3, and `M7-1 (Local Human vs. Human Pass-and-Play)` (pre-game Setup + `MatchSettingsDrawer`) that instructs the persona to deliver **concise, witty, punchy turn remarks with subtle hidden meaning/subtext** rather than multi-sentence explanations.
   - Adapt remark flavor to the selected persona's personality—sharp/biting, dry/funny, teasing, or gentle/warm (e.g., wry quips with an implicit point after a blunder, overplay, or sharp tesuji)—while strictly enforcing `Xianxia`/`Classic` separation and default-OFF `D8 (Spoiler Mode toggle)`.
   - **Design Decision to Lock Upfront:** Before coding, decide cleanly whether **Short Remarks** is an orthogonal `remarkStyle` toggle (`standard` vs `short_subtext` — pairing naturally with `active` / `mistakes_only` / `on_demand`) OR an extra mode alongside `active` / `mistakes_only` / `on_demand`, and align server prompts (`prompt-builder.ts`), length/shape checks (`output-validator.ts`), and `OfflineDemoAiProvider` fallbacks cleanly.

### Open QA & Later Polish Follow-Ups
1. **Open Physical iPhone / iPad Safari QA (`M3-5 (Responsive polish & mobile frame-time QA)`):** User still has remaining live checks on real hardware (confirming the `78c9813` top-blur fix after re-pinning any Home Screen shortcut, docked collapsible scoring bar, playing White, and `19×19` frame times `p95 <= 33 ms`)—incorporate any reported UI/mobile observations cleanly.
2. **Friendlier OSS Onboarding, Flow 1 & Bundle Polish (`M6-3 (OSS contributor onboarding)`, `D8 (Spoiler Mode toggle)`):** Simplify first-run setup for external contributors, update `README.md` screenshots, split the `> 500 kB` client bundle chunk, review Flow 1 Codex/Scriptures depth (`M5-1 (Interactive curriculum engine)`, `M5-2b (Scriptures Pavilion: reading, slang, history & wisdom)`), keep `codex`/`agy` caches fresh and `claude`/`kimi` disabled, keep `D8 (Spoiler Mode toggle)` OFF by default, and review `who-let-him-cultivate-immortal-ensemble` against primary novel sources.

### Verification Baseline (`2026-12-14`)
- `npm run build`, `npm --workspace=@dao-of-go/web run typecheck`, `npm --workspace=@dao-of-go/web run build`, `npm run verify:roster`, `npm run doctor`, `cmp -s AGENTS.md CLAUDE.md`: all pass cleanly.
- `npm test`: `15/15` Vitest files, `99/99` tests passing.
- Live `:5179` & `:8445` HTTP `200`, `codex` (`0.177.4`, `gpt-6.3-astra`) `passed`, `agy` `passed`.
- Playwright Chromium E2E across `1440×900`, `820×1180`, and `430×932` against `http://127.0.0.1:5179`: `0` console/page errors, `0` horizontal overflow, `0` controls `< 44px`, `meta[name="apple-mobile-web-app-status-bar-style"]` (`content="black"`), solid `#080b10` `html`/`body` with `backgroundImage: none` in `MatchView` (`body:has(.sanctuary)` gradient on Sanctuary), `position: fixed` opaque `#0c1017` `53px` header flush at `boardTop: 53`, mobile drawer `backdropTop: 0`, `Your color: White (+komi)` Flow 2 setup -> AI Black `M1` opening -> `Undo` disabled, docked `ScoringBar` `barBottom === boardTop` (`160px`, `0px` overlap; `57px` collapsed), `?` scoring explainer, `Auto-Mark` -> `Apply` -> `Confirm & Score` -> `FinishedModal` verified.

---

## Non-Negotiable Watch-Outs

- **Task & Decision ID Disclosure Rule:** NEVER emit bare IDs like `M1-3` or `D4` in prose, headings, commits, or replies—always include a short parenthetical disclosure (`M1-3b (3D glass material & proportion rework)`).
- **Commit Often & Keep Workspace Clean:** Small, verified, logical commits pushed to `origin/main` ([AGENTS.md](../AGENTS.md)).
- **Model Governance:** **Sol 6.2** (`gpt-6.2-sol`) implementation checker; **Astra 6.2** (`gpt-6.2-astra`) design/architecture/visuals; **Carbon** selective oracle; **Opus 5.5** critical cross-family review; **Neon** orchestrator/implementer; **Hydrogen** bulk worker; **never use Fable**. Keep `claude` & `kimi` disabled (`unsubscribed`).
- **Spoiler Mode OFF by Default (`D8 (Spoiler Mode toggle)`):** Keep default docs, bios, and prompts 100% spoiler-free.
- **Docs vs. Trackers & Sync:** Durable specs in `docs/`, living trackers in `trackers/`, `AGENTS.md === CLAUDE.md` (`cmp -s`), `.gitignore`d `data/` on WSL `ext4`.
- **Tailscale Safety:** Never touch `:8443`, `:8444`, `:8787`, or `:9119`; `:8445` serves `dao-of-go`.
