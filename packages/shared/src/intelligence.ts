import type {
  AlternativeMove,
  ArtifactCategory,
  BackgroundJobRecord,
  BoardSize,
  HumanSLProfile,
  JournalEntryRecord,
  MoveQuality,
  PlayedMove,
  RulesConfig,
  RulesetPreset,
  StoneColor,
  ThemeMode,
} from './types.js';

export const GO_CONCEPT_IDS = [
  'liberties_atari',
  'life_death_eyes',
  'connection_cut',
  'shape_efficiency',
  'opening_direction',
  'territory_influence',
  'initiative_sente',
  'sacrifice_trade',
  'ko_tactics',
  'endgame_counting',
] as const;

export type GoConceptId = (typeof GO_CONCEPT_IDS)[number];

export const GO_SHAPE_PATTERN_IDS = [
  'ponnuki',
  'kosumi',
  'tigers_mouth',
  'bamboo_joint',
  'empty_triangle',
  'contact_hane',
  'snapback',
] as const;

export type GoShapePatternId = (typeof GO_SHAPE_PATTERN_IDS)[number];

export interface GamePatternHighlight {
  readonly patternId: GoShapePatternId;
  readonly label: string;
  readonly moveNumbers: readonly number[];
  readonly coords: readonly string[];
  readonly count: number;
  readonly summary: string;
  readonly relatedCodexLessonId?: string;
}

export interface GoConceptRubricEntry {
  readonly id: GoConceptId;
  readonly label: string;
  readonly classicLabel: string;
  readonly description: string;
  readonly relatedCodexLessons: readonly string[];
}

export const GO_CONCEPT_RUBRIC: readonly GoConceptRubricEntry[] = [
  {
    id: 'liberties_atari',
    label: 'Breath & Atari (气 · 叫吃)',
    classicLabel: 'Liberties & Atari',
    description: 'Counting group liberties, spotting self-atari, and rescuing or capturing threatened stones.',
    relatedCodexLessons: ['intersections-and-liberties', 'capture-opener', 'save-atari-stone'],
  },
  {
    id: 'life_death_eyes',
    label: 'Twin-Eye Vitality (做眼 · 杀棋)',
    classicLabel: 'Life, Death & Two Eyes',
    description: 'Recognizing true vs. false eyes, living shapes, and vital points inside groups.',
    relatedCodexLessons: ['two-eyes-life', 'false-eye-kill'],
  },
  {
    id: 'connection_cut',
    label: 'Seams & Cutting (断与连)',
    classicLabel: 'Connection & Cutting',
    description: 'Keeping allied stones connected while splitting weak enemy groups via ladders, nets, or cuts.',
    relatedCodexLessons: ['cut-and-connect', 'ladder-chase', 'ladder-breaker', 'net-geta'],
  },
  {
    id: 'shape_efficiency',
    label: 'Stone Shape (棋形)',
    classicLabel: 'Shape & Efficiency',
    description: 'Building resilient kosumi diagonals, ponnuki capture diamonds, tiger mouths, bamboo joints, and bases instead of heavy empty triangles.',
    relatedCodexLessons: ['good-vs-bad-shapes', 'kosumi-diagonal', 'ponnuki-diamond', 'make-a-base'],
  },
  {
    id: 'opening_direction',
    label: 'Opening Compass (布局方向)',
    classicLabel: 'Opening Direction',
    description: 'Prioritizing corners, enclosures, approaches, and urgent sides before quiet center play.',
    relatedCodexLessons: ['corners-sides-center', 'make-a-base'],
  },
  {
    id: 'territory_influence',
    label: 'Cash vs. Aura (实地与外势)',
    classicLabel: 'Territory vs. Influence',
    description: 'Balancing secured corner/side points against outward thickness and moyo potential.',
    relatedCodexLessons: ['territory-vs-influence'],
  },
  {
    id: 'initiative_sente',
    label: 'Sente & Tenuki (先手 · 脱先)',
    classicLabel: 'Initiative (Sente) & Tenuki',
    description: 'Distinguishing urgent local answers from gote follow-ups where playing elsewhere gains more.',
    relatedCodexLessons: ['sente-and-tenuki'],
  },
  {
    id: 'sacrifice_trade',
    label: 'Discarding Stones (弃子 · 扑)',
    classicLabel: 'Sacrifice & Trades',
    description: 'Letting go of damaged stones or using snapbacks/throw-ins to win a larger outside gain.',
    relatedCodexLessons: ['snapback-tesuji', 'snapback-throw-in', 'suicide-capture-exception'],
  },
  {
    id: 'ko_tactics',
    label: 'Eternity Ko (劫争)',
    classicLabel: 'Ko Tactics & Threats',
    description: 'Timing ko captures, creating clean ko threats, and avoiding illegal immediate recaptures.',
    relatedCodexLessons: ['ko-rule'],
  },
  {
    id: 'endgame_counting',
    label: 'Closing Borders (官子 · 收官)',
    classicLabel: 'Endgame & Counting',
    description: 'Estimating territory boundaries, invading cleanly, and sealing borders in order of point value.',
    relatedCodexLessons: ['area-scoring', 'invasion-and-endgame'],
  },
];

