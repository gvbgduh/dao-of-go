import { describe, expect, it } from 'vitest';
import { createRulesConfig, GoGameSession } from '@dao-of-go/go-core';
import type { StoredGame, TurnRecord } from '@dao-of-go/shared';
import {
  buildRetrospectiveMoveIntentBrief,
  formatMoveIntentBriefForPrompt,
} from '../src/ai/intent-card.js';

function makeGameWithAiTurn(opts: {
  readonly engineMode: StoredGame['settings']['engineMode'];
  readonly shortlistScoreLead: number | null;
  readonly altScoreLead: number | null;
  readonly offlineAiAssessmentScoreLoss?: number | null;
}): { game: StoredGame; targetTurn: TurnRecord } {
  const rules = createRulesConfig({ boardSize: 9, komi: 7.5 });
  const session = GoGameSession.create(rules);
  const p1 = session.playGtp('B', 'E5');
  const a1 = session.playGtp('W', 'D5');
  if (!p1.ok || !a1.ok) throw new Error('expected legal moves');

  const targetTurn: TurnRecord = {
    turnId: 'turn_1',
    turnNumber: 1,
    requestId: 'r1',
    attemptId: 'att1',
    phase: 'complete',
    playerColor: 'B',
    playerMoveNumber: 1,
    playerMoveGtp: 'E5',
    playerMoveSgf: p1.move.sgfCoord,
    playerCapturedCount: 0,
    playerMessage: null,
    playerAssessment: null,
    aiColor: 'W',
    aiMoveNumber: 2,
    aiMoveGtp: 'D5',
    aiMoveSgf: a1.move.sgfCoord,
    aiCapturedCount: 0,
    aiAssessment: {
      assessorTier: 'offline_demo',
      engineMode: 'offline_demo',
      humanSLProfile: 'rank_10k',
      moveQuality: null,
      unknownReason: 'offline_demo',
      winrateBefore: null,
      winrateAfter: null,
      scoreLeadBefore: null,
      scoreLeadAfter: null,
      scoreLoss: opts.offlineAiAssessmentScoreLoss ?? 9.9, // MUST be ignored!
      humanPolicy: null,
      playedMoveVisits: null,
      topPlayerAlternatives: [],
      tacticalFacts: a1.tacticalFacts,
    },
    candidateShortlist: [
      {
        candidateId: 'cand_1',
        gtpCoord: 'D5',
        sgfCoord: a1.move.sgfCoord,
        vertex: a1.move.vertex,
        isPass: false,
        gameRevision: 1,
        humanPolicy: 0.35,
        prior: 0.3,
        winrate: 0.5,
        scoreLead: opts.shortlistScoreLead,
        pv: ['D5', 'E6', 'D6'],
        styleTag: 'human_sl_sampled',
      },
      {
        candidateId: 'cand_2',
        gtpCoord: 'F5',
        sgfCoord: 'fe',
        vertex: [5, 4],
        isPass: false,
        gameRevision: 1,
        humanPolicy: 0.1,
        prior: 0.2,
        winrate: 0.58,
        scoreLead: opts.altScoreLead,
        pv: ['F5'],
        styleTag: 'engine_strong',
      },
    ],
    selectedCandidateId: 'cand_1',
    aiMessage: 'Testing.',
    aiMood: 'calm',
    aiCoaching: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const game: StoredGame = {
    schemaVersion: 1,
    gameId: 'intent_test',
    gameRevision: 2,
    latestEventId: 2,
    phase: 'playing',
    rules,
    moves: [p1.move, a1.move],
    turns: [targetTurn],
    banterHistory: [],
    settings: {
      flow: 'tutor',
      opponentMode: 'ai',
      engineMode: opts.engineMode,
      personaId: 'mentor_default',
      humanSLProfile: 'rank_10k',
      explicitRankOverride: null,
      theme: 'classic',
      spoilerSettings: { spoilersEnabled: false },
      aiConfig: { providerId: 'offline_demo', model: null, thinkingLevel: null },
      coachingFrequency: 'active',
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  return { game, targetTurn };
}

describe('intent-card', () => {
  it('computes strongScoreLoss strictly from shortlist scores and ignores offline aiAssessment', () => {
    const { game, targetTurn } = makeGameWithAiTurn({
      engineMode: 'katago_human_sl',
      shortlistScoreLead: -1.5,
      altScoreLead: 2.0,
      offlineAiAssessmentScoreLoss: 12.3,
    });
    const brief = buildRetrospectiveMoveIntentBrief({ game, targetTurn });
    expect(brief).not.toBeNull();
    expect(brief!.strongScoreLoss).toBeCloseTo(3.5);
    expect(brief!.acceptedTradeoff).toContain('gamble');
    expect(brief!.continuation).toEqual(['D5', 'E6', 'D6']);
    expect(brief!.urgencyContext).toBe('local_development');
    expect(brief!.confidenceNote).toContain('Reconstructed');

    const unassistedText = formatMoveIntentBriefForPrompt(brief!, { unassisted: true });
    expect(unassistedText).not.toContain('D5, then E6, then D6');
    const assistedText = formatMoveIntentBriefForPrompt(brief!, { unassisted: false });
    expect(assistedText).toContain('D5, then E6, then D6');
  });

  it('keeps strongScoreLoss null when shortlist lacks engine scoreLead (offline_demo)', () => {
    const { game, targetTurn } = makeGameWithAiTurn({
      engineMode: 'offline_demo',
      shortlistScoreLead: null,
      altScoreLead: null,
    });
    const brief = buildRetrospectiveMoveIntentBrief({ game, targetTurn });
    expect(brief).not.toBeNull();
    expect(brief!.strongScoreLoss).toBeNull();
    expect(brief!.acceptedTradeoff).toBeNull();
    expect(brief!.confidenceNote).toContain('No comparable engine score gap');
  });

  it('only emits ownership zone shifts when snapshotsCompatible is true', () => {
    const { game, targetTurn } = makeGameWithAiTurn({
      engineMode: 'katago_human_sl',
      shortlistScoreLead: 0,
      altScoreLead: 0.5,
    });
    const beforeOwn = new Array<number>(81).fill(0);
    const afterOwn = new Array<number>(81).fill(0);
    // White-owned bottom-left (x=0..2, y=6..8) -> negative values (since Black=+1, White=-1).
    for (let y = 6; y <= 8; y += 1) {
      for (let x = 0; x <= 2; x += 1) {
        afterOwn[y * 9 + x] = -0.5;
      }
    }
    const incompatible = buildRetrospectiveMoveIntentBrief({
      game,
      targetTurn,
      beforeAiAnalysis: { ownership: beforeOwn },
      afterAiAnalysis: { ownership: afterOwn },
      snapshotsCompatible: false,
    });
    expect(incompatible!.whatChanged.some((w) => w.includes('influence'))).toBe(false);

    const compatible = buildRetrospectiveMoveIntentBrief({
      game,
      targetTurn,
      beforeAiAnalysis: { ownership: beforeOwn },
      afterAiAnalysis: { ownership: afterOwn },
      snapshotsCompatible: true,
    });
    expect(compatible!.whatChanged.some((w) => w.includes('bottom-left'))).toBe(true);
  });

  it('distinguishes White upper-left vs bottom-left ownership shifts and sanitizes empty coords in unassisted whatChanged', () => {
    const { game, targetTurn } = makeGameWithAiTurn({
      engineMode: 'katago_human_sl',
      shortlistScoreLead: 0,
      altScoreLead: 0.5,
    });
    const beforeOwn = new Array<number>(81).fill(0);
    const afterUpperOwn = new Array<number>(81).fill(0);
    // White-owned upper-left (x=0..2, y=0..2) -> negative ownership values.
    for (let y = 0; y <= 2; y += 1) {
      for (let x = 0; x <= 2; x += 1) {
        afterUpperOwn[y * 9 + x] = -0.5;
      }
    }
    const upperBrief = buildRetrospectiveMoveIntentBrief({
      game,
      targetTurn,
      beforeAiAnalysis: { ownership: beforeOwn },
      afterAiAnalysis: { ownership: afterUpperOwn },
      snapshotsCompatible: true,
    });
    expect(upperBrief!.whatChanged.some((w) => w.includes('upper-left'))).toBe(true);
    expect(upperBrief!.whatChanged.some((w) => w.includes('bottom-left'))).toBe(false);

    const session = GoGameSession.replayFromPrefix(game.rules, game.moves, { targetPhase: 'playing' });
    const briefWithEmptyCoord = {
      ...upperBrief!,
      whatChanged: ['kept D5 connected and eyed A9 as a follow-up'],
    };
    const sanitized = formatMoveIntentBriefForPrompt(briefWithEmptyCoord, {
      unassisted: true,
      session,
    });
    expect(sanitized).toContain('D5');
    expect(sanitized).not.toContain('A9');
    expect(sanitized).not.toContain('What might happen next');
  });
});
