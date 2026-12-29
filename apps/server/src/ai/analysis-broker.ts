import {
  GoGameSession,
  convertBlackScoreLeadToPerspective,
  extractPolicyForMove,
  gtpToVertex,
  oppositeColor,
  policyIndexToVertex,
  vertexToGtp,
} from '@dao-of-go/go-core';
import type { KataGoAnalysisResultRaw } from '@dao-of-go/go-core';
import type { KataGoSupervisor } from '@dao-of-go/go-core/katago';
import type {
  AlternativeMove,
  AnalysisBrokerEvidence,
  AnalysisBrokerQuery,
  RecommendationProfile,
  StoneColor,
  StoredGame,
  StudyBranch,
  TurnRecord,
} from '@dao-of-go/shared';
import {
  extractNormalizedBoardCoords,
  extractOrderedVariationTokens,
  sanitizeToOccupiedCoordsOnly,
} from './conceptual-distiller.js';
import { buildRetrospectiveMoveIntentBrief, formatMoveIntentBriefForPrompt } from './intent-card.js';
import {
  buildStudyBranch,
  formatStudyBranchLine,
  replayPvSafely,
} from './study-evidence.js';

export const DEFAULT_ASK_DEADLINE_MS = 10_000;
export const BROKER_MAX_MOVES = 3;
export const BROKER_MAX_VARIATION_PLIES = 6;

export interface RequestAnalysisContext {
  readonly game: StoredGame;
  readonly session: GoGameSession;
  readonly deadlineMs: number;
  readonly isGpu: boolean;
  readonly maxProbes: number;
  readonly maxPly: number;
  readonly probeVisits: number;
  readonly unassistedMode: boolean;
  readonly recommendationProfile: RecommendationProfile;
  probeCount: number;
  remainingMs(): number;
  canProbe(minMs?: number): boolean;
  assertFresh(): Promise<boolean>;
}

export function createRequestAnalysisContext(input: {
  readonly game: StoredGame;
  readonly session: GoGameSession;
  readonly unassistedMode: boolean;
  readonly recommendationProfile: RecommendationProfile;
  readonly isGpu: boolean;
  readonly loadLatestGame?: () => Promise<StoredGame>;
  readonly deadlineMs?: number;
}): RequestAnalysisContext {
  const initialRevision = input.game.gameRevision;
  const initialMovePrefix = input.game.moves.map((m) => `${m.color}:${m.gtpCoord}`).join(',');
  const initialRecProfile = input.recommendationProfile;
  const initialEngineMode = input.game.settings.engineMode;
  const initialEnriched = input.game.settings.enrichedAnalysis ?? true;

  const ctx: RequestAnalysisContext = {
    game: input.game,
    session: input.session,
    deadlineMs: input.deadlineMs ?? Date.now() + DEFAULT_ASK_DEADLINE_MS,
    isGpu: input.isGpu,
    maxProbes: input.isGpu ? 3 : 2,
    maxPly: BROKER_MAX_VARIATION_PLIES,
    probeVisits: input.isGpu ? 120 : 40,
    unassistedMode: input.unassistedMode,
    recommendationProfile: input.recommendationProfile,
    probeCount: 0,
    remainingMs() {
      return Math.max(0, this.deadlineMs - Date.now());
    },
    canProbe(minMs = 1_000) {
      return this.probeCount < this.maxProbes && this.remainingMs() >= minMs;
    },
    async assertFresh() {
      if (!input.loadLatestGame) return true;
      try {
        const latest = await input.loadLatestGame();
        if (latest.gameRevision !== initialRevision) return false;
        const latestPrefix = latest.moves.map((m) => `${m.color}:${m.gtpCoord}`).join(',');
        if (latestPrefix !== initialMovePrefix) return false;
        if ((latest.settings.recommendationProfile ?? 'superhuman') !== initialRecProfile) return false;
        if (latest.settings.engineMode !== initialEngineMode) return false;
        if ((latest.settings.enrichedAnalysis ?? true) !== initialEnriched) return false;
        return true;
      } catch {
        return false;
      }
    },
  };
  return ctx;
}

export function formatQualityBand(drop: number): string {
  if (drop < 0.8) return 'strong / sound';
  if (drop < 2.0) return 'playable / slight inaccuracy';
  if (drop < 4.5) return 'mistake';
  return 'blunder';
}