export const COMPREHENSION_STAGES = [
  'recognition',
  'explanation',
  'discovery',
  'transfer',
  'contextual_mastery',
] as const;

export type ComprehensionStage = (typeof COMPREHENSION_STAGES)[number];

export type GameReviewStatus = 'idle' | 'pending' | 'running' | 'ready' | 'failed' | 'stale';

export interface GameRecommendationMetrics {
  readonly totalTurns: number;
  readonly evaluatedTurns: number;
  readonly assistedTurns: number;
  readonly unassistedTurns: number;
  readonly unknownTurns: number;
  readonly explicitAcceptedTurns: number;
  readonly independentSoundTurns: number;
  readonly assistedMeasuredTurns?: number;
  readonly unassistedMeasuredTurns?: number;
  readonly avgScoreLossAssisted: number | null;
  readonly avgScoreLossUnassisted: number | null;
}

export interface GameTurningPoint {
  readonly turnId: string;
  readonly turnNumber: number;
  readonly moveNumber: number;
  readonly color: StoneColor;
  readonly coord: string;
  readonly moveQuality: MoveQuality | null;
  readonly scoreLoss: number | null;
  readonly winrateAfter: number | null;
  readonly tacticalSummary: string;
  readonly topAlternatives: readonly AlternativeMove[];
  readonly concepts: readonly GoConceptId[];
  readonly detectedPatterns?: readonly GoShapePatternId[];
  readonly assisted: boolean | null;
}

export interface GameStrongMoment {
  readonly turnId: string;
  readonly turnNumber: number;
  readonly moveNumber: number;
  readonly color: StoneColor;
  readonly coord: string;
  readonly moveQuality: MoveQuality | null;
  readonly scoreLoss: number | null;
  readonly tacticalSummary: string;
  readonly concepts: readonly GoConceptId[];
  readonly detectedPatterns?: readonly GoShapePatternId[];
  readonly assisted: boolean | null;
}

export interface GameConceptObservation {
  readonly conceptId: GoConceptId;
  readonly observations: number;
  readonly soundCount: number;
  readonly slipCount: number;
  readonly unassistedObservations: number;
  readonly unassistedSoundCount: number;
  readonly assistedObservations: number;
  readonly assistedSoundCount: number;
  readonly evaluatedObservations?: number;
  readonly unassistedEvaluatedObservations?: number;
  readonly assistedEvaluatedObservations?: number;
  readonly exampleMoveNumbers: readonly number[];
}

export interface PostGameReflectionExchange {
  readonly askTurnId: string;
  readonly gameRevision: number;
  readonly playerMessage: string;
  readonly aiReplyExcerpt?: string | null;
  readonly mentionedCoords?: readonly string[];
  readonly createdAt: string;
}

export interface PostGameDiscussionSummary {
  readonly exchangeCount: number;
  readonly latestAskRevision: number;
  readonly hasStructuredReviewAsk: boolean;
  readonly playerReflections: readonly PostGameReflectionExchange[];
}

export type ReflectionSyncStatus = 'synced' | 'updating' | 'pending_refresh' | 'failed';

export interface GamePhaseSummary {
  readonly turns: number;
  readonly soundCount: number;
  readonly soundRate: number | null;
}

