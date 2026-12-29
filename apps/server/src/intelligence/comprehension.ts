import crypto from 'node:crypto';
import {
  GoGameSession,
  gtpToVertex,
  vertexToGtp,
  vertexToSgf,
} from '@dao-of-go/go-core';
import {
  GO_CONCEPT_RUBRIC,
  type AiProviderConfig,
  type AlternativeMove,
  type AwardedExerciseEvidenceRecord,
  type BoardSize,
  type BoardVertex,
  type ComprehensionExercise,
  type ComprehensionExerciseEvaluation,
  type ComprehensionExerciseKind,
  type ComprehensionExerciseOrigin,
  type ComprehensionStage,
  type ConceptComprehensionPayload,
  type ConceptEvidenceSnippet,
  type ExerciseMoveQualityBand,
  type GameConceptObservation,
  type GoConceptId,
  type HumanSLProfile,
  type PlayedMove,
  type RulesConfig,
  type StoredGame,
  type SymmetryTransformKind,
  type ThemeMode,
} from '@dao-of-go/shared';
import type { AiOrchestrator } from '../ai/orchestrator.js';
import {
  classifyMoveConcepts,
  isPassScoringAnomaly,
  isPrivateHistorySharingAllowed,
} from './deterministic-extractor.js';
import { verifyBoardClaims } from './mentor-validator.js';
import { selectNovelPositionsForConcept } from './novel-positions.js';

export const SYMMETRY_TRANSFORMS: readonly SymmetryTransformKind[] = [
  'rot90',
  'rot180',
  'rot270',
  'flip_h',
  'flip_v',
];

export function transformVertex(
  vertex: BoardVertex,
  boardSize: BoardSize,
  transform: SymmetryTransformKind,
): BoardVertex {
  const [x, y] = vertex;
  const n = boardSize;
  switch (transform) {
    case 'identity':
      return [x, y];
    case 'rot90':
      return [n - 1 - y, x];
    case 'rot180':
      return [n - 1 - x, n - 1 - y];
    case 'rot270':
      return [y, n - 1 - x];
    case 'flip_h':
      return [n - 1 - x, y];
    case 'flip_v':
      return [x, n - 1 - y];
  }
}

export function transformRules(
  rules: RulesConfig,
  transform: SymmetryTransformKind,
): RulesConfig {
  if (transform === 'identity' || rules.initialStones.length === 0) {
    return rules;
  }
  return {
    ...rules,
    initialStones: rules.initialStones.map((stone) => ({
      ...stone,
      vertex: transformVertex(stone.vertex, rules.boardSize, transform),
    })),
  };
}

export function transformMoves(
  moves: readonly PlayedMove[],
  boardSize: BoardSize,
  transform: SymmetryTransformKind,
): readonly PlayedMove[] {
  if (transform === 'identity') {
    return moves;
  }
  return moves.map((move) => {
    if (move.vertex === null) {
      return move;
    }
    const nextVertex = transformVertex(move.vertex, boardSize, transform);
    return {
      ...move,
      vertex: nextVertex,
      sgfCoord: vertexToSgf(nextVertex, boardSize),
      gtpCoord: vertexToGtp(nextVertex, boardSize),
    };
  });
}

export function transformGtpCoords(
  coords: readonly string[],
  boardSize: BoardSize,
  transform: SymmetryTransformKind,
): readonly string[] {
  const mapped: string[] = [];
  for (const raw of coords) {
    const upper = raw.trim().toUpperCase();
    if (!upper) continue;
    if (upper === 'PASS') {
      if (!mapped.includes('PASS')) mapped.push('PASS');
      continue;
    }
    if (transform === 'identity') {
      if (!mapped.includes(upper)) mapped.push(upper);
      continue;
    }
    const vertex = gtpToVertex(upper, boardSize);
    if (!vertex) continue;
    const nextGtp = vertexToGtp(transformVertex(vertex, boardSize, transform), boardSize).toUpperCase();
    if (!mapped.includes(nextGtp)) {
      mapped.push(nextGtp);
    }
  }
  return mapped;
}

export function buildExercisePositionKey(sourceGameId: string, sourceMoveNumber: number): string {
  return `${sourceGameId}:${sourceMoveNumber}`;
}

