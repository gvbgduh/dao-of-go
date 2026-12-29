import { describe, expect, it } from 'vitest';
import { createRulesConfig, GoGameSession } from '@dao-of-go/go-core';
import {
  buildSafeConceptualFallbackMessage,
  detectUnassistedCoordLeak,
  distillConceptualPosition,
  extractNormalizedBoardCoords,
  projectBanterForUnassisted,
  resolveAskUnassistedMode,
  sanitizeToOccupiedCoordsOnly,
} from '../src/ai/conceptual-distiller.js';

describe('conceptual-distiller', () => {
  it('enforces active-play disclosure boundaries via resolveAskUnassistedMode', () => {
    expect(resolveAskUnassistedMode({ phase: 'playing' }, false)).toBe(true);
    expect(resolveAskUnassistedMode({ phase: 'playing' }, true)).toBe(false);
    expect(resolveAskUnassistedMode({ phase: 'playing' }, undefined)).toBe(false);
    expect(resolveAskUnassistedMode({ phase: 'scoring' }, false)).toBe(false);
    expect(resolveAskUnassistedMode({ phase: 'finished' }, false)).toBe(false);
  });

  it('normalizes fullwidth, lowercase, and spaced coords while ignoring unit phrases', () => {
    const coords = extractNormalizedBoardCoords(
      'Consider Ｄ４, e5, and F 6 — avoid playing a 2-stone group or b 3 moves too slowly.',
      9,
    );
    expect(coords).toEqual(['D4', 'E5', 'F6']);
    expect(extractNormalizedBoardCoords('Out of bounds Z9 and K10 on 9x9.', 9)).toEqual([]);
  });

  it('treats captured stones that are now empty as unassisted coordinate leaks', () => {
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const session = GoGameSession.create(rules);
    // Capture Black stone at A9 using White B9 then A8.
    expect(session.playGtp('B', 'A9').ok).toBe(true);
    expect(session.playGtp('W', 'B9').ok).toBe(true);
    expect(session.playGtp('B', 'E5').ok).toBe(true);
    const cap = session.playGtp('W', 'A8');
    expect(cap.ok).toBe(true);
    if (cap.ok) expect(cap.move.capturedCount).toBe(1);

    // A9 is now EMPTY even though it was previously played!
    const leak = detectUnassistedCoordLeak(
      'Watch E5 and reconsider A9 or ｄ４ or G 5.',
      session,
    );
    expect(leak.leakedCoords).toEqual(['A9', 'D4', 'G5']);

    // Explicitly allowed player-named empty coord passes; other empty coords still leak.
    const allowedLeak = detectUnassistedCoordLeak(
      'Let us discuss D4, not A9.',
      session,
      new Set(['D4']),
    );
    expect(allowedLeak.leakedCoords).toEqual(['A9']);

    const sanitized = sanitizeToOccupiedCoordsOnly(
      'Keep E5 strong, not A9 or D 4; a 2-stone group needs liberties.',
      session,
    );
    expect(sanitized).toContain('E5');
    expect(sanitized).toContain('a 2-stone group');
    expect(sanitized).not.toContain('A9');
    expect(sanitized).not.toContain('D 4');

    const projected = projectBanterForUnassisted(
      'Earlier you tried D4 and E5 while thinking about A9 (b 3 moves).',
      session,
    );
    expect(projected).toContain('E5');
    expect(projected).toContain('b 3 moves');
    expect(projected).not.toContain('D4');
    expect(projected).not.toContain('A9');
    expect(projected).toContain('[earlier intersection hidden]');
  });

  it('distills conceptual facts with provenance tags and zero empty-intersection coords', () => {
    const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
    const session = GoGameSession.create(rules);
    session.playGtp('B', 'E5');
    session.playGtp('W', 'E6');
    session.playGtp('B', 'D5');
    session.playGtp('W', 'F5');
    session.playGtp('B', 'E4');
    session.playGtp('W', 'D6');

    const ownership = new Array<number>(81).fill(0);
    const delta = distillConceptualPosition({
      session,
      mover: 'B',
      analysis: {
        rootInfo: { visits: 120, winrate: 0.45, scoreLead: -3.2 },
        moveInfos: [
          { move: 'G4', visits: 80, winrate: 0.45, scoreLead: -3.2, order: 0, pv: ['G4', 'H4', 'G3'] },
        ],
        ownership,
      },
    });
    expect(delta).not.toBeNull();
    expect(delta!.balanceBand).toContain('White holds a slight edge');
    expect(delta!.facts.length).toBeGreaterThan(0);
    for (const fact of delta!.facts) {
      expect(['verified', 'estimated', 'inferred']).toContain(fact.provenance);
      expect(detectUnassistedCoordLeak(fact.summary, session).leakedCoords).toEqual([]);
    }

    const fallback = buildSafeConceptualFallbackMessage({ theme: 'classic', delta });
    expect(detectUnassistedCoordLeak(fallback, session).leakedCoords).toEqual([]);
  });
});