export interface GameCoachingDigest {
  readonly headline: string;
  readonly peakLead: {
    readonly moveNumber: number;
    readonly scoreLead: number;
  } | null;
  readonly phaseArc: {
    readonly opening: GamePhaseSummary;
    readonly middle: GamePhaseSummary;
    readonly endgame: GamePhaseSummary;
  };
  readonly breakthroughSummary: string | null;
  readonly keyDecisionSummary: string | null;
  readonly urgencyClusterCount: number;
  readonly undoHotspots: readonly {
    readonly moveNumber: number;
    readonly undoCount: number;
  }[];
  readonly passAnomalyCount: number;
  readonly playerVoiceHighlights: readonly string[];
  readonly nextGameCue: string;
}

export interface CatchUpReviewsRequest {
  readonly maxGames?: number;
  readonly refreshOutdatedExtractors?: boolean;
  readonly preserveLlmSummaries?: boolean;
}

export interface GameReviewArtifactPayload {
  readonly gameId: string;
  readonly gameRevision: number;
  readonly gameplayFingerprint?: string;
  readonly boardSize: BoardSize;
  readonly rulesetPreset: RulesetPreset;
  readonly personaId: string;
  readonly humanSLProfile: HumanSLProfile;
  readonly theme: ThemeMode;
  readonly terminalReason: string;
  readonly finalResultLabel: string | null;
  readonly recommendationMetrics: GameRecommendationMetrics;
  readonly turningPoints: readonly GameTurningPoint[];
  readonly strongMoments: readonly GameStrongMoment[];
  readonly conceptObservations: readonly GameConceptObservation[];
  readonly notablePatterns?: readonly GamePatternHighlight[];
  readonly undoStats?: {
    readonly undoCount: number;
    readonly undoneTurnCount: number;
    readonly nonDefaultAiPickCount: number;
  };
  readonly postGameDiscussion?: PostGameDiscussionSummary;
  readonly coachingDigest?: GameCoachingDigest;
  readonly mentorSummary: string;
  readonly llmSynthesized: boolean;
  readonly modelMeta: string | null;
  readonly promptVersion: string;
}

export interface ConceptEvidenceSnippet {
  readonly gameId: string;
  readonly moveNumber: number;
  readonly coord: string;
  readonly assisted: boolean | null;
  readonly sound: boolean;
  readonly evaluated?: boolean;
  readonly kind: 'play' | 'explanation' | 'exercise';
  readonly note: string;
}

export interface AwardedExerciseEvidenceRecord {
  readonly exerciseId: string;
  readonly sourceGameId: string;
  readonly sourceGameRev: number;
  readonly sourceGameplayFingerprint?: string | null;
  readonly awardedType:
    | 'recognition'
    | 'explanation'
    | 'discovery'
    | 'transfer'
    | 'contextual_mastery';
  readonly snippet: ConceptEvidenceSnippet;
}

export interface ConceptComprehensionPayload {
  readonly conceptId: GoConceptId;
  readonly stage: ComprehensionStage;
  readonly previousStage: ComprehensionStage | null;
  readonly confidence: number;
  readonly coverage: 'sparse' | 'emerging' | 'solid';
  readonly assistedSamples: number;
  readonly unassistedSamples: number;
  readonly unknownRecSamples: number;
  readonly unassistedSoundRate: number | null;
  readonly assistedSoundRate: number | null;
  readonly distinctGameIds: readonly string[];
  readonly explanationEvidenceCount: number;
  readonly transferEvidenceCount: number;
  readonly contextualEvidenceCount?: number;
  readonly distinctDifficulties?: readonly HumanSLProfile[];
  readonly unassistedDifficulties?: readonly HumanSLProfile[];
  readonly firstObservedAt?: string | null;
  readonly lastObservedAt?: string | null;
  readonly qualitativeSummary?: string;
  readonly awardedExercises?: readonly AwardedExerciseEvidenceRecord[];
  readonly recentEvidence: readonly ConceptEvidenceSnippet[];
  readonly whyChanged: string;
}

export interface DifficultyTendencyBucket {
  readonly humanSLProfile: HumanSLProfile;
  readonly gamesCount: number;
  readonly evaluatedTurns: number;
  readonly assistedTurns: number;
  readonly unassistedTurns: number;
  readonly avgScoreLoss: number | null;
  readonly avgScoreLossUnassisted: number | null;
  readonly soundRate: number | null;
}

