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

    // Single-stone ko capture must NOT emit 'snapback'.
    const koAgain = GoGameSession.create(rules);
    let lastKoFacts = null;
    for (const [color, coord] of seq) {
      const r = koAgain.playGtp(color, coord);
      expect(r.ok).toBe(true);
      if (r.ok) lastKoFacts = r.tacticalFacts;
    }
    expect(lastKoFacts?.summary).toContain('ko capture');
    expect(lastKoFacts?.summary).not.toContain('snapback');
  });

  it('detects live snapback recapture in playVertex and probeMoveTacticalFacts without false positives', () => {
    const snapRules = createRulesConfig({
      boardSize: 9,
      komi: 6.5,
      initialPlayer: 'B',
      initialStones: [
        { color: 'W', vertex: [3, 0] }, // D9
        { color: 'W', vertex: [3, 1] }, // D8
        { color: 'W', vertex: [4, 1] }, // E8
        { color: 'W', vertex: [5, 1] }, // F8
        { color: 'W', vertex: [6, 0] }, // G9
        { color: 'W', vertex: [7, 0] }, // H9
        { color: 'W', vertex: [7, 1] }, // H8
        { color: 'B', vertex: [2, 0] }, // C9
        { color: 'B', vertex: [2, 1] }, // C8
        { color: 'B', vertex: [3, 2] }, // D7
        { color: 'B', vertex: [4, 2] }, // E7
        { color: 'B', vertex: [5, 2] }, // F7
        { color: 'B', vertex: [6, 1] }, // G8
      ],
    });
    const session = GoGameSession.create(snapRules);
    const throwIn = session.playGtp('B', 'F9');
    expect(throwIn.ok).toBe(true);
    if (throwIn.ok) expect(throwIn.tacticalFacts.summary).not.toContain('snapback');
    const wCap = session.playGtp('W', 'E9');
    expect(wCap.ok).toBe(true);
    if (wCap.ok) {
      expect(wCap.move.capturedCount).toBe(1);
      expect(wCap.tacticalFacts.summary).not.toContain('snapback');
    }
    const probed = session.probeMoveTacticalFacts('B', [5, 0]); // F9
    expect(probed?.summary).toContain('snapback');
    const snapRes = session.playGtp('B', 'F9');
    expect(snapRes.ok).toBe(true);
    if (snapRes.ok) {
      expect(snapRes.move.capturedCount).toBe(5);
      expect(snapRes.tacticalFacts.summary).toContain('snapback');
    }

    // Ordinary multi-stone capture (no prior 1-stone throw-in recapture) must NOT emit 'snapback'.
    const ordRules = createRulesConfig({
      boardSize: 9,
      komi: 6.5,
      initialPlayer: 'B',
      initialStones: [
        { color: 'W', vertex: [0, 0] }, // A9
        { color: 'W', vertex: [1, 0] }, // B9
        { color: 'B', vertex: [0, 1] }, // A8
        { color: 'B', vertex: [1, 1] }, // B8
      ],
    });
    const ordSession = GoGameSession.create(ordRules);
    const ordCap = ordSession.playGtp('B', 'C9');
    expect(ordCap.ok).toBe(true);
    if (ordCap.ok) {
      expect(ordCap.move.capturedCount).toBe(2);
      expect(ordCap.tacticalFacts.summary).not.toContain('snapback');
    }
  });
});
