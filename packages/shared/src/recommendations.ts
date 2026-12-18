import type { AlternativeMove, BoardSize } from './types.js';

export type MoveRecommendationTier =
  | 'optimal'
  | 'strong'
  | 'solid'
  | 'playable'
  | 'mistake'
  | 'bad'
  | 'blunder';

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

const OPTIMAL_SCORE_DROP = 0.3 + 1e-6;
const MAX_RECOMMENDED_SCORE_DROP = 1.8 + 1e-6;
const MAX_RECOMMENDED_WINRATE_DROP = 0.08 + 1e-6;

const RECOMMENDATION_GRADE_THRESHOLDS: Record<
  BoardSize,
  {
    readonly strong: number;
    readonly solid: number;
    readonly playable: number;
    readonly mistake: number;
    readonly bad: number;
  }
> = {
  9: {
    strong: 0.8 + 1e-6,
    solid: 1.5 + 1e-6,
    playable: 2.5 + 1e-6,
    mistake: 4.5 + 1e-6,
    bad: 8.0 + 1e-6,
  },
  13: {
    strong: 1.0 + 1e-6,
    solid: 1.8 + 1e-6,
    playable: 3.0 + 1e-6,
    mistake: 6.0 + 1e-6,
    bad: 10.5 + 1e-6,
  },
  19: {
    strong: 1.2 + 1e-6,
    solid: 2.2 + 1e-6,
    playable: 3.8 + 1e-6,
    mistake: 7.5 + 1e-6,
    bad: 13.0 + 1e-6,
  },
};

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
  const thresholds = RECOMMENDATION_GRADE_THRESHOLDS[boardSize] ?? RECOMMENDATION_GRADE_THRESHOLDS[9];
  if (scoreDrop <= OPTIMAL_SCORE_DROP) return 'optimal';
  if (scoreDrop <= thresholds.strong) return 'strong';
  if (scoreDrop <= thresholds.solid) return 'solid';
  if (scoreDrop <= thresholds.playable) return 'playable';
  if (scoreDrop <= thresholds.mistake) return 'mistake';
  if (scoreDrop <= thresholds.bad) return 'bad';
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
