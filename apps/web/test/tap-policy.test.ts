import { describe, expect, it } from 'vitest';
import { getMaxTapDisplacementPx, resolveTapCoordinate } from '../src/components/board/boardTypes';

describe('shared tap policy and boundary tolerance', () => {
  it('applies distinct movement thresholds for mouse and touch', () => {
    expect(getMaxTapDisplacementPx('mouse')).toBe(6);
    expect(getMaxTapDisplacementPx('touch')).toBe(10);
    expect(getMaxTapDisplacementPx('pen')).toBe(10);
  });

  it('accepts exact intersection matches and tiny adjacent touch boundary wobbles', () => {
    expect(
      resolveTapCoordinate({
        downCoord: { col: 3, row: 3 },
        upCoord: { col: 3, row: 3 },
        displacementPx: 5,
        pointerType: 'touch',
      }),
    ).toEqual({ ok: true, coord: { col: 3, row: 3 } });

    expect(
      resolveTapCoordinate({
        downCoord: { col: 3, row: 3 },
        upCoord: { col: 4, row: 3 },
        displacementPx: 3,
        pointerType: 'touch',
        cameraDrifted: false,
      }),
    ).toEqual({ ok: true, coord: { col: 3, row: 3 } });
  });

  it('rejects larger, non-adjacent, camera-drifted, or mouse-exceeded boundary crossings', () => {
    expect(
      resolveTapCoordinate({
        downCoord: { col: 3, row: 3 },
        upCoord: { col: 4, row: 3 },
        displacementPx: 7,
        pointerType: 'touch',
      }),
    ).toEqual({ ok: false, reason: 'boundary' });

    expect(
      resolveTapCoordinate({
        downCoord: { col: 3, row: 3 },
        upCoord: { col: 5, row: 3 },
        displacementPx: 2,
        pointerType: 'touch',
      }),
    ).toEqual({ ok: false, reason: 'boundary' });

    expect(
      resolveTapCoordinate({
        downCoord: { col: 3, row: 3 },
        upCoord: { col: 4, row: 3 },
        displacementPx: 2,
        pointerType: 'touch',
        cameraDrifted: true,
      }),
    ).toEqual({ ok: false, reason: 'moved' });

    // Reject camera drift even when downCoord === upCoord!
    expect(
      resolveTapCoordinate({
        downCoord: { col: 3, row: 3 },
        upCoord: { col: 3, row: 3 },
        displacementPx: 1,
        pointerType: 'touch',
        cameraDrifted: true,
      }),
    ).toEqual({ ok: false, reason: 'moved' });

    expect(
      resolveTapCoordinate({
        downCoord: { col: 3, row: 3 },
        upCoord: { col: 4, row: 3 },
        displacementPx: 3,
        pointerType: 'mouse',
      }),
    ).toEqual({ ok: false, reason: 'boundary' });
  });
});
