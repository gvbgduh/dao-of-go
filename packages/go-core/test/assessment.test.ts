import { describe, expect, it } from 'vitest';
import type { TacticalFacts } from '@dao-of-go/shared';
import {
  buildTurnAssessment,
  convertBlackScoreLeadToPerspective,
  convertBlackWinrateToPerspective,
  createRulesConfig,
  extractPolicyForMove,
  getBrilliantVisitFloors,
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

  it('gates brilliant on top-1 identity + scale-invariant visits + gap + low humanPolicy', () => {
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

  it('promotes dedicated bestMove/playedMove measurements when parent visits spread thinly', () => {
    const promotedSame = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_18k',
      perspective: 'B',
      playedMoveGtp: 'J6',
      playedVertex: [8, 3],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 63, winrate: 0.9, scoreLead: 36.9 },
        moveInfos: [
          { move: 'J6', visits: 7, winrate: 0.9, scoreLead: 36.9, order: 0 },
          { move: 'J7', visits: 6, winrate: 0.89, scoreLead: 36.1, order: 1 },
        ],
      },
      afterAnalysis: {
        rootInfo: { visits: 63, winrate: 0.9, scoreLead: 36.8 },
        moveInfos: [],
      },
      dedicatedPlayedMoveInfo: { move: 'J6', visits: 26, winrate: 0.91, scoreLead: 37.0, order: 0 },
    });
    expect(promotedSame.unknownReason).toBeNull();
    expect(promotedSame.moveQuality).toBe('good');
    expect(promotedSame.scoreLoss).toBe(0);

    const promotedDifferent = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_18k',
      perspective: 'B',
      playedMoveGtp: 'C3',
      playedVertex: [2, 6],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 63, winrate: 0.9, scoreLead: 31.2 },
        moveInfos: [
          { move: 'G7', visits: 11, winrate: 0.9, scoreLead: 31.2, order: 0 },
        ],
      },
      afterAnalysis: {
        rootInfo: { visits: 63, winrate: 0.8, scoreLead: 18.1 },
        moveInfos: [],
      },
      dedicatedBestMoveInfo: { move: 'G7', visits: 30, winrate: 0.91, scoreLead: 31.5, order: 0 },
      dedicatedPlayedMoveInfo: { move: 'C3', visits: 26, winrate: 0.82, scoreLead: 26.2, order: 0 },
    });
    expect(promotedDifferent.unknownReason).toBeNull();
    expect(promotedDifferent.moveQuality).toBe('blunder');
    expect(promotedDifferent.scoreLoss).toBeCloseTo(5.3);

    // Coordinate-mismatch guard: never promote a dedicated entry belonging to a different coordinate!
    const mismatched = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_18k',
      perspective: 'B',
      playedMoveGtp: 'C3',
      playedVertex: [2, 6],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 63, winrate: 0.9, scoreLead: 31.2 },
        moveInfos: [
          { move: 'G7', visits: 11, winrate: 0.9, scoreLead: 31.2, order: 0 },
        ],
      },
      afterAnalysis: {
        rootInfo: { visits: 63, winrate: 0.8, scoreLead: 18.1 },
        moveInfos: [],
      },
      dedicatedBestMoveInfo: { move: 'D4', visits: 30, winrate: 0.95, scoreLead: 40.0, order: 0 },
      dedicatedPlayedMoveInfo: { move: 'F5', visits: 26, winrate: 0.2, scoreLead: -20.0, order: 0 },
    });
    expect(mismatched.unknownReason).toBe('low_visits');
    expect(mismatched.scoreLoss).toBeNull();
  });

  it('supports scale-invariant brilliant calibration across 60/120/300 visits and 9x9/13x13/19x19 while blocking false positives', () => {
    expect(getBrilliantVisitFloors(63)).toEqual({ topVisits: 30, runnerUpVisits: 15 });
    expect(getBrilliantVisitFloors(123)).toEqual({ topVisits: 49, runnerUpVisits: 18 });
    expect(getBrilliantVisitFloors(300)).toEqual({ topVisits: 80, runnerUpVisits: 40 });

    const makePolicy = (size: 9 | 13 | 19, col: number, row: number, value: number) => {
      const p = new Array<number>(size * size + 1).fill(0.01);
      p[row * size + col] = value;
      return p;
    };

    const cpu60 = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_12k',
      perspective: 'B',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 63, winrate: 0.52, scoreLead: 0.4 },
        moveInfos: [
          { move: 'E5', visits: 34, winrate: 0.58, scoreLead: 2.2, order: 0 },
          { move: 'D4', visits: 16, winrate: 0.45, scoreLead: -0.6, order: 1 },
        ],
        humanPolicy: makePolicy(9, 4, 4, 0.02),
      },
      afterAnalysis: { rootInfo: { visits: 63, winrate: 0.58, scoreLead: 2.1 }, moveInfos: [] },
    });
    expect(cpu60.moveQuality).toBe('brilliant');

    const rules19 = createRulesConfig({ boardSize: 19, komi: 7.5 });
    const cpu120_19 = buildTurnAssessment({
      rules: rules19,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_8k',
      perspective: 'B',
      playedMoveGtp: 'Q16',
      playedVertex: [15, 3],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 123, winrate: 0.48, scoreLead: -0.5 },
        moveInfos: [
          { move: 'Q16', visits: 52, winrate: 0.62, scoreLead: 3.8, order: 0 },
          { move: 'D4', visits: 20, winrate: 0.46, scoreLead: -0.2, order: 1 },
        ],
        humanPolicy: makePolicy(19, 15, 3, 0.015),
      },
      afterAnalysis: { rootInfo: { visits: 123, winrate: 0.62, scoreLead: 3.7 }, moveInfos: [] },
    });
    expect(cpu120_19.moveQuality).toBe('brilliant');

    const rules13 = createRulesConfig({ boardSize: 13, komi: 7.5 });
    const gapTooSmall13 = buildTurnAssessment({
      rules: rules13,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_5k',
      perspective: 'B',
      playedMoveGtp: 'G7',
      playedVertex: [6, 6],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 120, winrate: 0.50, scoreLead: 0.0 },
        moveInfos: [
          { move: 'G7', visits: 55, winrate: 0.56, scoreLead: 2.0, order: 0 },
          { move: 'D4', visits: 22, winrate: 0.46, scoreLead: -0.8, order: 1 },
        ],
        humanPolicy: makePolicy(13, 6, 6, 0.02),
      },
      afterAnalysis: { rootInfo: { visits: 120, winrate: 0.56, scoreLead: 2.0 }, moveInfos: [] },
    });
    expect(gapTooSmall13.moveQuality).toBe('good');

    const garbageTime = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_12k',
      perspective: 'B',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 300, winrate: 0.99, scoreLead: 40.0 },
        moveInfos: [
          { move: 'E5', visits: 120, winrate: 0.99, scoreLead: 42.0, order: 0 },
          { move: 'D4', visits: 50, winrate: 0.97, scoreLead: 35.0, order: 1 },
        ],
        humanPolicy: makePolicy(9, 4, 4, 0.01),
      },
      afterAnalysis: { rootInfo: { visits: 300, winrate: 0.99, scoreLead: 42.0 }, moveInfos: [] },
    });
    expect(garbageTime.moveQuality).toBe('good');

    const passMove = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_12k',
      perspective: 'B',
      playedMoveGtp: 'PASS',
      playedVertex: null,
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 120, winrate: 0.52, scoreLead: 0.5 },
        moveInfos: [
          { move: 'PASS', visits: 60, winrate: 0.55, scoreLead: 2.0, order: 0 },
          { move: 'D4', visits: 25, winrate: 0.45, scoreLead: -2.0, order: 1 },
        ],
        humanPolicy: new Array<number>(82).fill(0.01),
      },
      afterAnalysis: { rootInfo: { visits: 120, winrate: 0.55, scoreLead: 2.0 }, moveInfos: [] },
    });
    expect(passMove.moveQuality).toBe('good');

    const shallowRunner = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_12k',
      perspective: 'B',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 300, winrate: 0.50, scoreLead: 0.0 },
        moveInfos: [
          { move: 'E5', visits: 90, winrate: 0.60, scoreLead: 3.0, order: 0 },
          { move: 'D4', visits: 20, winrate: 0.44, scoreLead: -1.0, order: 1 },
        ],
        humanPolicy: makePolicy(9, 4, 4, 0.01),
      },
      afterAnalysis: { rootInfo: { visits: 300, winrate: 0.60, scoreLead: 3.0 }, moveInfos: [] },
    });
    expect(shallowRunner.moveQuality).toBe('good');

    const standardMode = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_standard',
      assessorTier: 'katago_standard',
      humanSLProfile: 'rank_9d',
      perspective: 'B',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 300, winrate: 0.50, scoreLead: 0.0 },
        moveInfos: [
          { move: 'E5', visits: 100, winrate: 0.60, scoreLead: 3.0, order: 0 },
          { move: 'D4', visits: 45, winrate: 0.44, scoreLead: -1.0, order: 1 },
        ],
      },
      afterAnalysis: { rootInfo: { visits: 300, winrate: 0.60, scoreLead: 3.0 }, moveInfos: [] },
    });
    expect(standardMode.moveQuality).toBe('good');

    const noDoubleCount = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_12k',
      perspective: 'B',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 300, winrate: 0.50, scoreLead: 0.0 },
        moveInfos: [
          { move: 'E5', visits: 45, winrate: 0.60, scoreLead: 3.0, order: 0 },
          { move: 'D4', visits: 45, winrate: 0.44, scoreLead: -1.0, order: 1 },
        ],
        humanPolicy: makePolicy(9, 4, 4, 0.01),
      },
      afterAnalysis: { rootInfo: { visits: 300, winrate: 0.60, scoreLead: 3.0 }, moveInfos: [] },
      dedicatedPlayedMoveInfo: { move: 'E5', visits: 45, winrate: 0.60, scoreLead: 3.0, order: 0 },
      dedicatedBestMoveInfo: { move: 'E5', visits: 45, winrate: 0.60, scoreLead: 3.0, order: 0 },
    });
    expect(noDoubleCount.playedMoveVisits).toBe(45);
    expect(noDoubleCount.moveQuality).toBe('good');

    const promotedTesuji = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_12k',
      perspective: 'B',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 120, winrate: 0.50, scoreLead: 0.0 },
        moveInfos: [
          { move: 'D4', visits: 40, winrate: 0.45, scoreLead: -1.2, order: 0 },
          { move: 'E5', visits: 12, winrate: 0.44, scoreLead: -1.3, order: 1 },
        ],
        humanPolicy: makePolicy(9, 4, 4, 0.01),
      },
      afterAnalysis: { rootInfo: { visits: 120, winrate: 0.62, scoreLead: 2.2 }, moveInfos: [] },
      dedicatedPlayedMoveInfo: { move: 'E5', visits: 55, winrate: 0.62, scoreLead: 2.2, order: 0 },
      dedicatedSecondBestMoveInfo: { move: 'D4', visits: 40, winrate: 0.45, scoreLead: -1.2, order: 0 },
    });
    expect(promotedTesuji.moveQuality).toBe('brilliant');
    expect(promotedTesuji.scoreLoss).toBe(0);

    // katago_standard must never emit brilliant even if humanPolicy is attached.
    const standardWithPolicy = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_standard',
      assessorTier: 'katago_standard',
      humanSLProfile: 'rank_12k',
      perspective: 'B',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 150, winrate: 0.50, scoreLead: 0.0 },
        moveInfos: [
          { move: 'E5', visits: 100, winrate: 0.60, scoreLead: 3.0, order: 0 },
          { move: 'D4', visits: 40, winrate: 0.44, scoreLead: -1.0, order: 1 },
        ],
        humanPolicy: makePolicy(9, 4, 4, 0.01),
      },
      afterAnalysis: { rootInfo: { visits: 150, winrate: 0.60, scoreLead: 3.0 }, moveInfos: [] },
    });
    expect(standardWithPolicy.moveQuality).toBe('good');

    // Missing / non-finite winrateBefore must not default to contested for brilliant.
    const nonFiniteWinrate = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_12k',
      perspective: 'B',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 150, winrate: Number.NaN, scoreLead: 0.0 },
        moveInfos: [
          { move: 'E5', visits: 100, winrate: 0.60, scoreLead: 3.0, order: 0 },
          { move: 'D4', visits: 40, winrate: 0.44, scoreLead: -1.0, order: 1 },
        ],
        humanPolicy: makePolicy(9, 4, 4, 0.01),
      },
      afterAnalysis: { rootInfo: { visits: 150, winrate: 0.60, scoreLead: 3.0 }, moveInfos: [] },
    });
    expect(nonFiniteWinrate.moveQuality).toBe('good');

    // Close #2 promotion must require an explicit dedicated probe meeting topVisits floor
    // and must compare against the strongest distinct sibling alternative.
    const noDedicatedProbe = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_12k',
      perspective: 'B',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 120, winrate: 0.50, scoreLead: 0.0 },
        moveInfos: [
          { move: 'D4', visits: 40, winrate: 0.45, scoreLead: -1.2, order: 0 },
          { move: 'E5', visits: 55, winrate: 0.52, scoreLead: -1.1, order: 1 },
        ],
        humanPolicy: makePolicy(9, 4, 4, 0.01),
      },
      afterAnalysis: { rootInfo: { visits: 120, winrate: 0.52, scoreLead: -1.1 }, moveInfos: [] },
    });
    expect(noDedicatedProbe.moveQuality).toBe('good');

    const strongerSiblingBlocksBrilliant = buildTurnAssessment({
      rules: rules9,
      engineMode: 'katago_human_sl',
      assessorTier: 'katago_dual',
      humanSLProfile: 'rank_12k',
      perspective: 'B',
      playedMoveGtp: 'E5',
      playedVertex: [4, 4],
      tacticalFacts: NO_ATARI_FACTS,
      beforeAnalysis: {
        rootInfo: { visits: 120, winrate: 0.50, scoreLead: 0.0 },
        moveInfos: [
          { move: 'D4', visits: 40, winrate: 0.45, scoreLead: -1.2, order: 0 },
          { move: 'E5', visits: 12, winrate: 0.44, scoreLead: -1.3, order: 1 },
          { move: 'F6', visits: 30, winrate: 0.58, scoreLead: 1.5, order: 2 },
        ],
        humanPolicy: makePolicy(9, 4, 4, 0.01),
      },
      afterAnalysis: { rootInfo: { visits: 120, winrate: 0.62, scoreLead: 2.2 }, moveInfos: [] },
      dedicatedPlayedMoveInfo: { move: 'E5', visits: 55, winrate: 0.62, scoreLead: 2.2, order: 0 },
      dedicatedSecondBestMoveInfo: { move: 'D4', visits: 40, winrate: 0.45, scoreLead: -1.2, order: 0 },
    });
    expect(strongerSiblingBlocksBrilliant.moveQuality).toBe('good');
  });
});
