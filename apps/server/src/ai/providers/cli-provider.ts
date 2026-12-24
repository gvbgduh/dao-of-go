import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildMinimalSubprocessEnv,
  readBoundedRegularFile,
  resolveExecutableIdentity,
  runIsolatedCommand,
} from '../cli-runner.js';
import { type HarnessRegistry, resolveAgyModelAndEffort } from '../isolation-probe.js';
import { validateAiOutput } from '../output-validator.js';
import type { AiModelOption, AiProviderConfig } from '@dao-of-go/shared';
import type {
  AiJsonPromptRequest,
  AiProvider,
  AiProviderRequest,
  AiProviderStatus,
  AiValidatedOutput,
} from '../types.js';

export class CliProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliProviderError';
  }
}

export class CliHarnessAiProvider implements AiProvider {
  readonly providerId: AiProviderStatus['providerId'];
  private readonly harnessId: string;
  private readonly registry: HarnessRegistry;
  private readonly getAvailableModels?: () => readonly AiModelOption[] | undefined;

  constructor(
    harnessId: string,
    registry: HarnessRegistry,
    getAvailableModels?: () => readonly AiModelOption[] | undefined,
  ) {
    this.harnessId = harnessId;
    this.registry = registry;
    this.getAvailableModels = getAvailableModels;
    this.providerId = harnessId as AiProviderStatus['providerId'];
  }

  getStatus(): AiProviderStatus {
    const desc = this.registry.getDescriptor(this.harnessId);
    const probe = this.registry.getProbeResult(this.harnessId);
    return {
      providerId: this.providerId,
      tier: 'cli',
      enabled: Boolean(probe?.enabled && desc?.verifiedSandboxFlags && desc?.usesStdinPrompt),
      status: probe ? probe.status : 'unconfigured',
      reason: probe?.reason ?? desc?.isolationNotes ?? 'Isolation probe has not run yet',
      supportsThinkingLevel: this.harnessId === 'codex' || this.harnessId === 'agy',
      defaultModel: desc?.defaultModel ?? null,
      lastProbedAt: probe?.probedAt ?? null,
    };
  }

  getContextWindowTokens(model: string | null): number {
    const desc = this.registry.getDescriptor(this.harnessId);
    const activeModel = (model ?? desc?.defaultModel ?? '').toLowerCase();
    if (this.harnessId === 'agy') {
      if (activeModel.includes('claude')) {
        return activeModel.includes('1m') ? 1_000_000 : 200_000;
      }
      return 1_000_000;
    }
    if (this.harnessId === 'claude' && activeModel.includes('1m')) {
      return 1_000_000;
    }
    return desc?.contextWindowTokens ?? 128_000;
  }

  async execute(request: AiProviderRequest): Promise<AiValidatedOutput> {
    const raw = await this.runIsolatedCliRaw(
      request.aiConfig,
      request.prompt,
      request.outputSchema,
    );
    const validation = validateAiOutput(raw, {
      mode: request.kind,
      expectedGameRevision: request.expectedGameRevision,
      candidateShortlist: request.kind === 'turn' ? request.candidateShortlist : [],
      remarkStyle: request.kind === 'ask' ? 'standard' : (request.game.settings.remarkStyle ?? 'standard'),
    });
    if (!validation.ok) {
      throw new CliProviderError(
        `CLI harness "${this.harnessId}" returned invalid structured JSON (${validation.reason})`,
      );
    }
    return validation.value;
  }

  async executeJson(request: AiJsonPromptRequest): Promise<string> {
    return this.runIsolatedCliRaw(request.aiConfig, request.prompt, request.outputSchema);
  }

