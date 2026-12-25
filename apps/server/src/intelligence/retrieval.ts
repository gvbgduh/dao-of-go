import {
  DEFAULT_SPOILER_SETTINGS,
  GO_CONCEPT_RUBRIC,
  type AiProviderConfig,
  type ArtifactRecord,
  type ConceptComprehensionPayload,
  type ContextPackArtifactPayload,
  type CuratedRosterCatalog,
  type DifficultyTendencyBucket,
  type GameReviewArtifactPayload,
  type GameTurningPoint,
  type GoConceptId,
  type HumanSLProfile,
  type JournalEntryRecord,
  type PersonaMemoryArtifactPayload,
  type ProgressReviewRequest,
  type ProgressReviewResponse,
  type TendencyArtifactPayload,
  type ThemeMode,
} from '@dao-of-go/shared';
import {
  containsSpoilerOrLoreTerms,
  filterEligibleHistory,
  textContainsXianxiaTerms,
} from '../ai/fellow-daoists-bridge.js';
import type { AiOrchestrator } from '../ai/orchestrator.js';
import { estimateTokens } from '../ai/prompt-builder.js';
import type { SqliteGameRepository } from '../repository/sqlite-repository.js';
import {
  computeGameplayFingerprint,
  isMoveSound,
  isPrivateHistorySharingAllowed,
  projectClassicPersonaNames,
} from './deterministic-extractor.js';
import {
  buildPersonaMemoryScopeKey,
  selectMemoriesForPrompt,
} from './persona-memory.js';