export interface TendencyArtifactPayload {
  readonly gamesAnalyzed: number;
  readonly unassistedGamesCount?: number;
  readonly gameIds: readonly string[];
  readonly totalEvaluatedTurns: number;
  readonly assistedTurns: number;
  readonly unassistedTurns: number;
  readonly unknownRecTurns: number;
  readonly avgScoreLossAssisted: number | null;
  readonly avgScoreLossUnassisted: number | null;
  readonly byDifficulty: readonly DifficultyTendencyBucket[];
  readonly recurringMistakeConcepts: readonly GoConceptId[];
  readonly emergingStrengthConcepts: readonly GoConceptId[];
  readonly independentDecisionTrend: string;
  readonly narrativeSummary: string;
  readonly uncertaintyNote: string;
  readonly whyChanged: string;
}

export interface PersonaMemoryItem {
  readonly memoryId: string;
  readonly sourceGameId: string;
  readonly moveNumber: number | null;
  readonly kind: 'turning_point' | 'banter_callback' | 'question' | 'milestone';
  readonly factVsFiction: 'grounded_event' | 'playful_callback';
  readonly summary: string;
  readonly playerQuote?: string | null;
  readonly personaQuote?: string | null;
  readonly createdAt: string;
  readonly editedByPlayer?: boolean;
  readonly suppressed?: boolean;
}

export interface PersonaMemoryArtifactPayload {
  readonly personaId: string;
  readonly theme: ThemeMode;
  readonly spoilerEligible: boolean;
  readonly disabled: boolean;
  readonly memories: readonly PersonaMemoryItem[];
  readonly deletedMemoryIds?: readonly string[];
  readonly suppressedMemoryIds?: readonly string[];
  readonly relationshipSummary: string;
  readonly lastSurfacedMemoryIds: readonly string[];
}

export interface JournalCandidateItem {
  readonly candidateId: string;
  readonly gameId: string;
  readonly moveNumber: number;
  readonly coord: string;
  readonly conceptTags: readonly GoConceptId[];
  readonly boardSnapshot: string;
  readonly relevantDialogue: string;
  readonly suggestedReflection: string;
  readonly engineEvidence: string;
  readonly promotedEntryId?: string | null;
  readonly dismissed?: boolean;
}

export interface JournalCandidateArtifactPayload {
  readonly gameId: string;
  readonly candidates: readonly JournalCandidateItem[];
}

export interface PerceptionDeltaItem {
  readonly category: ArtifactCategory;
  readonly scopeKey: string;
  readonly action: 'created' | 'updated' | 'noop';
  readonly previousVersion: number | null;
  readonly newVersion: number;
  readonly whyChanged: string;
}

export interface PerceptionDeltaArtifactPayload {
  readonly gameId: string;
  readonly gameRevision: number;
  readonly changes: readonly PerceptionDeltaItem[];
}

export interface ContextPackArtifactPayload {
  readonly personaId: string;
  readonly theme: ThemeMode;
  readonly spoilerEligible: boolean;
  readonly generatedFromGameIds: readonly string[];
  readonly playerTendencyBullets: readonly string[];
  readonly conceptFocusBullets: readonly string[];
  readonly personaMemoryBullets: readonly string[];
  readonly confirmedJournalBullets: readonly string[];
  readonly tokenEstimate: number;
}

// ---------------------------------------------------------------------------
// Issue #1: Mentor validation & grounded counterfactuals
// ---------------------------------------------------------------------------

export interface MentorValidationPosition {
  readonly id: string;
  readonly label: string;
  readonly boardSize: BoardSize;
  readonly rules: RulesConfig;
  readonly moves: readonly PlayedMove[];
  readonly playerQuestion: string;
  readonly categoryTags: readonly GoConceptId[];
  readonly candidateMoves: readonly string[];
  readonly topAlternatives: readonly AlternativeMove[];
  readonly notes: string;
}

export interface VerifiedBoardClaim {
  readonly claimType: 'coord_legal' | 'coord_illegal' | 'coord_occupied' | 'capture_or_atari' | 'pv_sequence';
  readonly coord?: string;
  readonly text: string;
  readonly verified: boolean;
  readonly contradictionReason?: string;
}

export interface BoardClaimAudit {
  readonly mentionedCoords: readonly string[];
  readonly verifiedClaims: readonly VerifiedBoardClaim[];
  readonly contradictedClaims: readonly VerifiedBoardClaim[];
  readonly claimCount?: number;
  readonly unchecked?: boolean;
  readonly factualAccuracy: number;
  readonly referencedEngineEvidence: boolean;
}

