import type { ThemeMode } from './types.js';

export type ReadingDepth = 'simple' | 'comprehensive';
export type ScriptureCategory = 'rules' | 'tactics' | 'strategy';

export interface ScriptureSection {
  readonly heading: Record<ThemeMode, string>;
  readonly simple: readonly string[];
  readonly comprehensive: readonly string[];
  readonly keyTakeaway: Record<ThemeMode, string>;
}

export interface ScriptureChapter {
  readonly id: string;
  readonly category: ScriptureCategory;
  readonly order: number;
  readonly title: Record<ThemeMode, string>;
  readonly subtitle: Record<ThemeMode, string>;
  readonly linkedLessonIds: readonly string[];
  readonly sections: readonly ScriptureSection[];
}

export const SCRIPTURE_CHAPTERS: readonly ScriptureChapter[] = [
  {
    id: 'rules-board-turns',
    category: 'rules',
    order: 1,
    title: {
      xianxia: 'Scroll I · The Starry Grid & Rhythm of Turns',
      classic: 'Chapter 1 · The Board, Intersections & Turn Order',
    },
    subtitle: {
      xianxia: 'Why stones settle on line crossings, and how Black and White measure patience.',
      classic: 'Where stones are placed, how turns alternate, and what passing means.',
    },
    linkedLessonIds: ['intersections-and-liberties'],
    sections: [
      {
        heading: {
          xianxia: 'Stones Rest on Crossings, Never Empty Squares',
          classic: 'Intersections, Not Squares',
        },
        simple: [
          'In Go (Weiqi), stones sit on the points where grid lines intersect—including the edges and corners—never inside the squares between lines.',
          'Once placed, a stone never slides or hops across the board; it stays anchored on its intersection until the end of the game or until it is captured.',
          'Three official board sizes exist: 9×9 (81 intersections, fast tactical skirmishes), 13×13 (169 intersections, balanced territory and fighting), and 19×19 (361 intersections, the full classical battlefield).',
        ],
        comprehensive: [
          'Every intersection has at most four orthogonal neighbors: up, down, left, and right along the grid lines. Diagonal neighbors do not touch along lines and therefore never share liberties or form connected groups.',
          'Corner intersections have only two adjacent lines, edge intersections have three, and interior intersections have four—which is why corners are easiest to surround and secure.',
          'Nine star points (hoshi) on 19×19, five on 13×13, and five on 9×9 serve purely as visual landmarks and standard handicap placements; they confer no special rules bonus.',
        ],
        keyTakeaway: {
          xianxia: 'Read the lines, not the squares—a single misplaced crossing changes every neighboring breath.',
          classic: 'Stones go on line intersections and never move unless captured.',
        },
      },
      {
        heading: {
          xianxia: 'Alternating Breaths & Voluntary Passing',
          classic: 'Black Plays First, Alternating Turns & Passing',
        },
        simple: [
          'Black always plays the first stone on an even board, after which Black and White alternate placing one stone per turn.',
          'You never have to spend a stone if nothing useful remains: on any turn you may Pass instead of placing a stone.',
          'When both players pass one right after the other, the game ends and scoring begins.',
        ],
        comprehensive: [
          'Because Black moves first, Black enjoys a natural opening initiative. To keep even games fair, White receives komi (7.5 points under Chinese area rules on standard even boards) as compensation.',
          'In handicap games (where Black starts with 2 to 9 stones already placed on star points), White moves first and komi drops to 0.5 points to prevent draws.',
          'Passing is always legal during normal play, though in Chinese area scoring passing prematurely when contested points remain simply hands your opponent free intersections.',
        ],
        keyTakeaway: {
          xianxia: 'One stone per breath of the match; two consecutive passes close the duel.',
          classic: 'Players alternate placing one stone per turn until two consecutive passes end play.',
        },
      },
    ],
  },
  {
    id: 'rules-liberties-capture',
    category: 'rules',
    order: 2,
    title: {
      xianxia: 'Scroll II · Spirit Breaths (气) & Capturing',
      classic: 'Chapter 2 · Liberties, Chains, Atari & Capture',
    },
    subtitle: {
      xianxia: 'How stones draw breath from open points, unite into chains, and vanish when sealed.',
      classic: 'Counting liberties, connecting groups, spotting atari, and lifting captured stones.',
    },
    linkedLessonIds: ['capture-opener', 'intersections-and-liberties', 'save-atari-stone'],
    sections: [
      {
        heading: {
          xianxia: 'Counting Breaths (气) & Uniting Chains',
          classic: 'Liberties & Connected Groups',
        },
        simple: [
          'An empty intersection directly connected to a stone along a grid line (up, down, left, or right) is called a liberty (气, qì).',
          'A single stone in the center starts with 4 liberties; on an edge it has 3; in a corner it has only 2.',
          'Same-colored stones sitting next to each other along grid lines fuse into one chain (group) and share all of their liberties together.',
        ],
        comprehensive: [
          'Diagonal stones of the same color do NOT form a connected chain. An opponent can step between diagonals to cut them apart unless you reinforce the connection.',
          'Two stones touching orthogonally share 6 liberties in open space, while a solid four-stone block has 8 to 10 liberties. Extending a stone increases its liberties; playing in a tight crease lowers them.',
          'Because an entire connected chain rises or falls together, connecting a weak stone to a healthy neighbor immediately rescues it with the healthy neighbor’s extra liberties.',
        ],
        keyTakeaway: {
          xianxia: 'Orthogonal neighbors share one life-thread; diagonal stones only look close.',
          classic: 'Orthogonally adjacent stones share liberties as one group; diagonals do not.',
        },
      },
      {
        heading: {
          xianxia: 'Atari (打吃) & Lifting Prisoners (提子)',
          classic: 'Atari & Capturing Stones',
        },
        simple: [
          'When a stone or group drops down to just ONE remaining liberty, it is in atari (打吃, dǎchī)—meaning it can be captured on the very next move.',
          'When a player fills the final empty liberty of an opponent’s stone or group, those enemy stones are captured and immediately lifted off the board.',
          'To rescue a group in atari, you can extend onto its last liberty (if that gives 2+ new liberties), connect to a stronger friendly group, or capture an adjacent enemy group that is also in atari.',
        ],
        comprehensive: [
          'Before blindly extending an atari stone, always check whether the extension actually gains liberties. Running straight into a wall or the edge often creates a dead end with still only 1 liberty.',
          'In beginner games, players often say “Atari!” politely when threatening a capture—though in serious play you are expected to count your own liberties every turn.',
          'Sometimes the smartest answer to atari is to sacrifice the threatened stone intentionally while playing somewhere far more valuable!',
        ],
        keyTakeaway: {
          xianxia: 'One breath left means imminent peril—count before you extend, lest you trap yourself deeper.',
          classic: 'A group with one liberty is in atari; removing its last liberty captures the entire group.',
        },
      },
    ],
  },
  {
    id: 'rules-suicide-ko',
    category: 'rules',
    order: 3,
    title: {
      xianxia: 'Scroll III · Forbidden Suicide & The Eternal Ko (劫)',
      classic: 'Chapter 3 · Suicide Rule, Capture Exception & Ko',
    },
    subtitle: {
      xianxia: 'Why self-destruction is barred unless it strikes down an enemy, and why loops are broken.',
      classic: 'When zero-liberty moves are forbidden or legal, plus ko and positional superko.',
    },
    linkedLessonIds: ['suicide-capture-exception', 'ko-rule'],
    sections: [
      {
        heading: {
          xianxia: 'No Self-Extinction—Except Through Capture',
          classic: 'Forbidden Suicide & The Capture Exception',
        },
        simple: [
          'You cannot place a stone on an intersection where your stone (or resulting connected group) would have zero liberties left—that is illegal suicide.',
          'Crucial exception: if placing that stone immediately removes the LAST liberty of one or more enemy stones, the enemy stones are captured FIRST! Your stone survives with the newly opened liberties, so the move is 100% legal.',
        ],
        comprehensive: [
          'Order of resolution is everything: (1) Place the stone, (2) check whether any adjacent enemy groups now have zero liberties and remove them, (3) only then verify that your own stone’s group has at least one liberty.',
          'This capture exception makes two-eye life possible: an opponent cannot fill either of a group’s two true eyes unless filling one captures the whole group—which is impossible while the second eye still breathes.',
          'Notice also that filling the last liberty of your own friendly group without capturing anything is suicide and therefore illegal.',
        ],
        keyTakeaway: {
          xianxia: 'Stepping into the abyss is forbidden unless your landing sweeps the foe off the board first.',
          classic: 'Zero-liberty moves are illegal suicide—unless they immediately capture enemy stones.',
        },
      },
      {
        heading: {
          xianxia: 'Ko (劫) & Positional Superko',
          classic: 'The Ko Rule, Ko Threats & Superko',
        },
        simple: [
          'A ko (劫, jié) happens when one player captures a single stone in a spot where the opponent could immediately capture a single stone right back, recreating the exact previous board position forever.',
          'To stop infinite back-and-forth loops, the opponent CANNOT recapture on the very next turn. First they must play somewhere else on the board—ideally a forcing threat called a ko threat (劫材).',
          'If the first player answers the ko threat, the board has changed, so now the ko may be retaken!',
        ],
        comprehensive: [
          'Chinese and KataGo area rules enforce Positional Superko (PSK): no player may make a move that recreates ANY board stone arrangement seen earlier in the same game (passing is exempt).',
          'Because a ko fight alternates threats elsewhere with recaptures, evaluating how big the ko is versus the biggest ko threat on the board is one of Go’s richest tactical battles.',
          'Remember: ko does NOT apply when capturing 2 or more stones, or when recapturing leaves a different multi-stone shape (such as a snapback)—only repeating a whole-board position is forbidden.',
        ],
        keyTakeaway: {
          xianxia: 'A calamity cannot repeat in the same breath—strike elsewhere first to shift the board.',
          classic: 'You may not immediately recreate an earlier board position; play a ko threat elsewhere first.',
        },
      },
    ],
  },
  {
    id: 'rules-endgame-scoring',
    category: 'rules',
    order: 4,
    title: {
      xianxia: 'Scroll IV · Passing & Counting the Realm',
      classic: 'Chapter 4 · Ending the Game & Chinese Area Scoring',
    },
    subtitle: {
      xianxia: 'How two passes close a match, how dead stones clear, and how Chinese area scoring works.',
      classic: 'Consecutive passes, dead-group agreement, and Chinese area counting with komi.',
    },
    linkedLessonIds: ['area-scoring'],
    sections: [
      {
        heading: {
          xianxia: 'Sealing Borders & Removing Fallen Stones',
          classic: 'Two Passes & Dead vs. Living Stones',
        },
        simple: [
          'A game ends when all borders are closed, all shared neutral points (dame) are filled, and both players pass consecutively.',
          'At scoring time, any stones that clearly cannot avoid capture (dead stones) are removed without needing to spend extra moves capturing them—unless players disagree, in which case play resumes to prove it on the board.',
        ],
        comprehensive: [
          'In Chinese area scoring, filling neutral points (dame, single-point empty intersections touching both Black and White territory) actually gives you +1 point per stone placed on the board, so always fill dame before passing!',
          'In contrast, placing an extra stone INSIDE your own sealed territory adds +1 stone on the board while subtracting -1 empty territory point inside—so your net area score stays completely unchanged (though it can accidentally fill an eye if you are careless!).',
          'When players disagree about whether a group is dead or alive, Chinese area scoring handles disputes cleanly: simply resume play and capture or defend the group on the board—the area score does not punish extra defensive stones inside your own territory.',
        ],
        keyTakeaway: {
          xianxia: 'Claim neutral ground before passing, and never fear adding a safe defensive stone inside your own walls.',
          classic: 'Fill neutral points before passing; extra stones inside your own territory do not reduce Chinese area score.',
        },
      },
      {
        heading: {
          xianxia: 'Chinese Area Scoring + Komi',
          classic: 'Calculating Area Score & Komi',
        },
        simple: [
          'Your Chinese Area Score equals: (all your living stones on the board) + (all empty intersections completely surrounded by your stones).',
          'White then adds komi (usually 7.5 points on an even board) to compensate for playing second. Whoever has the higher total wins!',
        ],
        comprehensive: [
          'Because captured prisoners do not need to be counted separately under Chinese area scoring, every point on the board belongs either to Black (stone or surrounded empty point), White (stone or surrounded empty point), or neutral space (dame / seki shared points).',
          'If Black and White share a seki (mutual life), the shared liberties between them remain neutral and neither player scores those empty points, though both players still count their living stones on the board.',
          'The half-point in komi (7.5, or 0.5 in handicap games) guarantees a decisive winner without draws.',
        ],
        keyTakeaway: {
          xianxia: 'Living stones plus enclosed ground, balanced by komi—the whole board speaks clearly.',
          classic: 'Area score = living stones on the board + enclosed empty intersections (+ komi for White).',
        },
      },
    ],
  },
  {
    id: 'tactics-life-and-eyes',
    category: 'tactics',
    order: 5,
    title: {
      xianxia: 'Scroll V · The Secret of Two Eyes (两眼活棋)',
      classic: 'Chapter 5 · Life & Death: Two Real Eyes vs. False Eyes',
    },
    subtitle: {
      xianxia: 'Why two separate sanctuaries render a group unshakeable, and how fake eyes shatter.',
      classic: 'Why two independent eyes guarantee unconditional life, and how to spot false eyes.',
    },
    linkedLessonIds: ['two-eyes-life', 'false-eye-kill'],
    sections: [
      {
        heading: {
          xianxia: 'Two Eyes Defy Any Siege',
          classic: 'Why Two Separate Eyes Make a Group Uncapturable',
        },
        simple: [
          'An “eye” is an empty intersection (or small pocket) completely enclosed by one player’s connected stones.',
          'A group with only ONE eye can be captured: once the attacker surrounds the outside, filling that single eye captures the entire group.',
          'A group with TWO separate eyes can NEVER be captured! The attacker cannot play into either eye (suicide without capturing), and cannot play both at once.',
        ],
        comprehensive: [
          'To turn a single 3-point or 4-point internal space into two eyes, look for the vital dividing point in the middle. Playing the vital point splits one big eye into two independent eyes.',
          'Conversely, when attacking a group that only has 3 points in a line, the attacker’s vital move is often that very same center point—preventing the defender from ever making two eyes.',
          'Remember: “Your enemy’s vital point is your vital point.” Both life and death hinge on the exact same intersection.',
        ],
        keyTakeaway: {
          xianxia: 'One eye is merely a lingering breath; two true eyes grant immortality on the board.',
          classic: 'Two separate true eyes make a group permanently uncapturable.',
        },
      },
      {
        heading: {
          xianxia: 'Seeing Through False Eyes (假眼)',
          classic: 'Recognizing & Destroying False Eyes',
        },
        simple: [
          'A false eye looks like an eye at first glance, but its surrounding wall stones are NOT actually connected to one another—the opponent controls the diagonal corner(s) around it.',
          'If the opponent threatens one of the disconnected wall stones in atari, the defender is forced to fill their own false eye to connect, collapsing the eye completely!',
        ],
        comprehensive: [
          'Quick diagonal test: count how many diagonal corners adjacent to an eye are occupied by the opponent. On the center of the board, if 2 or more diagonals are controlled by the enemy (or 1+ diagonal on the edge/corner), check carefully whether your surrounding stones can really link up!',
          'A group with one real eye and one false eye is dead unless it can either escape, capture an attacking wall stone, or turn the false eye into a real one by capturing the enemy stone on the diagonal.',
          'Seki (双活, mutual life) is the rare exception where two opposing groups share liberties and neither can capture the other without getting captured first—both groups live even without two eyes!',
        ],
        keyTakeaway: {
          xianxia: 'Walls split at the diagonal are illusions—tap the loose stone and the false eye vanishes.',
          classic: 'When enemy stones control the diagonals of an eye, an atari can force you to fill your own false eye.',
        },
      },
    ],
  },
  {
    id: 'tactics-ladders-nets-snapback',
    category: 'tactics',
    order: 6,
    title: {
      xianxia: 'Scroll VI · Chases, Nets & Concealed Traps',
      classic: 'Chapter 6 · Ladders, Ladder Breakers, Nets & Snapbacks',
    },
    subtitle: {
      xianxia: 'Classical capturing techniques when an enemy stone is only half-trapped.',
      classic: 'How to read ladders, spot ladder breakers, cast a net, and spring snapbacks.',
    },
    linkedLessonIds: ['ladder-chase', 'ladder-breaker', 'net-geta', 'snapback-tesuji', 'snapback-throw-in'],
    sections: [
      {
        heading: {
          xianxia: 'The Zig-Zag Ladder (征子) & Breaker Stones (引征)',
          classic: 'Reading Ladders & Ladder Breakers',
        },
        simple: [
          'A ladder (征子, zhēngzǐ) chases a stone by repeatedly putting it in atari in a zig-zag diagonal path until it crashes into the edge of the board and is captured.',
          'Before starting a ladder, ALWAYS trace the diagonal path ahead with your eyes! If an enemy stone sits anywhere along that path—called a ladder breaker (引征)—the chase fails and leaves your own stones full of cuts.',
        ],
        comprehensive: [
          'At every step of a ladder, the fleeing group has only 2 liberties. Your atari takes one liberty while keeping your own chasing stones with 2 or 3 liberties—if you ever play from the wrong side, the fleeing stone suddenly gains 3 liberties and escapes.',
          'A ladder breaker does not have to sit directly on the diagonal; even a stone 1 space beside the path can connect to the fleeing stones and shatter the ladder.',
          'Rule of thumb: “Never play a ladder that doesn’t work.” If the ladder is broken, switch to a net (geta) or push the stone toward a weaker target.',
        ],
        keyTakeaway: {
          xianxia: 'Trace the diagonal all the way to the horizon before the first atari—one waiting foe breaks the entire chase.',
          classic: 'Always read the full diagonal before playing a ladder; if an enemy ladder breaker waits ahead, use another tactic.',
        },
      },
      {
        heading: {
          xianxia: 'The Loose Net (枷吃) & The Snapback (倒扑)',
          classic: 'Nets (Geta) & Throw-In Snapbacks',
        },
        simple: [
          'A net (枷吃, jiāchī, or geta) captures a stone without touching it: you step back loosely on the diagonal or knight’s move so whichever way the target runs, it runs straight into a closed wall.',
          'A snapback (倒扑, dàopū) sacrifices one stone inside an enemy pocket so that when the opponent captures it, their larger group drops to a single liberty—and you immediately recapture all of them on the very next turn!',
        ],
        comprehensive: [
          'Unlike a ko, a snapback is immediately legal because recapturing takes 2 or more stones (or changes the board shape) and never repeats the previous full-board position.',
          'A throw-in (扑, pū) is also used to reduce an enemy group’s liberties from the inside or turn a potential real eye into a false eye.',
          'Whenever direct atari lets the opponent push out into open space or break a ladder, check whether a loose net (geta) keeps all exits sealed cleanly.',
        ],
        keyTakeaway: {
          xianxia: 'When a direct grasp slips, cast a wide net; when a single bait lures many foes into one breath, strike the snapback.',
          classic: 'Use a loose net when direct atari lets the target escape, and look for throw-in snapbacks when a capture leaves the capturer with one liberty.',
        },
      },
    ],
  },
  {
    id: 'tactics-cuts-connections-shapes',
    category: 'tactics',
    order: 7,
    title: {
      xianxia: 'Scroll VII · Blades That Cut & Bones of Good Shape',
      classic: 'Chapter 7 · Cutting, Connecting & Good vs. Bad Shapes',
    },
    subtitle: {
      xianxia: 'Why splitting stones wins fights, and why elders groan at Empty Triangles.',
      classic: 'How cuts work, strong connecting shapes (Tiger’s Mouth, Bamboo Joint), and avoiding Empty Triangles.',
    },
    linkedLessonIds: ['cut-and-connect', 'good-vs-bad-shapes', 'kosumi-diagonal', 'ponnuki-diamond'],
    sections: [
      {
        heading: {
          xianxia: 'Severing the Weak Link (断) & Holding Fast (连)',
          classic: 'Cutting vs. Connecting',
        },
        simple: [
          'Whenever two friendly groups only touch diagonally, the two empty intersections between them are cutting points (断, duàn). If the enemy steps into one, your groups split in two.',
          'One unified group only needs two eyes to live; two cut groups need four eyes—and often one gets chased while the other collapses!',
        ],
        comprehensive: [
          'Before stretching aggressively across the board, check your cuts: a knight’s move (飞, fēi) or one-space jump (跳) moves fast, but leaves a potential cutting wedge if your surrounding stones are weak.',
          'Double-atari (双打吃) is one of the deadliest cutting weapons: one cutting stone simultaneously puts two separate enemy groups down to a single liberty each.',
          'Good attackers keep their own groups connected while splitting the opponent’s stones into two floating targets.',
        ],
        keyTakeaway: {
          xianxia: 'Keep your own formation whole while driving a wedge between rival stones.',
          classic: 'One connected group is far stronger than two split groups—watch diagonal cutting points.',
        },
      },
      {
        heading: {
          xianxia: 'Tiger’s Mouth, Bamboo Joint, Kosumi, Ponnuki & The Empty Triangle',
          classic: 'Strong Shapes: Tiger’s Mouth, Bamboo Joint, Kosumi, Ponnuki & Empty Triangle',
        },
        simple: [
          'A Tiger’s Mouth (虎口, hǔkǒu) arranges three stones around one open point like open jaws—if an enemy steps into the jaws, they are immediately in atari!',
          'A Bamboo Joint (竹节, zhújié) puts two parallel two-stone pillars one line apart; even with two empty intersections between them, no enemy cut can ever separate them.',
          'A Kosumi (小尖, xiǎojiān) steps diagonally from an allied stone: it is light, flexible, and keeps mutual support because the opponent cannot cut both shared intersections at once.',
          'A Ponnuki (拔花, báhuā) is the four-stone diamond left after capturing a single enemy stone in the center—radiating balanced outward strength in every direction.',
          'An Empty Triangle (空三角, kōngsānjiǎo)—three stones bent in an L-shape around an empty point—is famously clumsy: it uses three stones for only 7 liberties and blocks your own flexibility.',
        ],
        comprehensive: [
          'Compare efficiency: three stones in a straight line have 8 liberties; three stones in a solid L-shape around an empty intersection (Empty Triangle) have only 7 liberties and cover almost no extra space.',
          'A Kosumi (diagonal move) connects flexibly through miai of the two adjacent empty points: if an enemy wedges into one side, answering on the other keeps both stones linked while gaining reach toward the center or side.',
          'An interior Ponnuki formed by capturing one stone leaves four orthogonally surrounding stones facing outward in every direction. An old proverb praises a ponnuki as "worth thirty points" because of its central thickness—though timing still matters if capturing ignores a more urgent area.',
          'A knight’s move (飞, fēi, 2 lines across and 1 line over) is light, fast, and ideal for corner enclosures and soft attacks—though be ready to answer if the opponent attaches or cuts across it.',
          'Occasionally a forced triangle is the only tactical move to capture an enemy stone, which is fine—just never build an empty triangle out of habit when a bamboo joint, kosumi, or tiger’s mouth is available!',
        ],
        keyTakeaway: {
          xianxia: 'Build Tiger’s Mouths, Bamboo Joints, Kosumi diagonals, and Ponnuki diamonds that breathe; shun the stiff Empty Triangle.',
          classic: 'Prefer Tiger’s Mouths, Bamboo Joints, Kosumi diagonals, and timely Ponnuki captures; avoid Empty Triangles that waste liberties.',
        },
      },
    ],
  },
  {
    id: 'strategy-opening-direction',
    category: 'strategy',
    order: 8,
    title: {
      xianxia: 'Scroll VIII · Grand Opening, Initiative & Endgame',
      classic: 'Chapter 8 · Opening Priorities, Sente, Influence & Endgame',
    },
    subtitle: {
      xianxia: 'From golden corners to silver sides, keeping the initiative (先手), and closing borders.',
      classic: 'Corners-sides-center priority, bases, sente vs. gote, territory vs. influence, and endgame.',
    },
    linkedLessonIds: [
      'corners-sides-center',
      'make-a-base',
      'sente-and-tenuki',
      'territory-vs-influence',
      'invasion-and-endgame',
    ],
    sections: [
      {
        heading: {
          xianxia: 'Golden Corners, Silver Sides, Grass Belly (金角银边草肚皮)',
          classic: 'Corners → Sides → Center & Making a Base',
        },
        simple: [
          'Corners are easiest to enclose because two edges of the board already act as walls for you. Sides need three walls; the wide center needs four.',
          'In the opening, claim empty corners first, then extend along the sides to build a stable two-space base (拆二) on the 3rd or 4th line before drifting into the center.',
        ],
        comprehensive: [
          'On the 19×19 and 13×13 boards, the 3rd line favors quick, solid territory and easy eye space, while the 4th line favors outward influence facing the center.',
          'A classic rule of thumb for settling an isolated stone along the side is the two-space extension (拆二) on the 3rd line: it immediately creates room for two eyes if attacked.',
          'On a compact 9×9 board, corners and center touch almost right away—so early cross-board tactics and cuts matter right from move 4 or 5.',
        ],
        keyTakeaway: {
          xianxia: 'Claim the golden corners, anchor silver bases on the sides, and treat the center as shared sky.',
          classic: 'Play corners first, then secure sides and bases on the 3rd/4th lines before fighting in the center.',
        },
      },
      {
        heading: {
          xianxia: 'Sente vs. Gote (先手/后手), Influence & Endgame (官子)',
          classic: 'Initiative (Sente/Gote), Territory vs. Influence & Endgame',
        },
        simple: [
          'Playing in sente (先手) forces your opponent to answer locally, leaving YOU free to play first on the next big area of the board (tenuki, 脱先). Gote (后手) ends the sequence and hands the next big move to your opponent.',
          'When an opponent settles low on the 3rd line for cash territory, build a tall 4th-line wall of influence (外势) facing the open board—then use that wall to attack or enclose a vast framework!',
          'In the endgame (官子, guānzǐ), carefully close border points—especially double-sente edge hanes where whoever plays first gains points and forces the other side to answer.',
        ],
        comprehensive: [
          'Tenuki (“playing elsewhere”) is one of the strongest strategic habits: once a local group is alive or a local sequence finishes, stop adding slow redundant stones and rush to the biggest open area.',
          'When your opponent builds a huge framework (moyo), decide early between invading deep (打入) to live inside it or reducing smoothly from the outside (侵消) before it solidifies.',
          'In the endgame, prioritize: (1) double-sente moves that threaten big gains for either side, (2) big sente forcing moves, and (3) largest gote boundary closures—never waste sente on tiny 1-point gote moves while 10-point borders remain open!',
        ],
        keyTakeaway: {
          xianxia: 'Strike with sente, step away with tenuki when a duel settles, and harvest the endgame borders cleanly.',
          classic: 'Protect your initiative (sente), tenuki to larger areas when local play ends, and take double-sente endgame moves first.',
        },
      },
    ],
  },
];

