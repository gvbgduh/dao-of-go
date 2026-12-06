/**
 * Converged Fellow Daoists curated character roster schema & runtime helpers.
 * Strictly erasableSyntaxOnly-compatible: zero TypeScript enums, zero Node-only dependencies.
 */

export const HUMAN_SL_PROFILES = [
  'rank_20k', 'rank_19k', 'rank_18k', 'rank_17k', 'rank_16k', 'rank_15k', 'rank_14k',
  'rank_13k', 'rank_12k', 'rank_11k', 'rank_10k', 'rank_9k', 'rank_8k', 'rank_7k',
  'rank_6k', 'rank_5k', 'rank_4k', 'rank_3k', 'rank_2k', 'rank_1k',
  'rank_1d', 'rank_2d', 'rank_3d', 'rank_4d', 'rank_5d', 'rank_6d', 'rank_7d', 'rank_8d', 'rank_9d',
] as const;
export type HumanSLProfile = (typeof HUMAN_SL_PROFILES)[number];

export const PLAYSTYLE_BIASES = [
  'territory',
  'moyo',
  'aggressive_fight',
  'trickster',
  'balanced',
] as const;
export type PlaystyleBias = (typeof PLAYSTYLE_BIASES)[number];

export const TURN_REACTION_KEYS = [
  'brilliant',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
  'hugeCaptureOrKo',
] as const;
export type TurnReactionKey = (typeof TURN_REACTION_KEYS)[number];
export type MoveQuality = Exclude<TurnReactionKey, 'hugeCaptureOrKo'>;

export const BACKDROP_IDS = [
  'astral-starry-void',
  'dark-void-minimal',
  'nine-serenities-abyss',
  'moonlit-jade-pavilion',
  'classic-obsidian-zen',
] as const;
export type BackdropId = (typeof BACKDROP_IDS)[number];

export type PersonaRole = 'flow2_mentor' | 'flow3_opponent';
export type SelectionTier = 'core' | 'reserve';
export type ThemeMode = 'xianxia' | 'classic';

export interface SpoilerSettings {
  readonly spoilersEnabled: boolean;
}

export const DEFAULT_SPOILER_SETTINGS: SpoilerSettings = Object.freeze({
  spoilersEnabled: false,
});

export type InspirationSource =
  | { readonly kind: 'original'; readonly seriesId: null; readonly archetypeNote: string }
  | { readonly kind: 'inspired-by'; readonly seriesId: string; readonly archetypeNote: string };

export interface DefaultSafePersonaContent {
  readonly bio: string;
  readonly speechStyle: string;
  readonly signatureVerbalTics: readonly [string, string] | readonly [string, string, string];
  /** Role- and persona-specific generation directives; never a canned dialogue bank. */
  readonly turnReactions: Readonly<Record<TurnReactionKey, string>>;
  /** Non-binding style demonstrations illustrating voice cadence and comic framing. */
  readonly styleExamples: Readonly<Record<TurnReactionKey, string>>;
  readonly sampleOpenerLine: string;
  readonly sampleBlunderRoast: string;
}

export interface ReminiscencePack {
  readonly seriesId: string;
  readonly spoilerGated: true;
  /** Editorial direction only when Spoiler Mode is ON; never ships late-story plot text. */
  readonly promptDirective: string;
  readonly callbackThemes: readonly string[];
  readonly status: 'metadata_only';
  /** Optional content tags; never reading prerequisites or second permission locks. */
  readonly bookIds: readonly string[];
}

export interface CuratedPersona {
  readonly id: string;
  readonly role: PersonaRole;
  readonly isDefault: boolean;
  readonly selectionTier: SelectionTier;
  readonly name: string;
  readonly title: string;
  readonly inspirationSource: InspirationSource;
  readonly classicCounterpartName: string;
  readonly classicCounterpartBio: string;
  /** Role preset only; resolve explicit player setup overrides before engine initialization. */
  readonly humanSLProfile: HumanSLProfile;
  readonly playstyleBias: PlaystyleBias;
  readonly recommendedBackdrop: BackdropId;
  readonly dialogueMode: 'llm_generated';
  readonly examplesAreNonBinding: true;
  readonly defaultSafe: DefaultSafePersonaContent;
  readonly reminiscencePack: ReminiscencePack | null;
}

