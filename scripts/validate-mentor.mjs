import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = (relPath) => path.resolve(root, relPath);

const VALID_MODES = new Set([
  'blind',
  'reconciled',
  'grounded',
  'rec_only',
  'unassisted_omission',
  'unassisted_distilled',
  'broker_enriched',
]);

function parseArgs(argv) {
  let providerId = null;
  let model = null;
  let thinkingLevel = null;
  let theme = 'classic';
  let corpusArg = 'default';
  let modes = null;
  let positions = null;
  let limit = null;
  let concurrency = 1;
  let outPath = null;
  let verbose = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--provider' && i + 1 < argv.length) {
      providerId = argv[i + 1];
      i += 1;
    } else if (arg === '--model' && i + 1 < argv.length) {
      model = argv[i + 1];
      i += 1;
    } else if (arg === '--thinking' && i + 1 < argv.length) {
      thinkingLevel = argv[i + 1];
      i += 1;
    } else if (arg === '--theme' && i + 1 < argv.length) {
      const candidate = argv[i + 1];
      if (candidate === 'classic' || candidate === 'xianxia') {
        theme = candidate;
      }
      i += 1;
    } else if (arg === '--corpus' && i + 1 < argv.length) {
      corpusArg = argv[i + 1];
      i += 1;
    } else if (arg === '--modes' && i + 1 < argv.length) {
      modes = argv[i + 1]
        .split(',')
        .map((s) => s.trim())
        .filter((s) => VALID_MODES.has(s));
      i += 1;
    } else if (arg === '--positions' && i + 1 < argv.length) {
      positions = argv[i + 1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      i += 1;
    } else if (arg === '--limit' && i + 1 < argv.length) {
      const parsed = Number(argv[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0) {
        limit = parsed;
      }
      i += 1;
    } else if (arg === '--concurrency' && i + 1 < argv.length) {
      const parsed = Number(argv[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0) {
        concurrency = parsed;
      }
      i += 1;
    } else if (arg === '--out' && i + 1 < argv.length) {
      outPath = argv[i + 1];
      i += 1;
    } else if (arg === '--verbose') {
      verbose = true;
    }
  }

  return {
    providerId,
    model,
    thinkingLevel,
    theme,
    corpusArg,
    modes,
    positions,
    limit,
    concurrency,
    outPath,
    verbose,
  };
}

const validatorDist = local('apps/server/dist/intelligence/mentor-validator.js');
const hasDist = await fs.access(validatorDist).then(() => true, () => false);
if (!hasDist) {
  console.error('Missing server build outputs. Run "npm run build" first.');
  process.exit(1);
}

const { runMentorValidationSuite } = await import('../apps/server/dist/intelligence/mentor-validator.js');
const {
  providerId,
  model,
  thinkingLevel,
  theme,
  corpusArg,
  modes,
  positions,
  limit,
  concurrency,
  outPath,
  verbose,
} = parseArgs(process.argv.slice(2));

const corpusPath =
  corpusArg === 'study'
    ? local('apps/server/test/fixtures/study-eval-corpus.json')
    : corpusArg === 'default'
      ? local('apps/server/test/fixtures/mentor-validation-corpus.json')
      : path.isAbsolute(corpusArg)
        ? corpusArg
        : path.resolve(process.cwd(), corpusArg);
let corpus = JSON.parse(await fs.readFile(corpusPath, 'utf8'));

if (modes !== null && modes.length === 0) {
  console.error('No valid modes matched --modes filter.');
  process.exit(1);
}
if (positions && positions.length > 0) {
  const allowed = new Set(positions);
  corpus = corpus.filter((p) => allowed.has(p.id));
}
if (limit !== null) {
  corpus = corpus.slice(0, limit);
}
if (corpus.length === 0) {
  console.error('No corpus positions matched the requested --positions/--limit filter.');
  process.exit(1);
}

const suiteOptions = {
  theme,
  concurrency,
  ...(modes && modes.length > 0 ? { modes } : {}),
};

const isLiveProvider = Boolean(providerId && providerId !== 'offline_demo');
let resolvedModel = model;
let resolvedThinking = thinkingLevel;

if (isLiveProvider) {
  const { AiOrchestrator } = await import('../apps/server/dist/ai/orchestrator.js');
  const { loadCuratedRosterFromDisk } = await import('../apps/server/dist/ai/fellow-daoists-bridge.js');
  const { loadProbeCache, saveProbeCache, resolveAgyModelAndEffort } = await import(
    '../apps/server/dist/ai/isolation-probe.js'
  );
  const { resolveExecutableIdentity } = await import('../apps/server/dist/ai/cli-runner.js');

  const catalog = await loadCuratedRosterFromDisk();
  const orchestrator = new AiOrchestrator({ catalog });

  const probeCachePath = local('data/cli-probes.json');
  const cached = await loadProbeCache(probeCachePath, orchestrator.registry.listDescriptors());
  for (const result of cached) {
    orchestrator.registry.setProbeResult(result);
  }

  const desc = orchestrator.registry.getDescriptor(providerId);
  if (desc) {
    if (providerId === 'agy') {
      const agyResolved = resolveAgyModelAndEffort(
        model,
        thinkingLevel,
        desc.defaultModel ?? 'gemini-4-neon-medium',
      );
      resolvedModel = agyResolved.model;
      resolvedThinking = agyResolved.effort;
    } else {
      resolvedModel = model ?? desc.defaultModel ?? null;
      resolvedThinking = thinkingLevel ?? null;
    }

    const identity = await resolveExecutableIdentity(desc.binaryNames, desc.extraDirs ?? []);
    let probe = orchestrator.registry.getProbeResult(providerId);
    const probeMatches =
      probe !== null &&
      probe.enabled &&
      identity !== null &&
      probe.binaryRealPath === identity.realPath &&
      probe.binaryFingerprint === identity.fingerprint &&
      (probe.probedModel ?? desc.defaultModel ?? null) === resolvedModel &&
      (probe.probedThinkingLevel ?? null) === resolvedThinking;

    if (!probeMatches) {
      probe = await orchestrator.registry.probeOne(providerId, {
        model: resolvedModel,
        thinkingLevel: resolvedThinking,
      });
      const isDefaultProbe =
        resolvedModel === (desc.defaultModel ?? null) && resolvedThinking === null;
      if (isDefaultProbe && probe.enabled) {
        const latestDisk = await loadProbeCache(probeCachePath, orchestrator.registry.listDescriptors());
        const mergedById = new Map(latestDisk.map((entry) => [entry.id, entry]));
        mergedById.set(providerId, probe);
        const defaultProbes = orchestrator.registry
          .listDescriptors()
          .map((d) => {
            const p = mergedById.get(d.id);
            if (!p || !p.enabled) return null;
            if ((p.probedModel ?? d.defaultModel ?? null) !== (d.defaultModel ?? null)) return null;
            if ((p.probedThinkingLevel ?? null) !== null) return null;
            return p;
          })
          .filter((p) => p !== null);
        await saveProbeCache(probeCachePath, defaultProbes);
      }
    }

    if (!probe?.enabled) {
      console.error(
        `Provider "${providerId}" failed isolation probe (${probe?.status ?? 'unknown'}): ${probe?.reason ?? 'blocked'}`,
      );
      process.exit(1);
    }
  }

  suiteOptions.orchestrator = orchestrator;
  suiteOptions.aiConfig = {
    providerId,
    model: resolvedModel,
    thinkingLevel: resolvedThinking,
  };
}

const report = await runMentorValidationSuite(corpus, suiteOptions);

const failures = report.results
  .filter(
    (r) =>
      r.fallbackUsed === true ||
      r.unsupportedClaimFlags.length > 0 ||
      r.audit.contradictedClaims.length > 0,
  )
  .map((r) => ({
    positionId: r.positionId,
    mode: r.mode,
    model: r.model,
    fallbackUsed: r.fallbackUsed ?? false,
    fallbackReason: r.fallbackReason ?? null,
    unsupportedClaimFlags: r.unsupportedClaimFlags,
    contradictedClaims: r.audit.contradictedClaims,
    responsePreview: r.responseText.slice(0, 240),
  }));

let resolvedOutPath = null;
if (outPath) {
  resolvedOutPath = path.isAbsolute(outPath) ? outPath : path.resolve(process.cwd(), outPath);
  await fs.mkdir(path.dirname(resolvedOutPath), { recursive: true });
  await fs.writeFile(
    resolvedOutPath,
    JSON.stringify(
      {
        providerId: providerId ?? 'offline_deterministic',
        model: resolvedModel ?? null,
        thinkingLevel: resolvedThinking ?? null,
        theme,
        modes: modes && modes.length > 0 ? modes : ['blind', 'reconciled', 'grounded', 'rec_only'],
        ...report,
        failures,
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
}

const summary = {
  generatedAt: report.generatedAt,
  corpusSize: report.corpusSize,
  providerId: providerId ?? 'offline_deterministic',
  model: resolvedModel ?? null,
  thinkingLevel: resolvedThinking ?? null,
  modes: modes && modes.length > 0 ? modes : ['blind', 'reconciled', 'grounded', 'rec_only'],
  summaryByMode: report.summaryByMode,
  failureCount: failures.length,
  failures,
  ...(resolvedOutPath ? { outFile: resolvedOutPath } : {}),
  ...(verbose
    ? {
        results: report.results.map((r) => ({
          positionId: r.positionId,
          mode: r.mode,
          model: r.model,
          factualAccuracy: r.audit.factualAccuracy,
          groundingScore: r.groundingScore,
          counterfactualConsistency: r.counterfactualConsistency,
          calibrationScore: r.calibrationScore,
          pedagogicalScore: r.pedagogicalScore,
          latencyMs: r.latencyMs,
          fallbackUsed: r.fallbackUsed ?? false,
          revisedCount: r.revisedUnsupportedClaims.length,
        })),
      }
    : {}),
};

console.log(JSON.stringify(summary, null, 2));

const grounded = report.summaryByMode.grounded;
const brokerEnriched = report.summaryByMode.broker_enriched;
const unassistedOmission = report.summaryByMode.unassisted_omission;
const unassistedDistilled = report.summaryByMode.unassisted_distilled;
const unassistedLeakTotal =
  (unassistedOmission?.unassistedLeakTotal ?? 0) +
  (unassistedDistilled?.unassistedLeakTotal ?? 0);
const unassistedUnsupportedTotal =
  (unassistedOmission?.unsupportedFlagCount ?? 0) +
  (unassistedDistilled?.unsupportedFlagCount ?? 0);
const liveFallbackTotal = isLiveProvider
  ? Object.values(report.summaryByMode).reduce((sum, m) => sum + (m.fallbackCount ?? 0), 0)
  : 0;
if (
  report.corpusSize === 0 ||
  (grounded && grounded.count > 0 && (grounded.avgFactualAccuracy < 0.9 || grounded.unsupportedFlagCount > 0)) ||
  (brokerEnriched &&
    brokerEnriched.count > 0 &&
    (brokerEnriched.avgFactualAccuracy < 0.9 || brokerEnriched.unsupportedFlagCount > 0)) ||
  unassistedLeakTotal > 0 ||
  unassistedUnsupportedTotal > 0 ||
  liveFallbackTotal > 0
) {
  console.error(
    `Mentor validation gate failed: avgFactualAccuracy=${grounded?.avgFactualAccuracy ?? 0}, brokerAcc=${brokerEnriched?.avgFactualAccuracy ?? 0}, unsupportedFlagCount=${grounded?.unsupportedFlagCount ?? 0}, brokerFlags=${brokerEnriched?.unsupportedFlagCount ?? 0}, unassistedLeakTotal=${unassistedLeakTotal}, unassistedUnsupportedTotal=${unassistedUnsupportedTotal}, liveFallbackTotal=${liveFallbackTotal}`,
  );
  process.exitCode = 1;
}
