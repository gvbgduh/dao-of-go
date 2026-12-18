import type { BoardSize, MoveRecommendationTier } from '@dao-of-go/shared';
import type { BoardCoord } from '../../go/boardState';

export type ThreeDAnglePreset = 'orbit' | 'side34' | 'compare65' | 'horizon' | 'front';
export type CameraPreset = ThreeDAnglePreset | 'topdown';
export const THREE_D_ANGLES: Array<{ id: ThreeDAnglePreset; label: string }> = [
  { id: 'orbit', label: 'Orbit (Hero)' },
  { id: 'compare65', label: '65° Compare' },
  { id: 'side34', label: 'Side 3/4' },
  { id: 'horizon', label: 'Low Horizon' },
  { id: 'front', label: 'Front' },
];
export function isBoardSize(size: number): size is BoardSize {
  return size === 9 || size === 13 || size === 19;
}

export function isBoardCoord(coord: BoardCoord, size: number): boolean {
  return isBoardSize(size)
    && Number.isInteger(coord.col) && coord.col >= 0 && coord.col < size
    && Number.isInteger(coord.row) && coord.row >= 0 && coord.row < size;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 2.6;
export const ZOOM_PRESETS = [MIN_ZOOM, 1.8, MAX_ZOOM];

export function clampZoom(value: number) {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
}

export function panLimit(span: number, zoom: number) {
  return span / 2 * (1 - 1 / clampZoom(zoom));
}

export interface BoardHighlightPoint extends BoardCoord {
  readonly tier?: MoveRecommendationTier;
}

export const RECOMMENDATION_TIER_COLORS: Record<MoveRecommendationTier, string> = {
  optimal: '#fbbf24',   // Gold
  strong: '#c084fc',    // Purple
  solid: '#38bdf8',     // Blue
  playable: '#34d399',  // Green
  mistake: '#94a3b8',   // Grey
  bad: '#fca5a5',       // Light Red
  blunder: '#dc2626',   // Dark Red
};

export interface BoardOverlays {
  deadStoneKeys?: ReadonlySet<string>;
  highlightCoords?: readonly BoardHighlightPoint[];
  libertyCoords?: readonly BoardCoord[];
  atariCoords?: readonly BoardCoord[];
  interactive?: boolean;
}
