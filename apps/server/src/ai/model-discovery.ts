import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AiModelOption, AiProviderId } from '@dao-of-go/shared';
import { resolveBinaryPath } from './cli-runner.js';

export const THINKING_LEVEL_ORDER: readonly string[] = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];

const EFFORT_SUFFIX_RE = /^(.+)-(none|low|medium|high|xhigh|max)$/i;
const EFFORT_LABEL_SUFFIX_RE = /\s*\((?:none|low|medium|high|xhigh|max)\)\s*$/i;

export function parseEffortSuffixedModelId(
  id: string,
): { readonly baseId: string; readonly level: string } | null {
  const match = EFFORT_SUFFIX_RE.exec(id.trim());
  if (!match || !match[1] || !match[2]) return null;
  return { baseId: match[1], level: match[2].toLowerCase() };
}

function sortThinkingLevels(levels: readonly string[]): readonly string[] {
  return [...levels].sort((a, b) => {
    const ai = THINKING_LEVEL_ORDER.indexOf(a);
    const bi = THINKING_LEVEL_ORDER.indexOf(b);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
}

const AGY_FALLBACK_MODELS: readonly AiModelOption[] = [
  { id: 'gemini-4-neon', label: 'Gemini Neon', supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'gemini-4-carbon', label: 'Gemini Carbon', supportedThinkingLevels: ['low', 'medium', 'high'] },
  { id: 'gemini-helium', label: 'Gemini Helium', supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen', supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', supportedThinkingLevels: ['low', 'medium', 'high'] },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', supportedThinkingLevels: ['low', 'medium', 'high'] },
];

const CODEX_FALLBACK_MODELS: readonly AiModelOption[] = [
  {
    id: 'gpt-6.3-astra',
    label: 'GPT-6.3-Astra',
    supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
  {
    id: 'gpt-6.2-sol',
    label: 'GPT-6.2-Sol',
    supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
  {
    id: 'gpt-6.2-astra',
    label: 'GPT-6.2-Astra',
    supportedThinkingLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
];

const CLAUDE_MODELS: readonly AiModelOption[] = [
  { id: 'sonnet', label: 'Claude Sonnet' },
  { id: 'opus', label: 'Claude Opus' },
  { id: 'haiku', label: 'Claude Haiku' },
];

const OPENAI_API_MODELS: readonly AiModelOption[] = [
  {
    id: 'gpt-4.1-mini',
    label: 'GPT-4.1 Mini',
    supportedThinkingLevels: ['low', 'medium', 'high'],
  },
  {
    id: 'gpt-4.1',
    label: 'GPT-4.1',
    supportedThinkingLevels: ['low', 'medium', 'high'],
  },
  {
    id: 'o4-mini',
    label: 'o4-mini',
    supportedThinkingLevels: ['low', 'medium', 'high'],
  },
];

const ANTHROPIC_API_MODELS: readonly AiModelOption[] = [
  { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
  { id: 'claude-opus-4-1', label: 'Claude Opus 4.1' },
  { id: 'claude-3-5-haiku-latest', label: 'Claude Haiku 3.5' },
];

function isAllowedCatalogModel(id: string): boolean {
  const lower = id.trim().toLowerCase();
  if (!lower) return false;
  if (lower.includes('fable')) return false;
  if (lower.startsWith('gemini-pro-orchestrator')) return false;
  if (lower === 'codex-auto-review') return false;
  return true;
}

export function parseAgyModelsOutput(stdout: string): readonly AiModelOption[] {
  const seenRaw = new Set<string>();
  const families = new Map<string, { label: string; levels: string[]; rawByLevel: Record<string, string> }>();
  const standaloneIds = new Map<string, string>();
  const order: Array<{ readonly kind: 'family' | 'standalone'; readonly optionId: string }> = [];
  const emittedOrderIds = new Set<string>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('Fetching available models')) continue;
    const match = /^([a-zA-Z0-9._:-]+)(?:\t|\s{2,})(.+)$/.exec(line);
    const id = ((match ? match[1] : line.split(/\s+/)[0]) ?? '').trim();
    const rawLabel = ((match ? match[2] : id) ?? id).trim();
    if (!isAllowedCatalogModel(id) || seenRaw.has(id)) continue;
    seenRaw.add(id);

    const parsed = parseEffortSuffixedModelId(id);
    if (parsed) {
      const cleanLabel = rawLabel.replace(EFFORT_LABEL_SUFFIX_RE, '').trim() || parsed.baseId;
      const existing = families.get(parsed.baseId);
      if (existing) {
        if (!existing.levels.includes(parsed.level)) existing.levels.push(parsed.level);
        existing.rawByLevel[parsed.level] = id;
      } else {
        families.set(parsed.baseId, {
          label: cleanLabel,
          levels: [parsed.level],
          rawByLevel: { [parsed.level]: id },
        });
        if (!emittedOrderIds.has(parsed.baseId)) {
          emittedOrderIds.add(parsed.baseId);
          order.push({ kind: 'family', optionId: parsed.baseId });
        }
      }
    } else {
      standaloneIds.set(id, rawLabel);
      if (!emittedOrderIds.has(id)) {
        emittedOrderIds.add(id);
        order.push({ kind: 'standalone', optionId: id });
      }
    }
  }
  return order.map((entry) => {
    const fam = families.get(entry.optionId);
    if (fam) {
      const rawMap: Record<string, string> = { ...fam.rawByLevel };
      const levels = fam.levels.slice();
      if (standaloneIds.has(entry.optionId) && !rawMap.none) {
        rawMap.none = entry.optionId;
        if (!levels.includes('none')) levels.push('none');
      }
      return {
        id: entry.optionId,
        label: fam.label,
        supportedThinkingLevels: sortThinkingLevels(levels),
        thinkingLevelModelIds: rawMap,
      };
    }
    const label = standaloneIds.get(entry.optionId) ?? entry.optionId;
    return { id: entry.optionId, label };
  });
}

export function parseCodexModelsCache(rawJson: string): readonly AiModelOption[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { models?: unknown }).models)) {
    return [];
  }
  const seen = new Set<string>();
  const options: AiModelOption[] = [];
  for (const entry of (parsed as { models: unknown[] }).models) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as {
      readonly slug?: unknown;
      readonly display_name?: unknown;
      readonly supported_reasoning_levels?: unknown;
    };
    const id = typeof item.slug === 'string' ? item.slug.trim() : '';
    if (!isAllowedCatalogModel(id) || seen.has(id)) continue;
    seen.add(id);
    const label = typeof item.display_name === 'string' && item.display_name.trim()
      ? item.display_name.trim()
      : id;
    const levels: string[] = [];
    if (Array.isArray(item.supported_reasoning_levels)) {
      for (const lvl of item.supported_reasoning_levels) {
        const effort = lvl && typeof lvl === 'object' ? (lvl as { effort?: unknown }).effort : null;
        if (typeof effort === 'string' && effort.trim() && !levels.includes(effort.trim())) {
          levels.push(effort.trim());
        }
      }
    }
    options.push({
      id,
      label,
      ...(levels.length > 0 ? { supportedThinkingLevels: levels } : {}),
    });
  }
  return options;
}

