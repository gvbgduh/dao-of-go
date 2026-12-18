import type { AlternativeMove } from './types.js';

const MAX_RECOMMENDED_SCORE_DROP = 1.8 + 1e-6;
const MAX_RECOMMENDED_WINRATE_DROP = 0.08 + 1e-6;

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

  const deduped: AlternativeMove[] = [];
  const seen = new Set<string>();
  for (const cand of candidates) {
    const coord = cand.gtpCoord.trim().toUpperCase();
    if (!coord || coord === 'PASS' || seen.has(coord)) continue;
    seen.add(coord);
    deduped.push(coord === cand.gtpCoord ? cand : { ...cand, gtpCoord: coord });
  }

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
