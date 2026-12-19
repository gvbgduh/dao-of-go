import crypto from 'node:crypto';
import { GoGameSession } from '@dao-of-go/go-core';
import {
  GO_CONCEPT_RUBRIC,
  type AiProviderConfig,
  type AlternativeMove,
  type AwardedExerciseEvidenceRecord,
  type ComprehensionExercise,
  type ComprehensionExerciseEvaluation,
  type ComprehensionStage,
  type ConceptComprehensionPayload,
  type ConceptEvidenceSnippet,
  type GameConceptObservation,
  type GoConceptId,
  type StoredGame,
  type ThemeMode,
} from '@dao-of-go/shared';
import type { AiOrchestrator } from '../ai/orchestrator.js';
import { classifyMoveConcepts } from './deterministic-extractor.js';
import { verifyBoardClaims } from './mentor-validator.js';

function computeStage(input: {
  readonly observations: number;
  readonly unassistedSamples: number;
  readonly unassistedSoundRate: number | null;
  readonly distinctGames: number;
  readonly explanationEvidenceCount: number;
  readonly transferEvidenceCount: number;
}): ComprehensionStage {
  const rate = input.unassistedSoundRate ?? 0;
  // Assisted wins alone never grant discovery, transfer, or contextual mastery.
  if (
    input.distinctGames >= 3 &&
    input.unassistedSamples >= 6 &&
    rate >= 0.8 &&
    input.explanationEvidenceCount >= 1
  ) {
    return 'contextual_mastery';
  }
  if (
    input.distinctGames >= 2 &&
    input.unassistedSamples >= 4 &&
    rate >= 0.7 &&
    (input.transferEvidenceCount >= 1 || input.distinctGames >= 3)
  ) {
    return 'transfer';
  }
  if (input.distinctGames >= 2 && input.unassistedSamples >= 3 && rate >= 0.65) {
    return 'discovery';
  }
  if (input.explanationEvidenceCount >= 1 || (input.unassistedSamples >= 2 && rate >= 0.5)) {
    return 'explanation';
  }
  return 'recognition';
}

function computeCoverage(totalSamples: number, distinctGames: number): 'sparse' | 'emerging' | 'solid' {
  if (distinctGames >= 3 && totalSamples >= 6) return 'solid';
  if (distinctGames >= 2 || totalSamples >= 3) return 'emerging';
  return 'sparse';
}

