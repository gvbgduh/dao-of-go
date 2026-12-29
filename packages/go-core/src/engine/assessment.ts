import {
  getMoveGradeThresholdsForBoardSize,
  type AlternativeMove,
  type AssessorTier,
  type BoardSize,
  type BoardVertex,
  type EngineMode,
  type HumanSLProfile,
  type MoveQuality,
  type RulesConfig,
  type StoneColor,
  type TacticalFacts,
  type TurnAssessment,
  type UnknownAssessmentReason,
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

export const BRILLIANT_MIN_ROOT_VISITS = 40;
export const BRILLIANT_MAX_HUMAN_POLICY = 0.05;
export const BRILLIANT_MAX_SCORE_LOSS = 0.15;
export const BRILLIANT_CONTESTED_WINRATE_MIN = 0.04;
export const BRILLIANT_CONTESTED_WINRATE_MAX = 0.96;

export function getQualityThresholdsForBoardSize(boardSize: BoardSize): {
  readonly good: number;
  readonly inaccuracy: number;
  readonly mistake: number;
} {
  const t = getMoveGradeThresholdsForBoardSize(boardSize);
  return { good: t.strong, inaccuracy: t.playable, mistake: t.mistake };
}

export function getBrilliantGapThresholdForBoardSize(boardSize: BoardSize): number {
  if (boardSize === 9) return 2.5;
  if (boardSize === 13) return 3.0;
  return 3.5;
}

export function getBrilliantVisitFloors(rootVisits: number): {
  readonly topVisits: number;
  readonly runnerUpVisits: number;
} {
  const safeVisits = Number.isFinite(rootVisits) ? Math.max(0, Math.floor(rootVisits)) : 0;
  return {
    topVisits: Math.max(30, Math.min(80, Math.floor(safeVisits * 0.40))),
    runnerUpVisits: Math.max(15, Math.min(40, Math.floor(safeVisits * 0.15))),
  };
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
  readonly isPass?: boolean;
  readonly winrateBefore?: number | null;
  readonly hasDeterministicClosingPassScore?: boolean;
}

export function classifyMoveQuality(input: ClassifyMoveQualityInput): {
  readonly moveQuality: MoveQuality | null;
  readonly unknownReason: UnknownAssessmentReason | null;
} {
  if (input.engineMode === 'offline_demo') {
    return { moveQuality: null, unknownReason: 'offline_demo' };
  }

  if (
    input.visits < MIN_ASSESSMENT_VISITS ||
    input.bestMoveVisits < MIN_ASSESSMENT_VISITS ||
    (!input.hasDeterministicClosingPassScore && input.playedMoveVisits < MIN_ASSESSMENT_VISITS) ||
    input.scoreLoss === null
  ) {
    return { moveQuality: null, unknownReason: 'low_visits' };
  }

  const floors = getBrilliantVisitFloors(input.visits);
  const gapThreshold = getBrilliantGapThresholdForBoardSize(input.boardSize);
  const hasFiniteWinrate =
    typeof input.winrateBefore === 'number' && Number.isFinite(input.winrateBefore);
  const contested =
    hasFiniteWinrate &&
    input.winrateBefore! >= BRILLIANT_CONTESTED_WINRATE_MIN &&
    input.winrateBefore! <= BRILLIANT_CONTESTED_WINRATE_MAX;

  // Scale-invariant brilliant check: Human-SL only, non-pass, finite contested winrate,
  // low human prior, verified top move, decisive lead over the strongest distinct runner-up.
  if (
    input.engineMode === 'katago_human_sl' &&
    !input.isPass &&
    contested &&
    input.visits >= BRILLIANT_MIN_ROOT_VISITS &&
    input.isTopBestMove &&
    input.scoreLoss <= BRILLIANT_MAX_SCORE_LOSS &&
    input.bestMoveVisits >= floors.topVisits &&
    input.playedMoveVisits >= floors.topVisits &&
    input.secondBestVisits >= floors.runnerUpVisits &&
    input.secondBestGap !== null &&
    input.secondBestGap >= gapThreshold &&
    input.humanPolicy !== null &&
    input.humanPolicy < BRILLIANT_MAX_HUMAN_POLICY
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
  readonly dedicatedSecondBestMoveInfo?: KataGoMoveInfoRaw | null;
  readonly closingPassAgreedBlackScoreLead?: number | null;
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
    dedicatedSecondBestMoveInfo,
  } = input;

  const beforeRoot = beforeAnalysis.rootInfo;
  const afterRoot = afterAnalysis.rootInfo;
  const beforeMoveInfos = beforeAnalysis.moveInfos ?? [];

  const sortedBest = beforeMoveInfos.slice().sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  const bestMove = sortedBest[0] ?? null;

  const normalizedPlayedGtp = playedMoveGtp.trim().toUpperCase();
  const isPass = normalizedPlayedGtp === 'PASS' || playedVertex === null;
  const matchedInParent =
    sortedBest.find((m) => m.move.trim().toUpperCase() === normalizedPlayedGtp) ?? null;

  // Prefer dedicated allowMoves measurement per distinct coordinate (never sum/double-count visits).
  const pickStrongerMeasurement = (
    base: KataGoMoveInfoRaw | null,
    dedicated: KataGoMoveInfoRaw | null | undefined,
    expectedUpperGtp: string | null,
  ): KataGoMoveInfoRaw | null => {
    if (!expectedUpperGtp || !dedicated) return base;
    if (dedicated.move.trim().toUpperCase() !== expectedUpperGtp) return base;
    if (!base || dedicated.visits >= base.visits) return dedicated;
    return base;
  };

  const playedInfo = pickStrongerMeasurement(matchedInParent, dedicatedPlayedMoveInfo, normalizedPlayedGtp);
  const normalizedBestGtp = bestMove ? bestMove.move.trim().toUpperCase() : null;
  let isTopBestMove = Boolean(normalizedBestGtp && normalizedBestGtp === normalizedPlayedGtp);

  // Promote dedicated measurement for bestMove when coordinates match and parent spread visits thinly.
  let effectiveBestMove = isTopBestMove
    ? pickStrongerMeasurement(bestMove, dedicatedPlayedMoveInfo, normalizedBestGtp)
    : pickStrongerMeasurement(bestMove, dedicatedBestMoveInfo, normalizedBestGtp);
  if (isTopBestMove && dedicatedBestMoveInfo) {
    effectiveBestMove = pickStrongerMeasurement(effectiveBestMove, dedicatedBestMoveInfo, normalizedBestGtp);
  }

  const otherMoves = sortedBest.filter((m) => m.move.trim().toUpperCase() !== normalizedPlayedGtp);
  const playedScoreRaw = playedInfo
    ? convertBlackScoreLeadToPerspective(playedInfo.scoreLead, perspective)
    : null;
  const bestScoreRaw = effectiveBestMove
    ? convertBlackScoreLeadToPerspective(effectiveBestMove.scoreLead, perspective)
    : null;

  const parentVisits = beforeRoot?.visits ?? effectiveBestMove?.visits ?? 0;
  const floors = getBrilliantVisitFloors(parentVisits);
  const isCloseSecondRoot =
    !isTopBestMove &&
    bestMove !== null &&
    sortedBest[1]?.move.trim().toUpperCase() === normalizedPlayedGtp &&
    bestScoreRaw !== null &&
    playedScoreRaw !== null &&
    bestScoreRaw - playedScoreRaw <= 0.3;

  // Build strongest distinct alternative using the same stronger-measurement rule across all
  // non-played moves so promoting a verified close #2 never overlooks a stronger sibling.
  const distinctCandidates = sortedBest
    .filter((m) => m.move.trim().toUpperCase() !== normalizedPlayedGtp)
    .map((m) => {
      const upper = m.move.trim().toUpperCase();
      let promoted = pickStrongerMeasurement(m, dedicatedSecondBestMoveInfo, upper);
      if (upper === normalizedBestGtp) {
        promoted = pickStrongerMeasurement(promoted, dedicatedBestMoveInfo, upper);
      }
      return promoted!;
    });
  const strongestDistinctAlternative =
    distinctCandidates.length === 0
      ? null
      : distinctCandidates.reduce((best, curr) => {
          const bScore = convertBlackScoreLeadToPerspective(best.scoreLead, perspective);
          const cScore = convertBlackScoreLeadToPerspective(curr.scoreLead, perspective);
          return cScore > bScore ? curr : best;
        });

  // Promote a close #2 move ONLY when backed by an explicit, verified dedicated probe meeting
  // the scale-invariant top-move visit floor and strictly outscoring the prior #1.
  const verifiedCloseSecondPromotion =
    !isTopBestMove &&
    isCloseSecondRoot &&
    dedicatedPlayedMoveInfo !== null &&
    dedicatedPlayedMoveInfo !== undefined &&
    dedicatedPlayedMoveInfo.move.trim().toUpperCase() === normalizedPlayedGtp &&
    playedInfo === dedicatedPlayedMoveInfo &&
    playedInfo.visits >= floors.topVisits &&
    playedScoreRaw !== null &&
    bestScoreRaw !== null &&
    playedScoreRaw > bestScoreRaw;

  const effectiveRunnerUp = verifiedCloseSecondPromotion
    ? strongestDistinctAlternative
    : pickStrongerMeasurement(
        !isTopBestMove && effectiveBestMove && effectiveBestMove.move.trim().toUpperCase() !== normalizedPlayedGtp
          ? effectiveBestMove
          : (otherMoves[0] ?? null),
        dedicatedSecondBestMoveInfo,
        (!isTopBestMove && effectiveBestMove && effectiveBestMove.move.trim().toUpperCase() !== normalizedPlayedGtp
          ? effectiveBestMove
          : (otherMoves[0] ?? null)
        )?.move.trim().toUpperCase() ?? null,
      );

  if (verifiedCloseSecondPromotion && playedInfo) {
    isTopBestMove = true;
    effectiveBestMove = playedInfo;
  }

  const bestMoveVisits = effectiveBestMove?.visits ?? 0;
  const playedMoveVisits = playedInfo?.visits ?? 0;
  const secondBestVisits = effectiveRunnerUp?.visits ?? 0;

  const bestScorePersp = effectiveBestMove
    ? convertBlackScoreLeadToPerspective(effectiveBestMove.scoreLead, perspective)
    : null;

  const secondScorePersp = effectiveRunnerUp
    ? convertBlackScoreLeadToPerspective(effectiveRunnerUp.scoreLead, perspective)
    : null;

  const secondBestGap =
    bestScorePersp !== null && secondScorePersp !== null
      ? Math.max(0, bestScorePersp - secondScorePersp)
      : null;

  const playedScorePersp = playedInfo
    ? convertBlackScoreLeadToPerspective(playedInfo.scoreLead, perspective)
    : null;
  const closingPassAgreedScorePersp =
    isPass &&
    typeof input.closingPassAgreedBlackScoreLead === 'number' &&
    Number.isFinite(input.closingPassAgreedBlackScoreLead)
      ? convertBlackScoreLeadToPerspective(input.closingPassAgreedBlackScoreLead, perspective)
      : null;
  const effectivePlayedScorePersp =
    closingPassAgreedScorePersp !== null
      ? playedScorePersp !== null
        ? Math.max(playedScorePersp, closingPassAgreedScorePersp)
        : closingPassAgreedScorePersp
      : playedScorePersp;
  const hasDeterministicClosingPassScore =
    closingPassAgreedScorePersp !== null && bestMoveVisits >= MIN_ASSESSMENT_VISITS;

  // Require both bestMove and playedInfo visits >= MIN_ASSESSMENT_VISITS and comparable visit ratio (>= COMPARABLE_VISIT_RATIO),
  // unless deterministic dead-stone closing-pass scoring supplies the settled pass value.
  const comparableVisits =
    hasDeterministicClosingPassScore ||
    (bestMoveVisits >= MIN_ASSESSMENT_VISITS &&
      playedMoveVisits >= MIN_ASSESSMENT_VISITS &&
      playedMoveVisits >= Math.min(MIN_ASSESSMENT_VISITS, bestMoveVisits) &&
      (bestMoveVisits <= 30 ||
        playedMoveVisits >= Math.floor(bestMoveVisits * COMPARABLE_VISIT_RATIO)));

  const scoreLoss =
    comparableVisits && bestScorePersp !== null && effectivePlayedScorePersp !== null
      ? Math.max(0, Number((bestScorePersp - effectivePlayedScorePersp).toFixed(3)))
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
    isPass,
    winrateBefore,
    hasDeterministicClosingPassScore,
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
