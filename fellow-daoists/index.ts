import {
  assertRoster,
  type CuratedPersona,
  type CuratedRosterCatalog,
  type PersonaRole,
} from './types.js';

export * from './types.js';

/**
 * Validates and returns a typed CuratedRosterCatalog from parsed JSON or untrusted input.
 */
export function parseRosterCatalog(raw: unknown): CuratedRosterCatalog {
  assertRoster(raw);
  return raw;
}

/**
 * Returns the single default Flow 2 mentor (Seventh-Peak Dry Master).
 */
export function getDefaultMentor(catalog: CuratedRosterCatalog): CuratedPersona {
  const mentor = catalog.mentors.find((entry) => entry.isDefault);
  if (!mentor) {
    throw new Error('Roster missing default Flow 2 mentor');
  }
  return mentor;
}

/**
 * Lists all personas belonging to the specified flow role.
 */
export function listPersonasByRole(
  catalog: CuratedRosterCatalog,
  role: PersonaRole,
): readonly CuratedPersona[] {
  return role === 'flow2_mentor' ? catalog.mentors.slice() : catalog.opponents.slice();
}

/**
 * Lists the launch-curated Flow 3 opponents (`selectionTier === 'core'`).
 */
export function getCoreOpponents(catalog: CuratedRosterCatalog): readonly CuratedPersona[] {
  return catalog.opponents.filter((entry) => entry.selectionTier === 'core');
}

/**
 * Lists reserve Flow 3 opponents staged outside the primary curated launch grid.
 */
export function getReserveOpponents(catalog: CuratedRosterCatalog): readonly CuratedPersona[] {
  return catalog.opponents.filter((entry) => entry.selectionTier === 'reserve');
}

/**
 * Finds any mentor or opponent by unique persona ID.
 */
export function getPersonaById(
  catalog: CuratedRosterCatalog,
  id: string,
): CuratedPersona | null {
  return (
    catalog.mentors.find((entry) => entry.id === id) ??
    catalog.opponents.find((entry) => entry.id === id) ??
    null
  );
}