export function reduceConceptComprehension(
  prev: ConceptComprehensionPayload | null,
  incoming: {
    readonly gameId: string;
    readonly observation: GameConceptObservation;
    readonly evidenceSnippets: readonly ConceptEvidenceSnippet[];
    readonly explanationEvidenceDelta?: number;
    readonly transferEvidenceDelta?: number;
    readonly awardedExerciseRecord?: AwardedExerciseEvidenceRecord;
  },
): {
  readonly next: ConceptComprehensionPayload;
  readonly changed: boolean;
  readonly whyChanged: string;
} {
  const obs = incoming.observation;
  const prevAwarded = prev?.awardedExercises ?? [];
  if (
    incoming.awardedExerciseRecord &&
    prevAwarded.some((a) => a.exerciseId === incoming.awardedExerciseRecord!.exerciseId)
  ) {
    if (prev) {
      return {
        next: prev,
        changed: false,
        whyChanged: `Exercise ${incoming.awardedExerciseRecord.exerciseId} already recorded for ${obs.conceptId}`,
      };
    }
  }

  const unassistedEvalDelta = obs.unassistedEvaluatedObservations ?? obs.unassistedObservations;
  const assistedEvalDelta = obs.assistedEvaluatedObservations ?? obs.assistedObservations;
  const unknownDelta = Math.max(
    0,
    obs.observations - obs.unassistedObservations - obs.assistedObservations,
  );

  if (obs.observations === 0 && (incoming.explanationEvidenceDelta ?? 0) === 0 && (incoming.transferEvidenceDelta ?? 0) === 0) {
    if (prev) {
      return {
        next: prev,
        changed: false,
        whyChanged: `No new evidence for ${obs.conceptId} in game ${incoming.gameId}`,
      };
    }
  }

  const prevGames = prev?.distinctGameIds ?? [];
  const distinctGameIds = prevGames.includes(incoming.gameId)
    ? prevGames
    : [...prevGames, incoming.gameId];

  const assistedSamples = (prev?.assistedSamples ?? 0) + assistedEvalDelta;
  const unassistedSamples = (prev?.unassistedSamples ?? 0) + unassistedEvalDelta;
  const unknownRecSamples =
    (prev?.unknownRecSamples ?? 0) +
    unknownDelta +
    Math.max(0, obs.unassistedObservations - unassistedEvalDelta) +
    Math.max(0, obs.assistedObservations - assistedEvalDelta);

  const prevAssistedSound =
    prev && prev.assistedSoundRate !== null
      ? Math.round(prev.assistedSoundRate * prev.assistedSamples)
      : 0;
  const prevUnassistedSound =
    prev && prev.unassistedSoundRate !== null
      ? Math.round(prev.unassistedSoundRate * prev.unassistedSamples)
      : 0;

  const totalAssistedSound = prevAssistedSound + obs.assistedSoundCount;
  const totalUnassistedSound = prevUnassistedSound + obs.unassistedSoundCount;

  const assistedSoundRate =
    assistedSamples > 0 ? Number((totalAssistedSound / assistedSamples).toFixed(3)) : null;
  const unassistedSoundRate =
    unassistedSamples > 0 ? Number((totalUnassistedSound / unassistedSamples).toFixed(3)) : null;

  const explanationEvidenceCount =
    (prev?.explanationEvidenceCount ?? 0) + (incoming.explanationEvidenceDelta ?? 0);
  const transferEvidenceCount =
    (prev?.transferEvidenceCount ?? 0) + (incoming.transferEvidenceDelta ?? 0);

  const totalSamples = assistedSamples + unassistedSamples + unknownRecSamples;
  const stage = computeStage({
    observations: totalSamples,
    unassistedSamples,
    unassistedSoundRate,
    distinctGames: distinctGameIds.length,
    explanationEvidenceCount,
    transferEvidenceCount,
  });

  const coverage = computeCoverage(totalSamples, distinctGameIds.length);
  const independentWeight = Math.min(1, unassistedSamples / 8);
  const rateScore = unassistedSoundRate ?? (assistedSoundRate !== null ? assistedSoundRate * 0.45 : 0.3);
  const confidence = Number(
    Math.min(
      0.95,
      Math.max(0.15, 0.2 + independentWeight * 0.45 + rateScore * 0.3),
    ).toFixed(2),
  );

  const recentEvidence = [
    ...(prev?.recentEvidence ?? []),
    ...incoming.evidenceSnippets,
  ].slice(-8);

  const awardedExercises = incoming.awardedExerciseRecord
    ? [...prevAwarded, incoming.awardedExerciseRecord].slice(-24)
    : prevAwarded;

  const previousStage = prev?.stage ?? null;
  const stageDelta =
    previousStage === null
      ? `Initial observation (${stage}) from game ${incoming.gameId}`
      : previousStage !== stage
        ? `Stage advanced ${previousStage} -> ${stage} (${unassistedSamples} unassisted, ${assistedSamples} assisted samples across ${distinctGameIds.length} games)`
        : `Updated samples (${unassistedSamples} unassisted, ${assistedSamples} assisted) from game ${incoming.gameId}`;

  return {
    next: {
      conceptId: obs.conceptId,
      stage,
      previousStage,
      confidence,
      coverage,
      assistedSamples,
      unassistedSamples,
      unknownRecSamples,
      unassistedSoundRate,
      assistedSoundRate,
      distinctGameIds,
      explanationEvidenceCount,
      transferEvidenceCount,
      ...(awardedExercises.length > 0 ? { awardedExercises } : {}),
      recentEvidence,
      whyChanged: stageDelta,
    },
    changed: true,
    whyChanged: stageDelta,
  };
}

const CONCEPT_KEYWORDS: Record<GoConceptId, readonly string[]> = {
  liberties_atari: ['liberty', 'liberties', 'atari', 'capture', 'breath', 'escape'],
  life_death_eyes: ['eye', 'eyes', 'alive', 'dead', 'vital', 'kill', 'false eye'],
  connection_cut: ['connect', 'cut', 'cutting', 'split', 'ladder', 'net', 'seam'],
  shape_efficiency: ['shape', 'tiger', 'bamboo', 'heavy', 'triangle', 'base', 'efficient'],
  opening_direction: ['corner', 'side', 'center', 'opening', 'approach', 'enclosure', 'big point'],
  territory_influence: ['territory', 'influence', 'thickness', 'moyo', 'points', 'aura'],
  initiative_sente: ['sente', 'tenuki', 'gote', 'initiative', 'urgent', 'elsewhere'],
  sacrifice_trade: ['sacrifice', 'trade', 'discard', 'snapback', 'throw-in', 'squeeze'],
  ko_tactics: ['ko', 'threat', 'recapture', 'fight'],
  endgame_counting: ['endgame', 'border', 'boundary', 'yose', 'count', 'invade', 'invasion'],
};

