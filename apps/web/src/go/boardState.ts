import {
  GoGameSession, gtpColumnsForSize, gtpToVertex, InvalidCoordinateError,
  isVertexInBounds, vertexToGtp,
} from '@dao-of-go/go-core';
import {
  DEFAULT_RECOMMENDATION_COUNT,
  gradeRecommendedMoves,
  normalizeRecommendationCount,
  type AiMood, type AlternativeMove, type BanterEntry, type BoardSize, type BoardVertex, type GamePhase,
  type PlayedMove, type RulesConfig, type StoneColor, type TurnRecord,
} from '@dao-of-go/shared';
import type { BoardHighlightPoint } from '../components/board/boardTypes';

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

/**
 * Holds back the AI's reply stone from board display until Stage 2 LLM narration
 * finishes so the stone and its explanation appear together.
 */
export function getVisibleMovesForDisplay(
  moves: readonly PlayedMove[],
  turns: readonly TurnRecord[],
): readonly PlayedMove[] {
  const lastTurn = turns.at(-1);
  if (lastTurn && lastTurn.phase === 'narration_pending' && lastTurn.aiMoveNumber !== null) {
    return moves.slice(0, Math.max(0, Math.min(lastTurn.playerMoveNumber, moves.length)));
  }
  return moves;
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
  turn: TurnRecord | null | undefined,
  size: BoardSize,
  maxCount = DEFAULT_RECOMMENDATION_COUNT,
): readonly BoardHighlightPoint[] {
  const alts = turn?.playerAssessment?.topPlayerAlternatives ?? [];
  const validAlts: AlternativeMove[] = [];
  const coordByGtp = new Map<string, BoardCoord>();
  for (const alt of alts) {
    const gtp = alt.gtpCoord.trim().toUpperCase();
    const coord = gtpCoordToBoardCoord(gtp, size);
    if (!coord) continue;
    if (!coordByGtp.has(gtp)) {
      coordByGtp.set(gtp, coord);
      validAlts.push({ ...alt, gtpCoord: gtp });
    }
  }
  if (validAlts.length === 0) return [];
  return gradeRecommendedMoves(validAlts, size, normalizeRecommendationCount(maxCount))
    .flatMap((m) => {
      const coord = coordByGtp.get(m.gtpCoord);
      return coord ? [{ ...coord, tier: m.tier }] : [];
    });
}

export function isPassRecommended(turn: TurnRecord | null | undefined): boolean {
  return Boolean(
    turn?.recommendedNextMoves?.some((m) => m.gtpCoord.trim().toUpperCase() === 'PASS'),
  );
}

/**
 * Extracts up to `maxCount` (default 5; presets 3/5/7/9) legal intersections for the next
 * player's move on the post-AI board, graded across all 7 score-drop tiers.
 */
export function extractRecommendedNextMoves(
  turn: TurnRecord | null | undefined,
  rules: RulesConfig,
  moves: readonly PlayedMove[],
  maxCount = DEFAULT_RECOMMENDATION_COUNT,
): readonly BoardHighlightPoint[] {
  if (!turn) return [];
  const limit = normalizeRecommendationCount(maxCount);
  const size = rules.boardSize;
  const board = GoGameSession.replayFromPrefix(rules, moves, { targetPhase: 'playing' }).getBoard();
  const seen = new Set<string>();
  const coords: BoardHighlightPoint[] = [];

  const tryPushGtp = (gtp: string | undefined) => {
    if (!gtp || gtp.toLowerCase() === 'pass') return;
    const coord = gtpCoordToBoardCoord(gtp, size);
    if (!coord) return;
    if (board.get([coord.col, coord.row]) !== 0) return;
    const key = coordKey(coord);
    if (seen.has(key)) return;
    if (!validateLocalMove(rules, moves, coord).ok) return;
    seen.add(key);
    coords.push({ ...coord, tier: coords.length === 0 ? 'optimal' : 'solid' });
  };

  if (turn.recommendedNextMoves && turn.recommendedNextMoves.length > 0) {
    const legalAlts: Array<{ readonly alt: AlternativeMove; readonly coord: BoardCoord }> = [];
    for (const alt of turn.recommendedNextMoves) {
      const gtp = alt.gtpCoord.trim().toUpperCase();
      if (!gtp || gtp === 'PASS') continue;
      const coord = gtpCoordToBoardCoord(gtp, size);
      if (!coord) continue;
      if (board.get([coord.col, coord.row]) !== 0) continue;
      const key = coordKey(coord);
      if (seen.has(key)) continue;
      if (!validateLocalMove(rules, moves, coord).ok) continue;
      seen.add(key);
      legalAlts.push({ alt: { ...alt, gtpCoord: gtp }, coord });
    }
    const graded = gradeRecommendedMoves(legalAlts.map((x) => x.alt), size, limit);
    const coordByGtp = new Map(legalAlts.map((x) => [x.alt.gtpCoord, x.coord] as const));
    for (const m of graded) {
      const coord = coordByGtp.get(m.gtpCoord);
      if (coord) coords.push({ ...coord, tier: m.tier });
    }
    return coords;
  }

  for (const cand of turn.candidateShortlist) {
    if (!turn.aiMoveGtp) break;
    let nextGtp: string | undefined;
    if (cand.gtpCoord === turn.aiMoveGtp) {
      nextGtp = cand.pv[1] ?? (cand.pv[0] !== turn.aiMoveGtp ? cand.pv[0] : undefined);
    } else if (cand.pv[0] === turn.aiMoveGtp) {
      nextGtp = cand.pv[1];
    }
    tryPushGtp(nextGtp);
    if (coords.length >= limit) break;
  }

  return coords;
}

