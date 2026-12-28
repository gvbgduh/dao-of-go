import type { AlternativeMove, BoardSize, MoveQuality } from './types.js';

export type MoveRecommendationTier =
  | 'optimal'
  | 'strong'
  | 'solid'
  | 'playable'
  | 'mistake'
  | 'bad'
  | 'blunder';

export type MoveVisualTier = 'brilliant' | MoveRecommendationTier;

export interface MoveGradeThresholds {
  readonly optimal: number;
  readonly strong: number;
  readonly solid: number;
  readonly playable: number;
  readonly mistake: number;
  readonly bad: number;
}

export interface GradedRecommendedMove extends AlternativeMove {
  readonly tier: MoveRecommendationTier;
  readonly scoreDrop: number;
}

export const RECOMMENDATION_COUNT_OPTIONS = [3, 5, 7, 9] as const;
export const DEFAULT_RECOMMENDATION_COUNT = 5;
export const MIN_RECOMMENDATION_COUNT = 1;
export const MAX_RECOMMENDATION_COUNT = 9;

export function normalizeRecommendationCount(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.min(
      MAX_RECOMMENDATION_COUNT,
      Math.max(MIN_RECOMMENDATION_COUNT, Math.trunc(value)),
    );
  }
  return DEFAULT_RECOMMENDATION_COUNT;
}

export const OPTIMAL_SCORE_DROP = 0.3;
const EPS = 1e-6;
const MAX_RECOMMENDED_SCORE_DROP = 1.8 + EPS;
const MAX_RECOMMENDED_WINRATE_DROP = 0.08 + EPS;

/**
 * Single source of truth for board-size point-loss cutoffs shared across
 * recommendation rings, move-quality badges, TurnAssessment, and the ⓘ legend.
 * Sub-tiers align cleanly with MoveQuality:
 *   good       -> optimal (≤0.3) | strong (0.3–strong)
 *   inaccuracy -> solid (strong–solid) | playable (solid–playable)
 *   mistake    -> mistake (playable–mistake)
 *   blunder    -> bad (mistake–bad) | blunder (>bad, or forced 9×9 self-atari)
 */
export const MOVE_GRADE_THRESHOLDS: Record<BoardSize, MoveGradeThresholds> = {
  9: {
    optimal: OPTIMAL_SCORE_DROP,
    strong: 0.8,
    solid: 1.4,
    playable: 2.0,
    mistake: 4.0,
    bad: 8.0,
  },
  13: {
    optimal: OPTIMAL_SCORE_DROP,
    strong: 1.0,
    solid: 1.7,
    playable: 2.5,
    mistake: 5.5,
    bad: 10.5,
  },
  19: {
    optimal: OPTIMAL_SCORE_DROP,
    strong: 1.2,
    solid: 2.1,
    playable: 3.0,
    mistake: 6.5,
    bad: 13.0,
  },
};

export function getMoveGradeThresholdsForBoardSize(boardSize: BoardSize): MoveGradeThresholds {
  return MOVE_GRADE_THRESHOLDS[boardSize] ?? MOVE_GRADE_THRESHOLDS[9];
}

export interface ResolveVisualTierOptions {
  readonly isSelfAtari?: boolean;
}

export function resolveMoveQualityVisualTier(
  moveQuality: MoveQuality,
  scoreLoss: number | null | undefined,
  boardSize: BoardSize,
  options?: ResolveVisualTierOptions,
): MoveVisualTier {
  if (moveQuality === 'brilliant') return 'brilliant';
  const t = getMoveGradeThresholdsForBoardSize(boardSize);
  const hasLoss = typeof scoreLoss === 'number' && Number.isFinite(scoreLoss);
  const loss = hasLoss ? Math.max(0, scoreLoss) : null;

  if (moveQuality === 'good') {
    if (loss === null) return 'optimal';
    return loss <= t.optimal + EPS ? 'optimal' : 'strong';
  }
  if (moveQuality === 'inaccuracy') {
    if (loss === null) return 'playable';
    return loss <= t.solid + EPS ? 'solid' : 'playable';
  }
  if (moveQuality === 'mistake') {
    return 'mistake';
  }
  // Forced 9x9 self-atari blunders always render as Dark Red severe blunder.
  if (boardSize === 9 && options?.isSelfAtari && loss !== null && loss > t.playable + EPS) {
    return 'blunder';
  }
  if (loss !== null && loss > t.mistake + EPS && loss <= t.bad + EPS) {
    return 'bad';
  }
  return 'blunder';
}

