import type {
  PersonaMemoryArtifactPayload,
  PersonaMemoryItem,
  ThemeMode,
  UpdatePersonaMemoryRequest,
} from '@dao-of-go/shared';

export interface PersonaMemoryScope {
  readonly personaId: string;
  readonly theme: ThemeMode;
  readonly spoilerEligible: boolean;
}

export function buildPersonaMemoryScopeKey(scope: PersonaMemoryScope): string {
  return `${scope.personaId}:${scope.theme}:${scope.spoilerEligible ? 'spoilers' : 'safe'}`;
}

const MAX_PERSONA_MEMORIES = 24;

export function reducePersonaMemories(
  prev: PersonaMemoryArtifactPayload | null,
  incoming: {
    readonly gameId: string;
    readonly moments: readonly PersonaMemoryItem[];
    readonly personaDisplayName: string;
  },
  scope: PersonaMemoryScope,
): {
  readonly next: PersonaMemoryArtifactPayload;
  readonly changed: boolean;
  readonly whyChanged: string;
} {
  if (prev?.disabled) {
    return {
      next: prev,
      changed: false,
      whyChanged: `Memory disabled for persona "${scope.personaId}"`,
    };
  }

  const deletedSet = new Set(prev?.deletedMemoryIds ?? []);
  const suppressedSet = new Set(prev?.suppressedMemoryIds ?? []);
  const existing = prev?.memories ?? [];
  const byId = new Map<string, PersonaMemoryItem>();
  for (const item of existing) {
    if (!deletedSet.has(item.memoryId)) {
      byId.set(
        item.memoryId,
        suppressedSet.has(item.memoryId) ? { ...item, suppressed: true } : item,
      );
    }
  }

  let addedCount = 0;
  for (const candidate of incoming.moments) {
    if (deletedSet.has(candidate.memoryId)) continue;
    const prior = byId.get(candidate.memoryId);
    if (prior) {
      // Never overwrite player edits or suppression flags.
      if (prior.editedByPlayer || prior.suppressed) continue;
      if (prior.summary === candidate.summary) continue;
    }
    const hydrated = suppressedSet.has(candidate.memoryId)
      ? { ...candidate, suppressed: true }
      : candidate;
    byId.set(candidate.memoryId, hydrated);
    addedCount += 1;
  }

  if (addedCount === 0 && prev) {
    return {
      next: prev,
      changed: false,
      whyChanged: `No new persona memories from game ${incoming.gameId}`,
    };
  }

  const merged = Array.from(byId.values())
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-MAX_PERSONA_MEMORIES);

  const activeCount = merged.filter((m) => !m.suppressed).length;
  const distinctGames = new Set(merged.map((m) => m.sourceGameId)).size;
  const relationshipSummary =
    activeCount === 0
      ? `No active memories recorded with ${incoming.personaDisplayName} yet.`
      : `${activeCount} grounded memory item${activeCount === 1 ? '' : 's'} with ${incoming.personaDisplayName} across ${distinctGames} game${distinctGames === 1 ? '' : 's'}.`;

  return {
    next: {
      personaId: scope.personaId,
      theme: scope.theme,
      spoilerEligible: scope.spoilerEligible,
      disabled: prev?.disabled ?? false,
      memories: merged,
      ...(deletedSet.size > 0 ? { deletedMemoryIds: Array.from(deletedSet) } : {}),
      ...(suppressedSet.size > 0 ? { suppressedMemoryIds: Array.from(suppressedSet) } : {}),
      relationshipSummary,
      lastSurfacedMemoryIds: prev?.lastSurfacedMemoryIds ?? [],
    },
    changed: true,
    whyChanged: `Added/updated ${addedCount} grounded memory item(s) for ${incoming.personaDisplayName} from game ${incoming.gameId}`,
  };
}

export function applyPersonaMemoryMutation(
  current: PersonaMemoryArtifactPayload | null,
  scope: PersonaMemoryScope,
  mutation: UpdatePersonaMemoryRequest,
): PersonaMemoryArtifactPayload {
  const base: PersonaMemoryArtifactPayload = current ?? {
    personaId: scope.personaId,
    theme: scope.theme,
    spoilerEligible: scope.spoilerEligible,
    disabled: false,
    memories: [],
    relationshipSummary: `No active memories recorded for ${scope.personaId} yet.`,
    lastSurfacedMemoryIds: [],
  };

  let nextMemories = [...base.memories];
  const deletedSet = new Set(base.deletedMemoryIds ?? []);
  const suppressedSet = new Set(base.suppressedMemoryIds ?? []);

  if (mutation.editMemory) {
    const { memoryId, summary } = mutation.editMemory;
    nextMemories = nextMemories.map((m) =>
      m.memoryId === memoryId
        ? { ...m, summary: summary.trim(), editedByPlayer: true }
        : m,
    );
  }
  if (mutation.suppressMemoryId) {
    suppressedSet.add(mutation.suppressMemoryId);
    nextMemories = nextMemories.map((m) =>
      m.memoryId === mutation.suppressMemoryId ? { ...m, suppressed: true } : m,
    );
  }
  if (mutation.restoreMemoryId) {
    suppressedSet.delete(mutation.restoreMemoryId);
    nextMemories = nextMemories.map((m) =>
      m.memoryId === mutation.restoreMemoryId ? { ...m, suppressed: false } : m,
    );
  }
  if (mutation.deleteMemoryId) {
    deletedSet.add(mutation.deleteMemoryId);
    suppressedSet.delete(mutation.deleteMemoryId);
    nextMemories = nextMemories.filter((m) => m.memoryId !== mutation.deleteMemoryId);
  }

  const disabled = mutation.disabled ?? base.disabled;
  const activeCount = nextMemories.filter((m) => !m.suppressed).length;
  const relationshipSummary = disabled
    ? `Memory callbacks disabled for ${scope.personaId}.`
    : activeCount === 0
      ? `No active memories recorded for ${scope.personaId} yet.`
      : `${activeCount} active memory item${activeCount === 1 ? '' : 's'} preserved.`;

  return {
    ...base,
    disabled,
    memories: nextMemories,
    deletedMemoryIds: Array.from(deletedSet),
    suppressedMemoryIds: Array.from(suppressedSet),
    relationshipSummary,
  };
}

export function selectMemoriesForPrompt(
  payload: PersonaMemoryArtifactPayload | null,
  maxItems = 3,
): { readonly bullets: readonly string[]; readonly memoryIds: readonly string[] } {
  if (!payload || payload.disabled) return { bullets: [], memoryIds: [] };
  const active = payload.memories.filter((m) => !m.suppressed);
  if (active.length === 0) return { bullets: [], memoryIds: [] };
  const recentSet = new Set(payload.lastSurfacedMemoryIds);
  const fresh = active.filter((m) => !recentSet.has(m.memoryId));
  const pool = fresh.length > 0 ? fresh : active;
  const chosen = pool.slice(-maxItems);
  return {
    bullets: chosen.map((m) => `[${m.factVsFiction}] ${m.summary}`),
    memoryIds: chosen.map((m) => m.memoryId),
  };
}

export function selectMemoryBulletsForPrompt(
  payload: PersonaMemoryArtifactPayload | null,
  maxItems = 3,
): readonly string[] {
  return selectMemoriesForPrompt(payload, maxItems).bullets;
}