export interface ExpansionRequest {
  readonly id: string;
  readonly seriesId: string;
  readonly status: 'source_review_required';
  readonly scope: string;
  readonly notes: string;
}

export interface CuratedRosterCatalog {
  readonly schemaVersion: 1;
  readonly spoilerPolicy: 'default_off_strict_separation';
  readonly dialoguePolicy: 'generated_from_directives_examples_only';
  readonly rankPolicy: 'persona_preset_with_player_override';
  readonly mentors: readonly CuratedPersona[];
  readonly opponents: readonly CuratedPersona[];
  readonly expansionRequests: readonly ExpansionRequest[];
}

export type RankOverrideMode = 'preset' | 'go_easy' | 'push_harder';

export interface PersonaRankResolution {
  readonly effectiveRank: HumanSLProfile;
  readonly explicitOverride: HumanSLProfile | null;
}

export interface RankOverrideFraming {
  readonly presetRank: HumanSLProfile;
  readonly effectiveRank: HumanSLProfile;
  readonly mode: RankOverrideMode;
  readonly rankDelta: number;
  readonly uiLabel: string | null;
  readonly narrationCue: string | null;
}

export interface ReactionContext {
  readonly quality: MoveQuality | null;
  readonly event: 'hugeCaptureOrKo' | null;
}

export interface EligibleHistoryEntry {
  readonly id: string;
  readonly containsReminiscenceLore?: boolean;
}

export type NarrationPersona =
  | {
      readonly name: string;
      readonly bio: string;
      readonly role: PersonaRole;
      readonly instructions: string;
    }
  | {
      readonly name: string;
      readonly title: string;
      readonly role: PersonaRole;
      readonly instructions: string;
      readonly bio: string;
      readonly speechStyle: string;
      readonly signatureVerbalTics: readonly string[];
      readonly turnReactions: Readonly<Record<TurnReactionKey, string>>;
      readonly styleExamples: Readonly<Record<TurnReactionKey, string>>;
      readonly sampleOpenerLine: string;
      readonly sampleBlunderRoast: string;
    };

function getRankIndex(rank: HumanSLProfile): number {
  const index = HUMAN_SL_PROFILES.indexOf(rank);
  if (index < 0) {
    throw new Error('Invalid Human-SL rank');
  }
  return index;
}

/**
 * Compares two KataGo Human-SL profiles along the 29-tier ladder (rank_20k = 0 .. rank_9d = 28).
 */
export function compareHumanSLRanks(a: HumanSLProfile, b: HumanSLProfile): number {
  return getRankIndex(a) - getRankIndex(b);
}

/**
 * Resolves the effective Human-SL rank from a persona preset and an optional player override.
 */
export function resolveHumanSLProfile(
  persona: CuratedPersona,
  override?: HumanSLProfile | null,
): HumanSLProfile {
  const effective = override ?? persona.humanSLProfile;
  getRankIndex(effective);
  return effective;
}

/**
 * Preserves an explicit setup override when switching personas; null/undefined restores the new persona preset.
 */
export function resolvePersonaRankOnSwitch(
  nextPersona: CuratedPersona,
  explicitOverride?: HumanSLProfile | null,
): PersonaRankResolution {
  const normalizedOverride = explicitOverride ?? null;
  return {
    effectiveRank: resolveHumanSLProfile(nextPersona, normalizedOverride),
    explicitOverride: normalizedOverride,
  };
}

/**
 * Produces playful UI framing and a grounded narration cue when a player overrides
 * a persona's preset Human-SL rank (e.g., asking a high-dan senior to go easy).
 */