export function isForcedSelfAtariBlunder(
  moveQuality: MoveQuality,
  scoreLoss: number | null | undefined,
  boardSize: BoardSize,
  isSelfAtari?: boolean,
): boolean {
  if (moveQuality !== 'blunder' || boardSize !== 9 || !isSelfAtari) return false;
  if (typeof scoreLoss !== 'number' || !Number.isFinite(scoreLoss)) return false;
  const t = getMoveGradeThresholdsForBoardSize(boardSize);
  return scoreLoss > t.playable + EPS && scoreLoss <= t.bad + EPS;
}

export function formatMoveGradeRange(tier: MoveRecommendationTier, boardSize: BoardSize): string {
  const t = getMoveGradeThresholdsForBoardSize(boardSize);
  const fmt = (n: number): string => Number.isInteger(n) ? `${n}.0` : n.toFixed(1);
  switch (tier) {
    case 'optimal':
      return `≤${fmt(t.optimal)} pts`;
    case 'strong':
      return `>${fmt(t.optimal)}–${fmt(t.strong)} pts`;
    case 'solid':
      return `>${fmt(t.strong)}–${fmt(t.solid)} pts`;
    case 'playable':
      return `>${fmt(t.solid)}–${fmt(t.playable)} pts`;
    case 'mistake':
      return `>${fmt(t.playable)}–${fmt(t.mistake)} pts`;
    case 'bad':
      return `>${fmt(t.mistake)}–${fmt(t.bad)} pts`;
    case 'blunder':
      return `>${fmt(t.bad)} pts`;
  }
}

function dedupeRecommendedMoves(candidates: readonly AlternativeMove[]): readonly AlternativeMove[] {
  const deduped: AlternativeMove[] = [];
  const seen = new Set<string>();
  for (const cand of candidates) {
    const coord = cand.gtpCoord.trim().toUpperCase();
    if (!coord || coord === 'PASS' || seen.has(coord)) continue;
    seen.add(coord);
    deduped.push(coord === cand.gtpCoord ? cand : { ...cand, gtpCoord: coord });
  }
  return deduped;
}

function classifyRecommendationTier(
  scoreDrop: number,
  boardSize: BoardSize,
): MoveRecommendationTier {
  const thresholds = getMoveGradeThresholdsForBoardSize(boardSize);
  if (scoreDrop <= thresholds.optimal + EPS) return 'optimal';
  if (scoreDrop <= thresholds.strong + EPS) return 'strong';
  if (scoreDrop <= thresholds.solid + EPS) return 'solid';
  if (scoreDrop <= thresholds.playable + EPS) return 'playable';
  if (scoreDrop <= thresholds.mistake + EPS) return 'mistake';
  if (scoreDrop <= thresholds.bad + EPS) return 'bad';
  return 'blunder';
}

/**
 * Grades up to `maxCount` non-pass legal candidates against the top choice across the
 * 7-tier score-drop gradient so strong and weaker options remain distinguishable for 3/5/7/9 counts.
 */
export function gradeRecommendedMoves(
  candidates: readonly AlternativeMove[],
  boardSize: BoardSize,
  maxCount = DEFAULT_RECOMMENDATION_COUNT,
): readonly GradedRecommendedMove[] {
  if (maxCount <= 0 || candidates.length === 0) return [];
  const deduped = dedupeRecommendedMoves(candidates);
  const best = deduped[0];
  if (!best) return [];

  return deduped.slice(0, maxCount).map((cand, index) => {
    const scoreDrop = index === 0 ? 0 : Math.max(0, best.scoreLead - cand.scoreLead);
    return {
      ...cand,
      scoreDrop,
      tier: classifyRecommendationTier(scoreDrop, boardSize),
    };
  });
}

/**
 * Filters engine move candidates down to genuinely sound alternatives so
 * forcing positions do not surface 1-visit blunder/mistake fallbacks as
 * equivalent recommendations.
 */
export function filterQualityRecommendedMoves(
  candidates: readonly AlternativeMove[],
  maxCount = 3,
): readonly AlternativeMove[] {
  if (maxCount <= 0 || candidates.length === 0) return [];

  const deduped = dedupeRecommendedMoves(candidates);
  const best = deduped[0];
  if (!best) return [];

  const minVisitsForAlt = best.visits >= 20 ? 3 : 1;
  const accepted: AlternativeMove[] = [best];

  for (let i = 1; i < deduped.length && accepted.length < maxCount; i++) {
    const alt = deduped[i]!;
    const scoreDrop = best.scoreLead - alt.scoreLead;
    const winrateDrop = best.winrate - alt.winrate;
    if (
      scoreDrop <= MAX_RECOMMENDED_SCORE_DROP &&
      winrateDrop <= MAX_RECOMMENDED_WINRATE_DROP &&
      alt.visits >= minVisitsForAlt
    ) {
      accepted.push(alt);
    }
  }

  return accepted;
}
