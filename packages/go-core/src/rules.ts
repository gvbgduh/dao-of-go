import type {
  BoardSize,
  BoardVertex,
  PlayedMove,
  RulesConfig,
  RulesetPreset,
  SetupStone,
  StoneColor,
} from '@dao-of-go/shared';
import { assertValidBoardSize, assertVertexInBounds, vertexToGtp } from './coords.js';
import { GoBoard } from './sabaki-board.js';

export class IncompatibleRulesWarningError extends Error {
  readonly warnings: readonly string[];

  constructor(warnings: readonly string[]) {
    super(`KataGo reported incompatible rules warnings: ${warnings.join('; ')}`);
    this.name = 'IncompatibleRulesWarningError';
    this.warnings = warnings;
  }
}

export interface CreateRulesConfigInput {
  readonly boardSize: BoardSize;
  readonly komi?: number;
  readonly handicap?: number;
  readonly initialStones?: readonly SetupStone[];
  readonly initialPlayer?: StoneColor;
  readonly whiteHandicapBonus?: RulesConfig['whiteHandicapBonus'];
  readonly rulesetPreset?: RulesetPreset;
}

export interface KataGoExplicitRules {
  readonly ko: RulesConfig['koRule'];
  readonly scoring: RulesConfig['scoring'];
  readonly suicide: RulesConfig['suicideAllowed'];
  readonly tax: RulesConfig['tax'];
  readonly hasButton: false;
  readonly friendlyPassOk: true;
  readonly whiteHandicapBonus: RulesConfig['whiteHandicapBonus'];
}

const presets = {
  chinese: { koRule: 'POSITIONAL', scoring: 'AREA', suicideAllowed: false, tax: 'NONE' },
  aga: { koRule: 'SITUATIONAL', scoring: 'AREA', suicideAllowed: false, tax: 'NONE' },
  japanese: { koRule: 'SIMPLE', scoring: 'TERRITORY', suicideAllowed: false, tax: 'SEKI' },
  new_zealand: { koRule: 'SITUATIONAL', scoring: 'AREA', suicideAllowed: true, tax: 'NONE' },
  tromp_taylor: { koRule: 'POSITIONAL', scoring: 'AREA', suicideAllowed: true, tax: 'NONE' },
} as const satisfies Record<RulesetPreset, Pick<RulesConfig, 'koRule' | 'scoring' | 'suicideAllowed' | 'tax'>>;

export function getHandicapVertices(boardSize: BoardSize, handicap: number): readonly BoardVertex[] {
  assertValidBoardSize(boardSize);
  if (!Number.isInteger(handicap) || handicap < 0 || handicap > 9) {
    throw new RangeError(`Handicap must be an integer between 0 and 9 (got ${handicap})`);
  }
  if (handicap < 2) {
    return [];
  }
  const board = GoBoard.fromDimensions(boardSize, boardSize);
  const raw = board.getHandicapPlacement(handicap);
  return raw.slice(0, handicap).map(([x, y]) => [x, y] as const);
}

export function createRulesConfig(input: CreateRulesConfigInput): RulesConfig {
  assertValidBoardSize(input.boardSize);
  const handicap = input.handicap ?? 0;
  if (!Number.isInteger(handicap) || handicap < 0 || handicap > 9) {
    throw new RangeError(`Handicap must be an integer between 0 and 9 (got ${handicap})`);
  }

  const preset = input.rulesetPreset === undefined ? 'chinese' : input.rulesetPreset;
  if (!Object.hasOwn(presets, preset)) {
    throw new RangeError(`Unknown ruleset preset "${String(preset)}"`);
  }
  const defaultKomi = preset === 'japanese' ? 6.5 : 7.5;
  const komi = input.komi ?? (handicap >= 2 && preset !== 'tromp_taylor' ? 0.5 : defaultKomi);
  // KataGo analysis engine accepts only half-integer komi within [-150, 150].
  if (
    !Number.isFinite(komi) ||
    komi < -150 ||
    komi > 150 ||
    Math.abs(komi * 2 - Math.round(komi * 2)) > 1e-9
  ) {
    throw new RangeError(`Invalid komi (must be half-integer in [-150, 150]): ${komi}`);
  }

  const initialStones: readonly SetupStone[] = input.initialStones
    ? input.initialStones.map((stone) => ({
        color: stone.color,
        vertex: assertVertexInBounds(stone.vertex, input.boardSize),
      }))
    : getHandicapVertices(input.boardSize, handicap).map((vertex) => ({
        color: 'B' as const,
        vertex,
      }));

  if (input.initialStones && handicap >= 2) {
    const blackSetupCount = initialStones.filter((s) => s.color === 'B').length;
    if (blackSetupCount !== handicap) {
      throw new RangeError(
        `Handicap ${handicap} requires ${handicap} initial Black setup stones (got ${blackSetupCount})`,
      );
    }
  }

  const seen = new Set<string>();
  for (const stone of initialStones) {
    const key = `${stone.vertex[0]},${stone.vertex[1]}`;
    if (seen.has(key)) {
      throw new RangeError(`Duplicate setup stone at [${key}]`);
    }
    seen.add(key);
  }

  const initialPlayer: StoneColor = input.initialPlayer ?? (handicap >= 2 ? 'W' : 'B');
  const defaultBonus = handicap < 2 ? '0' : preset === 'chinese' ? 'N' : preset === 'aga' ? 'N-1' : '0';
  const whiteHandicapBonus = input.whiteHandicapBonus ?? defaultBonus;

  return {
    schemaVersion: 1,
    boardSize: input.boardSize,
    initialStones: initialStones.map((s) => ({
      color: s.color,
      vertex: [s.vertex[0], s.vertex[1]] as const,
    })),
    initialPlayer,
    ...(input.rulesetPreset === undefined ? {} : { rulesetPreset: preset }),
    ...presets[preset],
    hasButton: false,
    friendlyPassOk: true,
    komi,
    handicap,
    whiteHandicapBonus,
  };
}

/**
 * Serializes RulesConfig as an explicit KataGo JSON rules object (never vague string presets).
 */
export function toKataGoRulesJson(rules: RulesConfig): KataGoExplicitRules {
  return {
    ko: rules.koRule,
    scoring: rules.scoring,
    suicide: rules.suicideAllowed,
    tax: rules.tax,
    hasButton: rules.hasButton,
    friendlyPassOk: rules.friendlyPassOk,
    whiteHandicapBonus: rules.whiteHandicapBonus,
  };
}

export function toKataGoInitialStones(rules: RulesConfig): ReadonlyArray<readonly [StoneColor, string]> {
  return rules.initialStones.map((stone) => [
    stone.color,
    vertexToGtp(stone.vertex, rules.boardSize),
  ]);
}

export function toKataGoMoves(
  moves: readonly PlayedMove[],
  boardSize: BoardSize,
): ReadonlyArray<readonly [StoneColor, string]> {
  return moves.map((move) => [
    move.color,
    vertexToGtp(move.vertex, boardSize),
  ]);
}

export function assertNoIncompatibleKataGoWarnings(warnings: unknown): void {
  if (!warnings) return;
  const list = Array.isArray(warnings)
    ? warnings.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : typeof warnings === 'string' && warnings.trim().length > 0
      ? [warnings.trim()]
      : [];
  if (list.length > 0) {
    throw new IncompatibleRulesWarningError(list);
  }
}