export function buildRankOverrideFraming(
  persona: CuratedPersona,
  effectiveRank: HumanSLProfile,
  options?: { readonly playerName?: string; readonly theme?: ThemeMode },
): RankOverrideFraming {
  const presetRank = persona.humanSLProfile;
  const rankDelta = compareHumanSLRanks(effectiveRank, presetRank);
  const theme = options?.theme ?? 'xianxia';

  if (rankDelta === 0) {
    return {
      presetRank,
      effectiveRank,
      mode: 'preset',
      rankDelta: 0,
      uiLabel: null,
      narrationCue: null,
    };
  }

  if (rankDelta < 0) {
    const target = options?.playerName?.trim() || (theme === 'classic' ? 'me' : 'this junior');
    return {
      presetRank,
      effectiveRank,
      mode: 'go_easy',
      rankDelta,
      uiLabel: `Please go easy on ${target}`,
      narrationCue:
        theme === 'classic'
          ? `The player asked you to dial down your playing strength to ${effectiveRank} ("Please go easy on ${target}"). Acknowledge the gentler pace warmly without losing coaching focus or inventing board facts.`
          : `The player formally requested restraint ("Please go easy on ${target}"), dialing strength from ${presetRank} to ${effectiveRank}. Play along in-character with dry restraint and unhurried patience; invent no canon lore or unverified tactics.`,
    };
  }

  return {
    presetRank,
    effectiveRank,
    mode: 'push_harder',
    rankDelta,
    uiLabel: 'No holding back',
    narrationCue:
      theme === 'classic'
        ? `The player raised your playing strength from ${presetRank} to ${effectiveRank} ("No holding back"). Meet the sharper challenge cleanly with plain Go clarity.`
        : `The player asked you to stop holding back ("No holding back"), raising strength from ${presetRank} to ${effectiveRank}. Rise to the sharper challenge in-character without inventing canon lore or unverified tactics.`,
  };
}

/**
 * Preserves engine-assessed move quality independently alongside tactical capture/ko events
 * so a large capture or active ko never masks a blunder or unknown verdict.
 */
export function resolveReactionContext(
  input: { moveQuality: MoveQuality | null; capturedCount: number; isKoFight: boolean },
  largeCaptureThreshold = 4,
): ReactionContext {
  if (!Number.isInteger(input.capturedCount) || input.capturedCount < 0) {
    throw new Error('Invalid captured count');
  }
  if (!Number.isInteger(largeCaptureThreshold) || largeCaptureThreshold < 1) {
    throw new Error('Invalid capture threshold');
  }
  return {
    quality: input.moveQuality,
    event:
      input.isKoFight || input.capturedCount >= largeCaptureThreshold
        ? 'hugeCaptureOrKo'
        : null,
  };
}

/**
 * Single default-OFF spoiler gate. Returns editorial reminiscence metadata only when
 * spoilersEnabled === true and theme === 'xianxia'; series/book tags never act as secondary locks.
 */
export function selectReminiscenceDirective(
  persona: CuratedPersona,
  settings: SpoilerSettings = DEFAULT_SPOILER_SETTINGS,
  theme: ThemeMode = 'xianxia',
): ReminiscencePack | null {
  const pack = persona.reminiscencePack;
  if (settings?.spoilersEnabled !== true || theme !== 'xianxia' || !pack) {
    return null;
  }
  if (
    pack.spoilerGated !== true ||
    persona.inspirationSource.kind !== 'inspired-by' ||
    persona.inspirationSource.seriesId !== pack.seriesId
  ) {
    return null;
  }
  return pack;
}

/**
 * Filters narration history when Spoiler Mode is OFF or Classic theme is active so
 * previously unlocked reminiscence turns do not bleed back into replay or subsequent prompts.
 */
export function filterEligibleHistory<T extends EligibleHistoryEntry>(
  entries: readonly T[],
  settings: SpoilerSettings = DEFAULT_SPOILER_SETTINGS,
  theme: ThemeMode = 'xianxia',
): readonly T[] {
  if (settings?.spoilersEnabled === true && theme === 'xianxia') {
    return entries.slice();
  }
  return entries.filter((entry) => !entry.containsReminiscenceLore);
}

function projectHooks(
  hooks: Readonly<Record<TurnReactionKey, string>>,
): Readonly<Record<TurnReactionKey, string>> {
  return {
    brilliant: hooks.brilliant,
    good: hooks.good,
    inaccuracy: hooks.inaccuracy,
    mistake: hooks.mistake,
    blunder: hooks.blunder,
    hugeCaptureOrKo: hooks.hugeCaptureOrKo,
  };
}

/**
 * Safe field-whitelisted prompt projection. Never serializes inspirationSource,
 * reminiscencePack, or unexpected keys into LLM prompts; isolates Classic mode completely.
 */
