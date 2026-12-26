import type { BoardSize, SetupStone, StoneColor, ThemeMode } from '@dao-of-go/shared';

export type LessonTier = 'rules' | 'tactics' | 'strategy';

export interface LessonStep {
  readonly prompt: Record<ThemeMode, { readonly simple: string; readonly comprehensive: string }>;
  readonly acceptedMoves: readonly string[];
  readonly hintCoord: string;
  readonly opponentReply?: string | null;
  readonly showLibertiesAt?: readonly string[];
  readonly atariAt?: readonly string[];
  readonly highlightCoords?: readonly string[];
  readonly onCorrect: Record<ThemeMode, string>;
  readonly onWrong: Record<ThemeMode, string>;
}

export interface CodexLesson {
  readonly id: string;
  readonly order: number;
  readonly tier: LessonTier;
  readonly boardSize: BoardSize;
  readonly title: Record<ThemeMode, string>;
  readonly subtitle: Record<ThemeMode, string>;
  readonly goal: Record<ThemeMode, string>;
  readonly initialStones: readonly SetupStone[];
  readonly initialPlayer: StoneColor;
  readonly steps: readonly LessonStep[];
  readonly takeaway: Record<ThemeMode, { readonly simple: string; readonly comprehensive: string }>;
  readonly scriptureChapterId: string;
  readonly scaleNotes: Record<BoardSize, Record<ThemeMode, string>>;
}

