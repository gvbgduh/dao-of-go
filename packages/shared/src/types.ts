import type { GameReviewStatus } from './intelligence.js';
import type { CuratedPersona } from '@dao-of-go/fellow-daoists';

export const HUMAN_SL_PROFILES = [
  'rank_20k', 'rank_19k', 'rank_18k', 'rank_17k', 'rank_16k', 'rank_15k', 'rank_14k',
  'rank_13k', 'rank_12k', 'rank_11k', 'rank_10k', 'rank_9k', 'rank_8k', 'rank_7k',
  'rank_6k', 'rank_5k', 'rank_4k', 'rank_3k', 'rank_2k', 'rank_1k',
  'rank_1d', 'rank_2d', 'rank_3d', 'rank_4d', 'rank_5d', 'rank_6d', 'rank_7d', 'rank_8d', 'rank_9d',
] as const;
export type HumanSLProfile = (typeof HUMAN_SL_PROFILES)[number];

export const BOARD_SIZES = [9, 13, 19] as const;
export type BoardSize = (typeof BOARD_SIZES)[number];

export type StoneColor = 'B' | 'W';
export type FlowId = 'codex' | 'tutor' | 'duel';
export type OpponentMode = 'ai' | 'human_local';
export type RemarkStyle = 'standard' | 'short_subtext';
export type EngineMode = 'katago_human_sl' | 'katago_standard' | 'offline_demo';
export type AssessorTier = 'katago_dual' | 'katago_standard' | 'offline_demo';
export type ThemeMode = 'xianxia' | 'classic';
export type CoachingFrequency = 'active' | 'mistakes_only' | 'on_demand' | 'off';
export type RecommendationProfile = 'superhuman' | HumanSLProfile;
export type MoveQuality = 'brilliant' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';
export type UnknownAssessmentReason = 'low_visits' | 'offline_demo' | 'no_katago' | 'query_failed';
export type GamePhase = 'playing' | 'scoring' | 'finished';
export type TerminalReason = 'scored' | 'resigned' | 'abandoned';
export type RecommendationMoveSource = 'board' | 'recommendation_chip' | 'unknown';
export type RecommendationTelemetrySource = 'live_client' | 'owner_backfill' | 'unknown';
export type ArtifactCategory =
  | 'game_review'
  | 'concept'
  | 'tendency'
  | 'persona_memory'
  | 'journal_candidate'
  | 'perception_delta'
  | 'context_pack';
export type JobStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface TurnRecommendationTelemetry {
  readonly available: boolean;
  readonly shownAtCommit: boolean;
  readonly revealedDuringTurn: boolean;
  readonly countShown: number;
  readonly shownCoords?: readonly string[];
  readonly matchedShownCoord?: boolean | null;
  readonly moveSource: RecommendationMoveSource;
  readonly source: RecommendationTelemetrySource;
}
export type TurnPhase = 'engine_pending' | 'narration_pending' | 'complete' | 'failed';
export type AiMood = 'calm' | 'amused' | 'impressed' | 'stern' | 'teasing' | 'focused';
export type MoveRejectionReason =
  | 'out_of_bounds'
  | 'occupied'
  | 'suicide'
  | 'ko'
  | 'superko'
  | 'wrong_phase'
  | 'wrong_turn'
  | 'invalid_coord';

export type BoardVertex = readonly [number, number];
export type SgfCoord = string & { readonly __brand: 'SgfCoord' };
export type GtpCoord = string & { readonly __brand: 'GtpCoord' };
export type PolicyIndex = number & { readonly __brand: 'PolicyIndex' };
export type OwnershipIndex = number & { readonly __brand: 'OwnershipIndex' };

export interface SpoilerSettings {
  readonly spoilersEnabled: boolean;
}

export interface SetupStone {
  readonly color: StoneColor;
  readonly vertex: BoardVertex;
}

