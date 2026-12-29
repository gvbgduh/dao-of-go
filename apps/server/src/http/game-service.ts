import crypto from 'node:crypto';
import {
  BOARD_SIZES,
  type AiProviderConfig,
  type AiProviderExecutionResult,
  type AlternativeMove,
  type AnalysisBrokerEvidence,
  type AskQuestionRequest,
  type AskQuestionResponse,
  type BanterEntry,
  type BoardSize,
  type BoardVertex,
  type CandidateMove,
  type CoachingFrequency,
  type ConceptualDelta,
  type CreateGameRequest,
  type CuratedRosterCatalog,
  type DeadGroupProposal,
  type EngineMode,
  type FlowId,
  type GameListSummary,
  type GameSettings,
  type GameSnapshot,
  type HarnessProbeResult,
  type HumanSLProfile,
  type OpponentMode,
  type PlayTurnRequest,
  type PlayTurnResponse,
  type ProceduralPersona,
  type ProvidersListResponse,
  type RecommendationProfile,
  type RemarkStyle,
  type ScoringRequest,
  type ScoringResponse,
  type SpoilerSettings,
  type SseEvent,
  type SseEventType,
  type StoneColor,
  type StoredGame,
  type ThemeMode,
  type TurnAssessment,
  type TurnCandidateSelectionTelemetry,
  type TurnRecommendationTelemetry,
  type TurnRecord,
  type UndoTurnRequest,
  type UpdateSettingsRequest,
  DEFAULT_RECOMMENDATION_COUNT,
  HUMAN_SL_PROFILES,
  MAX_RECOMMENDATION_COUNT,
  MIN_RECOMMENDATION_COUNT,
  getDefaultMentor,
  getPersonaById,
  isEnrichedAnalysisEnabled,
  rollProceduralCultivator,
} from '@dao-of-go/shared';
import {
  assertVertexInBounds,
  confirmAndScoreDeadProposal,
  convertBlackScoreLeadToPerspective,
  convertBlackWinrateToPerspective,
  createRulesConfig,
  evaluateSettledClosingPassScore,
  GoGameSession,
  gtpToVertex,
  type KataGoAnalysisResultRaw,
  OfflineDemoEngineAdapter,
  oppositeColor,
  policyIndexToVertex,
  proposeDeadGroupsFromOwnership,
  sampleHumanSLMove,
  vertexToGtp,
  vertexToOwnershipIndex,
} from '@dao-of-go/go-core';
import type { KataGoSupervisor } from '@dao-of-go/go-core/katago';
import {
  containsSpoilerOrLoreTerms,
  filterEligibleHistory,
  resolvePersonaPromptContext,
  textContainsXianxiaTerms,
} from '../ai/fellow-daoists-bridge.js';
import {
  buildBrokerPlannerPrompt,
  createRequestAnalysisContext,
  executeBrokerQuery,
  formatQualityBand,
  routeStudyQuestion,
  validatePlannerQuery,
  type RequestAnalysisContext,
} from '../ai/analysis-broker.js';
import {
  detectUnassistedCoordLeak,
  distillConceptualPosition,
  extractNormalizedBoardCoords,
  resolveAskUnassistedMode,
} from '../ai/conceptual-distiller.js';
import { collectRecentlyUndoneAiCoords, detectAskIntent, shouldCommentTurn } from '../ai/prompt-builder.js';
import { buildLatestMoveBreakdown } from '../ai/study-evidence.js';
import type { AiOrchestrator } from '../ai/orchestrator.js';
import type { BackupService } from '../backup/backup-service.js';
import {
  detectBoardShapePatterns,
  detectJournalSaveIntent,
  isBoilerplateReviewPrompt,
  isPrivateHistorySharingAllowed,
} from '../intelligence/deterministic-extractor.js';
import type { IntelligenceService } from '../intelligence/index.js';
import type { SqliteGameRepository } from '../repository/sqlite-repository.js';
import {
  IdempotencyMismatchError,
  InvalidTurnStateError,
  RevisionConflictError,
} from '../repository/types.js';
import type { SseHub } from './sse-hub.js';

export class HttpValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HttpValidationError';
  }
}

export type {
  CreateGameRequest as CreateGameRequestBody,
  PlayTurnRequest as PlayTurnRequestBody,
  AskQuestionRequest as AskQuestionRequestBody,
  UndoTurnRequest as UndoTurnRequestBody,
  ScoringRequest as ScoringRequestBody,
  UpdateSettingsRequest as UpdateSettingsRequestBody,
} from '@dao-of-go/shared';

export interface GameServiceOptions {
  readonly repo: SqliteGameRepository;
  readonly orchestrator: AiOrchestrator;
  readonly catalog: CuratedRosterCatalog;
  readonly sseHub: SseHub;
  readonly kataGo?: KataGoSupervisor | null;
  readonly offlineAdapter?: OfflineDemoEngineAdapter;
  readonly backupService?: BackupService | null;
  readonly intelligenceService?: IntelligenceService | null;
}

const VALID_FLOWS: readonly FlowId[] = ['codex', 'tutor', 'duel'];
const VALID_THEMES: readonly ThemeMode[] = ['xianxia', 'classic'];
const VALID_ENGINE_MODES: readonly EngineMode[] = [
  'katago_human_sl',
  'katago_standard',
  'offline_demo',
];
const VALID_COACHING_FREQ: readonly CoachingFrequency[] = ['active', 'mistakes_only', 'on_demand', 'off'];
const VALID_OPPONENT_MODES: readonly OpponentMode[] = ['ai', 'human_local'];
const VALID_REMARK_STYLES: readonly RemarkStyle[] = ['standard', 'short_subtext'];

function assertRecommendationProfile(value: unknown): RecommendationProfile {
  if (value === 'superhuman') return 'superhuman';
  if (typeof value === 'string' && (HUMAN_SL_PROFILES as readonly string[]).includes(value)) {
    return value as HumanSLProfile;
  }
  throw new HttpValidationError(
    `recommendationProfile must be "superhuman" or a valid Human-SL rank (e.g. "rank_18k", "rank_9d")`,
  );
}

function resolveEffectiveRecommendationProfile(settings: GameSettings): RecommendationProfile {
  return settings.recommendationProfile ?? 'superhuman';
}

function assertRecommendationCount(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < MIN_RECOMMENDATION_COUNT ||
    value > MAX_RECOMMENDATION_COUNT
  ) {
    throw new HttpValidationError(
      `recommendationCount must be an integer between ${MIN_RECOMMENDATION_COUNT} and ${MAX_RECOMMENDATION_COUNT}`,
    );
  }
  return value;
}

function canonicalProceduralPersona(value: ProceduralPersona | null | undefined): ProceduralPersona | null {
  if (value == null) return null;
  if (!Number.isSafeInteger(value.seed)) {
    throw new HttpValidationError('proceduralPersona.seed must be a safe integer');
  }
  // Persist the generator's fields so caller-provided prose cannot bypass theme or lore gates.
  return rollProceduralCultivator(value.seed);
}

function normalizeRecommendationTelemetry(
  raw: unknown,
  boardSize: BoardSize,
  playerMoveGtp: string,
): TurnRecommendationTelemetry | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpValidationError('recommendationTelemetry must be an object');
  }
  const obj = raw as Record<string, unknown>;
  for (const key of ['available', 'shownAtCommit', 'revealedDuringTurn'] as const) {
    if (typeof obj[key] !== 'boolean') {
      throw new HttpValidationError(`recommendationTelemetry.${key} must be a boolean`);
    }
  }
  if (
    typeof obj.countShown !== 'number' ||
    !Number.isInteger(obj.countShown) ||
    obj.countShown < 0 ||
    obj.countShown > 19
  ) {
    throw new HttpValidationError('recommendationTelemetry.countShown must be an integer between 0 and 19');
  }
  const moveSource = obj.moveSource;
  if (moveSource !== 'board' && moveSource !== 'recommendation_chip' && moveSource !== 'unknown') {
    throw new HttpValidationError('recommendationTelemetry.moveSource is invalid');
  }
  const source = obj.source;
  if (source !== 'live_client' && source !== 'unknown') {
    throw new HttpValidationError('recommendationTelemetry.source is invalid for live turns');
  }
  let shownCoords: string[] | undefined;
  if (obj.shownCoords !== undefined) {
    if (!Array.isArray(obj.shownCoords) || obj.shownCoords.length > 19) {
      throw new HttpValidationError('recommendationTelemetry.shownCoords must be an array of at most 19 coordinates');
    }
    const normalizedCoords: string[] = [];
    const seen = new Set<string>();
    for (const rawCoord of obj.shownCoords) {
      if (typeof rawCoord !== 'string' || !rawCoord.trim()) {
        throw new HttpValidationError('recommendationTelemetry.shownCoords entries must be non-empty strings');
      }
      const trimmedUpper = rawCoord.trim().toUpperCase();
      let canonical: string;
      if (trimmedUpper === 'PASS') {
        canonical = 'PASS';
      } else {
        let vertex: BoardVertex | null;
        try {
          vertex = gtpToVertex(rawCoord, boardSize);
        } catch (err) {
          throw new HttpValidationError(
            err instanceof Error ? err.message : `Invalid shownCoord "${rawCoord}"`,
          );
        }
        canonical = vertex === null ? 'PASS' : vertexToGtp(vertex, boardSize);
      }
      if (!seen.has(canonical)) {
        seen.add(canonical);
        normalizedCoords.push(canonical);
      }
    }
    shownCoords = normalizedCoords;
  }
  const revealedDuringTurn = obj.revealedDuringTurn as boolean;
  const shownAtCommit = obj.shownAtCommit as boolean;
  if (shownAtCommit && !revealedDuringTurn) {
    throw new HttpValidationError('recommendationTelemetry.shownAtCommit requires revealedDuringTurn=true');
  }
  if (!revealedDuringTurn && (obj.countShown > 0 || (shownCoords?.length ?? 0) > 0)) {
    throw new HttpValidationError('recommendationTelemetry cannot report shown coordinates when revealedDuringTurn=false');
  }
  const matchedShownCoord =
    revealedDuringTurn && shownCoords && shownCoords.length > 0
      ? shownCoords.includes(playerMoveGtp.trim().toUpperCase())
      : null;
  return {
    available: obj.available as boolean,
    shownAtCommit,
    revealedDuringTurn,
    countShown: obj.countShown,
    ...(shownCoords !== undefined ? { shownCoords } : {}),
    matchedShownCoord,
    moveSource,
    source: 'live_client',
  };
}

export class GameService {
  readonly repo: SqliteGameRepository;
  readonly orchestrator: AiOrchestrator;
  readonly catalog: CuratedRosterCatalog;
  readonly sseHub: SseHub;
  readonly kataGo: KataGoSupervisor | null;
  readonly offlineAdapter: OfflineDemoEngineAdapter;
  readonly backupService: BackupService | null;
  readonly intelligenceService: IntelligenceService | null;
  private readonly activeEngineGames = new Map<string, number>();
  private readonly askRequestDisclosure = new Map<string, boolean>();

  constructor(options: GameServiceOptions) {
    this.repo = options.repo;
    this.orchestrator = options.orchestrator;
    this.catalog = options.catalog;
    this.sseHub = options.sseHub;
    this.kataGo = options.kataGo ?? null;
    this.offlineAdapter = options.offlineAdapter ?? new OfflineDemoEngineAdapter();
    this.backupService = options.backupService ?? null;
    this.intelligenceService = options.intelligenceService ?? null;
  }

  private assertNonNegRevision(rev: unknown, label = 'expectedGameRevision'): number {
    if (typeof rev !== 'number' || !Number.isSafeInteger(rev) || rev < 0) {
      throw new HttpValidationError(`${label} must be a non-negative integer`);
    }
    return rev;
  }

  private resolveDisplaySpeakerName(
    personaId: string | undefined,
    fallbackName: string,
    theme: ThemeMode,
    proceduralPersona?: ProceduralPersona | null,
  ): string {
    if (theme !== 'classic') return proceduralPersona?.name ?? fallbackName;
    if (proceduralPersona) return proceduralPersona.classicCounterpartName;
    const p =
      (personaId ? getPersonaById(this.catalog, personaId) : null) ??
      getDefaultMentor(this.catalog);
    return p.classicCounterpartName;
  }

  private isBanterEntryHiddenBySettings(entry: BanterEntry, settings: GameSettings): boolean {
    const fields = [entry.speakerName, entry.message, entry.coaching ?? ''];
    if (settings.theme === 'classic' && (entry.theme === 'xianxia' || fields.some(textContainsXianxiaTerms))) {
      return true;
    }
    return (settings.theme === 'classic' || settings.spoilerSettings.spoilersEnabled !== true) &&
      (entry.containsReminiscenceLore || fields.some((text) => containsSpoilerOrLoreTerms(text, this.catalog)));
  }

  private projectSettings(settings: GameSettings): GameSettings {
    if (settings.theme !== 'classic' || !settings.proceduralPersona) return settings;
    const { proceduralPersona: _proceduralPersona, ...projected } = settings;
    return projected;
  }

  private projectEligibleBanter(game: StoredGame): readonly BanterEntry[] {
    const baseEligible = filterEligibleHistory(
      game.banterHistory.map((b) => ({ ...b, id: b.entryId })),
      game.settings.spoilerSettings,
      game.settings.theme,
    );

    const projected: BanterEntry[] = [];
    for (const raw of baseEligible) {
      const { id: _id, ...entry } = raw;
      if (this.isBanterEntryHiddenBySettings(entry, game.settings)) continue;
      if (game.settings.theme === 'classic' && entry.speakerRole === 'ai') {
        const procedural = game.settings.proceduralPersona;
        const speakerName = entry.theme === 'classic' && entry.personaId?.startsWith('procedural-')
          ? entry.speakerName
          : this.resolveDisplaySpeakerName(
            entry.personaId ?? game.settings.personaId,
            entry.speakerName,
            'classic',
            procedural?.id === (entry.personaId ?? game.settings.personaId) ? procedural : null,
          );
        projected.push({ ...entry, speakerName });
      } else {
        projected.push(entry);
      }
    }
    return projected;
  }

  private projectTurnRecord(turn: TurnRecord, game: StoredGame): TurnRecord {
    const linkedBanter = game.banterHistory.filter((b) => b.turnId === turn.turnId);
    const playerHidden =
      linkedBanter.some((b) => b.speakerRole === 'player' && this.isBanterEntryHiddenBySettings(b, game.settings)) ||
      (turn.playerMessage
        ? (game.settings.theme === 'classic' &&
            (textContainsXianxiaTerms(turn.playerMessage) ||
              containsSpoilerOrLoreTerms(turn.playerMessage, this.catalog))) ||
          (game.settings.spoilerSettings.spoilersEnabled !== true &&
            containsSpoilerOrLoreTerms(turn.playerMessage, this.catalog))
        : false);

    const aiHidden =
      linkedBanter.some((b) => b.speakerRole === 'ai' && this.isBanterEntryHiddenBySettings(b, game.settings)) ||
      (game.settings.theme === 'classic' &&
        (textContainsXianxiaTerms(turn.aiMessage ?? '') ||
          textContainsXianxiaTerms(turn.aiCoaching ?? '') ||
          containsSpoilerOrLoreTerms(turn.aiMessage ?? '', this.catalog) ||
          containsSpoilerOrLoreTerms(turn.aiCoaching ?? '', this.catalog))) ||
      (game.settings.spoilerSettings.spoilersEnabled !== true &&
        (containsSpoilerOrLoreTerms(turn.aiMessage ?? '', this.catalog) ||
          containsSpoilerOrLoreTerms(turn.aiCoaching ?? '', this.catalog)));

    if (!playerHidden && !aiHidden) return turn;
    return {
      ...turn,
      playerMessage: playerHidden ? null : turn.playerMessage,
      aiMessage: aiHidden ? null : turn.aiMessage,
      aiCoaching: aiHidden ? null : turn.aiCoaching,
    };
  }

  projectBufferedSseEvent(event: SseEvent, currentGame: StoredGame): SseEvent | null {
    const payload = event.payload;
    const isLore = payload.containsReminiscenceLore === true;
    const isPlayerLore = payload.playerContainsReminiscenceLore === true;
    const eventTheme = payload.theme as ThemeMode | undefined;
    const inClassicFromXianxia = currentGame.settings.theme === 'classic' && eventTheme === 'xianxia';
    const spoilersOff = currentGame.settings.theme === 'classic' ||
      currentGame.settings.spoilerSettings.spoilersEnabled !== true;
    if (event.type === 'game_updated' && payload.action === 'settings' && currentGame.settings.theme === 'classic') {
      return { ...event, payload: { ...payload, settings: this.projectSettings(currentGame.settings) } };
    }

    if (event.type === 'narration_delta') {
      const text = typeof payload.text === 'string' ? payload.text : '';
      const coaching = typeof payload.coaching === 'string' ? payload.coaching : '';
      if (
        inClassicFromXianxia ||
        (spoilersOff && (isLore || containsSpoilerOrLoreTerms(`${text}\n${coaching}`, this.catalog))) ||
        (currentGame.settings.theme === 'classic' && textContainsXianxiaTerms(`${text}\n${coaching}`))
      ) {
        return {
          ...event,
          payload: {
            ...payload,
            text: '[Content hidden under current Spoiler/Theme settings]',
            coaching: null,
            redacted: true,
          },
        };
      }
      return event;
    }

    if (event.type === 'ask_completed') {
      const question = typeof payload.question === 'string' ? payload.question : '';
      const answer = payload.answer as
        | { readonly message?: string; readonly coaching?: string | null; readonly mood?: string; readonly selectedCandidateId?: null }
        | undefined;
      const answerText = `${answer?.message ?? ''}\n${answer?.coaching ?? ''}`;
      if (
        inClassicFromXianxia ||
        (spoilersOff &&
          (isLore ||
            isPlayerLore ||
            containsSpoilerOrLoreTerms(question, this.catalog) ||
            containsSpoilerOrLoreTerms(answerText, this.catalog))) ||
        (currentGame.settings.theme === 'classic' &&
          (textContainsXianxiaTerms(question) || textContainsXianxiaTerms(answerText)))
      ) {
        return {
          ...event,
          payload: {
            turnId: payload.turnId,
            redacted: true,
            containsReminiscenceLore: isLore,
            answer: {
              selectedCandidateId: null,
              mood: answer?.mood ?? 'calm',
              message: '[Ask entry hidden under current Spoiler/Theme settings]',
              coaching: null,
            },
          },
        };
      }
      return event;
    }

    return event;
  }

