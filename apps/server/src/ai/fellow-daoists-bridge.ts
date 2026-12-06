import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildNarrationPersona,
  buildRankOverrideFraming,
  type CuratedPersona,
  type CuratedRosterCatalog,
  DEFAULT_SPOILER_SETTINGS,
  filterEligibleHistory,
  getDefaultMentor,
  getPersonaById,
  type HumanSLProfile,
  type NarrationPersona,
  parseRosterCatalog,
  type RankOverrideFraming,
  type ReactionContext,
  type ReminiscencePack,
  resolvePersonaRankOnSwitch,
  resolveReactionContext,
  selectReminiscenceDirective,
  type SpoilerSettings,
  type ThemeMode,
} from '@dao-of-go/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROSTER_JSON_PATH = path.resolve(
  __dirname,
  '../../../../fellow-daoists/roster.v1.json',
);

export async function loadCuratedRosterFromDisk(
  rosterPath: string = DEFAULT_ROSTER_JSON_PATH,
): Promise<CuratedRosterCatalog> {
  const raw = JSON.parse(await fs.readFile(rosterPath, 'utf8')) as unknown;
  return parseRosterCatalog(raw);
}

export interface PersonaPromptContext {
  readonly persona: CuratedPersona;
  readonly narrationPersona: NarrationPersona;
  readonly rankFraming: RankOverrideFraming;
  readonly reminiscenceDirective: ReminiscencePack | null;
}

export function resolvePersonaPromptContext(input: {
  readonly catalog: CuratedRosterCatalog;
  readonly personaId: string;
  readonly effectiveRank: HumanSLProfile;
  readonly theme: ThemeMode;
  readonly spoilerSettings: SpoilerSettings;
  readonly playerName?: string;
}): PersonaPromptContext {
  const persona =
    getPersonaById(input.catalog, input.personaId) ?? getDefaultMentor(input.catalog);

  const narrationPersona = buildNarrationPersona(persona, input.theme);
  const rankFraming = buildRankOverrideFraming(persona, input.effectiveRank, {
    playerName: input.playerName,
    theme: input.theme,
  });
  const reminiscenceDirective = selectReminiscenceDirective(
    persona,
    input.spoilerSettings ?? DEFAULT_SPOILER_SETTINGS,
    input.theme,
  );

  return {
    persona,
    narrationPersona,
    rankFraming,
    reminiscenceDirective,
  };
}

export function switchPersonaKeepingRankOverride(
  catalog: CuratedRosterCatalog,
  nextPersonaId: string,
  explicitOverride: HumanSLProfile | null,
) {
  const nextPersona = getPersonaById(catalog, nextPersonaId);
  if (!nextPersona) {
    throw new Error(`Unknown curated persona "${nextPersonaId}"`);
  }
  const rankResolution = resolvePersonaRankOnSwitch(nextPersona, explicitOverride);
  return {
    persona: nextPersona,
    ...rankResolution,
  };
}

export { filterEligibleHistory, resolveReactionContext };
export type { ReactionContext };

const DEFAULT_OFF_SPOILER_PATTERNS = [
  /\bYun\s+Zhi\b/i,
  /\bMaster\s+Seventh\b/i,
  /\bEr\s+Gen\b/i,
  /\bBeyond\s+the\s+Timescape\b/i,
  /\bChronicle\s+of\s+the\s+Broken\s+Star\b/i,
  /\bYing\s+Ke\b/i,
  /\bSeven\s+Blood\s+Eyes\b/i,
  /\bViolet-Blue\b/i,
  /\bSea-Sealing\b/i,
];

const CLASSIC_XIANXIA_LEAK_PATTERNS = [
  /\bCultivation\b/i,
  /\bQi\s+Condensation\b/i,
  /\bNascent\s+Soul\b/i,
  /\bDaoist\b/i,
  /\bFellow\s+Daoist\b/i,
  /\bJunior\s+(Brother|Sister)\b/i,
  /\bSenior\s+(Brother|Sister)\b/i,
  /\bSeventh-Peak\b/i,
  /\bSoul-Sealing\b/i,
];

function findMatchedCallbackTheme(
  text: string,
  personaOrCatalog: CuratedPersona | CuratedRosterCatalog,
): boolean {
  const lower = text.toLowerCase();
  const personas: readonly CuratedPersona[] =
    'mentors' in personaOrCatalog
      ? [...personaOrCatalog.mentors, ...personaOrCatalog.opponents]
      : [personaOrCatalog];
  for (const p of personas) {
    if (!p.reminiscencePack) continue;
    for (const themeKeyword of p.reminiscencePack.callbackThemes) {
      if (themeKeyword.length >= 10 && lower.includes(themeKeyword.toLowerCase())) {
        return true;
      }
    }
  }
  return false;
}

export function textContainsXianxiaTerms(text: string): boolean {
  return CLASSIC_XIANXIA_LEAK_PATTERNS.some((pattern) => pattern.test(text));
}

export function containsSpoilerOrLoreTerms(
  text: string,
  personaOrCatalog: CuratedPersona | CuratedRosterCatalog,
): boolean {
  if (DEFAULT_OFF_SPOILER_PATTERNS.some((pattern) => pattern.test(text))) {
    return true;
  }
  return findMatchedCallbackTheme(text, personaOrCatalog);
}

/**
 * Runtime safety guard checking AI output text before storing or returning to clients
 * when Spoiler Mode is OFF or Classic theme is active.
 */
export function detectOutputLeakage(
  text: string,
  personaOrCatalog: CuratedPersona | CuratedRosterCatalog,
  spoilerSettings: SpoilerSettings,
  theme: ThemeMode,
): string | null {
  if (theme === 'classic' && textContainsXianxiaTerms(text)) {
    return 'Classic mode output contained cultivation term';
  }
  if (spoilerSettings.spoilersEnabled !== true || theme === 'classic') {
    if (DEFAULT_OFF_SPOILER_PATTERNS.some((pattern) => pattern.test(text))) {
      return 'Spoiler-OFF output contained gated lore term';
    }
    if (findMatchedCallbackTheme(text, personaOrCatalog)) {
      return 'Spoiler-OFF output echoed gated reminiscence callback theme';
    }
  }
  return null;
}
