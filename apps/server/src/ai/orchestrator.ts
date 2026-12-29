import { isDeepStrictEqual } from 'node:util';
import {
  DEFAULT_SPOILER_SETTINGS,
  type AiModelOption,
  type AiProviderConfig,
  type AiProviderId,
  type AlternativeMove,
  type AnalysisBrokerEvidence,
  type AnalysisBrokerQuery,
  type CandidateMove,
  type ConceptualDelta,
  type CuratedRosterCatalog,
  type SpoilerSettings,
  type StoredGame,
  type ThemeMode,
  type TurnAssessment,
} from '@dao-of-go/shared';
import type { GoGameSession } from '@dao-of-go/go-core';
import {
  buildSafeConceptualFallbackMessage,
  detectUnassistedCoordLeak,
} from './conceptual-distiller.js';
import { detectOutputLeakage } from './fellow-daoists-bridge.js';
import { BUILTIN_CLI_HARNESSES, HarnessRegistry } from './isolation-probe.js';
import { discoverAllProviderModels } from './model-discovery.js';
import { buildTurnOutputSchema, findDuplicateJsonKey, validateAiOutput } from './output-validator.js';
import { buildMaxContextPrompt, detectAskIntent, estimateTokens } from './prompt-builder.js';
import { AnthropicRestProvider, OpenAiCompatibleRestProvider } from './providers/byok-rest-provider.js';
import { CliHarnessAiProvider } from './providers/cli-provider.js';
import { OfflineDemoAiProvider } from './providers/offline-demo-provider.js';
import { OllamaAiProvider } from './providers/ollama-provider.js';
import type {
  AiProvider,
  AiProviderExecutionResult,
  AiProviderRequest,
  AiProviderStatus,
  AiValidatedOutput,
  CliHarnessDescriptor,
  HarnessProbeResult,
} from './types.js';

export class AiShortlistPreconditionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiShortlistPreconditionError';
  }
}

function sanitizeFallbackReason(err: unknown): string {
  if (!(err instanceof Error)) {
    return 'Provider execution failed';
  }
  const msg = err.message.replace(/[\r\n]+/g, ' ').trim();
  if (msg.length <= 160) return msg;
  return `${msg.slice(0, 157)}...`;
}

