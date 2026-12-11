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
    if (rulesetPreset === 'aga') {
      expect(session.getPhase()).toBe('playing');
    } else {
      expect(session.getPhase()).toBe('scoring');
      session.disputeScoring();
    }
    const recapture = session.playVertex('W', [2, 1]);
    if (rulesetPreset === 'japanese') expect(recapture.ok).toBe(true);
    else expect(recapture).toMatchObject({ ok: false, reason: 'superko' });
  });

  it('enforces AGA pass stones, White final pass, dispute preservation, and SGF round-trip', () => {
    const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'aga' });
    const session = GoGameSession.create(rules);

    expect(session.playGtp('B', 'D4')).toMatchObject({ ok: true, enteredScoring: false });
    expect(session.playGtp('W', 'pass')).toMatchObject({ ok: true, enteredScoring: false });
    expect(session.getCaptures()).toEqual({ B: 1, W: 0 });

    // Black passing after White does NOT end an AGA game; White must make the final pass.
    expect(session.playGtp('B', 'pass')).toMatchObject({ ok: true, enteredScoring: false });
    expect(session.getPhase()).toBe('playing');
    expect(session.getCaptures()).toEqual({ B: 1, W: 1 });

    expect(session.playGtp('W', 'pass')).toMatchObject({ ok: true, enteredScoring: true });
    expect(session.getPhase()).toBe('scoring');
    expect(session.getCaptures()).toEqual({ B: 2, W: 1 });
    expect(session.getPassStones()).toEqual({ B: 2, W: 1 });

    // Dispute resets pass streak while preserving awarded pass stones.
    session.disputeScoring();
    expect(session.getPhase()).toBe('playing');
    expect(session.getCaptures()).toEqual({ B: 2, W: 1 });
    expect(session.playGtp('B', 'pass')).toMatchObject({ ok: true, enteredScoring: false });
    expect(session.playGtp('W', 'pass')).toMatchObject({ ok: true, enteredScoring: true });
    expect(session.getCaptures()).toEqual({ B: 3, W: 2 });

    // SGF round-trip preserves AGA ruleset and pass-stone state across replay.
    const sgf = exportGameToSgf({ rules, moves: session.getMoves() });
    expect(sgf).toContain('RU[AGA]');
    const parsed = parseSgfToGame(sgf);
    expect(parsed.rules).toEqual(rules);
    const replayed = GoGameSession.replayFromPrefix(parsed.rules, parsed.moves);
    expect(replayed.getPhase()).toBe('scoring');
    expect(replayed.getCaptures()).toEqual({ B: 3, W: 2 });

    // Area scoring matches territory + captures + pass stones under White final pass.
    const areaScore = scoreGame(replayed.getBoard(), [], rules);
    expect(areaScore.blackTotal - areaScore.whiteTotal).toBe(
      (80 + 3) - (0 + 2 + 7.5),
    );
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

  it('recognizes 0+0+2 shared-eye seki and excludes 2+2+1 two-eyed groups under Japanese rules', () => {
    // 0+0+2 enclosed seki: Black (top/left) and White (bottom/right) share two liberties [4,4] and [5,4], 0 private eyes.
    const zeroEyeStones: SetupStone[] = [];
    for (let y = 0; y < 9; y++) {
      for (let x = 0; x < 9; x++) {
        if ((x === 4 && y === 4) || (x === 5 && y === 4)) continue;
        zeroEyeStones.push({ color: y < 4 || (y === 4 && x < 4) ? 'B' : 'W', vertex: [x, y] });
      }
    }
    const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'japanese', initialStones: zeroEyeStones });
    const zeroEyeBoard = GoGameSession.create(rules).getBoard();
    expect(scoreGame(zeroEyeBoard, [], rules)).toMatchObject({
      blackTerritoryPoints: 0,
      whiteTerritoryPoints: 0,
      neutralDamePoints: 2,
    });

    // 2+2+1: each chain has 2 independent private eyes plus 1 shared dame -> alive with territory, not seki.
    const twoEyeStones: SetupStone[] = [];
    for (let y = 0; y < 9; y++) {
      for (let x = 0; x < 9; x++) {
        const isBlackEye = (x === 1 && y === 1) || (x === 2 && y === 2);
        const isWhiteEye = (x === 6 && y === 6) || (x === 7 && y === 7);
        const isDame = x === 4 && y === 4;
        if (isBlackEye || isWhiteEye || isDame) continue;
        twoEyeStones.push({ color: x < 4 || (x === 4 && y < 4) ? 'B' : 'W', vertex: [x, y] });
      }
    }
    const twoEyeBoard = GoGameSession.create(
      createRulesConfig({ boardSize: 9, rulesetPreset: 'japanese', initialStones: twoEyeStones }),
    ).getBoard();
    expect(scoreGame(twoEyeBoard, [], rules)).toMatchObject({
      blackTerritoryPoints: 2,
      whiteTerritoryPoints: 2,
      neutralDamePoints: 1,
    });
  });
});