export function generateComprehensionExercise(
  games: readonly StoredGame[],
  options?: {
    readonly conceptId?: GoConceptId;
    readonly gameId?: string;
    readonly kind?: ComprehensionExercise['kind'];
    readonly theme?: ThemeMode;
  },
): ComprehensionExercise | null {
  const kind = options?.kind ?? 'explanation';
  const orderedGames =
    options?.gameId && kind !== 'transfer'
      ? games.filter((g) => g.gameId === options.gameId)
      : kind === 'transfer' && options?.gameId
        ? [
            ...games.filter((g) => g.gameId !== options.gameId),
            ...games.filter((g) => g.gameId === options.gameId),
          ]
        : [...games].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  for (const game of orderedGames) {
    const candidateTurns = kind === 'transfer' ? [...game.turns].reverse() : game.turns;
    for (const turn of candidateTurns) {
      const pa = turn.playerAssessment;
      if (!pa || pa.topPlayerAlternatives.length === 0) continue;
      if ((pa.scoreLoss ?? 0) < 0.8 && turn.playerMoveGtp.toLowerCase() === 'pass') continue;
      const concepts = classifyMoveConcepts({
        boardSize: game.rules.boardSize,
        moveNumber: turn.playerMoveNumber,
        turn,
      });
      const conceptId = options?.conceptId
        ? (concepts.includes(options.conceptId) ? options.conceptId : null)
        : concepts[0] ?? 'shape_efficiency';
      if (!conceptId) continue;

      const prefixMoves = game.moves.slice(0, Math.max(0, turn.playerMoveNumber - 1));
      const bestLead = pa.topPlayerAlternatives[0]?.scoreLead ?? 0;
      const expectedSoundCoords = pa.topPlayerAlternatives
        .filter((alt) => Math.abs(bestLead - alt.scoreLead) <= 1.2)
        .map((alt) => alt.gtpCoord.toUpperCase())
        .slice(0, 3);
      if (expectedSoundCoords.length === 0) continue;

      const candidateOptions =
        kind === 'recognition'
          ? Array.from(new Set([...expectedSoundCoords, turn.playerMoveGtp.toUpperCase()])).slice(0, 4)
          : undefined;
      const rubric = GO_CONCEPT_RUBRIC.find((r) => r.id === conceptId);
      const conceptName =
        (options?.theme ?? game.settings.theme) === 'classic'
          ? (rubric?.classicLabel ?? conceptId)
          : (rubric?.label ?? conceptId);

      return {
        exerciseId: `ex_${crypto.randomUUID()}`,
        conceptId,
        stageTarget: kind === 'transfer' ? 'transfer' : kind === 'discovery' ? 'discovery' : 'explanation',
        kind,
        sourceGameId: game.gameId,
        sourceMoveNumber: turn.playerMoveNumber,
        boardSize: game.rules.boardSize,
        rules: game.rules,
        moves: prefixMoves,
        prompt:
          kind === 'transfer'
            ? `Transfer check for "${conceptName}" in this ${game.rules.boardSize}x${game.rules.boardSize} position before move ${turn.playerMoveNumber}. Which continuation best protects the priority here, and why?`
            : `Position before move ${turn.playerMoveNumber} (${turn.playerColor} played ${turn.playerMoveGtp}): how does "${conceptName}" guide a stronger choice?`,
        ...(candidateOptions ? { candidateOptions } : {}),
        expectedSoundCoords,
        explanationPrompt: 'Explain the liberties, shape, or whole-board priority in your own words (uncertainty is welcome).',
        ...(kind === 'transfer'
          ? { novelVariationNote: `Evaluate liberties, seams, and whole-board urgency independently without looking back at hints.` }
          : {}),
      };
    }
  }
  return null;
}

