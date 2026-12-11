import { describe, expect, it } from 'vitest';
import type { BoardVertex, RulesetPreset, SetupStone } from '@dao-of-go/shared';
import { createRulesConfig, GoGameSession, scoreGame, toKataGoRulesJson } from '../src/index.js';
import { exportGameToSgf, parseSgfToGame } from '../src/sgf.js';

const presets = [
  ['chinese', 'Chinese', 'POSITIONAL', 'AREA', false, 'NONE', 'N', 7.5, 0.5],
  ['aga', 'AGA', 'SITUATIONAL', 'AREA', false, 'NONE', 'N-1', 7.5, 0.5],
  ['japanese', 'Japanese', 'SIMPLE', 'TERRITORY', false, 'SEKI', '0', 6.5, 0.5],
  ['new_zealand', 'NZ', 'SITUATIONAL', 'AREA', true, 'NONE', '0', 7.5, 0.5],
  ['tromp_taylor', 'Tromp-Taylor', 'POSITIONAL', 'AREA', true, 'NONE', '0', 7.5, 7.5],
] as const;

describe('Go rulesets', () => {
  it.each(presets)('serializes %s for KataGo and round-trips SGF', (preset, ru, ko, scoring, suicide, tax, bonus, komi, handicapKomi) => {
    expect(createRulesConfig({ boardSize: 9, rulesetPreset: preset }).komi).toBe(komi);
    const rules = createRulesConfig({ boardSize: 9, handicap: 3, rulesetPreset: preset });
    expect(rules.komi).toBe(handicapKomi);
    expect(toKataGoRulesJson(rules)).toEqual({
      ko, scoring, suicide, tax, whiteHandicapBonus: bonus, hasButton: false, friendlyPassOk: true,
    });
    const session = GoGameSession.create(rules);
    expect(session.playGtp('W', 'E5').ok).toBe(true);
    const sgf = exportGameToSgf({ rules, moves: session.getMoves() });
    expect(sgf).toContain(`RU[${ru}]`);
    const parsed = parseSgfToGame(sgf.replace(`RU[${ru}]`, `RU[${ru.toLowerCase()}]`));
    expect(parsed.rules).toEqual(rules);
    expect(parsed.moves).toEqual(session.getMoves());
  });

  it('keeps the legacy Chinese config and gives each preset a distinct history key', () => {
    const legacy = createRulesConfig({ boardSize: 9, handicap: 3 });
    expect(legacy).toEqual({
      schemaVersion: 1, boardSize: 9, initialStones: legacy.initialStones, initialPlayer: 'W',
      koRule: 'POSITIONAL', scoring: 'AREA', suicideAllowed: false, tax: 'NONE',
      hasButton: false, friendlyPassOk: true, komi: 0.5, handicap: 3, whiteHandicapBonus: 'N',
    });
    const hashes = presets.map(([rulesetPreset]) => GoGameSession.create(
      createRulesConfig({ boardSize: 9, komi: 7.5, rulesetPreset }),
    ).getHistoryHash());
    expect(new Set(hashes).size).toBe(5);
    const aga = createRulesConfig({ boardSize: 9, handicap: 3, rulesetPreset: 'aga' });
    expect(scoreGame(GoGameSession.create(aga).getBoard(), [], aga).whiteHandicapBonusPoints).toBe(2);
    expect(parseSgfToGame('(;SZ[9]RU[jApAnEsE])').rules.komi).toBe(6.5);
  });

  it('allows New Zealand suicide only when the next mover and board are new', () => {
    const initialStones: SetupStone[] = [
      { color: 'W', vertex: [1, 0] }, { color: 'W', vertex: [0, 1] },
      { color: 'B', vertex: [7, 8] }, { color: 'B', vertex: [8, 7] },
    ];
    const session = (rulesetPreset: RulesetPreset) => GoGameSession.create(
      createRulesConfig({ boardSize: 9, initialStones, rulesetPreset }),
    );
    const nz = session('new_zealand');
    expect(nz.playVertex('B', [0, 0])).toMatchObject({ ok: true, tacticalFacts: { placedGroupLiberties: 0 } });
    expect(nz.getCaptures()).toEqual({ B: 0, W: 1 });
    expect(nz.playVertex('W', [8, 8])).toMatchObject({ ok: false, reason: 'superko' });
    expect(session('tromp_taylor').playVertex('B', [0, 0])).toMatchObject({ ok: false, reason: 'superko' });
    expect(session('aga').playVertex('B', [0, 0])).toMatchObject({ ok: false, reason: 'suicide' });
    const tromp = GoGameSession.create(createRulesConfig({
      boardSize: 9, rulesetPreset: 'tromp_taylor',
      initialStones: [{ color: 'B', vertex: [0, 0] }, ...initialStones.slice(1, 2),
        { color: 'W', vertex: [2, 0] }, { color: 'W', vertex: [1, 1] }],
    }));
    expect(tromp.playVertex('B', [1, 0]).ok).toBe(true);
    expect(tromp.getCaptures()).toEqual({ B: 0, W: 2 });
  });

  it.each(['japanese', 'aga', 'chinese'] as const)('checks recapture after passes under %s rules', (rulesetPreset) => {
    const initialStones: SetupStone[] = [
      ...([[1, 1], [2, 0], [2, 2]] as BoardVertex[]).map((vertex) => ({ color: 'B' as const, vertex })),
      ...([[2, 1], [3, 0], [3, 2], [4, 1]] as BoardVertex[]).map((vertex) => ({ color: 'W' as const, vertex })),
    ];
    const session = GoGameSession.create(createRulesConfig({ boardSize: 9, initialStones, rulesetPreset }));
    expect(session.playVertex('B', [3, 1]).ok).toBe(true);
    expect(session.playVertex('W', [2, 1])).toMatchObject({ ok: false, reason: 'ko' });
    expect(session.playVertex('W', null).ok).toBe(true);
    expect(session.playVertex('B', null).ok).toBe(true);
    session.disputeScoring();
    const recapture = session.playVertex('W', [2, 1]);
    if (rulesetPreset === 'japanese') expect(recapture.ok).toBe(true);
    else expect(recapture).toMatchObject({ ok: false, reason: 'superko' });
  });

  it('counts Japanese territory and prisoners and excludes private eyes in enclosed seki', () => {
    const initialStones: SetupStone[] = [];
    for (let y = 0; y < 9; y++) {
      for (let x = 0; x < 9; x++) {
        if ((x === 2 && y === 2) || (x === 6 && y === 6) || (x === 4 && y === 4)) continue;
        initialStones.push({ color: x < 4 || (x === 4 && y < 4) ? 'B' : 'W', vertex: [x, y] });
      }
    }
    const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'japanese', initialStones });
    const board = GoGameSession.create(rules).getBoard().setCaptures(1, 2).setCaptures(-1, 3);
    expect(scoreGame(board, [], rules)).toMatchObject({
      scoringSystem: 'TERRITORY', blackTerritoryPoints: 0, whiteTerritoryPoints: 0,
      neutralDamePoints: 3, blackCapturesApplied: 2, whiteCapturesApplied: 3,
      blackTotal: 2, whiteTotal: 9.5,
    });
    expect(scoreGame(board, [[8, 8], [8, 8]], { ...rules, tax: 'NONE' })).toMatchObject({
      blackTerritoryPoints: 1, whiteTerritoryPoints: 2,
      blackCapturesApplied: 3, whiteCapturesApplied: 3, blackTotal: 4, whiteTotal: 11.5,
    });
  });
});