  buildSnapshot(game: StoredGame): GameSnapshot {
    const session = GoGameSession.replayFromPrefix(game.rules, game.moves, {
      targetPhase: game.phase,
    });
    const latestEventId = Math.max(
      game.latestEventId,
      this.sseHub.syncLatestEventId(game.gameId, game.latestEventId),
    );
    return {
      gameId: game.gameId,
      gameRevision: game.gameRevision,
      phase: game.phase,
      rules: game.rules,
      currentTurn: session.getCurrentTurn(),
      moves: game.moves,
      captures: session.getCaptures(),
      settings: this.projectSettings(game.settings),
      boardAscii: session.renderAsciiBoard(),
      turns: game.turns.map((t) => this.projectTurnRecord(t, game)),
      eligibleBanterHistory: this.projectEligibleBanter(game),
      deadStoneVertices: game.deadStoneVertices,
      finalScore: game.finalScore,
      latestEventId,
      updatedAt: game.updatedAt,
    };
  }

  private async commitAndPublishEvents(
    gameId: string,
    events: ReadonlyArray<{
      readonly eventId: number;
      readonly gameRevision: number;
      readonly type: SseEventType;
      readonly payload: Record<string, unknown>;
    }>,
  ): Promise<void> {
    if (events.length === 0) return;
    const maxEventId = events.reduce((max, ev) => Math.max(max, ev.eventId), 0);
    await this.repo.recordLatestEventId(gameId, maxEventId);
    for (const ev of events) {
      this.sseHub.dispatchReservedEvent(ev.eventId, gameId, ev.gameRevision, ev.type, ev.payload);
    }
  }

  async loadGameForStream(gameId: string): Promise<StoredGame> {
    return this.repo.loadGame(gameId);
  }

  async listGames(): Promise<readonly GameListSummary[]> {
    const games = await this.repo.listGames();
    if (!this.intelligenceService) return games;
    const statuses = await this.intelligenceService.getReviewStatusesForGames(games).catch(() => null);
    if (!statuses) return games;
    return games.map((g) => {
      const reviewStatus = statuses.get(g.gameId);
      return reviewStatus ? { ...g, reviewStatus } : g;
    });
  }

  async getSnapshot(gameId: string): Promise<GameSnapshot> {
    const game = await this.repo.loadGame(gameId);
    return this.buildSnapshot(game);
  }

  async getSnapshotOrNull(gameId: string): Promise<GameSnapshot | null> {
    try {
      return await this.getSnapshot(gameId);
    } catch {
      return null;
    }
  }

  async exportSgf(gameId: string): Promise<string> {
    return this.repo.exportSgf(gameId);
  }

  async deleteGame(gameId: string): Promise<void> {
    if (this.kataGo && (this.activeEngineGames.get(gameId) ?? 0) > 0) {
      await this.kataGo.invalidateActiveWork();
    }
    await this.repo.deleteGame(gameId);
    this.sseHub.closeGame(gameId);
    await this.intelligenceService?.handleGameInvalidation(gameId, 'deleted').catch(() => {});
  }

  listProviders(): ProvidersListResponse {
    return {
      kataGoAvailable: this.kataGo !== null,
      providers: this.orchestrator.listProviderStatuses(),
    };
  }

  async probeProviders(): Promise<readonly HarnessProbeResult[]> {
    return this.orchestrator.probeHarnesses();
  }

  async createGame(body: CreateGameRequest): Promise<GameSnapshot> {
    const gameId =
      typeof body.gameId === 'string' && body.gameId.trim()
        ? body.gameId.trim()
        : `game_${crypto.randomUUID()}`;

    const boardSize = body.boardSize ?? 9;
    if (!BOARD_SIZES.includes(boardSize)) {
      throw new HttpValidationError(`Unsupported boardSize: ${String(boardSize)}`);
    }

    const komi = body.komi;
    const handicap = body.handicap ?? 0;
    const playerColor: StoneColor = body.playerColor ?? 'B';
    if (playerColor !== 'B' && playerColor !== 'W') {
      throw new HttpValidationError(`Invalid playerColor "${String(body.playerColor)}"`);
    }
    let rules;
    try {
      rules = createRulesConfig({ boardSize, komi, handicap, rulesetPreset: body.rulesetPreset });
    } catch (err) {
      throw new HttpValidationError(err instanceof Error ? err.message : 'Invalid rules config');
    }

    const flow = body.flow ?? 'tutor';
    if (!VALID_FLOWS.includes(flow)) {
      throw new HttpValidationError(`Invalid flow "${String(flow)}"`);
    }

    const opponentMode: OpponentMode = body.opponentMode ?? 'ai';
    if (!VALID_OPPONENT_MODES.includes(opponentMode)) {
      throw new HttpValidationError(`Invalid opponentMode "${String(opponentMode)}"`);
    }

    const remarkStyle: RemarkStyle = body.remarkStyle ?? 'standard';
    if (!VALID_REMARK_STYLES.includes(remarkStyle)) {
      throw new HttpValidationError(`Invalid remarkStyle "${String(remarkStyle)}"`);
    }
    const recommendationCount =
      body.recommendationCount !== undefined
        ? assertRecommendationCount(body.recommendationCount)
        : DEFAULT_RECOMMENDATION_COUNT;
    const recommendationProfile: RecommendationProfile =
      body.recommendationProfile !== undefined
        ? assertRecommendationProfile(body.recommendationProfile)
        : 'superhuman';
    if (body.enrichedAnalysis !== undefined && typeof body.enrichedAnalysis !== 'boolean') {
      throw new HttpValidationError('enrichedAnalysis must be a boolean');
    }
    const enrichedAnalysis = body.enrichedAnalysis ?? true;

    const theme = body.theme ?? 'xianxia';
    if (!VALID_THEMES.includes(theme)) {
      throw new HttpValidationError(`Invalid theme "${String(theme)}"`);
    }

    const engineMode = body.engineMode ?? (this.kataGo ? 'katago_human_sl' : 'offline_demo');
    if (!VALID_ENGINE_MODES.includes(engineMode)) {
      throw new HttpValidationError(`Invalid engineMode "${String(engineMode)}"`);
    }

    const proceduralPersona = canonicalProceduralPersona(body.proceduralPersona);
    const personaId = proceduralPersona?.id ?? body.personaId ?? getDefaultMentor(this.catalog).id;
    const persona = proceduralPersona ?? getPersonaById(this.catalog, personaId);
    if (!persona) {
      throw new HttpValidationError(`Unknown personaId "${personaId}"`);
    }

    let explicitRankOverride: HumanSLProfile | null = null;
    if (body.explicitRankOverride !== undefined) {
      if (
        body.explicitRankOverride !== null &&
        !HUMAN_SL_PROFILES.includes(body.explicitRankOverride)
      ) {
        throw new HttpValidationError(`Invalid explicitRankOverride "${body.explicitRankOverride}"`);
      }
      explicitRankOverride = body.explicitRankOverride;
    } else if (body.humanSLProfile !== undefined) {
      if (!HUMAN_SL_PROFILES.includes(body.humanSLProfile)) {
        throw new HttpValidationError(`Invalid humanSLProfile "${body.humanSLProfile}"`);
      }
      // Always preserve an explicit caller-selected rank across persona switches.
      explicitRankOverride = body.humanSLProfile;
    }

    const spoilerSettings: SpoilerSettings = {
      spoilersEnabled: body.spoilerSettings?.spoilersEnabled === true,
    };

    const coachingFrequency =
      body.coachingFrequency ?? (opponentMode === 'human_local' || flow === 'duel' ? 'mistakes_only' : 'active');
    if (!VALID_COACHING_FREQ.includes(coachingFrequency)) {
      throw new HttpValidationError(`Invalid coachingFrequency "${String(coachingFrequency)}"`);
    }

    const aiConfig: AiProviderConfig = body.aiConfig
      ? {
          providerId: body.aiConfig.providerId,
          model: body.aiConfig.model ?? null,
          thinkingLevel: body.aiConfig.thinkingLevel ?? null,
        }
      : { providerId: 'offline_demo', model: null, thinkingLevel: null };
    if (typeof aiConfig.providerId !== 'string' || !aiConfig.providerId.trim()) {
      throw new HttpValidationError('aiConfig.providerId must be a non-empty string');
    }

    const effectiveRank = explicitRankOverride ?? persona.humanSLProfile;
    let initialMoves: StoredGame['moves'] = [];
    let initialBanterHistory: StoredGame['banterHistory'] = [];

    if (opponentMode !== 'human_local' && rules.initialPlayer !== playerColor) {
      const aiColor = rules.initialPlayer;
      const openingSession = GoGameSession.create(rules);
      let chosenOpening: CandidateMove | null = null;
      if (engineMode !== 'offline_demo' && this.kataGo) {
        try {
          const analysis = await this.kataGo.analyzePosition(
            openingSession,
            aiColor,
            engineMode,
            effectiveRank,
          );
          const sampled = sampleHumanSLMove({
            session: openingSession,
            mover: aiColor,
            gameRevision: 1,
            humanPolicy: engineMode === 'katago_human_sl' ? analysis.humanPolicy : undefined,
            standardPolicy: analysis.policy,
            moveInfos: analysis.moveInfos,
            requireHumanPolicy: engineMode === 'katago_human_sl',
          });
          chosenOpening = sampled.chosenMove;
        } catch {
          // Fall back to zero-binary OfflineDemoEngineAdapter when KataGo is unavailable.
        }
      }
      if (!chosenOpening) {
        chosenOpening = this.offlineAdapter.selectCandidateShortlist(
          openingSession,
          aiColor,
          1,
        ).chosenMove;
      }
      const openingPlay = openingSession.playGtp(aiColor, chosenOpening.gtpCoord);
      if (!openingPlay.ok) {
        throw new Error(
          `Engine selected illegal opening move ${chosenOpening.gtpCoord}: ${openingPlay.message}`,
        );
      }
      const speakerName = this.resolveDisplaySpeakerName(
        persona.id,
        persona.name,
        theme,
        proceduralPersona,
      );
      initialMoves = [openingPlay.move];
      if (coachingFrequency !== 'off') {
        initialBanterHistory = [
          {
            entryId: `banter_${crypto.randomUUID()}`,
            turnNumber: 0,
            turnId: 'opening_ai_move',
            gameRevision: 1,
            speakerRole: 'ai',
            speakerName,
            message: `Opening move at ${openingPlay.move.gtpCoord}. Your turn!`,
            mood: 'calm',
            coaching: null,
            theme,
            personaId: persona.id,
            containsReminiscenceLore: false,
            providerId: 'offline_demo',
            model: null,
            createdAt: new Date().toISOString(),
          },
        ];
      }
    }

    const created = await this.repo.createGame({
      gameId,
      rules,
      initialMoves,
      initialBanterHistory,
      settings: {
        flow,
        opponentMode,
        engineMode,
        personaId: persona.id,
        humanSLProfile: effectiveRank,
        explicitRankOverride,
        playerColor,
        ...(body.proceduralPersona !== undefined ? { proceduralPersona } : {}),
        ...(rules.rulesetPreset !== undefined ? { rulesetPreset: rules.rulesetPreset } : {}),
        theme,
        spoilerSettings,
        aiConfig,
        coachingFrequency,
        remarkStyle,
        recommendationCount,
        recommendationProfile,
        enrichedAnalysis,
      },
    });
    this.backupService?.catchUpIfNeeded('game_start_catchup');
    void this.intelligenceService?.catchUpStaleReviews({ maxGames: 2 }).catch(() => {});
    return this.buildSnapshot(created);
  }