function computeStage(input: {
  readonly observations: number;
  readonly unassistedSamples: number;
  readonly unassistedSoundRate: number | null;
  readonly distinctGames: number;
  readonly explanationEvidenceCount: number;
  readonly transferEvidenceCount: number;
  readonly contextualEvidenceCount: number;
}): ComprehensionStage {
  const rate = input.unassistedSoundRate ?? 0;
  // Assisted wins alone never grant discovery, transfer, or contextual mastery.
  if (
    input.distinctGames >= 3 &&
    input.unassistedSamples >= 6 &&
    rate >= 0.8 &&
    input.explanationEvidenceCount >= 1 &&
    (input.transferEvidenceCount >= 1 || input.contextualEvidenceCount >= 1)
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

export function buildQualitativeConceptSummary(
  payload: Omit<ConceptComprehensionPayload, 'qualitativeSummary'>,
): string {
  const totalSamples = payload.assistedSamples + payload.unassistedSamples + payload.unknownRecSamples;
  const contextualCount = payload.contextualEvidenceCount ?? 0;
  const totalExerciseEvidence =
    payload.explanationEvidenceCount + payload.transferEvidenceCount + contextualCount;

  if (totalSamples === 0 && totalExerciseEvidence === 0) {
    return 'Not yet observed in reviewed games — try Practice to explore this concept.';
  }

  const gamesCount = payload.distinctGameIds.length;
  const gamesText = `${gamesCount} ${gamesCount === 1 ? 'game' : 'games'}`;
  const diffCount = payload.distinctDifficulties?.length ?? 0;
  const scopeText = diffCount >= 2 ? `${gamesText} (${diffCount} strength tiers)` : gamesText;

  if (payload.unassistedSamples === 0 && payload.assistedSamples > 0) {
    const assistedScope = diffCount >= 2 ? `${gamesText} · ${diffCount} strength tiers` : gamesText;
    return `Seen with mentor guidance across ${payload.assistedSamples} assisted ${payload.assistedSamples === 1 ? 'move' : 'moves'} (${assistedScope}); unassisted games or optional reflections build discovery evidence.`;
  }

  const stageName = payload.stage.replace(/_/g, ' ');
  const rateText =
    payload.unassistedSoundRate !== null
      ? `${Math.round(payload.unassistedSoundRate * 100)}% sound unassisted (${payload.unassistedSamples} ${payload.unassistedSamples === 1 ? 'sample' : 'samples'})`
      : `${totalExerciseEvidence} reflection ${totalExerciseEvidence === 1 ? 'check' : 'checks'} recorded`;
  const reflectionParts: string[] = [];
  if (payload.explanationEvidenceCount > 0) reflectionParts.push(`${payload.explanationEvidenceCount} explanation`);
  if (payload.transferEvidenceCount > 0) reflectionParts.push(`${payload.transferEvidenceCount} transfer`);
  if (contextualCount > 0) reflectionParts.push(`${contextualCount} contextual`);
  const reflectionText =
    reflectionParts.length > 0
      ? ` with ${reflectionParts.join(', ')} evidence.`
      : payload.stage === 'explanation' && payload.explanationEvidenceCount === 0
        ? '; add an optional reflection to verify your reasoning.'
        : payload.stage === 'recognition' && payload.unassistedSamples > 0
          ? '; keep playing unassisted or try an optional reflection to explore why it works.'
          : '; try an explanation or transfer reflection next.';

  return `Stage "${stageName}" across ${scopeText}: ${rateText}${reflectionText}`;
}

export function reduceConceptComprehension(
  prev: ConceptComprehensionPayload | null,
  incoming: {
    readonly gameId: string;
    readonly observation: GameConceptObservation;
    readonly evidenceSnippets: readonly ConceptEvidenceSnippet[];
    readonly humanSLProfile?: HumanSLProfile;
    readonly distinctDifficulties?: readonly HumanSLProfile[];
    readonly unassistedDifficulties?: readonly HumanSLProfile[];
    readonly observedAt?: string;
    readonly explanationEvidenceDelta?: number;
    readonly transferEvidenceDelta?: number;
    readonly contextualEvidenceDelta?: number;
    readonly awardedExerciseRecord?: AwardedExerciseEvidenceRecord;
  },
): {
  readonly next: ConceptComprehensionPayload;
  readonly changed: boolean;
  readonly whyChanged: string;
} {
  const obs = incoming.observation;
  const conceptName = getConceptDisplayName(obs.conceptId, 'classic');
  const prevAwarded = prev?.awardedExercises ?? [];
  if (
    incoming.awardedExerciseRecord &&
    prevAwarded.some((a) => a.exerciseId === incoming.awardedExerciseRecord!.exerciseId)
  ) {
    if (prev) {
      return {
        next: prev,
        changed: false,
        whyChanged: `Exercise already recorded for ${conceptName}`,
      };
    }
  }

  const unassistedEvalDelta = obs.unassistedEvaluatedObservations ?? obs.unassistedObservations;
  const assistedEvalDelta = obs.assistedEvaluatedObservations ?? obs.assistedObservations;
  const unknownDelta = Math.max(
    0,
    obs.observations - obs.unassistedObservations - obs.assistedObservations,
  );
  const expDelta = incoming.explanationEvidenceDelta ?? 0;
  const transDelta = incoming.transferEvidenceDelta ?? 0;
  const ctxDelta = incoming.contextualEvidenceDelta ?? 0;

  if (
    obs.observations === 0 &&
    expDelta === 0 &&
    transDelta === 0 &&
    ctxDelta === 0 &&
    !incoming.awardedExerciseRecord
  ) {
    if (prev) {
      return {
        next: prev,
        changed: false,
        whyChanged: `No new evidence for ${conceptName} in latest reviewed game`,
      };
    }
  }

  const prevGames = prev?.distinctGameIds ?? [];
  const isNovelSource = incoming.gameId.startsWith('novel:');
  const distinctGameIds =
    !isNovelSource && !prevGames.includes(incoming.gameId)
      ? [...prevGames, incoming.gameId]
      : prevGames;

  const prevDiffs = prev?.distinctDifficulties ?? [];
  const incomingDiffs =
    isNovelSource
      ? []
      : incoming.distinctDifficulties
        ? incoming.distinctDifficulties
        : incoming.humanSLProfile &&
            (obs.observations > 0 || expDelta > 0 || transDelta > 0 || ctxDelta > 0)
          ? [incoming.humanSLProfile]
          : [];
  const distinctDifficulties =
    incomingDiffs.length > 0
      ? Array.from(new Set([...prevDiffs, ...incomingDiffs])).sort()
      : prevDiffs;
  const prevUnassDiffs = prev?.unassistedDifficulties ?? [];
  const incomingUnassDiffs =
    isNovelSource
      ? []
      : incoming.unassistedDifficulties
        ? incoming.unassistedDifficulties
        : incoming.humanSLProfile && unassistedEvalDelta > 0
          ? [incoming.humanSLProfile]
          : [];
  const unassistedDifficulties =
    incomingUnassDiffs.length > 0
      ? Array.from(new Set([...prevUnassDiffs, ...incomingUnassDiffs])).sort()
      : prevUnassDiffs;
  const firstObservedAt = incoming.observedAt
    ? prev?.firstObservedAt
      ? incoming.observedAt < prev.firstObservedAt
        ? incoming.observedAt
        : prev.firstObservedAt
      : incoming.observedAt
    : (prev?.firstObservedAt ?? null);
  const lastObservedAt = incoming.observedAt
    ? prev?.lastObservedAt
      ? incoming.observedAt > prev.lastObservedAt
        ? incoming.observedAt
        : prev.lastObservedAt
      : incoming.observedAt
    : (prev?.lastObservedAt ?? null);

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

  const explanationEvidenceCount = (prev?.explanationEvidenceCount ?? 0) + expDelta;
  const transferEvidenceCount = (prev?.transferEvidenceCount ?? 0) + transDelta;
  const contextualEvidenceCount = (prev?.contextualEvidenceCount ?? 0) + ctxDelta;

  const totalSamples = assistedSamples + unassistedSamples + unknownRecSamples;
  const stage = computeStage({
    observations: totalSamples,
    unassistedSamples,
    unassistedSoundRate,
    distinctGames: distinctGameIds.length,
    explanationEvidenceCount,
    transferEvidenceCount,
    contextualEvidenceCount,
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

  const isOutOfOrderOlder = Boolean(
    incoming.observedAt && prev?.lastObservedAt && incoming.observedAt < prev.lastObservedAt,
  );
  const recentEvidence = (
    isOutOfOrderOlder
      ? [...incoming.evidenceSnippets, ...(prev?.recentEvidence ?? [])]
      : [...(prev?.recentEvidence ?? []), ...incoming.evidenceSnippets]
  ).slice(-8);

  const awardedExercises = incoming.awardedExerciseRecord
    ? [...prevAwarded, incoming.awardedExerciseRecord].slice(-200)
    : prevAwarded;

  const previousStage = prev?.stage ?? null;
  const sourceLabel = isNovelSource ? 'a novel study board' : 'latest reviewed game';
  const stageText = stage.replace(/_/g, ' ');
  const prevStageText = previousStage ? previousStage.replace(/_/g, ' ') : null;
  const stageDelta =
    prevStageText === null
      ? `Initial observation (${stageText}) from ${sourceLabel}`
      : prevStageText !== stageText
        ? `Stage advanced ${prevStageText} -> ${stageText} (${unassistedSamples} unassisted, ${assistedSamples} assisted samples across ${distinctGameIds.length} ${distinctGameIds.length === 1 ? 'game' : 'games'})`
        : `Updated samples (${unassistedSamples} unassisted, ${assistedSamples} assisted) from ${sourceLabel}`;

  const basePayload: Omit<ConceptComprehensionPayload, 'qualitativeSummary'> = {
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
    contextualEvidenceCount,
    ...(distinctDifficulties.length > 0 ? { distinctDifficulties } : {}),
    ...(unassistedDifficulties.length > 0 ? { unassistedDifficulties } : {}),
    ...(firstObservedAt !== null ? { firstObservedAt } : {}),
    ...(lastObservedAt !== null ? { lastObservedAt } : {}),
    ...(awardedExercises.length > 0 ? { awardedExercises } : {}),
    recentEvidence,
    whyChanged: stageDelta,
  };

  return {
    next: {
      ...basePayload,
      qualitativeSummary: buildQualitativeConceptSummary(basePayload),
    },
    changed: true,
    whyChanged: stageDelta,
  };
}

const CONCEPT_KEYWORDS: Record<GoConceptId, readonly string[]> = {
  liberties_atari: [
    'liberty',
    'liberties',
    'atari',
    'capture',
    'breath',
    'escape',
    'snapback',
    'self-atari',
    'throw-in',
  ],
  life_death_eyes: [
    'eye',
    'eyes',
    'alive',
    'dead',
    'vital',
    'vital point',
    'kill',
    'false eye',
    'nakade',
    'straight',
    'two eyes',
  ],
  connection_cut: [
    'connect',
    'cut',
    'cutting',
    'split',
    'ladder',
    'net',
    'seam',
    'wedge',
    'peep',
    'separate',
  ],
  shape_efficiency: [
    'shape',
    'tiger',
    'bamboo',
    'heavy',
    'light',
    'triangle',
    'empty triangle',
    'base',
    'efficient',
    'hane',
    'head of two',
    'stretch',
  ],
  opening_direction: [
    'corner',
    'side',
    'center',
    'opening',
    'approach',
    'enclosure',
    'big point',
    'wide',
    'overconcentrate',
    'direction',
  ],
  territory_influence: [
    'territory',
    'influence',
    'thickness',
    'moyo',
    'points',
    'aura',
    'framework',
    'balance',
    'cap',
    'capping',
  ],
  initiative_sente: [
    'sente',
    'tenuki',
    'gote',
    'initiative',
    'urgent',
    'elsewhere',
    'whole board',
    'settled',
    'exception',
  ],
  sacrifice_trade: [
    'sacrifice',
    'trade',
    'discard',
    'snapback',
    'throw-in',
    'squeeze',
    'aji',
    'sabaki',
    'light',
    'compensation',
    'exception',
  ],
  ko_tactics: ['ko', 'threat', 'ko threat', 'recapture', 'fight', 'rule', 'illegal'],
  endgame_counting: [
    'endgame',
    'border',
    'boundary',
    'yose',
    'count',
    'invade',
    'invasion',
    'first-line',
    'corridor',
    'komi',
    'swing',
  ],
};

const CONCEPT_EXPLANATION_PROMPTS: Record<GoConceptId, string> = {
  liberties_atari:
    'Count the liberties of the groups in contact, check any immediate atari or capture threat, and compare your move against an alternative.',
  life_death_eyes:
    'Explain how your move protects or denies two genuine eyes, noting which vital intersection decides life or death.',
  connection_cut:
    'Explain which stones stay linked or get separated, and what happens to cutting seams if the opponent pushes back.',
  shape_efficiency:
    'Compare the shape efficiency and liberties of your choice—such as kosumi diagonals, ponnuki capture diamonds, tiger’s mouths, or bamboo joints—against heavier alternatives like an empty triangle.',
  opening_direction:
    'Explain why moving toward this open corner or wide side beats playing near an already-settled area.',
  territory_influence:
    'Explain the balance between immediate edge territory and outward central influence, comparing two candidate continuations.',
  initiative_sente:
    'Explain whether answering locally is urgent or whether leaving to claim sente elsewhere matters more right now.',
  sacrifice_trade:
    'Explain what you are willing to give up locally and what larger compensation, squeeze, or outside strength you gain in return.',
  ko_tactics:
    'Check whether immediate recapture is legal under the ko rule and identify the strongest ko threat or resolution.',
  endgame_counting:
    'Estimate the point swing of sealing this boundary compared with other remaining borders and decide which move is largest.',
};

function getConceptDisplayName(conceptId: GoConceptId, theme: ThemeMode): string {
  const rubric = GO_CONCEPT_RUBRIC.find((r) => r.id === conceptId);
  return theme === 'classic' ? (rubric?.classicLabel ?? conceptId) : (rubric?.label ?? conceptId);
}

function buildNovelCorpusExercise(
  entry: ReturnType<typeof selectNovelPositionsForConcept>[number],
  kind: ComprehensionExerciseKind,
  theme: ThemeMode,
): ComprehensionExercise {
  const sourceGameId = `novel:${entry.id}`;
  const sourceMoveNumber = entry.moves.length + 1;
  const conceptName = getConceptDisplayName(entry.conceptId, theme);
  const predictionBeforeReveal =
    kind === 'discovery' || kind === 'transfer' || kind === 'contextual_mastery';

  const prefixLabel =
    kind === 'contextual_mastery'
      ? `Contextual principle check (${conceptName})`
      : kind === 'transfer'
        ? `Transfer check (${conceptName})`
        : kind === 'discovery'
          ? `Prediction check (${conceptName})`
          : `Practice study (${conceptName})`;

  const exceptionSuffix =
    kind === 'contextual_mastery' && !entry.preferredKinds.includes('contextual_mastery')
      ? ' Also explain when standard local habits hold versus when whole-board context overrides them.'
      : '';

  return {
    exerciseId: `ex_${crypto.randomUUID()}`,
    conceptId: entry.conceptId,
    stageTarget: kind,
    kind,
    sourceGameId,
    sourceMoveNumber,
    boardSize: entry.boardSize,
    rules: entry.rules,
    moves: entry.moves,
    prompt: `${prefixLabel} — ${entry.prompt}`,
    ...(kind === 'recognition' && entry.candidateOptions
      ? { candidateOptions: [...entry.candidateOptions].sort((a, b) => a.localeCompare(b)) }
      : {}),
    expectedSoundCoords: entry.expectedSoundCoords,
    playableCoords: entry.playableCoords,
    explanationPrompt: `${entry.explanationPrompt}${exceptionSuffix}`,
    novelVariationNote: entry.novelVariationNote,
    origin: 'synthetic_corpus',
    symmetryTransform: 'identity',
    predictionBeforeReveal,
    revealSummary: entry.revealSummary,
  };
}

interface RealCandidateTurn {
  readonly game: StoredGame;
  readonly turn: StoredGame['turns'][number];
  readonly conceptId: GoConceptId;
  readonly expectedSoundCoords: readonly string[];
  readonly playableCoords: readonly string[];
  readonly score: number;
  readonly key: string;
}

export function generateComprehensionExercise(
  games: readonly StoredGame[],
  options?: {
    readonly conceptId?: GoConceptId;
    readonly gameId?: string;
    readonly kind?: ComprehensionExercise['kind'];
    readonly excludeKeys?: readonly string[];
    readonly theme?: ThemeMode;
  },
): ComprehensionExercise | null {
  const kind: ComprehensionExerciseKind = options?.kind ?? 'explanation';
  const excludeSet = new Set(options?.excludeKeys ?? []);
  const orderedGames =
    options?.gameId && kind !== 'transfer'
      ? games.filter((g) => g.gameId === options.gameId)
      : kind === 'transfer' && options?.gameId
        ? [
            ...games.filter((g) => g.gameId !== options.gameId),
            ...games.filter((g) => g.gameId === options.gameId),
          ]
        : [...games].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  if (options?.gameId && orderedGames.length === 0) {
    return null;
  }

  // Contextual mastery relies primarily on curated principle-exception positions unless a specific gameId is requested.
  const lastExcludedKey =
    options?.excludeKeys && options.excludeKeys.length > 0
      ? options.excludeKeys[options.excludeKeys.length - 1]
      : undefined;

  if (kind === 'contextual_mastery' && !options?.gameId) {
    const novelPool = selectNovelPositionsForConcept(options?.conceptId, kind);
    const freshNovel = novelPool.filter(
      (entry) => !excludeSet.has(buildExercisePositionKey(`novel:${entry.id}`, entry.moves.length + 1)),
    );
    const nonImmediate =
      novelPool.length > 1 && lastExcludedKey
        ? novelPool.filter(
            (entry) =>
              buildExercisePositionKey(`novel:${entry.id}`, entry.moves.length + 1) !== lastExcludedKey,
          )
        : novelPool;
    const picked =
      freshNovel[0] ??
      nonImmediate[(options?.excludeKeys?.length ?? 0) % Math.max(1, nonImmediate.length)] ??
      novelPool[0];
    if (picked) {
      return buildNovelCorpusExercise(picked, kind, options?.theme ?? 'xianxia');
    }
  }

  const realCandidates: RealCandidateTurn[] = [];
  for (let gameIdx = 0; gameIdx < orderedGames.length; gameIdx += 1) {
    const game = orderedGames[gameIdx]!;
    const signMapsByMoveNumber = new Map<number, readonly (readonly (-1 | 0 | 1)[])[]>();
    try {
      const replay = GoGameSession.create(game.rules);
      for (const move of game.moves) {
        const res = replay.playVertex(move.color, move.vertex);
        if (!res.ok) break;
        if (replay.getPhase() === 'scoring' && move.moveNumber < game.moves.length) {
          replay.disputeScoring();
        }
        signMapsByMoveNumber.set(
          move.moveNumber,
          replay.getSignMap().map((row) => [...row]),
        );
      }
    } catch {
      signMapsByMoveNumber.clear();
    }
    const openingPhaseEnd =
      game.moves.length > 0 ? Math.max(6, Math.round(game.moves.length * 0.3)) : 16;
    const endgamePhaseStart =
      game.moves.length > 0 ? Math.max(openingPhaseEnd + 1, Math.round(game.moves.length * 0.72)) : 40;
    const lastTurnNum = game.turns[game.turns.length - 1]?.turnNumber;

    for (const turn of game.turns) {
      const pa = turn.playerAssessment;
      if (!pa || pa.topPlayerAlternatives.length === 0) continue;
      const isPass = turn.playerMoveGtp.toLowerCase() === 'pass';
      if ((pa.scoreLoss ?? 0) < 0.8 && isPass) continue;
      const isLastTurn = turn.turnNumber === lastTurnNum;
      const enteredScoring =
        isPass &&
        isLastTurn &&
        turn.aiMoveGtp === null &&
        (game.phase === 'scoring' || game.phase === 'finished') &&
        game.moves.length === turn.playerMoveNumber;
      if (
        isPassScoringAnomaly(turn, {
          endgamePhaseStart,
          isLastTurn,
          enteredScoring,
        })
      ) {
        continue;
      }
      const prevMove =
        turn.playerMoveNumber >= 2 ? game.moves[turn.playerMoveNumber - 2] : undefined;
      const concepts = classifyMoveConcepts({
        boardSize: game.rules.boardSize,
        moveNumber: turn.playerMoveNumber,
        turn,
        prevOpponentGtp: prevMove && prevMove.color !== turn.playerColor ? prevMove.gtpCoord : null,
        signMapAfter: signMapsByMoveNumber.get(turn.playerMoveNumber) ?? null,
      });
      const conceptId = options?.conceptId
        ? concepts.includes(options.conceptId)
          ? options.conceptId
          : null
        : (concepts[0] ?? 'shape_efficiency');
      if (!conceptId) continue;

      const bestLead = pa.topPlayerAlternatives[0]?.scoreLead ?? 0;
      const rawStrong = Array.from(
        new Set(
          pa.topPlayerAlternatives
            .filter((alt) => Math.abs(bestLead - alt.scoreLead) <= 1.2)
            .map((alt) => alt.gtpCoord.toUpperCase()),
        ),
      );
      const nonPassStrong = rawStrong.filter((c) => c !== 'PASS');
      const expectedSoundCoords = (nonPassStrong.length > 0 ? nonPassStrong : rawStrong).slice(0, 3);
      if (expectedSoundCoords.length === 0) continue;

      const playableCoords = Array.from(
        new Set(
          pa.topPlayerAlternatives
            .filter((alt) => {
              const delta = Math.abs(bestLead - alt.scoreLead);
              return delta > 1.2 && delta <= 3.0;
            })
            .map((alt) => alt.gtpCoord.toUpperCase())
            .filter((c) => c !== 'PASS' && !expectedSoundCoords.includes(c)),
        ),
      ).slice(0, 3);

      const transferPriorityBonus =
        kind === 'transfer' && options?.gameId && game.gameId !== options.gameId ? 500 : 0;
      const richnessScore =
        transferPriorityBonus +
        (pa.scoreLoss ?? 0) * 10 +
        playableCoords.length * 4 +
        (turn.playerMoveNumber >= 3 && turn.playerMoveNumber <= 40 ? 3 : 0) -
        (turn.recommendationTelemetry?.shownAtCommit ||
        turn.recommendationTelemetry?.revealedDuringTurn
          ? 2
          : 0) -
        gameIdx * 0.5;

      realCandidates.push({
        game,
        turn,
        conceptId,
        expectedSoundCoords,
        playableCoords,
        score: richnessScore,
        key: buildExercisePositionKey(game.gameId, turn.playerMoveNumber),
      });
    }
  }

  realCandidates.sort((a, b) => b.score - a.score || b.turn.playerMoveNumber - a.turn.playerMoveNumber);
  const unexcludedReal = realCandidates.filter((cand) => !excludeSet.has(cand.key));

  const nonImmediateReal =
    realCandidates.length > 1 && lastExcludedKey
      ? realCandidates.filter((cand) => cand.key !== lastExcludedKey)
      : realCandidates;

  // For transfer, once unexcluded real-game candidates are exhausted, rotate smoothly into the novel corpus before repeating real games.
  const selectedReal =
    unexcludedReal[0] ??
    (kind === 'transfer' || kind === 'contextual_mastery' ? undefined : nonImmediateReal[0]);

  if (selectedReal) {
    const { game, turn, conceptId, expectedSoundCoords, playableCoords } = selectedReal;
    const theme = options?.theme ?? game.settings.theme;
    const conceptName = getConceptDisplayName(conceptId, theme);
    const prefixMoves = game.moves.slice(0, Math.max(0, turn.playerMoveNumber - 1));
    const predictionBeforeReveal =
      kind === 'discovery' || kind === 'transfer' || kind === 'contextual_mastery';

    let symmetryTransform: SymmetryTransformKind = 'identity';
    let origin: ComprehensionExerciseOrigin = 'real_game';
    let rules = game.rules;
    let moves: readonly PlayedMove[] = prefixMoves;
    let finalExpected = expectedSoundCoords;
    let finalPlayable = playableCoords;
    let gameMoveDisplay = turn.playerMoveGtp.toUpperCase();

    if (kind === 'transfer') {
      const transformIdx =
        (turn.playerMoveNumber + (options?.excludeKeys?.length ?? 0)) % SYMMETRY_TRANSFORMS.length;
      symmetryTransform = SYMMETRY_TRANSFORMS[transformIdx]!;
      origin = 'transformed_game';
      rules = transformRules(game.rules, symmetryTransform);
      moves = transformMoves(prefixMoves, game.rules.boardSize, symmetryTransform);
      finalExpected = transformGtpCoords(expectedSoundCoords, game.rules.boardSize, symmetryTransform);
      finalPlayable = transformGtpCoords(playableCoords, game.rules.boardSize, symmetryTransform);
      gameMoveDisplay =
        transformGtpCoords([turn.playerMoveGtp], game.rules.boardSize, symmetryTransform)[0] ??
        gameMoveDisplay;
    }

    const candidateOptions =
      kind === 'recognition'
        ? Array.from(new Set([...finalExpected, ...finalPlayable, gameMoveDisplay]))
            .slice(0, 4)
            .sort((a, b) => a.localeCompare(b))
        : undefined;

    const lossNote =
      turn.playerAssessment?.scoreLoss && turn.playerAssessment.scoreLoss >= 0.8
        ? ` (~${turn.playerAssessment.scoreLoss.toFixed(1)} pts shift)`
        : '';
    const revealSummary =
      origin === 'transformed_game'
        ? `Transformed continuation: top options in this orientation are ${finalExpected.join(', ')}${finalPlayable.length > 0 ? ` (playable: ${finalPlayable.join(', ')})` : ''}; the original game choice corresponded to ${gameMoveDisplay}${lossNote}.`
        : `In the game, ${turn.playerColor} played ${gameMoveDisplay}${lossNote}. Top sound options: ${finalExpected.join(', ')}${finalPlayable.length > 0 ? ` (playable alternatives: ${finalPlayable.join(', ')})` : ''}.`;

    const prompt =
      kind === 'transfer'
        ? `Transfer check (${conceptName}) — ${game.rules.boardSize}x${game.rules.boardSize}, ${turn.playerColor} to play on a rotated/mirrored board. Choose the strongest continuation and explain the principle cleanly.`
        : kind === 'discovery'
          ? `Prediction check (${conceptName}) — ${game.rules.boardSize}x${game.rules.boardSize}, ${turn.playerColor} to play. Predict the best move before revealing how the game actually went.`
          : kind === 'contextual_mastery'
            ? `Contextual check (${conceptName}) — ${game.rules.boardSize}x${game.rules.boardSize}, ${turn.playerColor} to play in a high-swing moment. Explain where standard local rules yield to whole-board urgency or trade.`
            : `Position before move ${turn.playerMoveNumber} (${turn.playerColor} played ${gameMoveDisplay}): how does "${conceptName}" guide a stronger choice?`;

    return {
      exerciseId: `ex_${crypto.randomUUID()}`,
      conceptId,
      stageTarget: kind,
      kind,
      sourceGameId: game.gameId,
      sourceMoveNumber: turn.playerMoveNumber,
      boardSize: game.rules.boardSize,
      rules,
      moves,
      prompt,
      ...(candidateOptions ? { candidateOptions } : {}),
      expectedSoundCoords: finalExpected,
      playableCoords: finalPlayable,
      explanationPrompt: CONCEPT_EXPLANATION_PROMPTS[conceptId],
      ...(kind === 'transfer'
        ? {
            novelVariationNote:
              'Transformed orientation: evaluate liberties, shape, and whole-board urgency fresh without relying on raw coordinate memory.',
          }
        : {}),
      origin,
      symmetryTransform,
      predictionBeforeReveal,
      revealSummary,
    };
  }

  // Fallback to synthetic corpus when no matching real-game candidate exists (or all transfer candidates were seen).
  const novelPool = selectNovelPositionsForConcept(options?.conceptId, kind);
  if (novelPool.length === 0) {
    return null;
  }
  const freshNovel = novelPool.filter(
    (entry) => !excludeSet.has(buildExercisePositionKey(`novel:${entry.id}`, entry.moves.length + 1)),
  );
  const nonImmediate =
    novelPool.length > 1 && lastExcludedKey
      ? novelPool.filter(
          (entry) =>
            buildExercisePositionKey(`novel:${entry.id}`, entry.moves.length + 1) !== lastExcludedKey,
        )
      : novelPool;
  const picked =
    freshNovel[0] ??
    nonImmediate[(options?.excludeKeys?.length ?? 0) % Math.max(1, nonImmediate.length)] ??
    novelPool[0]!;
  return buildNovelCorpusExercise(picked, kind, options?.theme ?? 'xianxia');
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
  const playableCoords = exercise.playableCoords ?? [];

  const syntheticAlts: AlternativeMove[] = [
    ...exercise.expectedSoundCoords.map((gtpCoord, idx) => ({
      gtpCoord,
      winrate: 0.54 - idx * 0.01,
      scoreLead: 0.6 - idx * 0.4,
      visits: 100,
      pv: [gtpCoord],
    })),
    ...playableCoords.map((gtpCoord, idx) => ({
      gtpCoord,
      winrate: 0.49 - idx * 0.01,
      scoreLead: -1.4 - idx * 0.3,
      visits: 60,
      pv: [gtpCoord],
    })),
  ];

  const audit = verifyBoardClaims(session, explanationText, syntheticAlts);
  const factualErrors = audit.contradictedClaims.map(
    (c) => c.contradictionReason ?? `Unverified claim near "${c.text}"`,
  );

  let soundChoice = false;
  let moveQualityBand: ExerciseMoveQualityBand = 'none';
  if (normalizedPick) {
    const legCheck = session.playGtp(session.getCurrentTurn(), normalizedPick);
    if (!legCheck.ok) {
      moveQualityBand = 'illegal';
      factualErrors.push(`Selected coordinate ${normalizedPick} is illegal: ${legCheck.message}`);
    } else if (exercise.expectedSoundCoords.includes(normalizedPick)) {
      moveQualityBand = 'strong';
      soundChoice = true;
    } else if (playableCoords.includes(normalizedPick)) {
      moveQualityBand = 'playable';
      soundChoice = true;
    } else {
      moveQualityBand = 'questionable';
      soundChoice = false;
    }
  } else {
    const mentionedStrong = audit.mentionedCoords.some((c) =>
      exercise.expectedSoundCoords.includes(c),
    );
    const mentionedPlayable = audit.mentionedCoords.some((c) => playableCoords.includes(c));
    soundChoice = mentionedStrong || mentionedPlayable;
  }

  const lower = explanationText.toLowerCase();
  const keywords = CONCEPT_KEYWORDS[exercise.conceptId] ?? [];
  const hits = keywords.filter((kw) => lower.includes(kw));
  const uncertaintyAcknowledged =
    /\b(maybe|perhaps|might|uncertain|not sure|unsure|depend|depends|variation|variations|if|unless|likely|could be|hard to read)\b/i.test(
      explanationText,
    );
  const distinctMentioned = new Set(audit.mentionedCoords);
  const comparedAlternatives =
    /\b(instead of|rather than|versus|vs\.?|compare|compared|comparing|comparison|better than|worse than|stronger than|weaker than|alternative|alternatives|unlike|whereas|on the other hand|trade-off|tradeoff)\b/i.test(
      explanationText,
    ) ||
    /\bif\s+(?:black|white|i|we|they|opponent)\s+(?:play|plays|respond|responds|answer|answers|cut|cuts|connect|connects|block|blocks|capture|captures)\b/i.test(
      explanationText,
    ) ||
    (distinctMentioned.size >= 2 && factualErrors.length === 0);

  const keywordBase = hits.length > 0 ? 0.45 + Math.min(0.3, hits.length * 0.12) : 0.18;
  const moveBonus = moveQualityBand === 'strong' ? 0.2 : moveQualityBand === 'playable' ? 0.12 : 0;
  const comparisonBonus = comparedAlternatives ? 0.12 : 0;
  const uncertaintyBonus = uncertaintyAcknowledged ? 0.08 : 0;
  const errorPenalty = Math.min(0.45, factualErrors.length * 0.22);

  const conceptualAlignment = Number(
    Math.min(1, Math.max(0, keywordBase + moveBonus + comparisonBonus + uncertaintyBonus - errorPenalty)).toFixed(2),
  );

  let feedback = '';
  if (
    input.orchestrator &&
    input.aiConfig &&
    input.aiConfig.providerId !== 'offline_demo' &&
    isPrivateHistorySharingAllowed(input.aiConfig.providerId)
  ) {
    const llmRes = await input.orchestrator.executeStructuredJson<{ readonly feedback: string }>({
      aiConfig: input.aiConfig,
      theme: input.theme ?? 'xianxia',
      prompt: [
        'Evaluate a Go learner response to an optional reflection exercise. Stay concise, encouraging, and grounded ONLY in verified facts.',
        `Concept: ${exercise.conceptId} | Strong coords: ${exercise.expectedSoundCoords.join(', ')} | Playable backups: ${playableCoords.join(', ') || 'none'}`,
        `Selected coord: ${normalizedPick ?? 'none'} | Quality band: ${moveQualityBand} | Sound choice: ${soundChoice}`,
        `Compared alternatives: ${comparedAlternatives} | Honest uncertainty: ${uncertaintyAcknowledged}`,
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
      const feedbackAudit = verifyBoardClaims(session, llmRes.data.feedback, syntheticAlts);
      if (feedbackAudit.contradictedClaims.length === 0) {
        feedback = llmRes.data.feedback;
      }
    }
  }

  if (!feedback) {
    const parts: string[] = [];
    if (moveQualityBand === 'strong') {
      parts.push(`Strong choice — ${normalizedPick} hits the main priority here.`);
    } else if (moveQualityBand === 'playable') {
      parts.push(
        `Playable choice — ${normalizedPick} keeps a solid balance; also compare it against ${exercise.expectedSoundCoords.join(' / ')}.`,
      );
    } else if (moveQualityBand === 'illegal') {
      parts.push(
        `${normalizedPick} is illegal on this board — examine ${exercise.expectedSoundCoords.join(' / ')} instead.`,
      );
    } else if (moveQualityBand === 'questionable') {
      parts.push(
        `${normalizedPick} looks secondary or passive here; compare its urgency against ${exercise.expectedSoundCoords.join(' / ')}.`,
      );
    } else {
      parts.push(
        `Sound continuations in this position include ${exercise.expectedSoundCoords.join(' / ')}${playableCoords.length > 0 ? ` (playable: ${playableCoords.join(', ')})` : ''}.`,
      );
    }

    if (factualErrors.length > 0) {
      parts.push(`Board check note: ${factualErrors[0]}.`);
    } else if (hits.length > 0) {
      parts.push(`Your reasoning connected cleanly to ${hits.slice(0, 2).join(' & ')}.`);
    } else {
      parts.push('Try tying your idea explicitly to liberties, cutting seams, or whole-board urgency.');
    }

    if (comparedAlternatives) {
      parts.push('Great counterfactual habit comparing alternative continuations.');
    }
    if (uncertaintyAcknowledged) {
      parts.push('Good calibration noting open variations rather than forcing false certainty.');
    }
    feedback = parts.join(' ');
  }

  const hasSubstantiveReasoning = hits.length >= 1 || comparedAlternatives;
  const awardedEvidenceType: ComprehensionExerciseEvaluation['awardedEvidenceType'] =
    factualErrors.length > 0
      ? null
      : exercise.kind === 'recognition'
        ? soundChoice || conceptualAlignment >= 0.65
          ? 'recognition'
          : null
        : exercise.kind === 'contextual_mastery'
          ? soundChoice && conceptualAlignment >= 0.55 && hasSubstantiveReasoning
            ? 'contextual_mastery'
            : null
          : (soundChoice && conceptualAlignment >= 0.45 && hasSubstantiveReasoning) ||
              (moveQualityBand === 'none' && conceptualAlignment >= 0.65 && hasSubstantiveReasoning)
            ? exercise.kind
            : null;

  const finalFeedback =
    soundChoice && awardedEvidenceType === null && exercise.kind !== 'recognition'
      ? `${feedback} Add why this principle works (liberties, shape, whole-board priority, or comparing alternatives) to record comprehension evidence.`
      : feedback;

  return {
    exerciseId: exercise.exerciseId,
    conceptId: exercise.conceptId,
    selectedCoord: normalizedPick,
    soundChoice,
    moveQualityBand,
    expectedSoundCoords: exercise.expectedSoundCoords,
    playableCoords,
    factualErrors,
    conceptualAlignment,
    uncertaintyAcknowledged,
    comparedAlternatives,
    ...(exercise.revealSummary ? { revealedContext: exercise.revealSummary } : {}),
    feedback: finalFeedback,
    awardedEvidenceType,
  };
}
