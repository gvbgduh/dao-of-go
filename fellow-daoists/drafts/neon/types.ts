/**
 * Curated Fellow Daoists roster schema (Draft 1 — Neon).
 * Strictly erasableSyntaxOnly-compatible: uses `as const` arrays + union types (no TS `enum`s).
 */

export const HUMAN_SL_PROFILES = [
  'rank_20k',
  'rank_18k',
  'rank_16k',
  'rank_15k',
  'rank_13k',
  'rank_12k',
  'rank_10k',
  'rank_8k',
  'rank_5k',
  'rank_3k',
  'rank_1k',
  'rank_1d',
  'rank_2d',
  'rank_5d',
  'rank_9d',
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

export const BACKDROP_IDS = [
  'astral-starry-void',
  'dark-void-minimal',
  'nine-serenities-abyss',
  'moonlit-jade-pavilion',
  'classic-obsidian-zen',
] as const;
export type BackdropId = (typeof BACKDROP_IDS)[number];

export type PersonaRole = 'flow2_mentor' | 'flow3_opponent';

export interface InspirationSource {
  readonly kind: 'original' | 'inspired-by';
  readonly seriesId: string | null;
  readonly seriesLabel?: string;
  readonly archetypeNote: string;
}

export type TurnReactionHooks = Readonly<Record<TurnReactionKey, string>>;

export interface DefaultSafePersonaContent {
  readonly bio: string;
  readonly speechStyle: string;
  readonly signatureVerbalTics: readonly [string, string, ...string[]];
  readonly turnReactions: TurnReactionHooks;
  readonly sampleOpenerLine: string;
  readonly sampleBlunderRoast: string;
}

export interface ReminiscencePack {
  readonly seriesId: string;
  readonly spoilerGated: boolean;
  /** Prompt-level callback directive injected ONLY when Settings -> Spoiler Mode = ON. Series IDs are content tags, not permission gates. */
  readonly promptDirective: string;
  readonly callbackThemes: readonly string[];
}

export interface CuratedPersona {
  readonly id: string;
  readonly role: PersonaRole;
  readonly isDefault?: boolean;
  readonly name: string;
  readonly title: string;
  readonly inspirationSource: InspirationSource;
  readonly classicCounterpartName: string;
  readonly classicCounterpartBio: string;
  readonly humanSLProfile: HumanSLProfile;
  readonly playstyleBias: PlaystyleBias;
  readonly recommendedBackdrop: BackdropId;
  readonly defaultSafe: DefaultSafePersonaContent;
  readonly reminiscencePack: ReminiscencePack | null;
}

export interface CuratedRosterCatalog {
  readonly schemaVersion: 1;
  readonly spoilerPolicy: 'default_off_strict_separation';
  readonly mentors: readonly CuratedPersona[];
  readonly opponents: readonly CuratedPersona[];
}

/**
 * Maps KataGo TurnAssessment v1 (moveQuality + tacticalFacts) onto TurnReactionKey.
 * Huge captures or active ko fights take priority for dramatic banter escalation.
 */
export function resolveTurnReactionKey(input: {
  moveQuality: 'brilliant' | 'good' | 'inaccuracy' | 'mistake' | 'blunder' | null;
  capturedCount: number;
  isKoFight: boolean;
}): TurnReactionKey | null {
  if (input.isKoFight || input.capturedCount >= 4) return 'hugeCaptureOrKo';
  return input.moveQuality;
}

/** Single default-off user override. No reading log, completion check or series allowlist. */
export function selectReminiscenceDirective(
  persona: CuratedPersona,
  spoilerSettings: { readonly spoilersEnabled: boolean } = { spoilersEnabled: false },
): ReminiscencePack | null {
  if (spoilerSettings.spoilersEnabled !== true) return null;
  const pack = persona.reminiscencePack;
  if (!pack || pack.spoilerGated !== true) return null;
  return pack;
}
