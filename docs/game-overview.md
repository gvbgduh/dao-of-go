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

### Flow 1 — Interactive Codex *(Rules, Tactics & Concepts)*
An optional, always-accessible visual reference and playground for learning Go without reading dry walls of text:
- **Interactive Micro-Lessons:** Tap directly on glowing glass mini-boards and full `9×9` / `13×13` / `19×19` boards to test moves and see immediate visual consequences.
- **Curriculum Tiers:**
  - *Foundation Scrolls (Rules):* Alternating turns, intersections (not squares), liberties, capture, atari, forbidden suicide, ko rule, pass & territory counting.
  - *Sect Basics (Tactics & Shape):* Two eyes (life & death), false eyes, ladders, nets (geta), snapbacks, cutting vs. connecting, tiger's mouth, bamboo joint, empty triangle (and why elders groan at it).
  - *Elder Mysteries (Strategy):* Corners → sides → center priority, base & eye space, sente vs. gote (initiative), thick vs. thin shape, influence vs. territory, basic invasion/reduction thinking.
- **Atmosphere Adaptation:** Written with wry cultivation analogies in Xianxia mode (*"A group without two eyes is merely a wandering rogue cultivator waiting for a tribulation"*), or crisp Go terminology in Classic mode.

### Flow 2 — Guided Cultivation *(Interactive AI Tutor)*
Live practice matches where your AI opponent is simultaneously your sparring partner and active coach:
- **Interactive Teaching Loop:**
  - Plays cleanly at an approachable pace across `9×9`, `13×13`, or `19×19`.
  - Evaluates each player move using the deterministic Go rules & position assessor.
  - **Visual Board Coaching:** Highlights threats (glowing atari rings), weak shapes, missed captures, or up to 2–3 recommended alternative intersections directly on the glass surface, paired with plain-English explanation of *why* and *how to avoid the error next time*.
  - **Pre-Move Hint / "Consult Elder":** Ask for a nudge before committing a stone without spoiling the whole move immediately.
  - **Conversational Q&A:** Attach any question in the turn message bubble (*"Why couldn't I cut at D5?"*, *"Is this group alive?"*) and receive an answer grounded in the exact board state.
- **Mentor Roles (Selectable, Default = Sect Master):**
  - *Default — Dry Sect Master:* Deadpan, understated, surprisingly patient beneath gruff sarcasm (channeled in the dry, grounded spirit of a weary seventh-peak master—**100% spoiler-free** unless you explicitly enable Spoiler Mode after finishing the novel).
  - *Gentle Academy Elder:* Encouraging, step-by-step explanations ideal for first-day beginners.
  - *Eccentric Daoist Grandmaster:* Teaches via absurd metaphors and sudden sharp tactical quizzes.
  - *Classic Go Sensei (Generic Mode):* Clear, warm, zero-lore Go instruction.

### Flow 3 — Daoist Duel *(Free Play & Turn-Aware Banter)*
Unscripted games where strategy, humor, storytelling, and personality collide on every single turn:
- **Every Turn Tells a Story:** Your stone and your message go together; the opponent replies with their stone, mood shift, and dialogue.
- **Player Message Bubble:** Before confirming your stone, you can optionally (or playfully!) include:
  - thoughts on your move (*"I definitely meant to build influence here and didn't misclick."*),
  - a question about Go or philosophy (*"Senior, is greed in the corner a sign of weak Dao heart?"*),
  - or an attempt to crack a joke / bluff the opponent.
- **Turn-Quality-Aware Opponent Reactions:** Backed by the deterministic Go position assessor, the opponent actually *knows* what just happened on the board:
  - **Brilliant / Sharp Move:** Raised eyebrow, reluctant respect, dropping an anecdote about an ancient match.
  - **Solid / Calm Move:** Philosophical commentary, quiet tea-sipping banter, story continuation.
  - **Inaccuracy / Greed:** Amused teasing, warning proverb, probing follow-up move.
  - **Catastrophic Blunder / Self-Atari:** Spit-take humor, dramatic sigh, deadpan roast (*"Fellow Daoist, did you just sacrifice three spirit veins for a single pebble?"*), or smug Young Master gloating.
  - **Huge Capture / Ko Madness:** Dramatic escalation, environment shimmer, heightened banter.