  private extractLegalRecommendedMoves(
    session: GoGameSession,
    nextMover: StoneColor,
    analysis:
      | Pick<KataGoAnalysisResultRaw, 'moveInfos' | 'humanPolicy' | 'rootInfo' | 'ownership'>
      | undefined,
    recommendationProfile: RecommendationProfile = 'superhuman',
  ): readonly AlternativeMove[] | undefined {
    const isHumanProfile = recommendationProfile !== 'superhuman';
    const moveInfos = analysis?.moveInfos ?? [];
    const humanPolicy = analysis?.humanPolicy;
    if (!analysis || (moveInfos.length === 0 && (!isHumanProfile || !humanPolicy?.length))) {
      return undefined;
    }

    const size = session.rules.boardSize;
    const sortedInfos = moveInfos.slice().sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    const infoMap = new Map(sortedInfos.map((m) => [m.move.trim().toUpperCase(), m]));
    const passInfo = infoMap.get('PASS') ?? null;
    const passScoreLead =
      passInfo && Number.isFinite(passInfo.scoreLead)
        ? convertBlackScoreLeadToPerspective(passInfo.scoreLead, nextMover)
        : null;
    const topOrderMove = sortedInfos[0] ?? null;
    const topIsPass = topOrderMove?.move.trim().toUpperCase() === 'PASS';
    const topBoardInfo = sortedInfos.find((m) => m.move.trim().toUpperCase() !== 'PASS') ?? null;
    const topBoardScoreLead =
      topBoardInfo && Number.isFinite(topBoardInfo.scoreLead)
        ? convertBlackScoreLeadToPerspective(topBoardInfo.scoreLead, nextMover)
        : null;

    const passProbeSession = GoGameSession.replayFromPrefix(
      session.rules,
      session.getMoves(),
      { targetPhase: 'playing' },
    );
    const passProbe = passProbeSession.playGtp(nextMover, 'PASS');
    const passWouldEnterScoring = passProbe.ok && passProbe.enteredScoring;
    let agreedPassLead: number | null = null;
    if (passWouldEnterScoring && analysis.ownership && analysis.ownership.length === size * size) {
      try {
        const settled = evaluateSettledClosingPassScore(
          session.getBoard(),
          analysis.ownership,
          session.rules,
        );
        if (settled) {
          agreedPassLead = convertBlackScoreLeadToPerspective(settled.blackScoreLead, nextMover);
        }
      } catch {
        // Non-fatal: ignore ownership scoring fallback if board state disagrees.
      }
    }
    const effectivePassScoreLead =
      passScoreLead !== null && agreedPassLead !== null
        ? Math.max(passScoreLead, agreedPassLead)
        : (agreedPassLead ?? passScoreLead);
    const closingPassRecommended = Boolean(
      agreedPassLead !== null &&
        (topBoardScoreLead === null || agreedPassLead >= topBoardScoreLead - 0.5),
    );

    let humanPassProb = 0;
    const humanCandidates: Array<{ readonly gtp: string; readonly prob: number }> = [];
    if (isHumanProfile && humanPolicy && humanPolicy.length > 0) {
      const passIdx = size * size;
      const rawPass = humanPolicy[passIdx];
      if (typeof rawPass === 'number' && Number.isFinite(rawPass) && rawPass > 0) {
        humanPassProb = rawPass;
      }
      for (let idx = 0; idx < passIdx && idx < humanPolicy.length; idx++) {
        const prob = humanPolicy[idx];
        if (typeof prob !== 'number' || !Number.isFinite(prob) || prob <= 0) continue;
        const vertex = policyIndexToVertex(idx, size);
        if (!vertex) continue;
        const gtp = vertexToGtp(vertex, size);
        humanCandidates.push({ gtp, prob });
      }
      humanCandidates.sort((a, b) => b.prob - a.prob);
    }
    const maxHumanNonPassProb = humanCandidates[0]?.prob ?? 0;

    const passIsRecommended = Boolean(
      closingPassRecommended ||
        (passInfo &&
          passScoreLead !== null &&
          (topIsPass ||
            (topBoardInfo &&
              topBoardScoreLead !== null &&
              passInfo.visits >= Math.max(6, Math.ceil(topBoardInfo.visits * 0.5)) &&
              passScoreLead >= topBoardScoreLead - 0.3) ||
            (isHumanProfile &&
              topBoardScoreLead !== null &&
              humanPassProb >= 0.35 &&
              humanPassProb >= maxHumanNonPassProb &&
              passScoreLead >= topBoardScoreLead - 0.5))),
    );

    const shouldDropMove = (scoreLead: number, visits: number, isPointlessSelfAtari: boolean): boolean => {
      if (closingPassRecommended && effectivePassScoreLead !== null) {
        if (scoreLead <= effectivePassScoreLead + 0.5) return true;
      }
      if (passIsRecommended && passScoreLead !== null) {
        if (isPointlessSelfAtari && scoreLead < passScoreLead + 1.5) return true;
        if (topIsPass) {
          if (scoreLead <= passScoreLead + 1.0) return true;
          if (visits < 8) return true;
        } else {
          if (scoreLead < passScoreLead - 0.05) return true;
          if (passInfo && passInfo.visits >= 10 && visits < 6 && scoreLead <= passScoreLead + 0.3) {
            return true;
          }
        }
      } else {
        if (passScoreLead !== null && isPointlessSelfAtari && scoreLead <= passScoreLead + 0.5) {
          return true;
        }
        if (
          topBoardInfo &&
          topBoardInfo.visits >= 10 &&
          topBoardScoreLead !== null &&
          isPointlessSelfAtari &&
          visits <= 2 &&
          topBoardScoreLead - scoreLead >= 2.0
        ) {
          return true;
        }
      }
      return false;
    };

    const maxBoardCount = passIsRecommended ? MAX_RECOMMENDATION_COUNT - 1 : MAX_RECOMMENDATION_COUNT;
    const legalBoardMoves: AlternativeMove[] = [];
    const seenCoords = new Set<string>();

    if (isHumanProfile && humanCandidates.length > 0) {
      const scoredHuman: Array<{ readonly move: AlternativeMove; readonly humanProb: number }> = [];

      for (const { gtp, prob } of humanCandidates.slice(0, 24)) {
        if (seenCoords.has(gtp)) continue;
        const info = infoMap.get(gtp);
        if (
          !info ||
          info.visits <= 0 ||
          !Number.isFinite(info.scoreLead) ||
          !Number.isFinite(info.winrate)
        ) {
          continue;
        }
        const checkSession = GoGameSession.replayFromPrefix(
          session.rules,
          session.getMoves(),
          { targetPhase: 'playing' },
        );
        const playRes = checkSession.playGtp(nextMover, gtp);
        if (!playRes.ok) continue;
        const scoreLead = convertBlackScoreLeadToPerspective(info.scoreLead, nextMover);
        const winrate = convertBlackWinrateToPerspective(info.winrate, nextMover);
        const visits = info.visits;
        const isPointlessSelfAtari =
          playRes.tacticalFacts.isSelfAtari && playRes.tacticalFacts.capturedStones === 0;
        if (isPointlessSelfAtari && topBoardScoreLead !== null && scoreLead <= topBoardScoreLead - 2.0) {
          continue;
        }
        if (shouldDropMove(scoreLead, visits, isPointlessSelfAtari)) continue;
        seenCoords.add(gtp);
        scoredHuman.push({
          move: {
            gtpCoord: gtp,
            winrate,
            scoreLead,
            visits,
            pv: info.pv ? info.pv.slice(0, 8) : [],
          },
          humanProb: prob,
        });
      }
      scoredHuman.sort((a, b) => {
        if (Math.abs(a.move.scoreLead - b.move.scoreLead) <= 0.15) {
          return b.humanProb - a.humanProb;
        }
        return b.move.scoreLead - a.move.scoreLead;
      });
      for (const entry of scoredHuman.slice(0, maxBoardCount)) {
        legalBoardMoves.push(entry.move);
      }
    }

    if (
      legalBoardMoves.length === 0 &&
      !(isHumanProfile && humanCandidates.length > 0 && passIsRecommended)
    ) {
      for (const info of sortedInfos) {
        const gtp = info.move.trim().toUpperCase();
        if (!gtp || gtp === 'PASS' || seenCoords.has(gtp)) continue;
        if (!Number.isFinite(info.scoreLead) || !Number.isFinite(info.winrate)) continue;
        const checkSession = GoGameSession.replayFromPrefix(
          session.rules,
          session.getMoves(),
          { targetPhase: 'playing' },
        );
        const playRes = checkSession.playGtp(nextMover, gtp);
        if (!playRes.ok) continue;
        const scoreLead = convertBlackScoreLeadToPerspective(info.scoreLead, nextMover);
        const isPointlessSelfAtari =
          playRes.tacticalFacts.isSelfAtari && playRes.tacticalFacts.capturedStones === 0;
        if (shouldDropMove(scoreLead, info.visits, isPointlessSelfAtari)) continue;
        seenCoords.add(gtp);
        legalBoardMoves.push({
          gtpCoord: gtp,
          winrate: convertBlackWinrateToPerspective(info.winrate, nextMover),
          scoreLead,
          visits: info.visits,
          pv: info.pv ? info.pv.slice(0, 8) : [],
        });
        if (legalBoardMoves.length >= maxBoardCount) break;
      }
    }

    const result: AlternativeMove[] = [];
    if (passIsRecommended && effectivePassScoreLead !== null) {
      if (passInfo) {
        result.push({
          gtpCoord: 'PASS',
          winrate: convertBlackWinrateToPerspective(passInfo.winrate, nextMover),
          scoreLead: effectivePassScoreLead,
          visits: passInfo.visits,
          pv: passInfo.pv ? passInfo.pv.slice(0, 8) : [],
        });
      } else if (closingPassRecommended) {
        const fallbackWinrate =
          analysis.rootInfo && Number.isFinite(analysis.rootInfo.winrate)
            ? convertBlackWinrateToPerspective(analysis.rootInfo.winrate, nextMover)
            : effectivePassScoreLead > 0
              ? 1
              : effectivePassScoreLead < 0
                ? 0
                : 0.5;
        result.push({
          gtpCoord: 'PASS',
          winrate: fallbackWinrate,
          scoreLead: effectivePassScoreLead,
          visits: Math.max(1, analysis.rootInfo?.visits ?? 1),
          pv: ['pass'],
        });
      }
    }
    result.push(...legalBoardMoves);
    return result.length > 0 ? result : undefined;
  }

  private async evaluatePlayerAndSelectAiMove(input: {
    readonly gameId: string;
    readonly game: StoredGame;
    readonly parentSession: GoGameSession;
    readonly afterPlayerSession: GoGameSession;
    readonly playerMover: StoneColor;
    readonly playerMove: StoredGame['moves'][number];
    readonly tacticalFacts: TurnAssessment['tacticalFacts'];
  }): Promise<{
    readonly playerAssessment: TurnAssessment;
    readonly candidateShortlist: readonly CandidateMove[];
    readonly chosenMove: CandidateMove | null;
    readonly recommendedNextMoves?: readonly AlternativeMove[];
    readonly beforePlayerSnapshot?: KataGoAnalysisResultRaw | null;
    readonly afterPlayerSnapshot?: KataGoAnalysisResultRaw | null;
  }> {
    const isHumanLocal = input.game.settings.opponentMode === 'human_local';
    const aiMover = oppositeColor(input.playerMover);
    if (input.game.settings.engineMode !== 'offline_demo' && this.kataGo) {
      const count = (this.activeEngineGames.get(input.gameId) ?? 0) + 1;
      this.activeEngineGames.set(input.gameId, count);
      try {
        const recProfile = resolveEffectiveRecommendationProfile(input.game.settings);
        const res = await this.kataGo.analyzeAndSampleTurn({
          parentSession: input.parentSession,
          session: input.afterPlayerSession,
          playerMover: input.playerMover,
          playerMove: input.playerMove,
          tacticalFacts: input.tacticalFacts,
          engineMode: input.game.settings.engineMode,
          humanSLProfile: input.game.settings.humanSLProfile,
          gameRevision: input.game.gameRevision,
          ...(isHumanLocal && recProfile !== 'superhuman'
            ? {
                afterHumanSLProfile: recProfile,
                humanSLRootExploreProbWeightless: 0.5,
              }
            : {}),
        });
        if (isHumanLocal) {
          const recommendedNextMoves = input.afterPlayerSession.getPhase() === 'playing'
            ? this.extractLegalRecommendedMoves(
                input.afterPlayerSession,
                input.afterPlayerSession.getCurrentTurn(),
                res.aiMoveAssessmentSnapshot ?? undefined,
                recProfile,
              )
            : undefined;
          return {
            playerAssessment: res.playerAssessment,
            candidateShortlist: [],
            chosenMove: null,
            ...(recommendedNextMoves ? { recommendedNextMoves } : {}),
            beforePlayerSnapshot: res.beforePlayerSnapshot ?? null,
            afterPlayerSnapshot: res.aiMoveAssessmentSnapshot ?? null,
          };
        }
        return {
          playerAssessment: res.playerAssessment,
          candidateShortlist: res.aiSelection?.candidates ?? [],
          chosenMove: res.aiSelection?.chosenMove ?? res.aiSelection?.candidates[0] ?? null,
          beforePlayerSnapshot: res.beforePlayerSnapshot ?? null,
          afterPlayerSnapshot: res.aiMoveAssessmentSnapshot ?? null,
        };
      } catch {
        // Fall back to zero-binary OfflineDemoEngineAdapter only if caller didn't cancel externally
      } finally {
        const remaining = (this.activeEngineGames.get(input.gameId) ?? 1) - 1;
        if (remaining <= 0) this.activeEngineGames.delete(input.gameId);
        else this.activeEngineGames.set(input.gameId, remaining);
      }
    }

    const playerAssessment = this.offlineAdapter.assessMove(
      input.afterPlayerSession,
      input.playerMover,
      input.game.settings.humanSLProfile,
      input.tacticalFacts,
    );
    if (isHumanLocal || input.afterPlayerSession.getPhase() !== 'playing') {
      return {
        playerAssessment,
        candidateShortlist: [],
        chosenMove: null,
      };
    }
    const selection = this.offlineAdapter.selectCandidateShortlist(
      input.afterPlayerSession,
      aiMover,
      input.game.gameRevision,
    );
    return {
      playerAssessment,
      candidateShortlist: selection.candidates,
      chosenMove: selection.chosenMove,
    };
  }

