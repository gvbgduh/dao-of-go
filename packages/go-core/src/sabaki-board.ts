import RawGoBoard from '@sabaki/go-board';

export type Sign = 0 | -1 | 1;
export type SignMap = Sign[][];
export type Vertex = [number, number];

export interface SabakiGoBoard {
  readonly signMap: SignMap;
  readonly height: number;
  readonly width: number;
  get(vertex: Vertex): Sign | null;
  set(vertex: Vertex, sign: Sign): SabakiGoBoard;
  has(vertex: Vertex): boolean;
  clear(): SabakiGoBoard;
  makeMove(
    sign: Sign,
    vertex: Vertex,
    options?: {
      readonly preventSuicide?: boolean;
      readonly preventOverwrite?: boolean;
      readonly preventKo?: boolean;
    },
  ): SabakiGoBoard;
  analyzeMove(
    sign: Sign,
    vertex: Vertex,
  ): {
    readonly pass: boolean;
    readonly overwrite: boolean;
    readonly capturing: boolean;
    readonly suicide: boolean;
    readonly ko: boolean;
  };
  getCaptures(sign: Sign): number;
  setCaptures(sign: Sign, mutator: number | ((prevCaptures: number) => number)): SabakiGoBoard;
  getNeighbors(vertex: Vertex): Vertex[];
  getChain(vertex: Vertex): Vertex[];
  getLiberties(vertex: Vertex): Vertex[];
  clone(): SabakiGoBoard;
  getHandicapPlacement(count: number): Vertex[];
}

export interface SabakiGoBoardConstructor {
  new (signMap?: SignMap): SabakiGoBoard;
  fromDimensions(width: number, height?: number): SabakiGoBoard;
}

const resolved =
  typeof RawGoBoard === 'function'
    ? RawGoBoard
    : (RawGoBoard as unknown as { readonly default: unknown }).default;

export const GoBoard = resolved as unknown as SabakiGoBoardConstructor;
