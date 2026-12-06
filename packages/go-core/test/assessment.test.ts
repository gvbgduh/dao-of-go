import { describe, expect, it } from 'vitest';
import type { TacticalFacts } from '@dao-of-go/shared';
import {
  buildTurnAssessment,
  convertBlackScoreLeadToPerspective,
  convertBlackWinrateToPerspective,
  createRulesConfig,
  extractPolicyForMove,
} from '../src/index.js';

const NO_ATARI_FACTS: TacticalFacts = {
  capturedStones: 0,
  placedGroupLiberties: 4,
  isSelfAtari: false,
  adjacentAtariCount: 0,
  isKoCapture: false,
  summary: '4 liberties',
};

describe('TurnAssessment v1 calibration & perspective checks', () => {
  const rules9 = createRulesConfig({ boardSize: 9, komi: 7.5 });

  it('converts Black-locked KataGo winrate & scoreLead explicitly to White perspective', () => {
    expect(convertBlackWinrateToPerspective(0.62, 'B')).toBeCloseTo(0.62);
    expect(convertBlackWinrateToPerspective(0.62, 'W')).toBeCloseTo(0.38);
    expect(convertBlackScoreLeadToPerspective(4.5, 'B')).toBe(4.5);
    expect(convertBlackScoreLeadToPerspective(4.5, 'W')).toBe(-4.5);
  });

  it('preserves missing/negative policy as null (never 0) and marks low visits unknown', () => {
    const policy = new Array<number>(82).fill(-1);
    expect(extractPolicyForMove(policy, [3, 3], 9)).toBeNull();
    expect(extractPolicyForMove(undefined, [3, 3], 9)).toBeNull();

    const lowVisits = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_10k',
      perspective: 'W',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 10, winrate: 0.52, scoreLead: 0.4 },
        moveInfos: [{ move: 'E5', visits: 10, winrate: 0.52, scoreLead: 0.4, order: 0 }],
      },
      afterAnalysis: {
        rootInfo: { visits: 12, winrate: 0.5, scoreLead: 0.0 },
        moveInfos: [],
      },
    });
    expect(lowVisits.moveQuality).toBeNull();
    expect(lowVisits.unknownReason).toBe('low_visits');
    expect(lowVisits.humanPolicy).toBeNull();
    expect((lowVisits as unknown as Record<string, unknown>).ownership).toBeUndefined();

    // Unmeasured playedMove (missing from moveInfos) must not fabricate scoreLoss from child rootInfo.
    const unmeasured = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_standard',
      assessorTier: 'katago_standard',
      humanSLProfile: 'rank_10k',
      perspective: 'B',
      playedMoveGtp: 'A1',
      playedVertex: [0, 8],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 150, winrate: 0.55, scoreLead: 1.5 },
        moveInfos: [{ move: 'E5', visits: 120, winrate: 0.57, scoreLead: 2.0, order: 0 }],
      },
      afterAnalysis: {
        rootInfo: { visits: 150, winrate: 0.30, scoreLead: -5.0 },
        moveInfos: [],
      },
    });
    expect(unmeasured.moveQuality).toBeNull();
    expect(unmeasured.unknownReason).toBe('low_visits');
    expect(unmeasured.scoreLoss).toBeNull();
  });

  it('gates brilliant strictly on top-1 identity + >=100 visits + >=2.5 gap + low humanPolicy', () => {
    const policy = new Array<number>(82).fill(0.01);
    // Top move E5 at [4,4] (index 40): humanPolicy 0.02 (<0.05), gap 3.2 (>=2.5), visits 120 (>=100)
    policy[4 * 9 + 4] = 0.02;

    const brilliant = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_12k',
      perspective: 'W',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 150, winrate: 0.65, scoreLead: 3.0 }, // White scoreLead = -3.0
        moveInfos: [
          { move: 'E5', visits: 120, winrate: 0.45, scoreLead: -1.0, order: 0 }, // White +1.0
          { move: 'D4', visits: 30, winrate: 0.61, scoreLead: 2.2, order: 1 },  // White -2.2 -> gap 3.2
        ],
        humanPolicy: policy,
      },
      afterAnalysis: {
        rootInfo: { visits: 140, winrate: 0.46, scoreLead: -0.8 },
        moveInfos: [],
      },
    });
    expect(brilliant.moveQuality).toBe('brilliant');
    expect(brilliant.scoreLoss).toBe(0);
    expect(brilliant.rootScoreSwing).toBe(3.8); // White improved from -3.0 to +0.8

    // Obvious move (humanPolicy = 0.45) must NOT be tagged brilliant even if #1 with big gap!
    const obviousPolicy = policy.slice();
    obviousPolicy[4 * 9 + 4] = 0.45;
    const obviousGood = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_12k',
      perspective: 'W',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 150, winrate: 0.65, scoreLead: 3.0 },
        moveInfos: [
          { move: 'E5', visits: 120, winrate: 0.45, scoreLead: -1.0, order: 0 },
          { move: 'D4', visits: 30, winrate: 0.61, scoreLead: 2.2, order: 1 },
        ],
        humanPolicy: obviousPolicy,
      },
      afterAnalysis: {
        rootInfo: { visits: 140, winrate: 0.46, scoreLead: -0.8 },
        moveInfos: [],
      },
    });
    expect(obviousGood.moveQuality).toBe('good');
  });
});