export function computeBoardTacticalOverlays(
  rules: RulesConfig,
  moves: readonly PlayedMove[],
  focusCoord: BoardCoord | null,
  optimisticMove?: { readonly color: StoneColor; readonly coord: BoardCoord } | null,
): { readonly atariCoords: readonly BoardCoord[]; readonly libertyCoords: readonly BoardCoord[] } {
  const session = GoGameSession.replayFromPrefix(rules, moves);
  if (optimisticMove) {
    session.playVertex(optimisticMove.color, [optimisticMove.coord.col, optimisticMove.coord.row]);
  }
  const board = session.getBoard();
  const focus: [number, number] | null = focusCoord && [focusCoord.col, focusCoord.row];
  const focusedStones = new Set<string>();
  const focusOccupied = focus !== null && isVertexInBounds(focus, rules.boardSize) && Boolean(board.get(focus));
  if (focus && isVertexInBounds(focus, rules.boardSize)) {
    for (const [col, row] of focusOccupied ? [focus] : board.getNeighbors(focus)) {
      focusedStones.add(coordKey({ col, row }));
    }
  }

  const visited = new Set<string>();
  const atariCoords: BoardCoord[] = [];
  const liberties = new Map<string, BoardCoord>();
  for (let row = 0; row < rules.boardSize; row++) {
    for (let col = 0; col < rules.boardSize; col++) {
      if (visited.has(coordKey({ col, row })) || !board.get([col, row])) continue;
      const chain = board.getChain([col, row]).map(([col, row]) => ({ col, row }));
      const chainLiberties = board.getLiberties([col, row]);
      for (const stone of chain) visited.add(coordKey(stone));
      const inAtari = chainLiberties.length === 1;
      if (inAtari) atariCoords.push(...chain);
      const showLiberties = focus === null ? inAtari
        : (focusOccupied || chainLiberties.length <= 2) && chain.some(stone => focusedStones.has(coordKey(stone)));
      if (showLiberties) {
        for (const [col, row] of chainLiberties) liberties.set(coordKey({ col, row }), { col, row });
      }
    }
  }
  return { atariCoords, libertyCoords: [...liberties.values()] };
}

export function recommendCodexLessonId(input: {
  readonly phase: GamePhase;
  readonly latestTurn?: TurnRecord | null;
  readonly atariCount: number;
}): { readonly lessonId: string; readonly label: string } {
  const assessment = input.latestTurn?.playerAssessment;
  if (input.phase === 'scoring') return { lessonId: 'area-scoring', label: 'Scoring Guide' };
  if (assessment?.tacticalFacts.isKoCapture) return { lessonId: 'ko-rule', label: 'Ko Rule' };
  const summaryLower = assessment?.tacticalFacts?.summary?.toLowerCase() ?? '';
  const aiSummaryLower = input.latestTurn?.aiAssessment?.tacticalFacts?.summary?.toLowerCase() ?? '';
  if (summaryLower.includes('snapback') || aiSummaryLower.includes('snapback')) {
    return { lessonId: 'snapback-throw-in', label: 'Throw-In Snapback' };
  }
  if (assessment?.tacticalFacts.isSelfAtari || input.atariCount > 0) {
    return { lessonId: 'save-atari-stone', label: 'Escaping Atari' };
  }
  if (summaryLower.includes('ponnuki')) {
    return { lessonId: 'ponnuki-diamond', label: 'Ponnuki Diamond' };
  }
  if (summaryLower.includes('kosumi')) {
    return { lessonId: 'kosumi-diagonal', label: 'Kosumi Diagonal' };
  }
  if (assessment?.moveQuality === 'blunder' || assessment?.moveQuality === 'mistake') {
    return { lessonId: 'two-eyes-life', label: 'Two Eyes & Shape' };
  }
  return { lessonId: 'capture-opener', label: 'Codex Basics' };
}

export function computeToastDurationMs(message: string): number {
  return Math.min(24000, Math.max(12000, 10000 + message.length * 45));
}

export function countUnreadAiMessages(
  entries: readonly Pick<BanterEntry, 'entryId' | 'speakerRole'>[],
  lastReadEntryId: string | null,
): number {
  if (lastReadEntryId === null) return 0;
  const aiEntries = entries.filter((entry) => entry.speakerRole === 'ai');
  if (lastReadEntryId === '') return aiEntries.length;
  const idx = aiEntries.findIndex((entry) => entry.entryId === lastReadEntryId);
  if (idx === -1) return 0;
  return aiEntries.length - 1 - idx;
}