export type MentorValidationRunMode =
  | 'blind'
  | 'reconciled'
  | 'grounded'
  | 'rec_only'
  | 'unassisted_omission'
  | 'unassisted_distilled'
  | 'broker_enriched';

export interface MentorValidationResult {
  readonly positionId: string;
  readonly mode: MentorValidationRunMode;
  readonly model: string;
  readonly promptVersion: string;
  readonly responseText: string;
  readonly audit: BoardClaimAudit;
  readonly groundingScore: number;
  readonly counterfactualConsistency: number;
  readonly calibrationScore: number;
  readonly pedagogicalScore: number;
  readonly revisedUnsupportedClaims: readonly string[];
  readonly unsupportedClaimFlags: readonly string[];
  readonly latencyMs: number;
  readonly fallbackUsed?: boolean;
  readonly fallbackReason?: string | null;
  readonly promptTokensEstimate?: number;
  readonly responseTokensEstimate?: number;
  readonly unassistedLeakCount?: number;
  readonly unassistedLeakedCoords?: readonly string[];
}

export interface MentorValidationReport {
  readonly generatedAt: string;
  readonly corpusSize: number;
  readonly results: readonly MentorValidationResult[];
  readonly summaryByMode: Record<
    MentorValidationRunMode,
    {
      readonly count: number;
      readonly avgFactualAccuracy: number;
      readonly avgGroundingScore: number;
      readonly avgCounterfactualConsistency: number;
      readonly avgCalibrationScore: number;
      readonly unsupportedFlagCount: number;
      readonly avgPedagogicalScore?: number;
      readonly llmSuccessCount?: number;
      readonly fallbackCount?: number;
      readonly avgLatencyMs?: number;
      readonly totalPromptTokensEstimate?: number;
      readonly totalResponseTokensEstimate?: number;
      readonly unassistedLeakTotal?: number;
    }
  >;
}

// ---------------------------------------------------------------------------
// Issue #2: Optional Comprehension Exercises
// ---------------------------------------------------------------------------

export type ComprehensionExerciseKind =
  | 'recognition'
  | 'explanation'
  | 'discovery'
  | 'transfer'
  | 'contextual_mastery';

export type ComprehensionExerciseOrigin =
  | 'real_game'
  | 'transformed_game'
  | 'synthetic_corpus';

export type SymmetryTransformKind =
  | 'identity'
  | 'rot90'
  | 'rot180'
  | 'rot270'
  | 'flip_h'
  | 'flip_v';

export type ExerciseMoveQualityBand =
  | 'strong'
  | 'playable'
  | 'questionable'
  | 'illegal'
  | 'none';

export interface ComprehensionExercise {
  readonly exerciseId: string;
  readonly conceptId: GoConceptId;
  readonly stageTarget: ComprehensionStage;
  readonly kind: ComprehensionExerciseKind;
  readonly sourceGameId: string;
  readonly sourceMoveNumber: number;
  readonly boardSize: BoardSize;
  readonly rules: RulesConfig;
  readonly moves: readonly PlayedMove[];
  readonly prompt: string;
  readonly candidateOptions?: readonly string[];
  readonly expectedSoundCoords: readonly string[];
  readonly playableCoords?: readonly string[];
  readonly explanationPrompt: string;
  readonly novelVariationNote?: string;
  readonly origin?: ComprehensionExerciseOrigin;
  readonly symmetryTransform?: SymmetryTransformKind;
  readonly predictionBeforeReveal?: boolean;
  readonly revealSummary?: string;
}

export type PublicComprehensionExercise = Omit<
  ComprehensionExercise,
  'expectedSoundCoords' | 'playableCoords' | 'revealSummary'
>;

export interface ComprehensionExerciseEvaluation {
  readonly exerciseId: string;
  readonly conceptId: GoConceptId;
  readonly selectedCoord?: string | null;
  readonly soundChoice: boolean;
  readonly moveQualityBand?: ExerciseMoveQualityBand;
  readonly expectedSoundCoords?: readonly string[];
  readonly playableCoords?: readonly string[];
  readonly factualErrors: readonly string[];
  readonly conceptualAlignment: number;
  readonly uncertaintyAcknowledged: boolean;
  readonly comparedAlternatives?: boolean;
  readonly revealedContext?: string;
  readonly feedback: string;
  readonly awardedEvidenceType: ComprehensionExerciseKind | null;
}

