# Dao of Go — Game & Experience Overview

> **Document Role:** Describes the player journey, Go basics supported across sizes, the three interactive flows, the turn-by-turn loop, character archetypes, Settings toggles, and visual atmosphere.

---

## 1. Go (Weiqi) Sizes Supported Across All Flows

Every flow in **Dao of Go** supports all three official board sizes from Day 1:

| Board Size | Official Role | Learning & Play Feel | Default Recommendation |
| --- | --- | --- | --- |
| **`9×9`** | Quick Tactical Arena | ~5–15 min games. Pure fighting, liberties, life & death, and cutting/connecting with zero clutter and big touch targets. | **Default** for Flow 1 & Flow 2 beginners |
| **`13×13`** | Transitional Battlefield | ~15–30 min games. Balances local fighting with corner-to-side territorial frameworks and influence. | Step-up once `9×9` feels natural |
| **`19×19`** | Classical Grand Dao | ~45–90+ min epic duels. Full interplay of joseki, whole-board moyo, invasion, ko battles, and yose (endgame). | Available everywhere; shines in Flow 3 |

---

## 2. The Three Flows

### Flow 1 — Interactive Codex *(Rules, Tactics & Scriptures Pavilion)*
An optional, always-accessible visual reference, playground, and library for learning Go without slogging through dry walls of text:
- **Interactive Micro-Lessons:** Tap directly on glowing glass mini-boards and full `9×9` / `13×13` / `19×19` boards to test moves and see immediate visual consequences.
- **Curriculum Tiers:**
  - *Foundation Scrolls (Rules):* Alternating turns, intersections (not squares), liberties, capture, atari, forbidden suicide, ko rule, pass & Chinese area scoring.
  - *Sect Basics (Tactics & Shape):* Two eyes (life & death), false eyes, ladders, nets (geta), snapbacks, cutting vs. connecting, tiger's mouth, bamboo joint, empty triangle (and why elders groan at it).
  - *Elder Mysteries (Strategy):* Corners → sides → center priority, base & eye space, sente vs. gote (initiative), thick vs. thin shape, influence vs. territory, basic invasion/reduction thinking.