function validateJsonAgainstSimpleSchema(
  value: unknown,
  schema: Record<string, unknown>,
  path = 'root',
): string | null {
  const rawType = schema.type;
  const allowedTypes: readonly string[] = Array.isArray(rawType)
    ? rawType.filter((t): t is string => typeof t === 'string')
    : typeof rawType === 'string'
      ? [rawType]
      : [];

  if (value === null) {
    if (allowedTypes.length === 0 || allowedTypes.includes('null')) {
      if (Array.isArray(schema.enum) && !schema.enum.some((m) => isDeepStrictEqual(m, null))) {
        return `${path} must be one of ${JSON.stringify(schema.enum)}`;
      }
      return null;
    }
    return `${path} must be ${allowedTypes.join(' | ')}`;
  }

  let matchedType: string | null = null;
  if (allowedTypes.length > 0) {
    for (const t of allowedTypes) {
      if (t === 'object' && typeof value === 'object' && !Array.isArray(value)) matchedType = t;
      else if (t === 'array' && Array.isArray(value)) matchedType = t;
      else if (t === 'string' && typeof value === 'string') matchedType = t;
      else if (t === 'integer' && typeof value === 'number' && Number.isInteger(value)) matchedType = t;
      else if (t === 'number' && typeof value === 'number' && Number.isFinite(value)) matchedType = t;
      else if (t === 'boolean' && typeof value === 'boolean') matchedType = t;
    }
    if (!matchedType) {
      return `${path} must be ${allowedTypes.join(' | ')}`;
    }
  } else if (Array.isArray(value)) {
    matchedType = 'array';
  } else if (typeof value === 'object') {
    matchedType = 'object';
  } else if (typeof value === 'string') {
    matchedType = 'string';
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    matchedType = 'number';
  } else if (typeof value === 'boolean') {
    matchedType = 'boolean';
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((m) => isDeepStrictEqual(m, value))) {
    return `${path} must be one of ${JSON.stringify(schema.enum)}`;
  }

  if (matchedType === 'object') {
    const obj = value as Record<string, unknown>;
    const props =
      schema.properties && typeof schema.properties === 'object'
        ? (schema.properties as Record<string, Record<string, unknown>>)
        : {};
    if (Array.isArray(schema.required)) {
      for (const reqKey of schema.required) {
        if (typeof reqKey === 'string' && !Object.hasOwn(obj, reqKey)) {
          return `${path} missing required field "${reqKey}"`;
        }
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(obj)) {
        if (!Object.hasOwn(props, key)) {
          return `${path} has unexpected field "${key}"`;
        }
      }
    }
    for (const [key, propSchema] of Object.entries(props)) {
      if (Object.hasOwn(obj, key) && propSchema) {
        const err = validateJsonAgainstSimpleSchema(obj[key], propSchema, `${path}.${key}`);
        if (err) return err;
      }
    }
  } else if (matchedType === 'array') {
    const arr = value as unknown[];
    if (typeof schema.minItems === 'number' && arr.length < schema.minItems) {
      return `${path} shorter than minItems ${schema.minItems}`;
    }
    if (typeof schema.maxItems === 'number' && arr.length > schema.maxItems) {
      return `${path} exceeds maxItems ${schema.maxItems}`;
    }
    if (schema.items && typeof schema.items === 'object') {
      const itemSchema = schema.items as Record<string, unknown>;
      for (let i = 0; i < arr.length; i += 1) {
        const err = validateJsonAgainstSimpleSchema(arr[i], itemSchema, `${path}[${i}]`);
        if (err) return err;
      }
    }
  } else if (matchedType === 'string') {
    const str = value as string;
    if (typeof schema.minLength === 'number' && str.length < schema.minLength) {
      return `${path} shorter than minLength ${schema.minLength}`;
    }
    if (typeof schema.maxLength === 'number' && str.length > schema.maxLength) {
      return `${path} exceeds maxLength ${schema.maxLength}`;
    }
  } else if (matchedType === 'number' || matchedType === 'integer') {
    const num = value as number;
    if (typeof schema.minimum === 'number' && num < schema.minimum) {
      return `${path} below minimum ${schema.minimum}`;
    }
    if (typeof schema.maximum === 'number' && num > schema.maximum) {
      return `${path} above maximum ${schema.maximum}`;
    }
  }
  return null;
}

export interface UnassistedOutputGuard {
  readonly session: GoGameSession;
  readonly allowedCoords?: ReadonlySet<string>;
}

export type StructuredJsonOutcome<T> =
  | {
      readonly ok: true;
      readonly providerId: AiProviderId;
      readonly model: string | null;
      readonly data: T;
      readonly rawText: string;
      readonly latencyMs: number;
    }
  | {
      readonly ok: false;
      readonly providerId: AiProviderId;
      readonly model: string | null;
      readonly reason: string;
      readonly latencyMs: number;
    };

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  return match?.[1]?.trim() ?? trimmed;
}

export interface AiOrchestratorOptions {
  readonly catalog: CuratedRosterCatalog;
  readonly harnessRegistry?: HarnessRegistry;
  readonly customProviders?: readonly AiProvider[];
  readonly contextWindowOverride?: number;
}

export class AiOrchestrator {
  readonly catalog: CuratedRosterCatalog;
  readonly registry: HarnessRegistry;
  private readonly providers = new Map<AiProviderId, AiProvider>();
  private readonly discoveredModels = new Map<AiProviderId, readonly AiModelOption[]>();
  private readonly demoProvider: OfflineDemoAiProvider;
  private readonly contextWindowOverride?: number;

  constructor(options: AiOrchestratorOptions) {
    this.catalog = options.catalog;
    this.registry = options.harnessRegistry ?? new HarnessRegistry(BUILTIN_CLI_HARNESSES);
    this.contextWindowOverride = options.contextWindowOverride;
    this.demoProvider = new OfflineDemoAiProvider(options.catalog);

    this.providers.set('offline_demo', this.demoProvider);
    for (const desc of this.registry.listDescriptors()) {
      this.providers.set(
        desc.id,
        new CliHarnessAiProvider(desc.id, this.registry, () => this.discoveredModels.get(desc.id)),
      );
    }
    this.providers.set('ollama', new OllamaAiProvider());
    this.providers.set('openai_api', new OpenAiCompatibleRestProvider());
    this.providers.set('anthropic_api', new AnthropicRestProvider());

    for (const custom of options.customProviders ?? []) {
      this.providers.set(custom.providerId, custom);
    }
  }

