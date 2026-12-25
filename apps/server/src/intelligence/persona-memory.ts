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

const TOPIC_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'your',
  'you',
  'are',
  'was',
  'were',
  'have',
  'has',
  'had',
  'not',
  'but',
  'can',
  'will',
  'would',
  'should',
  'could',
  'what',
  'when',
  'where',
  'why',
  'how',
  'about',
  'into',
  'onto',
  'more',
  'less',
  'than',
  'then',
  'also',
  'just',
  'very',
  'some',
  'any',
]);

const SHORT_GO_TERMS = new Set(['ko', 'qi']);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tokenizeTopicQuery(queryText: string | undefined): {
  readonly asciiWords: readonly string[];
  readonly cjkTerms: readonly string[];
} {
  if (!queryText) return { asciiWords: [], cjkTerms: [] };
  const lower = queryText.toLowerCase();
  const asciiWords = new Set<string>();
  for (const match of lower.matchAll(/[a-z0-9]+/g)) {
    const word = match[0];
    if ((word.length >= 3 || SHORT_GO_TERMS.has(word)) && !TOPIC_STOP_WORDS.has(word)) {
      asciiWords.add(word);
    }
  }
  const cjkTerms = new Set<string>();
  for (const match of lower.matchAll(/\p{Unified_Ideograph}+/gu)) {
    const run = match[0];
    if (run.length === 1) {
      cjkTerms.add(run);
    } else {
      for (let i = 0; i <= run.length - 2; i += 1) {
        cjkTerms.add(run.slice(i, i + 2));
      }
    }
  }
  return { asciiWords: Array.from(asciiWords), cjkTerms: Array.from(cjkTerms) };
}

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
      whyChanged: `Memory disabled for ${incoming.personaDisplayName}`,
    };
  }

  const deletedSet = new Set(prev?.deletedMemoryIds ?? []);
  const suppressedSet = new Set(prev?.suppressedMemoryIds ?? []);
  const incomingIds = new Set(incoming.moments.map((m) => m.memoryId));
  const existing = prev?.memories ?? [];
  const byId = new Map<string, PersonaMemoryItem>();
  let prunedCount = 0;

  for (const item of existing) {
    if (deletedSet.has(item.memoryId)) continue;
    const isSuppressed = suppressedSet.has(item.memoryId) || item.suppressed === true;
    // Prune superseded unedited auto-generated memories from the same re-extracted game.
    if (
      item.sourceGameId === incoming.gameId &&
      !incomingIds.has(item.memoryId) &&
      !item.editedByPlayer &&
      !isSuppressed
    ) {
      prunedCount += 1;
      continue;
    }
    byId.set(item.memoryId, isSuppressed ? { ...item, suppressed: true } : item);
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

  if (addedCount === 0 && prunedCount === 0 && prev) {
    return {
      next: prev,
      changed: false,
      whyChanged: `No new memories for ${incoming.personaDisplayName}`,
    };
  }

  const allSorted = Array.from(byId.values()).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  // Always retain player-edited and suppressed memories so edits never revert and suppressions stay restorable.
  const protectedItems = allSorted.filter((m) => m.editedByPlayer || m.suppressed);
  const autoCap = Math.max(0, MAX_PERSONA_MEMORIES - protectedItems.length);
  const autoItems = allSorted
    .filter((m) => !m.editedByPlayer && !m.suppressed)
    .slice(autoCap === 0 ? allSorted.length : -autoCap);
  const merged = [...protectedItems, ...autoItems].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  const mergedIds = new Set(merged.map((m) => m.memoryId));
  const lastSurfacedMemoryIds = (prev?.lastSurfacedMemoryIds ?? []).filter((id) =>
    mergedIds.has(id),
  );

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
      lastSurfacedMemoryIds,
    },
    changed: true,
    whyChanged: `Updated ${addedCount + prunedCount} memory item${addedCount + prunedCount === 1 ? '' : 's'} for ${incoming.personaDisplayName}`,
  };
}

