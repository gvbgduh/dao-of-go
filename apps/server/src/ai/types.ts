import type {
  AiProviderConfig,
  AiProviderId,
  AiProviderStatus,
  AiValidatedOutput,
  CandidateMove,
  GameSnapshot,
  StoredGame,
  TurnAssessment,
} from '@dao-of-go/shared';

export type {
  AiProviderExecutionResult,
  AiProviderStatus,
  AiValidatedOutput,
  HarnessProbeResult,
} from '@dao-of-go/shared';

export type AskPromptIntent = 'question' | 'coaching_tip' | 'game_review';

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
  readonly recommendationsActive?: boolean;
}

export interface AiCommentPromptRequest {
  readonly kind: 'comment';
  readonly game: StoredGame;
  readonly prompt: string;
  readonly latestPlayerAssessment: TurnAssessment | null;
  readonly latestCapturedCount: number;
  readonly expectedGameRevision: number;
  readonly aiConfig: AiProviderConfig;
  readonly outputSchema: Record<string, unknown>;
  readonly recommendationsActive?: boolean;
}

export interface AiAskPromptRequest {
  readonly kind: 'ask';
  readonly game: StoredGame;
  readonly prompt: string;
  readonly expectedGameRevision: number;
  readonly aiConfig: AiProviderConfig;
  readonly outputSchema: Record<string, unknown>;
  readonly recommendationsActive?: boolean;
  readonly askIntent?: AskPromptIntent;
}

export type AiProviderRequest = AiTurnPromptRequest | AiCommentPromptRequest | AiAskPromptRequest;

export interface AiJsonPromptRequest {
  readonly kind: 'json';
  readonly prompt: string;
  readonly aiConfig: AiProviderConfig;
  readonly outputSchema: Record<string, unknown>;
}

export interface AiProvider {
  readonly providerId: AiProviderId;
  getStatus(): AiProviderStatus;
  getContextWindowTokens?(model: string | null): number;
  execute(request: AiProviderRequest): Promise<AiValidatedOutput>;
  executeJson?(request: AiJsonPromptRequest): Promise<string>;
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