export type RulesetPreset = 'chinese' | 'aga' | 'japanese' | 'new_zealand' | 'tromp_taylor';

export interface ProceduralPersona {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly bio: string;
  readonly classicCounterpartName: string;
  readonly classicCounterpartBio: string;
  readonly realm: string;
  readonly sect: string;
  readonly quirk: string;
  readonly playstyleBias: 'territorial' | 'influence' | 'tactical' | 'balanced' | 'trickster' | 'aggressive';
  readonly humanSLProfile: HumanSLProfile;
  readonly voiceDirective: string;
  readonly signatureLine: string;
  readonly seed: number;
}

export { rollProceduralCultivator } from './cultivator-generator.js';

export interface RulesConfig {
  readonly schemaVersion: 1;
  readonly boardSize: BoardSize;
  readonly initialStones: readonly SetupStone[];
  readonly initialPlayer: StoneColor;
  readonly rulesetPreset?: RulesetPreset;
  readonly koRule: 'POSITIONAL' | 'SITUATIONAL' | 'SIMPLE';
  readonly scoring: 'AREA' | 'TERRITORY';
  readonly suicideAllowed: boolean;
  readonly tax: 'NONE' | 'SEKI';
  readonly hasButton: false;
  readonly friendlyPassOk: true;
  readonly komi: number;
  readonly handicap: number;
  readonly whiteHandicapBonus: 'N' | 'N-1' | '0';
}

export interface PlayedMove {
  readonly moveNumber: number;
  readonly color: StoneColor;
  readonly vertex: BoardVertex | null;
  readonly sgfCoord: string;
  readonly gtpCoord: string;
  readonly isPass: boolean;
  readonly capturedCount: number;
}

export interface TacticalFacts {
  readonly capturedStones: number;
  readonly placedGroupLiberties: number;
  readonly isSelfAtari: boolean;
  readonly adjacentAtariCount: number;
  readonly isKoCapture: boolean;
  readonly summary: string;
}

export interface AlternativeMove {
  readonly gtpCoord: string;
  readonly winrate: number;
  readonly scoreLead: number;
  readonly visits: number;
  readonly pv: readonly string[];
}

export interface CandidateMove {
  readonly candidateId: string;
  readonly gtpCoord: string;
  readonly sgfCoord: string;
  readonly vertex: BoardVertex | null;
  readonly isPass: boolean;
  readonly gameRevision: number;
  readonly humanPolicy: number | null;
  readonly prior: number | null;
  readonly winrate: number | null;
  readonly scoreLead: number | null;
  readonly pv: readonly string[];
  readonly styleTag: string;
  readonly tacticalFacts?: TacticalFacts;
}

export interface TurnCandidateSelectionTelemetry {
  readonly shownCandidateIds: readonly string[];
  readonly shownCoords: readonly string[];
  readonly shownStyleTags: readonly string[];
  readonly defaultCandidateId: string;
  readonly defaultCoord: string;
  readonly pickedCandidateId: string;
  readonly pickedCoord: string;
  readonly pickedIndex: number;
  readonly pickedStyleTag: string;
  readonly pickedNonDefault: boolean;
  readonly pickedStrongCandidate: boolean;
  readonly avoidedRecentlyUndone: boolean;
  readonly recentlyUndoneCoords: readonly string[];
  readonly undoContextCount: number;
  readonly fallbackUsed: boolean;
}

export interface UndoneMoveSummary {
  readonly moveNumber: number;
  readonly color: StoneColor;
  readonly gtpCoord: string;
  readonly capturedCount: number;
}

