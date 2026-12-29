import { describe, expect, it } from 'vitest';
import { buildGuidedStudyActions } from '../src/go/studyPrompts';

const base = {
  showLearningAids: true,
  showRecommended: true,
  isHumanLocal: false,
  playing: true,
  live: true,
  topRecommendedGtp: 'D4',
  passRecommended: false,
  ghostGtp: null as string | null,
  ghostLegal: false,
  lastTurn: { aiMoveGtp: 'F3', aiMoveNumber: 2 },
};

describe('buildGuidedStudyActions', () => {
  it('builds Why <topRec>? and Why did you play <aiMove>? with no ghost', () => {
    const actions = buildGuidedStudyActions(base);
    expect(actions.map((a) => a.label)).toEqual(['Why D4?', 'Why did you play F3?']);
    expect(actions[0]?.recommendationsActive).toBe(true);
  });

  it('switches to Explain <topRec> when ghost matches top rec', () => {
    const actions = buildGuidedStudyActions({ ...base, ghostGtp: 'd4', ghostLegal: true });
    expect(actions.map((a) => a.label)).toEqual(['Explain D4', 'Why did you play F3?']);
  });

  it('builds Compare <ghost> vs <topRec> when legal ghost differs from top rec', () => {
    const actions = buildGuidedStudyActions({ ...base, ghostGtp: 'E5', ghostLegal: true });
    expect(actions.map((a) => a.label)).toEqual(['Compare E5 vs D4', 'Why did you play F3?']);
  });

  it('suppresses Compare when ghost is illegal', () => {
    const actions = buildGuidedStudyActions({ ...base, ghostGtp: 'E5', ghostLegal: false });
    expect(actions.map((a) => a.label)).toEqual(['Why D4?', 'Why did you play F3?']);
  });

  it('offers Why pass now? when pass is recommended without ghost', () => {
    const actions = buildGuidedStudyActions({
      ...base,
      topRecommendedGtp: null,
      passRecommended: true,
    });
    expect(actions.map((a) => a.label)).toEqual(['Why pass now?', 'Why did you play F3?']);
  });

  it('suppresses rec actions when Recommend is hidden and suppresses AI move action in human_local', () => {
    const hidden = buildGuidedStudyActions({ ...base, showRecommended: false });
    expect(hidden.map((a) => a.label)).toEqual(['Why did you play F3?']);
    expect(hidden[0]?.recommendationsActive).toBe(false);

    const local2p = buildGuidedStudyActions({ ...base, isHumanLocal: true });
    expect(local2p.map((a) => a.label)).toEqual(['Why D4?']);
  });

  it('returns empty array when non-live, non-playing, or learning aids disabled', () => {
    expect(buildGuidedStudyActions({ ...base, live: false })).toEqual([]);
    expect(buildGuidedStudyActions({ ...base, playing: false })).toEqual([]);
    expect(buildGuidedStudyActions({ ...base, showLearningAids: false })).toEqual([]);
  });
});
