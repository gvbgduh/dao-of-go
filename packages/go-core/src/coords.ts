import type {
  BoardSize,
  BoardVertex,
  GtpCoord,
  OwnershipIndex,
  PolicyIndex,
  SgfCoord,
} from '@dao-of-go/shared';

const GTP_COLUMNS = 'ABCDEFGHJKLMNOPQRST'; // 19 columns, skipping 'I'
const SGF_LETTERS = 'abcdefghijklmnopqrs'; // 19 letters 'a'..'s', including 'i'
const STRICT_GTP_PATTERN = /^[A-Z](?:[1-9]|1[0-9])$/;

export class InvalidCoordinateError extends Error {
  readonly kind: 'invalid_coord' | 'out_of_bounds';

  constructor(message: string, kind: 'invalid_coord' | 'out_of_bounds' = 'invalid_coord') {
    super(message);
    this.name = 'InvalidCoordinateError';
    this.kind = kind;
  }
}

export function assertValidBoardSize(boardSize: number): asserts boardSize is BoardSize {
  if (boardSize !== 9 && boardSize !== 13 && boardSize !== 19) {
    throw new InvalidCoordinateError(`Unsupported board size: ${String(boardSize)}`, 'out_of_bounds');
  }
}

export function isVertexInBounds(vertex: BoardVertex, boardSize: BoardSize): boolean {
  const [x, y] = vertex;
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    x < boardSize &&
    y >= 0 &&
    y < boardSize
  );
}

export function assertVertexInBounds(vertex: BoardVertex, boardSize: BoardSize): BoardVertex {
  assertValidBoardSize(boardSize);
  if (!isVertexInBounds(vertex, boardSize)) {
    throw new InvalidCoordinateError(
      `Vertex [${vertex[0]}, ${vertex[1]}] out of bounds for ${boardSize}x${boardSize}`,
      'out_of_bounds',
    );
  }
  return [vertex[0], vertex[1]];
}

/**
 * Converts a top-left BoardVertex [x, y] (or null for pass) to canonical SgfCoord.
 * Pass is encoded canonically as empty string `""` per SGF FF[4].
 */
export function vertexToSgf(vertex: BoardVertex | null, boardSize: BoardSize): SgfCoord {
  assertValidBoardSize(boardSize);
  if (vertex === null) {
    return '' as SgfCoord;
  }
  const [x, y] = assertVertexInBounds(vertex, boardSize);
  return `${SGF_LETTERS[x]}${SGF_LETTERS[y]}` as SgfCoord;
}

/**
 * Parses an SGF coordinate (`""` or legacy `"tt"` on `<= 19` for pass; `"aa"`..`"ss"` for stone).
 */
export function sgfToVertex(coord: string, boardSize: BoardSize): BoardVertex | null {
  assertValidBoardSize(boardSize);
  if (coord === '') {
    return null;
  }
  if (coord === 'tt' && boardSize <= 19) {
    return null;
  }
  if (coord.length !== 2) {
    throw new InvalidCoordinateError(`Invalid SGF coordinate: ${coord}`, 'invalid_coord');
  }
  const x = SGF_LETTERS.indexOf(coord[0] ?? '');
  const y = SGF_LETTERS.indexOf(coord[1] ?? '');
  if (x < 0 || y < 0) {
    throw new InvalidCoordinateError(`Invalid SGF coordinate: ${coord}`, 'invalid_coord');
  }
  if (x >= boardSize || y >= boardSize) {
    throw new InvalidCoordinateError(
      `SGF coordinate "${coord}" out of bounds for ${boardSize}x${boardSize}`,
      'out_of_bounds',
    );
  }
  return [x, y];
}

/**
 * Converts a top-left BoardVertex [x, y] (or null for pass) to GTP coordinate (`A1..T19` skipping `I`).
 */
export function vertexToGtp(vertex: BoardVertex | null, boardSize: BoardSize): GtpCoord {
  assertValidBoardSize(boardSize);
  if (vertex === null) {
    return 'pass' as GtpCoord;
  }
  const [x, y] = assertVertexInBounds(vertex, boardSize);
  const col = GTP_COLUMNS[x];
  const row = boardSize - y;
  return `${col}${row}` as GtpCoord;
}

