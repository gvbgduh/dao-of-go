import type { CSSProperties } from 'react';
import {
  formatMoveGradeRange,
  isForcedSelfAtariBlunder,
  resolveMoveQualityVisualTier,
  type BoardSize,
  type MoveQuality,
  type MoveVisualTier,
  type ResolveVisualTierOptions,
} from '@dao-of-go/shared';

export interface VisualTierPaletteEntry {
  readonly tier: MoveVisualTier;
  readonly label: string;
  readonly shortLabel: string;
  readonly colorVar: string;
  readonly inkVar: string;
  readonly borderVar: string;
  readonly bgVar: string;
  readonly isPlatinum?: boolean;
}

export const VISUAL_TIER_PALETTE: Record<MoveVisualTier, VisualTierPaletteEntry> = {
  brilliant: {
    tier: 'brilliant',
    label: 'Brilliant',
    shortLabel: 'Brilliant',
    colorVar: '--grade-platinum-ink',
    inkVar: '--grade-platinum-ink',
    borderVar: '--grade-platinum-border',
    bgVar: '--grade-platinum-bg',
    isPlatinum: true,
  },
  optimal: {
    tier: 'optimal',
    label: 'Optimal',
    shortLabel: 'Optimal',
    colorVar: '--grade-optimal',
    inkVar: '--grade-optimal-ink',
    borderVar: '--grade-optimal-border',
    bgVar: '--grade-optimal-bg',
  },
  strong: {
    tier: 'strong',
    label: 'Strong',
    shortLabel: 'Strong',
    colorVar: '--grade-strong',
    inkVar: '--grade-strong-ink',
    borderVar: '--grade-strong-border',
    bgVar: '--grade-strong-bg',
  },
  solid: {
    tier: 'solid',
    label: 'Solid',
    shortLabel: 'Solid',
    colorVar: '--grade-solid',
    inkVar: '--grade-solid-ink',
    borderVar: '--grade-solid-border',
    bgVar: '--grade-solid-bg',
  },
  playable: {
    tier: 'playable',
    label: 'Playable',
    shortLabel: 'Playable',
    colorVar: '--grade-playable',
    inkVar: '--grade-playable-ink',
    borderVar: '--grade-playable-border',
    bgVar: '--grade-playable-bg',
  },
  mistake: {
    tier: 'mistake',
    label: 'Mistake',
    shortLabel: 'Mistake',
    colorVar: '--grade-mistake',
    inkVar: '--grade-mistake-ink',
    borderVar: '--grade-mistake-border',
    bgVar: '--grade-mistake-bg',
  },
  bad: {
    tier: 'bad',
    label: 'Bad',
    shortLabel: 'Bad',
    colorVar: '--grade-bad',
    inkVar: '--grade-bad-ink',
    borderVar: '--grade-bad-border',
    bgVar: '--grade-bad-bg',
  },
  blunder: {
    tier: 'blunder',
    label: 'Severe blunder',
    shortLabel: 'Blunder',
    colorVar: '--grade-blunder',
    inkVar: '--grade-blunder-ink',
    borderVar: '--grade-blunder-border',
    bgVar: '--grade-blunder-bg',
  },
};

export function getVisualTierBadgeStyle(tier: MoveVisualTier): CSSProperties {
  if (tier === 'brilliant') {
    return {};
  }
  const entry = VISUAL_TIER_PALETTE[tier];
  return {
    color: `var(${entry.inkVar})`,
    borderColor: `color-mix(in srgb, var(${entry.borderVar}) ${tier === 'blunder' ? '72%' : '52%'}, transparent)`,
    background: `var(${entry.bgVar})`,
  };
}

export interface MoveQualityBadgeMeta {
  readonly tier: MoveVisualTier;
  readonly className: string;
  readonly style: CSSProperties;
  readonly displayLabel: string;
  readonly title: string;
}

export function getMoveQualityBadgeMeta(
  moveQuality: MoveQuality,
  scoreLoss: number | null | undefined,
  boardSize: BoardSize,
  options?: ResolveVisualTierOptions,
): MoveQualityBadgeMeta {
  const tier = resolveMoveQualityVisualTier(moveQuality, scoreLoss, boardSize, options);
  const entry = VISUAL_TIER_PALETTE[tier];
  const isBrilliant = tier === 'brilliant';
  const selfAtariPenalty = isForcedSelfAtariBlunder(
    moveQuality,
    scoreLoss,
    boardSize,
    options?.isSelfAtari,
  );
  const rangeText = isBrilliant
    ? 'rare hidden best move'
    : selfAtariPenalty
      ? 'Severe blunder · self-atari penalty'
      : `${entry.label} · ${formatMoveGradeRange(tier, boardSize)} on ${boardSize}×${boardSize}`;
  return {
    tier,
    className: isBrilliant ? 'quality-badge-platinum' : '',
    style: getVisualTierBadgeStyle(tier),
    displayLabel: isBrilliant ? '✦ Brilliant' : entry.shortLabel,
    title: `Engine assessment: ${moveQuality} (${rangeText})`,
  };
}
