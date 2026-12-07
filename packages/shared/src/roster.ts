import {
  assertRoster,
  buildNarrationPersona,
  buildRankOverrideFraming,
  compareHumanSLRanks,
  DEFAULT_SPOILER_SETTINGS,
  filterEligibleHistory,
  getCoreOpponents,
  getDefaultMentor,
  getPersonaById,
  getReserveOpponents,
  listPersonasByRole,
  parseRosterCatalog,
  resolveHumanSLProfile,
  resolvePersonaRankOnSwitch,
  resolveReactionContext,
  selectReminiscenceDirective,
  type CuratedPersona,
  type CuratedRosterCatalog,
  type EligibleHistoryEntry,
  type NarrationPersona,
  type PersonaRankResolution,
  type PersonaRole,
  type RankOverrideFraming,
  type ReactionContext,
  type ReminiscencePack,
} from '@dao-of-go/fellow-daoists';
import type { HumanSLProfile, PublicRosterSummary, SpoilerSettings, ThemeMode } from './types.js';

export type {
  CuratedPersona,
  CuratedRosterCatalog,
  EligibleHistoryEntry,
  NarrationPersona,
  PersonaRankResolution,
  PersonaRole,
  RankOverrideFraming,
  ReactionContext,
  ReminiscencePack,
};

export {
  assertRoster,
  buildNarrationPersona,
  buildRankOverrideFraming,
  compareHumanSLRanks,
  DEFAULT_SPOILER_SETTINGS,
  filterEligibleHistory,
  getCoreOpponents,
  getDefaultMentor,
  getPersonaById,
  getReserveOpponents,
  listPersonasByRole,
  parseRosterCatalog,
  resolveHumanSLProfile,
  resolvePersonaRankOnSwitch,
  resolveReactionContext,
  selectReminiscenceDirective,
};

/**
 * Browser-safe public summary of the curated roster without exposing spoiler packs
 * or internal inspirationSource tags when Spoiler Mode is OFF.
 */
export function projectPublicRosterSummary(
  catalog: CuratedRosterCatalog,
  options?: { readonly theme?: ThemeMode; readonly spoilerSettings?: SpoilerSettings },
): PublicRosterSummary {
  const theme = options?.theme ?? 'xianxia';
  const spoilerSettings = options?.spoilerSettings ?? DEFAULT_SPOILER_SETTINGS;
  const project = (p: CuratedPersona) => ({
    id: p.id,
    role: p.role,
    isDefault: p.isDefault,
    selectionTier: p.selectionTier,
    name: theme === 'classic' ? p.classicCounterpartName : p.name,
    title: theme === 'classic' ? 'Go Mentor / Opponent' : p.title,
    bio: theme === 'classic' ? p.classicCounterpartBio : p.defaultSafe.bio,
    humanSLProfile: p.humanSLProfile as HumanSLProfile,
    playstyleBias: p.playstyleBias,
    recommendedBackdrop: p.recommendedBackdrop,
    hasReminiscenceAvailable:
      spoilerSettings.spoilersEnabled === true && theme === 'xianxia' && p.reminiscencePack !== null,
  });

  return {
    mentors: catalog.mentors.map(project),
    opponents: catalog.opponents.map(project),
  };
}
