import {
  DEFAULT_SPOILER_SETTINGS,
  type AiModelOption,
  type AiProviderConfig,
  type AiProviderId,
  type AlternativeMove,
  type CandidateMove,
  type CuratedRosterCatalog,
  type SpoilerSettings,
  type StoredGame,
  type ThemeMode,
  type TurnAssessment,
} from '@dao-of-go/shared';
import type { GoGameSession } from '@dao-of-go/go-core';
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
  const expectedType = typeof schema.type === 'string' ? schema.type : null;
  if (expectedType === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return `${path} must be an object`;
    }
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
  } else if (expectedType === 'array') {
    if (!Array.isArray(value)) {
      return `${path} must be an array`;
    }
    if (schema.items && typeof schema.items === 'object') {
      const itemSchema = schema.items as Record<string, unknown>;
      for (let i = 0; i < value.length; i += 1) {
        const err = validateJsonAgainstSimpleSchema(value[i], itemSchema, `${path}[${i}]`);
        if (err) return err;
      }
    }
  } else if (expectedType === 'string') {
    if (typeof value !== 'string') {
      return `${path} must be a string`;
    }
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      return `${path} shorter than minLength ${schema.minLength}`;
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      return `${path} exceeds maxLength ${schema.maxLength}`;
    }
  } else if (expectedType === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return `${path} must be a finite number`;
    }
  } else if (expectedType === 'boolean') {
    if (typeof value !== 'boolean') {
      return `${path} must be a boolean`;
    }
  }
  return null;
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

  private async runWithSafetyAndFallback(input: {
    readonly makeRequest: (prompt: string) => AiProviderRequest;
    readonly buildPrompt: (contextWindowTokens: number) => string;
    readonly game: StoredGame;
    readonly fallbackOnProviderError: boolean;
  }): Promise<AiProviderExecutionResult> {
    const started = Date.now();
    const { game } = input;
    const providerId = game.settings.aiConfig.providerId;
    const provider = this.providers.get(providerId);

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
      return {
        providerId: 'offline_demo',
        model: 'scripted-demo-v1',
        output: demoOut,
        fallbackUsed: true,
        fallbackReason,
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
      const cleanOut = this.validateProviderOutput(request, rawOut);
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
}