export const CODEX_LESSONS: readonly CodexLesson[] = [
  // -------------------------------------------------------------------------
  // Tier 1 — Rules (6 lessons)
  // -------------------------------------------------------------------------
  {
    id: 'capture-opener',
    order: 1,
    tier: 'rules',
    boardSize: 9,
    title: {
      xianxia: '9×9 One-Liberty Capture Opener · 玉简初试',
      classic: '9×9 One-Liberty Capture Opener',
    },
    subtitle: {
      xianxia: 'Sever a trapped rival stone’s last remaining spirit breath.',
      classic: 'Take the final liberty of an isolated stone in atari.',
    },
    goal: {
      xianxia: 'Black to play. Seal White E5’s final breath (气) to capture it.',
      classic: 'Black to play. Capture White at E5 by filling its last liberty.',
    },
    initialStones: [
      { color: 'W', vertex: [4, 4] }, // E5
      { color: 'B', vertex: [4, 3] }, // E6
      { color: 'B', vertex: [3, 4] }, // D5
      { color: 'B', vertex: [5, 4] }, // F5
      { color: 'B', vertex: [2, 6] }, // C3
      { color: 'W', vertex: [6, 2] }, // G7
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'White’s stone at E5 only has one breath left—right below it. Tap that empty crossing to lift it from the board.',
            comprehensive: 'A lone stone in the center starts with four orthogonal liberties (气). Black already holds E6, D5, and F5, leaving White E5 in atari (打吃) with one last breath at E4.',
          },
          classic: {
            simple: 'White at E5 has only one empty point touching it (up, down, left, or right). Play there to capture it.',
            comprehensive: 'White’s stone at E5 is in atari: Black stones occupy E6, D5, and F5, leaving E4 as its sole remaining orthogonal liberty. Play E4 to complete the capture.',
          },
        },
        acceptedMoves: ['E4'],
        hintCoord: 'E4',
        showLibertiesAt: ['E5'],
        atariAt: ['E5'],
        highlightCoords: ['E4'],
        onCorrect: {
          xianxia: 'Seal severed! Taking E4 collapsed White’s final breath (气) and lifted E5 off the board.',
          classic: 'Capture complete! Filling E4 removed White’s last liberty at E5.',
        },
        onWrong: {
          xianxia: 'White E5 still draws breath! Count the four straight lines leaving E5—only one crossing remains open.',
          classic: 'White at E5 still has an open liberty. Look at the empty intersection directly adjacent to E5.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Seal every orthogonal breath (气) around an enemy stone and it vanishes from the board.',
        comprehensive: 'Liberties follow grid lines orthogonally (never diagonally). Reducing an enemy group to zero liberties captures every stone in that chain immediately.',
      },
      classic: {
        simple: 'Fill all orthogonal empty points next to an enemy stone to capture it.',
        comprehensive: 'A stone’s liberties are its orthogonally adjacent empty intersections; filling the last liberty removes the stone from the board.',
      },
    },
    scriptureChapterId: 'rules-liberties-capture',
    scaleNotes: {
      9: {
        xianxia: '9×9 Quick Tactical Arena — the opener lives here. One trapped stone, zero clutter.',
        classic: '9×9 — the opener lives here. Big targets, pure capturing practice.',
      },
      13: {
        xianxia: '13×13 Inner Court — the same final-liberty seal appears inside bigger skirmishes.',
        classic: '13×13 — the same atari pattern shows up inside larger local fights.',
      },
      19: {
        xianxia: '19×19 Grand Battle — spotting that last breath still decides full-board fights.',
        classic: '19×19 — spotting the last liberty still decides full-board fights.',
      },
    },
  },
  {
    id: 'intersections-and-liberties',
    order: 2,
    tier: 'rules',
    boardSize: 9,
    title: {
      xianxia: 'United Chains & Shared Breaths · 同气连枝',
      classic: 'Connected Chains & Shared Liberties',
    },
    subtitle: {
      xianxia: 'Stones linked along grid lines share one breath—capture two as easily as one.',
      classic: 'Connected stones of one color share liberties and are captured together.',
    },
    goal: {
      xianxia: 'Black to play. Seal the shared final breath of White’s linked pair D5–E5.',
      classic: 'Black to play. Capture White’s two-stone group D5–E5 on its final liberty.',
    },
    initialStones: [
      { color: 'W', vertex: [3, 4] }, // D5
      { color: 'W', vertex: [4, 4] }, // E5
      { color: 'B', vertex: [3, 3] }, // D6
      { color: 'B', vertex: [4, 3] }, // E6
      { color: 'B', vertex: [2, 4] }, // C5
      { color: 'B', vertex: [5, 4] }, // F5
      { color: 'B', vertex: [3, 5] }, // D4
      { color: 'B', vertex: [1, 2] }, // B7
      { color: 'W', vertex: [6, 7] }, // G2
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'White’s D5 and E5 touch along a grid line, so they breathe as one chain. Find their one open crossing and seal both together!',
            comprehensive: 'Because D5 and E5 are orthogonally connected, neither stone survives on its own—they share one pooled liberty count. Five of their six outer points are Black, leaving E4 alone.',
          },
          classic: {
            simple: 'White’s two stones at D5 and E5 are connected on a line, so they share liberties as one group. Fill their last liberty.',
            comprehensive: 'Connected chains share all liberties together. Black covers D6, E6, C5, F5, and D4, leaving E4 as the sole remaining liberty for both D5 and E5.',
          },
        },
        acceptedMoves: ['E4'],
        hintCoord: 'E4',
        showLibertiesAt: ['D5', 'E5'],
        atariAt: ['D5', 'E5'],
        highlightCoords: ['E4'],
        onCorrect: {
          xianxia: 'Both stones lifted at once! Linked stones rise together and fall together.',
          classic: 'Captured both stones! Connected groups always share liberties and get captured together.',
        },
        onWrong: {
          xianxia: 'That point does not touch White’s last shared breath. Check directly beneath E5.',
          classic: 'That does not remove the last liberty of D5–E5. Look directly below E5.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Stones touching horizontally or vertically form one chain and share every breath.',
        comprehensive: 'Diagonal stones stay separate, while orthogonal stones fuse into a single chain whose entire life depends on its combined liberties.',
      },
      classic: {
        simple: 'Orthogonally touching stones form one connected group that shares liberties.',
        comprehensive: 'Diagonal stones never share liberties; only horizontal and vertical connections unite stones into a single capturable group.',
      },
    },
    scriptureChapterId: 'rules-board-turns',
    scaleNotes: {
      9: {
        xianxia: '9×9 — easy to count every orthogonal intersection around a small chain.',
        classic: '9×9 — clear sightlines for counting group liberties.',
      },
      13: {
        xianxia: '13×13 — chains weave across sides; always count the whole chain’s breaths.',
        classic: '13×13 — larger fights often turn on noticing which stones are connected.',
      },
      19: {
        xianxia: '19×19 — vast dragons live or die by one shared liberty.',
        classic: '19×19 — huge groups share liberties across many lines; count carefully.',
      },
    },
  },
  {
    id: 'save-atari-stone',
    order: 3,
    tier: 'rules',
    boardSize: 9,
    title: {
      xianxia: 'Escaping the Snare · 逃出虎口',
      classic: 'Escaping Atari',
    },
    subtitle: {
      xianxia: 'When a lone stone drops to one breath, extend into open space—then keep breathing.',
      classic: 'Rescue a stone in atari by extending out to gain fresh liberties.',
    },
    goal: {
      xianxia: 'Black to play. Rescue Black D5 from atari and gain safe breathing room.',
      classic: 'Black to play. Save Black D5 from atari and build 3+ liberties.',
    },
    initialStones: [
      { color: 'B', vertex: [3, 4] }, // D5
      { color: 'W', vertex: [3, 3] }, // D6
      { color: 'W', vertex: [4, 3] }, // E6
      { color: 'W', vertex: [4, 4] }, // E5
      { color: 'W', vertex: [2, 3] }, // C6
      { color: 'W', vertex: [2, 4] }, // C5
      { color: 'B', vertex: [6, 6] }, // G3
      { color: 'W', vertex: [6, 2] }, // G7
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'Black D5 is surrounded on three sides and down to a single breath! Step onto its last open crossing to pull out into space.',
            comprehensive: 'White holds C5, D6, and E5 around Black D5, putting D5 in atari at D4. Extend onto D4 immediately so the pair shares three new breaths.',
          },
          classic: {
            simple: 'Black D5 only has one liberty left! Extend onto that open liberty to keep it alive.',
            comprehensive: 'Black D5 is in atari with only D4 remaining. Playing D4 connects D5 to three fresh liberties (C4, E4, and D3).',
          },
        },
        acceptedMoves: ['D4'],
        hintCoord: 'D4',
        opponentReply: 'C4',
        atariAt: ['D5'],
        showLibertiesAt: ['D5'],
        highlightCoords: ['D4'],
        onCorrect: {
          xianxia: 'Good extension! White presses from the left at C4, trimming your breaths to two.',
          classic: 'Nice escape! White follows up at C4, leaving your two-stone group with two liberties.',
        },
        onWrong: {
          xianxia: 'If you ignore D5 now, White takes D4 next turn and lifts it off the board.',
          classic: 'If Black plays elsewhere, White captures D5 at D4 immediately.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'White chased you to C4. Extend downward one more step or turn right to open up three or four breaths.',
            comprehensive: 'Your D5–D4 chain now has two liberties (D3 and E4). Extending straight down to D3 opens four breaths and stabilizes the group cleanly.',
          },
          classic: {
            simple: 'White pressed at C4, leaving D5–D4 with two liberties. Extend to D3 or E4 to give your group plenty of breathing room.',
            comprehensive: 'With two liberties left (D3 and E4), extending to D3 creates a sturdy three-stone line with four liberties.',
          },
        },
        acceptedMoves: ['D3', 'E4'],
        hintCoord: 'D3',
        showLibertiesAt: ['D4', 'D5'],
        highlightCoords: ['D3', 'E4'],
        onCorrect: {
          xianxia: 'Now your chain breathes freely with plenty of open crossings—White can no longer trap it with simple atari.',
          classic: 'Safe! Your group now has plenty of liberties and cannot be captured in a straight chase.',
        },
        onWrong: {
          xianxia: 'Don’t leave D5–D4 stuck on two breaths—extend onto D3 or E4.',
          classic: 'Keep escaping! Extend to D3 or E4 to expand your liberties.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Count breaths every turn: extending onto your last breath only works when it opens two or more fresh crossings.',
        comprehensive: 'Escaping atari requires checking that your extension actually gains liberties instead of running into an enemy wall.',
      },
      classic: {
        simple: 'To save a stone in atari, extend into open space so your liberties jump to 2 or more.',
        comprehensive: 'Extending from atari works when the new stone gains multiple liberties; always check ahead before pulling a threatened stone out.',
      },
    },
    scriptureChapterId: 'rules-liberties-capture',
    scaleNotes: {
      9: {
        xianxia: '9×9 — escaping toward the center quickly collides with the far side.',
        classic: '9×9 — escaping stones quickly run into opposing groups.',
      },
      13: {
        xianxia: '13×13 — extending out into the middle creates running battles across the courtyard.',
        classic: '13×13 — escaping groups often spark running fights into open space.',
      },
      19: {
        xianxia: '19×19 — a rescued group can run all the way across the board to find allies.',
        classic: '19×19 — there is wide open space to run, connect, or build two eyes.',
      },
    },
  },
  {
    id: 'suicide-capture-exception',
    order: 4,
    tier: 'rules',
    boardSize: 9,
    title: {
      xianxia: 'Forbidden Point & Capture Exception · 禁入提子',
      classic: 'Suicide Rule & Capture Exception',
    },
    subtitle: {
      xianxia: 'Stepping into zero breaths is forbidden—unless your stone captures foes first.',
      classic: 'Why playing into zero liberties is illegal unless it captures enemy stones.',
    },
    goal: {
      xianxia: 'Black to play. Notice J1 would be illegal suicide—find the zero-breath corner point where Black legally captures!',
      classic: 'Black to play. Playing at J1 is illegal suicide, but playing at A9 captures two White stones.',
    },
    initialStones: [
      { color: 'W', vertex: [1, 0] }, // B9
      { color: 'W', vertex: [0, 1] }, // A8
      { color: 'B', vertex: [2, 0] }, // C9
      { color: 'B', vertex: [1, 1] }, // B8
      { color: 'B', vertex: [0, 2] }, // A7
      { color: 'W', vertex: [7, 8] }, // H1
      { color: 'W', vertex: [8, 7] }, // J2
      { color: 'B', vertex: [6, 7] }, // G2
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'Look at the top-left corner A9: it has zero open neighbors, just like J1 at the bottom-right. Why is A9 legal while J1 is barred? Tap A9!',
            comprehensive: 'Playing at J1 leaves Black with zero liberties and captures nothing (illegal suicide). At A9, Black also has no open neighbors—but A9 fills the final liberty of BOTH White B9 and A8, removing them first!',
          },
          classic: {
            simple: 'Compare the corners: J1 is illegal suicide because White has liberties outside. At A9, White has no other liberties—play A9 to capture!',
            comprehensive: 'Rule order matters: place the stone, remove any enemy groups with zero liberties, then check your own liberties. At A9, White’s B9 and A8 are captured immediately, leaving A9 with two liberties.',
          },
        },
        acceptedMoves: ['A9'],
        hintCoord: 'A9',
        atariAt: ['B9', 'A8'],
        highlightCoords: ['A9'],
        onCorrect: {
          xianxia: 'Two White stones vanished at once! Capturing resolves first, opening fresh breaths at B9 and A8.',
          classic: 'Legal capture! Removing White’s B9 and A8 gives Black at A9 two open liberties.',
        },
        onWrong: {
          xianxia: 'Check the top-left corner A9—both White stones touching it are down to their final breath.',
          classic: 'Not there! Look at the top-left corner A9, where both White stones have only A9 left.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Zero-breath moves are barred unless they immediately capture enemy stones.',
        comprehensive: 'Remember the rule sequence: enemy captures happen before checking whether your placed stone has liberties.',
      },
      classic: {
        simple: 'Zero-liberty moves are illegal suicide—unless they immediately capture enemy stones.',
        comprehensive: 'Always check whether a tight corner pocket removes the opponent’s last liberty before assuming the point is forbidden.',
      },
    },
    scriptureChapterId: 'rules-suicide-ko',
    scaleNotes: {
      9: {
        xianxia: '9×9 — corner captures like A9 decide tight edge fights.',
        classic: '9×9 — corner capture exceptions come up constantly in tight fights.',
      },
      13: {
        xianxia: '13×13 — eye-space battles along the sides depend on this exact rule.',
        classic: '13×13 — side and corner eye battles rely on this capture-first rule.',
      },
      19: {
        xianxia: '19×19 — understanding why true two-eye life works starts right here.',
        classic: '19×19 — this rule is the mathematical reason two separate eyes can never be killed.',
      },
    },
  },
  {
    id: 'ko-rule',
    order: 5,
    tier: 'rules',
    boardSize: 9,
    title: {
      xianxia: 'The Calamity of Ko & Ko Threats · 打劫与劫材',
      classic: 'Ko Rule & Ko Threats',
    },
    subtitle: {
      xianxia: 'Break an infinite capture loop by forcing an answer elsewhere first.',
      classic: 'Capture a ko, answer your opponent’s ko threat, and play your own ko threat.',
    },
    goal: {
      xianxia: 'Black to play. Capture the ko at D5, respond to White’s threat, then create your own ko threat when D5 is locked!',
      classic: 'Black to play. Experience a full 3-step ko exchange and learn why ko threats matter.',
    },
    initialStones: [
      // Center ko around D5/E5
      { color: 'B', vertex: [4, 3] }, // E6
      { color: 'B', vertex: [4, 5] }, // E4
      { color: 'B', vertex: [5, 4] }, // F5
      { color: 'W', vertex: [4, 4] }, // E5
      { color: 'W', vertex: [3, 3] }, // D6
      { color: 'W', vertex: [3, 5] }, // D4
      { color: 'W', vertex: [2, 4] }, // C5
      // Top-right threat target (B 3-stone group with 2 liberties H7, J6)
      { color: 'B', vertex: [7, 1] }, // H8
      { color: 'B', vertex: [8, 1] }, // J8
      { color: 'B', vertex: [8, 2] }, // J7
      { color: 'W', vertex: [7, 0] }, // H9
      { color: 'W', vertex: [8, 0] }, // J9
      { color: 'W', vertex: [6, 1] }, // G8
      { color: 'W', vertex: [6, 2] }, // G7
      // Bottom-left threat target (W 2-stone group with 2 liberties A2, B2)
      { color: 'W', vertex: [0, 8] }, // A1
      { color: 'W', vertex: [1, 8] }, // B1
      { color: 'B', vertex: [2, 8] }, // C1
      { color: 'B', vertex: [2, 7] }, // C2
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'White’s center stone E5 has only one breath left at D5. Capture it to open the ko!',
            comprehensive: 'Play D5 to capture White E5. Under the ko rule, White will not be allowed to immediately play E5 back without first playing elsewhere.',
          },
          classic: {
            simple: 'White E5 is in atari at D5. Capture it first to start the ko.',
            comprehensive: 'Play D5 to capture White E5. Because immediate recapture at E5 would repeat the position, White must play a ko threat elsewhere first.',
          },
        },
        acceptedMoves: ['D5'],
        hintCoord: 'D5',
        opponentReply: 'H7',
        atariAt: ['E5'],
        highlightCoords: ['D5'],
        onCorrect: {
          xianxia: 'Ko taken! Barred from retaking E5 right away, White strikes at H7, putting three of your corner stones in atari!',
          classic: 'Captured! Because E5 is temporarily illegal by the ko rule, White plays a ko threat at H7, putting your top-right group in atari.',
        },
        onWrong: {
          xianxia: 'Capture White E5 at D5 first.',
          classic: 'Start by capturing White E5 at D5.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'White’s threat at H7 puts your three top-right stones on one breath! Save them at J6.',
            comprehensive: 'Three stones in the corner outweigh a single ko stone. Answer the ko threat cleanly by extending to J6.',
          },
          classic: {
            simple: 'Your three top-right stones only have one liberty left at J6. Answer White’s ko threat at J6!',
            comprehensive: 'Saving three stones is much bigger than one ko point—extend to J6. Notice that changing the board will now unlock E5 for White.',
          },
        },
        acceptedMoves: ['J6'],
        hintCoord: 'J6',
        opponentReply: 'E5',
        atariAt: ['H8', 'J8', 'J7'],
        highlightCoords: ['J6'],
        onCorrect: {
          xianxia: 'Group saved! Now that the board changed, White retakes the center ko at E5.',
          classic: 'Saved! Because the board state changed at J6, White is now legally allowed to recapture the ko at E5.',
        },
        onWrong: {
          xianxia: 'Don’t lose three stones to save one ko point—extend at J6!',
          classic: 'Your top-right group is in atari! Save those three stones at J6.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'Now D5 is locked by the ko rule—you cannot retake immediately! Threaten White’s two bottom-left stones (A1–B1) at B2 or A2.',
            comprehensive: 'Because retaking D5 right now would recreate the previous board position, play a forcing ko threat against White A1–B1 at B2 (or A2) to earn your next turn at the ko.',
          },
          classic: {
            simple: 'D5 is now illegal by the ko rule! Play a ko threat against White A1–B1 (at B2 or A2) instead.',
            comprehensive: 'You cannot recapture at D5 immediately. Put White’s two-stone group A1–B1 into atari at B2 (or A2) as a ko threat.',
          },
        },
        acceptedMoves: ['B2', 'A2'],
        hintCoord: 'B2',
        atariAt: ['A1', 'B1'],
        highlightCoords: ['B2', 'A2'],
        onCorrect: {
          xianxia: 'Crisp ko threat! Either White answers bottom-left and lets you retake D5, or you capture A1–B1!',
          classic: 'Great ko threat! If White saves A1–B1, you can legally recapture the ko at D5 next turn.',
        },
        onWrong: {
          xianxia: 'D5 is banned for one turn by the ko rule! Look at the bottom-left where White A1–B1 only has two breaths.',
          classic: 'You cannot retake D5 right away. Put White A1–B1 in atari at B2 or A2 first.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Never repeat the exact board in one turn—play a sharp ko threat elsewhere before recapturing.',
        comprehensive: 'Positional Superko forbids repeating any prior board state. Ko fights become lively contests of finding the largest forcing threats around the board.',
      },
      classic: {
        simple: 'You cannot immediately retake a ko; first play a forcing threat elsewhere to change the board.',
        comprehensive: 'A ko fight alternates local recaptures with ko threats elsewhere until one side connects the ko or ignores a threat.',
      },
    },
    scriptureChapterId: 'rules-suicide-ko',
    scaleNotes: {
      9: {
        xianxia: '9×9 — ko threats are scarce, so every 2-stone atari becomes precious!',
        classic: '9×9 — fewer ko threats exist, making each ko fight tense and sharp.',
      },
      13: {
        xianxia: '13×13 — side fights supply rich ko threats when a corner ko erupts.',
        classic: '13×13 — multiple local sectors create interesting ko threat exchanges.',
      },
      19: {
        xianxia: '19×19 — sprawling boards turn major ko fights into whole-game drama.',
        classic: '19×19 — full boards hold dozens of ko threats, making ko timing a major art.',
      },
    },
  },
  {
    id: 'area-scoring',
    order: 6,
    tier: 'rules',
    boardSize: 9,
    title: {
      xianxia: 'Closing the Border & Area Counting · 收官数子',
      classic: 'Closing Borders & Chinese Area Scoring',
    },
    subtitle: {
      xianxia: 'Seal the last open boundary, then pass twice to tally living stones plus enclosed ground.',
      classic: 'Close the final border intersection, then pass to enter Chinese area scoring.',
    },
    goal: {
      xianxia: 'Black to play. Seal the last gap in your wall at D5, then pass to conclude the match.',
      classic: 'Black to play. Close the boundary at D5, then pass when no valuable moves remain.',
    },
    initialStones: [
      { color: 'B', vertex: [3, 0] }, // D9
      { color: 'B', vertex: [3, 1] }, // D8
      { color: 'B', vertex: [3, 2] }, // D7
      { color: 'B', vertex: [3, 3] }, // D6
      { color: 'B', vertex: [3, 5] }, // D4
      { color: 'B', vertex: [3, 6] }, // D3
      { color: 'B', vertex: [3, 7] }, // D2
      { color: 'B', vertex: [3, 8] }, // D1
      { color: 'W', vertex: [5, 0] }, // F9
      { color: 'W', vertex: [5, 1] }, // F8
      { color: 'W', vertex: [5, 2] }, // F7
      { color: 'W', vertex: [5, 3] }, // F6
      { color: 'W', vertex: [5, 4] }, // F5
      { color: 'W', vertex: [5, 5] }, // F4
      { color: 'W', vertex: [5, 6] }, // F3
      { color: 'W', vertex: [5, 7] }, // F2
      { color: 'W', vertex: [5, 8] }, // F1
      { color: 'W', vertex: [4, 4] }, // E5
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'One breach remains in Black’s vertical wall! Close D5 so White E5 cannot slip into your left-side realm.',
            comprehensive: 'Before passing, every boundary between Black and White must be sealed. Playing D5 encloses all 27 empty points in columns A–C plus 9 Black stones (36 area points).',
          },
          classic: {
            simple: 'Your wall has one open gap at D5. Play D5 to seal off the entire left side cleanly.',
            comprehensive: 'Never pass with an open border! Closing D5 prevents White from entering columns A–C and locks in Black’s left-side area.',
          },
        },
        acceptedMoves: ['D5'],
        hintCoord: 'D5',
        opponentReply: 'pass',
        highlightCoords: ['D5'],
        onCorrect: {
          xianxia: 'Border sealed! Seeing nothing left to gain, White passes.',
          classic: 'Boundary sealed! White sees no useful points left and passes.',
        },
        onWrong: {
          xianxia: 'Look along column D—only one empty crossing remains open against White E5.',
          classic: 'Check the open gap in your vertical wall along column D.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'White has passed and every border is shut. Pass now to conclude the game and count area!',
            comprehensive: 'Note that playing inside your own sealed A–C territory neither increases nor decreases Chinese area score (+1 stone, -1 empty point). Passing ends play cleanly.',
          },
          classic: {
            simple: 'White passed and all borders are closed. Play Pass to finish the game and start scoring.',
            comprehensive: 'Two consecutive passes end the game and begin Chinese area scoring (living stones + surrounded empty points + White’s 7.5 komi).',
          },
        },
        acceptedMoves: ['pass'],
        hintCoord: 'pass',
        onCorrect: {
          xianxia: 'Two consecutive passes! Both realms stand ready for Chinese area counting.',
          classic: 'Two consecutive passes complete the game and begin Chinese area scoring!',
        },
        onWrong: {
          xianxia: 'All borders are sealed—select Pass rather than placing extra stones inside your own walls.',
          classic: 'The borders are completely closed—choose Pass to end the game.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Seal every border first, then pass twice to count living stones plus enclosed empty crossings.',
        comprehensive: 'Under Chinese area scoring, placing extra stones inside your own already-sealed territory does not change your score—so pass once all borders and neutral points are settled.',
      },
      classic: {
        simple: 'Games end on two consecutive passes; score = living stones + surrounded empty points (+ komi).',
        comprehensive: 'Close all borders and claim any neutral points before passing; extra defensive stones inside your own territory never hurt your Chinese area score.',
      },
    },
    scriptureChapterId: 'rules-endgame-scoring',
    scaleNotes: {
      9: {
        xianxia: '9×9 — with 81 total points, even a 1-point border swing matters.',
        classic: '9×9 — small boards make area counting easy to verify by eye.',
      },
      13: {
        xianxia: '13×13 — check all four edges before passing.',
        classic: '13×13 — scan every side border for one-point gaps before passing.',
      },
      19: {
        xianxia: '19×19 — clean border closure and filling neutral points before passing saves real points.',
        classic: '19×19 — make a habit of checking every boundary and dame point before passing.',
      },
    },
  },

  // -------------------------------------------------------------------------
  // Tier 2 — Tactics (8 lessons)
  // -------------------------------------------------------------------------
  {
    id: 'two-eyes-life',
    order: 7,
    tier: 'tactics',
    boardSize: 9,
    title: {
      xianxia: 'Forming Two True Eyes · 两眼活棋',
      classic: 'Two Eyes: Making Unconditional Life',
    },
    subtitle: {
      xianxia: 'Divide one wide pocket into two separate eyes so no siege can touch you.',
      classic: 'Split a three-point eye space at the vital point to make two separate eyes.',
    },
    goal: {
      xianxia: 'Black to play. Split your bottom-left pocket into two independent eyes so White can never capture your group.',
      classic: 'Black to play. Play the vital point to create two separate eyes and live.',
    },
    initialStones: [
      { color: 'B', vertex: [0, 7] }, // A2
      { color: 'B', vertex: [1, 7] }, // B2
      { color: 'B', vertex: [2, 7] }, // C2
      { color: 'B', vertex: [3, 7] }, // D2
      { color: 'B', vertex: [3, 8] }, // D1
      { color: 'W', vertex: [0, 6] }, // A3
      { color: 'W', vertex: [1, 6] }, // B3
      { color: 'W', vertex: [2, 6] }, // C3
      { color: 'W', vertex: [3, 6] }, // D3
      { color: 'W', vertex: [4, 7] }, // E2
      { color: 'W', vertex: [4, 8] }, // E1
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'Your corner chain encloses three empty crossings in a row: A1, B1, C1. Play right in the middle to split one big pocket into two separate eyes!',
            comprehensive: 'A straight-three eye space (A1–B1–C1) lives if and only if Black occupies the center point B1. If Black plays A1 or C1 instead, White plays B1 and kills the whole group!',
          },
          classic: {
            simple: 'Black has three empty points in a row (A1, B1, C1). Play the middle point to divide it into two separate eyes.',
            comprehensive: 'This straight-three shape is the classic vital-point pattern: playing B1 splits A1 and C1 into two independent eyes so White can never capture.',
          },
        },
        acceptedMoves: ['B1'],
        hintCoord: 'B1',
        showLibertiesAt: ['A2'],
        highlightCoords: ['A1', 'B1', 'C1'],
        onCorrect: {
          xianxia: 'Two separate eyes at A1 and C1! Neither can be filled without suicide, so this group is immortal.',
          classic: 'Alive! A1 and C1 are now two independent eyes—White can never legally capture your group.',
        },
        onWrong: {
          xianxia: 'If you play on the side of the pocket, White steals B1 and collapses your space into one false/single eye!',
          classic: 'Playing A1 or C1 lets White play B1 and destroy your second eye. Take the center point B1!',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Split a three-point sanctuary right down the middle to forge two separate eyes.',
        comprehensive: 'Two independent 1-point eyes make any connected group permanently uncapturable under the suicide rule.',
      },
      classic: {
        simple: 'Two separate eyes guarantee unconditional life; look for the vital center point.',
        comprehensive: 'In straight-three and many larger eye shapes, the center intersection is the vital point for both life (defender) and death (attacker).',
      },
    },
    scriptureChapterId: 'tactics-life-and-eyes',
    scaleNotes: {
      9: {
        xianxia: '9×9 — a single living group in the corner can swing half the board.',
        classic: '9×9 — one live corner group often decides the entire game.',
      },
      13: {
        xianxia: '13×13 — making two eyes under attack lets your other stones fight elsewhere.',
        classic: '13×13 — settling two eyes locally lets you tenuki to big open areas.',
      },
      19: {
        xianxia: '19×19 — huge dragons across the board still live or die on this exact 2-eye principle.',
        classic: '19×19 — even 30-stone groups must secure two true eyes (or escape) to survive.',
      },
    },
  },
  {
    id: 'false-eye-kill',
    order: 8,
    tier: 'tactics',
    boardSize: 9,
    title: {
      xianxia: 'Shattering a False Eye · 破除假眼',
      classic: 'Destroying a False Eye',
    },
    subtitle: {
      xianxia: 'Strike the loose stone at a diagonal fracture to collapse an illusory sanctuary.',
      classic: 'Put a disconnected corner stone in atari so the opponent must fill their own false eye.',
    },
    goal: {
      xianxia: 'Black to play. Prove White’s A9 pocket is a false eye and capture all of White’s top-left group.',
      classic: 'Black to play. Exploit the false eye at A9 to capture White’s entire top-left group.',
    },
    initialStones: [
      { color: 'W', vertex: [0, 1] }, // A8
      { color: 'W', vertex: [1, 0] }, // B9
      { color: 'W', vertex: [2, 0] }, // C9
      { color: 'W', vertex: [2, 1] }, // C8
      { color: 'W', vertex: [3, 1] }, // D8
      { color: 'W', vertex: [4, 1] }, // E8
      { color: 'W', vertex: [4, 0] }, // E9
      { color: 'B', vertex: [1, 1] }, // B8
      { color: 'B', vertex: [1, 2] }, // B7
      { color: 'B', vertex: [2, 2] }, // C7
      { color: 'B', vertex: [3, 2] }, // D7
      { color: 'B', vertex: [4, 2] }, // E7
      { color: 'B', vertex: [5, 0] }, // F9
      { color: 'B', vertex: [5, 1] }, // F8
      { color: 'B', vertex: [5, 2] }, // F7
      { color: 'B', vertex: [0, 3] }, // A6
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'White seems to have two eyes (A9 and D9), but Black holds B8 on the diagonal! Put White A8 in atari from below.',
            comprehensive: 'White A8 is disconnected from B9 because Black sits at B8. Playing A9 directly would be suicide, so put A8 in atari at A7 first!',
          },
          classic: {
            simple: 'White appears to have two eyes (A9 and D9), but A8 is cut off by Black B8. Put A8 in atari at A7!',
            comprehensive: 'Because Black controls the diagonal B8, A9 is a false eye. Play A7 to put A8 in atari and force White to connect.',
          },
        },
        acceptedMoves: ['A7'],
        hintCoord: 'A7',
        opponentReply: 'A9',
        atariAt: ['A8'],
        highlightCoords: ['A7', 'B8'],
        onCorrect: {
          xianxia: 'White frantically connects at A9—filling their own false eye! Now only one breath remains.',
          classic: 'White fills the false eye at A9 to save A8, leaving the entire eight-stone group with a single eye!',
        },
        onWrong: {
          xianxia: 'Look at White A8 on the left edge—attack it from A7 rather than stepping into A9.',
          classic: 'Play A7 to put White A8 in atari.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'White’s entire group now shares a single last breath at D9. Strike D9 to sweep all eight stones!',
            comprehensive: 'With A9 filled, White’s 8-stone chain only has D9 left. Capture everything at D9.',
          },
          classic: {
            simple: 'With A9 filled, White’s whole group has only one liberty left at D9. Capture it!',
            comprehensive: 'Play D9 to remove White’s final liberty and capture all eight White stones.',
          },
        },
        acceptedMoves: ['D9'],
        hintCoord: 'D9',
        atariAt: ['D8'],
        highlightCoords: ['D9'],
        onCorrect: {
          xianxia: 'Eight stones swept cleanly! That is why every master checks the diagonal corners of an eye.',
          classic: 'Eight stones captured! Checking diagonal control turns fake “two-eye” shapes into clean kills.',
        },
        onWrong: {
          xianxia: 'White’s last remaining breath is inside D9!',
          classic: 'Play D9 to capture White’s entire group.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'An eye whose diagonal corners belong to the enemy can be collapsed by atari.',
        comprehensive: 'Count diagonal control around corner and edge eyes; if a surrounding stone can be put in atari, the eye is false.',
      },
      classic: {
        simple: 'An eye is false if the opponent controls its diagonals and can force you to fill it.',
        comprehensive: 'Always verify that the stones forming an eye wall are truly connected or protected against atari.',
      },
    },
    scriptureChapterId: 'tactics-life-and-eyes',
    scaleNotes: {
      9: {
        xianxia: '9×9 — edge pockets often hide false eyes in tight corner fights.',
        classic: '9×9 — edge eyes frequently turn out to be false when diagonals are lost.',
      },
      13: {
        xianxia: '13×13 — check false eyes before trusting a group’s life and playing elsewhere.',
        classic: '13×13 — always check whether an eye is real before assuming a group is safe.',
      },
      19: {
        xianxia: '19×19 — mistaking a false eye for a real one can sink an entire dragon.',
        classic: '19×19 — spotting false eyes quickly turns losing fights into sudden wins.',
      },
    },
  },
  {
    id: 'ladder-chase',
    order: 9,
    tier: 'tactics',
    boardSize: 9,
    title: {
      xianxia: 'The Zig-Zag Ladder · 征子追击',
      classic: 'The Ladder Chase',
    },
    subtitle: {
      xianxia: 'Drive a fleeing stone diagonally in ceaseless atari until it hits your waiting wall.',
      classic: 'Chase a stone step by step in atari toward your waiting stones.',
    },
    goal: {
      xianxia: 'Black to play. Drive White E5 in a 3-step ladder into your waiting wall at G6–H6.',
      classic: 'Black to play. Execute a 3-move ladder to capture White’s escaping stones.',
    },
    initialStones: [
      { color: 'W', vertex: [4, 4] }, // E5
      { color: 'B', vertex: [3, 4] }, // D5
      { color: 'B', vertex: [3, 3] }, // D6
      { color: 'B', vertex: [4, 5] }, // E4
      { color: 'B', vertex: [5, 5] }, // F4
      { color: 'B', vertex: [6, 3] }, // G6
      { color: 'B', vertex: [7, 3] }, // H6
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'White E5 has two breaths: F5 and E6. Drive it toward your waiting Black stones at G6–H6 by playing atari from below at F5!',
            comprehensive: 'If Black plays E6, White escapes right via F5 → G5. Play F5 to force White upward onto E6 toward Black’s G6–H6 wall.',
          },
          classic: {
            simple: 'White E5 has two liberties (F5 and E6). Play atari at F5 to drive White toward your G6–H6 wall.',
            comprehensive: 'Playing E6 lets White escape via F5 → G5. Play F5 to start the ladder toward your G6–H6 stones.',
          },
        },
        acceptedMoves: ['F5'],
        hintCoord: 'F5',
        opponentReply: 'E6',
        atariAt: ['E5'],
        highlightCoords: ['F5'],
        onCorrect: {
          xianxia: 'White extends to E6, still trapped on two breaths!',
          classic: 'White extends to E6 with two liberties left. Keep the ladder going!',
        },
        onWrong: {
          xianxia: 'If you atari at E6, White escapes right through F5! Push from F5 toward your waiting G6 stone.',
          classic: 'Playing E6 allows White to run out at F5. Play F5 to herd White into G6.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'Keep White on one breath without letting it slip right! Turn across its head at E7.',
            comprehensive: 'Now White E5–E6 has liberties at E7 and F6. Play E7 so White can only crawl into F6—straight against your G6 stone!',
          },
          classic: {
            simple: 'White E5–E6 has liberties at E7 and F6. Play atari at E7 to steer White into F6.',
            comprehensive: 'Play E7 to keep White confined to two liberties; White is forced to extend to F6 right next to Black G6.',
          },
        },
        acceptedMoves: ['E7'],
        hintCoord: 'E7',
        opponentReply: 'F6',
        atariAt: ['E5', 'E6'],
        highlightCoords: ['E7'],
        onCorrect: {
          xianxia: 'White crawls to F6 and slams into your waiting G6 wall—only one breath remains!',
          classic: 'White extends to F6 right against G6, dropping to a single final liberty!',
        },
        onWrong: {
          xianxia: 'If you play F6, White escapes upward via E7! Cap the top at E7.',
          classic: 'Play E7 so White cannot escape upward.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'White is pinned against G6 with one last breath at F7. Finish the ladder!',
            comprehensive: 'White’s three-stone chain E5–E6–F6 has only F7 remaining. Play F7 to capture all three.',
          },
          classic: {
            simple: 'White’s three stones only have one liberty left at F7. Capture them!',
            comprehensive: 'Play F7 to complete the ladder and capture all three White stones.',
          },
        },
        acceptedMoves: ['F7'],
        hintCoord: 'F7',
        atariAt: ['E5', 'E6', 'F6'],
        highlightCoords: ['F7'],
        onCorrect: {
          xianxia: 'Three stones harvested! The ladder drove White cleanly into your waiting wall.',
          classic: 'Ladder complete—all three White stones captured!',
        },
        onWrong: {
          xianxia: 'Look directly above F6—F7 is White’s final breath!',
          classic: 'Play F7 to capture White’s three-stone group.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Herding a two-breath stone zig-zag into a wall or board edge captures the entire chain.',
        comprehensive: 'Every ladder step reduces the runner to one liberty while steering it into your own stones or the board edge.',
      },
      classic: {
        simple: 'A ladder chases a 2-liberty group in alternating ataris until it hits a wall or edge.',
        comprehensive: 'Always choose the atari direction that keeps the fleeing group at two liberties and steers it toward your support stones.',
      },
    },
    scriptureChapterId: 'tactics-ladders-nets-snapback',
    scaleNotes: {
      9: {
        xianxia: '9×9 — short paths mean ladders reach the edge or a wall within just a few moves.',
        classic: '9×9 — ladders resolve quickly across the compact board.',
      },
      13: {
        xianxia: '13×13 — check the full diagonal across the courtyard before starting a chase.',
        classic: '13×13 — longer diagonals make checking for ladder breakers essential.',
      },
      19: {
        xianxia: '19×19 — a ladder can march 15 moves diagonally across the entire grand board!',
        classic: '19×19 — ladders can travel corner to corner; always read the full path first.',
      },
    },
  },
  {
    id: 'ladder-breaker',
    order: 10,
    tier: 'tactics',
    boardSize: 13,
    title: {
      xianxia: '13×13 Ladder Breakers · 引征识破',
      classic: '13×13 Ladders & Ladder Breakers',
    },
    subtitle: {
      xianxia: 'One distant enemy stone ruins a careless ladder—block from the safe side instead.',
      classic: 'Spot a waiting ladder breaker on 13×13 and avoid pushing into it.',
    },
    goal: {
      xianxia: 'Black to play. White’s H8 stone breaks the F5 ladder—steer White the safe way at E6 to capture E5.',
      classic: 'Black to play. Do not ladder toward White’s ladder breaker at H8; capture cleanly from E6 instead.',
    },
    initialStones: [
      { color: 'W', vertex: [4, 8] }, // E5
      { color: 'W', vertex: [7, 5] }, // H8 ladder breaker
      { color: 'W', vertex: [7, 4] }, // H9
      { color: 'B', vertex: [3, 8] }, // D5
      { color: 'B', vertex: [4, 9] }, // E4
      { color: 'B', vertex: [5, 9] }, // F4
      { color: 'B', vertex: [6, 8] }, // G5
      { color: 'B', vertex: [2, 7] }, // C6
      { color: 'B', vertex: [3, 6] }, // D7
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'Look northeast! White has a waiting ally at H8–H9. Playing F5 would chase E5 straight into H8! Block from above at E6 instead.',
            comprehensive: 'If Black plays F5, White runs E6 → F6 → G7 straight into White’s ladder breaker H8, shattering Black’s shape. Play E6 first to seal the top path and force White into the dead-end F5.',
          },
          classic: {
            simple: 'Notice White’s stone at H8 along the upper-right diagonal—that is a ladder breaker! Do not play F5; play E6 instead.',
            comprehensive: 'Chasing from F5 drives White E6 → F6 → G7 directly into H8. Playing E6 shuts down the escape toward H8 and traps White against F4–G5.',
          },
        },
        acceptedMoves: ['E6'],
        hintCoord: 'E6',
        opponentReply: 'F5',
        atariAt: ['E5'],
        highlightCoords: ['E6', 'H8'],
        onCorrect: {
          xianxia: 'Sharp eyes! White steps into F5, boxed in by your F4 and G5 stones with only one breath left.',
          classic: 'Well read! White extends to F5, trapped against F4 and G5 with only one liberty left.',
        },
        onWrong: {
          xianxia: 'Careful—look northeast at White H8! Chasing from F5 runs straight into that ladder breaker. Block at E6 instead.',
          classic: 'Watch out for White H8! Playing F5 leads into the ladder breaker—block the top side at E6.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'White E5–F5 now has only one breath left at F6. Capture both stones!',
            comprehensive: 'Because F4 and G5 surround F5, White’s pair E5–F5 has only F6 remaining. Play F6 to complete the capture.',
          },
          classic: {
            simple: 'White’s pair E5–F5 has just one liberty left at F6. Capture it!',
            comprehensive: 'Play F6 to finish the capture cleanly without letting White reach H8.',
          },
        },
        acceptedMoves: ['F6'],
        hintCoord: 'F6',
        atariAt: ['E5', 'F5'],
        highlightCoords: ['F6'],
        onCorrect: {
          xianxia: 'Two stones captured! Reading the distant board saved you from walking into a broken ladder.',
          classic: 'Captured! Scanning the whole board kept you out of the broken ladder.',
        },
        onWrong: {
          xianxia: 'Finish capturing White E5–F5 at F6!',
          classic: 'Play F6 to capture White E5–F5.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Never launch a ladder toward a distant enemy stone waiting on the diagonal.',
        comprehensive: 'On 13×13 and 19×19 boards, always scan the full ladder diagonal for ladder breakers (引征) before committing to an atari.',
      },
      classic: {
        simple: 'Scan the diagonal for ladder breakers before starting any ladder.',
        comprehensive: 'Checking whole-board diagonals prevents broken ladders and lets you choose the blocking side or a loose net.',
      },
    },
    scriptureChapterId: 'tactics-ladders-nets-snapback',
    scaleNotes: {
      9: {
        xianxia: '9×9 — short diagonals mean ladder breakers sit close by.',
        classic: '9×9 — easy to spot breaker stones across the small board.',
      },
      13: {
        xianxia: '13×13 — this is where distant stones begin breaking ladders cleanly.',
        classic: '13×13 — medium boards make checking diagonal ladder breakers vital.',
      },
      19: {
        xianxia: '19×19 — players even plant ladder-breaker stones across the board as clever double threats!',
        classic: '19×19 — ladder breakers are used tactically to gain free moves across the whole board.',
      },
    },
  },
  {
    id: 'net-geta',
    order: 11,
    tier: 'tactics',
    boardSize: 9,
    title: {
      xianxia: 'Casting the Loose Net (Geta) · 枷吃妙手',
      classic: 'The Net (Geta)',
    },
    subtitle: {
      xianxia: 'Step back diagonally without touching—and every exit closes at once.',
      classic: 'Surround a stone loosely from one step away instead of pushing directly.',
    },
    goal: {
      xianxia: 'Black to play. Cast a loose diagonal net at E4 to trap White D5 completely.',
      classic: 'Black to play. Play the diagonal net at E4 to catch White D5.',
    },
    initialStones: [
      { color: 'W', vertex: [3, 4] }, // D5
      { color: 'B', vertex: [2, 4] }, // C5
      { color: 'B', vertex: [3, 3] }, // D6
      { color: 'B', vertex: [4, 3] }, // E6
      { color: 'B', vertex: [5, 4] }, // F5
      { color: 'B', vertex: [1, 5] }, // B4
      { color: 'B', vertex: [2, 6] }, // C3
      { color: 'B', vertex: [3, 6] }, // D3
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'Cast a loose net! Instead of touching White D5 directly, step diagonally across its escape gate at E4.',
            comprehensive: 'Playing the diagonal net (枷吃) at E4 does not touch D5, yet it leaves both exits (E5 and D4) boxed in against your waiting walls.',
          },
          classic: {
            simple: 'Cast a net (geta) without touching D5: play diagonally across its escape path at E4.',
            comprehensive: 'Play the loose diagonal net at E4. Whichever way White tries to push out—E5 or D4—runs directly into Black’s waiting stones.',
          },
        },
        acceptedMoves: ['E4'],
        hintCoord: 'E4',
        opponentReply: 'E5',
        highlightCoords: ['E4'],
        onCorrect: {
          xianxia: 'Net cast! White struggles toward E5, leaving only D4 open.',
          classic: 'Clean net! White pushes to E5, leaving just one liberty left at D4.',
        },
        onWrong: {
          xianxia: 'Don’t touch D5 directly—step diagonally back to E4 to cast the loose net.',
          classic: 'Try the loose diagonal net at E4 rather than touching D5 directly.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'The net holds fast! Seal D4 to lift both White stones at once.',
            comprehensive: 'White D5–E5 is completely surrounded on top and right (D6, E6, F5), with E4 blocking from below. Play D4 to capture both.',
          },
          classic: {
            simple: 'White D5–E5 now has only one liberty left at D4. Close the net at D4!',
            comprehensive: 'Play D4 to seal the last exit and capture both White stones.',
          },
        },
        acceptedMoves: ['D4'],
        hintCoord: 'D4',
        atariAt: ['D5', 'E5'],
        highlightCoords: ['D4'],
        onCorrect: {
          xianxia: 'Both stones netted! Sometimes a loose step back captures what direct contact misses.',
          classic: 'Captured! The loose net sealed every exit smoothly.',
        },
        onWrong: {
          xianxia: 'Close the final opening of White D5–E5 at D4.',
          classic: 'Play D4 to capture White D5–E5.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'A loose net (枷吃) blocks every escape route from one step back.',
        comprehensive: 'Whenever a ladder fails or direct contact creates cutting points, check whether a diagonal or knight’s-move net seals all exits cleanly.',
      },
      classic: {
        simple: 'A net (geta) surrounds a stone loosely without direct contact so neither exit can escape.',
        comprehensive: 'Nets are a go-to alternative whenever ladders break or direct ataris allow counter-cuts.',
      },
    },
    scriptureChapterId: 'tactics-ladders-nets-snapback',
    scaleNotes: {
      9: {
        xianxia: '9×9 — nets win key center fights cleanly without creating cuts.',
        classic: '9×9 — clean nets capture cutting stones while keeping your shape solid.',
      },
      13: {
        xianxia: '13×13 — nets rescue you whenever a distant stone breaks your ladder.',
        classic: '13×13 — nets are the primary weapon when ladders do not work.',
      },
      19: {
        xianxia: '19×19 — a single net over a cutting stone can build an immense central wall.',
        classic: '19×19 — capturing a cutting stone in a net turns thin shape into thick center influence.',
      },
    },
  },
  {
    id: 'snapback-tesuji',
    order: 12,
    tier: 'tactics',
    boardSize: 9,
    title: {
      xianxia: 'The Snapback Ambush · 倒扑奇谋',
      classic: 'Snapback (Uttegaeshi)',
    },
    subtitle: {
      xianxia: 'Offer one stone as bait so the enemy’s capture drops five stones onto a single breath.',
      classic: 'Sacrifice one stone and immediately recapture five—no ko restriction applies.',
    },
    goal: {
      xianxia: 'Black to play. Sacrifice A9 via D9 to spring a 5-stone snapback!',
      classic: 'Black to play. Force White to capture A9, then snap back to capture 5 stones.',
    },
    initialStones: [
      { color: 'B', vertex: [0, 0] }, // A9 (bait stone!)
      { color: 'B', vertex: [0, 2] }, // A7
      { color: 'B', vertex: [1, 2] }, // B7
      { color: 'B', vertex: [2, 2] }, // C7
      { color: 'B', vertex: [3, 1] }, // D8
      { color: 'B', vertex: [4, 0] }, // E9
      { color: 'W', vertex: [0, 1] }, // A8
      { color: 'W', vertex: [1, 1] }, // B8
      { color: 'W', vertex: [2, 1] }, // C8
      { color: 'W', vertex: [2, 0] }, // C9
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'Connecting at B9 is illegal suicide! Instead, close White’s outside breath at D9—forcing White to swallow your A9 bait stone.',
            comprehensive: 'Black A9 has 1 liberty (B9), while White A8–B8–C8–C9 has 2 liberties (B9 and D9). Playing B9 is suicide, so seal D9 first and dare White to capture A9!',
          },
          classic: {
            simple: 'Playing B9 directly is illegal suicide. Play D9 to take White’s outside liberty and force White to capture A9!',
            comprehensive: 'Black cannot save A9 by playing B9 (zero liberties). Instead, seal White’s outer liberty at D9—White is put in atari and forced to take A9 at B9.',
          },
        },
        acceptedMoves: ['D9'],
        hintCoord: 'D9',
        opponentReply: 'B9',
        atariAt: ['A9'],
        highlightCoords: ['D9', 'A9'],
        onCorrect: {
          xianxia: 'White snaps up A9 at B9—and walks straight into your trap! Look at A9 now.',
          classic: 'White captures A9 at B9, leaving White’s five-stone group with only one liberty at A9!',
        },
        onWrong: {
          xianxia: 'Remember: B9 is illegal suicide! Look at White’s open outer breath on the top edge at D9.',
          classic: 'B9 is illegal suicide here. Fill White’s outer liberty at D9 first!',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'Now strike back at A9! Because White’s group holds five stones, the ko ban does not apply—sweep all five!',
            comprehensive: 'White’s five-stone chain B9–C9–A8–B8–C8 has only A9 left. Recapturing at A9 removes five stones and changes the board completely, so it is legal at once.',
          },
          classic: {
            simple: 'Because capturing at A9 takes 5 stones (not a 1-stone repeat), it is NOT a ko! Play A9 immediately to capture all 5 White stones.',
            comprehensive: 'Play A9 to spring the snapback and capture all five White stones immediately.',
          },
        },
        acceptedMoves: ['A9'],
        hintCoord: 'A9',
        atariAt: ['B9', 'C9', 'A8', 'B8', 'C8'],
        highlightCoords: ['A9'],
        onCorrect: {
          xianxia: 'Five White stones swept off the board in one stroke! That is the beauty of the snapback (倒扑).',
          classic: 'Five stones captured! Snapbacks turn apparent danger into instant multi-stone captures.',
        },
        onWrong: {
          xianxia: 'White’s entire 5-stone group has only A9 left—play A9 right away!',
          classic: 'Play A9 immediately to recapture all five White stones!',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'When capturing one bait stone leaves the capturer with one breath across two or more stones, snap right back!',
        comprehensive: 'Unlike a ko, a snapback captures multiple stones at once so the board position never repeats—making immediate recapture 100% legal.',
      },
      classic: {
        simple: 'A snapback sacrifices one stone so the opponent’s capture puts their own group into 1-liberty self-atari.',
        comprehensive: 'Snapbacks are exempt from ko because recapturing removes two or more stones (never repeating the prior board position).',
      },
    },
    scriptureChapterId: 'tactics-ladders-nets-snapback',
    scaleNotes: {
      9: {
        xianxia: '9×9 — snapbacks appear constantly along corners and 1st/2nd-line edges.',
        classic: '9×9 — corner and edge tactics are packed with snapback traps.',
      },
      13: {
        xianxia: '13×13 — check for snapbacks before connecting out of atari in edge fights.',
        classic: '13×13 — always check whether an opponent’s capture puts their own group in atari.',
      },
      19: {
        xianxia: '19×19 — hidden snapbacks decide eye-stealing life-and-death tesuji.',
        classic: '19×19 — snapbacks frequently decide life-and-death and cutting fights along the edges.',
      },
    },
  },
  {
    id: 'snapback-throw-in',
    order: 13,
    tier: 'tactics',
    boardSize: 9,
    title: {
      xianxia: 'The Throw-In Snapback · 扑入倒扑',
      classic: 'Throw-In Snapback (Hōrikomi Uttegaeshi)',
    },
    subtitle: {
      xianxia: 'Drop one stone straight into enemy teeth to split their link and recapture five at once.',
      classic: 'Throw in one stone in self-atari to cut the opponent off, then immediately recapture five.',
    },
    goal: {
      xianxia: 'Black to play. Throw in at F9 to spring a 5-stone snapback on White’s top-side group.',
      classic: 'Black to play. Throw in at F9, let White capture, and snap back to capture 5 stones.',
    },
    initialStones: [
      { color: 'W', vertex: [3, 0] }, // D9
      { color: 'W', vertex: [3, 1] }, // D8
      { color: 'W', vertex: [4, 1] }, // E8
      { color: 'W', vertex: [5, 1] }, // F8
      { color: 'W', vertex: [6, 0] }, // G9
      { color: 'W', vertex: [7, 0] }, // H9
      { color: 'W', vertex: [7, 1] }, // H8
      { color: 'B', vertex: [2, 0] }, // C9
      { color: 'B', vertex: [2, 1] }, // C8
      { color: 'B', vertex: [3, 2] }, // D7
      { color: 'B', vertex: [4, 2] }, // E7
      { color: 'B', vertex: [5, 2] }, // F7
      { color: 'B', vertex: [6, 1] }, // G8
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'White’s four-stone group (D9–D8–E8–F8) is almost linked to G9–H9. Throw a bait stone into F9 to sever the bridge and put White in atari!',
            comprehensive: 'If you play E9, White links safely to G9–H9 via F9. Instead, throw in at F9 in self-atari—severing the connection and dropping White’s four stones to one breath at E9.',
          },
          classic: {
            simple: 'White’s D9–D8–E8–F8 group threatens to link up with G9–H9. Throw in at F9 to cut them apart and put White in atari!',
            comprehensive: 'Playing E9 allows White to capture and link up cleanly at F9. Throw in at F9 instead so White’s four stones fall to a single liberty at E9.',
          },
        },
        acceptedMoves: ['F9'],
        hintCoord: 'F9',
        opponentReply: 'E9',
        atariAt: ['D9', 'D8', 'E8', 'F8'],
        highlightCoords: ['F9'],
        onCorrect: {
          xianxia: 'White captures F9 at E9—and seals all five stones inside a single-breath trap at F9!',
          classic: 'White captures F9 by playing E9, leaving White’s five-stone group in atari with only F9 open!',
        },
        onWrong: {
          xianxia: 'Tip: if you play E9, White can capture and link directly to G9–H9 at F9. Throw in at F9 first to split them!',
          classic: 'Tip: if you play E9, White can capture and connect to G9–H9 at F9. Throw in at F9 first to cut the connection!',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'Spring the snapback at F9 right away! Taking five stones changes the board completely, so no ko ban applies.',
            comprehensive: 'White’s five-stone chain (D9–E9–D8–E8–F8) has only F9 left. Play F9 immediately to capture all five White stones.',
          },
          classic: {
            simple: 'Now recapture immediately at F9! Because capturing removes 5 stones (not a 1-stone loop), ko does not apply.',
            comprehensive: 'White’s five-stone group has a single liberty at F9. Play F9 at once to finish the snapback and capture all 5 stones.',
          },
        },
        acceptedMoves: ['F9'],
        hintCoord: 'F9',
        atariAt: ['D9', 'E9', 'D8', 'E8', 'F8'],
        highlightCoords: ['F9'],
        onCorrect: {
          xianxia: 'Five White stones swept off the top edge in one heartbeat—that is the active throw-in snapback (扑入倒扑)!',
          classic: 'Five stones captured! Throwing in to split and snap back turns a near-connection into a decisive sweep.',
        },
        onWrong: {
          xianxia: 'Look right at F9—White’s entire 5-stone group only has that one breath remaining!',
          classic: 'Play F9 immediately to capture all five White stones!',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'A throw-in (扑) placed right on a cutting point can force the opponent to capture straight into a multi-stone snapback.',
        comprehensive: 'When an enemy group has two liberties near a connection, test throwing in on the connecting point first—if capturing drops the larger group to one liberty, snap right back immediately.',
      },
      classic: {
        simple: 'Check whether throwing in on a cutting point forces the opponent to capture into a 1-liberty snapback.',
        comprehensive: 'Throw-in snapbacks both cut connections and capture multiple stones immediately without triggering the ko rule.',
      },
    },
    scriptureChapterId: 'tactics-ladders-nets-snapback',
    scaleNotes: {
      9: {
        xianxia: '9×9 — edge bridges on the first and second lines frequently hide throw-in snapbacks.',
        classic: '9×9 — check first- and second-line connections for hidden throw-in snapbacks.',
      },
      13: {
        xianxia: '13×13 — throw-in snapbacks often punish sloppy connections during corner fights.',
        classic: '13×13 — watch for throw-in snapbacks before trusting a thin connection near the edge.',
      },
      19: {
        xianxia: '19×19 — throw-ins turn supposed living eye spaces into sudden captures.',
        classic: '19×19 — throw-in snapbacks frequently decide life-and-death and boundary fights.',
      },
    },
  },
  {
    id: 'cut-and-connect',
    order: 14,
    tier: 'tactics',
    boardSize: 9,
    title: {
      xianxia: 'Cutting the Diagonal & Double Atari · 断而双吃',
      classic: 'Cutting & Double Atari',
    },
    subtitle: {
      xianxia: 'Drive a single stone between diagonal rivals to threaten two groups at once.',
      classic: 'Exploit a diagonal cutting point to put two White groups into atari simultaneously.',
    },
    goal: {
      xianxia: 'Black to play. Step into the cutting point at E6 to split White and capture one group.',
      classic: 'Black to play. Cut at E6 for a double atari, then capture the remaining group.',
    },
    initialStones: [
      { color: 'W', vertex: [2, 3] }, // C6
      { color: 'W', vertex: [3, 3] }, // D6
      { color: 'W', vertex: [4, 4] }, // E5
      { color: 'W', vertex: [5, 4] }, // F5
      { color: 'B', vertex: [1, 3] }, // B6
      { color: 'B', vertex: [2, 4] }, // C5
      { color: 'B', vertex: [3, 4] }, // D5
      { color: 'B', vertex: [4, 5] }, // E4
      { color: 'B', vertex: [5, 5] }, // F4
      { color: 'B', vertex: [6, 4] }, // G5
      { color: 'B', vertex: [2, 2] }, // C7
      { color: 'B', vertex: [4, 2] }, // E7
      { color: 'B', vertex: [5, 2] }, // F7
      { color: 'B', vertex: [6, 3] }, // G6
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'White’s C6–D6 and E5–F5 only touch diagonally! Step onto E6 to sever their link and put BOTH pairs in atari at once!',
            comprehensive: 'E6 connects cleanly to your strong E7–F7 wall while cutting White’s two pairs apart. Both C6–D6 (at D7) and E5–F5 (at F6) drop to one breath simultaneously!',
          },
          classic: {
            simple: 'White’s C6–D6 and E5–F5 are only diagonal neighbors. Cut between them at E6 to put both groups in atari!',
            comprehensive: 'Playing E6 links to E7–F7 and creates a double atari: White C6–D6 only has D7 left, and E5–F5 only has F6 left.',
          },
        },
        acceptedMoves: ['E6'],
        hintCoord: 'E6',
        opponentReply: 'D7',
        highlightCoords: ['E6'],
        onCorrect: {
          xianxia: 'Double atari! White scrambles to save C6–D6 at D7, abandoning E5–F5.',
          classic: 'Double atari! White saves C6–D6 at D7, leaving E5–F5 with one liberty.',
        },
        onWrong: {
          xianxia: 'Find the empty crossing right between White D6 and E5—step into E6!',
          classic: 'Look at the diagonal gap between D6 and E5—play E6 to cut and double-atari.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'White saved the left pair, so sweep E5–F5 off the board at F6!',
            comprehensive: 'White E5–F5 is down to its final breath at F6. Capture both stones cleanly.',
          },
          classic: {
            simple: 'White chose to save C6–D6. Capture E5–F5 at F6!',
            comprehensive: 'Play F6 to capture White’s remaining two-stone group E5–F5.',
          },
        },
        acceptedMoves: ['F6'],
        hintCoord: 'F6',
        atariAt: ['E5', 'F5'],
        highlightCoords: ['F6'],
        onCorrect: {
          xianxia: 'Two stones captured and your center wall stands united!',
          classic: 'Captured! Cutting created a double atari that White could not defend on both sides.',
        },
        onWrong: {
          xianxia: 'Finish capturing White E5–F5 at its final breath F6.',
          classic: 'Play F6 to capture White E5–F5.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Diagonal stones are not truly connected—watch for cutting wedges and double atari.',
        comprehensive: 'When two enemy groups share a single diagonal gap, stepping in with solid backup can put both in atari at once.',
      },
      classic: {
        simple: 'Always check diagonal joints for cuts and double-atari threats.',
        comprehensive: 'Double atari is one of the strongest tactical cuts: the opponent can save at most one of the two threatened groups.',
      },
    },
    scriptureChapterId: 'tactics-cuts-connections-shapes',
    scaleNotes: {
      9: {
        xianxia: '9×9 — a single double-atari cut often decides the whole skirmish.',
        classic: '9×9 — sharp cutting fights erupt early on small boards.',
      },
      13: {
        xianxia: '13×13 — protect your own diagonal cuts before launching distant attacks.',
        classic: '13×13 — keeping your stones connected prevents double-atari setbacks.',
      },
      19: {
        xianxia: '19×19 — cutting across joseki lines creates cross-board tactical battles.',
        classic: '19×19 — reading double-atari cuts is essential in every contact fight.',
      },
    },
  },
  {
    id: 'good-vs-bad-shapes',
    order: 15,
    tier: 'tactics',
    boardSize: 9,
    title: {
      xianxia: 'Bamboo Joint vs. Empty Triangle · 竹节胜空三角',
      classic: 'Good Shape: Bamboo Joint vs. Empty Triangle',
    },
    subtitle: {
      xianxia: 'Connect strongly with flowing posture—avoid the cramped Empty Triangle.',
      classic: 'Build a strong Bamboo Joint instead of bending into an inefficient Empty Triangle.',
    },
    goal: {
      xianxia: 'Black to play. Unite your stones with a crisp Bamboo Joint at F6 rather than an Empty Triangle.',
      classic: 'Black to play. Form a Bamboo Joint at F6 instead of making an Empty Triangle at E5 or E6.',
    },
    initialStones: [
      { color: 'B', vertex: [3, 3] }, // D6
      { color: 'B', vertex: [3, 4] }, // D5
      { color: 'B', vertex: [5, 4] }, // F5
      { color: 'W', vertex: [2, 4] }, // C5
      { color: 'W', vertex: [4, 5] }, // E4
      { color: 'W', vertex: [5, 5] }, // F4
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'White pushes at E4–F4. Don’t hunch into an Empty Triangle at E5! Stand tall at F6 to form an unbreakable Bamboo Joint (竹节).',
            comprehensive: 'Playing E5 creates a heavy Empty Triangle (D6–D5–E5) with fewer liberties. Standing up at F6 completes a Bamboo Joint (D6–D5 beside F6–F5): if White cuts at E5, Black answers E6 (and vice versa), staying 100% connected with generous liberties!',
          },
          classic: {
            simple: 'Connect your D6–D5 pair and F5 with good shape! Play F6 to build a Bamboo Joint instead of forming an Empty Triangle at E5.',
            comprehensive: 'Playing E5 makes a cramped Empty Triangle (D6–D5–E5). Playing F6 forms a Bamboo Joint: two parallel pairs (D6–D5 and F6–F5) that cannot be cut because E5 and E6 are miai.',
          },
        },
        acceptedMoves: ['F6'],
        hintCoord: 'F6',
        highlightCoords: ['F6', 'D6', 'D5', 'F5'],
        onCorrect: {
          xianxia: 'Crisp Bamboo Joint! Graceful, airy, and impossible to sever—not an Empty Triangle in sight.',
          classic: 'Great shape! The Bamboo Joint connects both pillars cleanly with maximum liberties and zero wasted stones.',
        },
        onWrong: {
          xianxia: 'E5 or E6 bends into a clumsy Empty Triangle (空三角)! Stand cleanly above F5 at F6 to build a Bamboo Joint.',
          classic: 'Avoid bending into an Empty Triangle at E5 or E6—stand up at F6 to complete the Bamboo Joint.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Choose Bamboo Joints and Tiger’s Mouths over cramped Empty Triangles.',
        comprehensive: 'Good shapes gain more liberties per stone, protect cutting points with miai, and keep your stones flexible.',
      },
      classic: {
        simple: 'Bamboo Joints connect stones cleanly with more liberties and reach than Empty Triangles.',
        comprehensive: 'Healthy shapes (Bamboo Joint, Tiger’s Mouth, Knight’s Move) preserve liberties and flexibility; avoid Empty Triangles unless forced tactically.',
      },
    },
    scriptureChapterId: 'tactics-cuts-connections-shapes',
    scaleNotes: {
      9: {
        xianxia: '9×9 — clean shape beats sloppy clumps in every center fight.',
        classic: '9×9 — extra liberties from clean shape directly decide close fights.',
      },
      13: {
        xianxia: '13×13 — bamboo joints keep groups linked cleanly while freeing moves elsewhere.',
        classic: '13×13 — solid connecting shapes prevent mid-board collapses.',
      },
      19: {
        xianxia: '19×19 — good shape radiates outward influence across open space.',
        classic: '19×19 — strong shapes carry fighting power across entire sides of the board.',
      },
    },
  },
  {
    id: 'kosumi-diagonal',
    order: 16,
    tier: 'tactics',
    boardSize: 9,
    title: {
      xianxia: 'Kosumi: The Agile Diagonal · 小尖灵步',
      classic: 'Good Shape: The Kosumi (Diagonal Move)',
    },
    subtitle: {
      xianxia: 'Step diagonally to keep stones linked by twin gateways instead of clumping heavily.',
      classic: 'Use a flexible diagonal connection and answer a wedge on the opposite shared point.',
    },
    goal: {
      xianxia: 'Black to play. Step into a flexible Kosumi at E6, then seal the link when White wedges E5.',
      classic: 'Black to play. Form a Kosumi at E6, then connect at D6 after White wedges at E5.',
    },
    initialStones: [
      { color: 'B', vertex: [3, 4] }, // D5
      { color: 'W', vertex: [2, 4] }, // C5
      { color: 'W', vertex: [2, 5] }, // C4
      { color: 'W', vertex: [5, 4] }, // F5
      { color: 'B', vertex: [3, 6] }, // D3
      { color: 'W', vertex: [6, 2] }, // G7
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'White presses near D5 from C5 and F5. Step diagonally up-right to E6 to form a nimble Kosumi (小尖)!',
            comprehensive: 'A Kosumi places two friendly stones diagonally with both shared intersections empty (D6 and E5). It expands smoothly without forming a cramped Empty Triangle, keeping D6 and E5 as miai connections.',
          },
          classic: {
            simple: 'White presses near D5 from C5 and F5. Play diagonally at E6 to form a flexible Kosumi!',
            comprehensive: 'A Kosumi (diagonal move) connects D5 and E6 through two empty shared points (D6 and E5). If White wedges one point, Black answers on the other to stay connected with good liberties.',
          },
        },
        acceptedMoves: ['E6'],
        hintCoord: 'E6',
        opponentReply: 'E5',
        highlightCoords: ['D5', 'E6'],
        onCorrect: {
          xianxia: 'Agile Kosumi! White wedges at E5 testing the seam—time to shut the other gate.',
          classic: 'Nice Kosumi! Now White tests your connection by wedging at E5—connect through the other shared point.',
        },
        onWrong: {
          xianxia: 'Avoid clinging heavily next to D5—step diagonally to E6 to craft a flexible Kosumi.',
          classic: 'Keep light shape by stepping diagonally from D5 to E6.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'White wedged at E5! Seal the twin gateway by connecting solidly at D6.',
            comprehensive: 'Because D6 and E5 are miai, White pushing into E5 lets Black unite D5 and E6 cleanly at D6 with generous liberties and strong posture.',
          },
          classic: {
            simple: 'White wedged at E5! Connect D5 and E6 solidly by playing the other shared point, D6.',
            comprehensive: 'Answering a wedge on the opposite shared intersection (D6) turns the diagonal Kosumi into a sturdy three-stone group with strong liberties.',
          },
        },
        acceptedMoves: ['D6'],
        hintCoord: 'D6',
        highlightCoords: ['D6'],
        onCorrect: {
          xianxia: 'Linked cleanly! White’s wedge met the other half of your miai—solid, resilient posture.',
          classic: 'Well connected! Answering at D6 keeps your D5–D6–E6 group linked with healthy liberties.',
        },
        onWrong: {
          xianxia: 'Don’t leave D5 split from E6—answer White’s wedge at the other shared point, D6.',
          classic: 'Connect D5 and E6 by playing D6, the other shared intersection of the Kosumi.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'A Kosumi links diagonally through twin empty points—if tested on one side, answer on the other.',
        comprehensive: 'Diagonal moves gain pace and stay light; because both shared points act as miai, Kosumi shapes resist wedges while keeping liberties wide.',
      },
      classic: {
        simple: 'The Kosumi (diagonal move) connects flexibly through two shared empty intersections.',
        comprehensive: 'In fighting and settling, a Kosumi avoids heavy clumps while preserving miai connection—when wedged at one shared point, answer at the other.',
      },
    },
    scriptureChapterId: 'tactics-cuts-connections-shapes',
    scaleNotes: {
      9: {
        xianxia: '9×9 — crisp diagonal steps keep groups light in crowded skirmishes.',
        classic: '9×9 — diagonal moves preserve liberties and flexibility in tight center fights.',
      },
      13: {
        xianxia: '13×13 — Kosumi links defend corner territory cleanly without slowing down.',
        classic: '13×13 — Kosumi connections neatly guard corner and side boundaries.',
      },
      19: {
        xianxia: '19×19 — diagonal plays anchor corner enclosures and keep fighting groups unified.',
        classic: '19×19 — Kosumi moves are core connecting and settling shapes across every board sector.',
      },
    },
  },
  {
    id: 'ponnuki-diamond',
    order: 17,
    tier: 'tactics',
    boardSize: 9,
    title: {
      xianxia: 'Ponnuki: The Capture Diamond · 拔花三十目',
      classic: 'Good Shape: The Ponnuki (Capture Diamond)',
    },
    subtitle: {
      xianxia: 'Capture one interior stone to bloom into a four-stone diamond radiating strength.',
      classic: 'Capture a single interior stone to form a Ponnuki diamond with outward power.',
    },
    goal: {
      xianxia: 'Black to play. Capture White E5 at F5 to bloom a Ponnuki diamond, then stand tall against White G5.',
      classic: 'Black to play. Capture White E5 with F5 to form a Ponnuki, then use its strength against G5.',
    },
    initialStones: [
      { color: 'W', vertex: [4, 4] }, // E5
      { color: 'B', vertex: [4, 3] }, // E6
      { color: 'B', vertex: [3, 4] }, // D5
      { color: 'B', vertex: [4, 5] }, // E4
      { color: 'W', vertex: [2, 2] }, // C7
      { color: 'W', vertex: [2, 6] }, // C3
      { color: 'W', vertex: [7, 2] }, // H7
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'White E5 sits down to a single breath! Capture it at F5 to bloom a radiant Ponnuki diamond (拔花).',
            comprehensive: 'Capturing a single interior stone with four surrounding allies forms a Ponnuki (diamond). Proverb says a Ponnuki is worth thirty points on a full board because it radiates thickness in all four directions.',
          },
          classic: {
            simple: 'White E5 has only one liberty left! Capture it by playing F5 to form a Ponnuki diamond.',
            comprehensive: 'A Ponnuki is a four-stone diamond created by capturing one interior stone. It is one of the strongest shapes in Go, projecting outward influence on every side.',
          },
        },
        acceptedMoves: ['F5'],
        hintCoord: 'F5',
        opponentReply: 'G5',
        highlightCoords: ['F5', 'E6', 'D5', 'E4'],
        onCorrect: {
          xianxia: 'A radiant Ponnuki! White presses against the flank at G5—answer firmly to put that diamond to work.',
          classic: 'Textbook Ponnuki! Now White presses at G5—lean into your diamond’s outward strength with a hane or block.',
        },
        onWrong: {
          xianxia: 'Capture White E5 on its final breath at F5 to complete the four-stone diamond.',
          classic: 'Fill E5’s last liberty at F5 to capture the stone and form the Ponnuki diamond.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'White attaches at G5 against your Ponnuki! Answer firmly with a hane at G6 (or G4), or solidify with F6/F4.',
            comprehensive: 'Never waste a Ponnuki by playing timidly elsewhere. Answering at G6 or G4 fights outward with overwhelming backing, while F6 or F4 locks the center eye space solidly.',
          },
          classic: {
            simple: 'White attaches at G5 against your Ponnuki! Answer actively at G6 (or G4), or solidify cleanly at F6 or F4.',
            comprehensive: 'A Ponnuki gives you tremendous local support. Lean on it with a hane (G6 or G4) or keep the center airtight (F6 or F4) to turn outward thickness into points.',
          },
        },
        acceptedMoves: ['G6', 'G4', 'F6', 'F4'],
        hintCoord: 'G6',
        highlightCoords: ['G6', 'G4', 'F6', 'F4'],
        onCorrect: {
          xianxia: 'Commanding follow-through! Your Ponnuki radiates control across the center board.',
          classic: 'Strong response! Answering firmly lets your Ponnuki dominate the center fight.',
        },
        onWrong: {
          xianxia: 'Press directly near White G5—try G6, G4, F6, or F4 to use your diamond’s strength.',
          classic: 'Stay engaged right next to White G5 with G6, G4, F6, or F4 to capitalize on the Ponnuki.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'A Ponnuki (four-stone capture diamond) projects thickness across every nearby sector.',
        comprehensive: '“A Ponnuki is worth thirty points” captures how efficiently this diamond fights, defends cuts, and anchors central influence.',
      },
      classic: {
        simple: 'Capturing one stone into a Ponnuki diamond creates one of Go’s strongest outward shapes.',
        comprehensive: 'Unlike a single capture on the edge, a central Ponnuki radiates strength in all four directions—use it actively when opponents press nearby.',
      },
    },
    scriptureChapterId: 'tactics-cuts-connections-shapes',
    scaleNotes: {
      9: {
        xianxia: '9×9 — a central Ponnuki often swings the whole miniature board at once.',
        classic: '9×9 — a central Ponnuki immediately anchors eye space and attacks every side.',
      },
      13: {
        xianxia: '13×13 — radiating strength from a Ponnuki helps unite two adjacent quadrants.',
        classic: '13×13 — a Ponnuki turns neighboring fights cleanly in your favor.',
      },
      19: {
        xianxia: '19×19 — here the classic saying “a Ponnuki is worth thirty points” shines brightest.',
        classic: '19×19 — outward thickness from a central Ponnuki shapes entire board-wide frameworks.',
      },
    },
  },

  // -------------------------------------------------------------------------
  // Tier 3 — Strategy (5 lessons)
  // -------------------------------------------------------------------------
  {
    id: 'corners-sides-center',
    order: 18,
    tier: 'strategy',
    boardSize: 13,
    title: {
      xianxia: '13×13 Golden Corners First · 金角银边',
      classic: '13×13 Opening: Corners → Sides → Center',
    },
    subtitle: {
      xianxia: 'Claim the last open corner before fighting over empty center sky.',
      classic: 'Take the remaining open corner before playing slow moves in the center.',
    },
    goal: {
      xianxia: 'Black to play. Claim the open bottom-right Golden Corner on this 13×13 board.',
      classic: 'Black to play. Claim the open bottom-right corner on the 3rd or 4th line.',
    },
    initialStones: [
      { color: 'B', vertex: [3, 9] }, // D4
      { color: 'W', vertex: [9, 3] }, // K10
      { color: 'W', vertex: [3, 3] }, // D10
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'Three corners are claimed, leaving the bottom-right corner wide open! Stake your claim on its star point K4 (or 3–4 / 3–3 corner crossings).',
            comprehensive: 'Corners need only two edges of stones because two board edges enclose the rest (“Golden Corners, Silver Sides, Grass Center”). Claim the open bottom-right corner at K4 (4–4), K3/L4 (3–4), or L3 (3–3).',
          },
          classic: {
            simple: 'Three corners are already occupied while the bottom-right corner is empty. Play in the bottom-right corner (K4, K3, L4, or L3)!',
            comprehensive: 'Corners are the most efficient area on the board to secure territory and eyes. Play K4 (4–4 star point), K3, L4, or L3 before expanding to sides or center.',
          },
        },
        acceptedMoves: ['K4', 'K3', 'L4', 'L3'],
        hintCoord: 'K4',
        highlightCoords: ['K4', 'K3', 'L4', 'L3'],
        onCorrect: {
          xianxia: 'Golden corner claimed! Now you hold two balanced corner anchors ready to link across the sides.',
          classic: 'Great opening move! With the open corner claimed, you can now develop along the sides cleanly.',
        },
        onWrong: {
          xianxia: 'Leave the empty center for later—claim the open bottom-right corner around K4 first!',
          classic: 'Don’t wander into the center yet—take the open bottom-right corner near K4!',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Golden corners first, silver sides next, grassy center last.',
        comprehensive: 'Two edges already surround every corner for free, making open corners almost always larger than early side or center moves.',
      },
      classic: {
        simple: 'Claim open corners first, then expand along the sides before entering the center.',
        comprehensive: 'Corners enclose territory with the fewest stones; establish corner anchors before fighting in the center.',
      },
    },
    scriptureChapterId: 'strategy-opening-direction',
    scaleNotes: {
      9: {
        xianxia: '9×9 — corners and center overlap quickly, so conflict arrives fast.',
        classic: '9×9 — even on 9×9, opening near the 3–4 / 4–4 corners beats first-line or center-1st moves.',
      },
      13: {
        xianxia: '13×13 — all four corners breathe cleanly; claim corners before side skirmishes.',
        classic: '13×13 — the four-corner opening rhythm shines cleanly at this size.',
      },
      19: {
        xianxia: '19×19 — four corners open every grand match before sides and center unfold.',
        classic: '19×19 — claiming open corners is the universal foundation of 19×19 opening theory.',
      },
    },
  },
  {
    id: 'make-a-base',
    order: 19,
    tier: 'strategy',
    boardSize: 19,
    title: {
      xianxia: '19×19 Building a Two-Space Base · 拆二立基',
      classic: '19×19 Making a Two-Space Base',
    },
    subtitle: {
      xianxia: 'Give an approaching stone firm footing along the 3rd line before battle erupts.',
      classic: 'Extend two spaces along the 3rd line to stabilize an isolated approaching stone.',
    },
    goal: {
      xianxia: 'Black to play on the 19×19 Grand Board. Give O3 a sturdy two-space base along the bottom 3rd line.',
      classic: 'Black to play on 19×19. Extend from O3 to L3 (or M3) to establish a stable side base.',
    },
    initialStones: [
      { color: 'W', vertex: [3, 3] }, // D16
      { color: 'W', vertex: [3, 15] }, // D4
      { color: 'W', vertex: [15, 15] }, // Q4
      { color: 'W', vertex: [15, 13] }, // Q6
      { color: 'B', vertex: [15, 3] }, // Q16
      { color: 'B', vertex: [13, 16] }, // O3
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'Your lone stone at O3 faces two White stones on the bottom-right corner. Extend left along the 3rd line to L3 (or M3) to stake out a safe base!',
            comprehensive: 'O3 stands alone against White’s Q4–Q6 corner enclosure. Extending two spaces left along the 3rd line to L3 (拆二) builds immediate eye-space potential and prevents White from attacking O3 mercilessly.',
          },
          classic: {
            simple: 'Black O3 is alone on the bottom side near White Q4–Q6. Extend left along the 3rd line to L3 (or M3) to build a stable base!',
            comprehensive: 'A two-space extension along the 3rd line (O3 to L3) is the classic way to settle a stone: wide enough to claim side territory and compact enough to resist immediate invasion.',
          },
        },
        acceptedMoves: ['L3', 'M3'],
        hintCoord: 'L3',
        highlightCoords: ['O3', 'L3'],
        onCorrect: {
          xianxia: 'Firm foundation! With a two-space base at L3, Black can make two eyes easily if White attacks.',
          classic: 'Solid base! Extending to L3 gives Black comfortable room to settle and claim bottom-side territory.',
        },
        onWrong: {
          xianxia: 'Don’t leave O3 adrift—extend along the 3rd line toward L3 to anchor a two-space base.',
          classic: 'Stabilize O3 along the 3rd line by extending left to L3 or M3.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'A two-space extension on the 3rd line turns a lone drifting stone into a rooted camp.',
        comprehensive: 'When an opponent already guards a nearby corner, extending two spaces along the 3rd line gives your group eye space without overstretching.',
      },
      classic: {
        simple: 'Extend two spaces along the 3rd line to give a single stone a reliable base.',
        comprehensive: '“From one stone, extend two spaces” is a fundamental 19×19 proverb for balancing safety and territorial efficiency.',
      },
    },
    scriptureChapterId: 'strategy-opening-direction',
    scaleNotes: {
      9: {
        xianxia: '9×9 — sides are too short for wide 2-space bases, so fights start immediately.',
        classic: '9×9 — there is rarely room for relaxed 2-space extensions on 9×9.',
      },
      13: {
        xianxia: '13×13 — 2-space bases work nicely between corner approaches.',
        classic: '13×13 — 2-space bases along the 3rd line help stabilize early side stones.',
      },
      19: {
        xianxia: '19×19 — spacious sides make 2-space and 3-space extensions the heartbeat of the opening.',
        classic: '19×19 — side extensions and bases define the flow of full-board openings.',
      },
    },
  },
  {
    id: 'sente-and-tenuki',
    order: 20,
    tier: 'strategy',
    boardSize: 9,
    title: {
      xianxia: 'Sente Initiative & Tenuki · 先手脱先',
      classic: 'Sente, Gote & Tenuki',
    },
    subtitle: {
      xianxia: 'Force a reply in sente, then leap away to the largest open quadrant on the board.',
      classic: 'Play an urgent forcing move in sente, then tenuki to claim the biggest open corner.',
    },
    goal: {
      xianxia: 'Black to play. Strike in sente at C8, then tenuki away from the settled top-left to the open bottom-right!',
      classic: 'Black to play. Force White with sente at C8, then play elsewhere (tenuki) at G3.',
    },
    initialStones: [
      { color: 'B', vertex: [2, 0] }, // C9
      { color: 'B', vertex: [1, 1] }, // B8
      { color: 'B', vertex: [3, 1] }, // D8
      { color: 'B', vertex: [4, 2] }, // E7
      { color: 'B', vertex: [3, 3] }, // D6
      { color: 'B', vertex: [2, 3] }, // C6
      { color: 'B', vertex: [2, 6] }, // C3
      { color: 'W', vertex: [2, 2] }, // C7
      { color: 'W', vertex: [3, 2] }, // D7
      { color: 'W', vertex: [6, 2] }, // G7
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'First, connect your C9 and B8 stones while putting White C7–D7 in atari! Play C8 in sente.',
            comprehensive: 'C8 unites Black’s top-left stones AND puts White C7–D7 into atari (1 liberty at B7), forcing White to answer locally while you keep the initiative.',
          },
          classic: {
            simple: 'Start in sente: play C8 to connect C9–B8 and put White C7–D7 in atari!',
            comprehensive: 'Playing C8 puts White C7–D7 in atari and locks up the top border, forcing White to respond at B7.',
          },
        },
        acceptedMoves: ['C8'],
        hintCoord: 'C8',
        opponentReply: 'B7',
        highlightCoords: ['C8'],
        onCorrect: {
          xianxia: 'Sente! White must pull back at B7 to survive—now the initiative belongs to you!',
          classic: 'Nice sente move! White is forced to defend at B7, leaving you free to play anywhere on the board.',
        },
        onWrong: {
          xianxia: 'Don’t leave your C8 connection open—strike C8 to put White C7–D7 in atari first.',
          classic: 'Play C8 first to connect your top stones and put White C7–D7 in atari.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'The top-left is settled! Do not keep poking a safe White group—tenuki (脱先) to the wide-open bottom-right around G3!',
            comprehensive: 'White B7–C7–D7 is now safe with multiple liberties. Instead of slow local follow-ups, tenuki to claim the huge open bottom-right quadrant (G3, G4, F3, or F4).',
          },
          classic: {
            simple: 'Top-left is settled! Tenuki (play elsewhere) to claim the huge open bottom-right corner around G3!',
            comprehensive: 'Keeping the initiative (sente) means knowing when to stop playing locally. Switch to the open bottom-right corner at G3 (or G4, F3, F4).',
          },
        },
        acceptedMoves: ['G3', 'G4', 'F3', 'F4'],
        hintCoord: 'G3',
        highlightCoords: ['G3', 'G4', 'F3', 'F4'],
        onCorrect: {
          xianxia: 'Decisive tenuki! You forced White locally, kept sente, and seized the biggest region left.',
          classic: 'Textbook sente and tenuki! You secured the top-left in sente and claimed the largest open corner.',
        },
        onWrong: {
          xianxia: 'Leave the settled top-left behind—tenuki to the wide-open bottom-right around G3!',
          classic: 'The top-left is finished—tenuki to the empty bottom-right quadrant around G3.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'Take forcing sente moves, then tenuki swiftly once a local clash settles.',
        comprehensive: 'Every slow extra move in a settled sector surrenders initiative; keeping sente lets you dictate where the next battle happens.',
      },
      classic: {
        simple: 'Use sente to force replies, then tenuki to the biggest open area as soon as local play settles.',
        comprehensive: 'Distinguishing urgent sente exchanges from slow gote follow-ups is the core of strong whole-board judgment.',
      },
    },
    scriptureChapterId: 'strategy-opening-direction',
    scaleNotes: {
      9: {
        xianxia: '9×9 — switching corners at the right moment wins by 5–10 points easily.',
        classic: '9×9 — a single well-timed tenuki claims the last open quadrant.',
      },
      13: {
        xianxia: '13×13 — four sectors mean constant choices between finishing locally and tenuki.',
        classic: '13×13 — keeping sente lets you grab key extensions across all four sides.',
      },
      19: {
        xianxia: '19×19 — tenuki from finished joseki corners drives the whole opening.',
        classic: '19×19 — knowing when a local sequence ends and when to tenuki defines strong kyu/dan play.',
      },
    },
  },
  {
    id: 'territory-vs-influence',
    order: 21,
    tier: 'strategy',
    boardSize: 13,
    title: {
      xianxia: '13×13 Territory vs. Outer Influence · 实地与外势',
      classic: '13×13 Territory vs. Influence',
    },
    subtitle: {
      xianxia: 'White hugged the 3rd line for profit—expand your 4th-line wall into a grand framework.',
      classic: 'Turn an outward-facing wall into a huge central/side framework instead of pushing passively.',
    },
    goal: {
      xianxia: 'Black to play on 13×13. Expand your J9–J6 influence toward D10–D4 into the spacious center/left!',
      classic: 'Black to play on 13×13. Extend your influence from J9–J6 into the open center/left (G7, F7, or D7).',
    },
    initialStones: [
      { color: 'W', vertex: [10, 3] }, // L10 (3rd line)
      { color: 'W', vertex: [10, 5] }, // L8 (3rd line)
      { color: 'W', vertex: [10, 7] }, // L6 (3rd line)
      { color: 'W', vertex: [9, 3] },  // K10
      { color: 'B', vertex: [8, 4] },  // J9 (4th-line wall)
      { color: 'B', vertex: [8, 5] },  // J8
      { color: 'B', vertex: [8, 6] },  // J7
      { color: 'B', vertex: [8, 7] },  // J6
      { color: 'B', vertex: [3, 3] },  // D10
      { color: 'B', vertex: [3, 9] },  // D4
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'White settled low on the 3rd line (L10–L6), handing you a towering wall at J9–J6! Build outward into the open left/center at G7 (or F7 / D7) to link with D10 and D4.',
            comprehensive: 'Pushing against White’s settled L-line wall at K7 only gives White free points. Instead, extend from your J9–J6 wall into the spacious center-left (G7, F7, G8, F8, or D7) to unite with D10 and D4 into a massive moyo.',
          },
          classic: {
            simple: 'White took 3rd-line territory at L10–L6, while Black built a strong wall at J9–J6. Expand your wall outward into the center-left around G7!',
            comprehensive: 'Do not push against White’s solid wall on the K-line. Use the influence of J9–J6 together with your D10 and D4 corners by expanding to G7, F7, G8, F8, or D7.',
          },
        },
        acceptedMoves: ['G7', 'F7', 'G8', 'F8', 'D7'],
        hintCoord: 'G7',
        highlightCoords: ['G7', 'J7', 'D10', 'D4'],
        onCorrect: {
          xianxia: 'Sweeping vision! Your wall and corners now weave together across the whole left half of the board.',
          classic: 'Balanced strategy! Expanding into the open space turns your wall’s influence into a commanding framework.',
        },
        onWrong: {
          xianxia: 'Look toward the vast open space between J7 and your D10–D4 corners—play around G7 rather than pushing White’s solid wall.',
          classic: 'Avoid pushing White’s settled L-line group; expand into the wide-open space around G7 or D7.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'When a rival takes low edge cash, sweep your outer wall’s shadow across the open board.',
        comprehensive: '3rd-line stones build fast cash territory; 4th-line walls radiate influence that scores big when linked with corner stones.',
      },
      classic: {
        simple: 'Balance 3rd-line territory against 4th-line influence by expanding into the widest open area.',
        comprehensive: 'Influence (外势) turns into points when you extend it toward friendly corners or use it to attack invading stones.',
      },
    },
    scriptureChapterId: 'strategy-opening-direction',
    scaleNotes: {
      9: {
        xianxia: '9×9 — influence walls convert to territory or attacks almost immediately.',
        classic: '9×9 — center walls are easy to turn directly into territory on small boards.',
      },
      13: {
        xianxia: '13×13 — the classic arena where 3rd-line cash duels 4th-line moyo.',
        classic: '13×13 — clear balance between compact 3rd-line territory and 4th-line frameworks.',
      },
      19: {
        xianxia: '19×19 — grand frameworks (moyo) spark daring deep invasions and sweeping reductions.',
        classic: '19×19 — coordinating walls across multiple sides creates thrilling whole-board strategy.',
      },
    },
  },
  {
    id: 'invasion-and-endgame',
    order: 22,
    tier: 'strategy',
    boardSize: 13,
    title: {
      xianxia: '13×13 Endgame Hane & Border Harvest · 官子二路扳',
      classic: '13×13 Endgame: Second-Line Hane & Connection',
    },
    subtitle: {
      xianxia: 'Strike the open edge boundary in sente before your opponent turns the tables.',
      classic: 'Play a big 2nd-line endgame hane, then connect cleanly after White blocks.',
    },
    goal: {
      xianxia: 'Black to play on 13×13. Seize the 2nd-line endgame hane at G2, then lock your border at F2.',
      classic: 'Black to play on 13×13. Play the endgame hane at G2 and connect cleanly at F2.',
    },
    initialStones: [
      // Black wall F4..F13 + bottom-left border
      { color: 'B', vertex: [5, 0] }, // F13
      { color: 'B', vertex: [5, 1] }, // F12
      { color: 'B', vertex: [5, 2] }, // F11
      { color: 'B', vertex: [5, 3] }, // F10
      { color: 'B', vertex: [5, 4] }, // F9
      { color: 'B', vertex: [5, 5] }, // F8
      { color: 'B', vertex: [5, 6] }, // F7
      { color: 'B', vertex: [5, 7] }, // F6
      { color: 'B', vertex: [5, 8] }, // F5
      { color: 'B', vertex: [5, 9] }, // F4
      { color: 'B', vertex: [5, 10] }, // F3
      { color: 'B', vertex: [4, 10] }, // E3
      { color: 'B', vertex: [3, 11] }, // D2
      { color: 'B', vertex: [3, 12] }, // D1
      // White wall G4..G13 + bottom-right border
      { color: 'W', vertex: [6, 0] }, // G13
      { color: 'W', vertex: [6, 1] }, // G12
      { color: 'W', vertex: [6, 2] }, // G11
      { color: 'W', vertex: [6, 3] }, // G10
      { color: 'W', vertex: [6, 4] }, // G9
      { color: 'W', vertex: [6, 5] }, // G8
      { color: 'W', vertex: [6, 6] }, // G7
      { color: 'W', vertex: [6, 7] }, // G6
      { color: 'W', vertex: [6, 8] }, // G5
      { color: 'W', vertex: [6, 9] }, // G4
      { color: 'W', vertex: [6, 10] }, // G3
      { color: 'W', vertex: [7, 10] }, // H3
      { color: 'W', vertex: [8, 11] }, // J2
      { color: 'W', vertex: [8, 12] }, // J1
    ],
    initialPlayer: 'B',
    steps: [
      {
        prompt: {
          xianxia: {
            simple: 'The whole upper border is sealed—only the bottom edge remains! Play the 2nd-line endgame hane under White G3 at G2.',
            comprehensive: 'This is a classic double-sente endgame spot: whoever moves first here steals 2nd-line points and forces the other side to block. Play G2 before White plays F2!',
          },
          classic: {
            simple: 'Only the bottom boundary remains open. Play the big 2nd-line endgame hane at G2 before White plays F2!',
            comprehensive: 'At the 2nd line between F3 and G3, playing G2 pushes into White’s edge and forces White to block at H2, swinging multiple endgame points.',
          },
        },
        acceptedMoves: ['G2'],
        hintCoord: 'G2',
        opponentReply: 'H2',
        highlightCoords: ['G2', 'F2'],
        onCorrect: {
          xianxia: 'Sharp endgame hane! White blocks hastily at H2 to keep you out of the right corner.',
          classic: 'Strong endgame hane! White blocks at H2 to stop you from pushing deeper.',
        },
        onWrong: {
          xianxia: 'Step beneath White G3 at G2 to push the boundary into White’s territory!',
          classic: 'Play the 2nd-line hane directly below White G3 at G2.',
        },
      },
      {
        prompt: {
          xianxia: {
            simple: 'Now connect your G2 stone solidly back to F3 at F2 so White cannot cut it off!',
            comprehensive: 'If Black ignored F2, White could cut at F2 and capture G2. Connecting at F2 locks down every point gained.',
          },
          classic: {
            simple: 'Connect G2 solidly to F3 by playing F2 so White cannot cut and capture G2.',
            comprehensive: 'Play F2 to finish the endgame sequence safely and seal the bottom boundary completely.',
          },
        },
        acceptedMoves: ['F2'],
        hintCoord: 'F2',
        highlightCoords: ['F2'],
        onCorrect: {
          xianxia: 'Border sealed to the edge! Every point harvested cleanly with zero lingering cuts.',
          classic: 'Boundary locked! That classic hane-and-connect endgame sequence gained multiple clean points.',
        },
        onWrong: {
          xianxia: 'Don’t leave G2 cut off! Connect solidly at F2.',
          classic: 'Connect at F2 so White cannot cut off your G2 stone.',
        },
      },
    ],
    takeaway: {
      xianxia: {
        simple: 'In the endgame (官子), seize 2nd-line edge hanes first and remember to connect your cut!',
        comprehensive: 'Double-sente edge moves double their value because whoever gets there first gains points while forcing the rival to defend.',
      },
      classic: {
        simple: 'Look for 2nd-line endgame hanes where pushing first gains territory cleanly—and connect cuts afterward.',
        comprehensive: 'Accurate endgame sequencing (double-sente, large sente, then largest gote) routinely swings close games by 5–15 points.',
      },
    },
    scriptureChapterId: 'strategy-opening-direction',
    scaleNotes: {
      9: {
        xianxia: '9×9 — a 2-point endgame edge hane often flips who wins under 7.5 komi.',
        classic: '9×9 — single endgame sequences frequently decide close 9×9 games.',
      },
      13: {
        xianxia: '13×13 — check every side edge for 2nd-line hanes before passing.',
        classic: '13×13 — scanning all four edges for 2nd-line hanes wins close games.',
      },
      19: {
        xianxia: '19×19 — strong endgame technique turns razor-thin duels into steady victories.',
        classic: '19×19 — calm endgame prioritization separates steady winners from careless players.',
      },
    },
  },
];
