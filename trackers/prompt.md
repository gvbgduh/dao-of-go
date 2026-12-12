# Current Handoff — Ready for UX, UI & Content Iteration

## Project State at Handoff

**Repository:** `/home/gvbgduh/dao-of-go` (`https://github.com/gvbgduh/dao-of-go`, branch `main`)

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

### Latest UX & AI Polish Pass (`f61a51a` → `32b4eb2`)
- **Live Codex & Dynamic CLI Models (`D3 (AI session vs context replay)`):** Hooked `codex` (`passed`, `11` models) alongside `agy` (`passed`, `17` models, default `gemini-4-neon-medium`, fixed `--effort` flag conflicts); added dynamic CLI model/thinking `<select>` dropdowns (`model-discovery.ts`) across setup and mid-game settings.
- **Game Management & Coaching UX (`M3-0 (Entry screen, flow setup & saved games hub)`, `M4-1 (Flow 2 Guided Cultivation tutor)`):** Added `DELETE /api/games/:gameId` (JSON & SQLite) + two-step ledger confirmation, `"Senior, please go easy on me (18k)"` + quick beginner rank chips, Flow 2 `Recommend Moves` toggle + inline board legend + `Captures` tooltip, raised response caps (`1500`/`3500`), KataGo top-3 candidate coordinates, structured `Review Game` summaries, varied fallback prose, and visible fallback badges.
- **Mobile Chat, Setup Margins, Synced Reveal & iPad Sharpness (`M3-1 (3D glossy glass goban & stones)`, `M3-4 (Turn timeline, Ask vs Place, & model switcher)`, `M3-5 (Responsive polish & mobile frame-time QA)`):** Extended mobile chat drawer to the viewport bottom over the footer, compacted header pills onto one line, improved iPad 3D stone sharpness (`gl.transmissionResolutionScale = 0.5`, sharper DPR tiers, `16×36` goishi geometry), synchronized pending AI stone reveal with finished LLM replies (`getVisibleMovesForDisplay`), cleared `Ask`/`Place` inputs immediately on click, and balanced Flow 2/3 setup spacing (`.fieldset-stack`, inline `Close`).

---

## Live Runtime & Next Session Focus (UX/UI & Content Iteration)

- **Systemd Service (`M6-1 (Tailscale Serve deployment)`):** `dao-of-go.service` runs on `127.0.0.1:5179` serving `apps/web/dist` behind `https://darksteel.tailee1762.ts.net:8445/`. After modifying server or web code, run `npm run build && npm --workspace=@dao-of-go/web run build` and `systemctl --user restart dao-of-go.service`. Never touch `:8443`, `:8444`, `:8787`, or `:9119`.
- **WSL Project Workspace Tip:** Remember that mobile file previews require attaching `\\wsl.localhost\Ubuntu-24.04\home\gvbgduh\dao-of-go` as the active workspace in Antigravity.

### Recommended Next Steps
1. **Playtest & Iterate on Flow 1 Content & Pacing:** Review the dedicated Flow 1 Interactive Codex & Scriptures Pavilion depth/onboarding (`M5-1 (Interactive curriculum engine)`, `M5-2 (Rules, tactics & strategy lessons)`, `M5-2b (Scriptures Pavilion: reading, slang, history & wisdom)`) and any new Flow 2 / Flow 3 UI or prose feedback after live playtesting.
2. **Physical iPad & iPhone Safari Verification:** Confirm on real Apple devices via `https://darksteel.tailee1762.ts.net:8445/` that the iPad 3D stone sharpness fix, full-height mobile chat drawer, synchronized AI stone + reply reveal, `19×19` 3D ergonomics, and PWA *Add to Home Screen* feel crisp and responsive.
3. **Optional Polish & Launch Prep (`D8 (Spoiler Mode toggle)`, Bundle & Roster):** Add optional subtle stone-placement audio feedback or Vite code-splitting (`> 500 kB` client bundle chunk warning in `apps/web`), keep `codex` & `agy` model caches fresh (`Probe CLIs`), keep `claude` and `kimi` disabled (`unsubscribed`) and `D8 (Spoiler Mode toggle)` OFF by default, review `who-let-him-cultivate-immortal-ensemble` against primary novel sources, and add screenshots to `README.md` for OSS launch.

### Verification Baseline (`2026-12-13`)
- `npm run build`, `npm --workspace=@dao-of-go/web run typecheck`, `npm --workspace=@dao-of-go/web run build`, `npm run verify:roster`, `npm run doctor`: all pass cleanly.
- `npm test`: `15/15` Vitest files, `99/99` tests passing.
- Playwright Chromium E2E across `1440×900` & `430×932` against `http://127.0.0.1:5179`: `0` console/page errors, `0` horizontal overflow, `"Senior, please go easy on me (18k)"`, dynamic `agy` & `codex` model dropdowns, live `agy` + `codex` turns (`fallbackUsed: false`), synchronized AI stone + reply reveal (`getVisibleMovesForDisplay`), instant input clear on `Ask`/`Place`, balanced Flow 2/3 setup spacing, `Recommend Moves` + legend, `Review Game`, two-step ledger game deletion, full-height mobile chat drawer (`bottom >= 930`) with single-line header tags and dense timeline layout, and iPad 3D stone sharpness polish.

---

## Non-Negotiable Watch-Outs

- **Task & Decision ID Disclosure Rule:** NEVER emit bare IDs like `M1-3` or `D4` in prose, headings, commits, or replies—always include a short parenthetical disclosure (`M1-3b (3D glass material & proportion rework)`).
- **Commit Often & Keep Workspace Clean:** Small, verified, logical commits pushed to `origin/main` ([AGENTS.md](../AGENTS.md)).
- **Model Governance:** **Sol 6.2** (`gpt-6.2-sol`) implementation checker; **Astra 6.2** (`gpt-6.2-astra`) design/architecture/visuals; **Carbon** selective oracle; **Opus 5.5** critical cross-family review; **Neon** orchestrator/implementer; **Hydrogen** bulk worker; **never use Fable**. Keep `claude` & `kimi` disabled (`unsubscribed`).
- **Spoiler Mode OFF by Default (`D8 (Spoiler Mode toggle)`):** Keep default docs, bios, and prompts 100% spoiler-free.
- **Docs vs. Trackers & Sync:** Durable specs in `docs/`, living trackers in `trackers/`, `AGENTS.md === CLAUDE.md` (`cmp -s`), `.gitignore`d `data/` on WSL `ext4`.
- **Tailscale Safety:** Never touch `:8443`, `:8444`, `:8787`, or `:9119`; `:8445` serves `dao-of-go`.
