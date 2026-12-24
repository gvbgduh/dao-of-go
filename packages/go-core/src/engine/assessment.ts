import type {
  AlternativeMove,
  AssessorTier,
  BoardSize,
  BoardVertex,
  EngineMode,
  HumanSLProfile,
  MoveQuality,
  RulesConfig,
  StoneColor,
  TacticalFacts,
  TurnAssessment,
  UnknownAssessmentReason,
} from '@dao-of-go/shared';
import { vertexToPolicyIndex } from '../coords.js';

export interface KataGoMoveInfoRaw {
  readonly move: string;
  readonly visits: number;
  readonly winrate: number;
  readonly scoreLead: number;
  readonly prior?: number;
  readonly order?: number;
  readonly pv?: readonly string[];
}

export interface KataGoRootInfoRaw {
  readonly visits?: number;
  readonly winrate: number;
  readonly scoreLead: number;
}

export interface KataGoAnalysisResultRaw {
  readonly id?: string;
  readonly turnNumber?: number;
  readonly isDuringSearch?: boolean;
  readonly noResults?: boolean;
  readonly warning?: string;
  readonly warnings?: readonly string[];
  readonly rootInfo?: KataGoRootInfoRaw;
  readonly moveInfos?: readonly KataGoMoveInfoRaw[];
  readonly policy?: readonly number[];
  readonly humanPolicy?: readonly number[];
  readonly ownership?: readonly number[];
}

export function convertBlackWinrateToPerspective(
  blackWinrate: number,
  perspective: StoneColor,
): number {
  const clamped = Math.min(1, Math.max(0, blackWinrate));
  return perspective === 'B' ? clamped : 1 - clamped;
}

export function convertBlackScoreLeadToPerspective(
  blackScoreLead: number,
  perspective: StoneColor,
): number {
  return perspective === 'B' ? blackScoreLead : -blackScoreLead;
}

/**
 * Extracts policy probability for a move without ever coercing missing/negative/`-1` entries to 0.
 */
export function extractPolicyForMove(
  policyArray: readonly number[] | undefined,
  vertex: BoardVertex | null,
  boardSize: BoardSize,
): number | null {
  if (!policyArray) return null;
  const idx = vertexToPolicyIndex(vertex, boardSize);
  const val = policyArray[idx];
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
    return null;
  }
  return val;
}

export function getQualityThresholdsForBoardSize(boardSize: BoardSize): {
  readonly good: number;
  readonly inaccuracy: number;
  readonly mistake: number;
} {
  if (boardSize === 9) {
    return { good: 0.8, inaccuracy: 2.0, mistake: 4.0 };
  }
  if (boardSize === 13) {
    return { good: 1.0, inaccuracy: 2.5, mistake: 5.5 };
  }
  return { good: 1.2, inaccuracy: 3.0, mistake: 6.5 };
}

export interface ClassifyMoveQualityInput {
  readonly boardSize: BoardSize;
  readonly engineMode: EngineMode;
  readonly visits: number;
  readonly bestMoveVisits: number;
  readonly playedMoveVisits: number;
  readonly scoreLoss: number | null;
  readonly secondBestGap: number | null;
  readonly secondBestVisits: number;
  readonly isTopBestMove: boolean;
  readonly humanPolicy: number | null;
  readonly isSelfAtari?: boolean;
}

export function classifyMoveQuality(input: ClassifyMoveQualityInput): {
  readonly moveQuality: MoveQuality | null;
  readonly unknownReason: UnknownAssessmentReason | null;
} {
  if (input.engineMode === 'offline_demo') {
    return { moveQuality: null, unknownReason: 'offline_demo' };
  }

  if (
    input.visits < 15 ||
    input.bestMoveVisits < 15 ||
    input.playedMoveVisits < 15 ||
    input.scoreLoss === null
  ) {
    return { moveQuality: null, unknownReason: 'low_visits' };
  }

  // Require visits on both top move and runner-up >= 15 (with comparable top-move confidence) for brilliant.
  if (
    input.isTopBestMove &&
    input.scoreLoss <= 0 &&
    input.bestMoveVisits >= 100 &&
    input.playedMoveVisits >= 100 &&
    input.secondBestVisits >= 15 &&
    input.secondBestGap !== null &&
    input.secondBestGap >= 2.5 &&
    input.humanPolicy !== null &&
    input.humanPolicy < 0.05
  ) {
    return { moveQuality: 'brilliant', unknownReason: null };
  }

  const t = getQualityThresholdsForBoardSize(input.boardSize);
  const loss = Math.max(0, input.scoreLoss);

  if (input.boardSize === 9 && input.isSelfAtari && loss > t.inaccuracy) {
    return { moveQuality: 'blunder', unknownReason: null };
  }

  if (loss <= t.good) return { moveQuality: 'good', unknownReason: null };
  if (loss <= t.inaccuracy) return { moveQuality: 'inaccuracy', unknownReason: null };
  if (loss <= t.mistake) return { moveQuality: 'mistake', unknownReason: null };
  return { moveQuality: 'blunder', unknownReason: null };
}