function runExecFile(binary: string, args: readonly string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const extraPath = '/home/gvbgduh/.local/bin';
    const currentPath = process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin';
    const pathValue = currentPath.includes(extraPath) ? currentPath : `${extraPath}:${currentPath}`;
    execFile(
      binary,
      args,
      {
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 256 * 1024,
        env: { ...process.env, PATH: pathValue },
      },
      (err, stdout) => {
        if (err) reject(err);
        else resolve(stdout);
      },
    );
  });
}

async function discoverAgyModels(): Promise<readonly AiModelOption[]> {
  try {
    const binary = await resolveBinaryPath(['agy'], ['/home/gvbgduh/.local/bin']);
    if (!binary) return AGY_FALLBACK_MODELS;
    const stdout = await runExecFile(binary, ['models'], 10_000);
    const parsed = parseAgyModelsOutput(stdout);
    return parsed.length > 0 ? parsed : AGY_FALLBACK_MODELS;
  } catch {
    return AGY_FALLBACK_MODELS;
  }
}

async function discoverCodexModels(): Promise<readonly AiModelOption[]> {
  const codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex');
  try {
    const raw = await fs.readFile(path.join(codexHome, 'models_cache.json'), 'utf8');
    const parsed = parseCodexModelsCache(raw);
    return parsed.length > 0 ? parsed : CODEX_FALLBACK_MODELS;
  } catch {
    return CODEX_FALLBACK_MODELS;
  }
}

async function discoverOllamaModels(): Promise<readonly AiModelOption[]> {
  const fallback: readonly AiModelOption[] = [
    { id: process.env.OLLAMA_MODEL?.trim() || 'qwen2.5:14b', label: process.env.OLLAMA_MODEL?.trim() || 'qwen2.5:14b' },
  ];
  const baseUrl = (process.env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1_500);
  try {
    const resp = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
    if (!resp.ok) return fallback;
    const data = (await resp.json()) as { readonly models?: ReadonlyArray<{ readonly name?: unknown }> };
    if (!Array.isArray(data?.models)) return fallback;
    const out: AiModelOption[] = [];
    const seen = new Set<string>();
    for (const item of data.models) {
      const name = typeof item?.name === 'string' ? item.name.trim() : '';
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push({ id: name, label: name });
    }
    return out.length > 0 ? out : fallback;
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverProviderModels(providerId: AiProviderId): Promise<readonly AiModelOption[]> {
  switch (providerId) {
    case 'agy':
      return discoverAgyModels();
    case 'codex':
      return discoverCodexModels();
    case 'claude':
      return CLAUDE_MODELS;
    case 'ollama':
      return discoverOllamaModels();
    case 'openai_api':
      return OPENAI_API_MODELS;
    case 'anthropic_api':
      return ANTHROPIC_API_MODELS;
    case 'offline_demo':
      return [{ id: 'scripted-demo-v1', label: 'Offline Scripted Demo' }];
    default:
      return [];
  }
}

export async function discoverAllProviderModels(
  providerIds: readonly AiProviderId[],
): Promise<Map<AiProviderId, readonly AiModelOption[]>> {
  const entries = await Promise.all(
    providerIds.map(async (id) => [id, await discoverProviderModels(id)] as const),
  );
  return new Map(entries);
}
