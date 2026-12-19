import type { AiProviderConfig } from '@dao-of-go/shared';
import { validateAiOutput } from '../output-validator.js';
import type {
  AiJsonPromptRequest,
  AiProvider,
  AiProviderRequest,
  AiProviderStatus,
  AiValidatedOutput,
} from '../types.js';
import { assertSafeRestBaseUrl, readBoundedResponseJson } from './http-helpers.js';

export class OllamaAiProvider implements AiProvider {
  readonly providerId = 'ollama' as const;
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly contextWindowTokens: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: {
    readonly baseUrl?: string;
    readonly defaultModel?: string;
    readonly contextWindowTokens?: number;
    readonly timeoutMs?: number;
    readonly fetchImpl?: typeof fetch;
    readonly allowInsecureHttp?: boolean;
  }) {
    this.baseUrl = assertSafeRestBaseUrl(
      options?.baseUrl ?? process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
      { allowInsecureHttp: options?.allowInsecureHttp },
    );
    this.defaultModel = options?.defaultModel ?? process.env.OLLAMA_MODEL ?? 'qwen2.5:14b';
    this.contextWindowTokens = options?.contextWindowTokens ?? 32_768;
    this.timeoutMs = options?.timeoutMs ?? 45_000;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  getContextWindowTokens(model: string | null): number {
    const active = (model ?? this.defaultModel).toLowerCase();
    if (active.includes('128k')) return 128_000;
    if (active.includes('64k')) return 64_000;
    if (active.includes('8k')) return 8_192;
    if (active.includes('4k')) return 4_096;
    return this.contextWindowTokens;
  }

  getStatus(): AiProviderStatus {
    return {
      providerId: 'ollama',
      tier: 'oss_local',
      enabled: true,
      status: 'ready',
      reason: `Local Ollama endpoint ${this.baseUrl}`,
      supportsThinkingLevel: false,
      defaultModel: this.defaultModel,
      lastProbedAt: null,
    };
  }

  private async requestChatRaw(
    aiConfig: AiProviderConfig,
    prompt: string,
    outputSchema: Record<string, unknown>,
  ): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const model = aiConfig.model ?? this.defaultModel;
      const numCtx = this.getContextWindowTokens(model);
      const resp = await this.fetchImpl(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: controller.signal,
        body: JSON.stringify({
          model,
          stream: false,
          options: { num_ctx: numCtx },
          format: outputSchema,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      const data = (await readBoundedResponseJson(resp, 'Ollama')) as {
        readonly message?: { readonly content?: string };
      };
      return data.message?.content ?? '';
    } finally {
      clearTimeout(timer);
    }
  }

  async execute(request: AiProviderRequest): Promise<AiValidatedOutput> {
    const raw = await this.requestChatRaw(request.aiConfig, request.prompt, request.outputSchema);
    const validated = validateAiOutput(raw, {
      mode: request.kind,
      expectedGameRevision: request.expectedGameRevision,
      candidateShortlist: request.kind === 'turn' ? request.candidateShortlist : [],
      remarkStyle: request.kind === 'ask' ? 'standard' : (request.game.settings.remarkStyle ?? 'standard'),
    });
    if (!validated.ok) {
      throw new Error(`Ollama output validation failed: ${validated.reason}`);
    }
    return validated.value;
  }

  async executeJson(request: AiJsonPromptRequest): Promise<string> {
    return this.requestChatRaw(request.aiConfig, request.prompt, request.outputSchema);
  }
}
