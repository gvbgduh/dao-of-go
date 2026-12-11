import rawSgf from '@sabaki/sgf';
import type { SgfNode } from '@sabaki/sgf';
import type {
  BoardSize,
  PlayedMove,
  RulesConfig,
  RulesetPreset,
  SetupStone,
  StoneColor,
} from '@dao-of-go/shared';
import { assertValidBoardSize, sgfToVertex, vertexToSgf } from './coords.js';
import { GoGameSession } from './game.js';
import { createRulesConfig } from './rules.js';

const sgf =
  typeof (rawSgf as unknown as { readonly parse?: unknown }).parse === 'function'
    ? rawSgf
    : (rawSgf as unknown as { readonly default: typeof rawSgf }).default;

const sgfRulesetNames: Record<RulesetPreset, string> = {
  chinese: 'Chinese',
  aga: 'AGA',
  japanese: 'Japanese',
  new_zealand: 'NZ',
  tromp_taylor: 'Tromp-Taylor',
};

function parseRuleset(value: string | undefined): RulesetPreset | undefined {
  const normalized = value?.trim().toLowerCase();
  if (normalized === 'new zealand') return 'new_zealand';
  return (Object.keys(sgfRulesetNames) as RulesetPreset[])
    .find((preset) => sgfRulesetNames[preset].toLowerCase() === normalized);
}

export interface SgfExportOptions {
  readonly rules: RulesConfig;
  readonly moves: readonly PlayedMove[];
  readonly playerBlack?: string;
  readonly playerWhite?: string;
  readonly result?: string;
  readonly commentsByMoveNumber?: Readonly<Record<number, string>>;
}

export function exportGameToSgf(options: SgfExportOptions): string {
  const { rules, moves } = options;
  const rootData: Record<string, string[]> = {
    FF: ['4'],
    GM: ['1'],
    SZ: [String(rules.boardSize)],
    KM: [String(rules.komi)],
    RU: [sgfRulesetNames[rules.rulesetPreset ?? 'chinese']],
  };
  if (rules.handicap >= 2) {
    rootData.HA = [String(rules.handicap)];
  }
  rootData.GC = [`whiteHandicapBonus=${rules.whiteHandicapBonus}`];
  if (options.playerBlack) rootData.PB = [options.playerBlack];
  if (options.playerWhite) rootData.PW = [options.playerWhite];
  if (options.result) rootData.RE = [options.result];

  const abStones: string[] = [];
  const awStones: string[] = [];
  for (const stone of rules.initialStones) {
    const coord = vertexToSgf(stone.vertex, rules.boardSize);
    if (stone.color === 'B') abStones.push(coord);
    else awStones.push(coord);
  }
  if (abStones.length > 0) rootData.AB = abStones;
  if (awStones.length > 0) rootData.AW = awStones;
  if (rules.initialPlayer) rootData.PL = [rules.initialPlayer];

  const rootNode: SgfNode = { data: rootData, children: [] };
  let cursor = rootNode;

  for (const move of moves) {
    const coord = vertexToSgf(move.vertex, rules.boardSize);
    const nodeData: Record<string, string[]> = {
      [move.color]: [coord],
    };
    const comment = options.commentsByMoveNumber?.[move.moveNumber];
    if (comment) {
      nodeData.C = [comment];
    }
    const nextNode: SgfNode = { data: nodeData, children: [] };
    cursor.children.push(nextNode);
    cursor = nextNode;
  }

  return sgf.stringify([rootNode]);
}

export interface ParsedSgfGame {
  readonly rules: RulesConfig;
  readonly moves: readonly PlayedMove[];
  readonly commentsByMoveNumber: Readonly<Record<number, string>>;
}

