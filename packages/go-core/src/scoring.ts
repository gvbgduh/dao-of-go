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

interface EmptyRegion {
  readonly points: readonly Vertex[];
  readonly border: ReadonlyMap<string, Sign>;
}

interface BoardRegionAnalysis {
  readonly regions: readonly EmptyRegion[];
  readonly chains: ReadonlyMap<string, Vertex>;
}

function inspectEmptyRegions(scoringBoard: SabakiGoBoard, taxSeki: boolean): BoardRegionAnalysis {
  const size = scoringBoard.width;
  const visitedEmpty = new Set<string>();
  const regions: EmptyRegion[] = [];
  const chains = new Map<string, Vertex>();
  const chainByPoint = new Map<string, string>();

  const borderKey = (vertex: Vertex, sign: Sign): string => {
    if (!taxSeki) return String(sign);
    const point = vertexKey(...vertex);
    const known = chainByPoint.get(point);
    if (known !== undefined) return known;
    chains.set(point, vertex);
    for (const stone of scoringBoard.getChain(vertex)) chainByPoint.set(vertexKey(...stone), point);
    return point;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sign = scoringBoard.get([x, y]);
      if (sign === 1 || sign === -1) continue;
      const startKey = vertexKey(x, y);
      if (visitedEmpty.has(startKey)) continue;

      const queue: Vertex[] = [[x, y]];
      visitedEmpty.add(startKey);
      const points: Vertex[] = [];
      const border = new Map<string, Sign>();

      while (queue.length > 0) {
        const cur = queue.pop()!;
        points.push(cur);
        for (const [nx, ny] of scoringBoard.getNeighbors(cur)) {
          const nSign: Sign | null = scoringBoard.get([nx, ny]);
          if (nSign === 1 || nSign === -1) {
            border.set(borderKey([nx, ny], nSign), nSign);
          } else if (nSign === 0) {
            const nk = vertexKey(nx, ny);
            if (!visitedEmpty.has(nk)) {
              visitedEmpty.add(nk);
              queue.push([nx, ny]);
            }
          }
        }
      }

      regions.push({ points, border });
    }
  }

  return { regions, chains };
}

function findSekiChains(
  board: SabakiGoBoard,
  regions: readonly EmptyRegion[],
  chains: ReadonlyMap<string, Vertex>,
): ReadonlySet<string> {
  const regionByPoint = new Map<string, EmptyRegion>();
  for (const region of regions) {
    for (const [x, y] of region.points) regionByPoint.set(vertexKey(x, y), region);
  }

  const liberties = new Map<string, Set<string>>();
  for (const [key, vertex] of chains) {
    liberties.set(key, new Set(board.getLiberties(vertex).map(([x, y]) => vertexKey(x, y))));
  }

  const seki = new Set<string>();
  for (const region of regions) {
    const [a, b] = [...region.border];
    if (region.border.size !== 2 || !a || !b || a[1] === b[1]) continue;
    const first = liberties.get(a[0])!;
    const second = liberties.get(b[0])!;
    const shared = [...first].filter((key) => second.has(key));

    // Recognize enclosed two-chain mutual life. Shared points must border both
    // chains directly, and each chain may have at most one private eye.
    const privateEyes = (own: Set<string>, other: Set<string>, chain: string): number => {
      const eyes = new Set<EmptyRegion>();
      for (const key of own) {
        const open = regionByPoint.get(key)!;
        if (other.has(key)) {
          if (open.border.size !== 2 || !open.border.has(a[0]) || !open.border.has(b[0]) ||
              open.points.some(([x, y]) => !own.has(vertexKey(x, y)) || !other.has(vertexKey(x, y)))) return -1;
        } else {
          if (open.border.size !== 1 || !open.border.has(chain)) return -1;
          eyes.add(open);
        }
      }
      return eyes.size;
    };
    const firstEyes = privateEyes(first, second, a[0]);
    const secondEyes = privateEyes(second, first, b[0]);
    if (
      firstEyes >= 0 &&
      secondEyes >= 0 &&
      firstEyes <= 1 &&
      secondEyes <= 1 &&
      shared.length > 0 &&
      shared.length + Math.min(firstEyes, secondEyes) >= 2
    ) {
      seki.add(a[0]);
      seki.add(b[0]);
    }
  }
  return seki;
}