export interface UndoneTurnSummary {
  readonly turnId: string;
  readonly turnNumber: number;
  readonly playerColor: StoneColor;
  readonly playerMoveNumber: number;
  readonly playerMoveGtp: string;
  readonly playerMessage: string | null;
  readonly playerMoveQuality: MoveQuality | null;
  readonly playerScoreLoss: number | null;
  readonly playerTacticalSummary: string | null;
  readonly aiColor: StoneColor | null;
  readonly aiMoveNumber: number | null;
  readonly aiMoveGtp: string | null;
  readonly aiTacticalSummary: string | null;
  readonly selectedCandidateId: string | null;
  readonly pickedNonDefault: boolean;
  readonly candidateSelectionTelemetry?: TurnCandidateSelectionTelemetry;
  readonly recommendationTelemetry?: TurnRecommendationTelemetry;
}

export interface UndoneBranchRecord {
  readonly undoId: string;
  readonly undoneAt: string;
  readonly fromRevision: number;
  readonly toRevision: number;
  readonly fromMoveCount: number;
  readonly toMoveCount: number;
  readonly undoneMoves: readonly UndoneMoveSummary[];
  readonly undoneTurns: readonly UndoneTurnSummary[];
  readonly undoneBanter: readonly BanterEntry[];
}

export interface TurnAssessment {
  readonly schemaVersion: 1;
  readonly assessorTier: AssessorTier;
  readonly engineMode: EngineMode;
  readonly humanSLProfile: HumanSLProfile;
  readonly rules: RulesConfig;
  readonly komi: number;
  readonly perspective: StoneColor;
  readonly visits: number;
  readonly playedMoveVisits: number;
  readonly winrateBefore: number | null;
  readonly winrateAfter: number | null;
  readonly scoreLeadBefore: number | null;
  readonly scoreLeadAfter: number | null;
  readonly scoreLoss: number | null;
  readonly rootScoreSwing: number | null;
  readonly humanPolicy: number | null;
  readonly moveQuality: MoveQuality | null;
  readonly unknownReason: UnknownAssessmentReason | null;
  readonly topPlayerAlternatives: readonly AlternativeMove[];
  readonly tacticalFacts: TacticalFacts;
}

export interface DeadGroupProposal {
  readonly gameRevision: number;
  readonly deadVertices: readonly BoardVertex[];
  readonly uncertainGroupCount: number;
}

export interface ChineseAreaScoreBreakdown {
  readonly scoringSystem?: RulesConfig['scoring'];
  readonly blackCapturesApplied?: number;
  readonly whiteCapturesApplied?: number;
  readonly rules: RulesConfig;
  readonly blackStonesOnBoard: number;
  readonly whiteStonesOnBoard: number;
  readonly blackTerritoryPoints: number;
  readonly whiteTerritoryPoints: number;
  readonly neutralDamePoints: number;
  readonly removedDeadBlackStones: number;
  readonly removedDeadWhiteStones: number;
  readonly komiApplied: number;
  readonly whiteHandicapBonusPoints: number;
  readonly blackTotal: number;
  readonly whiteTotal: number;
  readonly winner: StoneColor | 'Draw';
  readonly margin: number;
}

export type BuiltinAiProviderId =
  | 'codex'
  | 'claude'
  | 'kimi'
  | 'agy'
  | 'pi'
  | 'ollama'
  | 'openai_api'
  | 'anthropic_api'
  | 'offline_demo';

export type AiProviderId = BuiltinAiProviderId | (string & {});

export interface AiProviderConfig {
  readonly providerId: AiProviderId;
  readonly model: string | null;
  readonly thinkingLevel: string | null;
}

export interface BanterEntry {
  readonly entryId: string;
  readonly turnNumber: number;
  readonly turnId: string;
  readonly gameRevision: number;
  readonly speakerRole: 'player' | 'ai' | 'system';
  readonly speakerName: string;
  readonly message: string;
  readonly mood?: AiMood;
  readonly coaching?: string | null;
  readonly theme?: ThemeMode;
  readonly personaId?: string;
  readonly containsReminiscenceLore: boolean;
  readonly providerId?: AiProviderId;
  readonly model?: string | null;
  readonly fallbackUsed?: boolean;
  readonly fallbackReason?: string | null;
  readonly createdAt: string;
}