function formatPerspectiveBalanceBand(lead: number, mover: StoneColor): string {
  const abs = Math.abs(lead);
  const side = mover === 'B' ? 'Black' : 'White';
  const opp = mover === 'B' ? 'White' : 'Black';
  const leader = lead > 0 ? side : opp;
  if (abs < 1.5) return 'roughly even';
  if (abs < 4.0) return `${leader} holds a slight edge`;
  if (abs < 10.0) return `${leader} holds a comfortable edge`;
  return `${leader} holds a decisive edge`;
}

function getFreshStoredRecs(game: StoredGame, session: GoGameSession): readonly AlternativeMove[] {
  const latestTurn = game.turns.at(-1);
  if (!latestTurn?.recommendedNextMoves || latestTurn.recommendedNextMoves.length === 0) {
    return [];
  }
  const latestTurnMoveNum = latestTurn.aiMoveNumber ?? latestTurn.playerMoveNumber;
  if (
    (game.settings.opponentMode === 'human_local' || latestTurn.aiMoveNumber !== null) &&
    session.getMoves().length === latestTurnMoveNum
  ) {
    return latestTurn.recommendedNextMoves;
  }
  return [];
}

function extractExplicitVariation(question: string, boardSize: GoGameSession['rules']['boardSize']): readonly string[] {
  // Explicit arrow/dash/comma sequences (e.g. "D1 -> H7 -> G8 -> D1", "D4-E5-F6", "PASS -> PASS").
  const arrowSeqRe = /\b((?:[A-HJ-T](?:1[0-9]|[1-9])|PASS)(?:\s*(?:->|→|–|,|-|\bthen\b)\s*(?:[A-HJ-T](?:1[0-9]|[1-9])|PASS))+)\b/i;
  const arrowMatch = arrowSeqRe.exec(question);
  if (arrowMatch?.[1]) {
    const tokens = extractOrderedVariationTokens(arrowMatch[1], boardSize, BROKER_MAX_VARIATION_PLIES);
    if (tokens.length >= 2) return tokens;
  }
  // Phrases like "what if I play D4 and White answers E5" / "if B plays D4 White plays E5".
  if (/\b(?:what\s+if|suppose|if\s+(?:i|black|white)\s+play|if\s+they\s+(?:answer|reply)|variation|sequence|line)\b/i.test(question)) {
    const tokens = extractOrderedVariationTokens(question, boardSize, BROKER_MAX_VARIATION_PLIES);
    if (tokens.length >= 2 && !/\b(?:vs\.?|versus|compare|instead\s+of|or)\b/i.test(question)) {
      return tokens;
    }
  }
  return [];
}

function findPlayedAiTurnForQuestion(
  game: StoredGame,
  question: string,
): TurnRecord | null {
  const moveNumMatch = /\bmove\s*#?(\d+)\b/i.exec(question);
  if (moveNumMatch?.[1]) {
    const targetNum = Number(moveNumMatch[1]);
    const match = game.turns.find((t) => t.aiMoveNumber === targetNum && t.aiMoveGtp);
    if (match) return match;
  }
  const latestAiTurn = [...game.turns].reverse().find((t) => t.aiMoveGtp !== null);
  if (!latestAiTurn?.aiMoveGtp) return null;
  if (/\b(?:why\s+did\s+you\s+play|what\s+were\s+you\s+aiming\s+for|your\s+last\s+move|why\s+that\s+move)\b/i.test(question)) {
    const named = extractNormalizedBoardCoords(question, game.rules.boardSize);
    if (named.length > 0) {
      const targetUpper = named[0]!.toUpperCase();
      const matched = [...game.turns].reverse().find(
        (t) => t.aiMoveGtp && t.aiMoveGtp.trim().toUpperCase() === targetUpper,
      );
      if (matched) return matched;
    }
    return latestAiTurn;
  }
  return null;
}

/**
 * Deterministic router handling the vast majority of study questions in 1 LLM call
 * (zero extra planner call).
 */