export function buildTendencyArtifact(
  reviews: readonly GameReviewArtifactPayload[],
  prev: TendencyArtifactPayload | null,
  previousRevisionKey?: string | null,
): {
  readonly payload: TendencyArtifactPayload;
  readonly changed: boolean;
  readonly whyChanged: string;
  readonly revisionKey: string;
} {
  const uniqueByGame = new Map<string, GameReviewArtifactPayload>();
  for (const rev of reviews) {
    const existing = uniqueByGame.get(rev.gameId);
    if (!existing || rev.gameRevision >= existing.gameRevision) {
      uniqueByGame.set(rev.gameId, rev);
    }
  }
  const dedupedReviews = Array.from(uniqueByGame.values());
  const gameIds = dedupedReviews.map((r) => r.gameId);
  const revisionKey = dedupedReviews
    .map((r) => `${r.gameId}:${r.gameRevision}`)
    .sort()
    .join('|');

  if (
    prev &&
    prev.gamesAnalyzed === dedupedReviews.length &&
    ((previousRevisionKey !== undefined && previousRevisionKey === revisionKey) ||
      (previousRevisionKey === undefined &&
        prev.gameIds.length === gameIds.length &&
        prev.gameIds.every((id, idx) => id === gameIds[idx])))
  ) {
    return {
      payload: prev,
      changed: false,
      whyChanged: 'No reviewed game additions or revisions changed global tendencies',
      revisionKey,
    };
  }

  let totalEvaluatedTurns = 0;
  let assistedTurns = 0;
  let unassistedTurns = 0;
  let unknownRecTurns = 0;

  let assistedLossSum = 0;
  let assistedLossCount = 0;
  let unassistedLossSum = 0;
  let unassistedLossCount = 0;

  const byRank = new Map<
    HumanSLProfile,
    {
      gamesCount: number;
      evaluatedTurns: number;
      assistedTurns: number;
      unassistedTurns: number;
      lossSum: number;
      lossCount: number;
      unassistedLossSum: number;
      unassistedLossCount: number;
      soundTurns: number;
    }
  >();

  const conceptTotals = new Map<GoConceptId, { slips: number; sound: number; obs: number; games: number }>();

  for (const rev of dedupedReviews) {
    const rm = rev.recommendationMetrics;
    totalEvaluatedTurns += rm.evaluatedTurns;
    assistedTurns += rm.assistedTurns;
    unassistedTurns += rm.unassistedTurns;
    unknownRecTurns += rm.unknownTurns;

    const assistedMeasured =
      rm.assistedMeasuredTurns ??
      (rm.avgScoreLossAssisted !== null && rm.evaluatedTurns > 0 ? Math.min(rm.assistedTurns, rm.evaluatedTurns) : 0);
    const unassistedMeasured =
      rm.unassistedMeasuredTurns ??
      (rm.avgScoreLossUnassisted !== null && rm.evaluatedTurns > 0 ? Math.min(rm.unassistedTurns, rm.evaluatedTurns) : 0);

    if (rm.avgScoreLossAssisted !== null && assistedMeasured > 0) {
      assistedLossSum += rm.avgScoreLossAssisted * assistedMeasured;
      assistedLossCount += assistedMeasured;
    }
    if (rm.avgScoreLossUnassisted !== null && unassistedMeasured > 0) {
      unassistedLossSum += rm.avgScoreLossUnassisted * unassistedMeasured;
      unassistedLossCount += unassistedMeasured;
    }

    const bucket = byRank.get(rev.humanSLProfile) ?? {
      gamesCount: 0,
      evaluatedTurns: 0,
      assistedTurns: 0,
      unassistedTurns: 0,
      lossSum: 0,
      lossCount: 0,
      unassistedLossSum: 0,
      unassistedLossCount: 0,
      soundTurns: 0,
    };
    bucket.gamesCount += 1;
    bucket.evaluatedTurns += rm.evaluatedTurns;
    bucket.assistedTurns += rm.assistedTurns;
    bucket.unassistedTurns += rm.unassistedTurns;
    if (rm.avgScoreLossUnassisted !== null && unassistedMeasured > 0) {
      bucket.unassistedLossSum += rm.avgScoreLossUnassisted * unassistedMeasured;
      bucket.unassistedLossCount += unassistedMeasured;
      bucket.lossSum += rm.avgScoreLossUnassisted * unassistedMeasured;
      bucket.lossCount += unassistedMeasured;
    }
    if (rm.avgScoreLossAssisted !== null && assistedMeasured > 0) {
      bucket.lossSum += rm.avgScoreLossAssisted * assistedMeasured;
      bucket.lossCount += assistedMeasured;
    }
    bucket.soundTurns += rm.independentSoundTurns + rm.explicitAcceptedTurns;
    byRank.set(rev.humanSLProfile, bucket);

    for (const obs of rev.conceptObservations) {
      const curr = conceptTotals.get(obs.conceptId) ?? { slips: 0, sound: 0, obs: 0, games: 0 };
      curr.slips += obs.slipCount;
      curr.sound += obs.soundCount;
      curr.obs += obs.observations;
      curr.games += 1;
      conceptTotals.set(obs.conceptId, curr);
    }
  }

  const byDifficulty: DifficultyTendencyBucket[] = Array.from(byRank.entries()).map(
    ([humanSLProfile, b]) => ({
      humanSLProfile,
      gamesCount: b.gamesCount,
      evaluatedTurns: b.evaluatedTurns,
      assistedTurns: b.assistedTurns,
      unassistedTurns: b.unassistedTurns,
      avgScoreLoss: b.lossCount > 0 ? Number((b.lossSum / b.lossCount).toFixed(2)) : null,
      avgScoreLossUnassisted:
        b.unassistedLossCount > 0
          ? Number((b.unassistedLossSum / b.unassistedLossCount).toFixed(2))
          : null,
      soundRate:
        b.evaluatedTurns > 0
          ? Number(Math.min(1, b.soundTurns / b.evaluatedTurns).toFixed(2))
          : null,
    }),
  );

  const minFocusSlips = dedupedReviews.length >= 2 ? 2 : 1;
  const minFocusObs = dedupedReviews.length >= 2 ? 3 : 1;
  const recurringMistakeConcepts = Array.from(conceptTotals.entries())
    .filter(([, c]) => c.slips >= minFocusSlips && c.obs >= minFocusObs)
    .sort((a, b) => b[1].slips / Math.max(1, b[1].obs) - a[1].slips / Math.max(1, a[1].obs))
    .slice(0, 3)
    .map(([id]) => id);

  const emergingStrengthConcepts = Array.from(conceptTotals.entries())
    .filter(([, c]) =>
      dedupedReviews.length >= 2
        ? c.sound >= 2 && c.obs >= 3 && c.sound > c.slips
        : c.sound > 0 && c.slips <= c.sound,
    )
    .sort((a, b) => b[1].sound / Math.max(1, b[1].obs) - a[1].sound / Math.max(1, a[1].obs))
    .slice(0, 3)
    .map(([id]) => id);

  const formatConceptLabel = (id: GoConceptId): string =>
    GO_CONCEPT_RUBRIC.find((r) => r.id === id)?.classicLabel ?? id.replace(/_/g, ' ');

  const avgScoreLossAssisted =
    assistedLossCount > 0 ? Number((assistedLossSum / assistedLossCount).toFixed(2)) : null;
  const avgScoreLossUnassisted =
    unassistedLossCount > 0 ? Number((unassistedLossSum / unassistedLossCount).toFixed(2)) : null;

  const unassistedGamesCount = dedupedReviews.filter(
    (r) => r.recommendationMetrics.unassistedTurns > 0,
  ).length;

  const independentDecisionTrend =
    unassistedTurns === 0
      ? 'No unassisted (recommendations OFF) turns recorded yet in reviewed games.'
      : `Across ${unassistedTurns} unassisted turns (${unassistedGamesCount} of ${dedupedReviews.length} reviewed ${dedupedReviews.length === 1 ? 'game' : 'games'}), average unassisted loss is ${avgScoreLossUnassisted ?? 'n/a'} pts.`;

  const uncertaintyNote =
    dedupedReviews.length < 3 || totalEvaluatedTurns < 20
      ? `Small sample (${dedupedReviews.length} reviewed games, ${totalEvaluatedTurns} evaluated turns); treat patterns as tentative.`
      : `Based on ${dedupedReviews.length} games (${unassistedTurns} unassisted, ${assistedTurns} assisted, ${unknownRecTurns} unknown telemetry); assisted and unassisted turns are evaluated separately.`;

  const narrativeSummary = [
    `Reviewed ${dedupedReviews.length} completed game(s).`,
    independentDecisionTrend,
    recurringMistakeConcepts.length > 0
      ? `Focus areas: ${recurringMistakeConcepts.map(formatConceptLabel).join(', ')}.`
      : 'No concentrated mistake cluster detected yet.',
  ].join(' ');

  const whyChanged = prev
    ? `Recomputed tendencies across ${dedupedReviews.length} games (was ${prev.gamesAnalyzed})`
    : `Initialized tendency profile from ${dedupedReviews.length} reviewed game(s)`;

  return {
    payload: {
      gamesAnalyzed: dedupedReviews.length,
      unassistedGamesCount,
      gameIds,
      totalEvaluatedTurns,
      assistedTurns,
      unassistedTurns,
      unknownRecTurns,
      avgScoreLossAssisted,
      avgScoreLossUnassisted,
      byDifficulty,
      recurringMistakeConcepts,
      emergingStrengthConcepts,
      independentDecisionTrend,
      narrativeSummary,
      uncertaintyNote,
      whyChanged,
    },
    changed: true,
    whyChanged,
    revisionKey,
  };
}

