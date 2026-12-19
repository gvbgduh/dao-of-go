import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = (relPath) => path.resolve(root, relPath);

function parseArgs(argv) {
  let providerId = null;
  let model = null;
  let theme = 'classic';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--provider' && i + 1 < argv.length) {
      providerId = argv[i + 1];
      i += 1;
    } else if (arg === '--model' && i + 1 < argv.length) {
      model = argv[i + 1];
      i += 1;
    } else if (arg === '--theme' && i + 1 < argv.length) {
      const candidate = argv[i + 1];
      if (candidate === 'classic' || candidate === 'xianxia') {
        theme = candidate;
      }
      i += 1;
    }
  }
  return { providerId, model, theme };
}

const validatorDist = local('apps/server/dist/intelligence/mentor-validator.js');
const hasDist = await fs.access(validatorDist).then(() => true, () => false);
if (!hasDist) {
  console.error('Missing server build outputs. Run "npm run build" first.');
  process.exit(1);
}

const { runMentorValidationSuite } = await import('../apps/server/dist/intelligence/mentor-validator.js');
const corpusPath = local('apps/server/test/fixtures/mentor-validation-corpus.json');
const corpus = JSON.parse(await fs.readFile(corpusPath, 'utf8'));

const { providerId, model, theme } = parseArgs(process.argv.slice(2));
const suiteOptions = { theme };

if (providerId && providerId !== 'offline_demo') {
  const { AiOrchestrator } = await import('../apps/server/dist/ai/orchestrator.js');
  const { loadCuratedRosterFromDisk } = await import('../apps/server/dist/ai/fellow-daoists-bridge.js');
  const catalog = await loadCuratedRosterFromDisk();
  suiteOptions.orchestrator = new AiOrchestrator({ catalog });
  suiteOptions.aiConfig = {
    providerId,
    model,
    thinkingLevel: null,
  };
}

const report = await runMentorValidationSuite(corpus, suiteOptions);
const summary = {
  generatedAt: report.generatedAt,
  corpusSize: report.corpusSize,
  providerId: providerId ?? 'offline_deterministic',
  model: model ?? null,
  summaryByMode: report.summaryByMode,
};

console.log(JSON.stringify(summary, null, 2));

const grounded = report.summaryByMode.grounded;
if (grounded.avgFactualAccuracy < 0.9 || grounded.unsupportedFlagCount > 0) {
  console.error(
    `Mentor validation gate failed: avgFactualAccuracy=${grounded.avgFactualAccuracy}, unsupportedFlagCount=${grounded.unsupportedFlagCount}`,
  );
  process.exitCode = 1;
}