export function routeStudyQuestion(input: {
  readonly game: StoredGame;
  readonly session: GoGameSession;
  readonly question: string;
  readonly unassistedMode: boolean;
}): AnalysisBrokerQuery | null {
  const { game, session, question, unassistedMode } = input;
  if (game.phase !== 'playing') return null;

  const q = question.trim();
  if (!q) return null;

  // 1. Explicit variation / sequence check (e.g. "D4 -> E5 -> F6").
  const variation = extractExplicitVariation(q, game.rules.boardSize);
  if (variation.length >= 2) {
    return { kind: 'evaluateVariation', moves: undefined, variation, source: 'deterministic' };
  }

  // 2. Played AI move intent ("Why did you play F3?").
  const playedAiTurn = findPlayedAiTurnForQuestion(game, q);
  if (playedAiTurn) {
    return {
      kind: 'explainPlayedMove',
      moveNumber: playedAiTurn.aiMoveNumber,
      moves: playedAiTurn.aiMoveGtp ? [playedAiTurn.aiMoveGtp] : undefined,
      source: 'deterministic',
    };
  }

  const mover = session.getCurrentTurn();
  const namedLegal = extractNormalizedBoardCoords(q, game.rules.boardSize).filter((coord) => {
    try {
      const v = gtpToVertex(coord, game.rules.boardSize);
      return v !== null && session.validateVertex(mover, v) === null;
    } catch {
      return false;
    }
  });

  // 3. Passing recommendation question.
  if (!unassistedMode && /\b(?:why\s+(?:is\s+)?pass(?:ing)?|why\s+pass\s+now)\b/i.test(q)) {
    return {
      kind: 'explainRecommendation',
      moves: ['PASS'],
      source: 'deterministic',
    };
  }

  // 4. Compare A vs B (explicit contrast).
  if (namedLegal.length >= 2 && /\b(?:vs\.?|versus|compare|instead\s+of|over|difference\s+between|better)\b/i.test(q)) {
    return {
      kind: 'compareAlternatives',
      moves: namedLegal.slice(0, BROKER_MAX_MOVES),
      source: 'deterministic',
    };
  }

  // 5. "Why E5?" / "Explain E5" / "Why is E5 recommended?"
  if (
    !unassistedMode &&
    namedLegal.length === 1 &&
    /\b(?:why|explain|recommended|purpose|idea|good\s+here)\b/i.test(q)
  ) {
    return {
      kind: 'explainRecommendation',
      moves: [namedLegal[0]!],
      source: 'deterministic',
    };
  }

  // 6. Named candidate probe ("What about E6?" / "Analyze E6").
  if (namedLegal.length >= 1) {
    return {
      kind: 'compareAlternatives',
      moves: namedLegal.slice(0, BROKER_MAX_MOVES),
      source: 'deterministic',
    };
  }

  return null;
}

export function buildBrokerPlannerPrompt(input: {
  readonly game: StoredGame;
  readonly session: GoGameSession;
  readonly question: string;
  readonly unassistedMode: boolean;
}): string {
  const { game, session, question, unassistedMode } = input;
  const lastAi = [...game.turns].reverse().find((t) => t.aiMoveGtp);
  const lastAiInfo = lastAi ? `Last AI move: Move ${lastAi.aiMoveNumber ?? '?'} (${lastAi.aiMoveGtp}).` : 'No AI move yet.';
  return [
    `You route a Go study question to one safe read-only analysis tool (or "none").`,
    `Board size: ${game.rules.boardSize}x${game.rules.boardSize} | To play: ${session.getCurrentTurn()} | ${lastAiInfo}`,
    `Unassisted mode (recommendations hidden): ${unassistedMode}.`,
    unassistedMode
      ? 'STRICT RULE: Because recommendations are hidden, NEVER propose any board coordinates the player did NOT write themselves. Use query="none" if the player asked for suggestions or general guidance.'
      : 'Pick the single most helpful tool query:',
    '- "none": conceptual advice, mood/banter, or no concrete move/sequence lookup needed.',
    '- "explainRecommendation": explain why a recommended move (moves[0], optional contrast moves[1]) works.',
    '- "compareAlternatives": compare 1-3 legal candidate moves (moves[]).',
    '- "explainPlayedMove": explain the aim of a previously played AI move (moveNumber).',
    '- "evaluateVariation": replay up to 6 legal alternating moves (variation[]).',
    `Player question: ${JSON.stringify(question)}`,
    'Return strictly valid JSON: { "query": ..., "moves": [...], "variation": [...], "moveNumber": integer|null }.',
  ].join('\n');
}