function parseArtifactPayload<T>(artifact: ArtifactRecord | null): T | null {
  if (!artifact) return null;
  try {
    return JSON.parse(artifact.payload) as T;
  } catch {
    return null;
  }
}

export function assembleContextPackPayload(input: {
  readonly personaId: string;
  readonly theme: ThemeMode;
  readonly spoilersEnabled: boolean;
  readonly tendency: TendencyArtifactPayload | null;
  readonly concepts: readonly ConceptComprehensionPayload[];
  readonly personaMemory: PersonaMemoryArtifactPayload | null;
  readonly journalEntries: readonly JournalEntryRecord[];
}): ContextPackArtifactPayload {
  const allowSpoilers = input.theme === 'xianxia' && input.spoilersEnabled === true;
  const playerTendencyBullets = input.tendency
    ? [input.tendency.narrativeSummary, input.tendency.uncertaintyNote]
    : [];

  const conceptFocusBullets = [...input.concepts]
    .sort((a, b) => (a.unassistedSoundRate ?? 1) - (b.unassistedSoundRate ?? 1))
    .slice(0, 3)
    .map((c) => {
      const entry = GO_CONCEPT_RUBRIC.find((r) => r.id === c.conceptId);
      const name = input.theme === 'classic' ? (entry?.classicLabel ?? c.conceptId) : (entry?.label ?? c.conceptId);
      return `${name}: stage=${c.stage}, unassisted=${c.unassistedSamples}, assisted=${c.assistedSamples}, coverage=${c.coverage}`;
    });

  const memSelected = selectMemoriesForPrompt(input.personaMemory, 3);
  const personaMemoryBullets = memSelected.bullets;
  const confirmedJournalBullets = input.journalEntries.map(
    (j) => `[Move ${j.moveNo ?? '?'}] ${j.playerNote.slice(0, 140)}`,
  );

  const summaryText = [
    ...playerTendencyBullets,
    ...conceptFocusBullets,
    ...personaMemoryBullets,
    ...confirmedJournalBullets,
  ].join('\n');

  return {
    personaId: input.personaId,
    theme: input.theme,
    spoilerEligible: allowSpoilers,
    generatedFromGameIds: input.tendency?.gameIds ?? [],
    playerTendencyBullets,
    conceptFocusBullets,
    personaMemoryBullets,
    confirmedJournalBullets,
    tokenEstimate: estimateTokens(summaryText),
  };
}

export async function buildContextPack(input: {
  readonly repo: SqliteGameRepository;
  readonly personaId: string;
  readonly theme: ThemeMode;
  readonly spoilersEnabled: boolean;
}): Promise<ContextPackArtifactPayload> {
  const allowSpoilers = input.theme === 'xianxia' && input.spoilersEnabled === true;
  const heads = await input.repo.listArtifactHeads();

  let tendency: TendencyArtifactPayload | null = null;
  const concepts: ConceptComprehensionPayload[] = [];
  for (const head of heads) {
    if (head.category === 'tendency' && head.scopeKey === 'global') {
      tendency = parseArtifactPayload<TendencyArtifactPayload>(
        await input.repo.getArtifact(head.artifactId),
      );
    } else if (head.category === 'concept') {
      const c = parseArtifactPayload<ConceptComprehensionPayload>(
        await input.repo.getArtifact(head.artifactId),
      );
      if (c) concepts.push(c);
    }
  }

  const memScopeKey = buildPersonaMemoryScopeKey({
    personaId: input.personaId,
    theme: input.theme,
    spoilerEligible: allowSpoilers,
  });
  const memHead = await input.repo.getArtifactHead('persona_memory', memScopeKey);
  const personaMemory = memHead
    ? parseArtifactPayload<PersonaMemoryArtifactPayload>(await input.repo.getArtifact(memHead.artifactId))
    : null;

  const journalEntries = await input.repo.listJournalEntries({
    confirmedOnly: true,
    theme: input.theme,
    ...(allowSpoilers ? {} : { spoilerEligible: false }),
    limit: 4,
  });

  return assembleContextPackPayload({
    personaId: input.personaId,
    theme: input.theme,
    spoilersEnabled: allowSpoilers,
    tendency,
    concepts,
    personaMemory,
    journalEntries,
  });
}

function truncateToTokenCap(text: string, maxTokens: number): string {
  if (estimateTokens(text) <= maxTokens) return text;
  const codepoints = Array.from(text);
  let low = 0;
  let high = codepoints.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = codepoints.slice(0, mid).join('');
    if (estimateTokens(candidate) <= maxTokens) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return codepoints.slice(0, low).join('');
}

function sanitizeHistoryText(
  text: string,
  catalog: CuratedRosterCatalog,
  theme: ThemeMode,
  allowSpoilers: boolean,
): boolean {
  if (theme === 'classic' && textContainsXianxiaTerms(text)) return false;
  if (!allowSpoilers && containsSpoilerOrLoreTerms(text, catalog)) return false;
  return true;
}