export interface BuildTurnAssessmentInput {
  readonly rules: RulesConfig;
  readonly engineMode: EngineMode;
  readonly assessorTier: AssessorTier;
  readonly humanSLProfile: HumanSLProfile;
  readonly perspective: StoneColor;
  readonly playedMoveGtp: string;
  readonly playedVertex: BoardVertex | null;
  readonly tacticalFacts: TacticalFacts;
  readonly beforeAnalysis: KataGoAnalysisResultRaw;
  readonly afterAnalysis: KataGoAnalysisResultRaw;
  readonly dedicatedPlayedMoveInfo?: KataGoMoveInfoRaw | null;
  readonly dedicatedBestMoveInfo?: KataGoMoveInfoRaw | null;
}

function toAlternatives(
  moveInfos: readonly KataGoMoveInfoRaw[] | undefined,
  perspective: StoneColor,
  limit = 4,
): readonly AlternativeMove[] {
  if (!moveInfos || moveInfos.length === 0) return [];
  const sorted = moveInfos.slice().sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  return sorted.slice(0, limit).map((m) => ({
    gtpCoord: m.move,
    winrate: convertBlackWinrateToPerspective(m.winrate, perspective),
    scoreLead: convertBlackScoreLeadToPerspective(m.scoreLead, perspective),
    visits: m.visits,
    pv: m.pv ? m.pv.slice(0, 8) : [],
  }));
}

export const MIN_ASSESSMENT_VISITS = 15;
export const COMPARABLE_VISIT_RATIO = 0.25;

/**
 * Constructs calibrated TurnAssessment v1 from Black-perspective KataGo parent & child analyses.
 * Grades moves strictly from measured moveInfos (parent bestMove vs measured playedMove under
 * comparable visits), tracks rootScoreSwing separately, preserves humanPolicy: number | null,
 * and omits raw 361-float ownership arrays.
 */
