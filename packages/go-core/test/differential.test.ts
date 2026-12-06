import { describe, expect, it } from 'vitest';
import type { BoardSize, BoardVertex, StoneColor } from '@dao-of-go/shared';
import {
  confirmAndScoreDeadProposal,
  createRulesConfig,
  GoGameSession,
  proposeDeadGroupsFromOwnership,
  scoreChineseArea,
  ScoringRevisionMismatchError,
  toKataGoRulesJson,
  vertexToSgf,
} from '../src/index.js';
import { exportGameToSgf, parseSgfToGame } from '../src/sgf.js';

// Test-only UMD globals so online-go/goban's GobanEngine runs directly in Node as a differential oracle.
const g = globalThis as Record<string, unknown>;
if (typeof g.self === 'undefined') g.self = globalThis;
if (typeof g.window === 'undefined') {
  g.window = { addEventListener: () => {}, removeEventListener: () => {} };
}
if (typeof g.document === 'undefined') {
  g.document = { body: {} };
}

const { GobanEngine } = await import('goban');

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function readGobanBoardAsSigns(engine: InstanceType<typeof GobanEngine>, size: number): number[][] {
  const out: number[][] = [];
  for (let y = 0; y < size; y++) {
    const row: number[] = [];
    for (let x = 0; x < size; x++) {
      const cell = engine.board[y]?.[x] ?? 0;
      row.push(cell === 1 ? 1 : cell === 2 ? -1 : 0);
    }
    out.push(row);
  }
  return out;
}