export async function retrieveHistoricalContext(input: {
  readonly repo: SqliteGameRepository;
  readonly catalog: CuratedRosterCatalog;
  readonly personaId: string;
  readonly theme: ThemeMode;
  readonly spoilersEnabled: boolean;
  readonly queryText?: string | null;
  readonly maxTokens?: number;
  readonly includePrivateNotes?: boolean;
  /** 'tutor' includes global tendencies, concepts, mentor callbacks, and confirmed journal notes.
   *  'duel_partner_only' strictly isolates memory to this exact personaId with zero global study bleed. */
  readonly scopeMode?: 'tutor' | 'duel_partner_only';
}): Promise<{
  readonly text: string;
  readonly tierUsed: 'context_pack' | 'structured_heads' | 'fts_expanded' | 'raw_fallback';
  readonly estimatedTokens: number;
  readonly artifactsConsulted: number;
  readonly surfacedMemoryIds: readonly string[];
}> {
  const allowSpoilers = input.theme === 'xianxia' && input.spoilersEnabled === true;
  const includePrivateNotes = input.includePrivateNotes !== false;
  const scopeMode = input.scopeMode ?? 'tutor';
  const isDuelPartnerOnly = scopeMode === 'duel_partner_only';
  const maxTokens = input.maxTokens ?? 480;
  const packScope = buildPersonaMemoryScopeKey({
    personaId: input.personaId,
    theme: input.theme,
    spoilerEligible: allowSpoilers,
  });

  const sections: string[] = [];
  let tierUsed: 'context_pack' | 'structured_heads' | 'fts_expanded' | 'raw_fallback' = 'context_pack';
  let artifactsConsulted = 0;
  let surfacedMemoryIds: readonly string[] = [];

  // Read live confirmed journal entries & persona memories so edits/deletes take effect immediately.
  const [packHead, liveMemHead, rawLiveJournal, allGames] = await Promise.all([
    isDuelPartnerOnly
      ? Promise.resolve(null)
      : input.repo.getArtifactHead('context_pack', packScope),
    input.repo.getArtifactHead('persona_memory', packScope),
    !isDuelPartnerOnly && includePrivateNotes
      ? input.repo.listJournalEntries({
          confirmedOnly: true,
          ...(allowSpoilers ? {} : { spoilerEligible: false }),
          limit: 16,
        })
      : Promise.resolve([]),
    input.repo.listGames(),
  ]);
  const liveFinishedById = new Map(
    allGames
      .filter((g) => g.phase === 'finished' && g.opponentMode !== 'human_local')
      .map((g) => [g.gameId, g]),
  );

  const liveJournal = rawLiveJournal
    .map((entry) => {
      if (input.theme !== 'classic') return entry;
      return {
        ...entry,
        playerNote: projectClassicPersonaNames(entry.playerNote, input.catalog, input.personaId),
      };
    })
    .filter((entry) =>
      input.theme === 'classic'
        ? sanitizeHistoryText(entry.playerNote, input.catalog, 'classic', false)
        : allowSpoilers || !entry.spoilerEligible,
    )
    .slice(0, 4);

  const packPayload = packHead
    ? parseArtifactPayload<ContextPackArtifactPayload>(await input.repo.getArtifact(packHead.artifactId))
    : null;
  const rawLiveMemPayload = liveMemHead
    ? parseArtifactPayload<PersonaMemoryArtifactPayload>(await input.repo.getArtifact(liveMemHead.artifactId))
    : null;
  const liveMemPayload = rawLiveMemPayload
    ? {
        ...rawLiveMemPayload,
        memories: rawLiveMemPayload.memories.filter((m) => liveFinishedById.has(m.sourceGameId)),
      }
    : null;
  const selectedMemories = selectMemoriesForPrompt(liveMemPayload, 3, input.queryText ?? undefined);
  const safeMemPairs: Array<{ readonly id: string; readonly bullet: string }> = [];
  for (let i = 0; i < selectedMemories.bullets.length; i += 1) {
    const bullet = selectedMemories.bullets[i]!;
    const projected =
      input.theme === 'classic'
        ? projectClassicPersonaNames(bullet, input.catalog, input.personaId)
        : bullet;
    if (sanitizeHistoryText(projected, input.catalog, input.theme, allowSpoilers)) {
      safeMemPairs.push({ id: selectedMemories.memoryIds[i] ?? '', bullet: projected });
    }
  }
  const safeMemBullets = safeMemPairs.map((p) => p.bullet);
  const candidateSurfacedIds = includePrivateNotes
    ? safeMemPairs.map((p) => p.id).filter(Boolean)
    : [];

  if (isDuelPartnerOnly) {
    tierUsed = 'structured_heads';
    if (safeMemBullets.length > 0 && includePrivateNotes) {
      artifactsConsulted += 1;
      sections.push('Shared persona callbacks: ' + safeMemBullets.join(' | '));
    }
  } else if (packPayload) {
    artifactsConsulted += 1;
    if (packPayload.playerTendencyBullets.length > 0) {
      sections.push('Tendencies: ' + packPayload.playerTendencyBullets.join(' '));
    }
    if (packPayload.conceptFocusBullets.length > 0) {
      sections.push('Concept progress: ' + packPayload.conceptFocusBullets.join(' | '));
    }
    const memBullets = liveMemHead
      ? safeMemBullets
      : includePrivateNotes
        ? packPayload.personaMemoryBullets.filter((b) =>
            sanitizeHistoryText(b, input.catalog, input.theme, allowSpoilers),
          )
        : [];
    if (memBullets.length > 0 && includePrivateNotes) {
      sections.push('Shared persona callbacks: ' + memBullets.join(' | '));
    }
    if (liveJournal.length > 0 && includePrivateNotes) {
      sections.push(
        'Confirmed player journal notes: ' +
          liveJournal.map((j) => `[Move ${j.moveNo ?? '?'}] ${j.playerNote.slice(0, 140)}`).join(' | '),
      );
    }
  } else {
    // Tier 1: structured heads fallback if no precomputed pack yet
    tierUsed = 'structured_heads';
    const dynamicPack = await buildContextPack({
      repo: input.repo,
      personaId: input.personaId,
      theme: input.theme,
      spoilersEnabled: allowSpoilers,
    });
    if (dynamicPack.playerTendencyBullets.length > 0) {
      artifactsConsulted += 1;
      sections.push('Tendencies: ' + dynamicPack.playerTendencyBullets.join(' '));
    }
    if (dynamicPack.conceptFocusBullets.length > 0) {
      artifactsConsulted += dynamicPack.conceptFocusBullets.length;
      sections.push('Concept progress: ' + dynamicPack.conceptFocusBullets.join(' | '));
    }
    if (safeMemBullets.length > 0 && includePrivateNotes) {
      artifactsConsulted += 1;
      sections.push('Shared persona callbacks: ' + safeMemBullets.join(' | '));
    }
    if (liveJournal.length > 0 && includePrivateNotes) {
      sections.push(
        'Confirmed player journal notes: ' +
          liveJournal.map((j) => `[Move ${j.moveNo ?? '?'}] ${j.playerNote.slice(0, 140)}`).join(' | '),
      );
    }
  }

  const trimmedQuery = input.queryText?.trim() ?? '';
  const queryEligible =
    trimmedQuery.length >= 2 || /\p{Unified_Ideograph}/u.test(trimmedQuery);

  // Tier 2: FTS5 expansion over active heads when query is >= 2 chars or contains a CJK ideograph
  if (queryEligible) {
    const ftsCandidates = await input.repo.searchArtifactsFts(trimmedQuery, {
      headsOnly: true,
      theme: input.theme,
      ...(allowSpoilers ? {} : { spoilerEligible: false }),
      limit: isDuelPartnerOnly ? 80 : 30,
    });
    if (ftsCandidates.length > 0) {
      const finishedById = liveFinishedById;
      const activeHits: Array<{ readonly art: ArtifactRecord; readonly summary: string }> = [];
      for (const a of ftsCandidates) {
        if (activeHits.length >= 4) break;
        if (isDuelPartnerOnly) {
          if (a.category === 'persona_memory') {
            if (!a.scopeKey.startsWith(`${input.personaId}:`)) continue;
            if (!includePrivateNotes) continue;
          } else if (a.category === 'game_review' && a.gameId !== null) {
            const game = finishedById.get(a.gameId);
            if (!game || game.personaId !== input.personaId) continue;
          } else {
            continue;
          }
        }
        if (
          (a.category === 'persona_memory' || a.category === 'context_pack') &&
          !a.scopeKey.startsWith(`${input.personaId}:`)
        ) {
          continue;
        }
        if (
          (a.category === 'game_review' ||
            a.category === 'journal_candidate' ||
            a.category === 'perception_delta') &&
          a.gameId !== null
        ) {
          const game = finishedById.get(a.gameId);
          if (!game) continue;
          if (a.gameRev !== game.gameRevision) {
            const reviewHead = await input.repo.getArtifactHead('game_review', `game:${a.gameId}`);
            const reviewArt = reviewHead ? await input.repo.getArtifact(reviewHead.artifactId) : null;
            const reviewPayload = parseArtifactPayload<GameReviewArtifactPayload>(reviewArt);
            if (!reviewPayload?.gameplayFingerprint) continue;
            const fullGame = await input.repo.loadGame(a.gameId).catch(() => null);
            if (
              !fullGame ||
              fullGame.phase !== 'finished' ||
              fullGame.settings.opponentMode === 'human_local' ||
              computeGameplayFingerprint(fullGame) !== reviewPayload.gameplayFingerprint
            ) {
              continue;
            }
          }
          if (!includePrivateNotes && a.category === 'game_review') {
            const reviewPayload = parseArtifactPayload<GameReviewArtifactPayload>(a);
            if ((reviewPayload?.postGameDiscussion?.playerReflections.length ?? 0) > 0) {
              continue;
            }
          }
        }
        const gamePersona = a.gameId ? finishedById.get(a.gameId)?.personaId : undefined;
        const summary =
          input.theme === 'classic'
            ? projectClassicPersonaNames(a.summary, input.catalog, gamePersona)
            : a.summary;
        if (!sanitizeHistoryText(summary, input.catalog, input.theme, allowSpoilers)) {
          continue;
        }
        activeHits.push({ art: a, summary });
      }

      if (activeHits.length > 0) {
        tierUsed = 'fts_expanded';
        artifactsConsulted += activeHits.length;
        const lines = activeHits.map(
          ({ art, summary }) => `[${art.category}:${art.scopeKey}] ${summary.slice(0, 180)}`,
        );
        sections.push('Relevant past records: ' + lines.join(' | '));
      }
    }
  }

  // Tier 3: bounded raw fallback ONLY if artifacts yielded nothing and query is non-empty
  if (sections.filter((s) => sanitizeHistoryText(s, input.catalog, input.theme, allowSpoilers)).length === 0 && queryEligible && includePrivateNotes) {
    tierUsed = 'raw_fallback';
    const games = await input.repo.listGames();
    const recent = games
      .filter(
        (g) =>
          g.phase === 'finished' &&
          g.opponentMode !== 'human_local' &&
          (input.theme !== 'classic' || g.theme !== 'xianxia') &&
          (!isDuelPartnerOnly || g.personaId === input.personaId),
      )
      .slice(0, 2);
    const notes: string[] = [];
    for (const g of recent) {
      const full = await input.repo.loadGame(g.gameId);
      if (full.settings.opponentMode === 'human_local') continue;
      const eligible = filterEligibleHistory(
        full.banterHistory.map((b) => ({ ...b, id: b.entryId })),
        allowSpoilers ? { spoilersEnabled: true } : DEFAULT_SPOILER_SETTINGS,
        input.theme,
      ).filter(
        (b) =>
          (input.theme !== 'classic' || b.theme !== 'xianxia') &&
          [b.speakerName, b.message, b.coaching ?? ''].every((frag) =>
            sanitizeHistoryText(frag, input.catalog, input.theme, allowSpoilers),
          ),
      );
      const lastAi = eligible.findLast(
        (b) =>
          b.speakerRole === 'ai' &&
          (!isDuelPartnerOnly || !b.personaId || b.personaId === input.personaId),
      );
      if (lastAi) {
        notes.push(`${full.rules.boardSize}x${full.rules.boardSize} (${full.gameId}): ${lastAi.message.slice(0, 140)}`);
      }
    }
    if (notes.length > 0) {
      sections.push('Recent match notes: ' + notes.join(' | '));
    }
  }

  const safeLines = sections.filter((s) =>
    sanitizeHistoryText(s, input.catalog, input.theme, allowSpoilers),
  );
  let text = safeLines.join('\n');
  while (estimateTokens(text) > maxTokens && safeLines.length > 1) {
    safeLines.pop();
    text = safeLines.join('\n');
  }
  text = truncateToTokenCap(text, maxTokens);
  surfacedMemoryIds = text.includes('Shared persona callbacks:') ? candidateSurfacedIds : [];

  return {
    text,
    tierUsed,
    estimatedTokens: text ? estimateTokens(text) : 0,
    artifactsConsulted,
    surfacedMemoryIds: includePrivateNotes ? surfacedMemoryIds : [],
  };
}

