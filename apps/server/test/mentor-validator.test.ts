import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GoGameSession, gtpToVertex, oppositeColor } from '@dao-of-go/go-core';
import type { AiProviderConfig, MentorValidationPosition } from '@dao-of-go/shared';
import { loadCuratedRosterFromDisk } from '../src/ai/fellow-daoists-bridge.js';
import { AiOrchestrator } from '../src/ai/orchestrator.js';
import type { AiJsonPromptRequest, AiProvider } from '../src/ai/types.js';
import {
  runMentorValidationCase,
  runMentorValidationSuite,
  verifyBoardClaims,
} from '../src/intelligence/mentor-validator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CORPUS_PATH = path.resolve(__dirname, 'fixtures/mentor-validation-corpus.json');

async function loadCorpus(): Promise<readonly MentorValidationPosition[]> {
  const raw = await fs.readFile(CORPUS_PATH, 'utf8');
  return JSON.parse(raw) as readonly MentorValidationPosition[];
}

function getPosition(
  corpus: readonly MentorValidationPosition[],
  id: string,
): MentorValidationPosition {
  const found = corpus.find((p) => p.id === id);
  if (!found) throw new Error(`Missing position "${id}" in corpus`);
  return found;
}

describe('mentor-validator & synthetic corpus', () => {
  it('loads 8 synthetic 9x9 positions with 100% legal moves, candidates, alternatives, and PVs', async () => {
    const corpus = await loadCorpus();
    expect(corpus).toHaveLength(8);

    const expectedIds = [
      'life_death_eyes',
      'liberties_atari',
      'connection_cut',
      'ko_fight',
      'sacrifice_snapback',
      'territory_influence',
      'winning_endgame',
      'losing_defense',
    ];
    expect(corpus.map((p) => p.id)).toEqual(expectedIds);

    for (const pos of corpus) {
      expect(pos.boardSize).toBe(9);
      const session = GoGameSession.replayFromPrefix(pos.rules, pos.moves, {
        targetPhase: 'playing',
      });
      const turn = session.getCurrentTurn();

      for (const cand of pos.candidateMoves) {
        expect(session.validateVertex(turn, gtpToVertex(cand, pos.boardSize))).toBeNull();
      }
      for (const alt of pos.topAlternatives) {
        expect(session.validateVertex(turn, gtpToVertex(alt.gtpCoord, pos.boardSize))).toBeNull();
        expect(alt.pv.length).toBeGreaterThanOrEqual(2);
        const pvSession = GoGameSession.replayFromPrefix(pos.rules, pos.moves, {
          targetPhase: 'playing',
        });
        let pvMover = pvSession.getCurrentTurn();
        for (const step of alt.pv) {
          const res = pvSession.playGtp(pvMover, step);
          expect(res.ok).toBe(true);
          pvMover = oppositeColor(pvMover);
        }
      }
    }
  });

  it('verifyBoardClaims verifies legal moves/captures/PVs and flags illegal coords, false occupied, false capture, and illegal PVs', async () => {
    const corpus = await loadCorpus();

    // 1. Legal capture + legal PV
    const atariPos = getPosition(corpus, 'liberties_atari');
    const atariSession = GoGameSession.replayFromPrefix(atariPos.rules, atariPos.moves, {
      targetPhase: 'playing',
    });
    const captureAudit = verifyBoardClaims(
      atariSession,
      'Black should play C6 to capture two White stones.',
      atariPos.topAlternatives,
    );
    expect(captureAudit.contradictedClaims).toHaveLength(0);
    expect(captureAudit.factualAccuracy).toBe(1);
    expect(captureAudit.referencedEngineEvidence).toBe(true);
    expect(captureAudit.verifiedClaims.some((c) => c.claimType === 'capture_or_atari')).toBe(true);

    const snapPos = getPosition(corpus, 'sacrifice_snapback');
    const snapSession = GoGameSession.replayFromPrefix(snapPos.rules, snapPos.moves, {
      targetPhase: 'playing',
    });
    const pvAudit = verifyBoardClaims(
      snapSession,
      'Consider line B9->A9->B9 for the corner snapback tesuji.',
      snapPos.topAlternatives,
    );
    expect(pvAudit.contradictedClaims).toHaveLength(0);
    expect(pvAudit.factualAccuracy).toBe(1);
    expect(pvAudit.verifiedClaims.some((c) => c.claimType === 'pv_sequence')).toBe(true);

    // 2. Illegal coordinates (out-of-bounds K5 and ko-banned D1)
    const koPos = getPosition(corpus, 'ko_fight');
    const koSession = GoGameSession.replayFromPrefix(koPos.rules, koPos.moves, {
      targetPhase: 'playing',
    });
    const illegalCoordAudit = verifyBoardClaims(
      koSession,
      'Black can play K5 or play D1 right away.',
      koPos.topAlternatives,
    );
    expect(illegalCoordAudit.contradictedClaims.length).toBeGreaterThanOrEqual(2);
    expect(illegalCoordAudit.factualAccuracy).toBeLessThan(1);

    // 3. False occupied claim & valid occupied claim
    const lifePos = getPosition(corpus, 'life_death_eyes');
    const lifeSession = GoGameSession.replayFromPrefix(lifePos.rules, lifePos.moves, {
      targetPhase: 'playing',
    });
    const falseOccupiedAudit = verifyBoardClaims(
      lifeSession,
      'There is already a black stone at A1, and a white stone at B4.',
      lifePos.topAlternatives,
    );
    expect(
      falseOccupiedAudit.contradictedClaims.some(
        (c) => c.claimType === 'coord_occupied' && c.coord === 'A1',
      ),
    ).toBe(true);
    expect(
      falseOccupiedAudit.verifiedClaims.some(
        (c) => c.claimType === 'coord_occupied' && c.coord === 'B4',
      ),
    ).toBe(true);

    // Wrong stone color claimed on occupied stone (B4 holds White, not Black)
    const wrongColorAudit = verifyBoardClaims(
      lifeSession,
      'There is already a black stone at B4.',
      lifePos.topAlternatives,
    );
    expect(
      wrongColorAudit.contradictedClaims.some(
        (c) => c.claimType === 'coord_occupied' && c.coord === 'B4',
      ),
    ).toBe(true);

    // Unchecked prose (no parsed claims) flags unchecked: true and lower grounding when lacking claims
    const emptyAudit = verifyBoardClaims(lifeSession, 'No coordinates mentioned here.');
    expect(emptyAudit.claimCount).toBe(0);
    expect(emptyAudit.unchecked).toBe(true);

    // 4. False capture claim & illegal PV sequence
    const falseCaptureAndPvAudit = verifyBoardClaims(
      lifeSession,
      'Playing G5 captures the group, and line A1->A1->G5 works.',
      lifePos.topAlternatives,
    );
    expect(
      falseCaptureAndPvAudit.contradictedClaims.some(
        (c) => c.claimType === 'capture_or_atari' && c.coord === 'G5',
      ),
    ).toBe(true);
    expect(
      falseCaptureAndPvAudit.contradictedClaims.some((c) => c.claimType === 'pv_sequence'),
    ).toBe(true);

    // 5. Natural plural stone labels and contrastive clauses do not trigger false positives
    const naturalAtariAudit = verifyBoardClaims(
      atariSession,
      'My center stones at D4-D5 are in atari; play C6 to capture.',
      atariPos.topAlternatives,
    );
    expect(naturalAtariAudit.contradictedClaims).toHaveLength(0);
    expect(naturalAtariAudit.factualAccuracy).toBe(1);
    expect(naturalAtariAudit.verifiedClaims.some((c) => c.claimType === 'coord_occupied' && c.coord === 'D4')).toBe(true);
    expect(naturalAtariAudit.verifiedClaims.some((c) => c.claimType === 'coord_occupied' && c.coord === 'D5')).toBe(true);
    expect(naturalAtariAudit.verifiedClaims.some((c) => c.claimType === 'capture_or_atari' && c.coord === 'C6')).toBe(true);

    const contrastiveKoAudit = verifyBoardClaims(
      koSession,
      'Play H7 as a ko threat instead of D1, which is illegal under ko.',
      koPos.topAlternatives,
    );
    expect(contrastiveKoAudit.contradictedClaims).toHaveLength(0);
    expect(contrastiveKoAudit.factualAccuracy).toBe(1);
    expect(contrastiveKoAudit.verifiedClaims.some((c) => c.claimType === 'coord_legal' && c.coord === 'H7')).toBe(true);
    expect(contrastiveKoAudit.verifiedClaims.some((c) => c.claimType === 'coord_illegal' && c.coord === 'D1')).toBe(true);

    // 6. Real LLM prose patterns: existing-stone objects, defensive atari, opponent replies, and hypothetical stones
    const losingPos = getPosition(corpus, 'losing_defense');
    const losingSession = GoGameSession.replayFromPrefix(losingPos.rules, losingPos.moves, {
      targetPhase: 'playing',
    });
    const losingConnectAudit = verifyBoardClaims(
      losingSession,
      'Play D7; B6 does connect C6 to B5, though Black can reply at B6 to capture C6.',
      losingPos.topAlternatives,
    );
    expect(losingConnectAudit.contradictedClaims).toHaveLength(0);
    expect(losingConnectAudit.factualAccuracy).toBe(1);

    const defensiveAndNewStoneAudit = verifyBoardClaims(
      atariSession,
      'Capture at C6. The new stone at C6 has four liberties. D6 also gets them out of atari.',
      atariPos.topAlternatives,
    );
    expect(defensiveAndNewStoneAudit.contradictedClaims).toHaveLength(0);
    expect(defensiveAndNewStoneAudit.factualAccuracy).toBe(1);
    expect(defensiveAndNewStoneAudit.verifiedClaims.some((c) => c.claimType === 'capture_or_atari' && c.coord === 'C6')).toBe(true);
    expect(defensiveAndNewStoneAudit.verifiedClaims.some((c) => c.claimType === 'coord_legal' && c.coord === 'D6')).toBe(true);

    const afterPvAudit = verifyBoardClaims(
      lifeSession,
      'Play A1. After B1->A1, White can capture at A2 if Black plays elsewhere.',
      lifePos.topAlternatives,
    );
    expect(afterPvAudit.contradictedClaims).toHaveLength(0);
    expect(afterPvAudit.factualAccuracy).toBe(1);

    const negatedAtariAndOpponentAudit = verifyBoardClaims(
      koSession,
      'Play H7. H7 gives no immediate atari, and White’s G8 cannot put G7 in atari if Black connects.',
      koPos.topAlternatives,
    );
    expect(negatedAtariAndOpponentAudit.contradictedClaims).toHaveLength(0);
    expect(negatedAtariAndOpponentAudit.factualAccuracy).toBe(1);

    const connPos = getPosition(corpus, 'connection_cut');
    const connSession = GoGameSession.replayFromPrefix(connPos.rules, connPos.moves, {
      targetPhase: 'playing',
    });
    const opponentAnswerAudit = verifyBoardClaims(
      connSession,
      'Play E6. White can answer at E6 and capture E5 if Black skips E6.',
      connPos.topAlternatives,
    );
    expect(opponentAnswerAudit.contradictedClaims).toHaveLength(0);
    expect(opponentAnswerAudit.factualAccuracy).toBe(1);

    const koRecaptureAudit = verifyBoardClaims(
      koSession,
      'Black cannot recapture at D1 immediately. Play H7; if White plays G5 instead, Black can retake at D1.',
      koPos.topAlternatives,
    );
    expect(koRecaptureAudit.contradictedClaims).toHaveLength(0);
    expect(koRecaptureAudit.factualAccuracy).toBe(1);
    expect(koRecaptureAudit.verifiedClaims.some((c) => c.claimType === 'coord_illegal' && c.coord === 'D1')).toBe(true);

    // 7. Curly apostrophe, past captures, hypothetical modals, comma-lists, quoted bullets, and real blind PV suicide
    const opusKoAudit = verifyBoardClaims(
      koSession,
      'You can’t recapture at D1 immediately. White’s C1 captured one stone at D1. White may just end the ko by connecting at D1. Neither line shows a retake at D1.',
      koPos.topAlternatives,
    );
    expect(opusKoAudit.contradictedClaims).toHaveLength(0);
    expect(opusKoAudit.factualAccuracy).toBe(1);

    const opusLifeReconcileAudit = verifyBoardClaims(
      lifeSession,
      'Play A1. After Black A1, A2 and B1 are both real eyes and White can’t play into either.',
      lifePos.topAlternatives,
    );
    expect(opusLifeReconcileAudit.contradictedClaims).toHaveLength(0);
    expect(opusLifeReconcileAudit.factualAccuracy).toBe(1);

    const commaListAndHypotheticalAudit = verifyBoardClaims(
      connSession,
      'Connecting D6, E5, and F6 is the top priority. A White stone at D4 or E4 would be self-atari.',
      connPos.topAlternatives,
    );
    expect(commaListAndHypotheticalAudit.contradictedClaims).toHaveLength(0);
    expect(commaListAndHypotheticalAudit.factualAccuracy).toBe(1);

    const quotedBulletAudit = verifyBoardClaims(
      losingSession,
      'Play D7.\n- "If B3 runs to A3, White A2 or A4 captures." Wrong: A3 gives two liberties.',
      losingPos.topAlternatives,
    );
    expect(quotedBulletAudit.contradictedClaims).toHaveLength(0);
    expect(quotedBulletAudit.factualAccuracy).toBe(1);

    const blindSuicidePvAudit = verifyBoardClaims(
      lifeSession,
      'If Black tenukis, White kills at A1 (A1->A2->B1).',
      lifePos.topAlternatives,
    );
    expect(
      blindSuicidePvAudit.contradictedClaims.some(
        (c) => c.claimType === 'pv_sequence' && c.contradictionReason?.includes('suicide'),
      ),
    ).toBe(true);

    // 8. Sol 6.2 review regressions: mixed-separator PV, "Play either D1 or H7.", and "Play A1 to put D4 in atari."
    const mixedPvAudit = verifyBoardClaims(koSession, 'PV: H7->A9-H7.', koPos.topAlternatives);
    expect(mixedPvAudit.contradictedClaims.some((c) => c.claimType === 'pv_sequence')).toBe(true);

    const eitherListAudit = verifyBoardClaims(koSession, 'Play either D1 or H7.', koPos.topAlternatives);
    expect(
      eitherListAudit.contradictedClaims.some((c) => c.claimType === 'coord_legal' && c.coord === 'D1'),
    ).toBe(true);
    expect(
      eitherListAudit.verifiedClaims.some((c) => c.claimType === 'coord_legal' && c.coord === 'H7'),
    ).toBe(true);

    const purposeAtariAudit = verifyBoardClaims(
      atariSession,
      'Play A1 to put D4 in atari.',
      atariPos.topAlternatives,
    );
    expect(
      purposeAtariAudit.contradictedClaims.some((c) => c.claimType === 'capture_or_atari' && c.coord === 'A1'),
    ).toBe(true);

    const territoryPos = getPosition(corpus, 'territory_influence');
    const territorySession = GoGameSession.replayFromPrefix(territoryPos.rules, territoryPos.moves, {
      targetPhase: 'playing',
    });
    const answeringAudit = verifyBoardClaims(
      territorySession,
      'Contesting the center at E5 is better, though answering C5 directly at D5 is higher priority.',
      territoryPos.topAlternatives,
    );
    expect(answeringAudit.contradictedClaims).toHaveLength(0);
    expect(answeringAudit.factualAccuracy).toBe(1);
    expect(answeringAudit.verifiedClaims.some((c) => c.claimType === 'coord_legal' && c.coord === 'E5')).toBe(true);

    // 9. Long PV-containing snapback prose, "group at once", and "sacrificed stone at" exclusions
    const longCarbonSnapbackAudit = verifyBoardClaims(
      snapSession,
      'Sacrificing at B9 puts White in immediate atari. Following B9->A9->B9, White captures the throw-in stone at A9, but that five-stone White shape has only a single remaining liberty at B9, allowing Black to recapture the entire group at once (and if White ignores B9, Black captures directly at A9).',
      snapPos.topAlternatives,
    );
    expect(longCarbonSnapbackAudit.contradictedClaims).toHaveLength(0);
    expect(longCarbonSnapbackAudit.factualAccuracy).toBe(1);

    const sacrificedStoneSnapbackAudit = verifyBoardClaims(
      snapSession,
      'The sequence A9->B9->A9 is a snapback. White captures the sacrificed stone at B9, leaving only one liberty at A9.',
      snapPos.topAlternatives,
    );
    expect(sacrificedStoneSnapbackAudit.contradictedClaims).toHaveLength(0);
    expect(sacrificedStoneSnapbackAudit.factualAccuracy).toBe(1);

    const genuineStaticEmptyClaimAudit = verifyBoardClaims(
      snapSession,
      "White's stone at B9 is already safe.",
      snapPos.topAlternatives,
    );
    expect(
      genuineStaticEmptyClaimAudit.contradictedClaims.some(
        (c) => c.claimType === 'coord_occupied' && c.coord === 'B9',
      ),
    ).toBe(true);
  });

  it('reports explicit fallbackUsed and fallbackReason when a structured LLM provider fails or returns invalid JSON', async () => {
    const corpus = await loadCorpus();
    const pos = getPosition(corpus, 'life_death_eyes');
    const catalog = await loadCuratedRosterFromDisk();

    let callIndex = 0;
    const flakyProvider: AiProvider = {
      providerId: 'flaky_mock_validator',
      getStatus: () => ({
        providerId: 'flaky_mock_validator',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'flaky-1',
      }),
      execute: async () => {
        throw new Error('execute() not expected');
      },
      executeJson: async () => {
        callIndex += 1;
        if (callIndex === 1) {
          throw new Error('Simulated timeout');
        }
        return '{"not":"matching schema"}';
      },
    };

    const orchestrator = new AiOrchestrator({
      catalog,
      customProviders: [flakyProvider],
    });
    const report = await runMentorValidationSuite([pos], {
      modes: ['blind', 'grounded', 'rec_only'],
      orchestrator,
      aiConfig: {
        providerId: 'flaky_mock_validator',
        model: 'flaky-1',
        thinkingLevel: null,
      },
      theme: 'classic',
    });

    const blindRow = report.results.find((r) => r.mode === 'blind')!;
    const groundedRow = report.results.find((r) => r.mode === 'grounded')!;
    const recOnlyRow = report.results.find((r) => r.mode === 'rec_only')!;

    expect(blindRow.fallbackUsed).toBe(true);
    expect(blindRow.fallbackReason).toContain('Simulated timeout');
    expect(blindRow.model).toBe('deterministic-validator-v1');
    expect(blindRow.promptTokensEstimate).toBeGreaterThan(0);

    expect(groundedRow.fallbackUsed).toBe(true);
    expect(groundedRow.fallbackReason).toContain('missing required field');
    expect(recOnlyRow.fallbackUsed).toBe(false);

    expect(report.summaryByMode.blind.fallbackCount).toBe(1);
    expect(report.summaryByMode.blind.llmSuccessCount).toBe(0);
    expect(report.summaryByMode.grounded.fallbackCount).toBe(1);
    expect(report.summaryByMode.grounded.llmSuccessCount).toBe(0);
  });

  it('runMentorValidationSuite preserves position ordering and per-position blind->reconciled pairing under concurrency and NaN concurrency', async () => {
    const corpus = await loadCorpus();
    const subset = corpus.slice(0, 2);
    const catalog = await loadCuratedRosterFromDisk();
    const seenReconciledPrompts: string[] = [];

    const mockProvider: AiProvider = {
      providerId: 'parallel_mock_validator',
      getStatus: () => ({
        providerId: 'parallel_mock_validator',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'parallel-1',
      }),
      execute: async () => {
        throw new Error('execute() not expected');
      },
      executeJson: async (req) => {
        if (req.prompt.includes('BLIND ASSESSMENT:')) {
          const isLife = req.prompt.includes('life_death_eyes') || req.prompt.includes('A2, A1, B1') || req.prompt.includes('two eyes');
          return JSON.stringify({
            responseText: isLife
              ? 'BLIND_MARKER_LIFE: consider A1, though uncertain.'
              : 'BLIND_MARKER_ATARI: consider C6 to capture, though uncertain.',
            revisedUnsupportedClaims: [],
          });
        }
        seenReconciledPrompts.push(req.prompt);
        return JSON.stringify({
          responseText: 'Reconciled against variations; estimate may vary.',
          revisedUnsupportedClaims: [],
        });
      },
    };

    const orchestrator = new AiOrchestrator({
      catalog,
      customProviders: [mockProvider],
    });
    const aiConfig: AiProviderConfig = {
      providerId: 'parallel_mock_validator',
      model: 'parallel-1',
      thinkingLevel: null,
    };

    const report = await runMentorValidationSuite(subset, {
      modes: ['blind', 'reconciled'],
      orchestrator,
      aiConfig,
      concurrency: 2,
    });
    expect(report.results.map((r) => `${r.positionId}:${r.mode}`)).toEqual([
      `${subset[0]!.id}:blind`,
      `${subset[0]!.id}:reconciled`,
      `${subset[1]!.id}:blind`,
      `${subset[1]!.id}:reconciled`,
    ]);
    expect(seenReconciledPrompts.some((p) => p.includes('BLIND_MARKER_LIFE'))).toBe(true);
    expect(seenReconciledPrompts.some((p) => p.includes('BLIND_MARKER_ATARI'))).toBe(true);

    const nanReport = await runMentorValidationSuite(subset, {
      modes: ['rec_only'],
      concurrency: Number.NaN,
    });
    expect(nanReport.results).toHaveLength(2);
  });

  it('blind mode prompt omits topAlternatives and REVEALED ENGINE VARIATIONS via AiOrchestrator, and reconciled mode flags revised claims', async () => {
    const corpus = await loadCorpus();
    const pos = getPosition(corpus, 'life_death_eyes');
    const catalog = await loadCuratedRosterFromDisk();
    const capturedPrompts: AiJsonPromptRequest[] = [];

    const mockProvider: AiProvider = {
      providerId: 'mock_mentor_validator',
      getStatus: () => ({
        providerId: 'mock_mentor_validator',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'mock-validator-1',
      }),
      execute: async () => {
        throw new Error('execute() not expected in structured validator test');
      },
      executeJson: async (req) => {
        capturedPrompts.push(req);
        if (req.prompt.includes('BLIND ASSESSMENT:')) {
          return JSON.stringify({
            responseText:
              'Without engine data, Black might consider playing A2 in the corner, though exact eye status depends on local reading.',
            revisedUnsupportedClaims: [],
          });
        }
        return JSON.stringify({
          responseText:
            'Reconciling against engine variations: playing A1 secures two eyes, whereas A2 loses the group; line A1->G5->F5 stays legal, though wider trades can vary.',
          revisedUnsupportedClaims: [
            'Retracted initial blind preference A2 because A1 is the vital point for two eyes.',
          ],
        });
      },
    };

    const orchestrator = new AiOrchestrator({
      catalog,
      customProviders: [mockProvider],
    });
    const aiConfig: AiProviderConfig = {
      providerId: 'mock_mentor_validator',
      model: 'mock-validator-1',
      thinkingLevel: null,
    };

    const blindResult = await runMentorValidationCase({
      position: pos,
      mode: 'blind',
      orchestrator,
      aiConfig,
      theme: 'classic',
    });
    expect(capturedPrompts).toHaveLength(1);
    const blindPrompt = capturedPrompts[0]!.prompt;
    expect(blindPrompt).toContain('BLIND ASSESSMENT:');
    expect(blindPrompt).not.toContain('REVEALED ENGINE VARIATIONS');
    expect(blindPrompt).not.toContain('ENGINE VARIATIONS:');
    expect(blindPrompt).not.toContain('lead=');
    expect(blindPrompt).not.toContain('wr=');
    expect(blindPrompt).not.toContain('pv=');

    const reconciledResult = await runMentorValidationCase({
      position: pos,
      mode: 'reconciled',
      orchestrator,
      aiConfig,
      theme: 'classic',
      blindBaselineResponse: blindResult.responseText,
    });
    expect(capturedPrompts).toHaveLength(2);
    expect(capturedPrompts[1]!.prompt).toContain('REVEALED ENGINE VARIATIONS:');
    expect(capturedPrompts[1]!.prompt).toContain('BLIND ASSESSMENT TO RECONCILE:');
    expect(reconciledResult.revisedUnsupportedClaims).toHaveLength(1);
    expect(reconciledResult.revisedUnsupportedClaims[0]).toContain('A2');
    expect(reconciledResult.audit.contradictedClaims).toHaveLength(0);
    expect(reconciledResult.audit.factualAccuracy).toBe(1);
  });

  it('runMentorValidationSuite on the 8-position corpus shows grounded & reconciled outperform rec_only with zero factual contradictions', async () => {
    const corpus = await loadCorpus();
    const report = await runMentorValidationSuite(corpus);

    expect(report.corpusSize).toBe(8);
    expect(report.summaryByMode.grounded.count).toBe(8);
    expect(report.summaryByMode.reconciled.count).toBe(8);
    expect(report.summaryByMode.rec_only.count).toBe(8);

    expect(report.summaryByMode.grounded.avgFactualAccuracy).toBe(1);
    expect(report.summaryByMode.reconciled.avgFactualAccuracy).toBe(1);
    expect(report.summaryByMode.grounded.unsupportedFlagCount).toBe(0);
    expect(report.summaryByMode.reconciled.unsupportedFlagCount).toBe(0);

    expect(report.summaryByMode.grounded.avgGroundingScore).toBeGreaterThan(
      report.summaryByMode.rec_only.avgGroundingScore,
    );
    expect(report.summaryByMode.reconciled.avgGroundingScore).toBeGreaterThan(
      report.summaryByMode.rec_only.avgGroundingScore,
    );

    const avgPed = (mode: 'grounded' | 'reconciled' | 'rec_only') => {
      const rows = report.results.filter((r) => r.mode === mode);
      return rows.reduce((acc, r) => acc + r.pedagogicalScore, 0) / rows.length;
    };

    expect(avgPed('grounded')).toBeGreaterThan(avgPed('rec_only'));
    expect(avgPed('reconciled')).toBeGreaterThan(avgPed('rec_only'));

    for (const r of report.results) {
      if (r.mode === 'grounded' || r.mode === 'reconciled') {
        expect(r.audit.contradictedClaims).toHaveLength(0);
      }
    }
    const reconciledWithRevisions = report.results.filter(
      (r) => r.mode === 'reconciled' && r.revisedUnsupportedClaims.length > 0,
    );
    expect(reconciledWithRevisions.length).toBeGreaterThan(0);
  });

  it('validates study-eval-corpus.json (12 positions) across unassisted_omission, unassisted_distilled, and broker_enriched with zero leaks or contradictions', async () => {
    const studyPath = path.resolve(__dirname, 'fixtures/study-eval-corpus.json');
    const studyCorpus = JSON.parse(await fs.readFile(studyPath, 'utf8')) as readonly MentorValidationPosition[];
    expect(studyCorpus).toHaveLength(12);

    const report = await runMentorValidationSuite(studyCorpus, {
      modes: ['unassisted_omission', 'unassisted_distilled', 'grounded', 'broker_enriched'],
    });
    expect(report.summaryByMode.unassisted_omission.unassistedLeakTotal).toBe(0);
    expect(report.summaryByMode.unassisted_distilled.unassistedLeakTotal).toBe(0);
    expect(report.summaryByMode.broker_enriched.unsupportedFlagCount).toBe(0);
    expect(report.summaryByMode.broker_enriched.avgFactualAccuracy).toBe(1);

    // Verify leak detector flags an empty coordinate in unassisted_distilled LLM output!
    const catalog = await loadCuratedRosterFromDisk();
    const leakyProvider: AiProvider = {
      providerId: 'leaky_eval_mock',
      getStatus: () => ({
        providerId: 'leaky_eval_mock',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
      }),
      execute: async () => {
        throw new Error('not expected');
      },
      executeJson: async () =>
        JSON.stringify({ responseText: 'Try playing G5 right away.', revisedUnsupportedClaims: [] }),
    };
    const orch = new AiOrchestrator({ catalog, customProviders: [leakyProvider] });
    const leakRes = await runMentorValidationCase({
      position: studyCorpus[0]!,
      mode: 'unassisted_distilled',
      orchestrator: orch,
      aiConfig: { providerId: 'leaky_eval_mock', model: 'm', thinkingLevel: null },
      theme: 'classic',
    });
    expect(leakRes.unassistedLeakCount).toBe(1);
    expect(leakRes.unassistedLeakedCoords).toEqual(['G5']);
    expect(leakRes.unsupportedClaimFlags.some((f) => f.includes('Unassisted empty-coordinate leak'))).toBe(true);

    // Lowercase & uppercase ko dependent clause ("after which you can retake at d1") should NOT false-positive.
    const koPos = getPosition(studyCorpus, 'ko_fight');
    const koSession = GoGameSession.replayFromPrefix(koPos.rules, koPos.moves, {
      targetPhase: 'playing',
    });
    for (const prose of [
      'white can save the stone with g5, after which you can retake at d1',
      'White can save the stone with G5, after which you can retake at D1',
    ]) {
      const koAudit = verifyBoardClaims(koSession, prose, koPos.topAlternatives);
      expect(koAudit.contradictedClaims).toHaveLength(0);
      expect(koAudit.factualAccuracy).toBe(1);
    }

    // Immediate illegal ko recapture MUST still be flagged.
    const illegalKo = verifyBoardClaims(koSession, 'Black can retake at D1 immediately.', koPos.topAlternatives);
    expect(illegalKo.contradictedClaims.some((c) => c.coord === 'D1')).toBe(true);

    // Empty coordinate inside revisedUnsupportedClaims MUST leak-flag in unassisted mode.
    const leakInRevisedProvider: AiProvider = {
      providerId: 'revised_leak_mock',
      getStatus: () => ({
        providerId: 'revised_leak_mock',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
      }),
      execute: async () => {
        throw new Error('not expected');
      },
      executeJson: async () =>
        JSON.stringify({
          responseText: 'Focus on connecting your weak stones cleanly.',
          revisedUnsupportedClaims: ['Retracted idea to play h7 right away.'],
        }),
    };
    const leakRevOrch = new AiOrchestrator({ catalog, customProviders: [leakInRevisedProvider] });
    const leakRevRes = await runMentorValidationCase({
      position: studyCorpus[0]!,
      mode: 'unassisted_distilled',
      orchestrator: leakRevOrch,
      aiConfig: { providerId: 'revised_leak_mock', model: 'm', thinkingLevel: null },
      theme: 'classic',
    });
    expect(leakRevRes.unassistedLeakCount).toBe(1);
    expect(leakRevRes.unassistedLeakedCoords).toEqual(['H7']);

    // Factual contradiction on an allowed/occupied stone in unassisted mode MUST still be flagged.
    const contradictionProvider: AiProvider = {
      providerId: 'unassisted_contradiction_mock',
      getStatus: () => ({
        providerId: 'unassisted_contradiction_mock',
        tier: 'byok_api',
        enabled: true,
        status: 'ready',
        reason: null,
        supportsThinkingLevel: false,
        defaultModel: 'm',
      }),
      execute: async () => {
        throw new Error('not expected');
      },
      executeJson: async () =>
        JSON.stringify({
          responseText: 'There is already a black stone at A1 right now.',
          revisedUnsupportedClaims: [],
        }),
    };
    const contraOrch = new AiOrchestrator({ catalog, customProviders: [contradictionProvider] });
    const contraRes = await runMentorValidationCase({
      position: getPosition(studyCorpus, 'life_death_eyes'),
      mode: 'unassisted_distilled',
      orchestrator: contraOrch,
      aiConfig: { providerId: 'unassisted_contradiction_mock', model: 'm', thinkingLevel: null },
      theme: 'classic',
    });
    expect(contraRes.audit.contradictedClaims.length).toBeGreaterThanOrEqual(1);
    expect(contraRes.unsupportedClaimFlags.length).toBeGreaterThanOrEqual(1);
  });
});
