import type {
  AiMood,
  AiProviderConfig,
  AiProviderId,
  CandidateMove,
  GameSnapshot,
  StoredGame,
  TurnAssessment,
} from '@dao-of-go/shared';

export interface AiTurnPromptRequest {
  readonly kind: 'turn';
  readonly game: StoredGame;
  readonly prompt: string;
  readonly candidateShortlist: readonly CandidateMove[];
  readonly latestPlayerAssessment: TurnAssessment | null;
  readonly latestCapturedCount: number;
  readonly expectedGameRevision: number;
  readonly aiConfig: AiProviderConfig;
  readonly outputSchema: Record<string, unknown>;
}

export interface AiAskPromptRequest {
  readonly kind: 'ask';
  readonly game: StoredGame;
  readonly prompt: string;
  readonly expectedGameRevision: number;
  readonly aiConfig: AiProviderConfig;
  readonly outputSchema: Record<string, unknown>;
}

export type AiProviderRequest = AiTurnPromptRequest | AiAskPromptRequest;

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
  readonly lastProbedAt: string | null;
}

export interface AiProvider {
  readonly providerId: AiProviderId;
  getStatus(): AiProviderStatus;
  getContextWindowTokens?(model: string | null): number;
  execute(request: AiProviderRequest): Promise<AiValidatedOutput>;
}

export interface CliHarnessInvocation {
  readonly args: readonly string[];
  readonly stdinText: string;
  readonly readOutputFile: boolean;
}

export interface CliHarnessContext {
  readonly binaryPath: string;
  readonly workDir: string;
  readonly controlDir: string;
  readonly schemaFile: string;
  readonly schemaText: string;
  readonly outFile: string;
  readonly prompt: string;
  readonly model?: string | null;
  readonly thinkingLevel?: string | null;
}

export interface CliHarnessDescriptor {
  readonly id: AiProviderId;
  readonly binaryNames: readonly string[];
  readonly extraDirs?: readonly string[];
  readonly allowedAuthVars: readonly string[];
  readonly verifiedSandboxFlags: boolean;
  readonly usesStdinPrompt: boolean;
  readonly defaultModel: string | null;
  readonly contextWindowTokens: number;
  readonly isolationNotes: string;
  readonly startupTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
  readonly totalTimeoutMs?: number;
  readonly buildInvocation: (ctx: CliHarnessContext) => CliHarnessInvocation;
  readonly extractOutput?: (stdout: string) => string;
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

export type TurnPromptSummary = {
  readonly turnNumber: number;
  readonly turnId: string;
  readonly mover: 'B' | 'W';
  readonly speaker: string;
  readonly moveCoord: string;
  readonly banterMessage: string | null;
  readonly containsReminiscenceLore: boolean;
  readonly assessment: TurnAssessment | null;
  readonly hugeCaptureOrKo: boolean;
};

export type GameSnapshotInput = GameSnapshot;