  private async runIsolatedCliRaw(
    aiConfig: AiProviderConfig,
    prompt: string,
    outputSchema: Record<string, unknown>,
  ): Promise<string> {
    const desc = this.registry.getDescriptor(this.harnessId);
    if (!desc) {
      throw new CliProviderError(`CLI harness "${this.harnessId}" is not registered`);
    }
    if (!desc.verifiedSandboxFlags) {
      throw new CliProviderError(
        `CLI harness "${this.harnessId}" cannot run without verified sandbox flags`,
      );
    }
    if (!desc.usesStdinPrompt) {
      throw new CliProviderError(
        `CLI harness "${this.harnessId}" must deliver prompts via stdin`,
      );
    }

    const identity = await resolveExecutableIdentity(desc.binaryNames, desc.extraDirs ?? []);
    if (!identity) {
      throw new CliProviderError(`CLI binary for "${this.harnessId}" not found`);
    }

    const agyResolved = this.harnessId === 'agy'
      ? resolveAgyModelAndEffort(
          aiConfig.model,
          aiConfig.thinkingLevel,
          desc.defaultModel ?? 'gemini-4-neon-medium',
          this.getAvailableModels?.(),
        )
      : null;
    const requestedModel = agyResolved ? agyResolved.model : (aiConfig.model ?? desc.defaultModel ?? null);
    const requestedThinking = agyResolved ? agyResolved.effort : (aiConfig.thinkingLevel ?? null);

    let probe = this.registry.getProbeResult(this.harnessId);
    const probeMatchesRuntime =
      probe !== null &&
      probe.binaryRealPath === identity.realPath &&
      probe.binaryFingerprint === identity.fingerprint &&
      (probe.probedModel ?? desc.defaultModel ?? null) === requestedModel &&
      (probe.probedThinkingLevel ?? null) === requestedThinking;

    if (!probe || (probe.enabled && !probeMatchesRuntime)) {
      probe = await this.registry.probeOne(this.harnessId, {
        model: requestedModel,
        thinkingLevel: requestedThinking,
      });
    }
    if (!probe.enabled) {
      throw new CliProviderError(
        `CLI harness "${this.harnessId}" disabled by isolation probe (${probe.status}: ${probe.reason ?? 'blocked'})`,
      );
    }
    if (probe.binaryRealPath !== identity.realPath || probe.binaryFingerprint !== identity.fingerprint) {
      throw new CliProviderError(
        `CLI binary for "${this.harnessId}" changed after isolation probe`,
      );
    }

    const pinnedBinary = probe.binaryRealPath;
    let runRoot: string | null = null;
    try {
      runRoot = await fs.mkdtemp(path.join(os.tmpdir(), `dao-of-go-cli-${this.harnessId}-`));
      const workDir = path.join(runRoot, 'empty-cwd');
      const controlDir = path.join(runRoot, 'control');
      const tmpDir = path.join(runRoot, 'tmp');
      await fs.mkdir(workDir, { recursive: true });
      await fs.mkdir(controlDir, { recursive: true });
      await fs.mkdir(tmpDir, { recursive: true });

      const schemaText = JSON.stringify(outputSchema);
      const schemaFile = path.join(controlDir, 'schema.json');
      const outFile = path.join(controlDir, 'last-message.json');
      await fs.writeFile(schemaFile, schemaText, 'utf8');

      const invocation = desc.buildInvocation({
        binaryPath: pinnedBinary,
        workDir,
        controlDir,
        schemaFile,
        schemaText,
        outFile,
        prompt,
        model: requestedModel,
        thinkingLevel: requestedThinking,
      });

      const stdinCarriesPrompt =
        invocation.stdinText.includes(prompt) ||
        invocation.stdinText.includes(JSON.stringify(prompt));
      if (!stdinCarriesPrompt || invocation.args.some((arg) => arg.includes(prompt))) {
        throw new CliProviderError(
          `CLI harness "${this.harnessId}" violated stdin-only prompt isolation`,
        );
      }

      const env = buildMinimalSubprocessEnv(tmpDir, desc.allowedAuthVars, process.env);
      const maxBytes = 512 * 1024;
      const totalTimeoutMs = desc.totalTimeoutMs ?? 60_000;
      const deadlineMs = Date.now() + totalTimeoutMs;

      const res = await runIsolatedCommand({
        command: pinnedBinary,
        args: invocation.args,
        cwd: workDir,
        env,
        stdinText: invocation.stdinText,
        startupTimeoutMs: desc.startupTimeoutMs ?? 20_000,
        idleTimeoutMs: desc.idleTimeoutMs ?? 30_000,
        totalTimeoutMs,
        maxStdoutBytes: maxBytes,
        maxStderrBytes: maxBytes,
      });

      const created = await fs.readdir(workDir);
      if (created.length > 0) {
        throw new CliProviderError(
          `CLI harness "${this.harnessId}" violated empty cwd isolation`,
        );
      }

      const controlEntries = await fs.readdir(controlDir);
      const unexpectedControl = controlEntries.filter(
        (name) => name !== 'schema.json' && name !== 'last-message.json',
      );
      if (unexpectedControl.length > 0) {
        throw new CliProviderError(
          `CLI harness "${this.harnessId}" created unexpected control artifact`,
        );
      }

      if (res.timedOutReason || Date.now() > deadlineMs) {
        throw new CliProviderError(
          `CLI harness "${this.harnessId}" timed out (${res.timedOutReason ?? 'total_timeout'})`,
        );
      }
      if (res.exitCode !== 0) {
        throw new CliProviderError(`CLI harness "${this.harnessId}" exited with code ${res.exitCode}`);
      }

      let raw = '';
      if (invocation.readOutputFile) {
        try {
          raw = await readBoundedRegularFile(outFile, maxBytes, controlDir);
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
            throw new CliProviderError(
              `CLI harness "${this.harnessId}" output artifact rejected (${err instanceof Error ? err.message : 'artifact_error'})`,
            );
          }
          raw = '';
        }
        if (Date.now() > deadlineMs) {
          throw new CliProviderError(`CLI harness "${this.harnessId}" timed out reading output artifact`);
        }
      }
      if (!raw) {
        raw = desc.extractOutput ? desc.extractOutput(res.stdout) : res.stdout;
      }

      return raw;
    } finally {
      if (runRoot) {
        await fs.rm(runRoot, { recursive: true, force: true });
      }
    }
  }
}
