import type { CSSProperties } from 'react';
import {
  formatMoveGradeRange,
  resolveMoveQualityVisualTier,
  type BoardSize,
  type MoveQuality,
  type MoveVisualTier,
} from '@dao-of-go/shared';

export interface VisualTierPaletteEntry {
  readonly tier: MoveVisualTier;
  readonly label: string;
  readonly colorVar: string;
  readonly borderVar: string;
  readonly bgTintPercent: number;
  readonly isPlatinum?: boolean;
}

export const VISUAL_TIER_PALETTE: Record<MoveVisualTier, VisualTierPaletteEntry> = {
  brilliant: {
    tier: 'brilliant',
    label: 'Brilliant',
    colorVar: '--grade-platinum-ink',
    borderVar: '--grade-platinum-border',
    bgTintPercent: 20,
    isPlatinum: true,
  },
  optimal: {
    tier: 'optimal',
    label: 'Optimal',
    colorVar: '--grade-optimal',
    borderVar: '--grade-optimal-border',
    bgTintPercent: 14,
  },
  strong: {
    tier: 'strong',
    label: 'Strong',
    colorVar: '--grade-strong',
    borderVar: '--grade-strong-border',
    bgTintPercent: 14,
  },
  solid: {
    tier: 'solid',
    label: 'Solid',
    colorVar: '--grade-solid',
    borderVar: '--grade-solid-border',
    bgTintPercent: 13,
  },
  playable: {
    tier: 'playable',
    label: 'Playable',
    colorVar: '--grade-playable',
    borderVar: '--grade-playable-border',
    bgTintPercent: 13,
  },
  mistake: {
    tier: 'mistake',
    label: 'Mistake',
    colorVar: '--grade-mistake',
    borderVar: '--grade-mistake-border',
    bgTintPercent: 14,
  },
  bad: {
    tier: 'bad',
    label: 'Bad',
    colorVar: '--grade-bad',
    borderVar: '--grade-bad-border',
    bgTintPercent: 12,
  },
  blunder: {
    tier: 'blunder',
    label: 'Severe blunder',
    colorVar: '--grade-blunder',
    borderVar: '--grade-blunder-border',
    bgTintPercent: 22,
  },
};

export function getVisualTierBadgeStyle(tier: MoveVisualTier): CSSProperties {
  if (tier === 'brilliant') {
    return {};
  }
  const entry = VISUAL_TIER_PALETTE[tier];
  return {
    color: `var(${entry.colorVar})`,
    borderColor: `color-mix(in srgb, var(${entry.borderVar}) ${tier === 'blunder' ? '72%' : '52%'}, transparent)`,
    background:
      tier === 'blunder'
        ? 'var(--grade-blunder-bg)'
        : `color-mix(in srgb, var(${entry.colorVar}) ${entry.bgTintPercent}%, transparent)`,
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
): MoveQualityBadgeMeta {
  const tier = resolveMoveQualityVisualTier(moveQuality, scoreLoss, boardSize);
  const entry = VISUAL_TIER_PALETTE[tier];
  const isBrilliant = tier === 'brilliant';
  const rangeText =
    tier === 'brilliant'
      ? 'rare hidden best move'
      : `${entry.label} · ${formatMoveGradeRange(tier, boardSize)} on ${boardSize}×${boardSize}`;
  return {
    tier,
    className: isBrilliant ? 'quality-badge-platinum' : '',
    style: getVisualTierBadgeStyle(tier),
    displayLabel: isBrilliant ? `✦ ${moveQuality}` : moveQuality,
    title: `Engine assessment: ${moveQuality} (${rangeText})`,
  };
}
