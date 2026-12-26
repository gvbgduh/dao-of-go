export interface DrivingModelLabelInput {
  readonly providerId?: string | null;
  readonly model?: string | null;
  readonly thinkingLevel?: string | null;
}

const EFFORT_SUFFIX_RE = /^(.+)-(none|low|medium|high|xhigh|max)$/i;

const KNOWN_MODEL_LABELS: Readonly<Record<string, string>> = {
  'gpt-6.3-astra': 'Astra 6.3',
  'gpt-6.2-astra': 'Astra 6.2',
  'gpt-6.2-sol': 'Sol 6.2',
  'gemini-4-neon': 'Gemini Neon',
  'gemini-4-carbon': 'Gemini Carbon',
  'gemini-helium': 'Gemini Helium',
  'gemini-4-hydrogen': 'Gemini Hydrogen',
  'claude-opus-5-5': 'Opus 5.5',
  'claude-sonnet-5-5': 'Sonnet 5.5',
  'scripted-demo-v1': 'Offline Demo',
};

const KNOWN_PROVIDER_LABELS: Readonly<Record<string, string>> = {
  codex: 'Codex',
  agy: 'AGY',
  ollama: 'Ollama',
  ollama_local: 'Ollama',
  openai_api: 'OpenAI API',
  anthropic_api: 'Anthropic API',
  offline_demo: 'Offline Demo',
  claude: 'Claude',
  kimi: 'Kimi',
  pi: 'Pi',
};

export function formatDrivingModelLabel(input: DrivingModelLabelInput): string | null {
  const rawModel = input.model?.trim() ?? '';
  const rawProvider = input.providerId?.trim() ?? '';
  const rawLevel = input.thinkingLevel?.trim().toLowerCase() ?? '';

  let baseModel = rawModel;
  let parsedSuffixLevel = '';
  if (rawModel) {
    const match = EFFORT_SUFFIX_RE.exec(rawModel);
    if (match?.[1] && match[2]) {
      baseModel = match[1];
      parsedSuffixLevel = match[2].toLowerCase();
    }
  }

  let label = '';
  if (baseModel) {
    const lowerBase = baseModel.toLowerCase();
    label = KNOWN_MODEL_LABELS[lowerBase] ?? baseModel;
  } else if (rawProvider) {
    const lowerProv = rawProvider.toLowerCase();
    label = KNOWN_PROVIDER_LABELS[lowerProv] ?? rawProvider;
  } else {
    return null;
  }

  const effectiveLevel =
    rawLevel === 'none'
      ? ''
      : rawLevel
        ? rawLevel
        : parsedSuffixLevel && parsedSuffixLevel !== 'none'
          ? parsedSuffixLevel
          : '';

  if (effectiveLevel && label !== 'Offline Demo') {
    return `${label} · ${effectiveLevel}`;
  }
  return label;
}