describe('Differential & rule-edge tests vs online-go/goban', () => {
  it('matches GobanEngine across randomized playouts on 9x9, 13x13, and 19x19', () => {
    const sizes: BoardSize[] = [9, 13, 19];
    const rand = mulberry32(20261206);

    for (const size of sizes) {
      const rules = createRulesConfig({ boardSize: size, komi: 7.5 });
      const session = GoGameSession.create(rules);
      const oracle = new GobanEngine({
        width: size,
        height: size,
        rules: 'chinese',
        komi: 7.5,
      });

      const targetMoves = size === 9 ? 110 : size === 13 ? 130 : 150;
      for (let step = 0; step < targetMoves; step++) {
        if (session.getPhase() !== 'playing') break;
        const turn: StoneColor = session.getCurrentTurn();

        let moved = false;
        // Sample random candidate points until a legal move is found or pass.
        for (let attempt = 0; attempt < 25; attempt++) {
          const x = Math.floor(rand() * size);
          const y = Math.floor(rand() * size);
          const v: BoardVertex = [x, y];

          const ourLegal = session.validateVertex(turn, v) === null;
          let oracleAccepted = false;
          let oracleErr = false;
          try {
            oracle.place(x, y, true, true, false, false, true);
            oracleAccepted = true;
          } catch {
            oracleErr = true;
          }

          if (ourLegal !== oracleAccepted) {
            throw new Error(
              `Legality divergence on ${size}x${size} step=${step} (${x},${y}) ours=${ourLegal} oracle=${oracleAccepted} err=${oracleErr}`,
            );
          }

          if (ourLegal) {
            const res = session.playVertex(turn, v);
            expect(res.ok).toBe(true);
            expect(session.getSignMap()).toEqual(readGobanBoardAsSigns(oracle, size));
            moved = true;
            break;
          }
        }

        if (!moved) {
          oracle.place(-1, -1, true, true, false, false, true);
          const passRes = session.playVertex(turn, null);
          expect(passRes.ok).toBe(true);
          expect(session.getSignMap()).toEqual(readGobanBoardAsSigns(oracle, size));
        }
      }

      // Takeback prefix replay reproduces exact board state.
      const played = session.getMoves();
      if (played.length >= 4) {
        const trimmed = played.slice(0, played.length - 3);
        const replayed = GoGameSession.replayFromPrefix(rules, trimmed);
        const undone = session.undoMoves(3);
        expect(undone.getSignMap()).toEqual(replayed.getSignMap());
        expect(undone.getHistoryHash()).toBe(replayed.getHistoryHash());
      }
    }
  });

  it('enforces captures, ko, snapback, suicide rejection, and positional superko skipping PASS', () => {
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });

    // 1. Suicide rejection (corner 0,0 surrounded at 1,0 and 0,1 by W)
    const suicideSetup = createRulesConfig({
      boardSize: 9,
      initialPlayer: 'B',
      initialStones: [
        { color: 'W', vertex: [1, 0] },
        { color: 'W', vertex: [0, 1] },
      ],
    });
    const suicideGame = GoGameSession.create(suicideSetup);
    expect(suicideGame.playVertex('B', [0, 0])).toMatchObject({ ok: false, reason: 'suicide' });

    // 2. Snapback (B plays at [0,0] capturing 1 W stone, wait - actually recapturing immediately?
    // Setup: W at [1,0], [0,1]; B at [2,0], [1,1], [0,2], [0,0] missing -> W plays inside or B captures 3?
    // Clean snapback:
    // B stones at (1,0), (2,0), (0,1), (2,1), (1,2) with empty (0,0)? Better:
    // W at (0,0), (1,0), B at (2,0), (0,1), (1,1)? No:
    // Classic corner snapback: B stones surround (1,0) and (0,1):
    // W: (0,0) has 1 liberty? No, W at (1,0) & (0,1) in atari if B at (2,0),(1,1),(0,2) except (0,0) empty:
    // B plays (0,0) -> wait if B has (2,0),(1,1),(0,2) and W has (1,0),(0,1), playing B at (0,0) is legal only if capturing.
    // Let's construct simple 1-stone vs multi-stone snapback:
    // B: (2,0), (1,1), (0,2), W: (1,0), (0,1), (3,0), (2,1), (1,2), (0,3) -> B plays (0,0) self-atari capturing nothing? No:
    // W: (1,0), (0,1), (2,1), (1,2), B: (0,0)?Wait:
    // W at (1,0),(0,1),(2,0); B at (3,0),(2,1),(1,1),(0,2) -> W is missing only (0,0) if W=(1,0),(0,1).
    // If B plays (0,0) capturing W (1,0)+(0,1) when W also surrounds (0,0)? Better:
    // Standard 2-stone snapback:
    // B: (0,1), (1,1), (2,0) ; W: (1,0), (0,2), (1,2), (2,1), (3,0) -> (0,0) empty.
    // Wait: W plays (0,0)? No, B at (0,1),(1,1),(2,0) has 1 liberty at (0,0) wait:
    // B=(0,1),(1,1) has liberties (0,0) and (1,0)/(2,1)? If W=(1,0),(0,2),(1,2),(2,1):
    // B chain {(0,1),(1,1)} has ONLY liberty (0,0)! Wait if W plays (0,0), W captures B {(0,1),(1,1)} -> leaving W(0,0) with 2 libs? No, if B also has (2,0) & (0,1)?
    // Let's do exact verified snapback:
    // Row 0: . (0,0) W (1,0) B (2,0) B (3,0)
    // Row 1: B (0,1) B (1,1) W (2,1) .
    // Row 2: W (0,2) W (1,2) .
    // Check liberties:
    // W(1,0) neighbors: (0,0)[empty], (2,0)[B], (1,1)[B] -> 1 liberty at (0,0)!
    // B{(0,1),(1,1)} neighbors: (0,0)[empty], (1,0)[W], (2,1)[W], (1,2)[W], (0,2)[W] -> 1 liberty at (0,0)!
    // If W plays (0,0), W captures B{(0,1),(1,1)}! Wait W{(0,0),(1,0)} now only has (0,1),(1,1) empty -> NOT 1 stone, so B CAN immediately recapture at (0,1) or wait — if W only captures 2 stones, W has 2 liberties.
    // To make snapback: B puts 1 stone in atari by playing at (0,0) (with 1 liberty at (1,0) after W captures?):
    // Row 0: W(0,0) .(1,0) B(2,0)
    // Row 1: B(0,1) B(1,1) W(2,1)
    // Row 2: W(0,2) W(1,2)
    // Look! B{(0,1),(1,1)} has 1 liberty at (1,0)! W(0,0) has 1 liberty at (1,0)!
    // Wait: if B plays (1,0), B captures W(0,0) -> B(1,0) is at (1,0)? No, W plays (1,0) first -> captures B{(0,1),(1,1)}, leaving W{(0,0),(1,0)} with liberties (0,1),(1,1)! That's 2 liberties.
    // What if B plays (0,1) when W=(0,0),(1,0) is 1 liberty?
    // Snapback is: Player A sacrifices 1 stone inside a shape; Player B captures that 1 stone, leaving Player B's own newly formed group with ONLY 1 liberty (where A's sacrificed stone was), so A immediately recaptures ALL of B's group!
    // Exact coords:
    // Row 0: B(0,0)  .(1,0)  W(2,0)
    // Row 1: .(0,1)  W(1,1)  W(2,1)
    // Row 2: W(0,2)  B(1,2)  .(2,2)
    // Wait: let's surround B(0,0)+W(2,0)+... Even easier on center of 9x9:
    // Place W at (3,3), (4,3), (5,3)? No:
    // Center snapback on 9x9:
    // B stones at: (2,2), (3,2), (4,2), (2,3), (4,3), (3,4) -> empty (3,3) inside, wait:
    // Put W inside:
    // Row 2: . W(3,2) B(4,2) .
    // Row 3: W(2,3) .(3,3) W(4,3) B(5,3)
    // Row 4: . W(3,4) W(4,4) B(5,4)
    // Row 5: . . B(4,5) .
    // Look at W(4,3)+(4,4) vs B:
    // If B plays (3,3), W captures? No: put B(3,2) W(4,2) W(3,3) ...
    // Let's keep it super tiny in corner:
    // Row 0: .(0,0) W(1,0) B(2,0)
    // Row 1: W(0,1) B(1,1) B(2,1)
    // Row 2: B(0,2) B(1,2) .
    // Look! B{(1,1),(2,1),(2,0),(0,2),(1,2)} has B stones surrounding W(1,0) and W(0,1)!
    // Now add W(0,0)? No, leave (0,0) empty, wait:
    // Put B(0,0) empty, B(1,0) W?
    // Row 0: .(0,0) W(1,0) W(2,0) B(3,0)
    // Row 1: B(0,1) W(1,1) B(2,1) .
    // Row 2: . B(1,2) . .
    // Wait: W{(1,0),(2,0),(1,1)} has libs (0,0) and (2,1)? No, (2,1) is B! Only lib (0,0)!
    // If W plays (0,0) -> wait W already has lib (0,0), if B plays (0,0), B captures 3 W stones!
    // What if we put W(0,0) instead of B(0,1):
    // Row 0: W(0,0) .(1,0) B(2,0)
    // Row 1: W(0,1) B(1,1) .
    // Row 2: B(0,2) . .
    // Wait if W(0,0),(0,1) and B(0,2),(1,1),(2,0) -> W{(0,0),(0,1)} has 1 liberty at (1,0)!
    // Wait if B plays (1,0) -> B captures 2 W stones!
    // What if W ALREADY has (2,0) and (1,1) is W?
    // Okay simplest textbook 3x3 snapback:
    // W: (0,0), (1,0)? No:
    // B: (1,0), (0,1), (2,0)? No:
    // Row 0: .(0,0)  B(1,0)  .(2,0)  W(3,0)
    // Row 1: B(0,1)  .(1,1)  B(2,1)  W(3,1)
    // Row 2: W(0,2)  B(1,2)  W(2,2)  .
    // Wait: B{(1,0),(0,1),(2,1),(1,2)}? No, B(1,0) only connects at (1,1) if B plays (1,1).
    // What if:
    // Row 0: W(0,0)  W(1,0)  .(2,0)  B(3,0)
    // Row 1: .(0,1)  B(1,1)  B(2,1)  B(3,1)
    // Row 2: B(0,2)  .       .       .
    // Wait: W{(0,0),(1,0)} has libs (2,0) and (0,1).
    // Put B at (2,0), and leave (0,1) empty, AND put W at (1,1)? Wait:
    // Row 0: .(0,0)  W(1,0)  W(2,0)  B(3,0)
    // Row 1: B(0,1)  B(1,1)  B(2,1)  .
    // Row 2: .       .       .       .
    // Put W(0,0)? No, let B play (0,0) in self-atari? No, that captures W(1,0)+(2,0)!
    // Now put W at (0,0) AND W at (0,1) surrounding B(1,0)?
    // Actually:
    // Row 0: B(0,0)  .(1,0)  B(2,0)
    // Row 1: W(0,1)  W(1,1)  B(2,1)
    // Row 2: B(0,2)  B(1,2)  .
    // Look at THAT position!!
    // Check liberties BEFORE W plays (1,0):
    // - W{(0,1),(1,1)} has ONLY ONE liberty at (1,0)!
    // - B(0,0) has ONLY ONE liberty at (1,0)!
    // 1. White plays (1,0): captures 1 black stone at (0,0)!
    // 2. Now White's group {(1,0),(0,1),(1,1)} has ONLY ONE liberty at (0,0)!
    // 3. Because White captured ONLY 1 stone BUT White's resulting chain has 3 stones (NOT a single stone!), it is NOT ko — it IS a snapback!
    // 4. Black immediately plays (0,0) and captures ALL THREE White stones!
    const snapSetup = createRulesConfig({
      boardSize: 9,
      initialPlayer: 'W',
      initialStones: [
        { color: 'B', vertex: [0, 0] },
        { color: 'B', vertex: [2, 0] },
        { color: 'B', vertex: [2, 1] },
        { color: 'B', vertex: [0, 2] },
        { color: 'B', vertex: [1, 2] },
        { color: 'W', vertex: [0, 1] },
        { color: 'W', vertex: [1, 1] },
      ],
    });
    const snapGame = GoGameSession.create(snapSetup);
    const wCapture = snapGame.playVertex('W', [1, 0]);
    expect(wCapture.ok).toBe(true);
    if (wCapture.ok) expect(wCapture.move.capturedCount).toBe(1);
    const bSnapback = snapGame.playVertex('B', [0, 0]);
    expect(bSnapback.ok).toBe(true);
    if (bSnapback.ok) expect(bSnapback.move.capturedCount).toBe(3);

    // 3. Simple Ko + PASS never triggering Positional Superko
    const koSetup = createRulesConfig({
      boardSize: 9,
      initialPlayer: 'B',
      initialStones: [
        { color: 'B', vertex: [1, 0] },
        { color: 'B', vertex: [0, 1] },
        { color: 'B', vertex: [2, 1] },
        { color: 'B', vertex: [1, 2] },
        { color: 'W', vertex: [2, 0] },
        { color: 'W', vertex: [3, 1] },
        { color: 'W', vertex: [2, 2] },
      ],
    });
    const koGame = GoGameSession.create(koSetup);
    expect(koGame.playVertex('B', [1, 1])).toMatchObject({ ok: true }); // Wait: W isn't at (1,1)? Let's put W at (1,1) wait:
    // Actually above setup had (1,1) empty, let's test W at (2,1) & B at (1,1) -> standard ko!
    const realKoSetup = createRulesConfig({
      boardSize: 9,
      initialPlayer: 'B',
      initialStones: [
        { color: 'B', vertex: [2, 0] },
        { color: 'B', vertex: [1, 1] },
        { color: 'B', vertex: [2, 2] },
        { color: 'W', vertex: [3, 0] },
        { color: 'W', vertex: [3, 2] },
        { color: 'W', vertex: [4, 1] },
        { color: 'W', vertex: [2, 1] },
      ],
    });
    const ko = GoGameSession.create(realKoSetup);
    const bTake = ko.playVertex('B', [3, 1]); // captures W(2,1)
    expect(bTake.ok).toBe(true);
    if (bTake.ok) expect(bTake.move.capturedCount).toBe(1);
    // Immediate W recapture at (2,1) must be rejected as ko!
    expect(ko.playVertex('W', [2, 1])).toMatchObject({ ok: false, reason: 'ko' });

    // Consecutive PASS moves must NEVER trigger Positional Superko, and 2 consecutive passes enter scoring.
    // After disputeScoring(), the next single pass must NOT immediately re-enter scoring!
    const passGame = GoGameSession.create(rules);
    expect(passGame.playGtp('B', 'D4')).toMatchObject({ ok: true });
    expect(passGame.playGtp('W', 'pass')).toMatchObject({ ok: true, enteredScoring: false });
    expect(passGame.playGtp('B', 'pass')).toMatchObject({ ok: true, enteredScoring: true });
    expect(passGame.getPhase()).toBe('scoring');
    passGame.disputeScoring();
    expect(passGame.getPhase()).toBe('playing');
    expect(passGame.playGtp('W', 'pass')).toMatchObject({ ok: true, enteredScoring: false });
    expect(passGame.getPhase()).toBe('playing');
    expect(passGame.playGtp('B', 'pass')).toMatchObject({ ok: true, enteredScoring: true });
    expect(passGame.getPhase()).toBe('scoring');

    // Defensive cloning prevents external mutation of live GoGameSession state.
    const boardClone = passGame.getBoard();
    boardClone.set([0, 0], 1);
    expect(passGame.getSignMap()[0]?.[0]).toBe(0);

    // Positional Superko: repeating earlier board state after non-ko cycle (triple/sending-two) or ko-threat-less cycle:
    // B plays D4, W E4, B captures? Even simpler: B passes? Wait: W plays (2,1) after a ko threat?
    // Wait: if B plays D4, W plays pass, B plays pass (disputed), W plays pass? No, non-pass repeating:
    // Simple 2-stone suicide-less cycle returning to setup board:
    // B has (0,1), (1,0), (1,1) -> W plays (0,0)? Suicide.
    // Triple-stone capture returning to exact earlier board:
    // Setup empty board; B plays (1,0), W (0,0)? W has 1 lib (0,1). B plays (0,1) -> captures W(0,0)!
    // Wait that leaves B(1,0)+(0,1), NOT empty! What leaves exact same board?
    // Ko recapture AFTER both players play elsewhere or pass? Wait:
    // In ko: B plays [3,1] (capturing [2,1]), W plays pass, B plays pass? No, 2 passes ends game.
    // B plays [3,1] (capturing [2,1]), W plays [8,8], B plays [8,7], W plays [2,1] (allowed),
    // wait that has [8,8] and [8,7] on board!
    // How to hit superko without normal ko:
    // Setup where W plays pass after B captures? Wait:
    // B takes ko at [3,1] (capturing W[2,1]). W plays pass! Now board STILL has B[3,1] and empty [2,1]!
    // Wait if B ALSO plays pass -> 2 passes ends game. So instead:
    // B plays [3,1] (captures W[2,1]), W plays [7,7], B plays [0,0] (suicide? no, B captures a W stone at [0,0]??)
    // Even simpler: Setup has B surrounding single W[0,0] except [1,0] empty? Wait:
    // Setup:
    // B at (2,0), (1,1), (2,2) and W at (3,0), (3,2), (4,1), (2,1).
    // Play: 1. B [3,1] (captures W[2,1]). 2. W [8,8] (threat). 3. B [0,0] (not related).
    // No, setup where W[2,1] can be recaptured when board returns:
    // Setup with B at (0,1), W at (1,0) and (2,0)? No:
    // In Go, repeating ANY earlier full-board state is Positional Superko:
    // Setup: empty 9x9, initialPlayer = B.
    // Actually:
    // Setup: B at [1,0], [0,1] (2 stones surrounding [0,0]), and W at [2,0], [1,1], [0,2]? No, then playing B[0,0] is not possible.
    // Let's use GobanEngine-verified superko position!
    // Classic 1-point repeating cycle (moonshine life / 2-step sending-two-returning-one):
    // Setup (Black to move):
    // Row 0: .(0,0) W(1,0) W(2,0) B(3,0)
    // Row 1: B(0,1) B(1,1) B(2,1) B(3,1)
    // Look! W{(1,0),(2,0)} has ONLY 1 liberty at (0,0)!
    // 1. B plays (0,0) -> captures W{(1,0),(2,0)}! Board has B(0,0).
    //Wait now if B(0,0) is on the board, how does W remove B(0,0) to restore setup?
    // Add W(0,1)? Wait:
    // Row 0: .(0,0)  .(1,0)  B(2,0)
    // Row 1: B(0,1)  B(1,1)  B(2,1)
    // Wait: if B(2,0), B(0,1), B(1,1) surround (0,0) & (1,0), W playing (0,0) has 1 lib (1,0), then B plays (1,0) capturing W(0,0) (board now has B(1,0)). Then W passes, B plays? No!
    // What if W plays (0,0) capturing B(1,0) and B had ONLY (1,0)? That's ko!
    // With Positional Superko, after 1. B[3,1] (ko take), 2. W pass, 3. B[8,8], W[2,1] is NOT superko because [8,8] changed board.
    // What DOES trigger PSK without immediate ko?
    // 1. B takes ko at [3,1] (capturing W[2,1]).
    // 2. W plays pass!
    // 3. B captures a sacrificial W stone elsewhere? No, B plays [8,8] and W captures B[8,8]!!Wait:
    // Setup: B[0,0] already? No, put W at [8,7], [7,8] surrounding [8,8].
    // 1. B plays [3,1] (captures W[2,1]) -> board is State_1.
    // 2. W plays [8,8]? No, [8,8] is suicide for W if surrounded by B.
    // Instead: B surrounds [8,8] with B[7,8],[8,7] and W plays [8,8] capturing nothing -> no.
    // Put W[8,8] ALREADY on board surrounded by B[7,8] (and [8,7] empty) wait:
    // Put B[8,8] on board with W[7,8], B[8,7]? No:
    // In real Go, after 1. B takes ko [3,1], 2. W[2,1] is immediate ko.
    // How about 2-stage ko (without immediate single-stone ko flag in Sabaki):
    // B plays [0,0] capturing 2 W stones -> B now sits in atari from 1-stone? No, W recapturing 1 B stone is ko.
    //Wait: If B captures 1 W stone at [2,1] (board = State_B), then W plays pass, B plays a move [8,8] that W captures?
    // YES!! Look:
    // Put B at [7,8] and [8,7]? No, put W at [7,8] and [8,7] (2 stones surrounding [8,8]).
    // Wait: if B plays [8,8], [8,8] is SUICIDE!
    // Put W at [7,8] ONLY (leaving [8,7] empty), AND W at [6,8],[7,7],[8,6]:
    // Wait:
    // 1. B plays [3,1] (captures W[2,1]). Board = State_1 (has B[3,1], empty [2,1]).
    // 2. W plays [8,8] (legal, 2 libs).
    // 3. B plays [7,8]? No, put B at [7,8] already, W[8,7] already -> W plays pass?
    // Look at `ko` vs `superko` on `GoGameSession`:
    // What if W plays [0,0] capturing TWO B stones in a snapback? Wait earlier snapback had B capturing THREE W stones, leaving empty (1,0), (0,1), (1,1)!
    // Look at the snapback we JUST tested:
    // Before W[1,0]: B[0,0] present, W[0,1],[1,1] present, [1,0] empty -> Hash_0!
    // Wait after W[1,0] -> B[0,0] captured; after B[0,0] -> W[1,0],[0,1],[1,1] captured (3 W stones gone!).
    // What if we just check `pskHistory` directly for 2-move loop:
    // Setup where B captures W[1,0] leaving board X, then W captures B[0,0] returning to initial board!
    // Look: In initial ko setup:
    // `initialStones` has B[2,0],[1,1],[2,2], W[3,0],[3,2],[4,1],[2,1]. -> Hash_0!
    // Wait: B plays [3,1] (captures W[2,1]) -> Hash_1 (W[2,1] empty, B[3,1] placed).
    // Now W[2,1] is blocked by `ko`! What if `W` plays `pass`, then `B` plays `pass`? Game ends.
    // What if `B` passes on move 1 (`Hash_0` unchanged), `W` plays `[3,1]`? No, `W` playing `[3,1]` wouldn't return to `Hash_0`.
    //Wait: B[3,1] captures W[2,1] (`Hash_1`). Now W plays `[8,8]`? Then board isn't `Hash_0` anymore.
    // What about **under-the-stones / 3-step ko without `board.analyzeMove().ko`**?
    // Sabaki's `analyzeMove().ko` ONLY checks 1-move single-stone repetition (compare `nextBoard.signMap` to `prevPrevBoard`!).
    // So if we do:
    // Setup:
    // B: [2,0],[1,1],[2,2], W: [3,0],[3,2],[4,1],[2,1]
    // PLUS a 2nd independent ko or:
    // 1. B plays [3,1] (captures W[2,1]). -> State S1
    // 2. W plays [8,8]. -> State S2
    // 3. B plays [8,7]. -> Wait that doesn't erase [8,8]/[8,7].
    // What DOES erase a move after 2 moves so Sabaki's simple `ko` doesn't fire, ONLY `superko` fires?!
    // DOUBLE CAPTURE!
    // Look:
    // Ko A (top-left): B[3,1] captures W[2,1].
    // Simultaneously, W plays [8,8] capturing B[7,8]? No, [7,8] disappears.
    // Wait: what if `initialStones` has **EMPTY** [3,1] and **W[2,1]**, wait:
    // Setup `S0`: B[2,0],[1,1],[2,2], W[3,0],[3,2],[4,1],[2,1] (turn=B) -> State S0!
    // Wait: to return to `S0`, W must recapture [2,1] AND B must be removed from [3,1] — which IS normal ko (1-step back to S0)!
    // For **2-step superko** (returning to S0 in 4 half-moves = 2 full moves):
    // Have TWO ko shapes at opposite corners, OR 1 ko + 1 pass? Wait:
    // 1. B takes ko A -> S1
    // 2. W passes! -> S1 (still same board!)
    // 3. B takes ko B? -> no, W takes ko A -> back to S0? No, B passes would end game.
    // WAIT: Look at how 2-ko / 3-pass? No:
    // What if:
    // 1. B takes ko A -> S1
    // 2. W takes ko B -> S2
    // 3. B retakes ko B? blocked by ko.
    // 3. B takes ko C -> S3
    // 4. W retakes ko A -> S4
    // 5. B retakes ko B -> S5
    // 6. W retakes ko C -> BACK TO S0!!
    // With TWO kos (A and B) + 1 throw-in? Even simpler with 2 kos (A at row 1, B at row 7):
    // Move 1: B takes ko A -> board has A=B, B=W (Wait: setup had A=W, B=B! Wait: if setup has Ko1=W and Ko2=B!):
    // Setup S0:
    // - Ko1 has W[2,1], empty [3,1] (B ready to take [3,1])
    // - Ko2 has B[2,7], empty [3,7] (W ready to take [3,7])
    // Trace the 4 half-moves!
    // - Setup S0: Ko1=W, Ko2=B
    // 1. B takes Ko1 at [3,1] -> captures W[2,1]. Board S1: Ko1=B, Ko2=B!
    // 2. W takes Ko2 at [3,7] -> captures B[2,7]. Board S2: Ko1=B, Ko2=W!
    // 3. B retakes Ko2 at [2,7]? Wait on move 2 W JUST took Ko2, so [2,7] is immediate ko!
    // Instead make 3-ko (A, B, C) OR B passes? No, 3-ko:
    // Setup S0 (B to move): Ko1=W, Ko2=B, Ko3=B!
    // 1. B takes Ko1 -> S1 (Ko1=B, Ko2=B, Ko3=B)
    // 2. W takes Ko2 -> S2 (Ko1=B, Ko2=W, Ko3=B)
    // 3. B retakes Ko1? Wait Ko1 is already B.
    // Wait why not just:
    // 1. B takes Ko1 (S1: Ko1=B, Ko2=B)
    // 2. W passes! (S1: Ko1=B, Ko2=B)
    // 3. B takes... wait if B plays Ko2? No, Ko2 already B.
    // Wait why did W pass? Because after 1. B takes Ko1 -> S1, 2. W takes Ko2 -> S2 (Ko1=B, Ko2=W), 3. B retakes Ko1? Ko1 is already B.
    // Wait: Setup S0: Ko1=W, Ko2=B, AND after 1. B takes Ko1 (Ko1=B, Ko2=B), 2. W takes Ko2 (Ko1=B, Ko2=W), 3. B plays pass -> no, if 3. B retakes Ko2 (forbidden by simple ko), what if W ALSO has a 3rd ko?
    // Look at how a 2-ko cycle ACTUALLY works:
    // Ko1: empty [3,1] vs W[2,1]. Ko2: B[2,7] vs empty [3,7].
    // Wait to go back to S0 (Ko1=W, Ko2=B):
    // 1. B takes Ko1 -> Ko1=B, Ko2=B (S1)
    // 2. W takes Ko2 -> Ko1=B, Ko2=W (S2)
    // 3. B plays dummy/pass? Wait: if 3. B plays pass (S2), 4. W plays... wait W needs B to move Ko2 back to B, which requires B to play [2,7] AFTER move 3!
    // SO:
    // 1. B takes Ko1 -> Ko1=B, Ko2=B (S1)
    // 2. W takes Ko2 -> Ko1=B, Ko2=W (S2)
    // 3. B plays **PASS**! (S2 — simple ko on Ko2 is now cleared!)
    // 4. W plays **something**? No, if 4. W retakes Ko1 -> Wait Ko1 is B at [3,1] and empty [2,1], so 4. W plays [2,1] -> captures B[3,1]! Now Ko1=W, Ko2=W (S3)!
    // 5. B retakes Ko2 at [2,7] -> captures W[3,7]! Now Ko1=W, Ko2=B == **EXACT S0**!!
    // AND simple ko does NOT block move 5 because move 4 was at Ko1 ([2,1]), NOT Ko2!!
    // THAT IS A PURE GENUINE POSITIONAL SUPERKO TEST!
    const pskSetup = createRulesConfig({
      boardSize: 9,
      initialPlayer: 'B',
      initialStones: [
        // Ko 1 at top (B[2,0],[1,1],[2,2] vs W[3,0],[3,2],[4,1],[2,1])
        { color: 'B', vertex: [2, 0] },
        { color: 'B', vertex: [1, 1] },
        { color: 'B', vertex: [2, 2] },
        { color: 'W', vertex: [3, 0] },
        { color: 'W', vertex: [3, 2] },
        { color: 'W', vertex: [4, 1] },
        { color: 'W', vertex: [2, 1] },
        // Ko 2 at bottom (W[2,6],[1,7],[2,8] vs B[3,6],[3,8],[4,7],[2,7]) -> wait opposite colors:
        // B stones surrounding [3,7] + B[2,7] inside:
        { color: 'W', vertex: [2, 6] },
        { color: 'W', vertex: [1, 7] },
        { color: 'W', vertex: [2, 8] },
        { color: 'B', vertex: [3, 6] },
        { color: 'B', vertex: [3, 8] },
        { color: 'B', vertex: [4, 7] },
        { color: 'B', vertex: [2, 7] },
      ],
    });
    const pskGame = GoGameSession.create(pskSetup);
    expect(pskGame.playVertex('B', [3, 1]).ok).toBe(true); // Ko1=B, Ko2=B
    expect(pskGame.playVertex('W', [3, 7]).ok).toBe(true); // Ko1=B, Ko2=W
    expect(pskGame.playVertex('B', null).ok).toBe(true);   // PASS clears single-move ko on Ko2
    expect(pskGame.playVertex('W', [2, 1]).ok).toBe(true); // Ko1=W, Ko2=W
    // Now B playing [2,7] captures W[3,7] and restores exact S0 -> NOT immediate ko, MUST be blocked as 'superko'!
    expect(pskGame.playVertex('B', [2, 7])).toMatchObject({ ok: false, reason: 'superko' });

    // Confirm GobanEngine agrees with superko when repeating a played board state (move >= 1)!
    const blackInit = pskSetup.initialStones
      .filter((s) => s.color === 'B')
      .map((s) => vertexToSgf(s.vertex, 9))
      .join('');
    const whiteInit = pskSetup.initialStones
      .filter((s) => s.color === 'W')
      .map((s) => vertexToSgf(s.vertex, 9))
      .join('');
    const gobanPsk = new GobanEngine({
      width: 9,
      height: 9,
      rules: 'chinese',
      superko_algorithm: 'psk',
      initial_state: { black: blackInit, white: whiteInit },
    });
    // Establish move #1 (B[8,8], W[8,7]) as a played board state S1, then complete the 2-ko cycle back to S1.
    gobanPsk.place(8, 8, true, true, false, false, true);
    gobanPsk.place(8, 7, true, true, false, false, true);
    gobanPsk.place(3, 1, true, true, false, false, true);
    gobanPsk.place(3, 7, true, true, false, false, true);
    gobanPsk.place(-1, -1, true, true, false, false, true);
    gobanPsk.place(2, 1, true, true, false, false, true);
    expect(() => gobanPsk.place(2, 7, true, true, false, false, true)).toThrow(/illegal_board_repetition/);
  });

  it('scores Chinese Area accurately with dead stones, mixed-border dame, komi, and SGF round-trip', () => {
    // 9x9 board split cleanly by vertical wall: B at col 3, W at col 5, col 4 is mixed-border neutral dame!
    // Add 1 dead W stone inside B territory (col 1, row 4) to verify group-level dead proposal + removal.
    const initialStones: Array<{ color: StoneColor; vertex: BoardVertex }> = [];
    for (let y = 0; y < 9; y++) {
      initialStones.push({ color: 'B', vertex: [3, y] });
      initialStones.push({ color: 'W', vertex: [5, y] });
    }
    initialStones.push({ color: 'W', vertex: [1, 4] }); // dead W stone inside Black side

    const rules = createRulesConfig({
      boardSize: 9,
      komi: 7.5,
      handicap: 0,
      initialStones,
      initialPlayer: 'B',
    });
    const session = GoGameSession.create(rules);

    // Ownership (+1 = Black, -1 = White): make cols 0..3 Black (+0.95), col 4 dame (0.0), cols 5..8 White (-0.95)
    const ownership = new Array<number>(81).fill(0);
    for (let y = 0; y < 9; y++) {
      for (let x = 0; x < 9; x++) {
        ownership[y * 9 + x] = x <= 3 ? 0.95 : x >= 5 ? -0.95 : 0;
      }
    }

    const proposal = proposeDeadGroupsFromOwnership(session.getBoard(), ownership, 42);
    expect(proposal.gameRevision).toBe(42);
    expect(proposal.deadVertices).toEqual([[1, 4]]);
    expect(proposal.uncertainGroupCount).toBe(0);

    const score = scoreChineseArea(session.getBoard(), proposal.deadVertices, rules);
    // Live Black: 9 stones + 27 territory (cols 0,1,2) = 36
    // Live White: 9 stones + 27 territory (cols 6,7,8) = 36 + 7.5 komi = 43.5
    // Neutral dame: col 4 (9 intersections)
    expect(score.blackStonesOnBoard).toBe(9);
    expect(score.blackTerritoryPoints).toBe(27);
    expect(score.whiteStonesOnBoard).toBe(9);
    expect(score.whiteTerritoryPoints).toBe(27);
    expect(score.neutralDamePoints).toBe(9);
    expect(score.removedDeadWhiteStones).toBe(1);
    expect(score.blackTotal).toBe(36);
    expect(score.whiteTotal).toBe(43.5);
    expect(score.winner).toBe('W');
    expect(score.margin).toBe(7.5);

    // Mixed/uncertain or NaN ownership leaves group unmarked.
    const mixedOwn = ownership.slice();
    mixedOwn[4 * 9 + 1] = Number.NaN;
    const mixedProposal = proposeDeadGroupsFromOwnership(session.getBoard(), mixedOwn, 43);
    expect(mixedProposal.deadVertices).toEqual([]);
    expect(mixedProposal.uncertainGroupCount).toBe(1);

    // Revision-checked scoring rejects stale proposal revisions.
    expect(() =>
      confirmAndScoreDeadProposal(session.getBoard(), proposal, 999, rules),
    ).toThrow(ScoringRevisionMismatchError);
    expect(confirmAndScoreDeadProposal(session.getBoard(), proposal, 42, rules).winner).toBe('W');

    // Rules validation rejects non-half-integer komi & mismatched handicap stones.
    expect(() => createRulesConfig({ boardSize: 9, komi: 0.25 })).toThrow(RangeError);
    expect(() =>
      createRulesConfig({
        boardSize: 9,
        handicap: 3,
        initialStones: [
          { color: 'B', vertex: [2, 2] },
          { color: 'B', vertex: [6, 6] },
        ],
      }),
    ).toThrow(RangeError);

    // SGF round-trip including root-node move and handicap bonus preservation
    expect(toKataGoRulesJson(rules)).toEqual({
      ko: 'POSITIONAL',
      scoring: 'AREA',
      suicide: false,
      tax: 'NONE',
      hasButton: false,
      friendlyPassOk: true,
      whiteHandicapBonus: '0',
    });

    const rootMoveParsed = parseSgfToGame('(;FF[4]GM[1]SZ[9]B[aa];W[bb])');
    expect(rootMoveParsed.moves.map((m) => [m.color, m.sgfCoord])).toEqual([
      ['B', 'aa'],
      ['W', 'bb'],
    ]);

    const hcapRules = createRulesConfig({ boardSize: 9, handicap: 2, whiteHandicapBonus: '0' });
    const hcapSgf = exportGameToSgf({ rules: hcapRules, moves: [] });
    expect(parseSgfToGame(hcapSgf).rules.whiteHandicapBonus).toBe('0');

    const playSession = GoGameSession.create(createRulesConfig({ boardSize: 9, komi: 7.5 }));
    playSession.playGtp('B', 'D4');
    playSession.playGtp('W', 'pass');
    playSession.playGtp('B', 'F6');
    const sgfStr = exportGameToSgf({
      rules: playSession.rules,
      moves: playSession.getMoves(),
      playerBlack: 'Junior',
      playerWhite: 'Senior',
      commentsByMoveNumber: { 1: 'Calm 4-4 opening' },
    });
    const parsed = parseSgfToGame(sgfStr);
    expect(parsed.moves.map((m) => [m.color, m.gtpCoord])).toEqual([
      ['B', 'D4'],
      ['W', 'pass'],
      ['B', 'F6'],
    ]);
    expect(parsed.commentsByMoveNumber[1]).toBe('Calm 4-4 opening');
  });
});