export function buildNarrationPersona(
  persona: CuratedPersona,
  theme: ThemeMode,
): NarrationPersona {
  const baseRule =
    'Generate fresh dialogue from these style directions. Examples are non-binding demonstrations, not lines to recite. Use only provided Go facts and eligible match history; invent no novel facts or board tactics.';

  if (theme === 'classic') {
    return {
      name: persona.classicCounterpartName,
      bio: persona.classicCounterpartBio,
      role: persona.role,
      instructions: `${baseRule} Use clear Go language without cultivation or novel references.`,
    };
  }

  return {
    name: persona.name,
    title: persona.title,
    role: persona.role,
    instructions: `${baseRule} Use only this surface persona. Do not infer a canonical identity or retrieve lore.`,
    bio: persona.defaultSafe.bio,
    speechStyle: persona.defaultSafe.speechStyle,
    signatureVerbalTics: persona.defaultSafe.signatureVerbalTics.slice(0, 3),
    turnReactions: projectHooks(persona.defaultSafe.turnReactions),
    styleExamples: projectHooks(persona.defaultSafe.styleExamples),
    sampleOpenerLine: persona.defaultSafe.sampleOpenerLine,
    sampleBlunderRoast: persona.defaultSafe.sampleBlunderRoast,
  };
}

function fail(where: string): never {
  throw new Error(`Invalid roster: ${where}`);
}

function asRecord(value: unknown, where: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(where);
  }
  return value as Record<string, unknown>;
}

function assertExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
  where: string,
): void {
  if (Object.keys(value).length !== keys.length || keys.some((k) => !(k in value))) {
    fail(`${where} fields`);
  }
}

function assertNonEmptyString(value: unknown, where: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim()) {
    fail(where);
  }
}

function assertOneOf(value: unknown, choices: readonly unknown[], where: string): void {
  if (!choices.includes(value)) {
    fail(where);
  }
}

function assertStringArray(
  value: unknown,
  where: string,
  min = 0,
): asserts value is string[] {
  if (!Array.isArray(value) || value.length < min) {
    fail(where);
  }
  value.forEach((item: unknown) => assertNonEmptyString(item, where));
}

/**
 * Full structural and cross-field validation for the converged roster catalog.
 */