export function validatePlannerQuery(input: {
  readonly rawQuery: AnalysisBrokerQuery | null;
  readonly game: StoredGame;
  readonly session: GoGameSession;
  readonly question: string;
  readonly unassistedMode: boolean;
}): AnalysisBrokerQuery | null {
  const { rawQuery, game, session, question, unassistedMode } = input;
  if (!rawQuery) return null;

  const questionCoords = new Set(
    extractNormalizedBoardCoords(question, game.rules.boardSize).map((c) => c.toUpperCase()),
  );
  const mover = session.getCurrentTurn();

  const validateSingleCoord = (raw: string): string | null => {
    const upper = raw.trim().toUpperCase();
    if (upper === 'PASS') return 'PASS';
    try {
      const v = gtpToVertex(upper, game.rules.boardSize);
      return v ? upper : null;
    } catch {
      return null;
    }
  };

  if (rawQuery.kind === 'explainRecommendation') {
    if (unassistedMode) return null;
    const cleaned = (rawQuery.moves ?? [])
      .map(validateSingleCoord)
      .filter((c): c is string => c !== null)
      .slice(0, 2);
    if (cleaned.length === 0) return null;
    return { kind: 'explainRecommendation', moves: cleaned, source: 'planner' };
  }

  if (rawQuery.kind === 'compareAlternatives') {
    const cleaned = (rawQuery.moves ?? [])
      .map(validateSingleCoord)
      .filter((c): c is string => c !== null)
      .filter((c) => c === 'PASS' || session.validateVertex(mover, gtpToVertex(c, game.rules.boardSize)!) === null)
      .filter((c) => !unassistedMode || questionCoords.has(c))
      .slice(0, BROKER_MAX_MOVES);
    if (cleaned.length === 0) return null;
    return { kind: 'compareAlternatives', moves: cleaned, source: 'planner' };
  }

  if (rawQuery.kind === 'explainPlayedMove') {
    if (typeof rawQuery.moveNumber === 'number' && Number.isInteger(rawQuery.moveNumber)) {
      const found = game.turns.find((t) => t.aiMoveNumber === rawQuery.moveNumber && t.aiMoveGtp);
      if (!found) return null;
      return { kind: 'explainPlayedMove', moveNumber: rawQuery.moveNumber, source: 'planner' };
    }
    const latestAi = [...game.turns].reverse().find((t) => t.aiMoveGtp !== null);
    return latestAi?.aiMoveNumber
      ? { kind: 'explainPlayedMove', moveNumber: latestAi.aiMoveNumber, source: 'planner' }
      : null;
  }

  if (rawQuery.kind === 'evaluateVariation') {
    const rawSeq = (rawQuery.variation ?? []).slice(0, BROKER_MAX_VARIATION_PLIES);
    if (rawSeq.length === 0) return null;
    const validatedSeq: string[] = [];
    // Validate each ply in exact order; NEVER drop invalid/disallowed middle plies (which flips stone colors).
    for (const raw of rawSeq) {
      const coord = validateSingleCoord(raw);
      if (!coord) return null;
      if (unassistedMode && coord !== 'PASS' && !questionCoords.has(coord)) return null;
      validatedSeq.push(coord);
    }
    return { kind: 'evaluateVariation', variation: validatedSeq, source: 'planner' };
  }

  return null;
}

function findIntuitiveContrastMove(input: {
  readonly session: GoGameSession;
  readonly targetMove: string;
  readonly baseline: KataGoAnalysisResultRaw | null;
  readonly storedRecs: readonly AlternativeMove[];
}): string | null {
  const targetUpper = input.targetMove.toUpperCase();
  const mover = input.session.getCurrentTurn();
  const size = input.session.rules.boardSize;

  // Prefer a distinct high-human-policy move from baseline.humanPolicy when available.
  if (input.baseline?.humanPolicy && input.baseline.humanPolicy.length > 0) {
    let bestCoord: string | null = null;
    let bestProb = 0;
    for (let i = 0; i < input.baseline.humanPolicy.length; i += 1) {
      const prob = input.baseline.humanPolicy[i];
      if (typeof prob !== 'number' || !Number.isFinite(prob) || prob <= bestProb) continue;
      const v = policyIndexToVertex(i, size);
      if (!v) continue;
      if (input.session.validateVertex(mover, v) !== null) continue;
      const coord = vertexToGtp(v, size).toUpperCase();
      if (coord === targetUpper) continue;
      bestProb = prob;
      bestCoord = coord;
    }
    if (bestCoord && bestProb >= 0.08) return bestCoord;
  }

  // Fallback: #2 distinct legal root move from baseline or displayed recommendations.
  const baselineMoves = (input.baseline?.moveInfos ?? [])
    .slice()
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  for (const m of baselineMoves) {
    const coord = m.move.trim().toUpperCase();
    if (coord === targetUpper) continue;
    if (coord === 'PASS') return 'PASS';
    try {
      const v = gtpToVertex(coord, size);
      if (v && input.session.validateVertex(mover, v) === null) return coord;
    } catch {
      continue;
    }
  }
  for (const r of input.storedRecs) {
    const coord = r.gtpCoord.trim().toUpperCase();
    if (coord !== targetUpper) return coord;
  }
  return null;
}