export async function buildLongitudinalProgressReview(input: {
  readonly repo: SqliteGameRepository;
  readonly catalog: CuratedRosterCatalog;
  readonly orchestrator?: AiOrchestrator;
  readonly aiConfig?: AiProviderConfig;
  readonly request: ProgressReviewRequest;
}): Promise<ProgressReviewResponse> {
  const started = Date.now();
  const theme: ThemeMode = input.request.theme ?? 'xianxia';
  const allowSpoilers = theme === 'xianxia' && input.request.spoilersEnabled === true;

  const allGames = await input.repo.listGames();
  const gameSummaryById = new Map(allGames.map((g) => [g.gameId, g]));
  const rawTargets =
    input.request.gameIds && input.request.gameIds.length > 0
      ? input.request.gameIds
      : allGames.filter((g) => g.phase === 'finished').map((g) => g.gameId);
  const targetGameIds = Array.from(new Set(rawTargets));

  const selectedReviews: GameReviewArtifactPayload[] = [];
  const missingReviewIds: string[] = [];

  for (const gid of targetGameIds) {
    const summaryRow = gameSummaryById.get(gid);
    if (!summaryRow || summaryRow.phase !== 'finished') {
      missingReviewIds.push(gid);
      continue;
    }
    const head = await input.repo.getArtifactHead('game_review', `game:${gid}`);
    const art = head ? await input.repo.getArtifact(head.artifactId) : null;
    const payload = parseArtifactPayload<GameReviewArtifactPayload>(art);
    if (!payload || !art) {
      missingReviewIds.push(gid);
      continue;
    }
    if (art.gameRev !== summaryRow.gameRevision) {
      const fullGame = payload.gameplayFingerprint
        ? await input.repo.loadGame(gid).catch(() => null)
        : null;
      const matchesGameplay = Boolean(
        fullGame &&
          fullGame.phase === 'finished' &&
          payload.gameplayFingerprint === computeGameplayFingerprint(fullGame),
      );
      if (!matchesGameplay) {
        missingReviewIds.push(gid);
        continue;
      }
    }
    const sourceThemeBlocked = theme === 'classic' && payload.theme === 'xianxia';
    const reviewSpoilerBlocked = !allowSpoilers && art.spoilerEligible === true;
    const proj = (text: string): string =>
      theme === 'classic'
        ? projectClassicPersonaNames(text, input.catalog, payload.personaId)
        : text;
    const maskDigest = (d: GameReviewArtifactPayload['coachingDigest']) => {
      if (!d) return undefined;
      return {
        ...d,
        headline:
          !reviewSpoilerBlocked && sanitizeHistoryText(proj(d.headline), input.catalog, theme, allowSpoilers)
            ? proj(d.headline)
            : `${payload.boardSize}×${payload.boardSize}${payload.finalResultLabel ? ` (${payload.finalResultLabel})` : ''}`,
        breakthroughSummary:
          !reviewSpoilerBlocked &&
          d.breakthroughSummary &&
          sanitizeHistoryText(proj(d.breakthroughSummary), input.catalog, theme, allowSpoilers)
            ? proj(d.breakthroughSummary)
            : null,
        keyDecisionSummary:
          !reviewSpoilerBlocked &&
          d.keyDecisionSummary &&
          sanitizeHistoryText(proj(d.keyDecisionSummary), input.catalog, theme, allowSpoilers)
            ? proj(d.keyDecisionSummary)
            : null,
        playerVoiceHighlights: reviewSpoilerBlocked
          ? []
          : d.playerVoiceHighlights
              .map((v) => proj(v))
              .filter((v) => sanitizeHistoryText(v, input.catalog, theme, allowSpoilers)),
        nextGameCue:
          !reviewSpoilerBlocked && sanitizeHistoryText(proj(d.nextGameCue), input.catalog, theme, allowSpoilers)
            ? proj(d.nextGameCue)
            : 'Pause briefly before answering locally and scan the whole board.',
      };
    };
    const projectedDigest = maskDigest(payload.coachingDigest);
    if (
      reviewSpoilerBlocked ||
      sourceThemeBlocked ||
      !sanitizeHistoryText(proj(payload.mentorSummary), input.catalog, theme, allowSpoilers)
    ) {
      selectedReviews.push({
        ...payload,
        mentorSummary: `Match on ${payload.boardSize}x${payload.boardSize}: ${payload.recommendationMetrics.unassistedTurns} unassisted, ${payload.recommendationMetrics.assistedTurns} assisted turns.`,
        ...(projectedDigest ? { coachingDigest: projectedDigest } : {}),
      });
    } else if (!allowSpoilers && !sanitizeHistoryText(payload.mentorSummary, input.catalog, theme, allowSpoilers)) {
      selectedReviews.push({
        ...payload,
        mentorSummary: `Match on ${payload.boardSize}x${payload.boardSize}: ${payload.recommendationMetrics.unassistedTurns} unassisted, ${payload.recommendationMetrics.assistedTurns} assisted turns.`,
        ...(projectedDigest ? { coachingDigest: projectedDigest } : {}),
      });
    } else {
      selectedReviews.push({
        ...payload,
        ...(projectedDigest ? { coachingDigest: projectedDigest } : {}),
      });
    }
  }

  let rawCoveredCount = 0;
  let rawAssisted = 0;
  let rawUnassisted = 0;
  const rawMoments: GameTurningPoint[] = [];
  const stillMissingIds: string[] = [];

  if (selectedReviews.length === 0 && targetGameIds.length > 0) {
    for (const gid of missingReviewIds.slice(0, 25)) {
      const summaryRow = gameSummaryById.get(gid);
      if (!summaryRow || summaryRow.phase !== 'finished') {
        stillMissingIds.push(gid);
        continue;
      }
      const game = await input.repo.loadGame(gid).catch(() => null);
      if (!game || game.phase !== 'finished') {
        stillMissingIds.push(gid);
        continue;
      }
      rawCoveredCount += 1;
      for (const turn of game.turns) {
        const rt = turn.recommendationTelemetry;
        if (rt && rt.source !== 'unknown') {
          if (rt.shownAtCommit || rt.revealedDuringTurn) rawAssisted += 1;
          else rawUnassisted += 1;
        }
        if ((turn.playerAssessment?.scoreLoss ?? 0) >= 1.5 && rawMoments.length < 3) {
          rawMoments.push({
            turnId: turn.turnId,
            turnNumber: turn.turnNumber,
            moveNumber: turn.playerMoveNumber,
            color: turn.playerColor,
            coord: turn.playerMoveGtp,
            moveQuality: turn.playerAssessment?.moveQuality ?? null,
            scoreLoss: turn.playerAssessment?.scoreLoss ?? null,
            winrateAfter: turn.playerAssessment?.winrateAfter ?? null,
            tacticalSummary: turn.playerAssessment?.tacticalFacts.summary ?? '',
            topAlternatives: turn.playerAssessment?.topPlayerAlternatives.slice(0, 2) ?? [],
            concepts: [],
            assisted: rt && rt.source !== 'unknown' ? (rt.shownAtCommit || rt.revealedDuringTurn) : null,
          });
        }
      }
    }
    const summary = `Scanned ${rawCoveredCount} finished game(s) without precomputed review artifacts (${rawUnassisted} unassisted, ${rawAssisted} assisted turns${stillMissingIds.length > 0 ? `; ${stillMissingIds.length} unavailable/unfinished` : ''}). Run or retry game review generation for richer concept synthesis.`;
    return {
      gamesCovered: rawCoveredCount,
      ...(stillMissingIds.length > 0 ? { missingGameIds: stillMissingIds } : {}),
      assistedTurns: rawAssisted,
      unassistedTurns: rawUnassisted,
      summary,
      byDifficulty: [],
      representativeMoments: rawMoments,
      uncertaintyNote: 'Precomputed artifacts are missing for selected games; raw fallback used.',
      llmSynthesized: false,
      retrievalStats: {
        tierUsed: 'raw_fallback',
        estimatedTokens: estimateTokens(summary),
        latencyMs: Date.now() - started,
      },
    };
  }

  const tendency = buildTendencyArtifact(selectedReviews, null).payload;
  const representativeMoments = selectedReviews
    .flatMap((r) => r.turningPoints)
    .sort((a, b) => (b.scoreLoss ?? 0) - (a.scoreLoss ?? 0))
    .slice(0, 4);

  const orderedReviews = [...selectedReviews].sort((a, b) => {
    const tA = new Date(gameSummaryById.get(a.gameId)?.updatedAt ?? 0).getTime();
    const tB = new Date(gameSummaryById.get(b.gameId)?.updatedAt ?? 0).getTime();
    return tB - tA;
  });
  const latestReview = orderedReviews[0] ?? null;
  const latestDigest = latestReview?.coachingDigest ?? null;
  let summary = tendency.narrativeSummary;
  if (latestDigest?.breakthroughSummary) {
    summary += ` Latest highlight: ${latestDigest.breakthroughSummary}.`;
  }
  if (latestDigest?.nextGameCue) {
    summary += ` Next-game cue: ${latestDigest.nextGameCue}`;
  }
  if (missingReviewIds.length > 0) {
    summary += ` (${missingReviewIds.length} selected game(s) skipped because they are unfinished, deleted, or stale.)`;
  }
  let llmSynthesized = false;

  const sharePrivateWithProvider = isPrivateHistorySharingAllowed(input.aiConfig?.providerId);

  const digestBullets = orderedReviews.slice(0, 12).map((r, idx) => {
    const d = r.coachingDigest;
    const rank = r.humanSLProfile.replace(/^rank_/, '');
    const base = `G${idx + 1}: ${r.boardSize}×${r.boardSize} ${rank} ${r.finalResultLabel ?? r.terminalReason} | unass=${r.recommendationMetrics.unassistedTurns} ass=${r.recommendationMetrics.assistedTurns}${r.undoStats?.undoCount ? ` undos=${r.undoStats.undoCount}` : ''}`;
    if (!d) return base;
    const parts = [base];
    if (d.peakLead) parts.push(`peak=${d.peakLead.scoreLead >= 0 ? '+' : ''}${d.peakLead.scoreLead}@M${d.peakLead.moveNumber}`);
    const fmtP = (p: { readonly soundRate: number | null; readonly turns: number }) =>
      p.turns > 0 && p.soundRate !== null ? `${Math.round(p.soundRate * 100)}%` : '—';
    parts.push(`arc=${fmtP(d.phaseArc.opening)}/${fmtP(d.phaseArc.middle)}/${fmtP(d.phaseArc.endgame)}`);
    if (d.urgencyClusterCount > 0) parts.push(`urgent_misses=${d.urgencyClusterCount}`);
    if (d.passAnomalyCount > 0) parts.push(`pass_guard=${d.passAnomalyCount}`);
    if (d.breakthroughSummary) parts.push(`bright="${d.breakthroughSummary.slice(0, 80)}"`);
    if (d.keyDecisionSummary) parts.push(`key="${d.keyDecisionSummary.slice(0, 80)}"`);
    if (sharePrivateWithProvider && d.playerVoiceHighlights.length > 0) {
      const safeVoice = d.playerVoiceHighlights
        .filter((v) => sanitizeHistoryText(v, input.catalog, theme, allowSpoilers))
        .slice(0, 2);
      if (safeVoice.length > 0) parts.push(`voice="${safeVoice.join(' | ').slice(0, 140)}"`);
    }
    return parts.join(' | ');
  });

  if (
    input.request.useLlm === true &&
    input.orchestrator &&
    input.aiConfig &&
    input.aiConfig.providerId !== 'offline_demo' &&
    selectedReviews.length > 0
  ) {
    const focusLabels = tendency.recurringMistakeConcepts.map(
      (cid) => GO_CONCEPT_RUBRIC.find((r) => r.id === cid)?.classicLabel ?? cid.replace(/_/g, ' '),
    );
    const prompt = [
      `Synthesize an encouraging, evidence-grounded longitudinal Go progress review (${theme} tone; zero win-rate pressure; do NOT treat assisted wins as independent mastery).`,
      `Cover: (1) breakthroughs & intuition growth, (2) recurring decision patterns, (3) one practical next-step progression cue (board size, rank, unassisted rhythm, or one focus habit).`,
      `Games: ${tendency.gamesAnalyzed} | Unassisted turns: ${tendency.unassistedTurns} across ${tendency.unassistedGamesCount ?? 0} game(s) (avg loss ${tendency.avgScoreLossUnassisted ?? 'n/a'}) | Assisted turns: ${tendency.assistedTurns} (avg loss ${tendency.avgScoreLossAssisted ?? 'n/a'})`,
      `By difficulty: ${JSON.stringify(tendency.byDifficulty)}`,
      `Recurring focus areas: ${focusLabels.join(', ') || 'none yet'}`,
      `Compact game digests:\n${digestBullets.join('\n')}`,
      `Representative moments: ${representativeMoments.map((m) => `Move ${m.moveNumber} ${m.coord} (-${m.scoreLoss?.toFixed(1) ?? '?'} pts)`).join('; ')}`,
      'Return strict JSON {"summary":"...","uncertaintyNote":"..."}.',
    ].join('\n');

    const llmRes = await input.orchestrator.executeStructuredJson<{
      readonly summary: string;
      readonly uncertaintyNote: string;
    }>({
      aiConfig: input.aiConfig,
      theme,
      spoilerSettings: { spoilersEnabled: allowSpoilers },
      prompt,
      outputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['summary', 'uncertaintyNote'],
        properties: {
          summary: { type: 'string', minLength: 1, maxLength: 2400 },
          uncertaintyNote: { type: 'string', minLength: 1, maxLength: 400 },
        },
      },
      parse: (parsed) => {
        if (!parsed || typeof parsed !== 'object') throw new Error('Expected object');
        const obj = parsed as { summary?: unknown; uncertaintyNote?: unknown };
        if (typeof obj.summary !== 'string' || typeof obj.uncertaintyNote !== 'string') {
          throw new Error('Missing summary/uncertaintyNote');
        }
        return { summary: obj.summary.trim(), uncertaintyNote: obj.uncertaintyNote.trim() };
      },
      extractLeakageText: (d) => `${d.summary}\n${d.uncertaintyNote}`,
    });
    if (llmRes.ok) {
      summary = llmRes.data.summary;
      llmSynthesized = true;
    }
  }

  return {
    gamesCovered: selectedReviews.length,
    ...(missingReviewIds.length > 0 ? { missingGameIds: missingReviewIds } : {}),
    assistedTurns: tendency.assistedTurns,
    unassistedTurns: tendency.unassistedTurns,
    summary,
    byDifficulty: tendency.byDifficulty,
    representativeMoments,
    uncertaintyNote: tendency.uncertaintyNote,
    llmSynthesized,
    retrievalStats: {
      tierUsed: 'structured_heads',
      estimatedTokens: estimateTokens(digestBullets.join('\n') || summary),
      latencyMs: Date.now() - started,
    },
  };
}

export function extractJournalReplayContextNote(entries: readonly JournalEntryRecord[]): string {
  if (entries.length === 0) return '';
  return entries.map((e) => `M${e.moveNo ?? '?'}: ${e.playerNote}`).join(' | ');
}

export { isMoveSound };