export function buildTurnAssessment(input: BuildTurnAssessmentInput): TurnAssessment {
  const {
    rules,
    engineMode,
    assessorTier,
    humanSLProfile,
    perspective,
    playedMoveGtp,
    playedVertex,
    tacticalFacts,
    beforeAnalysis,
    afterAnalysis,
    dedicatedPlayedMoveInfo,
    dedicatedBestMoveInfo,
  } = input;

  const beforeRoot = beforeAnalysis.rootInfo;
  const afterRoot = afterAnalysis.rootInfo;
  const beforeMoveInfos = beforeAnalysis.moveInfos ?? [];

  const sortedBest = beforeMoveInfos.slice().sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  const bestMove = sortedBest[0] ?? null;
  const secondMove = sortedBest[1] ?? null;

  const normalizedPlayedGtp = playedMoveGtp.trim().toUpperCase();
  const matchedInParent =
    sortedBest.find((m) => m.move.trim().toUpperCase() === normalizedPlayedGtp) ?? null;

  // Prefer dedicated allowMoves measurement only when it matches the played coordinate and meets or beats parent visits.
  const playedInfo =
    dedicatedPlayedMoveInfo &&
    dedicatedPlayedMoveInfo.move.trim().toUpperCase() === normalizedPlayedGtp &&
    (!matchedInParent || dedicatedPlayedMoveInfo.visits >= matchedInParent.visits)
      ? dedicatedPlayedMoveInfo
      : matchedInParent;

  const normalizedBestGtp = bestMove ? bestMove.move.trim().toUpperCase() : null;
  const isTopBestMove = Boolean(
    normalizedBestGtp && normalizedBestGtp === normalizedPlayedGtp,
  );

  // Promote dedicated measurement for bestMove when coordinates match and parent spread visits thinly.
  const effectiveBestMove =
    isTopBestMove &&
    dedicatedPlayedMoveInfo &&
    dedicatedPlayedMoveInfo.move.trim().toUpperCase() === normalizedBestGtp &&
    (!bestMove || dedicatedPlayedMoveInfo.visits >= bestMove.visits)
      ? dedicatedPlayedMoveInfo
      : dedicatedBestMoveInfo &&
          normalizedBestGtp &&
          dedicatedBestMoveInfo.move.trim().toUpperCase() === normalizedBestGtp &&
          (!bestMove || dedicatedBestMoveInfo.visits >= bestMove.visits)
        ? dedicatedBestMoveInfo
        : bestMove;

  const bestMoveVisits = effectiveBestMove?.visits ?? 0;
  const playedMoveVisits = playedInfo?.visits ?? 0;
  const secondBestVisits = secondMove?.visits ?? 0;

  const bestScorePersp = effectiveBestMove
    ? convertBlackScoreLeadToPerspective(effectiveBestMove.scoreLead, perspective)
    : null;

  const secondScorePersp = secondMove
    ? convertBlackScoreLeadToPerspective(secondMove.scoreLead, perspective)
    : null;

  const secondBestGap =
    bestScorePersp !== null && secondScorePersp !== null
      ? Math.max(0, bestScorePersp - secondScorePersp)
      : null;

  const playedScorePersp = playedInfo
    ? convertBlackScoreLeadToPerspective(playedInfo.scoreLead, perspective)
    : null;

  // Require both bestMove and playedInfo visits >= MIN_ASSESSMENT_VISITS and comparable visit ratio (>= COMPARABLE_VISIT_RATIO).
  const comparableVisits =
    bestMoveVisits >= MIN_ASSESSMENT_VISITS &&
    playedMoveVisits >= MIN_ASSESSMENT_VISITS &&
    playedMoveVisits >= Math.min(MIN_ASSESSMENT_VISITS, bestMoveVisits) &&
    (bestMoveVisits <= 30 || playedMoveVisits >= Math.floor(bestMoveVisits * COMPARABLE_VISIT_RATIO));

  const scoreLoss =
    comparableVisits && bestScorePersp !== null && playedScorePersp !== null
      ? Math.max(0, Number((bestScorePersp - playedScorePersp).toFixed(3)))
      : null;

  const winrateBefore = beforeRoot
    ? convertBlackWinrateToPerspective(beforeRoot.winrate, perspective)
    : null;
  const scoreLeadBefore = beforeRoot
    ? convertBlackScoreLeadToPerspective(beforeRoot.scoreLead, perspective)
    : null;

  const winrateAfter = afterRoot
    ? convertBlackWinrateToPerspective(afterRoot.winrate, perspective)
    : null;
  const scoreLeadAfter = afterRoot
    ? convertBlackScoreLeadToPerspective(afterRoot.scoreLead, perspective)
    : null;

  const rootScoreSwing =
    scoreLeadBefore !== null && scoreLeadAfter !== null
      ? Number((scoreLeadAfter - scoreLeadBefore).toFixed(3))
      : null;

  const parentVisits = beforeRoot?.visits ?? bestMoveVisits;
  const humanPolicy = extractPolicyForMove(
    beforeAnalysis.humanPolicy,
    playedVertex,
    rules.boardSize,
  );

  const quality = classifyMoveQuality({
    boardSize: rules.boardSize,
    engineMode,
    visits: parentVisits,
    bestMoveVisits,
    playedMoveVisits,
    scoreLoss,
    secondBestGap,
    secondBestVisits,
    isTopBestMove,
    humanPolicy,
    isSelfAtari: tacticalFacts.isSelfAtari,
  });

  return {
    schemaVersion: 1,
    assessorTier,
    engineMode,
    humanSLProfile,
    rules,
    komi: rules.komi,
    perspective,
    visits: parentVisits,
    playedMoveVisits,
    winrateBefore,
    winrateAfter,
    scoreLeadBefore,
    scoreLeadAfter,
    scoreLoss,
    rootScoreSwing,
    humanPolicy,
    moveQuality: quality.moveQuality,
    unknownReason: quality.unknownReason,
    topPlayerAlternatives: toAlternatives(beforeMoveInfos, perspective, 4),
    tacticalFacts,
  };
}