export interface GlossaryEntry {
  readonly id: string;
  readonly hanzi: string;
  readonly pinyin: string;
  readonly japanese: string | null;
  readonly english: string;
  readonly category: ScriptureCategory | 'general';
  readonly simple: string;
  readonly comprehensive: string;
  readonly linkedLessonId?: string;
}

export const WEIQI_GLOSSARY: readonly GlossaryEntry[] = [
  {
    id: 'weiqi',
    hanzi: '围棋',
    pinyin: 'Wéiqí',
    japanese: 'Igo / Go',
    english: 'Go (Encirclement Game)',
    category: 'general',
    simple: 'Literally “surrounding board game”—called Go in English/Japanese and Baduk in Korean.',
    comprehensive: 'Originating in China over 2,500 years ago, Weiqi literally means “encirclement chess.” Two players surround territory and capture opposing stones on line intersections.',
  },
  {
    id: 'qi',
    hanzi: '气',
    pinyin: 'qì',
    japanese: 'Dame / Kokyūten',
    english: 'Liberties',
    category: 'rules',
    simple: 'The empty intersections directly next to a stone (up, down, left, right).',
    comprehensive: 'Every stone or connected chain stays on the board as long as it has at least one orthogonal liberty. Diagonal spaces never count as liberties.',
    linkedLessonId: 'intersections-and-liberties',
  },
  {
    id: 'dachi',
    hanzi: '打吃',
    pinyin: 'dǎchī',
    japanese: 'Atari',
    english: 'Atari (One Liberty Left)',
    category: 'rules',
    simple: 'A threat to capture on the very next move because a stone or group has only 1 liberty left.',
    comprehensive: 'Saying “Atari!” warns a beginner that their stones are down to a single liberty. Save the group by extending, connecting, or counter-capturing—or sacrifice it intentionally.',
    linkedLessonId: 'save-atari-stone',
  },
  {
    id: 'tizi',
    hanzi: '提子',
    pinyin: 'tízǐ',
    japanese: 'Agehama / Toru',
    english: 'Capture',
    category: 'rules',
    simple: 'Lifting captured stones off the board after filling their final liberty.',
    comprehensive: 'Once a stone or connected chain reaches zero liberties, all stones in that chain are immediately removed from the intersections they occupied.',
    linkedLessonId: 'capture-opener',
  },
  {
    id: 'jinrudian',
    hanzi: '禁入点 (自杀)',
    pinyin: 'jìnrùdiǎn (zìshā)',
    japanese: 'Chakushukinshi',
    english: 'Forbidden Point / Suicide Rule',
    category: 'rules',
    simple: 'You cannot play onto a spot with zero liberties unless that move immediately captures enemy stones.',
    comprehensive: 'Standard rules forbid self-capture (suicide). However, if playing into a zero-liberty intersection removes the last liberty of an enemy group, the enemy stones are lifted first so the move is legal.',
    linkedLessonId: 'suicide-capture-exception',
  },
  {
    id: 'jie',
    hanzi: '劫',
    pinyin: 'jié',
    japanese: 'Kō',
    english: 'Ko (Eternity / Loop Rule)',
    category: 'rules',
    simple: 'Rule banning immediate back-and-forth recaptures that would repeat the exact same board forever.',
    comprehensive: 'Meaning “calamity” or “aeon,” ko forbids any play that immediately recreates an earlier board position. Chinese rules enforce Positional Superko so no stone layout may repeat.',
    linkedLessonId: 'ko-rule',
  },
  {
    id: 'jiecai',
    hanzi: '劫材',
    pinyin: 'jiécái',
    japanese: 'Kōdate',
    english: 'Ko Threat',
    category: 'rules',
    simple: 'A forcing threat played elsewhere on the board so you are allowed to retake a ko next turn.',
    comprehensive: 'Because you cannot immediately recapture a ko, you play a ko threat big enough that your opponent feels forced to answer—changing the board state and unlocking the ko recapture.',
    linkedLessonId: 'ko-rule',
  },
  {
    id: 'liangyan-huoqi',
    hanzi: '两眼活棋',
    pinyin: 'liǎngyǎn huóqí',
    japanese: 'Nigan-iki',
    english: 'Two-Eye Life',
    category: 'tactics',
    simple: 'A group with two separate internal eyes can never be captured.',
    comprehensive: 'Because the opponent cannot play inside either eye without committing illegal suicide (and cannot fill both eyes on one turn), any group with two genuine independent eyes lives unconditionally.',
    linkedLessonId: 'two-eyes-life',
  },
  {
    id: 'jiayan',
    hanzi: '假眼',
    pinyin: 'jiǎyǎn',
    japanese: 'Kakeme',
    english: 'False Eye',
    category: 'tactics',
    simple: 'An eye-shaped pocket whose diagonal corners are controlled by enemy stones so it can be collapsed.',
    comprehensive: 'When surrounding wall stones are disconnected at the corners, an attacker can put part of the wall in atari and force the defender to fill the false eye to stay connected.',
    linkedLessonId: 'false-eye-kill',
  },
  {
    id: 'shuanghuo',
    hanzi: '双活',
    pinyin: 'shuānghuó',
    japanese: 'Seki',
    english: 'Seki (Mutual Life)',
    category: 'tactics',
    simple: 'A standoff where two opposing groups share liberties and neither dares capture the other.',
    comprehensive: 'In seki, whichever side tries to reduce the shared liberties puts themselves into atari first, so both groups remain alive on the board without needing two eyes.',
  },
  {
    id: 'zhengzi',
    hanzi: '征子',
    pinyin: 'zhēngzǐ',
    japanese: 'Shichō',
    english: 'Ladder',
    category: 'tactics',
    simple: 'A diagonal zig-zag sequence of ataris that drives stones into the board edge for capture.',
    comprehensive: 'In a working ladder, the escaping stone never gains more than 2 liberties and eventually hits the edge or a friendly wall. Always read the entire path before playing the first atari.',
    linkedLessonId: 'ladder-chase',
  },
  {
    id: 'yinzheng',
    hanzi: '引征',
    pinyin: 'yǐnzhēng',
    japanese: 'Shichō-atari',
    english: 'Ladder Breaker',
    category: 'tactics',
    simple: 'A stone waiting along a ladder’s diagonal path that spoils the chase for the attacker.',
    comprehensive: 'Even a single opposing stone positioned along or beside the diagonal escape line breaks a ladder, turning an attacker’s forcing sequence into fatal double cuts.',
    linkedLessonId: 'ladder-breaker',
  },
  {
    id: 'jiachi',
    hanzi: '枷吃',
    pinyin: 'jiāchī',
    japanese: 'Geta',
    english: 'Net (Geta)',
    category: 'tactics',
    simple: 'Capturing a stone loosely from one step back instead of touching it directly.',
    comprehensive: 'Named after traditional wooden sandals, a net surrounds the opponent’s escape routes indirectly. It often succeeds even when a ladder fails due to a ladder breaker.',
    linkedLessonId: 'net-geta',
  },
  {
    id: 'daopu',
    hanzi: '倒扑',
    pinyin: 'dàopū',
    japanese: 'Uttegaeshi',
    english: 'Snapback',
    category: 'tactics',
    simple: 'Sacrificing one stone so the opponent’s capturing group drops to 1 liberty and gets recaptured at once.',
    comprehensive: 'Unlike a ko, a snapback recaptures two or more stones immediately on the next move because the capturing action itself leaves the opponent’s larger group in self-atari.',
    linkedLessonId: 'snapback-tesuji',
  },
  {
    id: 'pu',
    hanzi: '扑',
    pinyin: 'pū',
    japanese: 'Hōrikomi',
    english: 'Throw-In',
    category: 'tactics',
    simple: 'Deliberately dropping a stone in atari inside an enemy pocket to reduce liberties or destroy an eye.',
    comprehensive: 'A classic tactical sacrifice used to trigger snapbacks, eliminate false eyes, or shorten an opponent’s liberties by one crucial tempo in a capturing race.',
    linkedLessonId: 'snapback-throw-in',
  },
  {
    id: 'jinqi',
    hanzi: '紧气',
    pinyin: 'jǐnqì',
    japanese: 'Tsume',
    english: 'Filling Liberties',
    category: 'tactics',
    simple: 'Steadily reducing an enemy group’s outside or inside liberties during a capturing race.',
    comprehensive: 'In a capturing race (semeai), counting liberties accurately and filling outside liberties before inside ones often decides which group survives by a single move.',
  },
  {
    id: 'duan',
    hanzi: '断',
    pinyin: 'duàn',
    japanese: 'Kiri',
    english: 'Cut',
    category: 'tactics',
    simple: 'Playing between two enemy stones that are only diagonally close so they cannot unite.',
    comprehensive: 'Cutting splits one strong problem into two weak groups that must fight separately for eyes and liberties. Look for cuts before playing passive outer moves.',
    linkedLessonId: 'cut-and-connect',
  },
  {
    id: 'lian',
    hanzi: '连',
    pinyin: 'lián',
    japanese: 'Tsugi',
    english: 'Connect',
    category: 'tactics',
    simple: 'Uniting separated stones so they share liberties and defend one another as a single group.',
    comprehensive: 'Solidly connecting prevents double-atari traps and turns two fragile 2-liberty groups into one resilient formation.',
    linkedLessonId: 'cut-and-connect',
  },
  {
    id: 'hukou',
    hanzi: '虎口',
    pinyin: 'hǔkǒu',
    japanese: 'Kake-tsugi / Toraguchi',
    english: "Tiger's Mouth",
    category: 'tactics',
    simple: 'Three stones wrapping three sides of an empty point like open jaws—stepping inside puts the enemy in atari.',
    comprehensive: 'A crisp, elastic connecting shape that defends a cutting point cleanly while keeping maximum liberties and future eye potential.',
    linkedLessonId: 'good-vs-bad-shapes',
  },
  {
    id: 'zhujie',
    hanzi: '竹节',
    pinyin: 'zhújié',
    japanese: 'Takefu',
    english: 'Bamboo Joint',
    category: 'tactics',
    simple: 'Two parallel two-stone pillars one line apart—impossible for an opponent to cut apart.',
    comprehensive: 'Because the two empty intersections between the pillars are miai (if the enemy enters one, you connect on the other), a bamboo joint is one of the strongest shapes in Go.',
    linkedLessonId: 'good-vs-bad-shapes',
  },
  {
    id: 'kongsanjiao',
    hanzi: '空三角',
    pinyin: 'kōngsānjiǎo',
    japanese: 'Aki-sankaku',
    english: 'Empty Triangle',
    category: 'tactics',
    simple: 'Three stones bent around an empty point—a famously heavy, inefficient shape to avoid.',
    comprehensive: 'An empty triangle spends three stones to gain only 7 liberties instead of 8 and gives up outward reach. Avoid forming one unless forced by an immediate tactical capture.',
    linkedLessonId: 'good-vs-bad-shapes',
  },
  {
    id: 'xiaojian',
    hanzi: '小尖',
    pinyin: 'xiǎojiān',
    japanese: 'Kosumi',
    english: 'Diagonal Move (Kosumi)',
    category: 'tactics',
    simple: 'A nimble diagonal step from a friendly stone that keeps flexible connection without forming a stiff triangle.',
    comprehensive: 'Because the two empty intersections touching a diagonal pair act as miai, a kosumi provides quiet mutual support while leaving room to expand—watch carefully when the enemy is strong enough to wedge through.',
    linkedLessonId: 'kosumi-diagonal',
  },
  {
    id: 'bahua',
    hanzi: '拔花',
    pinyin: 'báhuā',
    japanese: 'Ponnuki',
    english: 'Ponnuki (Four-Stone Diamond Capture)',
    category: 'tactics',
    simple: 'The four-stone diamond left behind after capturing one enemy stone—famous for its balanced outward strength.',
    comprehensive: 'An interior ponnuki radiates thickness in all four directions, inspiring the proverb that it is worth thirty points. Still weigh the whole board before capturing, because taking a stone too early can cede bigger territory elsewhere.',
    linkedLessonId: 'ponnuki-diamond',
  },
  {
    id: 'shoujin',
    hanzi: '手筋',
    pinyin: 'shǒujīn',
    japanese: 'Tesuji',
    english: 'Tesuji (Clever Tactical Move)',
    category: 'tactics',
    simple: 'A sharp, resourceful local move that captures stones, connects, or turns a tight fight around.',
    comprehensive: 'Nets, snapbacks, throw-ins, and double-ataris are all classic tesuji—local brilliance that extracts maximum value from existing stones.',
    linkedLessonId: 'snapback-tesuji',
  },
  {
    id: 'xianshou-houshou',
    hanzi: '先手 / 后手',
    pinyin: 'xiānshǒu / hòushǒu',
    japanese: 'Sente / Gote',
    english: 'Sente / Gote (Initiative)',
    category: 'strategy',
    simple: 'Sente keeps the initiative (forcing the opponent to reply); gote ends your turn locally and gives the next big move away.',
    comprehensive: 'Controlling sente lets you steer where the next major battle or territorial claim happens on the board. Trading small gote gains for sente elsewhere wins whole games.',
    linkedLessonId: 'sente-and-tenuki',
  },
  {
    id: 'tuoxian',
    hanzi: '脱先',
    pinyin: 'tuōxiān',
    japanese: 'Tenuki',
    english: 'Tenuki (Play Elsewhere)',
    category: 'strategy',
    simple: 'Leaving a local area to play a bigger, more urgent move elsewhere on the board.',
    comprehensive: 'Beginners often stay trapped playing small follow-up moves in one corner while huge open sides sit untouched. Knowing when to tenuki is core strategic judgment.',
    linkedLessonId: 'sente-and-tenuki',
  },
  {
    id: 'jinjiao-yinbian-caodupi',
    hanzi: '金角银边草肚皮',
    pinyin: 'jīnjiǎo yínbiān cǎodùpí',
    japanese: 'Corner-Side-Center Proverb',
    english: 'Golden Corners, Silver Sides, Grass Center',
    category: 'strategy',
    simple: 'Corners are fastest to claim, sides come second, and the wide-open center is hardest to turn into territory.',
    comprehensive: 'A corner needs only two sides of stones because two board edges enclose the rest. Play corners first, extend along sides second, and fight for the center using walls built from corners and sides.',
    linkedLessonId: 'corners-sides-center',
  },
  {
    id: 'guanzi',
    hanzi: '官子',
    pinyin: 'guānzǐ',
    japanese: 'Yose',
    english: 'Endgame',
    category: 'strategy',
    simple: 'The final phase of the game where open borders between Black and White territories are carefully sealed.',
    comprehensive: 'Good endgame play prioritizes double-sente boundary moves first, then large sente reductions, then biggest gote points, and finally fills remaining neutral dame.',
    linkedLessonId: 'invasion-and-endgame',
  },
];