// ---------------------------------------------------------------------------
// HTTP API Contracts for M9 (Post-Game Review & Historical Intelligence Pipeline)
// ---------------------------------------------------------------------------

export interface GameReviewStatusResponse {
  readonly gameId: string;
  readonly status: GameReviewStatus;
  readonly reflectionSyncStatus?: ReflectionSyncStatus;
  readonly job: BackgroundJobRecord | null;
  readonly review: GameReviewArtifactPayload | null;
  readonly candidates: readonly JournalCandidateItem[];
  readonly perceptionDelta: PerceptionDeltaArtifactPayload | null;
  readonly staleReason?: string | null;
}

export interface IntelligenceOverviewResponse {
  readonly storageSupported: boolean;
  readonly pendingJobsCount: number;
  readonly failedJobsCount: number;
  readonly reviewedGamesCount: number;
  readonly concepts: readonly ConceptComprehensionPayload[];
  readonly tendency: TendencyArtifactPayload | null;
  readonly recentDeltas: readonly PerceptionDeltaArtifactPayload[];
  readonly gamesWithReviewStatus: readonly { readonly gameId: string; readonly status: GameReviewStatus }[];
}

export interface ProgressReviewRequest {
  readonly gameIds?: readonly string[];
  readonly theme?: ThemeMode;
  readonly spoilersEnabled?: boolean;
  readonly useLlm?: boolean;
}

export interface ProgressReviewResponse {
  readonly gamesCovered: number;
  readonly missingGameIds?: readonly string[];
  readonly assistedTurns: number;
  readonly unassistedTurns: number;
  readonly summary: string;
  readonly byDifficulty: readonly DifficultyTendencyBucket[];
  readonly representativeMoments: readonly GameTurningPoint[];
  readonly uncertaintyNote: string;
  readonly llmSynthesized: boolean;
  readonly retrievalStats: {
    readonly tierUsed: 'context_pack' | 'structured_heads' | 'fts_expanded' | 'raw_fallback';
    readonly estimatedTokens: number;
    readonly latencyMs: number;
  };
}

export interface PersonaMemoriesResponse {
  readonly personaId: string;
  readonly theme: ThemeMode;
  readonly spoilersEnabled: boolean;
  readonly payload: PersonaMemoryArtifactPayload | null;
}

export interface UpdatePersonaMemoryRequest {
  readonly theme?: ThemeMode;
  readonly spoilersEnabled?: boolean;
  readonly disabled?: boolean;
  readonly editMemory?: { readonly memoryId: string; readonly summary: string };
  readonly suppressMemoryId?: string;
  readonly restoreMemoryId?: string;
  readonly deleteMemoryId?: string;
}

export interface GenerateExerciseRequest {
  readonly conceptId?: GoConceptId;
  readonly gameId?: string;
  readonly kind?: ComprehensionExercise['kind'];
  readonly excludeKeys?: readonly string[];
  readonly theme?: 'xianxia' | 'classic';
}

export interface EvaluateExerciseRequest {
  readonly exerciseId?: string;
  readonly exercise?: ComprehensionExercise;
  readonly selectedCoord?: string | null;
  readonly explanationText: string;
}

export interface JournalListResponse {
  readonly entries: readonly JournalEntryRecord[];
  readonly candidates?: readonly JournalCandidateItem[];
}

export interface CreateJournalEntryRequest {
  readonly gameId?: string | null;
  readonly moveNo?: number | null;
  readonly sourceArtifactId?: string | null;
  readonly candidateId?: string | null;
  readonly conceptTags?: readonly string[];
  readonly boardSnapshot?: string | null;
  readonly relevantDialogue?: string | null;
  readonly playerNote: string;
  readonly mentorReflection?: string | null;
  readonly confirmedByPlayer?: boolean;
  readonly theme?: ThemeMode;
  readonly spoilerEligible?: boolean;
}

export interface UpdateJournalEntryRequest {
  readonly playerNote?: string;
  readonly mentorReflection?: string | null;
  readonly conceptTags?: readonly string[];
  readonly confirmedByPlayer?: boolean;
}
