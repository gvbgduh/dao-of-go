import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RECOMMENDATION_COUNT,
  filterQualityRecommendedMoves,
  formatDrivingModelLabel,
  formatMoveGradeRange,
  getCoreOpponents,
  getDefaultMentor,
  getMoveGradeThresholdsForBoardSize,
  gradeRecommendedMoves,
  isForcedSelfAtariBlunder,
  MOVE_GRADE_THRESHOLDS,
  normalizeRecommendationCount,
  parseRosterCatalog,
  projectPublicRosterSummary,
  RECOMMENDATION_COUNT_OPTIONS,
  resolveMoveQualityVisualTier,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROSTER_PATH = path.resolve(__dirname, '../../../fellow-daoists/roster.v1.json');

describe('@dao-of-go/shared', () => {
  it('validates fellow-daoists roster and preserves spoiler-free default projection', async () => {
    const raw = JSON.parse(await fs.readFile(ROSTER_PATH, 'utf8')) as unknown;
    const catalog = parseRosterCatalog(raw);
    expect(catalog.mentors.length).toBe(5);
    expect(getCoreOpponents(catalog).length).toBe(12);
    expect(getDefaultMentor(catalog).id).toBe('mentor-seventh-peak-master');

    const safeSummary = projectPublicRosterSummary(catalog);
    assert.equal(
      safeSummary.mentors.every((m) => m.hasReminiscenceAvailable === false),
      true,
    );
  });

  it('filters out low-visit or mistake-level recommended move alternatives', () => {
    // Single forcing move: 1-visit fallbacks with big score drop should be excluded.
    const forcing = filterQualityRecommendedMoves([
      { gtpCoord: 'F5', winrate: 0.72, scoreLead: 7.7, visits: 55, pv: ['F5', 'F6'] },
      { gtpCoord: 'E7', winrate: 0.12, scoreLead: -24.1, visits: 1, pv: ['E7'] },
      { gtpCoord: 'C5', winrate: 0.14, scoreLead: -23.6, visits: 1, pv: ['C5'] },
    ]);
    expect(forcing.map((m) => m.gtpCoord)).toEqual(['F5']);

    // Turn 27 case: #3 H1 is 2.3 pts behind #1 B8 and must be dropped while keeping #1 and #2.
    const twoGood = filterQualityRecommendedMoves([
      { gtpCoord: 'B8', winrate: 0.99, scoreLead: 72.8, visits: 15, pv: ['B8'] },
      { gtpCoord: 'B7', winrate: 0.99, scoreLead: 72.3, visits: 14, pv: ['B7'] },
      { gtpCoord: 'H1', winrate: 0.98, scoreLead: 70.5, visits: 8, pv: ['H1'] },
    ]);
    expect(twoGood.map((m) => m.gtpCoord)).toEqual(['B8', 'B7']);

    // Three genuinely close, well-searched alternatives are preserved (deduplicating PASS/dups).
    const threeClose = filterQualityRecommendedMoves([
      { gtpCoord: 'PASS', winrate: 0.9, scoreLead: 50, visits: 10, pv: [] },
      { gtpCoord: 'c4', winrate: 0.95, scoreLead: 44.0, visits: 27, pv: ['C4'] },
      { gtpCoord: 'C4', winrate: 0.95, scoreLead: 44.0, visits: 27, pv: ['C4'] },
      { gtpCoord: 'B6', winrate: 0.94, scoreLead: 43.1, visits: 11, pv: ['B6'] },
      { gtpCoord: 'G2', winrate: 0.94, scoreLead: 43.2, visits: 11, pv: ['G2'] },
    ]);
    expect(threeClose.map((m) => m.gtpCoord)).toEqual(['C4', 'B6', 'G2']);
  });

  it('grades up to 5 candidates by default (and supports 3/5/7/9) across all 7 gradient tiers per board size', () => {
    expect(DEFAULT_RECOMMENDATION_COUNT).toBe(5);
    expect(RECOMMENDATION_COUNT_OPTIONS).toEqual([3, 5, 7, 9]);
    expect(normalizeRecommendationCount(undefined)).toBe(5);
    expect(normalizeRecommendationCount(Number.NaN)).toBe(5);
    expect(normalizeRecommendationCount(0)).toBe(1);
    expect(normalizeRecommendationCount(15)).toBe(9);
    expect(normalizeRecommendationCount(7)).toBe(7);

    const nineCandidates = [
      { gtpCoord: 'PASS', winrate: 0.9, scoreLead: 10, visits: 10, pv: [] },
      { gtpCoord: 'D4', winrate: 0.72, scoreLead: 10.0, visits: 80, pv: ['D4'] }, // 0.0 -> optimal
      { gtpCoord: 'F5', winrate: 0.70, scoreLead: 9.3, visits: 50, pv: ['F5'] },  // 0.7 -> strong (<=0.8)
      { gtpCoord: 'C6', winrate: 0.67, scoreLead: 8.6, visits: 35, pv: ['C6'] },  // 1.4 -> solid (<=1.5)
      { gtpCoord: 'G3', winrate: 0.63, scoreLead: 7.7, visits: 22, pv: ['G3'] },  // 2.3 -> playable (<=2.5)
      { gtpCoord: 'E2', winrate: 0.54, scoreLead: 6.0, visits: 12, pv: ['E2'] },  // 4.0 -> mistake (<=4.5)
      { gtpCoord: 'H1', winrate: 0.40, scoreLead: 3.0, visits: 4, pv: ['H1'] },   // 7.0 -> bad (<=8.0)
      { gtpCoord: 'B2', winrate: 0.20, scoreLead: 0.5, visits: 2, pv: ['B2'] },   // 9.5 -> blunder (>8.0)
      { gtpCoord: 'A9', winrate: 0.12, scoreLead: -3.0, visits: 1, pv: ['A9'] },  // 13.0 -> blunder
      { gtpCoord: 'J9', winrate: 0.10, scoreLead: -4.0, visits: 1, pv: ['J9'] },  // 14.0 -> blunder
    ];

    // Default count is 5 (aligned with unified MOVE_GRADE_THRESHOLDS for 9x9).
    expect(MOVE_GRADE_THRESHOLDS[9]).toEqual({
      optimal: 0.3,
      strong: 0.8,
      solid: 1.4,
      playable: 2.0,
      mistake: 4.0,
      bad: 8.0,
    });
    expect(getMoveGradeThresholdsForBoardSize(13)).toEqual(MOVE_GRADE_THRESHOLDS[13]);
    expect(gradeRecommendedMoves(nineCandidates, 9).map((m) => [m.gtpCoord, m.tier])).toEqual([
      ['D4', 'optimal'],
      ['F5', 'strong'],
      ['C6', 'solid'],    // 1.4 <= 1.4
      ['G3', 'mistake'],  // 2.3 > 2.0
      ['E2', 'mistake'],  // 4.0 <= 4.0
    ]);

    // Presets 3, 7, and 9 cap cleanly while grading all 7 gradient tiers.
    expect(gradeRecommendedMoves(nineCandidates, 9, 3).map((m) => m.gtpCoord)).toEqual(['D4', 'F5', 'C6']);
    expect(gradeRecommendedMoves(nineCandidates, 9, 7).map((m) => [m.gtpCoord, m.tier])).toEqual([
      ['D4', 'optimal'],
      ['F5', 'strong'],
      ['C6', 'solid'],
      ['G3', 'mistake'],
      ['E2', 'mistake'],
      ['H1', 'bad'],
      ['B2', 'blunder'],
    ]);
    expect(gradeRecommendedMoves(nineCandidates, 9, 9)).toHaveLength(9);

    // 13x13 and 19x19 thresholds widen appropriately.
    const nineteenByNineteen = gradeRecommendedMoves(
      [
        { gtpCoord: 'Q16', winrate: 0.55, scoreLead: 2.0, visits: 60, pv: ['Q16'] }, // 0.0 -> optimal
        { gtpCoord: 'D16', winrate: 0.53, scoreLead: 0.9, visits: 40, pv: ['D16'] }, // 1.1 -> strong (<=1.2)
        { gtpCoord: 'Q4', winrate: 0.50, scoreLead: 0.0, visits: 25, pv: ['Q4'] },   // 2.0 -> solid (<=2.1)
        { gtpCoord: 'D4', winrate: 0.46, scoreLead: -0.9, visits: 12, pv: ['D4'] },  // 2.9 -> playable (<=3.0)
        { gtpCoord: 'C4', winrate: 0.39, scoreLead: -4.2, visits: 5, pv: ['C4'] },   // 6.2 -> mistake (<=6.5)
        { gtpCoord: 'B2', winrate: 0.29, scoreLead: -10.5, visits: 2, pv: ['B2'] },  // 12.5 -> bad (<=13.0)
        { gtpCoord: 'A1', winrate: 0.10, scoreLead: -12.0, visits: 1, pv: ['A1'] },  // 14.0 -> blunder (>13.0)
      ],
      19,
      7,
    );
    expect(nineteenByNineteen.map((m) => [m.gtpCoord, m.tier])).toEqual([
      ['Q16', 'optimal'],
      ['D16', 'strong'],
      ['Q4', 'solid'],
      ['D4', 'playable'],
      ['C4', 'mistake'],
      ['B2', 'bad'],
      ['A1', 'blunder'],
    ]);

    const thirteenByThirteen = gradeRecommendedMoves(
      [
        { gtpCoord: 'D10', winrate: 0.58, scoreLead: 3.0, visits: 40, pv: [] },
        { gtpCoord: 'd10', winrate: 0.58, scoreLead: 3.0, visits: 40, pv: [] }, // deduped
        { gtpCoord: 'K10', winrate: 0.57, scoreLead: 2.7, visits: 30, pv: [] }, // 0.3 -> optimal
        { gtpCoord: 'D4', winrate: 0.45, scoreLead: -6.5, visits: 4, pv: [] },  // 9.5 -> bad (<=10.5)
        { gtpCoord: 'J3', winrate: 0.35, scoreLead: -8.0, visits: 2, pv: [] },  // 11.0 -> blunder (>10.5)
      ],
      13,
      7,
    );
    expect(thirteenByThirteen.map((m) => [m.gtpCoord, m.tier])).toEqual([
      ['D10', 'optimal'],
      ['K10', 'optimal'],
      ['D4', 'bad'],
      ['J3', 'blunder'],
    ]);

    // Unified visual-tier mapping and legend range formatting.
    expect(resolveMoveQualityVisualTier('brilliant', 0, 9)).toBe('brilliant');
    expect(resolveMoveQualityVisualTier('good', 0.2, 9)).toBe('optimal');
    expect(resolveMoveQualityVisualTier('good', 0.6, 9)).toBe('strong');
    expect(resolveMoveQualityVisualTier('good', null, 9)).toBe('optimal');
    expect(resolveMoveQualityVisualTier('inaccuracy', 1.2, 9)).toBe('solid');
    expect(resolveMoveQualityVisualTier('inaccuracy', 1.8, 9)).toBe('playable');
    expect(resolveMoveQualityVisualTier('mistake', 3.2, 9)).toBe('mistake');
    expect(resolveMoveQualityVisualTier('blunder', 5.5, 9)).toBe('bad');
    expect(resolveMoveQualityVisualTier('blunder', 5.5, 9, { isSelfAtari: true })).toBe('blunder');
    expect(resolveMoveQualityVisualTier('blunder', 9.0, 9)).toBe('blunder');
    expect(resolveMoveQualityVisualTier('blunder', 2.4, 9, { isSelfAtari: true })).toBe('blunder'); // forced self-atari blunder
    expect(isForcedSelfAtariBlunder('blunder', 5.5, 9, true)).toBe(true);
    expect(isForcedSelfAtariBlunder('blunder', 5.5, 9, false)).toBe(false);
    expect(isForcedSelfAtariBlunder('blunder', 9.0, 9, true)).toBe(false);
    expect(isForcedSelfAtariBlunder('blunder', 5.5, 19, true)).toBe(false);
    expect(formatMoveGradeRange('optimal', 9)).toBe('≤0.3 pts');
    expect(formatMoveGradeRange('strong', 9)).toBe('>0.3–0.8 pts');
    expect(formatMoveGradeRange('solid', 13)).toBe('>1.0–1.7 pts');
    expect(formatMoveGradeRange('mistake', 19)).toBe('>3.0–6.5 pts');
    expect(formatMoveGradeRange('blunder', 19)).toBe('>13.0 pts');
  });

  it('formats driving model labels concisely across known models, effort suffixes, and fallbacks', () => {
    expect(
      formatDrivingModelLabel({ providerId: 'codex', model: 'gpt-6.3-astra', thinkingLevel: 'medium' }),
    ).toBe('Astra 6.3 · medium');
    expect(
      formatDrivingModelLabel({ providerId: 'agy', model: 'gemini-4-neon-high', thinkingLevel: null }),
    ).toBe('Gemini Neon · high');
    expect(
      formatDrivingModelLabel({ providerId: 'agy', model: 'gemini-4-neon-high', thinkingLevel: 'none' }),
    ).toBe('Gemini Neon');
    expect(
      formatDrivingModelLabel({ providerId: 'offline_demo', model: 'scripted-demo-v1', thinkingLevel: 'high' }),
    ).toBe('Offline Demo');
    expect(
      formatDrivingModelLabel({ providerId: 'agy', model: null, thinkingLevel: null }),
    ).toBe('AGY');
    expect(
      formatDrivingModelLabel({ providerId: 'codex', model: 'custom-model-v2', thinkingLevel: 'low' }),
    ).toBe('custom-model-v2 · low');
    expect(
      formatDrivingModelLabel({ providerId: null, model: null, thinkingLevel: null }),
    ).toBeNull();
  });
});
