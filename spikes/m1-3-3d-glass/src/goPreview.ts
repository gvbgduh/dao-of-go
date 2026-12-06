export type BoardSize = 9 | 13 | 19;
export type StoneColor = 1 | -1; // 1 = Black, -1 = White
export type CellValue = 0 | StoneColor;
export type PresetId = 'opening-9' | 'midgame-13' | 'stress-19';
export type ThreeDAnglePreset = 'orbit' | 'side34' | 'compare65' | 'horizon' | 'front';
export type CameraPreset = ThreeDAnglePreset | 'topdown';
export type BackdropId =
  | 'starry-void'
  | 'dark-void'
  | 'nine-serenities'
  | 'jade-pavilion'
  | 'obsidian-zen';
export type MoodId = 'calm' | 'amused' | 'startled' | 'deadpan';
export type QualityTier = 'high' | 'mobile';

export const THREE_D_ANGLES: Array<{ id: ThreeDAnglePreset; label: string }> = [
  { id: 'orbit', label: 'Orbit (Hero)' },
  { id: 'compare65', label: '65° Compare' },
  { id: 'side34', label: 'Side 3/4' },
  { id: 'horizon', label: 'Low Horizon' },
  { id: 'front', label: 'Front' },
];

export interface Coord {
  col: number;
  row: number;
}

const GTP_COLS = 'ABCDEFGHJKLMNOPQRST'; // Skips 'I'

export function isBoardSize(size: number): size is BoardSize {
  return size === 9 || size === 13 || size === 19;
}

export function isBoardCoord(coord: Coord, size: number): boolean {
  return isBoardSize(size)
    && Number.isInteger(coord.col) && coord.col >= 0 && coord.col < size
    && Number.isInteger(coord.row) && coord.row >= 0 && coord.row < size;
}

export function coordToGtp(coord: Coord, size: BoardSize): string {
  if (!isBoardCoord(coord, size)) return '?';
  const letter = GTP_COLS[coord.col];
  const rowNum = size - coord.row;
  return `${letter}${rowNum}`;
}

export function getGtpColumns(size: BoardSize): string[] {
  return GTP_COLS.slice(0, size).split('');
}

export function getHoshiPoints(size: BoardSize): Coord[] {
  const coords =
    size === 9 ? [2, 4, 6] : size === 13 ? [3, 6, 9] : [3, 9, 15];
  const pts: Coord[] = [];
  for (const row of coords) {
    for (const col of coords) {
      if (size === 9 && (row === 4) !== (col === 4)) continue;
      if (size === 13 && (row === 6) !== (col === 6)) continue;
      pts.push({ col, row });
    }
  }
  return pts;
}

export function createEmptyBoard(size: BoardSize): CellValue[] {
  return new Array<CellValue>(size * size).fill(0);
}

function getNeighbors(size: number, col: number, row: number): Coord[] {
  const out: Coord[] = [];
  if (col > 0) out.push({ col: col - 1, row });
  if (col < size - 1) out.push({ col: col + 1, row });
  if (row > 0) out.push({ col, row: row - 1 });
  if (row < size - 1) out.push({ col, row: row + 1 });
  return out;
}

function collectGroup(
  board: CellValue[],
  size: number,
  startCol: number,
  startRow: number,
): { stones: number[]; liberties: number } {
  if (!isBoardCoord({ col: startCol, row: startRow }, size)) {
    return { stones: [], liberties: 0 };
  }
  const color = board[startRow * size + startCol];
  if (color !== 1 && color !== -1) return { stones: [], liberties: 0 };
  const visited = new Set<number>();
  const libertySet = new Set<number>();
  const stack: Coord[] = [{ col: startCol, row: startRow }];

  while (stack.length > 0) {
    const cur = stack.pop()!;
    const idx = cur.row * size + cur.col;
    if (visited.has(idx)) continue;
    visited.add(idx);

    for (const nb of getNeighbors(size, cur.col, cur.row)) {
      const nIdx = nb.row * size + nb.col;
      const val = board[nIdx];
      if (val === 0) {
        libertySet.add(nIdx);
      } else if (val === color && !visited.has(nIdx)) {
        stack.push(nb);
      }
    }
  }

  return { stones: Array.from(visited), liberties: libertySet.size };
}