---

## 3. Turn-by-Turn Gameplay Loop

1. **Setup / Resume:** Choose Flow (`Codex` / `Guided Cultivation` / `Daoist Duel`), Board Size (`9×9` / `13×13` / `19×19`), Theme (`Xianxia` or `Classic`), Backdrop, Persona, Settings (**Spoiler Mode OFF by default**), and AI (`Provider`, `Model`, `Thinking Level`).
2. **3D Duel View:** Observe the glossy black & white glass board angled across a starry void or pavilion, with the opponent's presence seated across from you and the dialogue scroll beside/below.
3. **Optional Top-Down Flip for Placement:** Tap the **Top-Down Surface** button (especially helpful on iPhone Max, iPad, or `19×19` boards). The camera smoothly glides directly overhead into a crisp top-down view.
4. **Aim & Preview:** Tap or hover an intersection to preview a translucent **ghost glass stone** with coordinate readout (`D4`, `Q16`). Adjust freely before confirming.
5. **Attach Your Message:** Type a thought, question, joke, or bluff into the compact turn message bubble (or leave blank for a silent stone).
6. **Confirm Turn:** Tap **Place Stone & Send** (or **Pass**).
   - If **Auto-Flip-Back** is enabled, the camera smoothly glides back to the 3D Duel perspective (you can also toggle manually anytime with the same flip button).
7. **Deterministic Evaluation & AI Response:**
   - The deterministic rules engine validates legality, resolves captures/ko, and computes tactical facts.
   - The open-source position assessor scores move quality and candidate variations.
   - The selected AI model receives the authoritative board + assessment + conversation history and returns a legal counter-move, mood state, and in-character message (plus visual coaching overlays in Flow 2).
8. **Stone Drop & Reply:** The opponent's glass stone lands cleanly on the board, board highlights/mood react, and the match JSON record persists locally.

---

## 4. Curated Opponent Roster, Procedural Generator & Spoiler Toggle

### Settings → Spoiler / Novel Lore Toggle *(OFF by Default)*
- **Spoiler Mode OFF (Default):** All curated novel-inspired characters and prompts capture **surface tone, comedy, and early/timeless archetype only**—zero plot spoilers, secret identities, or late-book events.
- **Spoiler Mode ON (Opt-In Reminiscence):** Once you finish reading a novel (such as *Beyond the Timescape*), you can flip **Spoiler / Reminiscence Mode ON** in Settings (globally or per finished series) to let matching personas weave affectionate deep-lore jokes, shared memories, and late-story callbacks into your post-read Go duels.

### Curated Xianxia Roster (Seed List — To Expand & Refine in `M1-4 (Curated Xianxia roster)`)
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
- **Realm / Rank** (Qi Condensation Rookie → Nascent Soul Old Freak),
- **Sect / Background** (Pill Pavilion, Sword Valley, Ghost Market, Forgotten Peak),
- **Personality Quirk** (Overly Suspicious, Tea Snob, Compulsive Storyteller, Deadpan Minimalist),
- **Play Tendency** (Territory Hound, Moyo Dreamer, Fight-First Brawler, Trickster).

### Classic / Generic Mode Personas
When Xianxia mode is toggled **OFF**, personas map seamlessly to relatable Go archetypes (*Warm Club Instructor*, *Quiet Café Regular*, *Sharp Tactical Tactician*, *Storytelling Veteran*, *Analytical Tournament Rival*).

---

## 5. Visual Backdrops & Glass Aesthetic

- **Board & Stones:** High-gloss smoked obsidian/frost glass board slab with subtly luminous etched grid lines and glowing star points (`hoshi`), topped with specular biconvex glossy black and milky-white glass stones.
- **Selectable Backdrops:**
  1. **Astral Starry Void** — Deep space darkness with slowly drifting starlight and faint cosmic nebula depth.
  2. **Dark Void Minimal** — Ultra-clean near-black void spotlighting pure glass reflections.
  3. **Nine Serenities Abyss** — Subtle emerald/violet mist wisps beneath a suspended glass slab.
  4. **Moonlit Jade Pavilion** — Warm lantern reflection accents against dark night sky.
  5. **Classic Obsidian Zen** *(Generic default)* — Crisp studio dark-slate tabletop lighting.