  registerHarness(descriptor: CliHarnessDescriptor): void {
    this.registry.register(descriptor);
    this.providers.set(
      descriptor.id,
      new CliHarnessAiProvider(
        descriptor.id,
        this.registry,
        () => this.discoveredModels.get(descriptor.id),
      ),
    );
  }

  registerProvider(provider: AiProvider): void {
    this.providers.set(provider.providerId, provider);
  }

  async refreshAvailableModels(): Promise<void> {
    const discovered = await discoverAllProviderModels(Array.from(this.providers.keys()));
    for (const [id, models] of discovered.entries()) {
      this.discoveredModels.set(id, models);
    }
  }

  async probeHarnesses(): Promise<readonly HarnessProbeResult[]> {
    const [probes] = await Promise.all([
      this.registry.probeAll(),
      this.refreshAvailableModels(),
    ]);
    return probes;
  }

  listProviderStatuses(): readonly AiProviderStatus[] {
    return Array.from(this.providers.values()).map((p) => {
      const status = p.getStatus();
      const models = this.discoveredModels.get(status.providerId);
      return models ? { ...status, availableModels: models } : status;
    });
  }

  private resolveContextWindowTokens(
    providerId: AiProviderId,
    model: string | null,
    provider?: AiProvider,
  ): number {
    if (this.contextWindowOverride) return this.contextWindowOverride;
    if (provider?.getContextWindowTokens) {
      return provider.getContextWindowTokens(model);
    }
    const desc = this.registry.getDescriptor(providerId);
    return desc?.contextWindowTokens ?? 128_000;
  }

  private validateProviderOutput(
    request: AiProviderRequest,
    rawOut: AiValidatedOutput,
  ): AiValidatedOutput {
    const schemaCheck = validateAiOutput(JSON.stringify(rawOut), {
      mode: request.kind,
      expectedGameRevision: request.expectedGameRevision,
      candidateShortlist: request.kind === 'turn' ? request.candidateShortlist : [],
      remarkStyle: request.kind === 'ask' ? 'standard' : (request.game.settings.remarkStyle ?? 'standard'),
    });
    if (!schemaCheck.ok) {
      throw new Error(`Provider output failed structural validation (${schemaCheck.reason})`);
    }
    const combined = `${schemaCheck.value.message}\n${schemaCheck.value.coaching ?? ''}`;
    const leak = detectOutputLeakage(
      combined,
      this.catalog,
      request.game.settings.spoilerSettings,
      request.game.settings.theme,
    );
    if (leak) {
      throw new Error(`Runtime output guard triggered: ${leak}`);
    }
    return schemaCheck.value;
  }

  private checkUnassistedLeak(
    request: AiProviderRequest,
    out: AiValidatedOutput,
    guard: UnassistedOutputGuard | undefined,
  ): readonly string[] {
    if (!guard) return [];
    const allowed = new Set<string>(
      Array.from(guard.allowedCoords ?? [], (c) => c.trim().toUpperCase()),
    );
    if (request.kind === 'turn' && out.selectedCandidateId) {
      const chosen = request.candidateShortlist.find(
        (c) => c.candidateId === out.selectedCandidateId,
      );
      if (chosen) allowed.add(chosen.gtpCoord.trim().toUpperCase());
    }
    const text = `${out.message}\n${out.coaching ?? ''}`;
    return detectUnassistedCoordLeak(text, guard.session, allowed).leakedCoords;
  }