export interface TurnRecord {
  readonly turnId: string;
  readonly turnNumber: number;
  readonly requestId: string;
  readonly attemptId: string;
  readonly preTurnGameRevision: number;
  readonly gameRevision: number;
  readonly phase: TurnPhase;
  readonly playerColor: StoneColor;
  readonly playerMoveNumber: number;
  readonly playerMoveGtp: string;
  readonly playerMoveSgf: string;
  readonly playerCapturedCount: number;
  readonly playerMessage: string | null;
  readonly playerAssessment: TurnAssessment | null;
  readonly aiColor: StoneColor | null;
  readonly aiMoveNumber: number | null;
  readonly aiMoveGtp: string | null;
  readonly aiMoveSgf: string | null;
  readonly aiCapturedCount: number;
  readonly aiAssessment: TurnAssessment | null;
  readonly recommendedNextMoves?: readonly AlternativeMove[];
  readonly recommendationTelemetry?: TurnRecommendationTelemetry;
  readonly candidateSelectionTelemetry?: TurnCandidateSelectionTelemetry;
  readonly candidateShortlist: readonly CandidateMove[];
  readonly selectedCandidateId: string | null;
  readonly aiMessage: string | null;
  readonly aiMood: AiMood | null;
  readonly aiCoaching: string | null;
  readonly fallbackUsed?: boolean;
  readonly fallbackReason?: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface GameSettings {
  readonly rulesetPreset?: RulesetPreset;
  readonly proceduralPersona?: ProceduralPersona | null;
  readonly opponentMode?: OpponentMode;
  readonly playerColor?: StoneColor;
  readonly flow: FlowId;
  readonly engineMode: EngineMode;
  readonly personaId: string;
  readonly humanSLProfile: HumanSLProfile;
  readonly explicitRankOverride: HumanSLProfile | null;
  readonly theme: ThemeMode;
  readonly spoilerSettings: SpoilerSettings;
  readonly aiConfig: AiProviderConfig;
  readonly coachingFrequency: CoachingFrequency;
  readonly remarkStyle?: RemarkStyle;
  readonly recommendationCount?: number;
  readonly recommendationProfile?: RecommendationProfile;
  readonly enrichedAnalysis?: boolean;
}

export interface RevisionCheckpoint {
  readonly gameRevision: number;
  readonly moveCount: number;
  readonly phase: GamePhase;
}

export interface StoredGame {
  readonly schemaVersion: 1;
  readonly gameId: string;
  readonly gameRevision: number;
  readonly phase: GamePhase;
  readonly terminalReason?: TerminalReason;
  readonly rules: RulesConfig;
  readonly moves: readonly PlayedMove[];
  readonly settings: GameSettings;
  readonly turns: readonly TurnRecord[];
  readonly banterHistory: readonly BanterEntry[];
  readonly undoneBranches?: readonly UndoneBranchRecord[];
  readonly deadStoneVertices: readonly BoardVertex[];
  readonly finalScore: ChineseAreaScoreBreakdown | null;
  readonly revisionCheckpoints: readonly RevisionCheckpoint[];
  readonly latestEventId: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface GameSnapshot {
  readonly gameId: string;
  readonly gameRevision: number;
  readonly phase: GamePhase;
  readonly rules: RulesConfig;
  readonly currentTurn: StoneColor;
  readonly moves: readonly PlayedMove[];
  readonly captures: { readonly B: number; readonly W: number };
  readonly settings: GameSettings;
  readonly boardAscii: string;
  readonly turns: readonly TurnRecord[];
  readonly eligibleBanterHistory: readonly BanterEntry[];
  readonly deadStoneVertices: readonly BoardVertex[];
  readonly finalScore: ChineseAreaScoreBreakdown | null;
  readonly latestEventId: number;
  readonly updatedAt: string;
}

export type SseEventType =
  | 'turn_started'
  | 'move_committed'
  | 'narration_delta'
  | 'turn_completed'
  | 'ask_completed'
  | 'game_updated'
  | 'resync_required';

export interface SseEvent {
  readonly id: number;
  readonly gameId: string;
  readonly gameRevision: number;
  readonly type: SseEventType;
  readonly payload: Record<string, unknown>;
  readonly timestamp: string;
}

export type GameListStatus = 'playing' | 'scoring' | 'won' | 'lost' | 'draw';

export interface GameListSummary {
  readonly gameId: string;
  readonly gameRevision: number;
  readonly phase: GamePhase;
  readonly status: GameListStatus;
  readonly flow: FlowId;
  readonly opponentMode?: OpponentMode;
  readonly theme: ThemeMode;
  readonly humanSLProfile: HumanSLProfile;
  readonly engineMode: EngineMode;
  readonly boardSize: number;
  readonly moveCount: number;
  readonly personaId: string;
  readonly winner: StoneColor | 'Draw' | null;
  readonly margin: number | null;
  readonly resultLabel: string | null;
  readonly reviewStatus?: GameReviewStatus;
  readonly aiProviderId?: AiProviderId;
  readonly aiModel?: string | null;
  readonly aiThinkingLevel?: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AiValidatedOutput {
  readonly selectedCandidateId: string | null;
  readonly mood: AiMood;
  readonly message: string;
  readonly coaching: string | null;
}

export interface AiProviderExecutionResult {
  readonly providerId: AiProviderId;
  readonly model: string | null;
  readonly output: AiValidatedOutput;
  readonly fallbackUsed: boolean;
  readonly fallbackReason: string | null;
  readonly latencyMs: number;
}

export interface AiModelOption {
  readonly id: string;
  readonly label: string;
  readonly supportedThinkingLevels?: readonly string[];
  readonly thinkingLevelModelIds?: Readonly<Record<string, string>>;
}

export interface AiProviderStatus {
  readonly providerId: AiProviderId;
  readonly tier: 'cli' | 'oss_local' | 'byok_api' | 'demo';
  readonly enabled: boolean;
  readonly status:
    | 'ready'
    | 'passed'
    | 'auth_required'
    | 'isolation_failed'
    | 'not_installed'
    | 'timeout'
    | 'execution_failed'
    | 'schema_failed'
    | 'unconfigured';
  readonly reason: string | null;
  readonly supportsThinkingLevel: boolean;
  readonly defaultModel: string | null;
  readonly availableModels?: readonly AiModelOption[];
  readonly lastProbedAt: string | null;
}

export interface HarnessProbeResult {
  readonly id: string;
  readonly status:
    | 'passed'
    | 'not_installed'
    | 'auth_required'
    | 'isolation_failed'
    | 'timeout'
    | 'execution_failed'
    | 'schema_failed';
  readonly enabled: boolean;
  readonly binaryPath: string | null;
  readonly binaryRealPath?: string | null;
  readonly binaryFingerprint?: string | null;
  readonly probedModel?: string | null;
  readonly probedThinkingLevel?: string | null;
  readonly reason: string | null;
  readonly isolationNotes: string | null;
  readonly spawnMs?: number;
  readonly firstOutputMs?: number | null;
  readonly totalMs?: number;
  readonly createdFileCount?: number;
  readonly probedAt: string;
}

export interface CreateGameRequest {
  readonly rulesetPreset?: RulesetPreset;
  readonly proceduralPersona?: ProceduralPersona | null;
  readonly opponentMode?: OpponentMode;
  readonly playerColor?: StoneColor;
  readonly gameId?: string;
  readonly boardSize?: BoardSize;
  readonly komi?: number;
  readonly handicap?: number;
  readonly flow?: FlowId;
  readonly engineMode?: EngineMode;
  readonly personaId?: string;
  readonly humanSLProfile?: HumanSLProfile;
  readonly explicitRankOverride?: HumanSLProfile | null;
  readonly theme?: ThemeMode;
  readonly spoilerSettings?: SpoilerSettings;
  readonly aiConfig?: AiProviderConfig;
  readonly coachingFrequency?: CoachingFrequency;
  readonly remarkStyle?: RemarkStyle;
  readonly recommendationCount?: number;
  readonly recommendationProfile?: RecommendationProfile;
  readonly enrichedAnalysis?: boolean;
}

export interface PlayTurnRequest {
  readonly expectedGameRevision: number;
  readonly requestId: string;
  readonly move: string;
  readonly playerMessage?: string | null;
  readonly resume?: true;
  readonly recommendationTelemetry?: TurnRecommendationTelemetry;
}

export interface AskQuestionRequest {
  readonly expectedGameRevision: number;
  readonly requestId: string;
  readonly question: string;
  readonly recommendationsActive?: boolean;
}

export interface UndoTurnRequest {
  readonly expectedGameRevision: number;
  readonly targetMoveCount?: number;
  readonly targetRevision?: number;
}

export type ScoringRequest =
  | { readonly expectedGameRevision: number; readonly action: 'propose' }
  | {
      readonly expectedGameRevision: number;
      readonly action: 'set_dead';
      readonly deadVertices?: readonly BoardVertex[];
      readonly deadCoords?: readonly string[];
    }
  | { readonly expectedGameRevision: number; readonly action: 'dispute' }
  | { readonly expectedGameRevision: number; readonly action: 'finalize' };

export interface UpdateSettingsRequest {
  readonly rulesetPreset?: RulesetPreset;
  readonly proceduralPersona?: ProceduralPersona | null;
  readonly expectedGameRevision: number;
  readonly personaId?: string;
  readonly explicitRankOverride?: HumanSLProfile | null;
  readonly humanSLProfile?: HumanSLProfile;
  readonly engineMode?: EngineMode;
  readonly theme?: ThemeMode;
  readonly spoilerSettings?: SpoilerSettings;
  readonly aiConfig?: AiProviderConfig;
  readonly coachingFrequency?: CoachingFrequency;
  readonly remarkStyle?: RemarkStyle;
  readonly recommendationCount?: number;
  readonly recommendationProfile?: RecommendationProfile;
  readonly enrichedAnalysis?: boolean;
}

export interface PlayTurnResponse {
  readonly snapshot: GameSnapshot;
  readonly turn: TurnRecord;
  readonly idempotentHit: boolean;
}

export interface AskQuestionResponse {
  readonly snapshot: GameSnapshot;
  readonly result: AiProviderExecutionResult;
  readonly idempotentHit: boolean;
}

export interface ScoringResponse {
  readonly snapshot: GameSnapshot;
  readonly proposal?: DeadGroupProposal;
}

export interface ProvidersListResponse {
  readonly kataGoAvailable: boolean;
  readonly providers: readonly AiProviderStatus[];
}

export interface PublicPersonaSummary {
  readonly id: string;
  readonly role: CuratedPersona['role'];
  readonly isDefault: boolean;
  readonly selectionTier: CuratedPersona['selectionTier'];
  readonly name: string;
  readonly title: string;
  readonly bio: string;
  readonly humanSLProfile: HumanSLProfile;
  readonly playstyleBias: CuratedPersona['playstyleBias'];
  readonly recommendedBackdrop: CuratedPersona['recommendedBackdrop'];
  readonly hasReminiscenceAvailable: boolean;
}

export interface PublicRosterSummary {
  readonly mentors: readonly PublicPersonaSummary[];
  readonly opponents: readonly PublicPersonaSummary[];
}

export interface ApiErrorResponse {
  readonly error: string;
  readonly code?: string;
  readonly snapshot?: GameSnapshot | null;
}

export interface GamesListResponse {
  readonly games: readonly GameListSummary[];
}

export interface SnapshotResponse {
  readonly snapshot: GameSnapshot;
}

export interface ProbesListResponse {
  readonly probes: readonly HarnessProbeResult[];
}

export interface DeleteGameResponse {
  readonly deleted: true;
  readonly gameId: string;
}

export interface ArtifactRecord {
  readonly artifactId: string;
  readonly category: ArtifactCategory;
  readonly scopeKey: string;
  readonly version: number;
  readonly parentVersion: number | null;
  readonly gameId: string | null;
  readonly gameRev: number | null;
  readonly confidence: number | null;
  readonly coverage: string | null;
  readonly modelMeta: string | null;
  readonly theme: ThemeMode;
  readonly spoilerEligible: boolean;
  readonly summary: string;
  readonly payload: string;
  readonly createdAt: string;
}

export interface ArtifactHeadRecord {
  readonly category: ArtifactCategory;
  readonly scopeKey: string;
  readonly artifactId: string;
  readonly version: number;
  readonly updatedAt: string;
}

export interface JournalEntryRecord {
  readonly entryId: string;
  readonly gameId: string | null;
  readonly moveNo: number | null;
  readonly sourceArtifactId: string | null;
  readonly conceptTags: readonly string[];
  readonly boardSnapshot: string | null;
  readonly relevantDialogue: string | null;
  readonly playerNote: string;
  /** True only when Classic view replaced Xianxia persona names for display; avoid overwriting original text. */
  readonly playerNoteProjected?: boolean;
  readonly mentorReflection: string | null;
  readonly confirmedByPlayer: boolean;
  readonly theme: ThemeMode;
  readonly spoilerEligible: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BackgroundJobRecord {
  readonly jobId: string;
  readonly idempotencyKey: string;
  readonly kind: string;
  readonly gameId: string | null;
  readonly gameRev: number | null;
  readonly status: JobStatus;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly runAfter: string;
  readonly leaseUntil: string | null;
  readonly error: string | null;
  readonly payload: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DbIntegrityReport {
  readonly ok: boolean;
  readonly mode: 'quick' | 'full';
  readonly messages: readonly string[];
  readonly foreignKeyErrors: number;
  readonly schemaVersion: number;
  readonly counts: {
    readonly games: number;
    readonly moves: number;
    readonly turns: number;
    readonly banterEntries: number;
    readonly artifacts: number;
    readonly artifactHeads: number;
    readonly journalEntries: number;
    readonly jobs: number;
    readonly backupRuns: number;
  };
  readonly dbBytes: number | null;
  readonly checkedAt: string;
}

export interface BackupRunRecord {
  readonly runId: string;
  readonly trigger: string;
  readonly status: 'running' | 'completed' | 'failed';
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly snapshotSha256: string | null;
  readonly integrityOk: boolean;
  readonly gamesCount: number;
  readonly turnsCount: number;
  readonly artifactsCount: number;
  readonly journalCount: number;
  readonly dbBytes: number | null;
  readonly changeGeneration?: number;
  readonly commitSha: string | null;
  readonly error: string | null;
}

export interface BackupStatusResponse {
  readonly configured: boolean;
  readonly repoUrl: string | null;
  readonly autoBackupEnabled: boolean;
  readonly inProgress: boolean;
  readonly pendingChanges: boolean;
  readonly consecutiveFailures: number;
  readonly lastSuccessAt: string | null;
  readonly lastRun: BackupRunRecord | null;
  readonly warning: string | null;
}

export interface HealthResponse {
  readonly ok: true;
  readonly runtime: 'node';
  readonly nodeVersion: string;
  readonly kataGoAvailable: boolean;
  readonly kataGoBackend?: string | null;
  readonly kataGoMaxVisits?: number | null;
  readonly storage?: 'json' | 'sqlite';
  readonly dbIntegrityOk?: boolean;
  readonly backupWarning?: string | null;
}