function collectSetupStones(nodeData: Record<string, string[]>): SetupStone[] {
  const stones: SetupStone[] = [];
  for (const prop of nodeData.AB ?? []) {
    for (const [x, y] of sgf.parseCompressedVertices(prop)) {
      if (x >= 0 && y >= 0) stones.push({ color: 'B', vertex: [x, y] });
    }
  }
  for (const prop of nodeData.AW ?? []) {
    for (const [x, y] of sgf.parseCompressedVertices(prop)) {
      if (x >= 0 && y >= 0) stones.push({ color: 'W', vertex: [x, y] });
    }
  }
  return stones;
}

export function parseSgfToGame(sgfText: string): ParsedSgfGame {
  const trees = sgf.parse(sgfText);
  const root = trees[0];
  if (!root) {
    throw new Error('Empty SGF document');
  }

  const rawSize = Number(root.data.SZ?.[0] ?? 19);
  assertValidBoardSize(rawSize);
  const boardSize: BoardSize = rawSize;

  const komi = root.data.KM?.[0] !== undefined ? Number(root.data.KM[0]) : undefined;
  const handicap = root.data.HA?.[0] !== undefined ? Number(root.data.HA[0]) : 0;

  if (root.data.AE && root.data.AE.length > 0) {
    throw new Error('SGF AE setup edits are not supported in canonical move replay');
  }

  const initialStones = collectSetupStones(root.data);
  const plRaw = root.data.PL?.[0];
  let initialPlayer: StoneColor | undefined =
    plRaw === 'B' || plRaw === 'W' ? plRaw : undefined;

  // Check if root itself contains a move (e.g. (;FF[4]GM[1]SZ[9]B[aa];W[bb])).
  const rootMoveColor: StoneColor | null =
    root.data.B !== undefined ? 'B' : root.data.W !== undefined ? 'W' : null;
  if (!initialPlayer && rootMoveColor) {
    initialPlayer = rootMoveColor;
  }

  const gc = root.data.GC?.[0] ?? '';
  const whiteHandicapBonus = /\bwhiteHandicapBonus=(N-1|N|0)(?![\w-])/.exec(gc)?.[1] as
    RulesConfig['whiteHandicapBonus'] | undefined;

  const rules = createRulesConfig({
    boardSize,
    rulesetPreset: parseRuleset(root.data.RU?.[0]),
    komi: Number.isFinite(komi) ? komi : undefined,
    handicap: Number.isInteger(handicap) ? handicap : 0,
    ...(initialStones.length > 0 ? { initialStones } : {}),
    ...(initialPlayer ? { initialPlayer } : {}),
    ...(whiteHandicapBonus ? { whiteHandicapBonus } : {}),
  });

  const session = GoGameSession.create(rules);
  const commentsByMoveNumber: Record<number, string> = {};

  const applyNodeMove = (node: SgfNode, isRoot: boolean): void => {
    if (!isRoot && (node.data.AB?.length || node.data.AW?.length || node.data.AE?.length)) {
      throw new Error('Mid-tree SGF AB/AW/AE setup edits are not supported');
    }
    const color: StoneColor | null =
      node.data.B !== undefined ? 'B' : node.data.W !== undefined ? 'W' : null;
    if (color !== null) {
      const rawCoord = node.data[color]?.[0] ?? '';
      const vertex = sgfToVertex(rawCoord, boardSize);
      if (session.getPhase() === 'scoring') session.disputeScoring();
      const res = session.playVertex(color, vertex);
      if (!res.ok) {
        throw new Error(`Illegal SGF move (${color} ${rawCoord || 'pass'}): ${res.reason}`);
      }
      if (node.data.C?.[0]) {
        commentsByMoveNumber[res.move.moveNumber] = node.data.C[0];
      }
    }
  };

  if (rootMoveColor) {
    applyNodeMove(root, true);
  }

  let node: SgfNode | undefined = root.children[0];
  while (node) {
    applyNodeMove(node, false);
    node = node.children[0];
  }

  return {
    rules,
    moves: session.getMoves(),
    commentsByMoveNumber,
  };
}
