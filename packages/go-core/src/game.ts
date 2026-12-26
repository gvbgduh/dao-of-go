import type {
  BoardSize,
  BoardVertex,
  GamePhase,
  MoveRejectionReason,
  PlayedMove,
  RulesConfig,
  StoneColor,
  TacticalFacts,
} from '@dao-of-go/shared';
import {
  gtpColumnsForSize,
  gtpToVertex,
  InvalidCoordinateError,
  isVertexInBounds,
  vertexToGtp,
  vertexToSgf,
} from './coords.js';
import { GoBoard, type SabakiGoBoard, type Sign, type SignMap, type Vertex } from './sabaki-board.js';

export function colorToSign(color: StoneColor): Sign {
  return color === 'B' ? 1 : -1;
}

export function oppositeColor(color: StoneColor): StoneColor {
  return color === 'B' ? 'W' : 'B';
}

export function computePositionHash(signMap: SignMap): string {
  let h1 = 0xcbf29ce484222325n;
  let h2 = 0x9e3779b97f4a7c15n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  const rows: string[] = [];

  for (let y = 0; y < signMap.length; y++) {
    const row = signMap[y] ?? [];
    let rowStr = '';
    for (let x = 0; x < row.length; x++) {
      const s = row[x] ?? 0;
      rowStr += s === 1 ? 'B' : s === -1 ? 'W' : '.';
      const v = BigInt(s + 2);
      h1 = ((h1 ^ v) * prime) & mask;
      h2 = ((h2 ^ (v + BigInt(y * 31 + x))) * 0x100000001b5n) & mask;
    }
    rows.push(rowStr);
  }
  return `${h1.toString(16).padStart(16, '0')}${h2.toString(16).padStart(16, '0')}:${rows.join('/')}`;
}

/**
 * Deterministic browser- and Node-safe hash of full rules + setup stones + move sequence.
 */
export function computeHistoryHash(rules: RulesConfig, moves: readonly PlayedMove[]): string {
  const payload = JSON.stringify({
    boardSize: rules.boardSize,
    komi: rules.komi,
    rulesetPreset: rules.rulesetPreset ?? 'chinese',
    koRule: rules.koRule,
    scoring: rules.scoring,
    suicideAllowed: rules.suicideAllowed,
    tax: rules.tax,
    hasButton: rules.hasButton,
    friendlyPassOk: rules.friendlyPassOk,
    handicap: rules.handicap,
    whiteHandicapBonus: rules.whiteHandicapBonus,
    initialPlayer: rules.initialPlayer,
    initialStones: rules.initialStones,
    moves: moves.map((m) => [m.color, m.sgfCoord]),
  });

  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const code = payload.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ (code + i), 0x85ebca6b) >>> 0;
  }
  return `${a.toString(16).padStart(8, '0')}-${b.toString(16).padStart(8, '0')}-${moves.length}`;
}

export type PlayMoveResult =
  | {
      readonly ok: true;
      readonly move: PlayedMove;
      readonly enteredScoring: boolean;
      readonly tacticalFacts: TacticalFacts;
      readonly transitionSummary: string;
    }
  | {
      readonly ok: false;
      readonly reason: MoveRejectionReason;
      readonly message: string;
    };

function cloneMove(move: PlayedMove): PlayedMove {
  return {
    ...move,
    vertex: move.vertex ? [move.vertex[0], move.vertex[1]] : null,
  };
}

function buildSetupBoard(rules: RulesConfig): SabakiGoBoard {
  let board = GoBoard.fromDimensions(rules.boardSize, rules.boardSize);
  for (const stone of rules.initialStones) {
    board = board.set([stone.vertex[0], stone.vertex[1]], colorToSign(stone.color));
  }
  return board;
}

export class GoGameSession {
  readonly rules: RulesConfig;
  private board: SabakiGoBoard;
  private moves: PlayedMove[] = [];
  private readonly pskHistory: Set<string>;
  private readonly situationalHistory: Set<string>;
  private currentTurn: StoneColor;
  private phase: GamePhase = 'playing';
  private consecutivePasses = 0;
  private passStones: { B: number; W: number } = { B: 0, W: 0 };

  private constructor(rules: RulesConfig) {
    this.rules = rules;
    this.board = buildSetupBoard(rules);
    const setupHash = computePositionHash(this.board.signMap);
    this.pskHistory = new Set([setupHash]);
    this.situationalHistory = new Set([`${rules.initialPlayer}:${setupHash}`]);
    this.currentTurn = rules.initialPlayer;
  }

  static create(rules: RulesConfig): GoGameSession {
    return new GoGameSession(rules);
  }