- **Scriptures Pavilion (藏经阁 · *Go Library & Compendium* in Classic):**
  - **Dual-Depth Reading (`Simple` ↔ `Comprehensive`):** Every rule, tactic, and strategic principle offers a quick beginner plain-English summary alongside an expandable comprehensive technical breakdown.
  - **Slang & Terminology Glossary with Chinese Characters (中文) + Pinyin & Japanese/English:** Covers living Go vocabulary with original hanzi for quick lookup—e.g. **围棋** (*Wéiqí*), **气** (*qì*, liberties), **打吃** (*dǎchī* / *atari*), **劫** (*jié* / ko), **两眼活棋** (*liǎngyǎn*, two-eye life), **征子** (*zhēngzǐ*, ladder), **枷吃** (*jiāchī*, net / *geta*), **倒扑** (*dàopū*, snapback), **虎口** (*hǔkǒu*, tiger's mouth), **空三角** (*kōngsānjiǎo*, empty triangle), **手筋** (*shǒujīn* / *tesuji*), **先手 / 后手** (*xiānshǒu* / *hòushǒu*, *sente*/*gote*), **官子** (*guānzǐ*, endgame), and **脱先** (*tuōxiān* / *tenuki*).
  - **History of Weiqi (围棋史):** From ancient Chinese origins and the Four Scholarly Arts (**琴棋书画**) through classical Tang/Song/Edo masters to modern neural engines (`AlphaGo`, `KataGo`).
  - **Master Wisdom, Proverbs & Classic Humor (棋谚与趣闻):** Timeless sayings from renowned masters (*"Haste loses stones"*, *"The enemy's key point is my key point"*, famous Go proverbs) paired with classic Weiqi wit and anecdotes—also available as an **optional situational pool** so Flow 2 mentors and Flow 3 opponents can naturally drop apt proverbs or dry Go humor during live matches.
- **Atmosphere Adaptation:** Written with wry cultivation analogies in Xianxia mode (*"A group without two eyes is merely a wandering rogue cultivator waiting for a tribulation"*), or crisp Go terminology in Classic mode.

### Flow 2 — Guided Cultivation *(Interactive AI Tutor)*
Live practice matches where your AI opponent is simultaneously your sparring partner and active coach:
- **Interactive Teaching Loop:**
  - Play as **Black or White** cleanly at your chosen challenge rank (`20k` beginner up to `9d` via **`KataGo + Human-SL`**) across `9×9`, `13×13`, or `19×19`, with optional **handicap stones / reverse komi** and **half-turn `Undo` takebacks**.
- **Recommendation Exposure Telemetry & Unassisted Coaching (`M8-1 (Recommendation telemetry & unassisted coaching)`):** Turning **Recommend** off switches ordinary turn and question prompts into **`Unassisted Play Mode (Board Recommendations OFF)`** (including mid-game `Review Game` requests while active play continues; full coordinate reviews unlock once scoring or finished), instructing the mentor to teach via concepts, threats, and directional principles without leaking exact next-move coordinates. Per-turn exposure (`revealedDuringTurn`, `shownAtCommit`, `shownCoords`, `maxCountShown`, `matchedShownCoord`) is recorded locally so future `M9 (Historical intelligence pipeline)` assessments can distinguish unassisted comprehension from assisted play.
  - **Visual Board Coaching:** Highlights threats (`Liberties` / orange atari rings), weak shapes, and configurable **`3 / 5 (default) / 7 / 9` grade-colored candidate intersections**. Recommendation rings use seven point-loss tiers from **Gold → Purple → Blue → Green → Grey → Light Red → Dark Red** shared with Turn Timeline tags, Chronicles badges, and the dynamic `ⓘ` board-size legend (`9×9`, `13×13`, `19×19`). Exceptional played moves can earn a separate **Platinum `Brilliant`** badge.
  - **Unified Coaching & On-Demand `More ▾` Aids:** Rather than repeating duplicate coaching tip boxes on every turn or direct question, tactical reasoning flows directly inside one cohesive persona reply—supplemented by pre-move **`Elder` / `Hint`**, **`More ▾` → `Ask Why`**, **`Coaching Tip`**, **`Review Game`**, and **`Learn: <topic>`** Codex deep links.
  - **Enriched Analysis & Contextual Study Actions (`#10 (Enriched analysis and Daoist intent)`):** Enabled by default via a single **`Enriched Analysis`** toggle in Flow 2 / Flow 3 setup and `MatchSettingsDrawer` (zero extra engine/LLM calls on ordinary turns). When ON, `More ▾` adds ghost-stone-preserving quick-study buttons (`Why <topRec>?`, `Compare <ghost> vs <topRec>` when previewing an empty intersection, and `Why did you play <aiMove>?` grounded in a retrospective Move Intent Card). When **Recommend** is OFF during active play, recommendation-based study actions hide automatically and mid-game **`Review Game`** stays conceptual without leaking empty-intersection coordinates (`Recommend` also disables temporarily with a touch-visible status note while an `Ask` request is in flight).
  - **Conversational Q&A:** Attach any question in the turn message bubble (*"Why couldn't I cut at D5?"*, *"Is this group alive?"*, or *"What did I miss 10 moves ago?"*) and receive a direct answer grounded in full match history and board state.
- **Mentor Roles (Selectable, Default = Sect Master):**
  - *Default — Dry Sect Master:* Deadpan, understated, surprisingly patient beneath gruff sarcasm (channeled in the dry, grounded spirit of a weary seventh-peak master—**100% spoiler-free** unless you explicitly enable Spoiler Mode).
  - *Gentle Academy Elder:* Encouraging, step-by-step explanations ideal for first-day beginners.
  - *Eccentric Daoist Grandmaster:* Teaches via absurd metaphors and sudden sharp tactical quizzes.
  - *Classic Go Sensei (Generic Mode):* Clear, warm, zero-lore Go instruction.

### Flow 3 — Daoist Duel *(Free Play & Turn-Aware Banter)*
Unscripted games where strategy, humor, storytelling, and personality collide on every single turn:
- **Every Turn Tells a Story:** Your stone and your message go together; the opponent replies with their stone, mood shift, and dialogue—with full memory of every earlier joke, remark, and engine-annotated turning point in the game.
- **Player Message Bubble:** Before confirming your stone, you can optionally (or playfully!) include:
  - thoughts on your move (*"I definitely meant to build influence here and didn't misclick."*),
  - a question about Go or philosophy (*"Senior, is greed in the corner a sign of weak Dao heart?"*),
  - callbacks to earlier turns (*"You laughed 12 moves ago—look at that group now!"*),
  - or an attempt to crack a joke / bluff the opponent.
- **Turn-Quality-Aware Opponent Reactions:** Backed by full `KataGo + Human-SL` telemetry, the opponent knows both objectively how strong the move was (`scoreLoss`, best alternatives) and how human/surprising it looked (`humanPolicy`):
  - **Brilliant / Sharp Move:** Raised eyebrow, reluctant respect, dropping an anecdote about an ancient match.
  - **Solid / Calm Move:** Philosophical commentary, quiet tea-sipping banter, story continuation.
  - **Inaccuracy / Greed:** Amused teasing, warning proverb, probing follow-up move.
  - **Catastrophic Blunder / Self-Atari:** Spit-take humor, dramatic sigh, deadpan roast (*"Fellow Daoist, did you just sacrifice three spirit veins for a single pebble?"*), or smug Young Master gloating.
  - **Huge Capture / Ko Madness:** Dramatic escalation, environment shimmer, heightened banter.

### Local 2-Player Pass & Play *(`M7-1 (Local Human vs. Human Pass-and-Play)`)*
Play face-to-face or pass-and-play on a single shared device across `9×9`, `13×13`, or `19×19`:
- **Full Deterministic Go Rules & Scoring:** Alternates Black and White human moves cleanly (`aiMoveGtp: null`, no AI opening stone on handicap games) with all 5 rulesets, PSK/ko/suicide/capture enforcement, half-move `Undo`, `Liberties` & **7-tier Gold → Dark Red** `Recommend` hints (`3 / 5 (default) / 7 / 9` candidates), `Auto-Mark` dead-stone scoring, `.sgf` export (`PB[Black]PW[White]`), timeline scrubbing, and 3D / Top-Down / `2D Clarity` views.
- **Persona Referee & Commentator:** Choose any mentor or opponent persona to watch the match as a ringside referee (`Active`, `Mistakes only`, `On demand`, or `Off` commentary) plus mid-turn `Ask`, `Hint`, `Coaching Tip`, `Ask Why`, and post-game `Review Game`.
- **Endgame `Pass ★` & Rank-Tuned Recommendations:** When the board is settled and `PASS` is optimal or co-optimal, **Dao of Go** highlights **`Pass ★`** (with a gold dot and screen-reader description on the mobile `More ▾` trigger) instead of promoting low-visit Chinese Area self-atari throw-ins, while keeping genuine top-ranked board moves when `PASS` is only co-optimal. Pre-game Setup and `MatchSettingsDrawer` expose **`Recommendation Level`** (`Superhuman` default or `20k`–`9d` Human-SL), kept independent from the match's move-assessment rank and live-recomputed on change.
- **Closing the game.** A settled second pass can earn `Pass ★` and a grade based on the agreed dead stones. You can leave those stones in place without a phantom Tromp-Taylor loss. AGA requires White to pass last. If chains, territory or seki tax remain unclear, ordinary engine analysis applies. Confirm the dead groups before finalizing.
- **Saved play.** The sole game store is `SqliteGameRepository` (`node:sqlite`, `SQLITE_SCHEMA_VERSION = 2`). It opens `data/dao-of-go.sqlite` by default. Individual games can still be exported as `.sgf`.

### Commentary Frequency (`Off`) & Orthogonal Remark Style *(`M7-2 (Global short turn remarks mode)`)*
`Coaching Frequency` / `Referee Commentary` controls **whether** automatic turn remarks run, while `Remark Style` stays strictly **orthogonal** and controls **tone/length** (including on explicit non-review `Ask` replies):
- **Commentary Frequency / Referee Commentary:**
  - **`Active`:** Comment/coach on every turn.
  - **`Mistakes only`:** Comment on inaccuracies, mistakes, blunders, self-atari, big captures, or turns with an attached player note.
  - **`On demand`:** In **2P Local**, stays silent on regular moves and only replies when a player attaches a note to `Place` or invokes `Ask` / `Hint` / `Coaching Tip` / `Ask Why` / `Review Game`. In **AI matches (`tutor`/`duel`)**, disables unsolicited coaching tips while the opponent still delivers in-character turn banter.
  - **`Off` (`off`):** Skips ALL automatic turn LLM calls across AI and 2-Player modes (even when a note is attached to `Place`) so moves never wait on the LLM. Deterministic engine analysis, Undo candidate variation, double-pass scoring notices, and on-demand `Ask`, `Hint` / `Consult Elder`, `Ask Why`, `Coaching Tip`, `Review Game`, and post-game reviews remain active. Toggleable in pre-game Setup, `MatchSettingsDrawer`, the 1-tap `Remarks` pill (`>= 1024px`), or `More ▾ → Turn Remarks` (`< 1024px`, remembering the last active frequency in `localStorage`).

| Situation | `On demand` | `Off` |
| --- | --- | --- |
| **vs. AI — normal turn (no note)** | Calls the LLM every turn for in-character banter/reactions, with no unsolicited coaching | Zero LLM calls — AI plays its KataGo move immediately with no banter and no wait |
| **2P Local — normal move / mistake / blunder (no note)** | Silent (zero LLM calls) | Silent (zero LLM calls) |
| **2P Local — placing a stone with a typed note attached** | Calls the LLM so the referee replies to your note | Silent (your note is still saved to the timeline, zero LLM calls) |
| **Explicit `Ask`, `Hint` / `Elder`, `Ask Why`, `Coaching Tip`, `Review Game`** | Works normally | Works normally |

- **Remark Style (Orthogonal):**
  - **`Standard`:** Full in-character replies and tactical explanation woven into one natural message.
  - **`Short & Witty` (`short_subtext`):** 1–2 crisp, punchy sentences carrying subtle hidden meaning or dry subtext tailored to the active persona (and keeps non-review `Ask` replies concise at 2–4 sentences) while strictly honoring `Xianxia`/`Classic` isolation and default-OFF `D8 (Spoiler Mode toggle)`.

### Opponent / Mentor Rank vs. Board Recommendation Level *(Orthogonal)*
Three distinct controls stay intentionally independent during live play:
1. **Opponent / Mentor Strength (`Rank Override` / `humanSLProfile`):** Controls the rank the AI actually plays at (`20k`–`9d` via `KataGo + Human-SL` policy sampling).
2. **Board `Recommendation Level` (`recommendationProfile`):** Controls the grade-colored rings and `Pass ★` suggestions shown to **you** (`Superhuman` default, or any `20k`–`9d` Human-SL rank). For example, you can play an **`18k` mentor/opponent** while viewing **`9d` or `Superhuman` board recommendations** (or vice versa). *(Prior to adding this selector, board recommendations were implicitly always `Superhuman` and independent of the mentor/opponent rank.)* When **Recommend** is ON in Tutor, 2P Local, or `Ask`, the mentor LLM sees those same configured board hints so explanations match the colored rings on your board; when **Recommend** is OFF, exact coordinates are omitted under `Unassisted Play Mode`.
3. **Move Quality Assessment (`playerAssessment`):** Always runs KataGo's objective evaluation anchored to the match's rank so changing `Recommendation Level` never shifts move grades (`brilliant` / `good` / `mistake` / `blunder`).

---

## 3. Entry Screen, Flow Setup & Saved Games Hub

When opening **Dao of Go**, players land on a calm, spoiler-free Sanctuary Hall styled in a **board-aligned Azure Glass palette** with two switchable appearance modes (**Azure Dark Pavilion** default and **Azure Light Pavilion**, orthogonal to the Xianxia/Classic copy toggle), serving both **new journeys across the 3 flows** and their **Saved Games / Match Ledger**:

### A. Entry Hub & Saved Games Ledger (`GET /api/games`)
- **Four Sanctuary Hall Portals** at the top:
  1. **Flow 1 — Interactive Codex** *(learn by tapping glass trials)*
  2. **Flow 2 — Guided Cultivation / Guided Tutor** *(practice with a teaching mentor, takebacks, handicap, and board hints)*
  3. **Flow 3 — Daoist Duel / Focused Sparring** *(competitive story-driven match, banter memory, and challenge opponents)*
  4. **2P Local — Pass & Play** *(local Black vs. White pass-and-play with optional referee commentary)*
- **Saved Games / Match Ledger:** Displays started & finished matches (`Playing`, `Scoring`, `Won · B+6.5`, `Lost · W+2.5`, `Draw`) with Flow badge, opponent/mentor name, board size (`9×9`/`13×13`/`19×19`), move count, and quick actions (**Continue**, **Review SGF / Board Replay**, **Export `.sgf`**). Includes **mode filter pills** with live counts (`All`, `Guided Cultivation` / `Guided Tutor`, `Daoist Duel` / `Focused Sparring`, `Pass & Play (2P)` / `Local 2-Player`) and **orthogonal pagination** (`5 / 10 (default) / 20 / 50 / 100` per page, persisted in `localStorage`, omitting `All` to keep mobile/iPad DOM crisp, with polite status range announcements and `← Prev` / `Next →` navigation).

### B. Flow-Distinct Pre-Game & Trial Setup
- **Flow 1 (`Interactive Codex`) — *Dedicated Full-Page Codex & Scriptures Pavilion* (`?view=codex`, Zero Match Setup Friction):**
  - Selecting Flow 1 navigates into its own full page featuring interactive `CodexBoard` trials (opening with the `9×9` 1-liberty capture puzzle and spanning **22 rules, tactics, and strategy lessons** across `9×9`, `13×13`, and `19×19`, including two eyes, false eyes, ladders, ladder breakers, nets, snapbacks, kosumi, ponnuki, cutting/connecting, corners-sides-center, bases, sente/tenuki, and endgame) plus the **Scriptures Pavilion (藏经阁)**—featuring `Simple` / `Comprehensive` reading guides across **8 chapters**, a **28-term Chinese-character (中文) slang & terminology glossary** with pinyin and Japanese equivalents, **4 Weiqi history epochs**, and **20 master wisdom & humor entries**—plus `localStorage` mastery badges and a **"Practice This in Guided Training →"** bridge into Flow 2. When opened mid-match, Codex appears in an accessible modal overlay (`Escape` / `← Return to Match`) preserving camera, ghost stone, and unsent drafts.
- **Flow 2 (`Guided Cultivation` / `Guided Tutor`) — *Closeable Courtyard Training Setup*:**
  - Opens on demand from Sanctuary Hall (default closed; dismissible via **`Close`**, **`Cancel`**, or **`Escape`**). Emphasizes patience and experimentation: Mentor selector (default **Seventh-Peak Dry Master**, or Classic coach), recommended **`9×9`** default (`13×13` / `19×19` selectable), **Ruleset picker** (`Chinese Area`, `AGA`, `Japanese Territory`, `New Zealand`, `Tromp-Taylor`), **Handicap** (human plays Black with `2`–`4` stones and AI opens White, or reverse setup when choosing White) & half-integer validated **Komi** (`-99.5` to `99.5`), **Rank Override**, **Coaching Frequency** (`Active` default, `Mistakes only`, `On demand`, `Off`), **Remark Style** (`Standard` / `Short & Witty`, orthogonal to commentary frequency), **Recommended Moves** (`3` / `5 (default)` / `7` / `9`), **Recommendation Level** (`Superhuman` default or `20k`–`9d` Human-SL), **`Enriched Analysis`** (ON by default for both new and existing games; toggleable anytime mid-game in Settings), **Atmosphere (`Xianxia` / `Classic`)**, default-OFF **`Spoiler Mode`**, and **AI Provider / Model / Thinking (`agy`, `codex`, Ollama, BYOK, or Offline Demo)**.
- **Flow 3 (`Daoist Duel` / `Focused Sparring`) — *Closeable Challenge Hall Arena Setup*:**
  - Also opens on demand and closes cleanly via `Close` / `Cancel` / `Escape`: **Curated Opponent** pool (`Core` or `All`) OR **Roll Fresh Cultivator** procedural generator, **`19×19` / `13×13` / `9×9`** arena size, **Challenge Rank Override**, **Ruleset**, **Arena Backdrop** preview (`Astral Starry Void`, `Dark Void Minimal`, `Nine Serenities Abyss`, `Moonlit Jade Pavilion`, `Classic Obsidian Zen`), **Coaching Cap** (`Mistakes only` default, `Active`, `On demand`, `Off`), **Remark Style** (`Standard` / `Short & Witty`, orthogonal), **Recommended Moves** (`3` / `5 (default)` / `7` / `9`), **Recommendation Level** (`Superhuman` default or `20k`–`9d` Human-SL), **`Enriched Analysis`** (ON by default, toggleable anytime mid-game in Settings), **Atmosphere & Spoiler Toggle**, and **AI Provider / Model / Thinking**.

---

## 4. Turn-by-Turn Gameplay Loop

1. **Pre-Game Setup / Resume:** Choose Flow (`Codex` / `Guided Cultivation` / `Daoist Duel` / `M7-1 (Local Human vs. Human Pass-and-Play)`), Board Size (`9×9` / `13×13` / `19×19`), **Engine & Challenge Mode** (`KataGo + Human-SL` rank `20k`→`9d`, `KataGo Standard`, or `Offline Demo`), optional **Handicap / Reverse Komi**, Ruleset, Theme (`Xianxia` or `Classic`), Backdrop, Persona / Referee, Settings (**Spoiler Mode OFF by default**), and AI (`Provider`, `Model`, `Thinking Level`).
2. **3D Duel View (or Optional 2D Clarity Mode):** Observe the glossy black & white glass board angled across a starry void or pavilion, with the opponent's presence seated across from you and the dialogue scroll beside/below. (In the background, KataGo speculatively evaluates the current position while you think.)
3. **Optional Top-Down Flip for Placement:** Tap the **Top-Down Surface** button (especially helpful on iPhone Max, iPad, or `19×19` boards). The camera smoothly glides directly overhead into a crisp top-down view (with pinch-zoom, drag-loupe, and arrow nudge on phones).
4. **Aim & Preview:** Tap or hover an intersection to preview a translucent **ghost glass stone** with coordinate readout (`D4`, `Q16`). Adjust freely before confirming.
5. **Attach Your Message:** Type a thought, question, callback, or joke into the compact turn message bubble (or leave blank for a silent stone).
6. **Confirm Turn:** Tap **Place Stone & Send** (or **Pass**).
   - If **Auto-Flip-Back** is enabled, the camera smoothly returns to `Duel 3D` (or press the same flip button anytime).
7. **Deterministic Evaluation, Instant Counter-Move & Streaming Banter:**
   - `packages/go-core` validates legality (returning clear teaching reasons on ko/suicide/occupied), resolves captures, and updates superko history.
   - **Engine / Move Branch:** For AI games, `KataGo + Human-SL` scores the player's move (`scoreLoss`, `humanPolicy`, alternatives) and selects the opponent's calibrated move immediately (and extracts post-AI `recommendedNextMoves`). For `M7-1 (Local Human vs. Human Pass-and-Play)`, the server skips AI stone selection (`aiMoveGtp: null`), scores the human move, and alternates cleanly to the next human player while gating optional referee commentary via `coachingFrequency`.
   - **Narration & Reveal:** Once engine work commits, the AI model receives the **full verbatim banter history + full ordered turn annotations + current labeled board & recent transitions** (with suggested continuations omitted when board recommendations are OFF in ordinary turns) and returns the character's reply—synchronized on screen with the AI stone reveal. Zero-commentary local turns finish cleanly without an unnecessary narration call.
   - **Undo & Review:** Half-turn or full-turn `Undo` recomputes deterministic history via `GoGameSession` (preserving an AI opening stone when the AI moved first, such as handicap games).
8. **End-of-Game Scoring (`Chinese Area`, `AGA`, `Japanese Territory`, `New Zealand`, `Tromp-Taylor`):** After passing to end play (including AGA's White final pass and pass-stone symmetry), `KataGo` `ownership` pre-marks dead groups for confirmation (with dispute-and-resume on the board and Japanese seki detection), and completed games persist locally for replay and `.sgf` export.

---

## 5. Curated Opponent Roster, Procedural Generator & Spoiler Toggle

### Settings → Spoiler / Novel Lore Toggle *(OFF by Default)*
- **Spoiler Mode OFF (Default):** All curated novel-inspired characters and prompts capture **surface tone, comedy, and early/timeless archetype only**—zero plot spoilers, secret identities, or late-book events.
- **Spoiler Mode ON (Opt-In Reminiscence):** You can turn **Spoiler / Reminiscence Mode ON** directly in Settings, with no reading-log, completion, or per-series access requirement to let matching personas weave affectionate deep-lore jokes, shared memories, and late-story callbacks into your post-read Go duels.

### Curated Xianxia Roster (`M1-4 (Curated Xianxia roster)` — Converged Spec)

> **Canonical Spec & Runtime Package:** See [docs/fellow-daoists-roster.md](./fellow-daoists-roster.md) for the complete durable roster specification (**5 Flow 2 mentors** including `rank_9d` Big Senior Sister with playful `"Please go easy on <name>"` rank-override framing, **12 Flow 3 core opponents**, and **4 staged reserves** across `rank_20k`–`rank_9d`, with individualized Classic counterparts and single-toggle `D8 (Spoiler Mode toggle)` guarantees) and [fellow-daoists/README.md](../fellow-daoists/README.md) for the converged TypeScript schema, helpers, and `roster.v1.json` catalog.

| Archetype / Character Seed | Vibe & Comedy Style | Go Personality |
| --- | --- | --- |
| **Seventh-Peak Dry Master** *(Default Flow 2 Mentor)* | Deadpan, pragmatic, terrifyingly observant, secretly protective, perpetually unimpressed by flashy bluffs. | Punishes overextension cleanly; teaches fundamentals with dry one-liners. |
| **Old Monster of the Nine Serenities** | Ancient, grumpy, claims every move reminds him of a rival from 3,000 years ago; dramatic nostalgia. | Loves thick, heavy center frameworks and crushing captures. |
| **Absent-Minded Apothecary Scholar** | Compares shapes to alchemy furnaces and unstable pills; gets excited when boards "explode." | Plays tricky tactical fights and unexpected attachments. |
| **Scheming Sect Master** | Polite smiles hiding seven layers of traps; speaks in gentle proverbs right before cutting your groups. | Patient territorial traps, calm endgame squeezing. |
| **Melodramatic Young Master** | Overconfident, calls every decent play "a mere parlor trick," panics humorously when losing. | Aggressive corner invasions and dramatic tenuki (playing elsewhere). |
| **Diligent Outer-Sect Junior** | Eager, nervous, takes notes on *your* blunders thinking they must be profound secrets. | Straightforward solid shapes; ideal friendly sparring partner. |
| **Tea-House Daoist Storyteller** | Spins tall tales between moves; turns every ko fight into a cliffhanger chapter. | Balanced, poetic, narrative-driven play. |
| **Spirit-Stone-Obsessed Senior Brother** | Evaluates every intersection strictly by profit and territory; groans at inefficient empty triangles. | Hyper-greedy territorial endgame specialist. |
| **Curated Novel-Inspired Guests** *(`M1-4 (Curated Xianxia roster)`)* | Handpicked iconic archetypes inspired by beloved Xianxia/xuanhuan novels (e.g., cautious steady-hand senior, shameless bargain-hunter rogue cultivator, aloof sword prodigy), **spoiler-free by default** with optional post-read reminiscence packs. | Distinct quirks, signature catchphrases, and opening preferences. |

### Procedural Cultivator Generator
Generate fresh opponents on demand by combining:
- **Realm / Rank** (Qi Condensation Rookie → Nascent Soul Old Freak, mapped cleanly to `Human-SL` strength tiers!),
- **Sect / Background** (Pill Pavilion, Sword Valley, Ghost Market, Forgotten Peak),
- **Personality Quirk** (Overly Suspicious, Tea Snob, Compulsive Storyteller, Deadpan Minimalist),
- **Play Tendency** (Territory Hound, Moyo Dreamer, Fight-First Brawler, Trickster).

### Classic / Generic Mode Personas
When Xianxia mode is toggled **OFF**, personas map seamlessly to relatable Go archetypes (*Warm Club Instructor*, *Quiet Café Regular*, *Sharp Tactical Tactician*, *Storytelling Veteran*, *Analytical Tournament Rival*).

---

## 6. Visual Backdrops & Glass Aesthetic

- **Board & Stones:** High-gloss smoked obsidian/frost glass board slab (`#080b10` clearcoat field) wrapped in chamfered crystal glass with crisp silver grid lines, glowing star points (`hoshi`), and cool azure-glass specular highlights, topped with biconvex glossy black and milky-white crystal stones (`InstancedMesh` Fresnel crystal).
- **UI Appearance Themes (Aligned to the 3D Glass Board Palette):**
  - **Azure Dark Pavilion** *(Default dark theme)* — Translucent smoked-obsidian & deep charcoal-slate glass surfaces (`#080b10` / `#10141b`), hairline silver borders, cool cyan/azure crystal highlights, and high-contrast porcelain text.
  - **Azure Light Pavilion** *(Light theme)* — Translucent mist-azure / frosted glacier-porcelain cards with deep slate-ink typography, delicate silver-blue dividers, and cool crystal-azure accents harmonizing with the 3D glass goban without harsh stark white glare.
- **Selectable Backdrops:**
  1. **Astral Starry Void** — Deep space darkness with slowly drifting starlight and faint cosmic nebula depth.
  2. **Dark Void Minimal** — Ultra-clean near-black void spotlighting pure glass reflections.
  3. **Nine Serenities Abyss** — Subtle emerald/violet mist wisps beneath a suspended glass slab.
  4. **Moonlit Jade Pavilion** — Warm lantern reflection accents against dark night sky.
  5. **Classic Obsidian Zen** *(Generic default)* — Crisp studio dark-slate tabletop lighting.