export async function evaluateComprehensionResponse(input: {
  readonly exercise: ComprehensionExercise;
  readonly selectedCoord?: string | null;
  readonly explanationText: string;
  readonly orchestrator?: AiOrchestrator;
  readonly aiConfig?: AiProviderConfig;
  readonly theme?: ThemeMode;
}): Promise<ComprehensionExerciseEvaluation> {
  const { exercise, selectedCoord, explanationText } = input;
  const session = GoGameSession.replayFromPrefix(exercise.rules, exercise.moves, {
    targetPhase: 'playing',
  });
  const normalizedPick = selectedCoord?.trim().toUpperCase() || null;

  const syntheticAlts: AlternativeMove[] = exercise.expectedSoundCoords.map((gtpCoord, idx) => ({
    gtpCoord,
    winrate: 0.52 - idx * 0.01,
    scoreLead: 0.5 - idx * 0.4,
    visits: 100,
    pv: [gtpCoord],
  }));

  const audit = verifyBoardClaims(session, explanationText, syntheticAlts);
  const factualErrors = audit.contradictedClaims.map(
    (c) => c.contradictionReason ?? `Unverified claim near "${c.text}"`,
  );

  let soundChoice = false;
  if (normalizedPick) {
    const legCheck = session.playGtp(session.getCurrentTurn(), normalizedPick);
    if (!legCheck.ok) {
      factualErrors.push(`Selected coordinate ${normalizedPick} is illegal: ${legCheck.message}`);
    } else {
      soundChoice = exercise.expectedSoundCoords.includes(normalizedPick);
    }
  } else {
    soundChoice = audit.mentionedCoords.some((c) => exercise.expectedSoundCoords.includes(c));
  }

  const lower = explanationText.toLowerCase();
  const keywords = CONCEPT_KEYWORDS[exercise.conceptId] ?? [];
  const hits = keywords.filter((kw) => lower.includes(kw));
  const uncertaintyAcknowledged =
    /\b(maybe|perhaps|might|uncertain|depend|depends|variation|if|unless|likely)\b/i.test(explanationText);
  const conceptualAlignment = Number(
    Math.min(
      1,
      (hits.length > 0 ? 0.45 + Math.min(0.35, hits.length * 0.15) : 0.2) +
        (soundChoice ? 0.2 : 0) -
        Math.min(0.4, factualErrors.length * 0.2),
    ).toFixed(2),
  );

  let feedback = '';
  if (input.orchestrator && input.aiConfig && input.aiConfig.providerId !== 'offline_demo') {
    const llmRes = await input.orchestrator.executeStructuredJson<{ readonly feedback: string }>({
      aiConfig: input.aiConfig,
      theme: input.theme ?? 'xianxia',
      prompt: [
        'Evaluate a Go learner response to an optional reflection exercise. Stay concise, encouraging, and grounded ONLY in verified facts.',
        `Concept: ${exercise.conceptId} | Sound coords: ${exercise.expectedSoundCoords.join(', ')}`,
        `Selected coord: ${normalizedPick ?? 'none'} | Sound choice: ${soundChoice}`,
        `Factual errors detected deterministically: ${factualErrors.join('; ') || 'none'}`,
        `Learner explanation: ${explanationText}`,
        'Return strict JSON {"feedback":"..."} under 450 characters.',
      ].join('\n'),
      outputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['feedback'],
        properties: {
          feedback: { type: 'string', minLength: 1, maxLength: 500 },
        },
      },
      parse: (parsed) => {
        if (!parsed || typeof parsed !== 'object' || typeof (parsed as { feedback?: unknown }).feedback !== 'string') {
          throw new Error('Missing feedback field');
        }
        return { feedback: String((parsed as { feedback: string }).feedback).trim() };
      },
      extractLeakageText: (d) => d.feedback,
    });
    if (llmRes.ok && llmRes.data.feedback) {
      feedback = llmRes.data.feedback;
    }
  }

  if (!feedback) {
    const parts: string[] = [];
    if (soundChoice) {
      parts.push(`Strong eye — ${normalizedPick ?? exercise.expectedSoundCoords[0]} aligns with the main tactical priority.`);
    } else if (normalizedPick) {
      parts.push(`${normalizedPick} is playable or secondary here; compare it with ${exercise.expectedSoundCoords[0]}.`);
    } else {
      parts.push(`Sound continuations in this position include ${exercise.expectedSoundCoords.join(' / ')}.`);
    }
    if (factualErrors.length > 0) {
      parts.push(`Board check note: ${factualErrors[0]}.`);
    } else if (hits.length > 0) {
      parts.push(`Your reasoning connected cleanly to ${hits.slice(0, 2).join(' & ')}.`);
    } else {
      parts.push('Try tying your idea explicitly to group liberties, eye space, or cutting seams.');
    }
    feedback = parts.join(' ');
  }

  const awardedEvidenceType: ComprehensionExerciseEvaluation['awardedEvidenceType'] =
    factualErrors.length === 0 && (soundChoice || conceptualAlignment >= 0.65)
      ? exercise.kind
      : null;

  return {
    exerciseId: exercise.exerciseId,
    conceptId: exercise.conceptId,
    selectedCoord: normalizedPick,
    soundChoice,
    expectedSoundCoords: exercise.expectedSoundCoords,
    factualErrors,
    conceptualAlignment,
    uncertaintyAcknowledged,
    feedback,
    awardedEvidenceType,
  };
}