/**
 * Parses a strict GTP coordinate (`"pass"`/`"PASS"` or `"A1..T19"` skipping `'I'`).
 * Rejects malformed inputs like `"A+1"`, `"A 1"`, and `"A01"`.
 */
export function gtpToVertex(coord: string, boardSize: BoardSize): BoardVertex | null {
  assertValidBoardSize(boardSize);
  const trimmed = coord.trim().toUpperCase();
  if (trimmed === 'PASS') {
    return null;
  }
  if (!STRICT_GTP_PATTERN.test(trimmed)) {
    throw new InvalidCoordinateError(`Invalid GTP coordinate: ${coord}`, 'invalid_coord');
  }
  const colChar = trimmed[0] ?? '';
  if (colChar === 'I') {
    throw new InvalidCoordinateError(`GTP coordinate cannot use letter I: ${coord}`, 'invalid_coord');
  }
  const x = GTP_COLUMNS.indexOf(colChar);
  const rowNum = Number(trimmed.slice(1));
  if (x < 0 || x >= boardSize || rowNum < 1 || rowNum > boardSize) {
    throw new InvalidCoordinateError(
      `GTP coordinate "${coord}" out of bounds for ${boardSize}x${boardSize}`,
      'out_of_bounds',
    );
  }
  const y = boardSize - rowNum;
  return [x, y];
}

/**
 * Row-major ownership index (`y * boardSize + x`) matching KataGo `ownership[]`.
 */
export function vertexToOwnershipIndex(vertex: BoardVertex, boardSize: BoardSize): OwnershipIndex {
  const [x, y] = assertVertexInBounds(vertex, boardSize);
  return (y * boardSize + x) as OwnershipIndex;
}

export function ownershipIndexToVertex(index: number, boardSize: BoardSize): BoardVertex {
  assertValidBoardSize(boardSize);
  if (!Number.isInteger(index) || index < 0 || index >= boardSize * boardSize) {
    throw new InvalidCoordinateError(
      `Ownership index ${index} out of bounds for ${boardSize}x${boardSize}`,
      'out_of_bounds',
    );
  }
  const x = index % boardSize;
  const y = Math.floor(index / boardSize);
  return [x, y];
}

/**
 * Policy index matching KataGo `policy[]` / `humanPolicy[]`, where `size * size` is the explicit pass slot.
 */
export function vertexToPolicyIndex(vertex: BoardVertex | null, boardSize: BoardSize): PolicyIndex {
  assertValidBoardSize(boardSize);
  if (vertex === null) {
    return (boardSize * boardSize) as PolicyIndex;
  }
  const [x, y] = assertVertexInBounds(vertex, boardSize);
  return (y * boardSize + x) as PolicyIndex;
}

export function policyIndexToVertex(index: number, boardSize: BoardSize): BoardVertex | null {
  assertValidBoardSize(boardSize);
  if (!Number.isInteger(index) || index < 0 || index > boardSize * boardSize) {
    throw new InvalidCoordinateError(
      `Policy index ${index} out of bounds for ${boardSize}x${boardSize}`,
      'out_of_bounds',
    );
  }
  if (index === boardSize * boardSize) {
    return null;
  }
  const x = index % boardSize;
  const y = Math.floor(index / boardSize);
  return [x, y];
}

export function gtpToSgf(coord: string, boardSize: BoardSize): SgfCoord {
  return vertexToSgf(gtpToVertex(coord, boardSize), boardSize);
}

export function sgfToGtp(coord: string, boardSize: BoardSize): GtpCoord {
  return vertexToGtp(sgfToVertex(coord, boardSize), boardSize);
}

export function gtpColumnsForSize(boardSize: BoardSize): readonly string[] {
  assertValidBoardSize(boardSize);
  return GTP_COLUMNS.slice(0, boardSize).split('');
}