/**
 * Scores a copy with agreed dead stones removed. Mixed borders are neutral.
 * Territory scoring taxes eyes in enclosed two-chain seki.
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

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sign = scoringBoard.get([x, y]);
      if (sign === 1) blackStonesOnBoard++;
      else if (sign === -1) whiteStonesOnBoard++;
    }
  }

  const taxSeki = rules.scoring === 'TERRITORY' && rules.tax === 'SEKI';
  const { regions, chains } = inspectEmptyRegions(scoringBoard, taxSeki);
  const seki = taxSeki ? findSekiChains(scoringBoard, regions, chains) : new Set<string>();
  for (const { points, border } of regions) {
    const colors = new Set(border.values());
    if (colors.size !== 1 || [...border.keys()].some((key) => seki.has(key))) {
      neutralDamePoints += points.length;
    } else if (colors.has(1)) {
      blackTerritoryPoints += points.length;
    } else {
      whiteTerritoryPoints += points.length;
    }
  }

  const initialBlackCount = rules.initialStones.filter((s) => s.color === 'B').length;
  const effectiveHandicapStones = Math.max(rules.handicap, initialBlackCount);
  const whiteHandicapBonusPoints = rules.handicap < 2 || rules.whiteHandicapBonus === '0'
    ? 0
    : effectiveHandicapStones - (rules.whiteHandicapBonus === 'N-1' ? 1 : 0);

  const territoryScoring = rules.scoring === 'TERRITORY';
  const blackCapturesApplied = board.getCaptures(1) + removedDeadWhiteStones;
  const whiteCapturesApplied = board.getCaptures(-1) + removedDeadBlackStones;
  const blackTotal = blackTerritoryPoints + (territoryScoring ? blackCapturesApplied : blackStonesOnBoard);
  const whiteTotal =
    whiteTerritoryPoints + (territoryScoring ? whiteCapturesApplied : whiteStonesOnBoard) +
    rules.komi + whiteHandicapBonusPoints;

  const diff = blackTotal - whiteTotal;
  const winner = diff > 0 ? 'B' : diff < 0 ? 'W' : 'Draw';

  return {
    ...(territoryScoring ? { scoringSystem: rules.scoring, blackCapturesApplied, whiteCapturesApplied } : {}),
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

export const scoreGame = scoreChineseArea;

export interface SettledClosingPassResult {
  readonly blackScoreLead: number;
  readonly deadStoneCount: number;
  readonly score: ChineseAreaScoreBreakdown;
}

/**
 * Scores a settled board on a closing pass only when all occupied chains and all
 * single-owner empty territory regions have unambiguous KataGo ownership (`|own| >= 0.7`)
 * and no seki tax ambiguity exists. Returns `null` for unsettled or ambiguous boards.
 */
export function evaluateSettledClosingPassScore(
  board: SabakiGoBoard,
  ownership: readonly number[],
  rules: RulesConfig,
  unambiguousThreshold = 0.7,
): SettledClosingPassResult | null {
  const size = rules.boardSize;
  if (board.width !== size || board.height !== size || ownership.length !== size * size) {
    return null;
  }
  for (const v of ownership) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  }

  const proposal = proposeDeadGroupsFromOwnership(board, ownership, 0, unambiguousThreshold);
  if (proposal.uncertainGroupCount > 0) {
    return null;
  }

  let scoringBoard = board.clone();
  for (const [dx, dy] of proposal.deadVertices) {
    const sign = scoringBoard.get([dx, dy]);
    if (sign !== 1 && sign !== -1) return null;
    scoringBoard = scoringBoard.set([dx, dy], 0);
  }

  const taxSeki = rules.scoring === 'TERRITORY' && rules.tax === 'SEKI';
  const { regions, chains } = inspectEmptyRegions(scoringBoard, taxSeki);
  for (const { points, border } of regions) {
    const colors = new Set(border.values());
    if (colors.size === 0) {
      return null;
    }
    if (colors.size !== 1) {
      continue;
    }
    const expectedSign = colors.has(1) ? 1 : -1;
    for (const [ex, ey] of points) {
      const idx = vertexToOwnershipIndex([ex, ey], size);
      const val = ownership[idx]!;
      if (val * expectedSign < unambiguousThreshold) {
        return null;
      }
    }
  }

  if (taxSeki && findSekiChains(scoringBoard, regions, chains).size > 0) {
    return null;
  }

  const score = scoreChineseArea(board, proposal.deadVertices, rules);
  return {
    blackScoreLead: score.blackTotal - score.whiteTotal,
    deadStoneCount: proposal.deadVertices.length,
    score,
  };
}
