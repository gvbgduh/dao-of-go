import { describe, expect, it } from 'vitest';
import { createRulesConfig, GoGameSession } from '@dao-of-go/go-core';
import type { KataGoSupervisor } from '@dao-of-go/go-core/katago';
import type { StoredGame } from '@dao-of-go/shared';
import {
  createRequestAnalysisContext,
  executeBrokerQuery,
  routeStudyQuestion,
  validatePlannerQuery,
} from '../src/ai/analysis-broker.js';

function makeStudyGame(opts?: {
  readonly moves?: readonly string[];
  readonly recs?: StoredGame['turns'][number]['recommendedNextMoves'];
}): { game: StoredGame; session: GoGameSession } {
  const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
  const session = GoGameSession.create(rules);
  const seq = opts?.moves ?? ['E5', 'D5'];
  for (let i = 0; i < seq.length; i += 1) {
    const color = i % 2 === 0 ? 'B' : 'W';
    const res = session.playGtp(color, seq[i]!);
    if (!res.ok) throw new Error(`illegal fixture move ${seq[i]}`);
  }
  const moves = session.getMoves();
  const game: StoredGame = {
    schemaVersion: 1,
    gameId: 'broker_test',
    gameRevision: 2,
    latestEventId: 2,
    phase: 'playing',
    rules,
    moves,
    turns:
      moves.length >= 2
        ? [
            {
              turnId: 'turn_1',
              turnNumber: 1,
              requestId: 'r1',
              attemptId: 'a1',
              phase: 'complete',
              playerColor: 'B',
              playerMoveNumber: 1,
              playerMoveGtp: moves[0]!.gtpCoord,
              playerMoveSgf: moves[0]!.sgfCoord,
              playerCapturedCount: 0,
              playerMessage: null,
              playerAssessment: null,
              aiColor: 'W',
              aiMoveNumber: 2,
              aiMoveGtp: moves[1]!.gtpCoord,
              aiMoveSgf: moves[1]!.sgfCoord,
              aiCapturedCount: 0,
              aiAssessment: null,
              candidateShortlist: [
                {
                  candidateId: 'cand_1',
                  gtpCoord: moves[1]!.gtpCoord,
                  sgfCoord: moves[1]!.sgfCoord,
                  vertex: moves[1]!.vertex,
                  isPass: false,
                  gameRevision: 1,
                  humanPolicy: 0.4,
                  prior: 0.35,
                  winrate: 0.5,
                  scoreLead: 0.2,
                  pv: [moves[1]!.gtpCoord, 'E6', 'D6'],
                  styleTag: 'human_sl_sampled',
                },
              ],
              selectedCandidateId: 'cand_1',
              recommendedNextMoves: opts?.recs ?? [
                { gtpCoord: 'E6', scoreLead: 1.5, winrate: 0.55, pv: ['E6', 'D6', 'F5'] },
                { gtpCoord: 'F5', scoreLead: 0.8, winrate: 0.52, pv: ['F5'] },
              ],
              aiMessage: 'Let us play.',
              aiMood: 'calm',
              aiCoaching: null,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ]
        : [],
    banterHistory: [],
    settings: {
      flow: 'tutor',
      opponentMode: 'ai',
      engineMode: 'katago_human_sl',
      personaId: 'mentor_default',
      humanSLProfile: 'rank_10k',
      explicitRankOverride: null,
      theme: 'classic',
      spoilerSettings: { spoilersEnabled: false },
      aiConfig: { providerId: 'openai_api', model: 'm1', thinkingLevel: null },
      coachingFrequency: 'active',
      enrichedAnalysis: true,
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  return { game, session };
}

describe('analysis-broker', () => {
  it('routes common study questions deterministically without needing planner', () => {
    const { game, session } = makeStudyGame();

    expect(routeStudyQuestion({ game, session, question: 'Why E6?', unassistedMode: false })).toEqual({
      kind: 'explainRecommendation',
      moves: ['E6'],
      source: 'deterministic',
    });
    // Works even when stored recs were cleared (e.g., after Undo or Move 0).
    const clearedGame = { ...game, turns: game.turns.map((t) => ({ ...t, recommendedNextMoves: undefined })) };
    expect(routeStudyQuestion({ game: clearedGame, session, question: 'Explain D4', unassistedMode: false })).toEqual({
      kind: 'explainRecommendation',
      moves: ['D4'],
      source: 'deterministic',
    });
    expect(routeStudyQuestion({ game, session, question: 'Compare E6 vs F5', unassistedMode: false })).toEqual({
      kind: 'compareAlternatives',
      moves: ['E6', 'F5'],
      source: 'deterministic',
    });
    expect(routeStudyQuestion({ game, session, question: 'Why pass now?', unassistedMode: false })).toEqual({
      kind: 'explainRecommendation',
      moves: ['PASS'],
      source: 'deterministic',
    });
    expect(routeStudyQuestion({ game, session, question: 'Why did you play D5 (Move 2)?', unassistedMode: false })).toEqual({
      kind: 'explainPlayedMove',
      moveNumber: 2,
      moves: ['D5'],
      source: 'deterministic',
    });
    expect(routeStudyQuestion({ game, session, question: 'What if E6 -> D6 -> F5?', unassistedMode: false })).toEqual({
      kind: 'evaluateVariation',
      moves: undefined,
      variation: ['E6', 'D6', 'F5'],
      source: 'deterministic',
    });
  });

  it('preserves displayed-recommendation precedence and notes fresh search shifts', async () => {
    const { game, session } = makeStudyGame({
      recs: [{ gtpCoord: 'E6', scoreLead: 1.5, winrate: 0.55, pv: ['E6', 'D6', 'F5'] }],
    });
    const ctx = createRequestAnalysisContext({
      game,
      session,
      unassistedMode: false,
      recommendationProfile: 'superhuman',
      isGpu: true,
    });
    const hp = new Array<number>(82).fill(0);
    hp[4 * 9 + 5] = 0.4; // F5 intuitive human contrast
    const ev = await executeBrokerQuery({
      ctx,
      query: { kind: 'explainRecommendation', moves: ['E6'] },
      baseline: {
        rootInfo: { visits: 200, winrate: 0.58, scoreLead: 2.5 },
        moveInfos: [
          { move: 'G7', visits: 120, winrate: 0.58, scoreLead: 2.5, order: 0, pv: ['G7'] },
          { move: 'E6', visits: 50, winrate: 0.53, scoreLead: 1.0, order: 1, pv: ['E6', 'F6'] },
        ],
        humanPolicy: hp,
      },
      kataGo: null,
    });
    expect(ev.status).toBe('ok');
    expect(ev.branches?.[0]?.move).toBe('E6');
    expect(ev.branches?.[0]?.source).toBe('displayed');
    expect(ev.branches?.[0]?.continuation).toEqual(['E6', 'D6', 'F5']);
    expect(ev.disagreementNote).toContain('G7');
  });

  it('blocks recommendation disclosure and bands output in unassisted mode', async () => {
    const { game, session } = makeStudyGame();
    const ctx = createRequestAnalysisContext({
      game,
      session,
      unassistedMode: true,
      recommendationProfile: 'superhuman',
      isGpu: false,
    });

    const rejected = await executeBrokerQuery({
      ctx,
      query: { kind: 'explainRecommendation', moves: ['E6'] },
      baseline: null,
      kataGo: null,
    });
    expect(rejected.status).toBe('rejected');
    expect(rejected.redactedForUnassisted).toBe(true);

    const compared = await executeBrokerQuery({
      ctx,
      query: { kind: 'compareAlternatives', moves: ['E6'] },
      baseline: {
        rootInfo: { visits: 100, winrate: 0.6, scoreLead: 4.0 },
        moveInfos: [
          { move: 'G7', visits: 70, winrate: 0.6, scoreLead: 4.0, order: 0, pv: ['G7', 'F7'] },
          { move: 'E6', visits: 20, winrate: 0.4, scoreLead: -1.5, order: 1, pv: ['E6', 'F5'] },
        ],
      },
      kataGo: null,
    });
    expect(compared.details[0]).toContain('E6: blunder');
    expect(compared.details[0]).not.toContain('pts');
    expect(compared.details[0]).not.toContain('G7');
    expect(compared.details[0]).not.toContain('F5');
  });

  it('handles illegal variation stop, double pass, and original mover perspective math', async () => {
    // White to move after single Black move E5.
    const { game, session } = makeStudyGame({ moves: ['E5'] });
    const ctx = createRequestAnalysisContext({
      game,
      session,
      unassistedMode: false,
      recommendationProfile: 'superhuman',
      isGpu: false,
    });
    const fakeKataGo = {
      async analyzePosition() {
        // KataGo reports Black +6.0 => from White's (original mover) perspective, White is -6.0 (Black comfortable edge).
        return { rootInfo: { visits: 40, winrate: 0.72, scoreLead: 6.0 }, moveInfos: [] };
      },
    } as unknown as KataGoSupervisor;

    const varEv = await executeBrokerQuery({
      ctx,
      query: { kind: 'evaluateVariation', variation: ['D5', 'E5', 'F5'] }, // E5 is already occupied -> stops at ply 2!
      baseline: null,
      kataGo: fakeKataGo,
    });
    expect(varEv.status).toBe('partial');
    expect(varEv.headline).toBe('Variation D5');
    expect(varEv.details.some((d) => d.includes('illegal move E5'))).toBe(true);
    expect(varEv.details.some((d) => d.includes('Black holds a comfortable edge'))).toBe(true);

    // Double pass terminates cleanly without calling kataGo leaf eval.
    let calledOnScoring = false;
    const scoringEv = await executeBrokerQuery({
      ctx: createRequestAnalysisContext({
        game,
        session,
        unassistedMode: false,
        recommendationProfile: 'superhuman',
        isGpu: false,
      }),
      query: { kind: 'evaluateVariation', variation: ['PASS', 'PASS'] },
      baseline: null,
      kataGo: {
        async analyzePosition() {
          calledOnScoring = true;
          return { rootInfo: { visits: 1, winrate: 0.5, scoreLead: 0 }, moveInfos: [] };
        },
      } as unknown as KataGoSupervisor,
    });
    expect(scoringEv.status).toBe('ok');
    expect(calledOnScoring).toBe(false);
    expect(scoringEv.details.some((d) => d.includes('scoring'))).toBe(true);
  });

  it('validates planner proposals against bounds, caps, and unassisted allowlist', () => {
    const { game, session } = makeStudyGame();
    expect(
      validatePlannerQuery({
        rawQuery: { kind: 'compareAlternatives', moves: ['G7'] },
        game,
        session,
        question: 'Is my shape okay?',
        unassistedMode: true,
      }),
    ).toBeNull();
    expect(
      validatePlannerQuery({
        rawQuery: { kind: 'compareAlternatives', moves: ['G7'] },
        game,
        session,
        question: 'What about G7?',
        unassistedMode: true,
      }),
    ).toEqual({ kind: 'compareAlternatives', moves: ['G7'], source: 'planner' });
    expect(
      validatePlannerQuery({
        rawQuery: { kind: 'evaluateVariation', variation: ['E6', 'F6', 'G6', 'H6', 'J6', 'K6', 'A1'] },
        game,
        session,
        question: 'Show me a line',
        unassistedMode: false,
      })?.variation?.length,
    ).toBeLessThanOrEqual(6);
  });

  it('enforces CPU/GPU probe caps and expired deadlines', async () => {
    const { game, session } = makeStudyGame();
    let probes = 0;
    const fakeKataGo = {
      async probeCandidateMoves() {
        probes += 1;
        return { rootInfo: { visits: 40, winrate: 0.5, scoreLead: 0 }, moveInfos: [] };
      },
    } as unknown as KataGoSupervisor;

    const cpuCtx = createRequestAnalysisContext({
      game,
      session,
      unassistedMode: false,
      recommendationProfile: 'superhuman',
      isGpu: false,
    });
    cpuCtx.probeCount = 2;
    await executeBrokerQuery({
      ctx: cpuCtx,
      query: { kind: 'compareAlternatives', moves: ['A1'] },
      baseline: null,
      kataGo: fakeKataGo,
    });
    expect(probes).toBe(0);

    const expiredCtx = createRequestAnalysisContext({
      game,
      session,
      unassistedMode: false,
      recommendationProfile: 'superhuman',
      isGpu: true,
      deadlineMs: Date.now() - 10,
    });
    await executeBrokerQuery({
      ctx: expiredCtx,
      query: { kind: 'compareAlternatives', moves: ['A1'] },
      baseline: null,
      kataGo: fakeKataGo,
    });
    expect(probes).toBe(0);
  });
});
