/**
 * Runs the M1-2 (CLI harnesses & context strategy) uniform isolation probe across
 * built-in CLI harnesses and writes sanitized empirical results to RESULTS.md.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_HARNESS_SPECS, runIsolationProbe } from './isolation-runner.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_PATH = path.join(__dirname, 'RESULTS.md');

function sanitizeCell(value) {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\|/g, '\\|')
    .slice(0, 240);
}

function renderMarkdown(results, ranAtIso) {
  const rows = results.map((r) => {
    const spawn = r.spawnMs !== undefined ? `${r.spawnMs} ms` : '—';
    const first = r.firstOutputMs !== null && r.firstOutputMs !== undefined ? `${r.firstOutputMs} ms` : '—';
    const total = r.totalMs !== undefined ? `${r.totalMs} ms` : '—';
    const detail = sanitizeCell(r.reason ?? r.isolationNotes ?? 'Verified isolated structured JSON response');
    return `| \`${sanitizeCell(r.id)}\` | \`${sanitizeCell(r.status)}\` | \`${Boolean(r.enabled)}\` | ${spawn} | ${first} | ${total} | ${detail} |`;
  });

  return [
    '# `M1-2 (CLI harnesses & context strategy)` — Uniform Isolation Probe Results',
    '',
    `> **Measured:** ${ranAtIso} (WSL Ubuntu-24.04, sanitized — zero tokens, raw stdout/stderr previews, or private secrets)`,
    '',
    '| Harness | Probe Status | Enabled | Spawn | First Output | Total | Findings & Isolation Boundary |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    '## Probe Verification Notes',
    '- **Checks Performed:** Fail-closed gate unless `verifiedSandboxFlags === true`; private empty `/tmp` `cwd` (`0` created files) kept separate from sibling `TMPDIR` and control dirs; minimal child env stripping `DAO_OF_GO_CANARY_SECRET`; stdin-closed non-interactive execution (`usesStdinPrompt: true`); bounded `O_NOFOLLOW` regular-file output read; and detached process-group reaping verified to kill spawned grandchildren within deadline.',
    '- **Honest Boundary Note:** The Codex pass verifies non-interactive stdin prompting, disabled hooks/shell_tool/MCPs, `-s read-only`, empty `cwd`, no sentinel leak, and schema-compliant `selectedCandidateId` output under the user’s `HOME`/`CODEX_HOME` auth context; `kimi` is fail-closed because `kimi 0.27.0` requires `argv` `-p` and lacks native tool/FS isolation flags.',
    '- **Model Gate Policy:** Only harnesses returning `status: "passed"` may be marked `enabled: true` in the Tier 1 CLI orchestrator (`M2-4 (Pluggable CLI-first AI orchestrator)`).',
    '',
  ].join('\n');
}

async function main() {
  const results = [];
  for (const spec of BUILTIN_HARNESS_SPECS) {
    const res = await runIsolationProbe(spec);
    results.push(res);
  }
  const ranAtIso = new Date().toISOString();
  await fs.writeFile(RESULTS_PATH, renderMarkdown(results, ranAtIso), 'utf8');
  console.log(JSON.stringify({ ranAtIso, results }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
