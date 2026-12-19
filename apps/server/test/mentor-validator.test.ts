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
});
