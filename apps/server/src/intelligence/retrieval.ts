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
import { isMoveSound } from './deterministic-extractor.js';
import {
  buildPersonaMemoryScopeKey,
  selectMemoryBulletsForPrompt,
} from './persona-memory.js';

export function buildTendencyArtifact(
  reviews: readonly GameReviewArtifactPayload[],
  prev: TendencyArtifactPayload | null,
): {
  readonly payload: TendencyArtifactPayload;
  readonly changed: boolean;
  readonly whyChanged: string;
} {
  const gameIds = reviews.map((r) => r.gameId);
  if (
    prev &&
    prev.gamesAnalyzed === reviews.length &&
    prev.gameIds.length === gameIds.length &&
    prev.gameIds.every((id, idx) => id === gameIds[idx])
  ) {
    return {
      payload: prev,
      changed: false,
      whyChanged: 'No reviewed game additions or revisions changed global tendencies',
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

  const conceptTotals = new Map<GoConceptId, { slips: number; sound: number; obs: number }>();

  for (const rev of reviews) {
    const rm = rev.recommendationMetrics;
    totalEvaluatedTurns += rm.evaluatedTurns;
    assistedTurns += rm.assistedTurns;
    unassistedTurns += rm.unassistedTurns;
    unknownRecTurns += rm.unknownTurns;

    if (rm.avgScoreLossAssisted !== null && rm.assistedTurns > 0) {
      assistedLossSum += rm.avgScoreLossAssisted * rm.assistedTurns;
      assistedLossCount += rm.assistedTurns;
    }
    if (rm.avgScoreLossUnassisted !== null && rm.unassistedTurns > 0) {
      unassistedLossSum += rm.avgScoreLossUnassisted * rm.unassistedTurns;
      unassistedLossCount += rm.unassistedTurns;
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
    if (rm.avgScoreLossUnassisted !== null && rm.unassistedTurns > 0) {
      bucket.unassistedLossSum += rm.avgScoreLossUnassisted * rm.unassistedTurns;
      bucket.unassistedLossCount += rm.unassistedTurns;
      bucket.lossSum += rm.avgScoreLossUnassisted * rm.unassistedTurns;
      bucket.lossCount += rm.unassistedTurns;
    }
    if (rm.avgScoreLossAssisted !== null && rm.assistedTurns > 0) {
      bucket.lossSum += rm.avgScoreLossAssisted * rm.assistedTurns;
      bucket.lossCount += rm.assistedTurns;
    }
    bucket.soundTurns += rm.independentSoundTurns + rm.explicitAcceptedTurns;
    byRank.set(rev.humanSLProfile, bucket);

    for (const obs of rev.conceptObservations) {
      const curr = conceptTotals.get(obs.conceptId) ?? { slips: 0, sound: 0, obs: 0 };
      curr.slips += obs.slipCount;
      curr.sound += obs.soundCount;
      curr.obs += obs.observations;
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

  const recurringMistakeConcepts = Array.from(conceptTotals.entries())
    .filter(([, c]) => c.slips > 0)
    .sort((a, b) => b[1].slips / Math.max(1, b[1].obs) - a[1].slips / Math.max(1, a[1].obs))
    .slice(0, 3)
    .map(([id]) => id);

  const emergingStrengthConcepts = Array.from(conceptTotals.entries())
    .filter(([, c]) => c.sound > 0 && c.slips <= c.sound)
    .sort((a, b) => b[1].sound / Math.max(1, b[1].obs) - a[1].sound / Math.max(1, a[1].obs))
    .slice(0, 3)
    .map(([id]) => id);

  const avgScoreLossAssisted =
    assistedLossCount > 0 ? Number((assistedLossSum / assistedLossCount).toFixed(2)) : null;
  const avgScoreLossUnassisted =
    unassistedLossCount > 0 ? Number((unassistedLossSum / unassistedLossCount).toFixed(2)) : null;

  const independentDecisionTrend =
    unassistedTurns === 0
      ? 'No unassisted (recommendations OFF) turns recorded yet in reviewed games.'
      : `Across ${unassistedTurns} unassisted turns (${reviews.length} games), average unassisted loss is ${avgScoreLossUnassisted ?? 'n/a'} pts.`;

  const uncertaintyNote =
    reviews.length < 3 || totalEvaluatedTurns < 20
      ? `Small sample (${reviews.length} reviewed games, ${totalEvaluatedTurns} evaluated turns); treat patterns as tentative.`
      : `Based on ${reviews.length} games (${unassistedTurns} unassisted, ${assistedTurns} assisted, ${unknownRecTurns} unknown telemetry); assisted and unassisted turns are evaluated separately.`;

  const narrativeSummary = [
    `Reviewed ${reviews.length} completed game(s).`,
    independentDecisionTrend,
    recurringMistakeConcepts.length > 0
      ? `Focus areas: ${recurringMistakeConcepts.join(', ')}.`
      : 'No concentrated mistake cluster detected yet.',
  ].join(' ');

  const whyChanged = prev
    ? `Recomputed tendencies across ${reviews.length} games (was ${prev.gamesAnalyzed})`
    : `Initialized tendency profile from ${reviews.length} reviewed game(s)`;

  return {
    payload: {
      gamesAnalyzed: reviews.length,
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

  const playerTendencyBullets = tendency
    ? [tendency.narrativeSummary, tendency.uncertaintyNote]
    : [];

  const conceptFocusBullets = [...concepts]
    .sort((a, b) => (a.unassistedSoundRate ?? 1) - (b.unassistedSoundRate ?? 1))
    .slice(0, 3)
    .map((c) => {
      const entry = GO_CONCEPT_RUBRIC.find((r) => r.id === c.conceptId);
      const name = input.theme === 'classic' ? (entry?.classicLabel ?? c.conceptId) : (entry?.label ?? c.conceptId);
      return `${name}: stage=${c.stage}, unassisted=${c.unassistedSamples}, assisted=${c.assistedSamples}, coverage=${c.coverage}`;
    });

  const personaMemoryBullets = selectMemoryBulletsForPrompt(personaMemory, 3);
  const confirmedJournalBullets = journalEntries.map(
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
    generatedFromGameIds: tendency?.gameIds ?? [],
    playerTendencyBullets,
    conceptFocusBullets,
    personaMemoryBullets,
    confirmedJournalBullets,
    tokenEstimate: estimateTokens(summaryText),
  };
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
}): Promise<{
  readonly text: string;
  readonly tierUsed: 'context_pack' | 'structured_heads' | 'fts_expanded' | 'raw_fallback';
  readonly estimatedTokens: number;
  readonly artifactsConsulted: number;
}> {
  const allowSpoilers = input.theme === 'xianxia' && input.spoilersEnabled === true;
  const maxTokens = input.maxTokens ?? 480;
  const packScope = buildPersonaMemoryScopeKey({
    personaId: input.personaId,
    theme: input.theme,
    spoilerEligible: allowSpoilers,
  });

  const sections: string[] = [];
  let tierUsed: 'context_pack' | 'structured_heads' | 'fts_expanded' | 'raw_fallback' = 'context_pack';
  let artifactsConsulted = 0;

  // Tier 0: precomputed context_pack head matching exact theme + spoiler eligibility
  const packHead = await input.repo.getArtifactHead('context_pack', packScope);
  const packPayload = packHead
    ? parseArtifactPayload<ContextPackArtifactPayload>(await input.repo.getArtifact(packHead.artifactId))
    : null;

  if (packPayload) {
    artifactsConsulted += 1;
    if (packPayload.playerTendencyBullets.length > 0) {
      sections.push('Tendencies: ' + packPayload.playerTendencyBullets.join(' '));
    }
    if (packPayload.conceptFocusBullets.length > 0) {
      sections.push('Concept progress: ' + packPayload.conceptFocusBullets.join(' | '));
    }
    if (packPayload.personaMemoryBullets.length > 0) {
      sections.push('Shared persona callbacks: ' + packPayload.personaMemoryBullets.join(' | '));
    }
    if (packPayload.confirmedJournalBullets.length > 0) {
      sections.push('Confirmed player journal notes: ' + packPayload.confirmedJournalBullets.join(' | '));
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
    if (dynamicPack.personaMemoryBullets.length > 0) {
      artifactsConsulted += 1;
      sections.push('Shared persona callbacks: ' + dynamicPack.personaMemoryBullets.join(' | '));
    }
    if (dynamicPack.confirmedJournalBullets.length > 0) {
      sections.push('Confirmed player journal notes: ' + dynamicPack.confirmedJournalBullets.join(' | '));
    }
  }

  // Tier 2: FTS5 expansion over active heads when a player query asks about prior moments
  if (input.queryText && input.queryText.trim().length >= 3) {
    const ftsHits = await input.repo.searchArtifactsFts(input.queryText, {
      headsOnly: true,
      theme: input.theme,
      ...(allowSpoilers ? {} : { spoilerEligible: false }),
      limit: 4,
    });
    if (ftsHits.length > 0) {
      const games = await input.repo.listGames();
      const finishedIds = new Set(
        games.filter((g) => g.phase === 'finished').map((g) => g.gameId),
      );
      const activeHits = ftsHits.filter((a) => {
        if (
          (a.category === 'game_review' ||
            a.category === 'journal_candidate' ||
            a.category === 'perception_delta') &&
          a.gameId !== null
        ) {
          return finishedIds.has(a.gameId);
        }
        return true;
      });
      if (activeHits.length > 0) {
        tierUsed = 'fts_expanded';
        artifactsConsulted += activeHits.length;
        const lines = activeHits
          .filter((a) => sanitizeHistoryText(a.summary, input.catalog, input.theme, allowSpoilers))
          .map((a) => `[${a.category}:${a.scopeKey}] ${a.summary.slice(0, 180)}`);
        if (lines.length > 0) {
          sections.push('Relevant past records: ' + lines.join(' | '));
        }
      }
    }
  }

  // Tier 3: bounded raw fallback ONLY if artifacts yielded nothing and query is non-empty
  if (sections.length === 0 && input.queryText && input.queryText.trim().length >= 3) {
    tierUsed = 'raw_fallback';
    const games = await input.repo.listGames();
    const recent = games.filter((g) => g.phase === 'finished').slice(0, 2);
    const notes: string[] = [];
    for (const g of recent) {
      const full = await input.repo.loadGame(g.gameId);
      const eligible = filterEligibleHistory(
        full.banterHistory.map((b) => ({ ...b, id: b.entryId })),
        allowSpoilers ? { spoilersEnabled: true } : DEFAULT_SPOILER_SETTINGS,
        input.theme,
      );
      const lastAi = eligible.findLast((b) => b.speakerRole === 'ai');
      if (lastAi && sanitizeHistoryText(lastAi.message, input.catalog, input.theme, allowSpoilers)) {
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
  if (estimateTokens(text) > maxTokens) {
    const charCap = Math.max(120, Math.floor((maxTokens - 8) * 2.5));
    text = text.slice(0, charCap);
  }

  return {
    text,
    tierUsed,
    estimatedTokens: text ? estimateTokens(text) : 0,
    artifactsConsulted,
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
  const targetGameIds =
    input.request.gameIds && input.request.gameIds.length > 0
      ? input.request.gameIds
      : allGames.filter((g) => g.phase === 'finished').map((g) => g.gameId);

  const selectedReviews: GameReviewArtifactPayload[] = [];
  for (const gid of targetGameIds) {
    const head = await input.repo.getArtifactHead('game_review', `game:${gid}`);
    if (!head) continue;
    const art = await input.repo.getArtifact(head.artifactId);
    const payload = parseArtifactPayload<GameReviewArtifactPayload>(art);
    if (!payload) continue;
    if (theme === 'classic' && payload.theme === 'xianxia') {
      // Project safely without leaking xianxia prose.
      selectedReviews.push({
        ...payload,
        mentorSummary: `Match on ${payload.boardSize}x${payload.boardSize}: ${payload.recommendationMetrics.unassistedTurns} unassisted, ${payload.recommendationMetrics.assistedTurns} assisted turns.`,
      });
    } else {
      selectedReviews.push(payload);
    }
  }

  if (selectedReviews.length === 0 && targetGameIds.length > 0) {
    // Fallback to direct turn scan if no review artifacts exist yet.
    let assisted = 0;
    let unassisted = 0;
    const moments: GameTurningPoint[] = [];
    for (const gid of targetGameIds.slice(0, 5)) {
      const game = await input.repo.loadGame(gid).catch(() => null);
      if (!game) continue;
      for (const turn of game.turns) {
        const rt = turn.recommendationTelemetry;
        if (rt && rt.source !== 'unknown') {
          if (rt.shownAtCommit || rt.revealedDuringTurn) assisted += 1;
          else unassisted += 1;
        }
        if ((turn.playerAssessment?.scoreLoss ?? 0) >= 1.5 && moments.length < 3) {
          moments.push({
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
    const summary = `Scanned ${targetGameIds.length} game(s) without precomputed review artifacts (${unassisted} unassisted, ${assisted} assisted turns). Run or retry game review generation for richer concept synthesis.`;
    return {
      gamesCovered: targetGameIds.length,
      assistedTurns: assisted,
      unassistedTurns: unassisted,
      summary,
      byDifficulty: [],
      representativeMoments: moments,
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

  let summary = tendency.narrativeSummary;
  let llmSynthesized = false;

  if (
    input.request.useLlm === true &&
    input.orchestrator &&
    input.aiConfig &&
    input.aiConfig.providerId !== 'offline_demo' &&
    selectedReviews.length > 0
  ) {
    const prompt = [
      `Synthesize an encouraging, evidence-grounded longitudinal Go progress review (${theme} tone; zero win-rate pressure; do NOT treat assisted wins as independent mastery).`,
      `Games: ${tendency.gamesAnalyzed} | Unassisted turns: ${tendency.unassistedTurns} (avg loss ${tendency.avgScoreLossUnassisted ?? 'n/a'}) | Assisted turns: ${tendency.assistedTurns} (avg loss ${tendency.avgScoreLossAssisted ?? 'n/a'})`,
      `By difficulty: ${JSON.stringify(tendency.byDifficulty)}`,
      `Recurring focus areas: ${tendency.recurringMistakeConcepts.join(', ') || 'none'}`,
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
          summary: { type: 'string', minLength: 1, maxLength: 1200 },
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
    assistedTurns: tendency.assistedTurns,
    unassistedTurns: tendency.unassistedTurns,
    summary,
    byDifficulty: tendency.byDifficulty,
    representativeMoments,
    uncertaintyNote: tendency.uncertaintyNote,
    llmSynthesized,
    retrievalStats: {
      tierUsed: 'structured_heads',
      estimatedTokens: estimateTokens(summary),
      latencyMs: Date.now() - started,
    },
  };
}

export function extractJournalReplayContextNote(entries: readonly JournalEntryRecord[]): string {
  if (entries.length === 0) return '';
  return entries.map((e) => `M${e.moveNo ?? '?'}: ${e.playerNote}`).join(' | ');
}

export { isMoveSound };
