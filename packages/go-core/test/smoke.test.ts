import { describe, expect, it } from 'vitest';
import { createRulesConfig, GO_CORE_PACKAGE, GoGameSession } from '../src/index.js';

describe('@dao-of-go/go-core smoke', () => {
  it('exports package constant', () => {
    expect(GO_CORE_PACKAGE).toBe('@dao-of-go/go-core');
  });

  it('summarizes board groups with captures, low-liberty coordinates, and active ko ban', () => {
    const rules = createRulesConfig({ boardSize: 9, komi: 6.5, rulesetPreset: 'chinese' });
    const session = GoGameSession.create(rules);
    expect(session.playGtp('B', 'E5').ok).toBe(true); // 4 liberties (omits liberty coords)
    expect(session.playGtp('W', 'E6').ok).toBe(true); // leaves B E5 with 3 liberties
    const summary = session.summarizeBoardGroups();
    expect(summary).toContain('Captures: Black 0, White 0');
    expect(summary).toContain('- 1 stone (E5): 3 liberties (at D5, E4, F5)');
    expect(summary).toContain('- 1 stone (E6): 3 liberties (at D6, E7, F6)');

    // 4-liberty stone omits explicit liberty coords to stay token-lean.
    const open = GoGameSession.create(rules);
    expect(open.playGtp('B', 'E5').ok).toBe(true);
    const openSummary = open.summarizeBoardGroups();
    expect(openSummary).toContain('- 1 stone (E5): 4 liberties');
    expect(openSummary).not.toContain('(at ');

    // Simple ko setup: Black captures White stone at E5 to create ko ban for White at D5.
    const koSession = GoGameSession.create(rules);
    const koMoves: ReadonlyArray<readonly ['B' | 'W', string]> = [
      ['B', 'C5'],
      ['W', 'D6'],
      ['B', 'D4'],
      ['W', 'E5'],
      ['B', 'E6'],
      ['W', 'D5'],
      ['B', 'E4'], // Wait—let's build a clean textbook ko around D5/E5:
    ];
    void koMoves;
    const cleanKo = GoGameSession.create(rules);
    const seq: ReadonlyArray<readonly ['B' | 'W', string]> = [
      ['B', 'C5'], // B left of D5
      ['W', 'E6'], // W above E5
      ['B', 'D6'], // B above D5
      ['W', 'F5'], // W right of E5
      ['B', 'D4'], // B below D5
      ['W', 'E4'], // W below E5
      ['B', 'E5'], // B placed inside W's 3-stone mouth (in atari at D5)
      ['W', 'D5'], // W captures B E5 -> single-stone ko ban for B at E5
    ];
    for (const [color, coord] of seq) {
      const res = cleanKo.playGtp(color, coord);
      expect(res.ok).toBe(true);
    }
    const koSummary = cleanKo.summarizeBoardGroups();
    expect(koSummary).toContain('Captures: Black 0, White 1 | Active ko ban for B: E5');
    expect(koSummary).toContain('- 1 stone (D5): 1 liberty (at E5) [ATARI]');

    // Unassisted mode suppresses empty liberty and ko-ban coordinates while keeping counts and [ATARI].
    const unassistedKo = cleanKo.summarizeBoardGroups(16, { includeLibertyCoords: false });
    expect(unassistedKo).toContain('Captures: Black 0, White 1 | Active ko ban in effect for B');
    expect(unassistedKo).not.toContain('for B: E5');
    expect(unassistedKo).toContain('- 1 stone (D5): 1 liberty [ATARI]');
    expect(unassistedKo).not.toContain('(at ');
  });
});