  async playTurn(
    gameId: string,
    body: PlayTurnRequest,
  ): Promise<PlayTurnResponse> {
    const expectedGameRevision = this.assertNonNegRevision(body.expectedGameRevision);
    if (typeof body.requestId !== 'string' || !body.requestId.trim()) {
      throw new HttpValidationError('requestId must be a non-empty string');
    }
    const requestId = body.requestId.trim();
    if (typeof body.move !== 'string' || !body.move.trim()) {
      throw new HttpValidationError('move must be a non-empty GTP coordinate or PASS');
    }
    const submittedMessage =
      body.playerMessage === undefined || body.playerMessage === null
        ? null
        : typeof body.playerMessage === 'string'
          ? body.playerMessage.trim() || null
          : (() => {
              throw new HttpValidationError('playerMessage must be a string or null');
            })();
    if (submittedMessage && submittedMessage.length > 500) {
      throw new HttpValidationError('playerMessage exceeds 500 characters');
    }

    const preGame = await this.repo.loadGame(gameId);
    const normalizedVertex = (() => {
      try {
        return gtpToVertex(body.move, preGame.rules.boardSize);
      } catch (err) {
        throw new HttpValidationError(
          err instanceof Error ? err.message : `Invalid GTP coordinate "${body.move}"`,
        );
      }
    })();
    const normalizedGtp = vertexToGtp(normalizedVertex, preGame.rules.boardSize);
    const recommendationTelemetry = normalizeRecommendationTelemetry(
      body.recommendationTelemetry,
      preGame.rules.boardSize,
      normalizedGtp,
    );

    const existingTurn = preGame.turns.find((t) => t.requestId === requestId);
    if (body.resume === true && !existingTurn) {
      throw new InvalidTurnStateError('The pending turn is no longer available.');
    }
    // The snapshot may redact the saved message. An explicit resume accepts
    // that projected payload and reuses the original message internally.
    const playerMessage = body.resume === true && existingTurn &&
      expectedGameRevision === existingTurn.preTurnGameRevision &&
      submittedMessage === this.projectTurnRecord(existingTurn, preGame).playerMessage
      ? existingTurn.playerMessage
      : submittedMessage;
    if (existingTurn && existingTurn.phase === 'complete') {
      if (
        existingTurn.playerMoveGtp !== normalizedGtp ||
        existingTurn.playerMessage !== playerMessage
      ) {
        throw new IdempotencyMismatchError(requestId);
      }
      if (
        expectedGameRevision !== existingTurn.preTurnGameRevision &&
        expectedGameRevision !== existingTurn.gameRevision &&
        expectedGameRevision !== preGame.gameRevision
      ) {
        throw new RevisionConflictError(expectedGameRevision, preGame.gameRevision);
      }
      return {
        snapshot: this.buildSnapshot(preGame),
        turn: this.projectTurnRecord(existingTurn, preGame),
        idempotentHit: true,
      };
    }

    let playerColor: StoneColor;
    let playerMove: StoredGame['moves'][number];
    let nextPhaseAfterPlayer: StoredGame['phase'];
    let tacticalFacts: TurnAssessment['tacticalFacts'];
    let afterPlayerSnapshotForNarration: KataGoAnalysisResultRaw | null = null;
    let parentSessionForNarration: GoGameSession | null = null;
    let playerMoveForNarration: StoredGame['moves'][number] | null = null;

    if (existingTurn) {
      const savedMove = preGame.moves.find((m) => m.moveNumber === existingTurn.playerMoveNumber);
      if (
        !savedMove ||
        existingTurn.playerMoveGtp !== normalizedGtp ||
        existingTurn.playerMessage !== playerMessage
      ) {
        throw new IdempotencyMismatchError(requestId);
      }
      playerColor = existingTurn.playerColor;
      playerMove = savedMove;
      // Reconstruct exact pre- and post-player-move position & tactical facts safely.
      const parentSession = GoGameSession.replayFromPrefix(
        preGame.rules,
        preGame.moves.slice(0, existingTurn.playerMoveNumber - 1),
        { targetPhase: 'playing' },
      );
      const replayPlay = parentSession.playGtp(savedMove.color, savedMove.gtpCoord);
      if (!replayPlay.ok) {
        throw new InvalidTurnStateError(`Cannot resume turn "${existingTurn.turnId}": ${replayPlay.message}`);
      }
      tacticalFacts = replayPlay.tacticalFacts;
      nextPhaseAfterPlayer = parentSession.getPhase();
      if (
        existingTurn.phase === 'engine_pending' &&
        (preGame.moves.length !== existingTurn.playerMoveNumber || preGame.phase !== nextPhaseAfterPlayer)
      ) {
        throw new InvalidTurnStateError(
          `Turn "${existingTurn.turnId}" cannot resume engine stage because game state changed`,
        );
      }
    } else {
      if (preGame.gameRevision !== expectedGameRevision) {
        throw new RevisionConflictError(expectedGameRevision, preGame.gameRevision);
      }
      if (preGame.phase !== 'playing') {
        throw new InvalidTurnStateError(`Cannot play move while game phase is "${preGame.phase}"`);
      }
      const preSession = GoGameSession.replayFromPrefix(preGame.rules, preGame.moves, {
        targetPhase: preGame.phase,
      });
      playerColor = preSession.getCurrentTurn();
      const playRes = preSession.playGtp(playerColor, normalizedGtp);
      if (!playRes.ok) {
        throw new HttpValidationError(playRes.message);
      }
      playerMove = playRes.move;
      nextPhaseAfterPlayer = preSession.getPhase();
      tacticalFacts = playRes.tacticalFacts;
    }

    const attemptId =
      existingTurn?.phase === 'narration_pending'
        ? existingTurn.attemptId
        : `att_${crypto.randomUUID()}`;

    const turnStartEventId = existingTurn
      ? null
      : this.sseHub.reserveEventId(gameId, preGame.latestEventId);
    const playerMoveEventId = existingTurn
      ? null
      : this.sseHub.reserveEventId(gameId, turnStartEventId ?? preGame.latestEventId);

    const begin = await this.repo.createOrResumeTurn({
      gameId,
      expectedGameRevision,
      requestId,
      attemptId,
      playerColor,
      playerMove,
      nextPhaseAfterPlayer,
      playerMessage,
      ...(recommendationTelemetry !== undefined ? { recommendationTelemetry } : {}),
    });

    if (begin.turn.phase === 'complete') {
      return {
        snapshot: this.buildSnapshot(begin.game),
        turn: this.projectTurnRecord(begin.turn, begin.game),
        idempotentHit: true,
      };
    }

    if (!begin.idempotentHit && turnStartEventId !== null && playerMoveEventId !== null) {
      await this.commitAndPublishEvents(gameId, [
        {
          eventId: turnStartEventId,
          gameRevision: begin.game.gameRevision,
          type: 'turn_started',
          payload: {
            turnId: begin.turn.turnId,
            turnNumber: begin.turn.turnNumber,
            requestId,
          },
        },
        {
          eventId: playerMoveEventId,
          gameRevision: begin.game.gameRevision,
          type: 'move_committed',
          payload: {
            turnId: begin.turn.turnId,
            side: 'player',
            move: playerMove,
          },
        },
      ]);
    }

    const personaCtx = resolvePersonaPromptContext({
      catalog: this.catalog,
      personaId: begin.game.settings.personaId,
      proceduralPersona: begin.game.settings.proceduralPersona,
      effectiveRank: begin.game.settings.humanSLProfile,
      theme: begin.game.settings.theme,
      spoilerSettings: begin.game.settings.spoilerSettings,
    });
    const speakerName = this.resolveDisplaySpeakerName(
      personaCtx.persona.id,
      personaCtx.persona.name,
      begin.game.settings.theme,
      begin.game.settings.proceduralPersona,
    );

    const runNarrationStage = async (
      gameInNarrationPending: StoredGame,
      committedTurn: TurnRecord,
      effectiveAttemptId: string,
    ): Promise<{
      readonly snapshot: GameSnapshot;
      readonly turn: TurnRecord;
      readonly idempotentHit: boolean;
    }> => {
      const isHumanLocalTurn = gameInNarrationPending.settings.opponentMode === 'human_local';
      const playerSpeakerName = isHumanLocalTurn
        ? (committedTurn.playerColor === 'B' ? 'Black' : 'White')
        : 'Player';

      // Check scoring transition BEFORE human_local branch because double-pass always has aiMoveGtp === null.
      if (gameInNarrationPending.phase === 'scoring' && committedTurn.aiMoveGtp === null) {
        const narrationCommit = await this.repo.completeTurnNarration({
          gameId,
          turnId: committedTurn.turnId,
          attemptId: effectiveAttemptId,
          expectedGameRevision: gameInNarrationPending.gameRevision,
          selectedCandidateId: null,
          aiMessage: 'Both players passed. Enter scoring to confirm dead stones.',
          aiMood: 'calm',
          aiCoaching: null,
          speakerName,
          playerSpeakerName,
          containsReminiscenceLore: false,
          playerContainsReminiscenceLore: playerMessage
            ? containsSpoilerOrLoreTerms(playerMessage, this.catalog)
            : false,
          theme: gameInNarrationPending.settings.theme,
          personaId: gameInNarrationPending.settings.personaId,
        });
        if (narrationCommit.committed) {
          const completeEvId = this.sseHub.reserveEventId(
            gameId,
            narrationCommit.game.latestEventId,
          );
          await this.commitAndPublishEvents(gameId, [
            {
              eventId: completeEvId,
              gameRevision: narrationCommit.game.gameRevision,
              type: 'game_updated',
              payload: {
                action: 'turn_scoring',
                phase: narrationCommit.game.phase,
                turnId: committedTurn.turnId,
              },
            },
          ]);
        }
        const reloaded = await this.repo.loadGame(gameId);
        const doneTurn = reloaded.turns.find((t) => t.turnId === committedTurn.turnId) ?? committedTurn;
        this.triggerChatJournalAutoSave(reloaded, playerMessage, doneTurn.turnId, doneTurn.playerMoveNumber);
        return {
          snapshot: this.buildSnapshot(reloaded),
          turn: this.projectTurnRecord(doneTurn, reloaded),
          idempotentHit: begin.idempotentHit || !narrationCommit.committed,
        };
      }

      const afterEngineSession = GoGameSession.replayFromPrefix(
        gameInNarrationPending.rules,
        gameInNarrationPending.moves,
        { targetPhase: gameInNarrationPending.phase },
      );

      if (isHumanLocalTurn) {
        const wantsComment = shouldCommentTurn(
          gameInNarrationPending.settings.coachingFrequency,
          committedTurn.playerAssessment,
          playerMessage,
          committedTurn.playerCapturedCount,
        );
        if (!wantsComment) {
          const narrationCommit = await this.repo.completeTurnNarration({
            gameId,
            turnId: committedTurn.turnId,
            attemptId: effectiveAttemptId,
            expectedGameRevision: gameInNarrationPending.gameRevision,
            selectedCandidateId: null,
            aiMessage: null,
            aiMood: null,
            aiCoaching: null,
            speakerName,
            playerSpeakerName,
            containsReminiscenceLore: false,
            playerContainsReminiscenceLore: playerMessage
              ? containsSpoilerOrLoreTerms(playerMessage, this.catalog)
              : false,
            theme: gameInNarrationPending.settings.theme,
            personaId: gameInNarrationPending.settings.personaId,
          });
          if (narrationCommit.committed) {
            const finalGame = narrationCommit.game;
            const doneTurn = finalGame.turns.find((t) => t.turnId === committedTurn.turnId) ?? committedTurn;
            const completeEvId = this.sseHub.reserveEventId(gameId, finalGame.latestEventId);
            await this.commitAndPublishEvents(gameId, [
              {
                eventId: completeEvId,
                gameRevision: finalGame.gameRevision,
                type: 'turn_completed',
                payload: {
                  turnId: doneTurn.turnId,
                  turnNumber: doneTurn.turnNumber,
                  phase: finalGame.phase,
                  selectedCandidateId: null,
                  aiMove: null,
                  fallbackUsed: false,
                },
              },
            ]);
          }
          const reloaded = await this.repo.loadGame(gameId);
          const doneTurn = reloaded.turns.find((t) => t.turnId === committedTurn.turnId) ?? committedTurn;
          this.triggerChatJournalAutoSave(reloaded, playerMessage, doneTurn.turnId, doneTurn.playerMoveNumber);
          return {
            snapshot: this.buildSnapshot(reloaded),
            turn: this.projectTurnRecord(doneTurn, reloaded),
            idempotentHit: begin.idempotentHit || !narrationCommit.committed,
          };
        }

        const recommendationsActive = committedTurn.recommendationTelemetry
          ? committedTurn.recommendationTelemetry.shownAtCommit
          : true;
        const enriched = isEnrichedAnalysisEnabled(gameInNarrationPending.settings);
        const commentConceptualDelta: ConceptualDelta | null =
          enriched && !recommendationsActive && afterPlayerSnapshotForNarration
            ? distillConceptualPosition({
                session: afterEngineSession,
                mover: afterEngineSession.getCurrentTurn(),
                analysis: afterPlayerSnapshotForNarration,
                playedAssessment: committedTurn.playerAssessment,
                beforeSession: parentSessionForNarration,
              })
            : null;
        const commentLatestBreakdown =
          enriched && recommendationsActive && parentSessionForNarration && playerMoveForNarration
            ? buildLatestMoveBreakdown({
                beforeSession: parentSessionForNarration,
                playerMove: playerMoveForNarration,
                playerAssessment: committedTurn.playerAssessment,
              })
            : null;
        const historicalContext = this.intelligenceService
          ? await this.intelligenceService.getPromptContext(
              gameInNarrationPending,
              playerMessage,
              {
                includePrivateNotes: isPrivateHistorySharingAllowed(
                  gameInNarrationPending.settings.aiConfig.providerId,
                ),
              },
            )
          : null;
        const commentResult = await this.orchestrator.narrateCommentTurn({
          game: gameInNarrationPending,
          session: afterEngineSession,
          latestPlayerAssessment: committedTurn.playerAssessment,
          latestCapturedCount: committedTurn.playerCapturedCount,
          playerMessage,
          recommendationsActive,
          historicalContext,
          enrichedAnalysis: enriched,
          conceptualDelta: commentConceptualDelta,
          latestMoveBreakdown: commentLatestBreakdown,
          ...(recommendationsActive ? {} : { unassistedGuard: { session: afterEngineSession } }),
        });
        const containsLore =
          (gameInNarrationPending.settings.theme === 'xianxia' &&
            gameInNarrationPending.settings.spoilerSettings.spoilersEnabled &&
            personaCtx.reminiscenceDirective !== null) ||
          containsSpoilerOrLoreTerms(commentResult.output.message, this.catalog);
        const playerContainsLore = playerMessage
          ? containsLore || containsSpoilerOrLoreTerms(playerMessage, this.catalog)
          : false;

        const narrationCommit = await this.repo.completeTurnNarration({
          gameId,
          turnId: committedTurn.turnId,
          attemptId: effectiveAttemptId,
          expectedGameRevision: gameInNarrationPending.gameRevision,
          selectedCandidateId: null,
          aiMessage: commentResult.output.message,
          aiMood: commentResult.output.mood,
          aiCoaching: null,
          speakerName,
          playerSpeakerName,
          containsReminiscenceLore: containsLore,
          playerContainsReminiscenceLore: playerContainsLore,
          theme: gameInNarrationPending.settings.theme,
          personaId: gameInNarrationPending.settings.personaId,
          providerId: commentResult.providerId,
          model: commentResult.model,
          fallbackUsed: commentResult.fallbackUsed,
          fallbackReason: commentResult.fallbackReason,
        });
        const finalGame = narrationCommit.game;
        if (narrationCommit.committed) {
          const committedAiBanter = finalGame.banterHistory.find(
            (b) => b.turnId === committedTurn.turnId && b.speakerRole === 'ai',
          );
          const hideUnderFinalSettings =
            (committedAiBanter !== undefined &&
              this.isBanterEntryHiddenBySettings(committedAiBanter, finalGame.settings)) ||
            (finalGame.settings.theme === 'classic' &&
              (gameInNarrationPending.settings.theme === 'xianxia' ||
                textContainsXianxiaTerms(commentResult.output.message) ||
                containsSpoilerOrLoreTerms(commentResult.output.message, this.catalog))) ||
            (finalGame.settings.spoilerSettings.spoilersEnabled !== true &&
              (containsLore || containsSpoilerOrLoreTerms(commentResult.output.message, this.catalog)));
          const safeText = hideUnderFinalSettings
            ? '[Content hidden under current Spoiler/Theme settings]'
            : commentResult.output.message;
          const doneTurn = finalGame.turns.find((t) => t.turnId === committedTurn.turnId) ?? committedTurn;
          const deltaEvId = this.sseHub.reserveEventId(gameId, finalGame.latestEventId);
          const completeEvId = this.sseHub.reserveEventId(gameId, deltaEvId);
          await this.commitAndPublishEvents(gameId, [
            {
              eventId: deltaEvId,
              gameRevision: finalGame.gameRevision,
              type: 'narration_delta',
              payload: {
                turnId: committedTurn.turnId,
                text: safeText,
                mood: commentResult.output.mood,
                coaching: null,
                containsReminiscenceLore: containsLore,
                theme: finalGame.settings.theme,
                ...(hideUnderFinalSettings ? { redacted: true } : {}),
              },
            },
            {
              eventId: completeEvId,
              gameRevision: finalGame.gameRevision,
              type: 'turn_completed',
              payload: {
                turnId: doneTurn.turnId,
                turnNumber: doneTurn.turnNumber,
                phase: finalGame.phase,
                selectedCandidateId: null,
                aiMove: null,
                fallbackUsed: commentResult.fallbackUsed,
              },
            },
          ]);
        }
        const reloaded = await this.repo.loadGame(gameId);
        const doneTurn = reloaded.turns.find((t) => t.turnId === committedTurn.turnId) ?? committedTurn;
        this.triggerChatJournalAutoSave(reloaded, playerMessage, doneTurn.turnId, doneTurn.playerMoveNumber);
        return {
          snapshot: this.buildSnapshot(reloaded),
          turn: this.projectTurnRecord(doneTurn, reloaded),
          idempotentHit: begin.idempotentHit || !narrationCommit.committed,
        };
      }

      if (committedTurn.aiMoveGtp === null) {
        const narrationCommit = await this.repo.completeTurnNarration({
          gameId,
          turnId: committedTurn.turnId,
          attemptId: effectiveAttemptId,
          expectedGameRevision: gameInNarrationPending.gameRevision,
          selectedCandidateId: null,
          aiMessage: 'Both players passed. Enter scoring to confirm dead stones.',
          aiMood: 'calm',
          aiCoaching: null,
          speakerName,
          playerSpeakerName,
          containsReminiscenceLore: false,
          playerContainsReminiscenceLore: playerMessage
            ? containsSpoilerOrLoreTerms(playerMessage, this.catalog)
            : false,
          theme: gameInNarrationPending.settings.theme,
          personaId: gameInNarrationPending.settings.personaId,
        });
        const reloaded = await this.repo.loadGame(gameId);
        const doneTurn = reloaded.turns.find((t) => t.turnId === committedTurn.turnId) ?? committedTurn;
        this.triggerChatJournalAutoSave(reloaded, playerMessage, doneTurn.turnId, doneTurn.playerMoveNumber);
        return {
          snapshot: this.buildSnapshot(reloaded),
          turn: this.projectTurnRecord(doneTurn, reloaded),
          idempotentHit: begin.idempotentHit || !narrationCommit.committed,
        };
      }

      const matchedCand =
        committedTurn.candidateShortlist.find((c) => c.gtpCoord === committedTurn.aiMoveGtp) ??
        committedTurn.candidateShortlist[0];
      const lockedShortlist: readonly CandidateMove[] = matchedCand
        ? [{ ...matchedCand, gameRevision: gameInNarrationPending.gameRevision }]
        : [
            {
              candidateId: 'cand_1',
              gtpCoord: committedTurn.aiMoveGtp,
              sgfCoord: committedTurn.aiMoveSgf ?? '',
              vertex: null,
              isPass: committedTurn.aiMoveGtp.toLowerCase() === 'pass',
              gameRevision: gameInNarrationPending.gameRevision,
              humanPolicy: null,
              prior: null,
              winrate: null,
              scoreLead: null,
              pv: [],
              styleTag: 'committed',
            },
          ];

      if (gameInNarrationPending.settings.coachingFrequency === 'off') {
        const silentScoringMsg =
          gameInNarrationPending.phase === 'scoring'
            ? 'Both players passed. Enter scoring to confirm dead stones.'
            : null;
        const narrationCommit = await this.repo.completeTurnNarration({
          gameId,
          turnId: committedTurn.turnId,
          attemptId: effectiveAttemptId,
          expectedGameRevision: gameInNarrationPending.gameRevision,
          selectedCandidateId: lockedShortlist[0]?.candidateId ?? null,
          aiMessage: silentScoringMsg,
          aiMood: silentScoringMsg ? 'calm' : null,
          aiCoaching: null,
          speakerName,
          playerSpeakerName,
          containsReminiscenceLore: false,
          playerContainsReminiscenceLore: playerMessage
            ? containsSpoilerOrLoreTerms(playerMessage, this.catalog)
            : false,
          theme: gameInNarrationPending.settings.theme,
          personaId: gameInNarrationPending.settings.personaId,
        });
        if (narrationCommit.committed) {
          const latestForSse = await this.repo.loadGame(gameId);
          const doneTurn = latestForSse.turns.find((t) => t.turnId === committedTurn.turnId);
          if (doneTurn) {
            if (silentScoringMsg !== null) {
              const deltaEvId = this.sseHub.reserveEventId(gameId, latestForSse.latestEventId);
              const completeEvId = this.sseHub.reserveEventId(gameId, deltaEvId);
              await this.commitAndPublishEvents(gameId, [
                {
                  eventId: deltaEvId,
                  gameRevision: latestForSse.gameRevision,
                  type: 'narration_delta',
                  payload: {
                    turnId: committedTurn.turnId,
                    text: silentScoringMsg,
                    mood: 'calm',
                    coaching: null,
                    containsReminiscenceLore: false,
                    theme: latestForSse.settings.theme,
                  },
                },
                {
                  eventId: completeEvId,
                  gameRevision: latestForSse.gameRevision,
                  type: 'turn_completed',
                  payload: {
                    turnId: doneTurn.turnId,
                    turnNumber: doneTurn.turnNumber,
                    phase: latestForSse.phase,
                    selectedCandidateId: doneTurn.selectedCandidateId,
                    aiMove: doneTurn.aiMoveGtp,
                    fallbackUsed: false,
                  },
                },
              ]);
            } else {
              const completeEvId = this.sseHub.reserveEventId(gameId, latestForSse.latestEventId);
              await this.commitAndPublishEvents(gameId, [
                {
                  eventId: completeEvId,
                  gameRevision: latestForSse.gameRevision,
                  type: 'turn_completed',
                  payload: {
                    turnId: doneTurn.turnId,
                    turnNumber: doneTurn.turnNumber,
                    phase: latestForSse.phase,
                    selectedCandidateId: doneTurn.selectedCandidateId,
                    aiMove: doneTurn.aiMoveGtp,
                    fallbackUsed: false,
                  },
                },
              ]);
            }
          }
        }
        const reloaded = await this.repo.loadGame(gameId);
        const doneTurn = reloaded.turns.find((t) => t.turnId === committedTurn.turnId) ?? committedTurn;
        this.triggerChatJournalAutoSave(reloaded, playerMessage, doneTurn.turnId, doneTurn.playerMoveNumber);
        return {
          snapshot: this.buildSnapshot(reloaded),
          turn: this.projectTurnRecord(doneTurn, reloaded),
          idempotentHit: begin.idempotentHit || !narrationCommit.committed,
        };
      }

      const recommendationsActive = committedTurn.recommendationTelemetry
        ? committedTurn.recommendationTelemetry.shownAtCommit
        : true;
      const enriched = isEnrichedAnalysisEnabled(gameInNarrationPending.settings);
      const historicalContext = this.intelligenceService
        ? await this.intelligenceService.getPromptContext(
            gameInNarrationPending,
            playerMessage,
            {
              includePrivateNotes: isPrivateHistorySharingAllowed(
                gameInNarrationPending.settings.aiConfig.providerId,
              ),
            },
          )
        : null;
      const aiResult = await this.orchestrator.narrateTurn({
        game: gameInNarrationPending,
        session: afterEngineSession,
        candidateShortlist: lockedShortlist,
        latestPlayerAssessment: committedTurn.playerAssessment,
        latestCapturedCount: committedTurn.playerCapturedCount,
        playerMessage,
        recommendationsActive,
        historicalContext,
        enrichedAnalysis: enriched,
        replyAlreadyCommitted: true,
        ...(recommendationsActive ? {} : { unassistedGuard: { session: afterEngineSession } }),
      });

      const coaching = null;
      const combined = aiResult.output.message;
      const containsLore =
        (gameInNarrationPending.settings.theme === 'xianxia' &&
          gameInNarrationPending.settings.spoilerSettings.spoilersEnabled &&
          personaCtx.reminiscenceDirective !== null) ||
        containsSpoilerOrLoreTerms(combined, this.catalog);
      const playerContainsLore = playerMessage
        ? containsLore || containsSpoilerOrLoreTerms(playerMessage, this.catalog)
        : false;

      const narrationCommit = await this.repo.completeTurnNarration({
        gameId,
        turnId: committedTurn.turnId,
        attemptId: effectiveAttemptId,
        expectedGameRevision: gameInNarrationPending.gameRevision,
        selectedCandidateId: aiResult.output.selectedCandidateId,
        aiMessage: aiResult.output.message,
        aiMood: aiResult.output.mood,
        aiCoaching: coaching,
        speakerName,
        playerSpeakerName,
        containsReminiscenceLore: containsLore,
        playerContainsReminiscenceLore: playerContainsLore,
        theme: gameInNarrationPending.settings.theme,
        personaId: gameInNarrationPending.settings.personaId,
        providerId: aiResult.providerId,
        model: aiResult.model,
        fallbackUsed: aiResult.fallbackUsed,
        fallbackReason: aiResult.fallbackReason,
      });
      const finalGame = narrationCommit.game;

      // Only broadcast SSE events if THIS call actually completed the transition cleanly,
      // and project against finalGame.settings so concurrent theme/spoiler switches never leak.
      if (narrationCommit.committed) {
        const latestForSse = await this.repo.loadGame(gameId);
        const doneTurn = latestForSse.turns.find((t) => t.turnId === committedTurn.turnId);
        if (doneTurn) {
          const committedAiBanter = latestForSse.banterHistory.find(
            (b) => b.turnId === committedTurn.turnId && b.speakerRole === 'ai',
          );
          const rawCombined = aiResult.output.message;
          const hideUnderFinalSettings =
            (committedAiBanter !== undefined &&
              this.isBanterEntryHiddenBySettings(committedAiBanter, latestForSse.settings)) ||
            (latestForSse.settings.theme === 'classic' &&
              (gameInNarrationPending.settings.theme === 'xianxia' ||
                textContainsXianxiaTerms(rawCombined) ||
                containsSpoilerOrLoreTerms(rawCombined, this.catalog))) ||
            (latestForSse.settings.spoilerSettings.spoilersEnabled !== true &&
              (containsLore || containsSpoilerOrLoreTerms(rawCombined, this.catalog)));
          const safeText = hideUnderFinalSettings
            ? '[Content hidden under current Spoiler/Theme settings]'
            : aiResult.output.message;
          const safeCoaching = null;

          const deltaEvId = this.sseHub.reserveEventId(gameId, latestForSse.latestEventId);
          const completeEvId = this.sseHub.reserveEventId(gameId, deltaEvId);
          await this.commitAndPublishEvents(gameId, [
            {
              eventId: deltaEvId,
              gameRevision: latestForSse.gameRevision,
              type: 'narration_delta',
              payload: {
                turnId: committedTurn.turnId,
                text: safeText,
                mood: aiResult.output.mood,
                coaching: safeCoaching,
                containsReminiscenceLore: containsLore,
                theme: latestForSse.settings.theme,
                ...(hideUnderFinalSettings ? { redacted: true } : {}),
              },
            },
            {
              eventId: completeEvId,
              gameRevision: latestForSse.gameRevision,
              type: 'turn_completed',
              payload: {
                turnId: doneTurn.turnId,
                turnNumber: doneTurn.turnNumber,
                phase: latestForSse.phase,
                selectedCandidateId: doneTurn.selectedCandidateId,
                aiMove: doneTurn.aiMoveGtp,
                fallbackUsed: aiResult.fallbackUsed,
              },
            },
          ]);
        }
      }

      const reloaded = await this.repo.loadGame(gameId);
      const doneTurn = reloaded.turns.find((t) => t.turnId === committedTurn.turnId) ?? committedTurn;
      this.triggerChatJournalAutoSave(reloaded, playerMessage, doneTurn.turnId, doneTurn.playerMoveNumber);
      return {
        snapshot: this.buildSnapshot(reloaded),
        turn: this.projectTurnRecord(doneTurn, reloaded),
        idempotentHit: begin.idempotentHit || !narrationCommit.committed,
      };
    };

    if (begin.turn.phase === 'narration_pending') {
      return runNarrationStage(begin.game, begin.turn, begin.turn.attemptId);
    }

    const isHumanLocal = begin.game.settings.opponentMode === 'human_local';

    // Stage 2 (engine_pending -> narration_pending): choose & commit AI move BEFORE running LLM narration!
    const afterPlayerSession = GoGameSession.replayFromPrefix(
      begin.game.rules,
      begin.game.moves,
      { targetPhase: begin.game.phase },
    );
    const parentSession = GoGameSession.replayFromPrefix(
      begin.game.rules,
      begin.game.moves.slice(0, -1),
      { targetPhase: 'playing' },
    );

    const {
      playerAssessment,
      candidateShortlist,
      chosenMove,
      recommendedNextMoves: localRecommendedNextMoves,
      afterPlayerSnapshot,
    } = await this.evaluatePlayerAndSelectAiMove({
      gameId,
      game: begin.game,
      parentSession,
      afterPlayerSession,
      playerMover: playerColor,
      playerMove,
      tacticalFacts,
    });
    afterPlayerSnapshotForNarration = afterPlayerSnapshot ?? null;
    parentSessionForNarration = parentSession;
    playerMoveForNarration = playerMove;

    if (isHumanLocal || afterPlayerSession.getPhase() !== 'playing' || !chosenMove) {
      const afterEngine = await this.repo.commitEngineTurnResult({
        gameId,
        turnId: begin.turn.turnId,
        attemptId,
        expectedGameRevision: begin.game.gameRevision,
        playerAssessment,
        aiColor: null,
        aiMove: null,
        nextPhaseAfterAi: afterPlayerSession.getPhase(),
        aiAssessment: null,
        candidateShortlist: [],
        ...(isHumanLocal && afterPlayerSession.getPhase() === 'playing' && localRecommendedNextMoves
          ? { recommendedNextMoves: localRecommendedNextMoves }
          : {}),
      });
      const updatedTurn =
        afterEngine.turns.find((t) => t.turnId === begin.turn.turnId) ?? begin.turn;
      const completed = await runNarrationStage(afterEngine, updatedTurn, attemptId);
      if (
        isHumanLocal &&
        completed.snapshot.phase === 'playing' &&
        completed.snapshot.settings.engineMode !== 'offline_demo' &&
        this.kataGo
      ) {
        const ponderSession = GoGameSession.replayFromPrefix(
          completed.snapshot.rules,
          completed.snapshot.moves,
          { targetPhase: completed.snapshot.phase },
        );
        void this.kataGo.ponderPosition(
          ponderSession,
          completed.snapshot.currentTurn,
          completed.snapshot.settings.engineMode,
          completed.snapshot.settings.humanSLProfile,
        );
      }
      return completed;
    }

    // Stage 2b (AI turn): present full generic candidate menu (defaulting to cand_1) so the LLM can
    // intentionally pick another legal candidate when steered in chat, Ask, or undone branches —
    // or commit immediately with zero LLM wait when commentary is turned off (`coachingFrequency === 'off'`).
    const menuShortlist: readonly CandidateMove[] = (
      candidateShortlist.length > 0 ? candidateShortlist : [chosenMove]
    ).map((c) => ({ ...c, gameRevision: begin.game.gameRevision }));
    const currentMoveCount = begin.game.moves.length;
    const recentlyUndoneSet = collectRecentlyUndoneAiCoords(
      begin.game.undoneBranches,
      currentMoveCount,
      'turn',
    );
    const recentlyUndoneCoords = Array.from(recentlyUndoneSet);
    const defaultCand = menuShortlist[0]!;
    const defaultUpper = defaultCand.gtpCoord.trim().toUpperCase();
    const remarksOff = begin.game.settings.coachingFrequency === 'off';

    let aiResult: AiProviderExecutionResult | null = null;
    let pickedIndex = 0;
    if (remarksOff) {
      if (recentlyUndoneSet.has(defaultUpper)) {
        const altIdx = menuShortlist.findIndex(
          (c, idx) => idx > 0 && !recentlyUndoneSet.has(c.gtpCoord.trim().toUpperCase()),
        );
        if (altIdx > 0) pickedIndex = altIdx;
      }
    } else {
      const recommendationsActive = begin.turn.recommendationTelemetry
        ? begin.turn.recommendationTelemetry.shownAtCommit
        : true;
      const enriched = isEnrichedAnalysisEnabled(begin.game.settings);
      const turnConceptualDelta: ConceptualDelta | null =
        enriched && !recommendationsActive && afterPlayerSnapshot
          ? distillConceptualPosition({
              session: afterPlayerSession,
              mover: afterPlayerSession.getCurrentTurn(),
              analysis: afterPlayerSnapshot,
              playedAssessment: playerAssessment,
              beforeSession: parentSession,
            })
          : null;
      const turnLatestBreakdown =
        enriched && recommendationsActive
          ? buildLatestMoveBreakdown({
              beforeSession: parentSession,
              playerMove,
              playerAssessment,
            })
          : null;
      const historicalContext = this.intelligenceService
        ? await this.intelligenceService.getPromptContext(
            begin.game,
            playerMessage,
            {
              includePrivateNotes: isPrivateHistorySharingAllowed(
                begin.game.settings.aiConfig.providerId,
              ),
            },
          )
        : null;
      const promptTurns = begin.game.turns.map((t) =>
        t.turnId === begin.turn.turnId
          ? { ...t, playerAssessment }
          : t,
      );
      const promptGame: StoredGame = { ...begin.game, turns: promptTurns };
      aiResult = await this.orchestrator.narrateTurn({
        game: promptGame,
        session: afterPlayerSession,
        candidateShortlist: menuShortlist,
        latestPlayerAssessment: playerAssessment,
        latestCapturedCount: playerMove.capturedCount,
        playerMessage,
        recommendationsActive,
        historicalContext,
        enrichedAnalysis: enriched,
        conceptualDelta: turnConceptualDelta,
        latestMoveBreakdown: turnLatestBreakdown,
        replyAlreadyCommitted: false,
        ...(recommendationsActive ? {} : { unassistedGuard: { session: afterPlayerSession } }),
      });

      const pickedIdxRaw = menuShortlist.findIndex(
        (c) => c.candidateId === aiResult!.output.selectedCandidateId,
      );
      pickedIndex = pickedIdxRaw >= 0 ? pickedIdxRaw : 0;
    }
    const selectedCand = menuShortlist[pickedIndex]!;
    const pickedUpper = selectedCand.gtpCoord.trim().toUpperCase();
    const fallbackUsed = aiResult?.fallbackUsed ?? false;
    const candidateSelectionTelemetry: TurnCandidateSelectionTelemetry = {
      shownCandidateIds: menuShortlist.map((c) => c.candidateId),
      shownCoords: menuShortlist.map((c) => c.gtpCoord),
      shownStyleTags: menuShortlist.map((c) => c.styleTag),
      defaultCandidateId: defaultCand.candidateId,
      defaultCoord: defaultCand.gtpCoord,
      pickedCandidateId: selectedCand.candidateId,
      pickedCoord: selectedCand.gtpCoord,
      pickedIndex,
      pickedStyleTag: selectedCand.styleTag,
      pickedNonDefault: pickedIndex > 0,
      pickedStrongCandidate:
        selectedCand.styleTag === 'engine_strong' ||
        selectedCand.styleTag === 'strong_alternative',
      avoidedRecentlyUndone:
        !fallbackUsed &&
        pickedIndex > 0 &&
        recentlyUndoneSet.has(defaultUpper) &&
        !recentlyUndoneSet.has(pickedUpper),
      recentlyUndoneCoords,
      undoContextCount: begin.game.undoneBranches?.length ?? 0,
      fallbackUsed,
    };

    const aiColor = afterPlayerSession.getCurrentTurn();
    const aiPlay = afterPlayerSession.playGtp(aiColor, selectedCand.gtpCoord);
    if (!aiPlay.ok) {
      throw new Error(`Engine selected illegal AI candidate ${selectedCand.gtpCoord}: ${aiPlay.message}`);
    }
    const aiAssessment = this.offlineAdapter.assessMove(
      afterPlayerSession,
      aiColor,
      begin.game.settings.humanSLProfile,
      aiPlay.tacticalFacts,
    );

    let recommendedNextMoves: readonly AlternativeMove[] | undefined;
    if (
      afterPlayerSession.getPhase() === 'playing' &&
      begin.game.settings.engineMode !== 'offline_demo' &&
      this.kataGo
    ) {
      const count = (this.activeEngineGames.get(gameId) ?? 0) + 1;
      this.activeEngineGames.set(gameId, count);
      try {
        const nextPlayer = afterPlayerSession.getCurrentTurn();
        const recProfile = resolveEffectiveRecommendationProfile(begin.game.settings);
        const postAiAnalysis = await this.kataGo.analyzePosition(
          afterPlayerSession,
          nextPlayer,
          begin.game.settings.engineMode,
          recProfile === 'superhuman' ? begin.game.settings.humanSLProfile : recProfile,
          undefined,
          undefined,
          recProfile === 'superhuman' ? undefined : { humanSLRootExploreProbWeightless: 0.5 },
        );
        recommendedNextMoves = this.extractLegalRecommendedMoves(
          afterPlayerSession,
          nextPlayer,
          postAiAnalysis,
          recProfile,
        );
      } catch {
        // Non-fatal: never block turn commit if post-AI recommendation lookup fails
      } finally {
        const remaining = (this.activeEngineGames.get(gameId) ?? 1) - 1;
        if (remaining <= 0) this.activeEngineGames.delete(gameId);
        else this.activeEngineGames.set(gameId, remaining);
      }
    }

    const aiMoveEvId = this.sseHub.reserveEventId(gameId, begin.game.latestEventId);
    const afterEngine = await this.repo.commitEngineTurnResult({
      gameId,
      turnId: begin.turn.turnId,
      attemptId,
      expectedGameRevision: begin.game.gameRevision,
      playerAssessment,
      aiColor,
      aiMove: aiPlay.move,
      nextPhaseAfterAi: afterPlayerSession.getPhase(),
      aiAssessment,
      candidateShortlist: menuShortlist,
      candidateSelectionTelemetry,
      ...(recommendedNextMoves ? { recommendedNextMoves } : {}),
    });

    if (afterEngine.gameRevision > begin.game.gameRevision) {
      await this.commitAndPublishEvents(gameId, [
        {
          eventId: aiMoveEvId,
          gameRevision: afterEngine.gameRevision,
          type: 'move_committed',
          payload: {
            turnId: begin.turn.turnId,
            side: 'ai',
            move: aiPlay.move,
          },
        },
      ]);
    }

    const committedTurn =
      afterEngine.turns.find((t) => t.turnId === begin.turn.turnId) ?? begin.turn;
    const playerSpeakerName = 'Player';
    const silentScoringNotice =
      aiResult === null && afterEngine.phase === 'scoring'
        ? 'Both players passed. Enter scoring to confirm dead stones.'
        : null;
    const effectiveAiMessage = aiResult ? aiResult.output.message : silentScoringNotice;
    const effectiveAiMood = aiResult ? aiResult.output.mood : (silentScoringNotice ? 'calm' : null);
    const combined = effectiveAiMessage ?? '';
    const containsLore =
      aiResult !== null &&
      ((afterEngine.settings.theme === 'xianxia' &&
        afterEngine.settings.spoilerSettings.spoilersEnabled &&
        personaCtx.reminiscenceDirective !== null) ||
        containsSpoilerOrLoreTerms(combined, this.catalog));
    const playerContainsLore = playerMessage
      ? containsLore || containsSpoilerOrLoreTerms(playerMessage, this.catalog)
      : false;

    const narrationCommit = await this.repo.completeTurnNarration({
      gameId,
      turnId: committedTurn.turnId,
      attemptId,
      expectedGameRevision: afterEngine.gameRevision,
      selectedCandidateId: selectedCand.candidateId,
      aiMessage: effectiveAiMessage,
      aiMood: effectiveAiMood,
      aiCoaching: null,
      speakerName,
      playerSpeakerName,
      containsReminiscenceLore: containsLore,
      playerContainsReminiscenceLore: playerContainsLore,
      theme: afterEngine.settings.theme,
      personaId: afterEngine.settings.personaId,
      ...(aiResult
        ? {
            providerId: aiResult.providerId,
            model: aiResult.model,
            fallbackUsed: aiResult.fallbackUsed,
            fallbackReason: aiResult.fallbackReason,
          }
        : {}),
    });

    if (narrationCommit.committed) {
      const latestForSse = await this.repo.loadGame(gameId);
      const doneTurn = latestForSse.turns.find((t) => t.turnId === committedTurn.turnId);
      if (doneTurn) {
        if (effectiveAiMessage !== null) {
          const committedAiBanter = latestForSse.banterHistory.find(
            (b) => b.turnId === committedTurn.turnId && b.speakerRole === 'ai',
          );
          const hideUnderFinalSettings =
            aiResult !== null &&
            ((committedAiBanter !== undefined &&
              this.isBanterEntryHiddenBySettings(committedAiBanter, latestForSse.settings)) ||
              (latestForSse.settings.theme === 'classic' &&
                (begin.game.settings.theme === 'xianxia' ||
                  textContainsXianxiaTerms(combined) ||
                  containsSpoilerOrLoreTerms(combined, this.catalog))) ||
              (latestForSse.settings.spoilerSettings.spoilersEnabled !== true &&
                (containsLore || containsSpoilerOrLoreTerms(combined, this.catalog))));
          const safeText = hideUnderFinalSettings
            ? '[Content hidden under current Spoiler/Theme settings]'
            : effectiveAiMessage;
          const deltaEvId = this.sseHub.reserveEventId(gameId, latestForSse.latestEventId);
          const completeEvId = this.sseHub.reserveEventId(gameId, deltaEvId);
          await this.commitAndPublishEvents(gameId, [
            {
              eventId: deltaEvId,
              gameRevision: latestForSse.gameRevision,
              type: 'narration_delta',
              payload: {
                turnId: committedTurn.turnId,
                text: safeText,
                mood: effectiveAiMood,
                coaching: null,
                containsReminiscenceLore: containsLore,
                theme: latestForSse.settings.theme,
                ...(hideUnderFinalSettings ? { redacted: true } : {}),
              },
            },
            {
              eventId: completeEvId,
              gameRevision: latestForSse.gameRevision,
              type: 'turn_completed',
              payload: {
                turnId: doneTurn.turnId,
                turnNumber: doneTurn.turnNumber,
                phase: latestForSse.phase,
                selectedCandidateId: doneTurn.selectedCandidateId,
                aiMove: doneTurn.aiMoveGtp,
                fallbackUsed,
              },
            },
          ]);
        } else {
          const completeEvId = this.sseHub.reserveEventId(gameId, latestForSse.latestEventId);
          await this.commitAndPublishEvents(gameId, [
            {
              eventId: completeEvId,
              gameRevision: latestForSse.gameRevision,
              type: 'turn_completed',
              payload: {
                turnId: doneTurn.turnId,
                turnNumber: doneTurn.turnNumber,
                phase: latestForSse.phase,
                selectedCandidateId: doneTurn.selectedCandidateId,
                aiMove: doneTurn.aiMoveGtp,
                fallbackUsed: false,
              },
            },
          ]);
        }
      }
    }

    const reloaded = await this.repo.loadGame(gameId);
    const doneTurn = reloaded.turns.find((t) => t.turnId === committedTurn.turnId) ?? committedTurn;
    this.triggerChatJournalAutoSave(reloaded, playerMessage, doneTurn.turnId, doneTurn.playerMoveNumber);
    const completed: PlayTurnResponse = {
      snapshot: this.buildSnapshot(reloaded),
      turn: this.projectTurnRecord(doneTurn, reloaded),
      idempotentHit: begin.idempotentHit || !narrationCommit.committed,
    };

    if (
      completed.snapshot.phase === 'playing' &&
      completed.snapshot.settings.engineMode !== 'offline_demo' &&
      this.kataGo
    ) {
      const ponderSession = GoGameSession.replayFromPrefix(
        completed.snapshot.rules,
        completed.snapshot.moves,
        { targetPhase: completed.snapshot.phase },
      );
      void this.kataGo.ponderPosition(
        ponderSession,
        completed.snapshot.currentTurn,
        completed.snapshot.settings.engineMode,
        completed.snapshot.settings.humanSLProfile,
      );
    }

    return completed;
  }