export interface HistoryEpoch {
  readonly id: string;
  readonly era: string;
  readonly title: Record<ThemeMode, string>;
  readonly simple: readonly string[];
  readonly comprehensive: readonly string[];
}

export const WEIQI_HISTORY: readonly HistoryEpoch[] = [
  {
    id: 'ancient-origins-four-arts',
    era: 'c. 500 BCE – 600 CE',
    title: {
      xianxia: 'Ancient Origins & The Four Arts (琴棋书画)',
      classic: 'Ancient China & The Four Scholarly Arts (琴棋书画)',
    },
    simple: [
      'Weiqi appears in Chinese historical classics over 2,500 years ago—earlier than chess or modern card games—originally used by rulers and strategists to sharpen long-range judgment.',
      'Over the centuries it entered the celebrated Four Arts (琴棋书画): qin zither, Weiqi, calligraphy, and ink painting.',
    ],
    comprehensive: [
      'Early passages in the Zuo Zhuan and Analects already speak of Weiqi as a test of foresight and restraint. Excavated boards from the Han dynasty show 17×17 grids transitioning into the enduring 19×19 board we play today.',
      'By the Wei–Jin and Southern–Northern Dynasties, Weiqi stood alongside the guqin, calligraphy, and painting as a pillar of cultured study—celebrated in poetry, landscape scrolls, and the famous tale of Lanke Mountain.',
    ],
  },
  {
    id: 'tang-song-ming-academies',
    era: '618 – 1644 CE',
    title: {
      xianxia: 'Imperial Academies of Tang, Song & Ming',
      classic: 'Tang, Song & Ming Imperial Academies',
    },
    simple: [
      'During the Tang and Song dynasties, imperial courts appointed official Chess-in-Waiting masters (棋待诏, Qídàizhào) and compiled the earliest complete strategy classics.',
      'The Song-era “Classic of Weiqi in Thirteen Chapters” (忘忧清乐集 / 棋经十三篇) codified tactical principles that beginners still learn today.',
    ],
    comprehensive: [
      'Tang Emperor Xuanzong established formal court rank for top Weiqi players, and Song compilations preserved annotated master games alongside Zhang Ni’s “Thirteen Chapters of the Go Classic”—including crisp maxims on thickness, balance, and avoiding greed.',
      'By the Ming and Qing dynasties, regional schools flourished across China, producing fierce stylistic rivalries and deep joseki analysis long before computers existed.',
    ],
  },
  {
    id: 'edo-japan-four-houses',
    era: '1603 – 1950 CE',
    title: {
      xianxia: 'The Four Houses & Grandmasters of Edo',
      classic: 'Edo Japan’s Four Houses & The Honinbo Era',
    },
    simple: [
      'After crossing to Japan over a thousand years earlier, the game entered a golden age in the 1600s when the Tokugawa government sponsored four hereditary schools—Honinbo, Hayashi, Inoue, and Yasui.',
      'Grandmasters played intense annual Castle Games where single brilliant moves—like the famous “Ear-Reddening Move”—became legend.',
    ],
    comprehensive: [
      'State patronage allowed full-time professionals such as Honinbo Dosaku and Honinbo Shusaku to transform opening theory, whole-board balance (tewari), and tactical reading to extraordinary precision.',
      'In the twentieth century, Go Seigen (Wu Qingyuan) and Kitani Minoru sparked the Shin-Fuseki (“New Opening”) revolution, replacing rigid territory orthodoxy with dynamic speed and center influence—while modern international leagues rose across China, Korea, and Japan.',
    ],
  },
  {
    id: 'modern-neural-revolution',
    era: '1990s – Present',
    title: {
      xianxia: 'Global Spread & The Neural Awakening',
      classic: 'Modern Global Play & Neural Engines (AlphaGo, KataGo, Human-SL)',
    },
    simple: [
      'For decades Go remained the hardest board game for computers because its branching possibilities outnumber atoms in the observable universe.',
      'In 2016 DeepMind’s AlphaGo broke that barrier, and open-source engines like KataGo—now paired with Human-SL—let every learner practice against calibrated human-like sparring partners.',
    ],
    comprehensive: [
      'Traditional search algorithms struggled with Go’s positional evaluation until convolutional neural networks and Monte Carlo Tree Search combined in AlphaGo (2016) and AlphaZero.',
      'Today, open-source KataGo delivers rich winrate, score-lead, and ownership maps under exact rulesets, while Human-SL models imitate genuine human play from 20-kyu beginner habits up to 9-dan grandmaster instincts—turning neural analysis into a patient, accessible teacher.',
    ],
  },
];