  static replayFromPrefix(
    rules: RulesConfig,
    moves: readonly PlayedMove[],
    options?: { readonly targetPhase?: GamePhase },
  ): GoGameSession {
    const session = new GoGameSession(rules);
    for (const move of moves) {
      const res = session.playVertex(move.color, move.vertex);
      if (!res.ok) {
        throw new Error(
          `Failed replaying move #${move.moveNumber} (${move.color} ${move.gtpCoord}): ${res.reason} — ${res.message}`,
        );
      }
      if (session.phase === 'scoring' && move.moveNumber < moves.length) {
        // Historical dispute occurred before subsequent moves; reset pass streak cleanly.
        session.disputeScoring();
      }
    }
    if (options?.targetPhase === 'playing' && session.phase === 'scoring') {
      session.disputeScoring();
    } else if (options?.targetPhase) {
      session.phase = options.targetPhase;
    }
    return session;
  }

  /**
   * Returns a defensive clone of the underlying Sabaki board so callers cannot mutate engine state.
   */
  getBoard(): SabakiGoBoard {
    return this.board.clone();
  }

  getSignMap(): SignMap {
    return this.board.signMap.map((row) => row.slice());
  }

  getMoves(): readonly PlayedMove[] {
    return this.moves.map(cloneMove);
  }

  getCurrentTurn(): StoneColor {
    return this.currentTurn;
  }

  getPhase(): GamePhase {
    return this.phase;
  }

  setPhase(phase: GamePhase): void {
    this.phase = phase;
  }

  disputeScoring(): void {
    if (this.phase !== 'scoring') {
      throw new Error(`Cannot dispute scoring in phase "${this.phase}"`);
    }
    this.phase = 'playing';
    this.consecutivePasses = 0;
  }

  getCaptures(): { readonly B: number; readonly W: number } {
    return {
      B: this.board.getCaptures(1) + this.passStones.B,
      W: this.board.getCaptures(-1) + this.passStones.W,
    };
  }

  getPassStones(): { readonly B: number; readonly W: number } {
    return {
      B: this.passStones.B,
      W: this.passStones.W,
    };
  }

  getPskHashes(): ReadonlySet<string> {
    return new Set(this.pskHistory);
  }

  getHistoryHash(): string {
    return computeHistoryHash(this.rules, this.moves);
  }

  /**
   * Checks whether placing a stone or passing is legal under the game rules.
   */
  validateVertex(color: StoneColor, vertex: BoardVertex | null): MoveRejectionReason | null {
    if (this.phase !== 'playing') {
      return 'wrong_phase';
    }
    if (color !== this.currentTurn) {
      return 'wrong_turn';
    }
    if (vertex === null) {
      return null;
    }
    if (!isVertexInBounds(vertex, this.rules.boardSize)) {
      return 'out_of_bounds';
    }
    const sign = colorToSign(color);
    const v: Vertex = [vertex[0], vertex[1]];
    const analysis = this.board.analyzeMove(sign, v);
    if (analysis.overwrite) {
      return 'occupied';
    }
    if (analysis.suicide && !this.rules.suicideAllowed) {
      return 'suicide';
    }
    // Sabaki carries the previous ko marker through a pass. Only a stone
    // placement on the immediately preceding ply can trigger simple ko.
    if (analysis.ko && !this.moves.at(-1)?.isPass) {
      return 'ko';
    }

    if (this.rules.koRule === 'SIMPLE') return null;

    const nextBoard = this.board.makeMove(sign, v, {
      preventOverwrite: true,
      preventSuicide: !this.rules.suicideAllowed,
      preventKo: false,
    });
    const nextHash = computePositionHash(nextBoard.signMap);
    const repeated = this.rules.koRule === 'POSITIONAL'
      ? this.pskHistory.has(nextHash)
      : this.situationalHistory.has(`${oppositeColor(color)}:${nextHash}`);
    if (repeated) {
      return 'superko';
    }
    return null;
  }