  private async runWithSafetyAndFallback(input: {
    readonly makeRequest: (prompt: string) => AiProviderRequest;
    readonly buildPrompt: (contextWindowTokens: number) => string;
    readonly game: StoredGame;
    readonly fallbackOnProviderError: boolean;
    readonly unassistedGuard?: UnassistedOutputGuard;
    readonly conceptualDelta?: ConceptualDelta | null;
  }): Promise<AiProviderExecutionResult> {
    const started = Date.now();
    const { game } = input;
    const providerId = game.settings.aiConfig.providerId;
    const provider = this.providers.get(providerId);

    const buildLeakSafeOutput = (
      request: AiProviderRequest,
      priorOut?: AiValidatedOutput | null,
    ): AiValidatedOutput => ({
      selectedCandidateId:
        request.kind === 'turn'
          ? (priorOut?.selectedCandidateId ?? request.candidateShortlist[0]?.candidateId ?? null)
          : null,
      mood: priorOut?.mood ?? 'calm',
      message: buildSafeConceptualFallbackMessage({
        theme: game.settings.theme,
        delta: input.conceptualDelta,
      }),
      coaching: null,
    });

    const runFallback = async (fallbackReason: string): Promise<AiProviderExecutionResult> => {
      const demoWindow = this.resolveContextWindowTokens('offline_demo', null, this.demoProvider);
      let demoPrompt = '';
      try {
        demoPrompt = input.buildPrompt(demoWindow);
      } catch {
        demoPrompt = '';
      }
      const demoRequest = input.makeRequest(demoPrompt);
      const demoOut = this.validateProviderOutput(
        demoRequest,
        await this.demoProvider.execute(demoRequest),
      );
      const demoLeaks = this.checkUnassistedLeak(demoRequest, demoOut, input.unassistedGuard);
      const finalDemoOut = demoLeaks.length > 0 ? buildLeakSafeOutput(demoRequest, demoOut) : demoOut;
      return {
        providerId: 'offline_demo',
        model: 'scripted-demo-v1',
        output: finalDemoOut,
        fallbackUsed: true,
        fallbackReason:
          demoLeaks.length > 0
            ? `${fallbackReason}; unassisted coordinate guard applied`
            : fallbackReason,
        latencyMs: Date.now() - started,
      };
    };

    if (!provider) {
      if (!input.fallbackOnProviderError) {
        throw new Error(`Unknown AI provider "${providerId}"`);
      }
      return runFallback(`Unknown provider "${providerId}"`);
    }

    try {
      const windowTokens = this.resolveContextWindowTokens(
        providerId,
        game.settings.aiConfig.model,
        provider,
      );
      const prompt = input.buildPrompt(windowTokens);
      const request = input.makeRequest(prompt);
      const rawOut = await provider.execute(request);
      let cleanOut = this.validateProviderOutput(request, rawOut);
      let leakedCoords = this.checkUnassistedLeak(request, cleanOut, input.unassistedGuard);
      if (leakedCoords.length > 0 && providerId !== 'offline_demo') {
        const retryPrompt = `${prompt}\n\nCRITICAL CORRECTION: Your previous draft accidentally named empty unplayed board intersection(s). Rewrite naturally using ONLY occupied stones on the board and general regions (corners, sides, center). Do NOT name any empty intersections or suggest exact coordinates.`;
        try {
          const retryRequest = input.makeRequest(retryPrompt);
          const retryRaw = await provider.execute(retryRequest);
          const retryClean = this.validateProviderOutput(retryRequest, retryRaw);
          const retryLeaks = this.checkUnassistedLeak(retryRequest, retryClean, input.unassistedGuard);
          if (retryLeaks.length === 0) {
            cleanOut = retryClean;
            leakedCoords = [];
          } else {
            cleanOut = retryClean;
            leakedCoords = retryLeaks;
          }
        } catch {
          // Fall through to safe conceptual fallback below.
        }
      }
      if (leakedCoords.length > 0) {
        return {
          providerId,
          model: game.settings.aiConfig.model ?? provider.getStatus().defaultModel,
          output: buildLeakSafeOutput(request, cleanOut),
          fallbackUsed: true,
          fallbackReason: 'Unassisted coordinate leak guard',
          latencyMs: Date.now() - started,
        };
      }
      return {
        providerId,
        model: game.settings.aiConfig.model ?? provider.getStatus().defaultModel,
        output: cleanOut,
        fallbackUsed: false,
        fallbackReason: null,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      if (!input.fallbackOnProviderError || providerId === 'offline_demo') {
        throw err;
      }
      const reason = sanitizeFallbackReason(err);
      console.warn(`[dao-of-go] AI provider "${providerId}" fell back to offline_demo: ${reason}`);
      return runFallback(reason);
    }
  }

  async narrateTurn(input: {
    readonly game: StoredGame;
    readonly session: GoGameSession;
    readonly candidateShortlist: readonly CandidateMove[];
    readonly latestPlayerAssessment: TurnAssessment | null;
    readonly latestCapturedCount: number;
    readonly playerMessage: string | null;
    readonly recommendationsActive?: boolean;
    readonly historicalContext?: string | null;
    readonly replyAlreadyCommitted?: boolean;
    readonly enrichedAnalysis?: boolean;
    readonly conceptualDelta?: ConceptualDelta | null;
    readonly latestMoveBreakdown?: string | null;
    readonly unassistedGuard?: UnassistedOutputGuard;
    readonly fallbackOnProviderError?: boolean;
  }): Promise<AiProviderExecutionResult> {
    if (input.candidateShortlist.length === 0) {
      throw new AiShortlistPreconditionError(
        'Candidate shortlist must not be empty for turn narration',
      );
    }
    for (const candidate of input.candidateShortlist) {
      if (candidate.gameRevision !== input.game.gameRevision) {
        throw new AiShortlistPreconditionError(
          `Candidate ${candidate.candidateId} has stale gameRevision=${candidate.gameRevision} (expected ${input.game.gameRevision})`,
        );
      }
    }

    const allowedIds = input.candidateShortlist.map((c) => c.candidateId);
    const schema = buildTurnOutputSchema({
      allowedCandidateIds: allowedIds,
      mode: 'turn',
      remarkStyle: input.game.settings.remarkStyle ?? 'standard',
    });

    return this.runWithSafetyAndFallback({
      game: input.game,
      fallbackOnProviderError: input.fallbackOnProviderError ?? true,
      unassistedGuard: input.unassistedGuard,
      conceptualDelta: input.conceptualDelta,
      buildPrompt: (contextWindowTokens) =>
        buildMaxContextPrompt({
          game: input.game,
          session: input.session,
          catalog: this.catalog,
          mode: 'turn',
          candidateShortlist: input.candidateShortlist,
          latestPlayerAssessment: input.latestPlayerAssessment,
          latestCapturedCount: input.latestCapturedCount,
          playerQuestion: input.playerMessage,
          recommendationsActive: input.recommendationsActive,
          historicalContext: input.historicalContext,
          replyAlreadyCommitted: input.replyAlreadyCommitted,
          enrichedAnalysis: input.enrichedAnalysis,
          conceptualDelta: input.conceptualDelta,
          latestMoveBreakdown: input.latestMoveBreakdown,
          contextWindowTokens,
        }).prompt,
      makeRequest: (prompt) => ({
        kind: 'turn',
        game: input.game,
        prompt,
        candidateShortlist: input.candidateShortlist,
        latestPlayerAssessment: input.latestPlayerAssessment,
        latestCapturedCount: input.latestCapturedCount,
        expectedGameRevision: input.game.gameRevision,
        aiConfig: input.game.settings.aiConfig,
        outputSchema: schema,
        ...(input.recommendationsActive !== undefined ? { recommendationsActive: input.recommendationsActive } : {}),
      }),
    });
  }

  async narrateCommentTurn(input: {
    readonly game: StoredGame;
    readonly session: GoGameSession;
    readonly latestPlayerAssessment: TurnAssessment | null;
    readonly latestCapturedCount: number;
    readonly playerMessage: string | null;
    readonly recommendationsActive?: boolean;
    readonly historicalContext?: string | null;
    readonly enrichedAnalysis?: boolean;
    readonly conceptualDelta?: ConceptualDelta | null;
    readonly latestMoveBreakdown?: string | null;
    readonly unassistedGuard?: UnassistedOutputGuard;
    readonly fallbackOnProviderError?: boolean;
  }): Promise<AiProviderExecutionResult> {
    const schema = buildTurnOutputSchema({
      allowedCandidateIds: [],
      mode: 'comment',
      remarkStyle: input.game.settings.remarkStyle ?? 'standard',
    });

    return this.runWithSafetyAndFallback({
      game: input.game,
      fallbackOnProviderError: input.fallbackOnProviderError ?? true,
      unassistedGuard: input.unassistedGuard,
      conceptualDelta: input.conceptualDelta,
      buildPrompt: (contextWindowTokens) =>
        buildMaxContextPrompt({
          game: input.game,
          session: input.session,
          catalog: this.catalog,
          mode: 'comment',
          latestPlayerAssessment: input.latestPlayerAssessment,
          latestCapturedCount: input.latestCapturedCount,
          playerQuestion: input.playerMessage,
          recommendationsActive: input.recommendationsActive,
          historicalContext: input.historicalContext,
          enrichedAnalysis: input.enrichedAnalysis,
          conceptualDelta: input.conceptualDelta,
          latestMoveBreakdown: input.latestMoveBreakdown,
          contextWindowTokens,
        }).prompt,
      makeRequest: (prompt) => ({
        kind: 'comment',
        game: input.game,
        prompt,
        latestPlayerAssessment: input.latestPlayerAssessment,
        latestCapturedCount: input.latestCapturedCount,
        expectedGameRevision: input.game.gameRevision,
        aiConfig: input.game.settings.aiConfig,
        outputSchema: schema,
        ...(input.recommendationsActive !== undefined ? { recommendationsActive: input.recommendationsActive } : {}),
      }),
    });
  }

  async answerQuestion(input: {
    readonly game: StoredGame;
    readonly session: GoGameSession;
    readonly question: string;
    readonly recommendationsActive?: boolean;
    readonly historicalContext?: string | null;
    readonly liveRecommendedNextMoves?: readonly AlternativeMove[];
    readonly currentBoardPositionGuide?: string | null;
    readonly playerAskedMoveEvaluations?: readonly string[];
    readonly enrichedAnalysis?: boolean;
    readonly conceptualDelta?: ConceptualDelta | null;
    readonly brokerEvidence?: readonly AnalysisBrokerEvidence[];
    readonly unassistedGuard?: UnassistedOutputGuard;
    readonly fallbackOnProviderError?: boolean;
  }): Promise<AiProviderExecutionResult> {
    const schema = buildTurnOutputSchema({
      allowedCandidateIds: [],
      mode: 'ask',
    });

    const askIntent = detectAskIntent(input.game, input.question);
    return this.runWithSafetyAndFallback({
      game: input.game,
      fallbackOnProviderError: input.fallbackOnProviderError ?? true,
      unassistedGuard: input.unassistedGuard,
      conceptualDelta: input.conceptualDelta,
      buildPrompt: (contextWindowTokens) =>
        buildMaxContextPrompt({
          game: input.game,
          session: input.session,
          catalog: this.catalog,
          mode: 'ask',
          playerQuestion: input.question,
          recommendationsActive: input.recommendationsActive,
          historicalContext: input.historicalContext,
          liveRecommendedNextMoves: input.liveRecommendedNextMoves,
          currentBoardPositionGuide: input.currentBoardPositionGuide,
          playerAskedMoveEvaluations: input.playerAskedMoveEvaluations,
          enrichedAnalysis: input.enrichedAnalysis,
          conceptualDelta: input.conceptualDelta,
          brokerEvidence: input.brokerEvidence,
          contextWindowTokens,
        }).prompt,
      makeRequest: (prompt) => ({
        kind: 'ask',
        game: input.game,
        prompt,
        expectedGameRevision: input.game.gameRevision,
        aiConfig: input.game.settings.aiConfig,
        outputSchema: schema,
        askIntent,
        ...(input.recommendationsActive !== undefined ? { recommendationsActive: input.recommendationsActive } : {}),
      }),
    });
  }

  async executeStructuredJson<T>(input: {
    readonly aiConfig: AiProviderConfig;
    readonly prompt: string;
    readonly outputSchema: Record<string, unknown>;
    readonly parse: (parsed: unknown, rawText: string) => T;
    readonly extractLeakageText?: (data: T) => string;
    readonly theme?: ThemeMode;
    readonly spoilerSettings?: SpoilerSettings;
  }): Promise<StructuredJsonOutcome<T>> {
    const started = Date.now();
    const providerId = input.aiConfig.providerId;
    const provider = this.providers.get(providerId);
    const model = input.aiConfig.model ?? provider?.getStatus().defaultModel ?? null;

    if (!provider || providerId === 'offline_demo' || typeof provider.executeJson !== 'function') {
      return {
        ok: false,
        providerId,
        model,
        reason: providerId === 'offline_demo'
          ? 'offline_demo does not support generic JSON synthesis'
          : `Provider "${providerId}" unavailable for structured JSON`,
        latencyMs: Date.now() - started,
      };
    }

    try {
      const windowTokens = this.resolveContextWindowTokens(providerId, model, provider);
      const maxPromptTokens = Math.max(512, windowTokens - 1024);
      if (estimateTokens(input.prompt) > maxPromptTokens) {
        return {
          ok: false,
          providerId,
          model,
          reason: `Structured prompt exceeded provider context window (${maxPromptTokens} tokens)`,
          latencyMs: Date.now() - started,
        };
      }
      const raw = await provider.executeJson({
        kind: 'json',
        prompt: input.prompt,
        aiConfig: input.aiConfig,
        outputSchema: input.outputSchema,
      });
      const cleaned = stripJsonFence(raw);
      if (!cleaned) {
        return {
          ok: false,
          providerId,
          model,
          reason: 'Provider returned empty JSON output',
          latencyMs: Date.now() - started,
        };
      }
      const dupKey = findDuplicateJsonKey(cleaned);
      if (dupKey !== null) {
        return {
          ok: false,
          providerId,
          model,
          reason: `Duplicate JSON key "${dupKey}"`,
          latencyMs: Date.now() - started,
        };
      }
      const parsed = JSON.parse(cleaned) as unknown;
      const schemaError = validateJsonAgainstSimpleSchema(parsed, input.outputSchema);
      if (schemaError) {
        return {
          ok: false,
          providerId,
          model,
          reason: `Structured JSON schema mismatch: ${schemaError}`,
          latencyMs: Date.now() - started,
        };
      }
      const data = input.parse(parsed, cleaned);
      const leakageText = input.extractLeakageText ? input.extractLeakageText(data) : cleaned;
      const leak = detectOutputLeakage(
        leakageText,
        this.catalog,
        input.spoilerSettings ?? DEFAULT_SPOILER_SETTINGS,
        input.theme ?? 'xianxia',
      );
      if (leak) {
        return {
          ok: false,
          providerId,
          model,
          reason: `Runtime output guard triggered: ${leak}`,
          latencyMs: Date.now() - started,
        };
      }
      return {
        ok: true,
        providerId,
        model,
        data,
        rawText: cleaned,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      return {
        ok: false,
        providerId,
        model,
        reason: sanitizeFallbackReason(err),
        latencyMs: Date.now() - started,
      };
    }
  }

  async planBrokerQuery(input: {
    readonly aiConfig: AiProviderConfig;
    readonly prompt: string;
    readonly theme?: ThemeMode;
    readonly spoilerSettings?: SpoilerSettings;
  }): Promise<AnalysisBrokerQuery | null> {
    const schema: Record<string, unknown> = {
      type: 'object',
      additionalProperties: false,
      required: ['query', 'moves', 'variation', 'moveNumber'],
      properties: {
        query: {
          type: 'string',
          enum: [
            'none',
            'explainRecommendation',
            'compareAlternatives',
            'explainPlayedMove',
            'evaluateVariation',
          ],
        },
        moves: {
          type: 'array',
          maxItems: 3,
          items: { type: 'string', minLength: 2, maxLength: 4 },
        },
        variation: {
          type: 'array',
          maxItems: 6,
          items: { type: 'string', minLength: 2, maxLength: 4 },
        },
        moveNumber: { type: ['integer', 'null'] },
      },
    };
    const outcome = await this.executeStructuredJson<AnalysisBrokerQuery | null>({
      aiConfig: input.aiConfig,
      prompt: input.prompt,
      outputSchema: schema,
      theme: input.theme,
      spoilerSettings: input.spoilerSettings,
      parse: (parsed) => {
        const obj = parsed as {
          query?: string;
          moves?: unknown;
          variation?: unknown;
          moveNumber?: unknown;
        };
        if (!obj || obj.query === 'none') return null;
        if (obj.query === 'explainRecommendation') {
          const moves = Array.isArray(obj.moves)
            ? obj.moves.filter((m): m is string => typeof m === 'string').slice(0, 2)
            : [];
          return moves.length > 0 ? { kind: 'explainRecommendation', moves } : null;
        }
        if (obj.query === 'compareAlternatives') {
          const moves = Array.isArray(obj.moves)
            ? obj.moves.filter((m): m is string => typeof m === 'string').slice(0, 3)
            : [];
          return moves.length > 0 ? { kind: 'compareAlternatives', moves } : null;
        }
        if (obj.query === 'explainPlayedMove') {
          return typeof obj.moveNumber === 'number' && Number.isInteger(obj.moveNumber) && obj.moveNumber >= 1
            ? { kind: 'explainPlayedMove', moveNumber: obj.moveNumber }
            : { kind: 'explainPlayedMove' };
        }
        if (obj.query === 'evaluateVariation') {
          const variation = Array.isArray(obj.variation)
            ? obj.variation.filter((m): m is string => typeof m === 'string').slice(0, 6)
            : [];
          return variation.length > 0 ? { kind: 'evaluateVariation', variation } : null;
        }
        return null;
      },
      extractLeakageText: () => '',
    });
    return outcome.ok ? outcome.data : null;
  }
}