export function applyPersonaMemoryMutation(
  current: PersonaMemoryArtifactPayload | null,
  scope: PersonaMemoryScope,
  mutation: UpdatePersonaMemoryRequest,
  personaDisplayName?: string,
): PersonaMemoryArtifactPayload {
  const displayName = personaDisplayName?.trim() || scope.personaId;
  const base: PersonaMemoryArtifactPayload = current ?? {
    personaId: scope.personaId,
    theme: scope.theme,
    spoilerEligible: scope.spoilerEligible,
    disabled: false,
    memories: [],
    relationshipSummary: `No active memories recorded with ${displayName} yet.`,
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
  const activeIds = new Set(nextMemories.filter((m) => !m.suppressed).map((m) => m.memoryId));
  const lastSurfacedMemoryIds = base.lastSurfacedMemoryIds.filter((id) => activeIds.has(id));
  const activeCount = activeIds.size;
  const relationshipSummary = disabled
    ? `Memory callbacks disabled for ${displayName}.`
    : activeCount === 0
      ? `No active memories recorded with ${displayName} yet.`
      : `${activeCount} active memory item${activeCount === 1 ? '' : 's'} with ${displayName} preserved.`;

  return {
    ...base,
    disabled,
    memories: nextMemories,
    deletedMemoryIds: Array.from(deletedSet),
    suppressedMemoryIds: Array.from(suppressedSet),
    lastSurfacedMemoryIds,
    relationshipSummary,
  };
}

export function selectMemoriesForPrompt(
  payload: PersonaMemoryArtifactPayload | null,
  maxItems = 3,
  queryText?: string,
): { readonly bullets: readonly string[]; readonly memoryIds: readonly string[] } {
  if (!payload || payload.disabled || maxItems <= 0) return { bullets: [], memoryIds: [] };
  const active = payload.memories.filter((m) => !m.suppressed);
  if (active.length === 0) return { bullets: [], memoryIds: [] };

  const recentSet = new Set(payload.lastSurfacedMemoryIds);
  const { asciiWords, cjkTerms } = tokenizeTopicQuery(queryText);

  const kindBonus = (kind: PersonaMemoryItem['kind']): number => {
    switch (kind) {
      case 'banter_callback':
        return 1.2;
      case 'question':
        return 1.0;
      case 'turning_point':
        return 0.8;
      case 'milestone':
        return 0.3;
    }
  };

  const scored = active.map((memory, idx) => {
    const haystack =
      `${memory.summary} ${memory.playerQuote ?? ''} ${memory.personaQuote ?? ''} ${memory.kind.replace(/_/g, ' ')}`.toLowerCase();
    let topicHits = 0;
    for (const word of asciiWords) {
      if (new RegExp(`\\b${escapeRegExp(word)}\\b`, 'i').test(haystack)) {
        topicHits += 1;
      }
    }
    for (const term of cjkTerms) {
      if (haystack.includes(term)) {
        topicHits += 1;
      }
    }
    // Cap topic boost below freshBonus so unrelated repeats never defeat callback rotation.
    const topicScore = Math.min(4.5, topicHits * 2.25);
    const freshBonus = recentSet.has(memory.memoryId) ? 0 : 5;
    const curationBonus = memory.editedByPlayer ? 1.5 : 0;
    const recencyBonus = (idx / Math.max(1, active.length)) * 0.5;
    return {
      memory,
      idx,
      baseScore: freshBonus + topicScore + curationBonus + kindBonus(memory.kind) + recencyBonus,
    };
  });

  const remaining = [...scored];
  const chosen: PersonaMemoryItem[] = [];
  const usedGames = new Set<string>();
  const usedKinds = new Set<PersonaMemoryItem['kind']>();

  while (chosen.length < maxItems && remaining.length > 0) {
    let bestPos = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const cand = remaining[i]!;
      let score = cand.baseScore;
      if (usedGames.has(cand.memory.sourceGameId)) score -= 1.5;
      if (usedKinds.has(cand.memory.kind)) score -= 0.8;
      if (
        score > bestScore ||
        (score === bestScore && cand.idx > remaining[bestPos]!.idx)
      ) {
        bestScore = score;
        bestPos = i;
      }
    }
    const picked = remaining.splice(bestPos, 1)[0]!.memory;
    chosen.push(picked);
    usedGames.add(picked.sourceGameId);
    usedKinds.add(picked.kind);
  }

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
