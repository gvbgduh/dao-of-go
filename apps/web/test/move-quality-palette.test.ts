import { describe, expect, it } from 'vitest';
import { formatMoveGradeRange } from '@dao-of-go/shared';
import { getMoveQualityBadgeMeta, VISUAL_TIER_PALETTE } from '../src/components/moveQualityPalette';

describe('unified move quality palette', () => {
  it('assigns Platinum class to brilliant and keeps mistake, bad, and blunder visually distinct', () => {
    const brilliant = getMoveQualityBadgeMeta('brilliant', 0, 9);
    expect(brilliant.tier).toBe('brilliant');
    expect(brilliant.className).toBe('quality-badge-platinum');
    expect(brilliant.style).toEqual({});
    expect(brilliant.displayLabel).toBe('✦ Brilliant');
    expect(brilliant.title).toContain('rare hidden best move');

    const optimal = getMoveQualityBadgeMeta('good', 0.1, 9);
    const strong = getMoveQualityBadgeMeta('good', 0.6, 9);
    const solid = getMoveQualityBadgeMeta('inaccuracy', 1.2, 9);
    const playable = getMoveQualityBadgeMeta('inaccuracy', 1.8, 9);
    const mistake = getMoveQualityBadgeMeta('mistake', 3.0, 9);
    const bad = getMoveQualityBadgeMeta('blunder', 6.0, 9);
    const blunder = getMoveQualityBadgeMeta('blunder', 10.0, 9);

    expect([optimal.tier, strong.tier, solid.tier, playable.tier, mistake.tier, bad.tier, blunder.tier]).toEqual([
      'optimal',
      'strong',
      'solid',
      'playable',
      'mistake',
      'bad',
      'blunder',
    ]);
    expect([
      optimal.displayLabel,
      strong.displayLabel,
      solid.displayLabel,
      playable.displayLabel,
      mistake.displayLabel,
      bad.displayLabel,
      blunder.displayLabel,
    ]).toEqual(['Optimal', 'Strong', 'Solid', 'Playable', 'Mistake', 'Bad', 'Blunder']);
    expect(mistake.style.color).not.toBe(bad.style.color);
    expect(bad.style.color).not.toBe(blunder.style.color);
    expect(mistake.style.color).not.toBe(blunder.style.color);
    expect(optimal.style.color).toBe(`var(${VISUAL_TIER_PALETTE.optimal.inkVar})`);
  });

  it('reports self-atari penalty accurately on 9x9 forced blunders', () => {
    const selfAtari = getMoveQualityBadgeMeta('blunder', 5.5, 9, { isSelfAtari: true });
    expect(selfAtari.tier).toBe('blunder');
    expect(selfAtari.displayLabel).toBe('Blunder');
    expect(selfAtari.title).toContain('self-atari penalty');
    expect(selfAtari.title).not.toContain('>8.0 pts');
  });

  it('includes dynamic board-size point-loss ranges in tooltip metadata', () => {
    const m13 = getMoveQualityBadgeMeta('mistake', 4.0, 13);
    expect(m13.title).toContain(formatMoveGradeRange('mistake', 13));
    expect(m13.title).toContain('13×13');

    const b19 = getMoveQualityBadgeMeta('blunder', 14.0, 19);
    expect(b19.title).toContain(formatMoveGradeRange('blunder', 19));
    expect(b19.title).toContain('19×19');
  });
});
