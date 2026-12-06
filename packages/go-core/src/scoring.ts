import type {
  BoardSize,
  BoardVertex,
  ChineseAreaScoreBreakdown,
  DeadGroupProposal,
  RulesConfig,
} from '@dao-of-go/shared';
import { assertVertexInBounds, vertexToOwnershipIndex } from './coords.js';
import type { SabakiGoBoard, Sign, Vertex } from './sabaki-board.js';

export class ScoringRevisionMismatchError extends Error {
  constructor(expectedRevision: number, proposalRevision: number) {
    super(
      `Dead-group proposal revision ${proposalRevision} does not match expected gameRevision ${expectedRevision}`,
    );
    this.name = 'ScoringRevisionMismatchError';
  }
}

function vertexKey(x: number, y: number): string {
  return `${x},${y}`;
}

/**
 * Proposes dead stone groups from KataGo Black-perspective ownership (`+1` Black, `-1` White).
 * Marks whole connected groups ONLY when every stone has finite, unambiguous opponent ownership
 * (`stoneSign * ownership <= -unambiguousThreshold`); non-finite or mixed/seki groups remain unmarked.
 */
export function proposeDeadGroupsFromOwnership(
  board: SabakiGoBoard,
  ownership: readonly number[],
  gameRevision: number,
  unambiguousThreshold = 0.7,
): DeadGroupProposal {
  const size = board.width as BoardSize;
  if (ownership.length !== size * size) {
    throw new RangeError(`Expected ${size * size} ownership values, got ${ownership.length}`);
  }

  const visited = new Set<string>();
  const deadVertices: BoardVertex[] = [];
  let uncertainGroupCount = 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sign = board.get([x, y]);
      if (sign !== 1 && sign !== -1) continue;

      const startKey = vertexKey(x, y);
      if (visited.has(startKey)) continue;

      const chain = board.getChain([x, y]);
      for (const [cx, cy] of chain) {
        visited.add(vertexKey(cx, cy));
      }

      let allDead = true;
      let anyUncertain = false;
      for (const [cx, cy] of chain) {
        const idx = vertexToOwnershipIndex([cx, cy], size);
        const ownerVal = ownership[idx];
        if (typeof ownerVal !== 'number' || !Number.isFinite(ownerVal)) {
          allDead = false;
          anyUncertain = true;
          continue;
        }
        const signedOwn = sign * ownerVal; // >0 = own color, <0 = opponent
        if (!(signedOwn <= -unambiguousThreshold)) {
          allDead = false;
          if (Math.abs(signedOwn) < unambiguousThreshold) {
            anyUncertain = true;
          }
        }
      }

      if (allDead && chain.length > 0) {
        for (const [cx, cy] of chain) {
          deadVertices.push([cx, cy]);
        }
      } else if (anyUncertain) {
        uncertainGroupCount++;
      }
    }
  }

  return {
    gameRevision,
    deadVertices,
    uncertainGroupCount,
  };
}

/**
 * Verifies proposal gameRevision matches expectedRevision before computing final Chinese Area score.
 */
export function confirmAndScoreDeadProposal(
  board: SabakiGoBoard,
  proposal: DeadGroupProposal,
  expectedGameRevision: number,
  rules: RulesConfig,
  extraDeadVertices: readonly BoardVertex[] = [],
): ChineseAreaScoreBreakdown {
  if (proposal.gameRevision !== expectedGameRevision) {
    throw new ScoringRevisionMismatchError(expectedGameRevision, proposal.gameRevision);
  }
  return scoreChineseArea(board, [...proposal.deadVertices, ...extraDeadVertices], rules);
}

/**
 * Chinese Area scoring on a non-mutated copy with agreed dead stones removed.
 * Mixed-border empty regions are neutral dame. Applies komi and whiteHandicapBonus once.
 */
export function scoreChineseArea(
  board: SabakiGoBoard,
  deadVertices: readonly BoardVertex[],
  rules: RulesConfig,
): ChineseAreaScoreBreakdown {
  const size = rules.boardSize;
  if (board.width !== size || board.height !== size) {
    throw new RangeError(`Board dimensions ${board.width}x${board.height} do not match rules ${size}x${size}`);
  }

  let scoringBoard = board.clone();
  const seenDead = new Set<string>();
  let removedDeadBlackStones = 0;
  let removedDeadWhiteStones = 0;

  for (const rawVertex of deadVertices) {
    const [x, y] = assertVertexInBounds(rawVertex, size);
    const k = vertexKey(x, y);
    if (seenDead.has(k)) continue;
    seenDead.add(k);

    const sign = scoringBoard.get([x, y]);
    if (sign === 0 || sign === null) {
      throw new RangeError(`Dead stone vertex [${x}, ${y}] is empty`);
    }
    if (sign === 1) removedDeadBlackStones++;
    else removedDeadWhiteStones++;

    scoringBoard = scoringBoard.set([x, y], 0);
  }

  let blackStonesOnBoard = 0;
  let whiteStonesOnBoard = 0;
  let blackTerritoryPoints = 0;
  let whiteTerritoryPoints = 0;
  let neutralDamePoints = 0;

  const visitedEmpty = new Set<string>();

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sign = scoringBoard.get([x, y]);
      if (sign === 1) {
        blackStonesOnBoard++;
        continue;
      }
      if (sign === -1) {
        whiteStonesOnBoard++;
        continue;
      }
      const startKey = vertexKey(x, y);
      if (visitedEmpty.has(startKey)) continue;

      const queue: Vertex[] = [[x, y]];
      visitedEmpty.add(startKey);
      let regionSize = 0;
      let touchesBlack = false;
      let touchesWhite = false;

      while (queue.length > 0) {
        const cur = queue.pop()!;
        regionSize++;
        for (const [nx, ny] of scoringBoard.getNeighbors(cur)) {
          const nSign: Sign | null = scoringBoard.get([nx, ny]);
          if (nSign === 1) {
            touchesBlack = true;
          } else if (nSign === -1) {
            touchesWhite = true;
          } else if (nSign === 0) {
            const nk = vertexKey(nx, ny);
            if (!visitedEmpty.has(nk)) {
              visitedEmpty.add(nk);
              queue.push([nx, ny]);
            }
          }
        }
      }

      if (touchesBlack && !touchesWhite) {
        blackTerritoryPoints += regionSize;
      } else if (touchesWhite && !touchesBlack) {
        whiteTerritoryPoints += regionSize;
      } else {
        neutralDamePoints += regionSize;
      }
    }
  }

  const initialBlackCount = rules.initialStones.filter((s) => s.color === 'B').length;
  const effectiveHandicapStones = Math.max(rules.handicap, initialBlackCount);
  const whiteHandicapBonusPoints =
    rules.whiteHandicapBonus === 'N' && rules.handicap >= 2 ? effectiveHandicapStones : 0;

  const blackTotal = blackStonesOnBoard + blackTerritoryPoints;
  const whiteTotal =
    whiteStonesOnBoard + whiteTerritoryPoints + rules.komi + whiteHandicapBonusPoints;

  const diff = blackTotal - whiteTotal;
  const winner = diff > 0 ? 'B' : diff < 0 ? 'W' : 'Draw';

  return {
    rules,
    blackStonesOnBoard,
    whiteStonesOnBoard,
    blackTerritoryPoints,
    whiteTerritoryPoints,
    neutralDamePoints,
    removedDeadBlackStones,
    removedDeadWhiteStones,
    komiApplied: rules.komi,
    whiteHandicapBonusPoints,
    blackTotal,
    whiteTotal,
    winner,
    margin: Math.abs(diff),
  };
}
