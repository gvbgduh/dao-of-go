import { validateAiOutput } from '../output-validator.js';
import type { AiProvider, AiProviderRequest, AiProviderStatus, AiValidatedOutput } from '../types.js';
import { assertSafeRestBaseUrl, readBoundedResponseJson } from './http-helpers.js';

export class OpenAiCompatibleRestProvider implements AiProvider {
  readonly providerId = 'openai_api' as const;
  private readonly apiKeyEnvVar: string;
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: {
    readonly apiKeyEnvVar?: string;
    readonly baseUrl?: string;
    readonly defaultModel?: string;
    readonly timeoutMs?: number;
    readonly fetchImpl?: typeof fetch;
    readonly allowInsecureHttp?: boolean;
  }) {
    this.apiKeyEnvVar = options?.apiKeyEnvVar ?? 'OPENAI_API_KEY';
    this.baseUrl = assertSafeRestBaseUrl(options?.baseUrl ?? 'https://api.openai.com/v1', {
      allowInsecureHttp: options?.allowInsecureHttp,
    });
    this.defaultModel = options?.defaultModel ?? 'gpt-4.1-mini';
    this.timeoutMs = options?.timeoutMs ?? 45_000;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  getContextWindowTokens(model: string | null): number {
    const active = (model ?? this.defaultModel).toLowerCase();
    if (active.includes('gpt-6') || active.includes('gpt-5')) return 272_000;
    if (active.startsWith('o3') || active.startsWith('o4')) return 200_000;
    return 128_000;
  }

  getStatus(): AiProviderStatus {
    const hasKey = Boolean(process.env[this.apiKeyEnvVar]);
    return {
      providerId: 'openai_api',
      tier: 'byok_api',
      enabled: hasKey,
      status: hasKey ? 'ready' : 'unconfigured',
      reason: hasKey ? null : `Missing ${this.apiKeyEnvVar} in environment`,
      supportsThinkingLevel: true,
      defaultModel: this.defaultModel,
      lastProbedAt: null,
    };
  }

  async execute(request: AiProviderRequest): Promise<AiValidatedOutput> {
    const apiKey = process.env[this.apiKeyEnvVar];
    if (!apiKey) {
      throw new Error(`Missing ${this.apiKeyEnvVar}`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const model = request.aiConfig.model ?? this.defaultModel;
      const bodyPayload: Record<string, unknown> = {
        model,
        messages: [{ role: 'user', content: request.prompt }],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'dao_of_go_turn',
            strict: true,
            schema: request.outputSchema,
          },
        },
      };
      if (request.aiConfig.thinkingLevel) {
        bodyPayload.reasoning_effort = request.aiConfig.thinkingLevel;
      }

      const resp = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        redirect: 'error',
        signal: controller.signal,
        body: JSON.stringify(bodyPayload),
      });
      const data = (await readBoundedResponseJson(resp, 'OpenAI REST')) as {
        readonly choices?: ReadonlyArray<{ readonly message?: { readonly content?: string } }>;
      };
      const raw = data.choices?.[0]?.message?.content ?? '';
      const validated = validateAiOutput(raw, {
        mode: request.kind,
        expectedGameRevision: request.expectedGameRevision,
        candidateShortlist: request.kind === 'turn' ? request.candidateShortlist : [],
        remarkStyle: request.kind === 'ask' ? 'standard' : (request.game.settings.remarkStyle ?? 'standard'),
      });
      if (!validated.ok) {
        throw new Error(`OpenAI REST output validation failed: ${validated.reason}`);
      }
      return validated.value;
    } finally {
      clearTimeout(timer);
    }
  }
}

export class AnthropicRestProvider implements AiProvider {
  readonly providerId = 'anthropic_api' as const;
  private readonly apiKeyEnvVar: string;
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options?: {
    readonly apiKeyEnvVar?: string;
    readonly baseUrl?: string;
    readonly defaultModel?: string;
    readonly timeoutMs?: number;
    readonly fetchImpl?: typeof fetch;
    readonly allowInsecureHttp?: boolean;
  }) {
    this.apiKeyEnvVar = options?.apiKeyEnvVar ?? 'ANTHROPIC_API_KEY';
    this.baseUrl = assertSafeRestBaseUrl(options?.baseUrl ?? 'https://api.anthropic.com/v1', {
      allowInsecureHttp: options?.allowInsecureHttp,
    });
    this.defaultModel = options?.defaultModel ?? 'claude-sonnet-4-5';
    this.timeoutMs = options?.timeoutMs ?? 45_000;
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  getContextWindowTokens(model: string | null): number {
    const active = (model ?? this.defaultModel).toLowerCase();
    if (active.includes('1m')) return 1_000_000;
    return 200_000;
  }

  getStatus(): AiProviderStatus {
    const hasKey = Boolean(process.env[this.apiKeyEnvVar]);
    return {
      providerId: 'anthropic_api',
      tier: 'byok_api',
      enabled: hasKey,
      status: hasKey ? 'ready' : 'unconfigured',
      reason: hasKey ? null : `Missing ${this.apiKeyEnvVar} in environment`,
      supportsThinkingLevel: false,
      defaultModel: this.defaultModel,
      lastProbedAt: null,
    };
  }

  async execute(request: AiProviderRequest): Promise<AiValidatedOutput> {
    const apiKey = process.env[this.apiKeyEnvVar];
    if (!apiKey) {
      throw new Error(`Missing ${this.apiKeyEnvVar}`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const model = request.aiConfig.model ?? this.defaultModel;
      const resp = await this.fetchImpl(`${this.baseUrl}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        redirect: 'error',
        signal: controller.signal,
        body: JSON.stringify({
          model,
          max_tokens: 1024,
          messages: [{ role: 'user', content: request.prompt }],
        }),
      });
      const data = (await readBoundedResponseJson(resp, 'Anthropic REST')) as {
        readonly content?: ReadonlyArray<{ readonly type?: string; readonly text?: string }>;
      };
      const raw = data.content?.find((c) => c.type === 'text')?.text ?? '';
      const validated = validateAiOutput(raw, {
        mode: request.kind,
        expectedGameRevision: request.expectedGameRevision,
        candidateShortlist: request.kind === 'turn' ? request.candidateShortlist : [],
        remarkStyle: request.kind === 'ask' ? 'standard' : (request.game.settings.remarkStyle ?? 'standard'),
      });
      if (!validated.ok) {
        throw new Error(`Anthropic REST output validation failed: ${validated.reason}`);
      }
      return validated.value;
    } finally {
      clearTimeout(timer);
    }
  }
}