export async function executeBrokerQuery(input: {
  readonly ctx: RequestAnalysisContext;
  readonly query: AnalysisBrokerQuery;
  readonly baseline: KataGoAnalysisResultRaw | null;
  readonly kataGo: KataGoSupervisor | null;
}): Promise<AnalysisBrokerEvidence> {
  const { ctx, query, baseline, kataGo } = input;
  const { game, session, unassistedMode } = ctx;
  const mover = session.getCurrentTurn();
  const storedRecs = getFreshStoredRecs(game, session);

  const baselineMap = new Map<string, { scoreLead: number; pv: readonly string[]; visits: number; humanPolicy: number | null }>();
  let baselineBestLead: number | null = null;
  let baselineTopCoord: string | null = null;
  if (baseline) {
    const sorted = (baseline.moveInfos ?? [])
      .slice()
      .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    for (const info of sorted) {
      if (!Number.isFinite(info.scoreLead)) continue;
      const key = info.move.trim().toUpperCase();
      const lead = convertBlackScoreLeadToPerspective(info.scoreLead, mover);
      if (!baselineTopCoord) baselineTopCoord = key;
      if (baselineBestLead === null || lead > baselineBestLead) baselineBestLead = lead;
      if (!baselineMap.has(key)) {
        const vertex = key === 'PASS' ? null : (() => {
          try {
            return gtpToVertex(key, session.rules.boardSize);
          } catch {
            return undefined;
          }
        })();
        const hp =
          vertex === undefined
            ? null
            : extractPolicyForMove(baseline.humanPolicy, vertex, session.rules.boardSize);
        baselineMap.set(key, {
          scoreLead: lead,
          pv: info.pv ?? [],
          visits: info.visits ?? 0,
          humanPolicy: hp,
        });
      }
    }
    if (
      baselineBestLead === null &&
      typeof baseline.rootInfo?.scoreLead === 'number' &&
      Number.isFinite(baseline.rootInfo.scoreLead)
    ) {
      baselineBestLead = convertBlackScoreLeadToPerspective(baseline.rootInfo.scoreLead, mover);
    }
  }

  const storedMap = new Map<string, AlternativeMove>();
  let storedBestLead: number | null = null;
  for (const r of storedRecs) {
    const key = r.gtpCoord.trim().toUpperCase();
    storedMap.set(key, r);
    if (storedBestLead === null || r.scoreLead > storedBestLead) storedBestLead = r.scoreLead;
  }

  const effectiveBestLead = baselineBestLead ?? storedBestLead;

  const ensureProbeResults = async (
    needed: readonly string[],
  ): Promise<Map<string, { scoreLead: number; pv: readonly string[]; visits: number }>> => {
    const out = new Map<string, { scoreLead: number; pv: readonly string[]; visits: number }>();
    const missing = needed
      .map((c) => c.trim().toUpperCase())
      .filter((c, i, arr) => c !== 'PASS' && arr.indexOf(c) === i && !baselineMap.has(c) && !storedMap.has(c));
    if (
      missing.length === 0 ||
      !kataGo ||
      game.settings.engineMode === 'offline_demo' ||
      !ctx.canProbe(1_000)
    ) {
      return out;
    }
    if (!(await ctx.assertFresh())) return out;
    ctx.probeCount += 1;
    const probed = await kataGo.probeCandidateMoves({
      session,
      mover,
      engineMode: game.settings.engineMode,
      humanSLProfile: game.settings.humanSLProfile,
      candidateMoves: missing,
      maxVisits: ctx.probeVisits,
      timeoutMs: Math.min(4_000, ctx.remainingMs()),
    });
    if (probed) {
      for (const info of probed.moveInfos ?? []) {
        if (!Number.isFinite(info.scoreLead)) continue;
        const key = info.move.trim().toUpperCase();
        out.set(key, {
          scoreLead: convertBlackScoreLeadToPerspective(info.scoreLead, mover),
          pv: info.pv ?? [],
          visits: info.visits ?? 0,
        });
      }
    }
    return out;
  };

  // --- 1. explainRecommendation ---
  if (query.kind === 'explainRecommendation') {
    if (unassistedMode) {
      return {
        evidenceId: 'P1',
        kind: 'explainRecommendation',
        status: 'rejected',
        headline: 'Hidden under unassisted play mode',
        details: ['Recommendations are currently hidden; explain conceptually without naming coordinates.'],
        redactedForUnassisted: true,
      };
    }
    const targetRaw = (query.moves?.[0] ?? storedRecs[0]?.gtpCoord ?? baselineTopCoord ?? '').trim().toUpperCase();
    if (!targetRaw) {
      return {
        evidenceId: 'P1',
        kind: 'explainRecommendation',
        status: 'unavailable',
        headline: 'No recommended move available to explain',
        details: [],
      };
    }
    const contrastCoord =
      (query.moves?.[1] ? query.moves[1].trim().toUpperCase() : null) ??
      findIntuitiveContrastMove({ session, targetMove: targetRaw, baseline, storedRecs });
    const probedMap = await ensureProbeResults(contrastCoord ? [targetRaw, contrastCoord] : [targetRaw]);

    const makeBranch = (coord: string, source: StudyBranch['source']): StudyBranch => {
      // Keep displayed score, PV, and reference score strictly from the same stored search snapshot.
      const stored = storedMap.get(coord);
      const base = baselineMap.get(coord);
      const probe = probedMap.get(coord);
      const useStored = source === 'displayed' && stored !== undefined;
      const scoreLead = useStored
        ? stored.scoreLead
        : (base?.scoreLead ?? probe?.scoreLead ?? stored?.scoreLead ?? null);
      const pv = useStored
        ? stored.pv
        : (base?.pv ?? probe?.pv ?? stored?.pv ?? []);
      const visits = useStored ? null : (base?.visits ?? probe?.visits ?? null);
      const refBest = useStored
        ? storedBestLead
        : (baselineBestLead ?? storedBestLead);
      const scoreLoss =
        scoreLead !== null && refBest !== null ? Math.max(0, refBest - scoreLead) : null;
      return buildStudyBranch({
        session,
        move: coord,
        source: useStored ? 'displayed' : source === 'displayed' ? 'named' : source,
        rawPv: pv,
        visits,
        scoreLead,
        scoreLoss,
        humanPolicy: useStored ? null : (base?.humanPolicy ?? null),
        maxPlies: 4,
      });
    };

    const targetBranch = makeBranch(targetRaw, storedMap.has(targetRaw) ? 'displayed' : 'named');
    const branches: StudyBranch[] = [targetBranch];
    if (contrastCoord && contrastCoord !== targetRaw) {
      branches.push(makeBranch(contrastCoord, query.moves?.[1] ? 'named' : 'intuitive_contrast'));
    }

    let disagreementNote: string | null = null;
    if (storedMap.has(targetRaw) && baselineTopCoord && baselineTopCoord !== targetRaw) {
      const targetLead = baselineMap.get(targetRaw)?.scoreLead;
      const gap =
        targetLead !== undefined && baselineBestLead !== null
          ? Math.max(0, baselineBestLead - targetLead)
          : null;
      if (gap !== null && gap >= 0.8) {
        disagreementNote = `Displayed recommendation ${targetRaw} stays our focus; a fresh read also likes ${baselineTopCoord} (~${gap.toFixed(1)} pts sharper). Acknowledge the slight search shift honestly.`;
      }
    }

    return {
      evidenceId: 'P1',
      kind: 'explainRecommendation',
      status: 'ok',
      headline: contrastCoord
        ? `Comparing ${targetRaw} vs. ${contrastCoord}`
        : `Explaining ${targetRaw}`,
      details: branches.map((b) => `${b.move} (${b.source}): ${formatStudyBranchLine(b)}`),
      branches,
      disagreementNote,
    };
  }

  // --- 2. compareAlternatives ---
  if (query.kind === 'compareAlternatives') {
    const coords = (query.moves ?? []).map((c) => c.trim().toUpperCase()).slice(0, BROKER_MAX_MOVES);
    if (coords.length === 0) {
      return {
        evidenceId: 'P1',
        kind: 'compareAlternatives',
        status: 'unavailable',
        headline: 'No legal candidate coordinates specified',
        details: [],
      };
    }
    const probedMap = await ensureProbeResults(coords);
    const branches: StudyBranch[] = [];
    const details: string[] = [];

    for (const coord of coords) {
      const stored = storedMap.get(coord);
      const base = baselineMap.get(coord);
      const probe = probedMap.get(coord);
      const useFresh = base !== undefined || probe !== undefined;
      const useStored = !unassistedMode && !useFresh && stored !== undefined;
      const scoreLead = useFresh
        ? (base?.scoreLead ?? probe?.scoreLead ?? null)
        : (stored?.scoreLead ?? null);
      const pv = unassistedMode
        ? []
        : useFresh
          ? (base?.pv ?? probe?.pv ?? [])
          : (stored?.pv ?? []);
      const visits = useFresh ? (base?.visits ?? probe?.visits ?? null) : null;
      const refBest = useFresh ? (baselineBestLead ?? storedBestLead) : storedBestLead;
      const scoreLoss =
        scoreLead !== null && refBest !== null ? Math.max(0, refBest - scoreLead) : null;
      const branch = buildStudyBranch({
        session,
        move: coord,
        source: useStored ? 'displayed' : 'named',
        rawPv: pv,
        visits,
        scoreLead: unassistedMode ? null : scoreLead,
        scoreLoss: unassistedMode ? null : scoreLoss,
        humanPolicy: unassistedMode ? null : (base?.humanPolicy ?? null),
        maxPlies: unassistedMode ? 1 : 4,
      });
      branches.push(branch);
      if (unassistedMode) {
        const band = scoreLoss !== null ? formatQualityBand(scoreLoss) : 'tactical facts only';
        const rawFacts = branch.verifiedFacts.slice(0, 2).join('; ');
        const cleanFacts = sanitizeToOccupiedCoordsOnly(rawFacts, session, new Set([coord]));
        details.push(`${coord}: ${band}${cleanFacts ? ` | ${cleanFacts}` : ''}`);
      } else {
        details.push(`${coord}: ${formatStudyBranchLine(branch)}`);
      }
    }

    return {
      evidenceId: 'P1',
      kind: 'compareAlternatives',
      status: 'ok',
      headline: `Comparison of ${coords.join(' vs. ')}`,
      details,
      branches,
      redactedForUnassisted: unassistedMode,
    };
  }

  // --- 3. explainPlayedMove ---
  if (query.kind === 'explainPlayedMove') {
    const targetTurn =
      (typeof query.moveNumber === 'number'
        ? game.turns.find((t) => t.aiMoveNumber === query.moveNumber && t.aiMoveGtp)
        : undefined) ??
      [...game.turns].reverse().find((t) => t.aiMoveGtp !== null);
    if (!targetTurn) {
      return {
        evidenceId: 'P1',
        kind: 'explainPlayedMove',
        status: 'unavailable',
        headline: 'No played opponent move found to explain',
        details: [],
      };
    }
    const brief = buildRetrospectiveMoveIntentBrief({
      game,
      targetTurn,
    });
    if (!brief) {
      return {
        evidenceId: 'P1',
        kind: 'explainPlayedMove',
        status: 'unavailable',
        headline: 'Unable to reconstruct move intent',
        details: [],
      };
    }
    return {
      evidenceId: 'P1',
      kind: 'explainPlayedMove',
      status: 'ok',
      headline: `Move ${brief.moveNumber} (${brief.color} ${brief.gtpCoord}) intent`,
      details: [
        formatMoveIntentBriefForPrompt(brief, {
          unassisted: unassistedMode,
          session,
          allowedCoords: new Set([brief.gtpCoord]),
        }),
      ],
      intentBrief: brief,
      redactedForUnassisted: unassistedMode,
    };
  }

  // --- 4. evaluateVariation ---
  const seq = (query.variation ?? []).map((c) => c.trim().toUpperCase()).slice(0, ctx.maxPly);
  if (seq.length === 0) {
    return {
      evidenceId: 'P1',
      kind: 'evaluateVariation',
      status: 'unavailable',
      headline: 'No variation moves supplied',
      details: [],
    };
  }
  const sim = GoGameSession.replayFromPrefix(game.rules, game.moves, { targetPhase: 'playing' });
  const originalMover = sim.getCurrentTurn();
  const playedSeq: string[] = [];
  let cursorMover: StoneColor = originalMover;
  let stopNote: string | null = null;
  let reachedScoring = false;

  for (const coord of seq) {
    if (sim.getPhase() !== 'playing') {
      stopNote = 'Stopped because the position reached scoring.';
      reachedScoring = true;
      break;
    }
    const res = sim.playGtp(cursorMover, coord);
    if (!res.ok) {
      stopNote = `Stopped at illegal move ${coord} (${res.reason}: ${res.message}).`;
      break;
    }
    playedSeq.push(coord === 'PASS' ? 'PASS' : res.move.gtpCoord);
    if (res.enteredScoring) {
      stopNote = 'Sequence ends in two consecutive passes (scoring).';
      reachedScoring = true;
      break;
    }
    cursorMover = oppositeColor(cursorMover);
  }

  if (playedSeq.length === 0) {
    return {
      evidenceId: 'P1',
      kind: 'evaluateVariation',
      status: 'rejected',
      headline: 'Variation starts with an illegal move',
      details: [stopNote ?? 'First move in the variation is illegal.'],
    };
  }

  const trace = replayPvSafely(session, playedSeq[0]!, playedSeq.slice(1), playedSeq.length);
  const details: string[] = [
    `Legal sequence replayed (${originalMover === 'B' ? 'Black' : 'White'} to start): ${playedSeq.join(' -> ')}`,
  ];
  if (stopNote) details.push(stopNote);
  if (trace.verifiedFacts.length > 0) {
    const rawFacts = trace.verifiedFacts.slice(0, 3).join('; ');
    details.push(
      `Facts: ${
        unassistedMode
          ? sanitizeToOccupiedCoordsOnly(rawFacts, session, new Set(playedSeq))
          : rawFacts
      }`,
    );
  }

  if (
    !reachedScoring &&
    kataGo &&
    game.settings.engineMode !== 'offline_demo' &&
    ctx.canProbe(1_200) &&
    (await ctx.assertFresh())
  ) {
    ctx.probeCount += 1;
    try {
      const leafAnalysis = await kataGo.analyzePosition(
        sim,
        sim.getCurrentTurn(),
        game.settings.engineMode,
        game.settings.humanSLProfile,
        ctx.probeVisits,
        Math.min(4_000, ctx.remainingMs()),
      );
      const rawLead = leafAnalysis.rootInfo?.scoreLead;
      if (typeof rawLead === 'number' && Number.isFinite(rawLead)) {
        // Convert KataGo's BLACK-perspective scoreLead back to original mover's perspective!
        const moverLead = convertBlackScoreLeadToPerspective(rawLead, originalMover);
        if (unassistedMode) {
          details.push(`Result after line (conceptual): ${formatPerspectiveBalanceBand(moverLead, originalMover)}.`);
        } else {
          const deltaVsRoot = effectiveBestLead !== null ? moverLead - effectiveBestLead : null;
          const deltaNote =
            deltaVsRoot !== null
              ? ` (${deltaVsRoot >= 0 ? '+' : ''}${deltaVsRoot.toFixed(1)} pts vs current top line)`
              : '';
          details.push(
            `Result after line (${originalMover === 'B' ? 'Black' : 'White'} perspective): ${formatPerspectiveBalanceBand(moverLead, originalMover)}${deltaNote}.`,
          );
        }
      }
    } catch {
      details.push('Leaf evaluation timed out; sharing legal sequence facts only.');
    }
  }

  return {
    evidenceId: 'P1',
    kind: 'evaluateVariation',
    status: stopNote && !reachedScoring ? 'partial' : 'ok',
    headline: `Variation ${playedSeq.join(' -> ')}`,
    details,
    redactedForUnassisted: unassistedMode,
  };
}

export function formatBrokerEvidenceForPrompt(
  evidenceList: readonly AnalysisBrokerEvidence[] | undefined,
  options?: { readonly unassisted?: boolean },
): string | null {
  if (!evidenceList || evidenceList.length === 0) return null;
  const unassisted = options?.unassisted === true;
  const lines: string[] = [];
  for (const ev of evidenceList) {
    if (ev.status === 'unavailable' || ev.status === 'rejected') continue;
    lines.push(`[${ev.evidenceId}] ${ev.headline}`);
    for (const d of ev.details) {
      lines.push(`  - ${d}`);
    }
    if (ev.disagreementNote && !unassisted) {
      lines.push(`  - Note: ${ev.disagreementNote}`);
    }
  }
  if (lines.length === 0) return null;
  lines.push(
    unassisted
      ? 'Use these conceptual facts naturally in character. Avoid repeating board facts, and NEVER print bracketed IDs ([P1]), raw scores, or any coordinates the player did not explicitly ask about.'
      : 'Answer the question directly. Explain the move’s idea in plain language. Include one plausible reply when it helps (prefer natural move wording over arrow chains), then leave the player with one useful takeaway. Avoid repeating board facts or printing bracketed IDs or internal tags.',
  );
  return lines.join('\n');
}