  private triggerChatJournalAutoSave(
    game: StoredGame,
    playerMessage: string | null | undefined,
    turnId: string,
    moveNumber?: number | null,
  ): void {
    if (!this.intelligenceService || !playerMessage || !detectJournalSaveIntent(playerMessage).matched) {
      return;
    }
    const triggerEntryId = game.banterHistory.find(
      (b) => b.turnId === turnId && b.speakerRole === 'player',
    )?.entryId;
    void this.intelligenceService
      .autoSaveJournalFromChat({
        game,
        triggerMessage: playerMessage,
        triggerEntryId,
        moveNumber,
      })
      .catch(() => {});
  }

  private summarizeOwnershipGroupSafety(
    session: GoGameSession,
    ownership: readonly number[] | undefined,
  ): readonly string[] {
    const size: BoardSize = session.rules.boardSize;
    if (!ownership || ownership.length !== size * size) return [];
    const board = session.getBoard();
    const visited = new Set<string>();
    const chains: Array<{
      readonly color: StoneColor;
      readonly count: number;
      readonly stones: string[];
      readonly meanSigned: number;
      readonly status: string;
      readonly riskRank: number;
    }> = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const sign = board.get([x, y]);
        if (sign !== 1 && sign !== -1) continue;
        const startKey = `${x},${y}`;
        if (visited.has(startKey)) continue;
        const chain = board.getChain([x, y]);
        let sum = 0;
        let finiteCount = 0;
        for (const [cx, cy] of chain) {
          visited.add(`${cx},${cy}`);
          const val = ownership[vertexToOwnershipIndex([cx, cy], size)];
          if (typeof val === 'number' && Number.isFinite(val)) {
            sum += sign * val;
            finiteCount += 1;
          }
        }
        if (finiteCount === 0) continue;
        const meanSigned = sum / finiteCount;
        let status: string;
        let riskRank: number;
        if (meanSigned >= 0.65) {
          status = 'alive / secure';
          riskRank = 4;
        } else if (meanSigned >= 0.2) {
          status = 'leaning alive';
          riskRank = 3;
        } else if (meanSigned > -0.2) {
          status = 'unsettled / contested';
          riskRank = 0;
        } else if (meanSigned > -0.65) {
          status = 'under heavy pressure / leaning dead';
          riskRank = 1;
        } else {
          status = 'likely dead / captured';
          riskRank = 2;
        }
        chains.push({
          color: sign === 1 ? 'B' : 'W',
          count: chain.length,
          stones: chain.map(([cx, cy]) => vertexToGtp([cx, cy], size)),
          meanSigned,
          status,
          riskRank,
        });
      }
    }
    if (chains.length === 0) return [];
    chains.sort(
      (a, b) =>
        a.riskRank - b.riskRank ||
        Math.abs(a.meanSigned) - Math.abs(b.meanSigned) ||
        b.count - a.count ||
        (a.stones[0] ?? '').localeCompare(b.stones[0] ?? ''),
    );
    return chains.slice(0, 12).map((c) => {
      const coordList =
        c.stones.length > 6 ? `${c.stones.slice(0, 6).join(', ')} +${c.stones.length - 6} more` : c.stones.join(', ');
      const side = c.color === 'B' ? 'Black' : 'White';
      const stoneLabel = c.count === 1 ? '1-stone' : `${c.count}-stone`;
      return `- ${side} ${stoneLabel} group (${coordList}): ${c.status}`;
    });
  }

  private async buildLiveAskBoardContext(
    game: StoredGame,
    session: GoGameSession,
    question: string,
    options?: {
      readonly unassistedMode?: boolean;
      readonly ctx?: RequestAnalysisContext;
      readonly skipAskedMoveEvals?: boolean;
    },
  ): Promise<{
    readonly baseline: KataGoAnalysisResultRaw | null;
    readonly liveRecommendedNextMoves?: readonly AlternativeMove[];
    readonly currentBoardPositionGuide?: string;
    readonly playerAskedMoveEvaluations?: readonly string[];
  }> {
    if (game.phase !== 'playing' || detectAskIntent(game, question) === 'game_review') {
      return { baseline: null };
    }
    const unassistedMode = options?.unassistedMode === true;
    const mover = session.getCurrentTurn();
    const recProfile = resolveEffectiveRecommendationProfile(game.settings);
    const askDeadlineMs = options?.ctx?.deadlineMs ?? Date.now() + 10_000;
    const remainingAskMs = () => Math.max(0, askDeadlineMs - Date.now());
    let baseline: KataGoAnalysisResultRaw | null = null;
    let baselineFetchAttempted = false;
    if (game.settings.engineMode !== 'offline_demo' && this.kataGo && remainingAskMs() >= 500) {
      baselineFetchAttempted = true;
      try {
        baseline = await this.kataGo.analyzePosition(
          session,
          mover,
          game.settings.engineMode,
          recProfile === 'superhuman' ? game.settings.humanSLProfile : recProfile,
          undefined,
          Math.min(6_000, remainingAskMs()),
          recProfile === 'superhuman' ? undefined : { humanSLRootExploreProbWeightless: 0.5 },
        );
      } catch {
        baseline = null;
      }
    }

    const liveRecommendedNextMoves = baseline
      ? this.extractLegalRecommendedMoves(session, mover, baseline, recProfile)
      : undefined;

    const guideLines: string[] = [];
    if (baseline) {
      let bestLead: number | null = null;
      for (const info of baseline.moveInfos ?? []) {
        if (!Number.isFinite(info.scoreLead)) continue;
        const lead = convertBlackScoreLeadToPerspective(info.scoreLead, mover);
        if (bestLead === null || lead > bestLead) bestLead = lead;
      }
      const rootLead =
        typeof baseline.rootInfo?.scoreLead === 'number' && Number.isFinite(baseline.rootInfo.scoreLead)
          ? convertBlackScoreLeadToPerspective(baseline.rootInfo.scoreLead, mover)
          : null;
      const balanceLead = rootLead ?? bestLead;
      if (balanceLead !== null && Number.isFinite(balanceLead)) {
        const abs = Math.abs(balanceLead);
        const side = mover === 'B' ? 'Black' : 'White';
        const opp = mover === 'B' ? 'White' : 'Black';
        const leader = balanceLead > 0 ? side : opp;
        const balDesc =
          abs < 1.5
            ? 'roughly even / close game'
            : abs < 4.0
              ? `${leader} leads slightly`
              : abs < 10.0
                ? `${leader} leads comfortably`
                : `${leader} leads decisively`;
        guideLines.push(`Overall balance (conceptual, do NOT cite raw scores): ${balDesc}`);
      }

      const groupLines = this.summarizeOwnershipGroupSafety(session, baseline.ownership);
      if (groupLines.length > 0) {
        guideLines.push('Group life/safety estimate (existing stones on board):', ...groupLines);
      }

      const asksAboutPass =
        /\b(?:pass(?:ing)?|game\s+over|done\s+scoring|ready\s+to\s+score|end\s+the\s+game|anything\s+left)\b/i.test(
          question,
        );
      const passInfo = (baseline.moveInfos ?? []).find(
        (m) => m.move.trim().toUpperCase() === 'PASS',
      );
      if (passInfo || asksAboutPass) {
        const refLead = bestLead ?? rootLead;
        let passLead: number | null =
          passInfo && Number.isFinite(passInfo.scoreLead)
            ? convertBlackScoreLeadToPerspective(passInfo.scoreLead, mover)
            : null;
        let passOpensScoringWithoutEstimate = false;
        if (passLead === null && asksAboutPass && this.kataGo && game.settings.engineMode !== 'offline_demo') {
          const passSession = GoGameSession.replayFromPrefix(game.rules, game.moves, {
            targetPhase: 'playing',
          });
          const passRes = passSession.playVertex(mover, null);
          if (passRes.ok && passRes.enteredScoring) {
            passOpensScoringWithoutEstimate = true;
          } else if (passRes.ok && remainingAskMs() >= 1_000) {
            try {
              const afterPass = await this.kataGo.analyzePosition(
                passSession,
                oppositeColor(mover),
                game.settings.engineMode,
                game.settings.humanSLProfile,
                40,
                Math.min(4_000, remainingAskMs()),
              );
              if (
                typeof afterPass.rootInfo?.scoreLead === 'number' &&
                Number.isFinite(afterPass.rootInfo.scoreLead)
              ) {
                passLead = convertBlackScoreLeadToPerspective(afterPass.rootInfo.scoreLead, mover);
              }
            } catch {
              passLead = null;
            }
          }
        }
        if (passOpensScoringWithoutEstimate) {
          guideLines.push(
            'Pass check: Opponent already passed, so passing now would end play and open scoring; check whether any meaningful points or unsettled borders remain before accepting.',
          );
        } else if (passLead !== null && refLead !== null) {
          const passDrop = Math.max(0, refLead - passLead);
          if (passDrop < 1.0) {
            guideLines.push('Pass check: Passing is reasonable here (little or no value remains on the board).');
          } else if (passDrop < 3.0) {
            guideLines.push('Pass check: Small endgame points still remain before passing.');
          } else {
            guideLines.push(
              'Pass check: Too early to pass — significant points or unresolved groups still remain on the board.',
            );
          }
        }
      }
    }

    const playerAskedMoveEvaluations = options?.skipAskedMoveEvals
      ? undefined
      : await this.evaluatePlayerAskedMoves(
          game,
          session,
          question,
          baselineFetchAttempted ? { fetched: true, data: baseline } : undefined,
          askDeadlineMs,
          unassistedMode,
        );

    return {
      baseline,
      ...(liveRecommendedNextMoves ? { liveRecommendedNextMoves } : {}),
      ...(guideLines.length > 0 ? { currentBoardPositionGuide: guideLines.join('\n') } : {}),
      ...(playerAskedMoveEvaluations ? { playerAskedMoveEvaluations } : {}),
    };
  }

  private async evaluatePlayerAskedMoves(
    game: StoredGame,
    session: GoGameSession,
    question: string,
    baselineOverride?: { readonly fetched: boolean; readonly data: KataGoAnalysisResultRaw | null },
    askDeadlineMs?: number,
    unassistedMode = false,
  ): Promise<readonly string[] | undefined> {
    if (game.phase !== 'playing' || detectAskIntent(game, question) === 'game_review') {
      return undefined;
    }
    const remainingMs = () =>
      askDeadlineMs === undefined ? Number.POSITIVE_INFINITY : Math.max(0, askDeadlineMs - Date.now());
    const mover = session.getCurrentTurn();
    const candidates: Array<{ readonly coord: string; readonly vertex: BoardVertex }> = [];
    const seen = new Set<string>();
    const coordRe = /\b([A-HJ-T](?:1[0-9]|[1-9]))\b/gi;
    for (const match of question.matchAll(coordRe)) {
      const coord = match[1]?.toUpperCase();
      if (!coord || seen.has(coord)) continue;
      let vertex: BoardVertex | null = null;
      try {
        vertex = gtpToVertex(coord, game.rules.boardSize);
      } catch {
        continue;
      }
      if (!vertex || session.validateVertex(mover, vertex) !== null) continue;
      seen.add(coord);
      candidates.push({ coord, vertex });
      if (candidates.length >= 3) break;
    }
    if (candidates.length === 0) return undefined;

    const latestTurn = game.turns.at(-1);
    const latestTurnMoveNum = latestTurn ? (latestTurn.aiMoveNumber ?? latestTurn.playerMoveNumber) : 0;
    const scoreByCoord = new Map<string, number>();
    let bestScoreLead: number | null = null;
    const seedFromBaseline = (baseline: KataGoAnalysisResultRaw) => {
      for (const info of baseline.moveInfos ?? []) {
        if (!Number.isFinite(info.scoreLead)) continue;
        const key = info.move.trim().toUpperCase();
        const lead = convertBlackScoreLeadToPerspective(info.scoreLead, mover);
        if (!scoreByCoord.has(key)) scoreByCoord.set(key, lead);
        if (bestScoreLead === null || lead > bestScoreLead) {
          bestScoreLead = lead;
        }
      }
      if (
        bestScoreLead === null &&
        typeof baseline.rootInfo?.scoreLead === 'number' &&
        Number.isFinite(baseline.rootInfo.scoreLead)
      ) {
        bestScoreLead = convertBlackScoreLeadToPerspective(baseline.rootInfo.scoreLead, mover);
      }
    };

    if (baselineOverride?.data) {
      seedFromBaseline(baselineOverride.data);
    } else if (
      (!baselineOverride?.fetched || game.settings.engineMode === 'offline_demo' || !this.kataGo) &&
      latestTurn?.recommendedNextMoves &&
      (game.settings.opponentMode === 'human_local' || latestTurn.aiMoveNumber !== null) &&
      game.moves.length === latestTurnMoveNum
    ) {
      for (const rec of latestTurn.recommendedNextMoves) {
        const key = rec.gtpCoord.trim().toUpperCase();
        scoreByCoord.set(key, rec.scoreLead);
        if (bestScoreLead === null || rec.scoreLead > bestScoreLead) {
          bestScoreLead = rec.scoreLead;
        }
      }
    }

    if (game.settings.engineMode !== 'offline_demo' && this.kataGo) {
      if (bestScoreLead === null && !baselineOverride?.fetched && remainingMs() >= 500) {
        try {
          const baseline = await this.kataGo.analyzePosition(
            session,
            mover,
            game.settings.engineMode,
            game.settings.humanSLProfile,
            undefined,
            askDeadlineMs === undefined ? undefined : Math.min(6_000, remainingMs()),
          );
          seedFromBaseline(baseline);
        } catch {
          // Non-fatal: fall through to tactical facts if unrestricted baseline unavailable.
        }
      }
      const stillMissing = candidates.map((c) => c.coord).filter((c) => !scoreByCoord.has(c));
      if (stillMissing.length > 0 && remainingMs() >= 1_000) {
        const probed = await this.kataGo.probeCandidateMoves({
          session,
          mover,
          engineMode: game.settings.engineMode,
          humanSLProfile: game.settings.humanSLProfile,
          candidateMoves: stillMissing,
          maxVisits: 40,
          timeoutMs: askDeadlineMs === undefined ? 6_000 : Math.min(4_000, remainingMs()),
        });
        if (probed) {
          for (const info of probed.moveInfos ?? []) {
            if (!Number.isFinite(info.scoreLead)) continue;
            const key = info.move.trim().toUpperCase();
            scoreByCoord.set(key, convertBlackScoreLeadToPerspective(info.scoreLead, mover));
          }
        }
      }
    }

    const openingCutoff = game.rules.boardSize === 9 ? 10 : game.rules.boardSize === 13 ? 16 : 24;
    const endgameStart = game.rules.boardSize === 9 ? 46 : game.rules.boardSize === 13 ? 90 : 160;
    const lines: string[] = [];
    for (const { coord, vertex } of candidates) {
      const simSession = GoGameSession.replayFromPrefix(game.rules, game.moves, {
        targetPhase: 'playing',
      });
      const signMapBefore = simSession.getSignMap();
      const sim = simSession.playVertex(mover, vertex);
      if (!sim.ok) continue;
      const patterns = detectBoardShapePatterns({
        boardSize: game.rules.boardSize,
        signMapBefore,
        signMapAfter: simSession.getSignMap(),
        gtpCoord: coord,
        color: mover,
        capturedCount: sim.move.capturedCount,
        inMidgame: game.moves.length + 1 > openingCutoff && game.moves.length + 1 < endgameStart,
      });
      const scoreLead = scoreByCoord.get(coord);
      let verdict = 'tactical facts only (engine evaluation unavailable)';
      if (scoreLead !== undefined && bestScoreLead !== null) {
        const drop = Math.max(0, bestScoreLead - scoreLead);
        if (unassistedMode) {
          verdict = formatQualityBand(drop);
        } else if (drop < 0.8) {
          verdict = `strong/sound (~${drop.toFixed(1)} pts behind best)`;
        } else if (drop < 2.0) {
          verdict = `playable / slight inaccuracy (~-${drop.toFixed(1)} pts)`;
        } else if (drop < 4.5) {
          verdict = `mistake (~-${drop.toFixed(1)} pts)`;
        } else {
          verdict = `blunder (~-${drop.toFixed(1)} pts)`;
        }
      }
      const patternSuffix = patterns.length > 0 ? ` | shapes: ${patterns.join(', ')}` : '';
      lines.push(`${coord}: ${verdict} | ${sim.tacticalFacts.summary}${patternSuffix}`);
    }
    return lines.length > 0 ? lines : undefined;
  }

  private buildProjectedAskResult(
    game: StoredGame,
    askTurnId: string,
    storedAiEntry: BanterEntry | undefined,
  ): AiProviderExecutionResult {
    const hidden = storedAiEntry
      ? this.isBanterEntryHiddenBySettings(storedAiEntry, game.settings)
      : false;
    return {
      providerId: storedAiEntry?.providerId ?? game.settings.aiConfig.providerId,
      model: storedAiEntry?.model ?? null,
      output: {
        selectedCandidateId: null,
        mood: storedAiEntry?.mood ?? 'calm',
        message: hidden
          ? '[Ask entry hidden under current Spoiler/Theme settings]'
          : storedAiEntry?.message ?? '',
        coaching: hidden ? null : storedAiEntry?.coaching ?? null,
      },
      fallbackUsed: false,
      fallbackReason: null,
      latencyMs: 0,
    };
  }

  private tryResolveExistingAsk(
    game: StoredGame,
    session: GoGameSession,
    gameId: string,
    askTurnId: string,
    requestId: string,
    question: string,
    unassistedMode: boolean,
    allowedCoords: ReadonlySet<string>,
  ): AskQuestionResponse | null {
    const existingPlayerEntry = game.banterHistory.find(
      (b) => b.turnId === askTurnId && b.speakerRole === 'player',
    );
    if (!existingPlayerEntry) return null;
    if (existingPlayerEntry.message !== question) {
      throw new IdempotencyMismatchError(requestId);
    }
    const existingAiEntry = game.banterHistory.find(
      (b) => b.turnId === askTurnId && b.speakerRole === 'ai',
    );
    const disclosureKey = `${gameId}:${requestId}`;
    const recordedUnassisted = this.askRequestDisclosure.get(disclosureKey);
    if (recordedUnassisted !== undefined && recordedUnassisted !== unassistedMode) {
      throw new IdempotencyMismatchError(requestId);
    }
    if (
      unassistedMode &&
      existingAiEntry &&
      detectUnassistedCoordLeak(existingAiEntry.message, session, allowedCoords).leakedCoords.length > 0
    ) {
      throw new IdempotencyMismatchError(requestId);
    }
    return {
      snapshot: this.buildSnapshot(game),
      result: this.buildProjectedAskResult(game, askTurnId, existingAiEntry),
      idempotentHit: true,
    };
  }

  async askQuestion(
    gameId: string,
    body: AskQuestionRequest,
  ): Promise<AskQuestionResponse> {
    const expectedGameRevision = this.assertNonNegRevision(body.expectedGameRevision);
    if (typeof body.requestId !== 'string' || !body.requestId.trim()) {
      throw new HttpValidationError('requestId must be a non-empty string');
    }
    const requestId = body.requestId.trim();
    if (typeof body.question !== 'string' || !body.question.trim()) {
      throw new HttpValidationError('question must be a non-empty string');
    }
    const question = body.question.trim();
    if (question.length > 1000) {
      throw new HttpValidationError('question exceeds 1000 characters');
    }
    if (body.recommendationsActive !== undefined && typeof body.recommendationsActive !== 'boolean') {
      throw new HttpValidationError('recommendationsActive must be a boolean');
    }

    const game = await this.repo.loadGame(gameId);
    const askTurnId = `ask_${requestId}`;
    const session = GoGameSession.replayFromPrefix(game.rules, game.moves, {
      targetPhase: game.phase,
    });
    const unassistedMode = resolveAskUnassistedMode(game, body.recommendationsActive);
    const allowedUnassistedCoords = unassistedMode
      ? new Set(extractNormalizedBoardCoords(question, game.rules.boardSize))
      : new Set<string>();
    const existingResolved = this.tryResolveExistingAsk(
      game,
      session,
      gameId,
      askTurnId,
      requestId,
      question,
      unassistedMode,
      allowedUnassistedCoords,
    );
    if (existingResolved) return existingResolved;

    if (game.gameRevision !== expectedGameRevision) {
      throw new RevisionConflictError(expectedGameRevision, game.gameRevision);
    }

    const enriched = isEnrichedAnalysisEnabled(game.settings);
    const recProfile = resolveEffectiveRecommendationProfile(game.settings);
    const ctx = createRequestAnalysisContext({
      game,
      session,
      unassistedMode,
      recommendationProfile: recProfile,
      isGpu: typeof this.kataGo?.isGpuBackend === 'function' ? this.kataGo.isGpuBackend() : false,
      loadLatestGame: () => this.repo.loadGame(gameId),
    });

    const isMidGameAsk = game.phase === 'playing' && detectAskIntent(game, question) !== 'game_review';
    let brokerQuery =
      enriched && isMidGameAsk
        ? routeStudyQuestion({ game, session, question, unassistedMode })
        : null;

    const historicalContext = this.intelligenceService
      ? await this.intelligenceService.getPromptContext(game, question, {
          includePrivateNotes: isPrivateHistorySharingAllowed(game.settings.aiConfig.providerId),
        })
      : null;
    const liveAskContext = await this.buildLiveAskBoardContext(game, session, question, {
      unassistedMode,
      ctx,
      skipAskedMoveEvals: Boolean(enriched && brokerQuery),
    });

    if (
      enriched &&
      isMidGameAsk &&
      !brokerQuery &&
      game.settings.aiConfig.providerId !== 'offline_demo' &&
      ctx.remainingMs() >= 2_500 &&
      (/\b(?:why|compare|instead|better|what\s+if|suppose|variation|sequence|line|reply|follow[- ]?up|aim(?:ing)?|plan|move\s*#?\d+|should\s+i)\b/i.test(question) ||
        extractNormalizedBoardCoords(question, game.rules.boardSize).length > 0)
    ) {
      const planned = await this.orchestrator.planBrokerQuery({
        aiConfig: game.settings.aiConfig,
        prompt: buildBrokerPlannerPrompt({ game, session, question, unassistedMode }),
        theme: game.settings.theme,
        spoilerSettings: game.settings.spoilerSettings,
      });
      brokerQuery = validatePlannerQuery({
        rawQuery: planned,
        game,
        session,
        question,
        unassistedMode,
      });
    }

    const brokerEvidence: AnalysisBrokerEvidence[] = [];
    if (enriched && brokerQuery && isMidGameAsk) {
      if (!(await ctx.assertFresh())) {
        const latest = await this.repo.loadGame(gameId);
        const dup = this.tryResolveExistingAsk(
          latest,
          session,
          gameId,
          askTurnId,
          requestId,
          question,
          unassistedMode,
          allowedUnassistedCoords,
        );
        if (dup) return dup;
        throw new RevisionConflictError(expectedGameRevision, latest.gameRevision);
      }
      const ev = await executeBrokerQuery({
        ctx,
        query: brokerQuery,
        baseline: liveAskContext.baseline,
        kataGo: this.kataGo,
      });
      brokerEvidence.push(ev);
    }

    if (isMidGameAsk && !(await ctx.assertFresh())) {
      const latest = await this.repo.loadGame(gameId);
      const dup = this.tryResolveExistingAsk(
        latest,
        session,
        gameId,
        askTurnId,
        requestId,
        question,
        unassistedMode,
        allowedUnassistedCoords,
      );
      if (dup) return dup;
      throw new RevisionConflictError(expectedGameRevision, latest.gameRevision);
    }

    const askConceptualDelta: ConceptualDelta | null =
      enriched && unassistedMode && isMidGameAsk && liveAskContext.baseline
        ? distillConceptualPosition({
            session,
            mover: session.getCurrentTurn(),
            analysis: liveAskContext.baseline,
          })
        : null;

    const rawAnswer = await this.orchestrator.answerQuestion({
      game,
      session,
      question,
      recommendationsActive: body.recommendationsActive,
      historicalContext,
      liveRecommendedNextMoves: liveAskContext.liveRecommendedNextMoves,
      currentBoardPositionGuide: liveAskContext.currentBoardPositionGuide,
      playerAskedMoveEvaluations: liveAskContext.playerAskedMoveEvaluations,
      enrichedAnalysis: enriched,
      conceptualDelta: askConceptualDelta,
      brokerEvidence,
      ...(unassistedMode
        ? {
            unassistedGuard: {
              session,
              allowedCoords: allowedUnassistedCoords,
            },
          }
        : {}),
    });
    const answer: AiProviderExecutionResult = {
      ...rawAnswer,
      output: { ...rawAnswer.output, coaching: null },
    };

    const personaCtx = resolvePersonaPromptContext({
      catalog: this.catalog,
      personaId: game.settings.personaId,
      proceduralPersona: game.settings.proceduralPersona,
      effectiveRank: game.settings.humanSLProfile,
      theme: game.settings.theme,
      spoilerSettings: game.settings.spoilerSettings,
    });
    const aiSpeakerName = this.resolveDisplaySpeakerName(
      personaCtx.persona.id,
      personaCtx.persona.name,
      game.settings.theme,
      game.settings.proceduralPersona,
    );
    const answerCombined = answer.output.message;
    const playerSpeakerName = game.settings.opponentMode === 'human_local'
      ? (session.getCurrentTurn() === 'B' ? 'Black' : 'White')
      : 'Player';
    const aiContainsLore =
      (game.settings.theme === 'xianxia' &&
        game.settings.spoilerSettings.spoilersEnabled &&
        personaCtx.reminiscenceDirective !== null) ||
      containsSpoilerOrLoreTerms(answerCombined, this.catalog);
    const playerContainsLore =
      aiContainsLore || containsSpoilerOrLoreTerms(question, this.catalog);
    const playerQuestionHidden = game.settings.theme === 'classic' && textContainsXianxiaTerms(question);

    const askEvId = this.sseHub.reserveEventId(gameId, game.latestEventId);
    const appendRes = await this.repo.appendAskBanter({
      gameId,
      expectedGameRevision,
      requestId,
      playerSpeakerName,
      playerQuestion: question,
      aiSpeakerName,
      aiMessage: answer.output.message,
      aiMood: answer.output.mood,
      aiCoaching: null,
      containsReminiscenceLore: aiContainsLore,
      playerContainsReminiscenceLore: playerContainsLore,
      theme: game.settings.theme,
      personaId: game.settings.personaId,
      providerId: answer.providerId,
      model: answer.model,
      fallbackUsed: answer.fallbackUsed,
      fallbackReason: answer.fallbackReason,
    });
    const updated = appendRes.game;

    // If a concurrent duplicate Ask already committed first, return canonical winner result without double SSE emission.
    if (!appendRes.committed) {
      const dup = this.tryResolveExistingAsk(
        updated,
        session,
        gameId,
        askTurnId,
        requestId,
        question,
        unassistedMode,
        allowedUnassistedCoords,
      );
      if (dup) return dup;
      const winnerAi = updated.banterHistory.find(
        (b) => b.turnId === askTurnId && b.speakerRole === 'ai',
      );
      return {
        snapshot: this.buildSnapshot(updated),
        result: this.buildProjectedAskResult(updated, askTurnId, winnerAi),
        idempotentHit: true,
      };
    }
    this.askRequestDisclosure.set(`${gameId}:${requestId}`, unassistedMode);

    const canBroadcastLore =
      updated.settings.theme === 'xianxia' && updated.settings.spoilerSettings.spoilersEnabled;
    const hideAskUnderUpdatedSettings =
      aiContainsLore ||
      playerContainsLore ||
      playerQuestionHidden ||
      (updated.settings.theme === 'classic' &&
        (textContainsXianxiaTerms(question) ||
          textContainsXianxiaTerms(answerCombined) ||
          containsSpoilerOrLoreTerms(question, this.catalog) ||
          containsSpoilerOrLoreTerms(answerCombined, this.catalog)));
    const rawSsePayload: Record<string, unknown> = hideAskUnderUpdatedSettings
      ? {
          turnId: askTurnId,
          containsReminiscenceLore: aiContainsLore,
          playerContainsReminiscenceLore: playerContainsLore,
          theme: updated.settings.theme,
          redacted: !canBroadcastLore,
          answer: canBroadcastLore
            ? answer.output
            : {
                selectedCandidateId: null,
                mood: answer.output.mood,
                message: '[Ask entry hidden under current Spoiler/Theme settings]',
                coaching: null,
              },
          fallbackUsed: answer.fallbackUsed,
        }
      : {
          turnId: askTurnId,
          containsReminiscenceLore: false,
          playerContainsReminiscenceLore: false,
          theme: updated.settings.theme,
          question,
          answer: answer.output,
          fallbackUsed: answer.fallbackUsed,
        };

    await this.commitAndPublishEvents(gameId, [
      {
        eventId: askEvId,
        gameRevision: updated.gameRevision,
        type: 'ask_completed',
        payload: rawSsePayload,
      },
    ]);

    const finalLatest = await this.repo.loadGame(gameId);
    this.triggerChatJournalAutoSave(finalLatest, question, askTurnId);
    if (finalLatest.phase === 'finished') {
      void this.intelligenceService
        ?.schedulePostGameDiscussionRefresh(finalLatest.gameId, finalLatest.gameRevision, {
          hasSubstantiveReflection: !isBoilerplateReviewPrompt(question),
        })
        .catch(() => {});
    }
    const storedAnswer = finalLatest.banterHistory.find((entry) => entry.turnId === askTurnId && entry.speakerRole === 'ai');
    return {
      snapshot: this.buildSnapshot(finalLatest),
      result: storedAnswer && this.isBanterEntryHiddenBySettings(storedAnswer, finalLatest.settings)
        ? { ...answer, output: this.buildProjectedAskResult(finalLatest, askTurnId, storedAnswer).output }
        : answer,
      idempotentHit: false,
    };
  }

  async undoTurn(gameId: string, body: UndoTurnRequest): Promise<GameSnapshot> {
    const expectedGameRevision = this.assertNonNegRevision(body.expectedGameRevision);
    const current = await this.repo.loadGame(gameId);
    if (current.gameRevision !== expectedGameRevision) {
      throw new RevisionConflictError(expectedGameRevision, current.gameRevision);
    }

    if (body.targetRevision !== undefined) {
      this.assertNonNegRevision(body.targetRevision, 'targetRevision');
    } else if (body.targetMoveCount !== undefined) {
      this.assertNonNegRevision(body.targetMoveCount, 'targetMoveCount');
    } else {
      throw new HttpValidationError('undo requires targetMoveCount or targetRevision');
    }

    if (this.kataGo && (this.activeEngineGames.get(gameId) ?? 0) > 0) {
      await this.kataGo.invalidateActiveWork();
    }

    const playerColor = current.settings.playerColor ?? 'B';
    // When AI opened first (e.g. handicap >= 2 with human Black), move #1 belongs to AI so undo stops at move 1.
    const minPlayerStartMoveCount =
      current.settings.opponentMode !== 'human_local' &&
      current.rules.initialPlayer !== playerColor &&
      current.moves[0]?.color === current.rules.initialPlayer
        ? 1
        : 0;
    const effectiveTargetMoveCount =
      body.targetMoveCount !== undefined && body.targetMoveCount < minPlayerStartMoveCount
        ? minPlayerStartMoveCount
        : body.targetMoveCount;

    const evId = this.sseHub.reserveEventId(gameId, current.latestEventId);
    let updated: StoredGame;
    if (body.targetRevision !== undefined) {
      updated = await this.repo.undoToRevision({
        gameId,
        expectedGameRevision,
        targetRevision: body.targetRevision,
      });
    } else {
      updated = await this.repo.undoToMoveCount({
        gameId,
        expectedGameRevision,
        targetMoveCount: effectiveTargetMoveCount!,
      });
    }

    await this.commitAndPublishEvents(gameId, [
      {
        eventId: evId,
        gameRevision: updated.gameRevision,
        type: 'game_updated',
        payload: {
          action: 'undo',
          moveCount: updated.moves.length,
          phase: updated.phase,
        },
      },
    ]);
    await this.intelligenceService?.handleGameInvalidation(gameId, 'undo').catch(() => {});
    return this.buildSnapshot(await this.repo.loadGame(gameId));
  }

  async handleScoring(
    gameId: string,
    body: ScoringRequest,
  ): Promise<ScoringResponse> {
    const expectedGameRevision = this.assertNonNegRevision(body.expectedGameRevision);
    const game = await this.repo.loadGame(gameId);

    if (body.action === 'propose') {
      if (game.gameRevision !== expectedGameRevision) {
        throw new RevisionConflictError(expectedGameRevision, game.gameRevision);
      }
      if (game.phase !== 'scoring') {
        throw new InvalidTurnStateError(`Cannot propose dead stones in phase "${game.phase}"`);
      }
      const session = GoGameSession.replayFromPrefix(game.rules, game.moves, {
        targetPhase: game.phase,
      });
      const size = game.rules.boardSize;
      let ownership: readonly number[] = new Array<number>(size * size).fill(0);
      if (game.settings.engineMode !== 'offline_demo' && this.kataGo) {
        try {
          const analysis = await this.kataGo.analyzePosition(
            session,
            session.getCurrentTurn(),
            game.settings.engineMode,
            game.settings.humanSLProfile,
          );
          if (analysis.ownership && analysis.ownership.length === size * size) {
            ownership = analysis.ownership;
          }
        } catch {
          // keep zero ownership
        }
      }
      const proposal = proposeDeadGroupsFromOwnership(
        session.getBoard(),
        ownership,
        game.gameRevision,
      );
      return {
        snapshot: this.buildSnapshot(game),
        proposal,
      };
    }

    if (body.action === 'set_dead') {
      if (game.gameRevision !== expectedGameRevision) {
        throw new RevisionConflictError(expectedGameRevision, game.gameRevision);
      }
      if (game.phase !== 'scoring') {
        throw new InvalidTurnStateError(`Cannot set dead stones in phase "${game.phase}"`);
      }
      if (body.deadCoords !== undefined && !Array.isArray(body.deadCoords)) {
        throw new HttpValidationError('deadCoords must be an array of GTP coordinate strings');
      }
      if (body.deadVertices !== undefined && !Array.isArray(body.deadVertices)) {
        throw new HttpValidationError('deadVertices must be an array of [x, y] coordinates');
      }

      const session = GoGameSession.replayFromPrefix(game.rules, game.moves, {
        targetPhase: game.phase,
      });
      const board = session.getBoard();
      const vertexMap = new Map<string, BoardVertex>();

      if (body.deadCoords) {
        for (const coord of body.deadCoords) {
          if (typeof coord !== 'string') {
            throw new HttpValidationError('Each deadCoords element must be a string');
          }
          let v: BoardVertex | null;
          try {
            v = gtpToVertex(coord, game.rules.boardSize);
          } catch (err) {
            throw new HttpValidationError(
              err instanceof Error ? err.message : `Invalid coord "${coord}"`,
            );
          }
          if (v === null) {
            throw new HttpValidationError('Dead stone coordinate cannot be PASS');
          }
          const sign = board.get([v[0], v[1]]);
          if (sign !== 1 && sign !== -1) {
            throw new HttpValidationError(`No stone at ${coord} to mark dead`);
          }
          vertexMap.set(`${v[0]},${v[1]}`, [v[0], v[1]]);
        }
      }
      if (body.deadVertices) {
        for (const rawV of body.deadVertices) {
          if (!Array.isArray(rawV) || rawV.length !== 2) {
            throw new HttpValidationError('Each deadVertex must be [x, y]');
          }
          let v: BoardVertex;
          try {
            v = assertVertexInBounds([rawV[0], rawV[1]], game.rules.boardSize);
          } catch (err) {
            throw new HttpValidationError(
              err instanceof Error ? err.message : 'Dead vertex out of bounds',
            );
          }
          const sign = board.get([v[0], v[1]]);
          if (sign !== 1 && sign !== -1) {
            throw new HttpValidationError(`Empty vertex [${v[0]}, ${v[1]}] cannot be marked dead`);
          }
          vertexMap.set(`${v[0]},${v[1]}`, v);
        }
      }

      // Enforce whole connected-chain selection so territory counts never remove half a group.
      for (const v of vertexMap.values()) {
        const chain = board.getChain([v[0], v[1]]);
        for (const [cx, cy] of chain) {
          if (!vertexMap.has(`${cx},${cy}`)) {
            throw new HttpValidationError(
              `Dead stone selection at ${vertexToGtp(v, game.rules.boardSize)} must include its entire connected group`,
            );
          }
        }
      }

      const vertices = Array.from(vertexMap.values());
      const evId = this.sseHub.reserveEventId(gameId, game.latestEventId);
      const updated = await this.repo.updateScoring({
        gameId,
        expectedGameRevision,
        action: 'set_dead_stones',
        deadStoneVertices: vertices,
      });
      await this.commitAndPublishEvents(gameId, [
        {
          eventId: evId,
          gameRevision: updated.gameRevision,
          type: 'game_updated',
          payload: {
            action: 'set_dead',
            deadStoneVertices: updated.deadStoneVertices,
          },
        },
      ]);
      return { snapshot: this.buildSnapshot(await this.repo.loadGame(gameId)) };
    }

    if (body.action === 'dispute') {
      if (game.gameRevision !== expectedGameRevision) {
        throw new RevisionConflictError(expectedGameRevision, game.gameRevision);
      }
      const evId = this.sseHub.reserveEventId(gameId, game.latestEventId);
      const updated = await this.repo.updateScoring({
        gameId,
        expectedGameRevision,
        action: 'dispute',
      });
      await this.commitAndPublishEvents(gameId, [
        {
          eventId: evId,
          gameRevision: updated.gameRevision,
          type: 'game_updated',
          payload: {
            action: 'dispute',
            phase: updated.phase,
          },
        },
      ]);
      return { snapshot: this.buildSnapshot(await this.repo.loadGame(gameId)) };
    }

    if (body.action === 'finalize') {
      if (game.gameRevision !== expectedGameRevision) {
        throw new RevisionConflictError(expectedGameRevision, game.gameRevision);
      }
      if (game.phase !== 'scoring') {
        throw new InvalidTurnStateError(`Cannot finalize scoring in phase "${game.phase}"`);
      }
      const session = GoGameSession.replayFromPrefix(game.rules, game.moves, {
        targetPhase: game.phase,
      });
      const proposal: DeadGroupProposal = {
        gameRevision: game.gameRevision,
        deadVertices: game.deadStoneVertices,
        uncertainGroupCount: 0,
      };
      const finalScore = confirmAndScoreDeadProposal(
        session.getBoard(),
        proposal,
        game.gameRevision,
        game.rules,
      );
      const evId = this.sseHub.reserveEventId(gameId, game.latestEventId);
      const updated = await this.repo.updateScoring({
        gameId,
        expectedGameRevision,
        action: 'finalize',
        deadStoneVertices: game.deadStoneVertices,
        finalScore,
      });
      await this.commitAndPublishEvents(gameId, [
        {
          eventId: evId,
          gameRevision: updated.gameRevision,
          type: 'game_updated',
          payload: {
            action: 'finalize',
            phase: updated.phase,
            finalScore: updated.finalScore,
          },
        },
      ]);
      this.backupService?.scheduleBackup('game_completed');
      void this.intelligenceService
        ?.enqueuePostGameReview(updated.gameId, updated.gameRevision, 'game_finalized')
        .catch(() => {});
      return { snapshot: this.buildSnapshot(await this.repo.loadGame(gameId)) };
    }

    throw new HttpValidationError('Invalid scoring action');
  }

  async updateSettings(gameId: string, body: UpdateSettingsRequest): Promise<GameSnapshot> {
    const expectedGameRevision = this.assertNonNegRevision(body.expectedGameRevision);
    const current = await this.repo.loadGame(gameId);
    if (current.gameRevision !== expectedGameRevision) {
      throw new RevisionConflictError(expectedGameRevision, current.gameRevision);
    }

    const proceduralPersona = body.proceduralPersona !== undefined
      ? canonicalProceduralPersona(body.proceduralPersona)
      : body.personaId !== undefined && body.personaId !== current.settings.proceduralPersona?.id
        ? null
        : current.settings.proceduralPersona;
    const curatedId = body.personaId ?? (current.settings.proceduralPersona ? undefined : current.settings.personaId);
    const persona = proceduralPersona ?? (curatedId
      ? getPersonaById(this.catalog, curatedId)
      : getDefaultMentor(this.catalog));
    if (!persona) throw new HttpValidationError(`Unknown personaId "${curatedId}"`);
    let nextOverride = current.settings.explicitRankOverride;

    if (body.explicitRankOverride !== undefined) {
      if (
        body.explicitRankOverride !== null &&
        !HUMAN_SL_PROFILES.includes(body.explicitRankOverride)
      ) {
        throw new HttpValidationError(`Invalid explicitRankOverride "${body.explicitRankOverride}"`);
      }
      nextOverride = body.explicitRankOverride;
    } else if (body.humanSLProfile !== undefined) {
      if (!HUMAN_SL_PROFILES.includes(body.humanSLProfile)) {
        throw new HttpValidationError(`Invalid humanSLProfile "${body.humanSLProfile}"`);
      }
      nextOverride = body.humanSLProfile;
    }

    const presetChanged = body.rulesetPreset !== undefined &&
      body.rulesetPreset !== (current.rules.rulesetPreset ?? 'chinese');
    let rules: StoredGame['rules'] | undefined;
    if (presetChanged) {
      if (current.moves.length > 0 || current.phase !== 'playing') {
        throw new HttpValidationError('Ruleset can only be changed before the first move');
      }
      try {
        const oldDefaults = createRulesConfig({
          boardSize: current.rules.boardSize,
          handicap: current.rules.handicap,
          rulesetPreset: current.rules.rulesetPreset,
        });
        rules = createRulesConfig({
          boardSize: current.rules.boardSize,
          handicap: current.rules.handicap,
          initialStones: current.rules.initialStones,
          initialPlayer: current.rules.initialPlayer,
          rulesetPreset: body.rulesetPreset,
          komi: current.rules.komi === oldDefaults.komi ? undefined : current.rules.komi,
        });
      } catch (error) {
        throw new HttpValidationError(error instanceof Error ? error.message : 'Invalid rules config');
      }
    }

    const patch: Partial<StoredGame['settings']> = {
      personaId: persona.id,
      humanSLProfile: body.personaId !== undefined || body.proceduralPersona !== undefined ||
        body.explicitRankOverride !== undefined || body.humanSLProfile !== undefined
        ? nextOverride ?? persona.humanSLProfile
        : current.settings.humanSLProfile,
      explicitRankOverride: nextOverride,
      ...(proceduralPersona !== undefined ? { proceduralPersona } : {}),
      ...(rules ? { rulesetPreset: rules.rulesetPreset } : {}),
    };

    if (body.engineMode !== undefined) {
      if (!VALID_ENGINE_MODES.includes(body.engineMode)) {
        throw new HttpValidationError(`Invalid engineMode "${String(body.engineMode)}"`);
      }
      (patch as { engineMode?: EngineMode }).engineMode = body.engineMode;
    }
    if (body.theme !== undefined) {
      if (!VALID_THEMES.includes(body.theme)) {
        throw new HttpValidationError(`Invalid theme "${String(body.theme)}"`);
      }
      (patch as { theme?: ThemeMode }).theme = body.theme;
    }
    if (body.spoilerSettings !== undefined) {
      if (
        typeof body.spoilerSettings !== 'object' ||
        body.spoilerSettings === null ||
        typeof body.spoilerSettings.spoilersEnabled !== 'boolean'
      ) {
        throw new HttpValidationError('spoilerSettings.spoilersEnabled must be boolean');
      }
      (patch as { spoilerSettings?: SpoilerSettings }).spoilerSettings = {
        spoilersEnabled: body.spoilerSettings.spoilersEnabled,
      };
    }
    if (body.coachingFrequency !== undefined) {
      if (!VALID_COACHING_FREQ.includes(body.coachingFrequency)) {
        throw new HttpValidationError(`Invalid coachingFrequency "${String(body.coachingFrequency)}"`);
      }
      (patch as { coachingFrequency?: CoachingFrequency }).coachingFrequency = body.coachingFrequency;
    }
    if (body.remarkStyle !== undefined) {
      if (!VALID_REMARK_STYLES.includes(body.remarkStyle)) {
        throw new HttpValidationError(`Invalid remarkStyle "${String(body.remarkStyle)}"`);
      }
      (patch as { remarkStyle?: RemarkStyle }).remarkStyle = body.remarkStyle;
    }
    if (body.recommendationCount !== undefined) {
      (patch as { recommendationCount?: number }).recommendationCount = assertRecommendationCount(
        body.recommendationCount,
      );
    }
    if (body.recommendationProfile !== undefined) {
      (patch as { recommendationProfile?: RecommendationProfile }).recommendationProfile =
        assertRecommendationProfile(body.recommendationProfile);
    }
    if (body.enrichedAnalysis !== undefined) {
      if (typeof body.enrichedAnalysis !== 'boolean') {
        throw new HttpValidationError('enrichedAnalysis must be a boolean');
      }
      (patch as { enrichedAnalysis?: boolean }).enrichedAnalysis = body.enrichedAnalysis;
    }
    if (body.aiConfig !== undefined) {
      if (
        typeof body.aiConfig !== 'object' ||
        body.aiConfig === null ||
        typeof body.aiConfig.providerId !== 'string' ||
        !body.aiConfig.providerId.trim()
      ) {
        throw new HttpValidationError('aiConfig.providerId must be a non-empty string');
      }
      (patch as { aiConfig?: AiProviderConfig }).aiConfig = {
        providerId: body.aiConfig.providerId.trim(),
        model: body.aiConfig.model ?? null,
        thinkingLevel: body.aiConfig.thinkingLevel ?? null,
      };
    }

    const nextEngineMode = patch.engineMode ?? current.settings.engineMode;
    const prevRecProfile = resolveEffectiveRecommendationProfile(current.settings);
    const nextRecProfile = patch.recommendationProfile ?? prevRecProfile;
    const recProfileChanged =
      body.recommendationProfile !== undefined && nextRecProfile !== prevRecProfile;
    const engineModeChanged =
      body.engineMode !== undefined && nextEngineMode !== current.settings.engineMode;
    const lastTurn = current.turns.at(-1);
    const canUpdateLastRecs = Boolean(
      (recProfileChanged || engineModeChanged) &&
        current.phase === 'playing' &&
        lastTurn &&
        (lastTurn.phase === 'complete' || lastTurn.phase === 'narration_pending'),
    );
    let latestTurnRecommendedNextMoves: readonly AlternativeMove[] | null | undefined;
    if (canUpdateLastRecs) {
      if (!this.kataGo || nextEngineMode === 'offline_demo') {
        latestTurnRecommendedNextMoves = null;
      } else {
        const count = (this.activeEngineGames.get(gameId) ?? 0) + 1;
        this.activeEngineGames.set(gameId, count);
        try {
          const session = GoGameSession.replayFromPrefix(current.rules, current.moves, {
            targetPhase: 'playing',
          });
          const mover = session.getCurrentTurn();
          const analysis = await this.kataGo.analyzePosition(
            session,
            mover,
            nextEngineMode,
            nextRecProfile === 'superhuman'
              ? (patch.humanSLProfile ?? current.settings.humanSLProfile)
              : nextRecProfile,
            undefined,
            undefined,
            nextRecProfile === 'superhuman' ? undefined : { humanSLRootExploreProbWeightless: 0.5 },
          );
          latestTurnRecommendedNextMoves =
            this.extractLegalRecommendedMoves(session, mover, analysis, nextRecProfile) ?? null;
        } catch {
          // Clear incompatible recommendations rather than publishing new settings with stale hints.
          latestTurnRecommendedNextMoves = null;
        } finally {
          const remaining = (this.activeEngineGames.get(gameId) ?? 1) - 1;
          if (remaining <= 0) this.activeEngineGames.delete(gameId);
          else this.activeEngineGames.set(gameId, remaining);
        }
      }
    }

    const evId = this.sseHub.reserveEventId(gameId, current.latestEventId);
    const updated = await this.repo.updateSettings({
      gameId,
      expectedGameRevision,
      patch,
      rules,
      ...(latestTurnRecommendedNextMoves !== undefined
        ? { latestTurnRecommendedNextMoves }
        : {}),
    });
    await this.commitAndPublishEvents(gameId, [
      {
        eventId: evId,
        gameRevision: updated.gameRevision,
        type: 'game_updated',
        payload: {
          action: 'settings',
          settings: this.projectSettings(updated.settings),
        },
      },
    ]);
    return this.buildSnapshot(await this.repo.loadGame(gameId));
  }
}