  playGtp(color: StoneColor, gtpCoord: string): PlayMoveResult {
    if (this.phase !== 'playing') {
      return { ok: false, reason: 'wrong_phase', message: `Game is in ${this.phase} phase` };
    }
    if (color !== this.currentTurn) {
      return {
        ok: false,
        reason: 'wrong_turn',
        message: `Expected ${this.currentTurn} to play, received ${color}`,
      };
    }

    let vertex: BoardVertex | null;
    try {
      vertex = gtpToVertex(gtpCoord, this.rules.boardSize);
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof InvalidCoordinateError ? err.kind : 'invalid_coord',
        message: err instanceof Error ? err.message : 'Invalid coordinate',
      };
    }
    return this.playVertex(color, vertex);
  }

  playVertex(color: StoneColor, vertex: BoardVertex | null): PlayMoveResult {
    const rejection = this.validateVertex(color, vertex);
    if (rejection !== null) {
      return {
        ok: false,
        reason: rejection,
        message: `Illegal move (${rejection})`,
      };
    }

    const prevSign = colorToSign(color);
    const prevBoard = this.board;
    const prevCaptures = prevBoard.getCaptures(prevSign);
    let nextBoard: SabakiGoBoard;
    let isKoCapture = false;

    if (vertex === null) {
      nextBoard = prevBoard.makeMove(prevSign, [-1, -1], {
        preventOverwrite: true,
        preventSuicide: !this.rules.suicideAllowed,
        preventKo: false,
      });
      this.consecutivePasses += 1;
      if (this.rules.rulesetPreset === 'aga') {
        this.passStones[oppositeColor(color)] += 1;
      }
    } else {
      const v: Vertex = [vertex[0], vertex[1]];
      nextBoard = prevBoard.makeMove(prevSign, v, {
        preventOverwrite: true,
        preventSuicide: !this.rules.suicideAllowed,
        preventKo: false,
      });
      const nextHash = computePositionHash(nextBoard.signMap);
      // Positional Superko excludes PASS.
      this.pskHistory.add(nextHash);
      this.situationalHistory.add(`${oppositeColor(color)}:${nextHash}`);
      this.consecutivePasses = 0;
    }

    const capturedCount = Math.max(0, nextBoard.getCaptures(prevSign) - prevCaptures);
    if (capturedCount === 1 && vertex !== null) {
      const libs = nextBoard.getLiberties([vertex[0], vertex[1]]);
      const chain = nextBoard.getChain([vertex[0], vertex[1]]);
      isKoCapture = chain.length === 1 && libs.length === 1;
    }

    const boardBefore = this.board;
    const prevMove = this.moves.at(-1) ?? null;
    this.board = nextBoard;
    const gtpCoord = vertexToGtp(vertex, this.rules.boardSize);
    const sgfCoord = vertexToSgf(vertex, this.rules.boardSize);
    const move: PlayedMove = {
      moveNumber: this.moves.length + 1,
      color,
      vertex: vertex ? [vertex[0], vertex[1]] : null,
      sgfCoord,
      gtpCoord,
      isPass: vertex === null,
      capturedCount,
    };
    this.moves.push(move);
    this.currentTurn = oppositeColor(color);

    const enteredScoring =
      this.consecutivePasses >= 2 &&
      (this.rules.rulesetPreset !== 'aga' || color === 'W');
    if (enteredScoring) {
      this.phase = 'scoring';
    }

    const tacticalFacts = this.computeTacticalFacts(move, isKoCapture, boardBefore, prevMove);
    const transitionSummary = move.isPass
      ? `T${move.moveNumber}: ${color} PASS${enteredScoring ? ` (${this.consecutivePasses} consecutive passes -> scoring)` : ''}`
      : `T${move.moveNumber}: ${color} ${gtpCoord}${capturedCount > 0 ? ` (captured ${capturedCount})` : ''}`;

    return {
      ok: true,
      move: cloneMove(move),
      enteredScoring,
      tacticalFacts,
      transitionSummary,
    };
  }

  undoMoves(count: number): GoGameSession {
    if (!Number.isInteger(count) || count < 0 || count > this.moves.length) {
      throw new RangeError(`Cannot undo ${count} moves out of ${this.moves.length}`);
    }
    const kept = this.moves.slice(0, this.moves.length - count);
    return GoGameSession.replayFromPrefix(this.rules, kept, { targetPhase: 'playing' });
  }

  probeMoveTacticalFacts(color: StoneColor, vertex: BoardVertex | null): TacticalFacts | null {
    if (this.validateVertex(color, vertex) !== null) {
      return null;
    }
    if (vertex === null) {
      return this.computeTacticalFactsOnBoard(this.board, color, null, 0, false);
    }
    const sign = colorToSign(color);
    const v: Vertex = [vertex[0], vertex[1]];
    const prevCaptures = this.board.getCaptures(sign);
    const nextBoard = this.board.makeMove(sign, v, {
      preventOverwrite: true,
      preventSuicide: !this.rules.suicideAllowed,
      preventKo: false,
    });
    const capturedCount = Math.max(0, nextBoard.getCaptures(sign) - prevCaptures);
    let isKoCapture = false;
    if (capturedCount === 1) {
      const libs = nextBoard.getLiberties(v);
      const chain = nextBoard.getChain(v);
      isKoCapture = chain.length === 1 && libs.length === 1;
    }
    return this.computeTacticalFactsOnBoard(
      nextBoard,
      color,
      v,
      capturedCount,
      isKoCapture,
      this.board,
      this.moves.at(-1) ?? null,
    );
  }

  private computeTacticalFacts(
    move: PlayedMove,
    isKoCapture: boolean,
    boardBefore?: SabakiGoBoard,
    prevMove?: PlayedMove | null,
  ): TacticalFacts {
    return this.computeTacticalFactsOnBoard(
      this.board,
      move.color,
      move.vertex ? [move.vertex[0], move.vertex[1]] : null,
      move.capturedCount,
      isKoCapture,
      boardBefore,
      prevMove,
    );
  }

  private computeTacticalFactsOnBoard(
    board: SabakiGoBoard,
    color: StoneColor,
    vertex: Vertex | null,
    capturedCount: number,
    isKoCapture: boolean,
    boardBefore?: SabakiGoBoard,
    prevMove?: PlayedMove | null,
  ): TacticalFacts {
    if (vertex === null) {
      return {
        capturedStones: 0,
        placedGroupLiberties: 0,
        isSelfAtari: false,
        adjacentAtariCount: 0,
        isKoCapture: false,
        summary: `${color} passed`,
      };
    }

    const placedLibs = board.get(vertex) === 0 ? 0 : board.getLiberties(vertex).length;
    const isSelfAtari = placedLibs === 1;

    const enemySign = colorToSign(oppositeColor(color));
    const visitedChains = new Set<string>();
    let adjacentAtariCount = 0;
    for (const neighbor of board.getNeighbors(vertex)) {
      if (board.get(neighbor) === enemySign) {
        const chain = board.getChain(neighbor);
        const key = chain.map(([cx, cy]) => `${cx},${cy}`).sort().join(';');
        if (!visitedChains.has(key)) {
          visitedChains.add(key);
          if (board.getLiberties(neighbor).length === 1) {
            adjacentAtariCount++;
          }
        }
      }
    }

    const parts: string[] = [];
    parts.push(`${placedLibs} ${placedLibs === 1 ? 'liberty' : 'liberties'}`);
    if (capturedCount > 0) parts.push(`captured ${capturedCount}`);
    if (capturedCount === 1) {
      const mySign = colorToSign(color);
      const size = this.rules.boardSize;
      const [vx, vy] = vertex;
      const ortho: ReadonlyArray<readonly [number, number]> = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dy] of ortho) {
        const ex = vx + dx;
        const ey = vy + dy;
        if (ex <= 0 || ex >= size - 1 || ey <= 0 || ey >= size - 1) continue;
        if (board.get([ex, ey]) !== 0) continue;
        if (ortho.every(([ndx, ndy]) => board.get([ex + ndx, ey + ndy]) === mySign)) {
          parts.push('ponnuki');
          break;
        }
      }
    }
    if (isSelfAtari) parts.push('self-atari');
    if (adjacentAtariCount > 0) parts.push(`puts ${adjacentAtariCount} enemy group(s) in atari`);
    if (isKoCapture) parts.push('ko capture');
    if (
      capturedCount >= 2 &&
      boardBefore &&
      prevMove !== null &&
      prevMove !== undefined &&
      prevMove.vertex !== null &&
      prevMove.color === oppositeColor(color) &&
      prevMove.capturedCount === 1
    ) {
      const pv: Vertex = [prevMove.vertex[0], prevMove.vertex[1]];
      if (boardBefore.get(pv) === colorToSign(prevMove.color) && board.get(pv) === 0) {
        const prevLibs = boardBefore.getLiberties(pv);
        if (prevLibs.length === 1 && prevLibs[0]![0] === vertex[0] && prevLibs[0]![1] === vertex[1]) {
          parts.push('snapback');
        }
      }
    }

    return {
      capturedStones: capturedCount,
      placedGroupLiberties: placedLibs,
      isSelfAtari,
      adjacentAtariCount,
      isKoCapture,
      summary: parts.join(', '),
    };
  }

  summarizeBoardGroups(
    maxGroupsPerColor = 16,
    options?: { readonly includeLibertyCoords?: boolean },
  ): string {
    const includeLibertyCoords = options?.includeLibertyCoords ?? true;
    const size: BoardSize = this.rules.boardSize;
    const caps = this.getCaptures();
    let koCoord: string | null = null;
    if (this.phase === 'playing' && this.moves.length > 0) {
      const lastMove = this.moves[this.moves.length - 1]!;
      if (lastMove.vertex !== null && lastMove.capturedCount === 1) {
        const [lx, ly] = lastMove.vertex;
        const dirs: ReadonlyArray<readonly [number, number]> = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ];
        for (const [dx, dy] of dirs) {
          const nx = lx + dx;
          const ny = ly + dy;
          if (!isVertexInBounds([nx, ny], size)) continue;
          if (this.board.get([nx, ny]) !== 0) continue;
          if (this.validateVertex(this.currentTurn, [nx, ny]) === 'ko') {
            koCoord = vertexToGtp([nx, ny], size);
            break;
          }
        }
      }
    }
    const koBanner = koCoord
      ? includeLibertyCoords
        ? ` | Active ko ban for ${this.currentTurn}: ${koCoord}`
        : ` | Active ko ban in effect for ${this.currentTurn}`
      : '';
    const header = `Captures: Black ${caps.B}, White ${caps.W}${koBanner}`;

    const visited = new Set<string>();
    const chains: Record<
      StoneColor,
      Array<{
        readonly stones: string[];
        readonly count: number;
        readonly liberties: number;
        readonly libertyCoords: string[];
      }>
    > = {
      B: [],
      W: [],
    };
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const sign = this.board.get([x, y]);
        if (sign !== 1 && sign !== -1) continue;
        const startKey = `${x},${y}`;
        if (visited.has(startKey)) continue;
        const chain = this.board.getChain([x, y]);
        for (const [cx, cy] of chain) {
          visited.add(`${cx},${cy}`);
        }
        const libVertices = this.board.getLiberties([x, y]);
        const libertyCoords = includeLibertyCoords
          ? libVertices.map(([lx, ly]) => vertexToGtp([lx, ly], size)).sort()
          : [];
        const color: StoneColor = sign === 1 ? 'B' : 'W';
        const coords = chain.map(([cx, cy]) => vertexToGtp([cx, cy], size));
        chains[color].push({
          stones: coords,
          count: chain.length,
          liberties: libVertices.length,
          libertyCoords,
        });
      }
    }
    const formatColor = (color: StoneColor, label: string): string[] => {
      const list = chains[color].sort(
        (a, b) => a.liberties - b.liberties || b.count - a.count || (a.stones[0] ?? '').localeCompare(b.stones[0] ?? ''),
      );
      if (list.length === 0) return [`${label} chains: (none)`];
      const shown = list.slice(0, Math.max(1, maxGroupsPerColor));
      const lines = [`${label} chains:`];
      for (const c of shown) {
        const coordList = c.stones.length > 6
          ? `${c.stones.slice(0, 6).join(', ')} +${c.stones.length - 6} more`
          : c.stones.join(', ');
        const libCoordsNote =
          includeLibertyCoords && c.liberties >= 1 && c.liberties <= 3
            ? ` (at ${c.libertyCoords.join(', ')})`
            : '';
        const atari = c.liberties === 1 ? ' [ATARI]' : '';
        lines.push(
          `- ${c.count} ${c.count === 1 ? 'stone' : 'stones'} (${coordList}): ${c.liberties} ${c.liberties === 1 ? 'liberty' : 'liberties'}${libCoordsNote}${atari}`,
        );
      }
      if (list.length > shown.length) {
        lines.push(`- (+${list.length - shown.length} more chain(s))`);
      }
      return lines;
    };
    return [header, ...formatColor('B', 'Black'), ...formatColor('W', 'White')].join('\n');
  }

  renderAsciiBoard(): string {
    const size: BoardSize = this.rules.boardSize;
    const cols = gtpColumnsForSize(size).join(' ');
    const lastVertex = this.moves.length > 0 ? this.moves[this.moves.length - 1]?.vertex ?? null : null;
    const rows: string[] = [`   ${cols}`];
    for (let y = 0; y < size; y++) {
      const rowNum = String(size - y).padStart(2, ' ');
      const cells: string[] = [];
      for (let x = 0; x < size; x++) {
        const sign = this.board.get([x, y]);
        const isLast = lastVertex !== null && lastVertex[0] === x && lastVertex[1] === y;
        if (sign === 1) cells.push(isLast ? '#' : 'X');
        else if (sign === -1) cells.push(isLast ? '0' : 'O');
        else cells.push('.');
      }
      rows.push(`${rowNum} ${cells.join(' ')} ${rowNum}`);
    }
    rows.push(`   ${cols}`);
    return rows.join('\n');
  }
}
