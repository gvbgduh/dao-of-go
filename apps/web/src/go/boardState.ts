import {
  GoGameSession, gtpColumnsForSize, gtpToVertex, InvalidCoordinateError,
  isVertexInBounds, vertexToGtp,
} from '@dao-of-go/go-core';
import type {
  AiMood, BoardSize, BoardVertex, GamePhase, PlayedMove, RulesConfig, StoneColor, TurnRecord,
} from '@dao-of-go/shared';

export type BoardCoord = { readonly col: number; readonly row: number };
export type BoardStoneSign = 1 | -1;
export type BoardCellValue = 0 | BoardStoneSign;
export type VisualMoodId = 'calm' | 'amused' | 'startled' | 'deadpan';

export function coordKey({ col, row }: BoardCoord): string {
  return `${col},${row}`;
}

export function boardCoordToGtp({ col, row }: BoardCoord, size: BoardSize): string {
  return vertexToGtp([col, row], size);
}

function toCoord(vertex: BoardVertex | null): BoardCoord | null {
  return vertex && { col: vertex[0], row: vertex[1] };
}

export function gtpCoordToBoardCoord(gtp: string, size: BoardSize): BoardCoord | null {
  try {
    return toCoord(gtpToVertex(gtp, size));
  } catch (error) {
    if (error instanceof InvalidCoordinateError) return null;
    throw error;
  }
}

export const getGtpColumns = gtpColumnsForSize;

export function getHoshiPoints(size: BoardSize): readonly BoardCoord[] {
  const offset = size === 9 ? 2 : 3;
  const center = (size - 1) / 2;
  const lines = [offset, center, size - 1 - offset];
  return lines.flatMap((row) => lines
    .filter((col) => size === 19 || (row === center) === (col === center))
    .map((col) => ({ col, row })));
}

export function mapAiMoodToVisualMood(mood: AiMood | null | undefined): VisualMoodId {
  switch (mood) {
    case 'amused':
    case 'teasing':
      return 'amused';
    case 'impressed':
      return 'startled';
    case 'stern':
    case 'focused':
      return 'deadpan';
    default:
      return 'calm';
  }
}

export function deriveBoardView(input: {
  rules: RulesConfig;
  moves: readonly PlayedMove[];
  phase?: GamePhase;
  previewMoveCount?: number | null;
  optimisticMove?: { color: StoneColor; coord: BoardCoord } | null;
}) {
  const { rules, moves, phase, previewMoveCount, optimisticMove } = input;
  const isPreviewing = previewMoveCount != null;
  const prefix = isPreviewing
    ? moves.slice(0, Math.max(0, Math.min(moves.length, previewMoveCount)))
    : moves;
  const session = GoGameSession.replayFromPrefix(rules, prefix, {
    targetPhase: isPreviewing ? undefined : phase,
  });
  if (!isPreviewing && optimisticMove) {
    const { color, coord } = optimisticMove;
    session.playVertex(color, [coord.col, coord.row]);
  }
  const played = session.getMoves();
  const board: BoardCellValue[] = session.getSignMap().flat();
  return {
    board,
    size: rules.boardSize,
    lastMove: toCoord(played.at(-1)?.vertex ?? null),
    currentTurn: session.getCurrentTurn(),
    captures: session.getCaptures(),
    moveCount: played.length,
    isPreviewing,
  };
}

export function validateLocalMove(
  rules: RulesConfig, moves: readonly PlayedMove[], coord: BoardCoord,
): { ok: true; gtpCoord: string } | { ok: false; reason: string; message: string } {
  let gtpCoord: string;
  try {
    gtpCoord = boardCoordToGtp(coord, rules.boardSize);
  } catch (error) {
    if (error instanceof InvalidCoordinateError) {
      return { ok: false, reason: error.kind, message: error.message };
    }
    throw error;
  }
  // The controller checks the live phase. A disputed score can leave two trailing passes.
  const session = GoGameSession.replayFromPrefix(rules, moves, { targetPhase: 'playing' });
  const result = session.playGtp(session.getCurrentTurn(), gtpCoord);
  return result.ok ? { ok: true, gtpCoord } : result;
}

export function deadVerticesToCoordSet(vertices: readonly BoardVertex[]): ReadonlySet<string> {
  return new Set(vertices.map(([col, row]) => coordKey({ col, row })));
}

export function toggleDeadGroup(
  rules: RulesConfig, moves: readonly PlayedMove[], currentDeadVertices: readonly BoardVertex[],
  clickedCoord: BoardCoord,
): readonly BoardVertex[] {
  const vertex: [number, number] = [clickedCoord.col, clickedCoord.row];
  if (!isVertexInBounds(vertex, rules.boardSize)) return currentDeadVertices;
  const board = GoGameSession.replayFromPrefix(rules, moves, { targetPhase: 'scoring' }).getBoard();
  if (!board.get(vertex)) return currentDeadVertices;
  const chain = board.getChain(vertex);
  const chainKeys = deadVerticesToCoordSet(chain);
  const deadKeys = deadVerticesToCoordSet(currentDeadVertices);
  const unmarked = currentDeadVertices.filter(([col, row]) => !chainKeys.has(coordKey({ col, row })));
  return chain.every(([col, row]) => deadKeys.has(coordKey({ col, row })))
    ? unmarked : [...unmarked, ...chain];
}

export function extractHighlightCoords(
  turn: TurnRecord | null | undefined, size: BoardSize,
): readonly BoardCoord[] {
  return (turn?.playerAssessment?.topPlayerAlternatives ?? []).flatMap(({ gtpCoord }) => {
    const coord = gtpCoordToBoardCoord(gtpCoord, size);
    return coord ? [coord] : [];
  });
}