export type WisdomTrigger =
  | 'opening'
  | 'atari'
  | 'blunder'
  | 'brilliant'
  | 'ko'
  | 'ladder'
  | 'endgame'
  | 'general';

export interface WisdomEntry {
  readonly id: string;
  readonly trigger: WisdomTrigger;
  readonly title: Record<ThemeMode, string>;
  readonly quote: Record<ThemeMode, string>;
  readonly explanation: Record<ThemeMode, { readonly simple: string; readonly comprehensive: string }>;
  readonly hanzi?: string;
  readonly pinyin?: string;
}

export const MASTER_WISDOM_POOL: readonly WisdomEntry[] = [
  {
    id: 'haste-loses-stones',
    trigger: 'general',
    hanzi: '急则生乱',
    pinyin: 'Jí zé shēng luàn',
    title: {
      xianxia: 'On Unhurried Breath',
      classic: 'Haste Loses Stones',
    },
    quote: {
      xianxia: 'Haste loses stones. Breathe once, count twice, then let the stone fall.',
      classic: 'Haste loses stones. Count the liberties first, then place the stone.',
    },
    explanation: {
      xianxia: {
        simple: 'Rushing into a skirmish without checking adjacent breaths is the fastest way to donate prisoners.',
        comprehensive: 'Most early losses come from overlooking a single 1-liberty stone or hidden cut while chasing an exciting attack.',
      },
      classic: {
        simple: 'Rushing a move without checking liberties is the most common way beginners lose groups.',
        comprehensive: 'Pause before each move to inspect every 1-liberty and 2-liberty group on the board; calm reading saves more points than flashy attacks.',
      },
    },
  },
  {
    id: 'enemy-key-point',
    trigger: 'brilliant',
    hanzi: '敌之要点即我之要点',
    pinyin: 'Dí zhī yàodiǎn jí wǒ zhī yàodiǎn',
    title: {
      xianxia: 'The Shared Pivot',
      classic: "The Enemy's Key Point",
    },
    quote: {
      xianxia: 'The enemy’s vital point is your vital point—strike where both paths converge.',
      classic: "Your opponent's key point is your key point.",
    },
    explanation: {
      xianxia: {
        simple: 'In life-and-death or shape fights, the spot that saves one side is almost always the spot that breaks the other.',
        comprehensive: 'When an opponent’s shape relies on one central intersection to connect or make two eyes, occupying that point yourself delivers twice the value.',
      },
      classic: {
        simple: 'In eye-space and shape battles, the exact point your opponent wants is usually the best move for you too.',
        comprehensive: 'Symmetric vital points—such as the center of a straight-three eye space or the waist of two groups—solve attack and defense in a single stone.',
      },
    },
  },
  {
    id: 'lose-fifty-games',
    trigger: 'blunder',
    title: {
      xianxia: 'On Early Tribulations',
      classic: 'Lose Your First 50 Games Fast',
    },
    quote: {
      xianxia: 'Lose your first fifty matches swiftly—every shattered formation burns a clearer pattern into memory.',
      classic: 'Lose your first 50 games as quickly as possible.',
    },
    explanation: {
      xianxia: {
        simple: 'Nobody learns to read stones by guarding a flawless record; play bravely and laugh at your blunders.',
        comprehensive: 'Experiencing captures, broken ladders, and cut groups firsthand trains pattern recognition ten times faster than passive reading.',
      },
      classic: {
        simple: 'Mistakes are the quickest teacher in Go—play plenty of 9×9 games without fearing losses.',
        comprehensive: 'Early blunders reveal exactly which shapes are weak and which cuts are real, turning painful captures into lasting intuition.',
      },
    },
  },
  {
    id: 'dont-push-from-behind',
    trigger: 'opening',
    hanzi: '莫从后推',
    pinyin: 'Mò cóng hòu tuī',
    title: {
      xianxia: 'The Folly of Trailing Behind',
      classic: "Don't Push From Behind",
    },
    quote: {
      xianxia: 'Do not push a marching rival from behind—you only thicken their spine while crawling in the dust.',
      classic: "Don't push from behind—each step forward only makes your opponent stronger.",
    },
    explanation: {
      xianxia: {
        simple: 'Chasing shoulder-to-shoulder behind an opponent’s line builds them a solid wall while you gain narrow points.',
        comprehensive: 'Instead of trailing behind an opponent’s stones, jump ahead to block their path or tenuki to claim a larger corner.',
      },
      classic: {
        simple: 'Following right behind an opponent’s line gives them free strength along the fourth line.',
        comprehensive: 'Leap ahead (hane or knight’s move) to limit their growth, or switch elsewhere instead of pushing passively from behind.',
      },
    },
  },
  {
    id: 'greedy-dead-shape',
    trigger: 'blunder',
    hanzi: '贪不得胜',
    pinyin: 'Tān bù dé shèng',
    title: {
      xianxia: 'The Price of Greed',
      classic: 'Greed Spoils Shape',
    },
    quote: {
      xianxia: 'Even a seasoned hand builds a dead shape when trying to swallow the whole board in one bite.',
      classic: 'Even a strong player makes a dead shape when getting greedy.',
    },
    explanation: {
      xianxia: {
        simple: 'Trying to keep every stone and cut every corner leaves half a dozen weak groups with zero eyes.',
        comprehensive: 'Letting go of one unimportant stone to strengthen your main wall is the mark of real progress.',
      },
      classic: {
        simple: 'Trying to save every stone and take every point leaves your whole position full of weak cuts.',
        comprehensive: 'Sacrifice small peripheral stones willingly when doing so seals territory or keeps your main groups connected.',
      },
    },
  },
  {
    id: 'lanke-woodcutter',
    trigger: 'general',
    hanzi: '烂柯观棋',
    pinyin: 'Lànkē guān qí',
    title: {
      xianxia: 'The Woodcutter of Lanke Mountain',
      classic: 'The Lanke Mountain Legend',
    },
    quote: {
      xianxia: 'A woodcutter paused to watch two immortals play one match; when he reached for his axe, its handle had rotted into century-old dust.',
      classic: 'A woodcutter watched two masters play a single game, then found his axe handle rotted away—decades had passed. Please set a timer.',
    },
    explanation: {
      xianxia: {
        simple: 'Lanke (“Rotted Axe Handle”) remains one of the oldest nicknames for Weiqi—because a single good game erases all sense of time.',
        comprehensive: 'Recorded in the Jin-dynasty chronicle Shuyi Ji, the Lanke Mountain story celebrates how deeply a living board absorbs the mind.',
      },
      classic: {
        simple: '“Rotted Axe Handle” (Lanke) is a classic poetic name for Go, honoring how effortlessly one game swallows an afternoon.',
        comprehensive: 'Whether on a 9×9 warm-up or a 19×19 epic, Go’s timeless allure lies in how every turn reshapes the whole board.',
      },
    },
  },
  {
    id: 'never-broken-ladder',
    trigger: 'ladder',
    hanzi: '征子不利莫强行',
    pinyin: 'Zhēngzǐ bùlì mò qiángxíng',
    title: {
      xianxia: 'Read Before the Chase',
      classic: 'Never Play a Broken Ladder',
    },
    quote: {
      xianxia: 'Never launch a ladder whose path you have not walked to the very end—one hidden stone snaps the trap back on you.',
      classic: 'Never play a ladder that doesn’t work.',
    },
    explanation: {
      xianxia: {
        simple: 'If a rival stone waits down the diagonal, chasing creates a trail of fragile ataris in your own camp.',
        comprehensive: 'When a ladder fails, pause and test a loose net (geta) or push the opponent toward your strongest side instead.',
      },
      classic: {
        simple: 'A failed ladder leaves your chasing stones cut into helpless pairs.',
        comprehensive: 'Always scan the entire diagonal before the first atari; if a ladder breaker exists, switch to a net or containment move.',
      },
    },
  },
  {
    id: 'four-corners-first',
    trigger: 'opening',
    hanzi: '金角银边草肚皮',
    pinyin: 'Jīnjiǎo yínbiān cǎodùpí',
    title: {
      xianxia: 'Order of the Four Horizons',
      classic: 'Corners Before Center',
    },
    quote: {
      xianxia: 'Golden corners first, silver sides next, and only then the windswept center.',
      classic: 'Golden corners, silver sides, grass belly (center).',
    },
    explanation: {
      xianxia: {
        simple: 'Two board edges already guard each corner for free; build from the corners outward.',
        comprehensive: 'Taking open corners and stable side bases gives you secure territory and living foundations before central skirmishes erupt.',
      },
      classic: {
        simple: 'Corners need only two walls of stones to surround territory, making them the most efficient opening targets.',
        comprehensive: 'Claim corners first, build 3rd-line or 4th-line bases along the sides, and enter the center once your groups have eyes or support.',
      },
    },
  },
  {
    id: 'atari-check-counter',
    trigger: 'atari',
    hanzi: '逢打必思反打',
    pinyin: 'Féng dǎ bì sī fǎndǎ',
    title: {
      xianxia: 'Look Beyond the Threat',
      classic: 'When in Atari, Check Counter-Atari',
    },
    quote: {
      xianxia: 'When forced down to one breath, do not blindly flee—first glance at the foe’s own throat.',
      classic: 'Before extending out of atari, check whether you can counter-capture the attacker.',
    },
    explanation: {
      xianxia: {
        simple: 'Sometimes the attacker’s own stone only has one breath left; capturing it solves everything instantly.',
        comprehensive: 'Always check three options in atari: counter-capture, connect to a healthy ally, or extend into open space.',
      },
      classic: {
        simple: 'If one of the stones putting you in atari also has just one liberty, capturing it frees your group immediately.',
        comprehensive: 'Evaluate counter-capture, connection, and extension—or sacrificing the stone—before reflexively pulling out.',
      },
    },
  },
  {
    id: 'dont-atari-aimlessly',
    trigger: 'atari',
    hanzi: '俗手打吃',
    pinyin: 'Súshǒu dǎchī',
    title: {
      xianxia: 'The Wasteful Threat',
      classic: 'Think Before Playing Reflexive Atari',
    },
    quote: {
      xianxia: 'A casual atari that merely nudges an enemy into stronger shape is an unintended gift.',
      classic: 'Avoid aimless ataris that only help your opponent fix weak shape.',
    },
    explanation: {
      xianxia: {
        simple: 'If a stone cannot be captured anyway, putting it in atari often forces your rival to connect cleanly for free.',
        comprehensive: 'Save forcing moves until you know why you are forcing—an unspent threat (aji) is often stronger than an early exchange.',
      },
      classic: {
        simple: 'Playing atari on a stone that can easily escape often just hands your opponent a solid connection.',
        comprehensive: 'Preserve tactical threats when forcing immediately would eliminate your own future options.',
      },
    },
  },
  {
    id: 'ko-threat-value',
    trigger: 'ko',
    hanzi: '大劫先找大材',
    pinyin: 'Dàjié xiān zhǎo dàcái',
    title: {
      xianxia: 'Measuring the Calamity',
      classic: 'Weighing a Ko Threat',
    },
    quote: {
      xianxia: 'A ko is not won by stubbornness alone, but by having a larger threat waiting elsewhere on the board.',
      classic: 'A ko fight is decided by who has the bigger ko threats elsewhere.',
    },
    explanation: {
      xianxia: {
        simple: 'Never waste your biggest ko threats on a tiny 2-point ko; compare the stake of the ko to the threat.',
        comprehensive: 'Before starting a serious ko, scan the board for forcing moves that threaten more points than the ko itself is worth.',
      },
      classic: {
        simple: 'Check whether the ko is worth more than the threats around the board before committing.',
        comprehensive: 'Save large ko threats for life-and-death kos, and happily trade small kos for two big consecutive moves elsewhere.',
      },
    },
  },
  {
    id: 'two-stones-head',
    trigger: 'brilliant',
    hanzi: '二子头必扳',
    pinyin: 'Èrzǐtóu bì bān',
    title: {
      xianxia: 'Capping the Twin Stones',
      classic: 'Hane at the Head of Two Stones',
    },
    quote: {
      xianxia: 'At the head of two marching stones, turn across their nose—one stroke clamps their breath and lifts your shape.',
      classic: 'Play hane at the head of two stones.',
    },
    explanation: {
      xianxia: {
        simple: 'When two enemy stones march side by side against yours, turning around the front edge puts fierce pressure on their shape.',
        comprehensive: 'Hane at the head of two stones restricts their outward growth while keeping your own stones strong—one of the oldest shape proverbs.',
      },
      classic: {
        simple: 'Turning across the front of two adjacent enemy stones is almost always strong, active shape.',
        comprehensive: 'This classic proverb captures both territorial restriction and outward strength in one natural local move.',
      },
    },
  },
  {
    id: 'endgame-double-sente',
    trigger: 'endgame',
    hanzi: '双先官子最先走',
    pinyin: 'Shuāngxiān guānzǐ zuìxiān zǒu',
    title: {
      xianxia: 'Closing the Twin Gates First',
      classic: 'Double-Sente Endgame First',
    },
    quote: {
      xianxia: 'In the closing count, seize the double-sente borders first—whoever hesitates loses both the points and the turn.',
      classic: 'In the endgame, always play double-sente moves before large gote points.',
    },
    explanation: {
      xianxia: {
        simple: 'A border move that forces a reply from EITHER side is worth twice its raw point swing—take it before your rival does!',
        comprehensive: 'Double-sente endgame plays gain territory while keeping initiative to move immediately to the next open border.',
      },
      classic: {
        simple: 'If a boundary move is sente for whichever player plays it first, take it immediately.',
        comprehensive: 'Playing double-sente endgame points lets you claim the swing AND keep the turn to play the next largest endgame border.',
      },
    },
  },
  {
    id: 'fill-dame-area',
    trigger: 'endgame',
    hanzi: '单官亦是实利',
    pinyin: 'Dānguān yì shì shílì',
    title: {
      xianxia: 'No Unclaimed Footprints',
      classic: 'Neutral Points Count in Area Scoring',
    },
    quote: {
      xianxia: 'In Chinese area counting, every neutral point left open is a stone left uncounted—claim your share before passing.',
      classic: 'Under Chinese area scoring, remember to fill shared neutral points before passing.',
    },
    explanation: {
      xianxia: {
        simple: 'Placing a safe stone on an empty neutral point adds +1 living stone to your final area total.',
        comprehensive: 'Never pass while neutral dame remain open under area scoring, unless filling one would accidentally put a friendly group in self-atari.',
      },
      classic: {
        simple: 'Each safe stone placed on an empty neutral intersection adds one point to your Chinese area score.',
        comprehensive: 'Check that filling a neutral point doesn’t remove your own group’s last liberty before playing it, then fill remaining dame cleanly.',
      },
    },
  },
  {
    id: 'avoid-empty-triangle',
    trigger: 'general',
    hanzi: '愚形莫走空三角',
    pinyin: 'Yúxíng mò zǒu kōngsānjiǎo',
    title: {
      xianxia: 'The Groan of the Empty Triangle',
      classic: 'Shun the Empty Triangle',
    },
    quote: {
      xianxia: 'Three stones huddled around an empty hole waste breath and pride alike—unless a capture demands it.',
      classic: 'Avoid the Empty Triangle: three stones in an L-bend around an empty point waste liberties.',
    },
    explanation: {
      xianxia: {
        simple: 'Check whether a Bamboo Joint, Tiger’s Mouth, or diagonal step connects just as safely with cleaner posture.',
        comprehensive: 'An empty triangle gives fewer liberties and less reach than a straight extension or tiger’s mouth, though rare tactical captures still justify it.',
      },
      classic: {
        simple: 'Before bending three stones into an empty triangle, look for a Tiger’s Mouth or Bamboo Joint instead.',
        comprehensive: 'Healthy shapes gain more liberties per stone and leave fewer awkward cutting weaknesses behind.',
      },
    },
  },
  {
    id: 'sacrifice-small-for-big',
    trigger: 'blunder',
    hanzi: '弃小就大',
    pinyin: 'Qì xiǎo jiù dà',
    title: {
      xianxia: 'Shedding the Pebble for the Mountain',
      classic: 'Sacrifice Small Stones for Big Goals',
    },
    quote: {
      xianxia: 'Do not mourn two lost pebbles if abandoning them buys a sweeping wall across the horizon.',
      classic: 'Let small stones go when saving them hands your opponent the whole board.',
    },
    explanation: {
      xianxia: {
        simple: 'Rescuing a tiny doomed stone often drags five more stones into the same trap.',
        comprehensive: 'Squeezing from the outside while letting your opponent spend moves capturing small stones is called “squeezing / sacrifice”—and often wins the whole region.',
      },
      classic: {
        simple: 'Not every stone deserves rescue; sometimes letting 1 or 2 stones go lets you surround a much bigger area.',
        comprehensive: 'Evaluate whether a threatened stone is essential to eye space or borders before spending tempo saving it.',
      },
    },
  },
  {
    id: 'cross-cut-extend',
    trigger: 'ladder',
    hanzi: '扭断长一方',
    pinyin: 'Niǔduàn cháng yīfāng',
    title: {
      xianxia: 'When Blades Cross',
      classic: 'In a Cross-Cut, Extend',
    },
    quote: {
      xianxia: 'When four rival stones lock in a cross-cut, extend cleanly along one side rather than playing a rash atari.',
      classic: 'When facing a cross-cut, extend on one side rather than rushing into a careless atari.',
    },
    explanation: {
      xianxia: {
        simple: 'Extending gives your cut stone 3 liberties at once and strengthens your fighting posture.',
        comprehensive: 'Playing an immediate atari in a cross-cut often helps the opponent settle with extra liberties; extending keeps pressure on both directions.',
      },
      classic: {
        simple: 'Extending from a cross-cut raises your liberties immediately and creates strong pressure.',
        comprehensive: 'Only play atari in a cross-cut when you have read out a clear capture or working ladder.',
      },
    },
  },
  {
    id: 'snapback-throw-in',
    trigger: 'atari',
    hanzi: '弃一倒扑',
    pinyin: 'Qì yī dàopū',
    title: {
      xianxia: 'Feed One, Sweep Many',
      classic: 'Look for the Throw-In Snapback',
    },
    quote: {
      xianxia: 'Before retreating from a tight seam, ask whether tossing one bait stone drops their whole group onto one breath.',
      classic: 'When an enemy capture leaves their larger group with one liberty, snap right back.',
    },
    explanation: {
      xianxia: {
        simple: 'A single throw-in inside an enemy pocket can force their capture straight into a multi-stone snapback.',
        comprehensive: 'Because recapturing two or more stones changes the whole board shape, the ko rule never blocks a snapback—always check throw-ins on thin connections.',
      },
      classic: {
        simple: 'Throwing one stone into atari can force the opponent to capture right into a multi-stone snapback.',
        comprehensive: 'Unlike a ko, recapturing two or more stones changes the full-board position and is immediately legal—check thin edge bridges for hidden throw-ins.',
      },
    },
  },
  {
    id: 'ponnuki-thirty-points',
    trigger: 'brilliant',
    hanzi: '拔花三十目',
    pinyin: 'Báhuā sānshí mù',
    title: {
      xianxia: 'The Blossom of Four Stones',
      classic: 'A Ponnuki Is Worth Thirty Points',
    },
    quote: {
      xianxia: 'A ponnuki is worth thirty points—when earned in the right moment, its diamond radiates power across every direction.',
      classic: 'A ponnuki is worth thirty points.',
    },
    explanation: {
      xianxia: {
        simple: 'Capturing one stone into a clean four-stone diamond creates strong outward shape pointing in all four directions.',
        comprehensive: 'The proverb celebrates thickness and efficiency rather than literal cash points—always check whether capturing right now beats playing a larger urgent move elsewhere.',
      },
      classic: {
        simple: 'Capturing a single stone to leave a four-stone diamond builds thick outward influence across all four sides.',
        comprehensive: 'The proverb highlights the strategic value of central shape and connectivity, not an automatic 30-point territory guarantee; timing still governs every capture.',
      },
    },
  },
  {
    id: 'one-space-jump-bad',
    trigger: 'general',
    hanzi: '紧贴莫乱碰',
    pinyin: 'Jǐntiē mò luàn pèng',
    title: {
      xianxia: 'The Calm of Space',
      classic: 'Keep Distance When Attacking',
    },
    quote: {
      xianxia: 'Do not attach directly to a lone drifting stone unless you wish to gift it extra strength.',
      classic: "Don't attach directly to a weak stone you want to attack.",
    },
    explanation: {
      xianxia: {
        simple: 'Touching a weak stone directly gives it immediate counter-play and extra shape to lean on.',
        comprehensive: 'Attack from a one-space or knight’s-move distance so you surround the weak group without helping it stabilize.',
      },
      classic: {
        simple: 'When chasing a weak group, approach loosely from one or two spaces away rather than touching it.',
        comprehensive: 'Contact plays help the defender gain liberties and form eyes; loose caps and pincers keep the defender under pressure.',
      },
    },
  },
];

export function selectSituationalWisdom(input: {
  readonly trigger: WisdomTrigger;
  readonly theme: ThemeMode;
  readonly turnNumber?: number;
}): WisdomEntry {
  const matching = MASTER_WISDOM_POOL.filter((entry) => entry.trigger === input.trigger);
  const pool =
    matching.length > 0
      ? matching
      : MASTER_WISDOM_POOL.filter((entry) => entry.trigger === 'general');
  const safePool = pool.length > 0 ? pool : MASTER_WISDOM_POOL;
  const rawIndex = Number.isFinite(input.turnNumber) ? Math.trunc(input.turnNumber ?? 0) : 0;
  const index = Math.abs(rawIndex) % safePool.length;
  const selected = safePool[index] ?? safePool[0];
  if (!selected) {
    throw new Error('MASTER_WISDOM_POOL must not be empty');
  }
  return selected;
}
