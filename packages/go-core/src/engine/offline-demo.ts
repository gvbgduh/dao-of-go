import type {
  CandidateMove,
  HumanSLProfile,
  StoneColor,
  TacticalFacts,
  TurnAssessment,
} from '@dao-of-go/shared';
import { vertexToGtp, vertexToSgf } from '../coords.js';
import { colorToSign, GoGameSession, oppositeColor } from '../game.js';

export interface OfflineDemoMoveSelection {
  readonly chosenMove: CandidateMove;
  readonly candidates: readonly CandidateMove[];
}

function scoreHeuristicMove(
  session: GoGameSession,
  mover: StoneColor,
  x: number,
  y: number,
): { readonly score: number; readonly styleTag: string } {
  const size = session.rules.boardSize;
  const board = session.getBoard();
  const mySign = colorToSign(mover);
  const enemySign = colorToSign(oppositeColor(mover));

  // Evaluate tactical impact on a single move without mutating session.
  const sim = GoGameSession.replayFromPrefix(session.rules, session.getMoves());
  const res = sim.playVertex(mover, [x, y]);
  if (!res.ok) {
    return { score: -9999, styleTag: 'illegal' };
  }

  let score = 0;
  let styleTag = 'development';

  if (res.move.capturedCount > 0) {
    score += 45 * res.move.capturedCount;
    styleTag = 'capture';
  }
  if (res.tacticalFacts.adjacentAtariCount > 0) {
    score += 18 * res.tacticalFacts.adjacentAtariCount;
    if (styleTag === 'development') styleTag = 'atari_pressure';
  }
  if (res.tacticalFacts.isSelfAtari && res.move.capturedCount === 0) {
    score -= 35;
  }

  // Prefer saving own stones currently in atari.
  for (const neighbor of board.getNeighbors([x, y])) {
    if (board.get(neighbor) === mySign && board.getLiberties(neighbor).length === 1) {
      if (res.tacticalFacts.placedGroupLiberties >= 2) {
        score += 32;
        if (styleTag === 'development') styleTag = 'save_atari';
      }
    }
    if (board.get(neighbor) === enemySign && board.getLiberties(neighbor).length === 2) {
      score += 8;
    }
  }

  // Star-point & 3rd/4th-line territorial framing bonus; avoid 1st line early.
  const edgeX = Math.min(x, size - 1 - x);
  const edgeY = Math.min(y, size - 1 - y);
  const minEdge = Math.min(edgeX, edgeY);
  if (minEdge === 0) score -= 10;
  else if (minEdge === 2 || minEdge === 3) score += 12;
  else if (minEdge === 1) score += 2;
  else score += 6;

  // Slight preference for star points on 9x9/13x13/19x19.
  const hoshiOffset = size === 9 ? 2 : 3;
  const isCornerStar =
    (x === hoshiOffset || x === size - 1 - hoshiOffset) &&
    (y === hoshiOffset || y === size - 1 - hoshiOffset);
  if (isCornerStar) {
    score += 10;
    if (styleTag === 'development') styleTag = 'star_point';
  }

  // Deterministic tie-breaker avoiding pure top-left bias.
  const center = (size - 1) / 2;
  const distCenter = Math.abs(x - center) + Math.abs(y - center);
  score += Math.max(0, 4 - distCenter * 0.25);

  return { score, styleTag };
}

/**
 * Browser- and Node-safe zero-binary demo adapter.
 * Computes exact legal tactical facts and sets moveQuality: null (unknownReason: 'offline_demo').
 */
export class OfflineDemoEngineAdapter {
  selectCandidateShortlist(
    session: GoGameSession,
    mover: StoneColor,
    gameRevision: number,
    maxCandidates = 6,
  ): OfflineDemoMoveSelection {
    const size = session.rules.boardSize;
    const scored: Array<{
      readonly vertex: readonly [number, number];
      readonly score: number;
      readonly styleTag: string;
    }> = [];

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (session.validateVertex(mover, [x, y]) !== null) continue;
        const h = scoreHeuristicMove(session, mover, x, y);
        if (h.score > -1000) {
          scored.push({ vertex: [x, y], score: h.score, styleTag: h.styleTag });
        }
      }
    }

    scored.sort((a, b) => b.score - a.score);

    const candidates: CandidateMove[] = scored
      .slice(0, maxCandidates)
      .map((entry, idx) => {
        const tacticalFacts = session.probeMoveTacticalFacts(mover, entry.vertex);
        return {
          candidateId: `cand_${idx + 1}`,
          gtpCoord: vertexToGtp(entry.vertex, size),
          sgfCoord: vertexToSgf(entry.vertex, size),
          vertex: entry.vertex,
          isPass: false,
          gameRevision,
          humanPolicy: null,
          prior: null,
          winrate: null,
          scoreLead: null,
          pv: [],
          styleTag: entry.styleTag,
          ...(tacticalFacts ? { tacticalFacts } : {}),
        };
      });

    if (candidates.length === 0) {
      const tacticalFacts = session.probeMoveTacticalFacts(mover, null);
      const passCand: CandidateMove = {
        candidateId: 'cand_1',
        gtpCoord: 'pass',
        sgfCoord: '',
        vertex: null,
        isPass: true,
        gameRevision,
        humanPolicy: null,
        prior: null,
        winrate: null,
        scoreLead: null,
        pv: [],
        styleTag: 'pass',
        ...(tacticalFacts ? { tacticalFacts } : {}),
      };
      return { chosenMove: passCand, candidates: [passCand] };
    }

    return {
      chosenMove: candidates[0]!,
      candidates,
    };
  }

  assessMove(
    session: GoGameSession,
    perspective: StoneColor,
    humanSLProfile: HumanSLProfile,
    tacticalFacts: TacticalFacts,
  ): TurnAssessment {
    return {
      schemaVersion: 1,
      assessorTier: 'offline_demo',
      engineMode: 'offline_demo',
      humanSLProfile,
      rules: session.rules,
      komi: session.rules.komi,
      perspective,
      visits: 0,
      playedMoveVisits: 0,
      winrateBefore: null,
      winrateAfter: null,
      scoreLeadBefore: null,
      scoreLeadAfter: null,
      scoreLoss: null,
      rootScoreSwing: null,
      humanPolicy: null,
      moveQuality: null,
      unknownReason: 'offline_demo',
      topPlayerAlternatives: [],
      tacticalFacts,
    };
  }
}