export function assertRoster(value: unknown): asserts value is CuratedRosterCatalog {
  const root = asRecord(value, 'root');
  assertExactKeys(
    root,
    [
      'schemaVersion',
      'spoilerPolicy',
      'dialoguePolicy',
      'rankPolicy',
      'mentors',
      'opponents',
      'expansionRequests',
    ],
    'root',
  );
  assertOneOf(root.schemaVersion, [1], 'schemaVersion');
  assertOneOf(root.spoilerPolicy, ['default_off_strict_separation'], 'spoilerPolicy');
  assertOneOf(
    root.dialoguePolicy,
    ['generated_from_directives_examples_only'],
    'dialoguePolicy',
  );
  assertOneOf(root.rankPolicy, ['persona_preset_with_player_override'], 'rankPolicy');

  if (!Array.isArray(root.mentors) || root.mentors.length < 4 || !Array.isArray(root.opponents)) {
    fail('role arrays');
  }

  const ids = new Set<string>();
  let defaultMentorCount = 0;
  let coreOpponentCount = 0;

  for (const [expectedRole, list] of [
    ['flow2_mentor', root.mentors],
    ['flow3_opponent', root.opponents],
  ] as const) {
    for (const rawPersona of list) {
      const p = asRecord(rawPersona, 'persona');
      assertExactKeys(
        p,
        [
          'id',
          'role',
          'isDefault',
          'selectionTier',
          'name',
          'title',
          'inspirationSource',
          'classicCounterpartName',
          'classicCounterpartBio',
          'humanSLProfile',
          'playstyleBias',
          'recommendedBackdrop',
          'dialogueMode',
          'examplesAreNonBinding',
          'defaultSafe',
          'reminiscencePack',
        ],
        'persona',
      );
      for (const field of ['id', 'name', 'title', 'classicCounterpartName', 'classicCounterpartBio']) {
        assertNonEmptyString(p[field], field);
      }
      const id = p.id as string;
      if (!/^[a-z][a-z0-9-]+$/.test(id) || ids.has(id)) {
        fail('unique id');
      }
      ids.add(id);

      assertOneOf(p.role, [expectedRole], 'role');
      assertOneOf(p.isDefault, [true, false], 'isDefault');
      assertOneOf(p.selectionTier, ['core', 'reserve'], 'selectionTier');

      if (p.isDefault) {
        if (
          expectedRole !== 'flow2_mentor' ||
          id !== 'mentor-seventh-peak-master' ||
          p.selectionTier !== 'core'
        ) {
          fail('default mentor');
        }
        defaultMentorCount++;
      }
      if (expectedRole === 'flow3_opponent' && p.selectionTier === 'core') {
        coreOpponentCount++;
      }

      assertOneOf(p.humanSLProfile, HUMAN_SL_PROFILES, 'rank');
      assertOneOf(p.playstyleBias, PLAYSTYLE_BIASES, 'bias');
      assertOneOf(p.recommendedBackdrop, BACKDROP_IDS, 'backdrop');
      assertOneOf(p.dialogueMode, ['llm_generated'], 'dialogueMode');
      assertOneOf(p.examplesAreNonBinding, [true], 'examplesAreNonBinding');

      const source = asRecord(p.inspirationSource, 'source');
      assertExactKeys(source, ['kind', 'seriesId', 'archetypeNote'], 'source');
      assertOneOf(source.kind, ['original', 'inspired-by'], 'source kind');
      assertNonEmptyString(source.archetypeNote, 'source note');
      if (source.kind === 'original') {
        if (source.seriesId !== null || p.reminiscencePack !== null) {
          fail('original source');
        }
      } else {
        assertNonEmptyString(source.seriesId, 'seriesId');
      }

      const safe = asRecord(p.defaultSafe, 'defaultSafe');
      assertExactKeys(
        safe,
        [
          'bio',
          'speechStyle',
          'signatureVerbalTics',
          'turnReactions',
          'styleExamples',
          'sampleOpenerLine',
          'sampleBlunderRoast',
        ],
        'defaultSafe',
      );
      for (const field of ['bio', 'speechStyle', 'sampleOpenerLine', 'sampleBlunderRoast']) {
        assertNonEmptyString(safe[field], field);
      }
      assertStringArray(safe.signatureVerbalTics, 'tics', 2);
      if (safe.signatureVerbalTics.length > 3) {
        fail('tics maximum');
      }

      for (const field of ['turnReactions', 'styleExamples']) {
        const hooks = asRecord(safe[field], field);
        assertExactKeys(hooks, TURN_REACTION_KEYS, field);
        for (const key of TURN_REACTION_KEYS) {
          assertNonEmptyString(hooks[key], `${field}.${key}`);
        }
      }

      if (p.reminiscencePack !== null) {
        const pack = asRecord(p.reminiscencePack, 'pack');
        assertExactKeys(
          pack,
          ['seriesId', 'spoilerGated', 'promptDirective', 'callbackThemes', 'status', 'bookIds'],
          'pack',
        );
        assertNonEmptyString(pack.seriesId, 'pack series');
        if (pack.seriesId !== source.seriesId || source.kind !== 'inspired-by') {
          fail('pack source mismatch');
        }
        assertOneOf(pack.spoilerGated, [true], 'spoilerGated');
        assertNonEmptyString(pack.promptDirective, 'pack directive');
        assertStringArray(pack.callbackThemes, 'callback themes', 1);
        assertStringArray(pack.bookIds, 'bookIds');
        if (new Set(pack.bookIds).size !== pack.bookIds.length) {
          fail('duplicate bookIds');
        }
        assertOneOf(pack.status, ['metadata_only'], 'pack status');
      }
    }
  }

  if (defaultMentorCount !== 1 || coreOpponentCount < 10 || coreOpponentCount > 12) {
    fail('roster counts');
  }

  if (!Array.isArray(root.expansionRequests)) {
    fail('expansionRequests');
  }
  const requestIds = new Set<string>();
  root.expansionRequests.forEach((rawRequest: unknown) => {
    const request = asRecord(rawRequest, 'expansion');
    assertExactKeys(request, ['id', 'seriesId', 'status', 'scope', 'notes'], 'expansion');
    for (const field of ['id', 'seriesId', 'scope', 'notes']) {
      assertNonEmptyString(request[field], field);
    }
    assertOneOf(request.status, ['source_review_required'], 'expansion status');
    const id = request.id as string;
    if (ids.has(id) || requestIds.has(id)) {
      fail('duplicate expansion id');
    }
    requestIds.add(id);
  });
}