export function tryPlaceStone(
  board: CellValue[],
  size: BoardSize,
  coord: Coord,
  color: StoneColor,
  seenPositions: readonly CellValue[][] = [],
): { ok: true; nextBoard: CellValue[]; capturedCount: number } | { ok: false; reason: string } {
  if (!isBoardCoord(coord, size)) return { ok: false, reason: 'out of bounds' };
  if (board.length !== size * size || (color !== 1 && color !== -1)) {
    return { ok: false, reason: 'invalid position' };
  }
  for (const cell of board) {
    if (cell !== 0 && cell !== 1 && cell !== -1) return { ok: false, reason: 'invalid position' };
  }

  const idx = coord.row * size + coord.col;
  if (board[idx] !== 0) {
    return { ok: false, reason: 'occupied' };
  }

  const next = board.slice();
  next[idx] = color;
  const opp: StoneColor = color === 1 ? -1 : 1;
  let capturedCount = 0;

  for (const nb of getNeighbors(size, coord.col, coord.row)) {
    const nIdx = nb.row * size + nb.col;
    if (next[nIdx] === opp) {
      const grp = collectGroup(next, size, nb.col, nb.row);
      if (grp.liberties === 0) {
        for (const sIdx of grp.stones) {
          next[sIdx] = 0;
          capturedCount++;
        }
      }
    }
  }

  const selfGrp = collectGroup(next, size, coord.col, coord.row);
  if (selfGrp.liberties === 0) {
    return { ok: false, reason: 'suicide' };
  }

  if (seenPositions.some(position => next.every((cell, index) => position[index] === cell))) {
    return { ok: false, reason: 'position repeats' };
  }
  return { ok: true, nextBoard: next, capturedCount };
}

export function buildPreset(preset: PresetId): {
  size: BoardSize;
  board: CellValue[];
  lastMove: Coord | null;
  nextTurn: StoneColor;
} {
  if (preset === 'opening-9') {
    const size: BoardSize = 9;
    let board = createEmptyBoard(size);
    const seq: Array<[number, number, StoneColor]> = [
      [4, 4, 1],
      [2, 2, -1],
      [6, 6, 1],
      [6, 2, -1],
      [2, 6, 1],
      [4, 2, -1],
      [5, 3, 1],
      [3, 5, -1],
      [5, 5, 1],
      [2, 4, -1],
    ];
    let lastMove: Coord | null = null;
    for (const [col, row, color] of seq) {
      const r = tryPlaceStone(board, size, { col, row }, color);
      if (r.ok) {
        board = r.nextBoard;
        lastMove = { col, row };
      }
    }
    return { size, board, lastMove, nextTurn: 1 };
  }

  if (preset === 'midgame-13') {
    const size: BoardSize = 13;
    let board = createEmptyBoard(size);
    const seq: Array<[number, number, StoneColor]> = [
      [3, 3, 1], [9, 9, -1], [9, 3, 1], [3, 9, -1],
      [5, 2, 1], [2, 6, -1], [3, 6, 1], [3, 7, -1],
      [4, 6, 1], [2, 7, -1], [4, 7, 1], [2, 4, -1],
      [3, 4, 1], [4, 3, -1], [4, 4, 1], [5, 3, -1],
      [6, 3, 1], [5, 4, -1], [6, 4, 1], [9, 6, -1],
      [8, 8, 1], [10, 7, -1], [8, 6, 1], [10, 9, -1],
      [7, 9, 1], [7, 10, -1], [6, 9, 1], [8, 10, -1],
      [6, 10, 1], [6, 7, -1], [7, 6, 1], [7, 7, -1],
    ];
    let lastMove: Coord | null = null;
    for (const [col, row, color] of seq) {
      const r = tryPlaceStone(board, size, { col, row }, color);
      if (r.ok) {
        board = r.nextBoard;
        lastMove = { col, row };
      }
    }
    return { size, board, lastMove, nextTurn: 1 };
  }

  // Dense 19x19 stress test (~160 realistic stones)
  const size: BoardSize = 19;
  let board = createEmptyBoard(size);
  let lastMove: Coord | null = null;
  let turn: StoneColor = 1;
  for (let pass = 0; pass < 3; pass++) {
    for (let r = 1; r < 18; r += 2) {
      for (let c = 1; c < 18; c += 2) {
        const hash = (r * 31 + c * 17 + pass * 13) % 11;
        if (hash < 4) {
          const col = (c + pass) % 19;
          const row = (r + (pass === 2 ? 1 : 0)) % 19;
          const res = tryPlaceStone(board, size, { col, row }, turn);
          if (res.ok) {
            board = res.nextBoard;
            lastMove = { col, row };
            turn = turn === 1 ? -1 : 1;
          }
        }
      }
    }
  }
  return { size, board, lastMove, nextTurn: turn };
}
