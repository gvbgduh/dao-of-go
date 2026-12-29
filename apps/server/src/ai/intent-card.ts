import {
  GoGameSession,
  vertexToOwnershipIndex,
} from '@dao-of-go/go-core';
import type { KataGoAnalysisResultRaw } from '@dao-of-go/go-core';
import type {
  CandidateMove,
  MoveIntentBrief,
  MoveIntentUrgency,
  StoredGame,
  TurnRecord,
} from '@dao-of-go/shared';
import { coordToBoardRegion9, sanitizeToOccupiedCoordsOnly } from './conceptual-distiller.js';
import { replayPvSafely } from './study-evidence.js';

function classifyUrgency(
  beforeSession: GoGameSession,
  aiMoveGtp: string,
  whatChanged: readonly string[],
  prevPlayerMoveGtp: string | null,
  moveCount: number,
  boardSize: number,
): MoveIntentUrgency {
  const lowerFacts = whatChanged.join(' ').toLowerCase();
  if (lowerFacts.includes('rescues') || lowerFacts.includes('captures')) {
    return 'answered_threat';
  }
  if (lowerFacts.includes('atari') || lowerFacts.includes('ko')) {
    return 'counterattack';
  }
  const endgameStart = boardSize === 9 ? 44 : boardSize === 13 ? 85 : 150;
  if (moveCount >= endgameStart || aiMoveGtp.toUpperCase() === 'PASS') {
    return 'endgame_finish';
  }
  if (prevPlayerMoveGtp && prevPlayerMoveGtp.toUpperCase() !== 'PASS') {
    const prevRegion = coordToBoardRegion9(prevPlayerMoveGtp, beforeSession.rules.boardSize);
    const aiRegion = coordToBoardRegion9(aiMoveGtp, beforeSession.rules.boardSize);
    if (prevRegion !== aiRegion) {
      return 'tenuki_big_point';
    }
  }
  return 'local_development';
}

function summarizeOwnershipShiftIfCompatible(
  beforeSession: GoGameSession,
  beforeSnap: KataGoAnalysisResultRaw | null | undefined,
  afterSnap: KataGoAnalysisResultRaw | null | undefined,
  aiColor: 'B' | 'W',
): string | null {
  const size = beforeSession.rules.boardSize;
  const expectedLen = size * size;
  if (
    !beforeSnap?.ownership ||
    !afterSnap?.ownership ||
    beforeSnap.ownership.length !== expectedLen ||
    afterSnap.ownership.length !== expectedLen
  ) {
    return null;
  }
  const sign = aiColor === 'B' ? 1 : -1;
  const zoneDeltas = new Map<string, { sum: number; count: number }>();
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = vertexToOwnershipIndex([x, y], size);
      const bVal = beforeSnap.ownership[idx];
      const aVal = afterSnap.ownership[idx];
      if (typeof bVal !== 'number' || !Number.isFinite(bVal) || typeof aVal !== 'number' || !Number.isFinite(aVal)) {
        continue;
      }
      const delta = sign * (aVal - bVal);
      const colRatio = x / Math.max(1, size - 1);
      const rowRatio = y / Math.max(1, size - 1);
      const h = colRatio < 0.36 ? 'left' : colRatio > 0.64 ? 'right' : 'middle';
      const v = rowRatio < 0.36 ? 'upper' : rowRatio > 0.64 ? 'bottom' : 'middle';
      const zone =
        h === 'middle' && v === 'middle'
          ? 'center'
          : h === 'middle'
            ? `${v === 'upper' ? 'top' : 'bottom'} side`
            : v === 'middle'
              ? `${h} side`
              : `${v}-${h}`;
      const acc = zoneDeltas.get(zone) ?? { sum: 0, count: 0 };
      acc.sum += delta;
      acc.count += 1;
      zoneDeltas.set(zone, acc);
    }
  }
  let bestZone: string | null = null;
  let bestAvg = 0;
  for (const [zone, acc] of zoneDeltas.entries()) {
    const avg = acc.sum / Math.max(1, acc.count);
    if (avg > bestAvg && avg >= 0.08) {
      bestAvg = avg;
      bestZone = zone;
    }
  }
  return bestZone ? `increased influence / security in the ${bestZone}` : null;
}

/**
 * Derives an honest retrospective MoveIntentBrief for a played AI move strictly
 * from already-persisted game records and optional compatible engine snapshots.
 * Never treats `offline_demo` AI assessments as strong-net score loss.
 */
export function buildRetrospectiveMoveIntentBrief(input: {
  readonly game: StoredGame;
  readonly targetTurn: TurnRecord;
  readonly beforeAiAnalysis?: KataGoAnalysisResultRaw | null;
  readonly afterAiAnalysis?: KataGoAnalysisResultRaw | null;
  readonly snapshotsCompatible?: boolean;
}): MoveIntentBrief | null {
  const { game, targetTurn } = input;
  if (!targetTurn.aiMoveGtp || !targetTurn.aiColor || targetTurn.aiMoveNumber === null) {
    return null;
  }

  const moveIdx = targetTurn.aiMoveNumber - 1;
  if (moveIdx < 0 || moveIdx >= game.moves.length) {
    return null;
  }

  const beforeAiSession = GoGameSession.replayFromPrefix(
    game.rules,
    game.moves.slice(0, moveIdx),
    { targetPhase: 'playing' },
  );
  const aiCoordUpper = targetTurn.aiMoveGtp.trim().toUpperCase();
  const matchedCandidate: CandidateMove | null =
    (targetTurn.selectedCandidateId
      ? targetTurn.candidateShortlist.find((c) => c.candidateId === targetTurn.selectedCandidateId)
      : null) ??
    targetTurn.candidateShortlist.find((c) => c.gtpCoord.trim().toUpperCase() === aiCoordUpper) ??
    null;

  const trace = replayPvSafely(
    beforeAiSession,
    aiCoordUpper,
    matchedCandidate?.pv,
    4,
  );
  const whatChanged = [...trace.verifiedFacts];

  if (input.snapshotsCompatible && input.beforeAiAnalysis && input.afterAiAnalysis) {
    const ownShift = summarizeOwnershipShiftIfCompatible(
      beforeAiSession,
      input.beforeAiAnalysis,
      input.afterAiAnalysis,
      targetTurn.aiColor,
    );
    if (ownShift) whatChanged.push(ownShift);
  }

  // Compute tradeoff ONLY from compatible finite shortlist scores (never offlineAdapter).
  let strongScoreLoss: number | null = null;
  let acceptedTradeoff: string | null = null;
  if (
    matchedCandidate &&
    typeof matchedCandidate.scoreLead === 'number' &&
    Number.isFinite(matchedCandidate.scoreLead)
  ) {
    let bestLead = matchedCandidate.scoreLead;
    for (const c of targetTurn.candidateShortlist) {
      if (typeof c.scoreLead === 'number' && Number.isFinite(c.scoreLead) && c.scoreLead > bestLead) {
        bestLead = c.scoreLead;
      }
    }
    const diff = Math.max(0, bestLead - matchedCandidate.scoreLead);
    strongScoreLoss = Number(diff.toFixed(1));
    if (diff >= 3.0) {
      acceptedTradeoff =
        'an ambitious or rank-faithful gamble that gave up real ground compared to the strongest candidate in view';
    } else if (diff >= 1.2) {
      acceptedTradeoff =
        'a practical human-style concession favoring local shape or familiarity over the sharpest engine move';
    }
  }

  const urgencyContext = classifyUrgency(
    beforeAiSession,
    aiCoordUpper,
    whatChanged,
    targetTurn.playerMoveGtp,
    game.moves.length,
    game.rules.boardSize,
  );
  const region = coordToBoardRegion9(aiCoordUpper, game.rules.boardSize);
  const aimMap: Record<MoveIntentUrgency, string> = {
    answered_threat: `answering immediate pressure near the ${region} to stabilize or capture stones`,
    counterattack: `putting counter-pressure on neighboring stones near the ${region}`,
    tenuki_big_point: `shifting attention to a bigger priority in the ${region} rather than answering locally`,
    local_development: `building shape and steady presence around the ${region}`,
    endgame_finish: `tidying up remaining border points or confirming the board is ready to score`,
  };

  const confidenceParts: string[] = [
    'Reconstructed from the played move and board state (not a hidden inner monologue).',
  ];
  if (matchedCandidate?.styleTag && matchedCandidate.styleTag !== 'committed') {
    if (matchedCandidate.styleTag === 'human_sl_sampled' || matchedCandidate.styleTag === 'human_sl_alternative') {
      confidenceParts.push(`Picked as a natural move at the ${game.settings.humanSLProfile.replace('rank_', '')} level.`);
    } else if (matchedCandidate.styleTag === 'engine_strong') {
      confidenceParts.push('Picked as a sharper, stronger alternative.');
    }
  }
  if (strongScoreLoss === null) {
    confidenceParts.push('No comparable engine score gap was recorded for the shortlist.');
  }

  return {
    moveNumber: targetTurn.aiMoveNumber,
    color: targetTurn.aiColor,
    gtpCoord: aiCoordUpper,
    selectedCandidateId: targetTurn.selectedCandidateId,
    rankProfile: game.settings.humanSLProfile,
    styleTag: matchedCandidate?.styleTag ?? 'played',
    humanPolicy: matchedCandidate?.humanPolicy ?? null,
    strongScoreLoss,
    whatChanged: whatChanged.slice(0, 4),
    aimSummary: aimMap[urgencyContext],
    continuation: trace.continuation,
    acceptedTradeoff,
    urgencyContext,
    confidenceNote: confidenceParts.join(' '),
  };
}

export function formatMoveIntentBriefForPrompt(
  brief: MoveIntentBrief,
  options?: {
    readonly unassisted?: boolean;
    readonly session?: GoGameSession;
    readonly allowedCoords?: ReadonlySet<string>;
  },
): string {
  const unassisted = options?.unassisted === true;
  const rawChanges =
    brief.whatChanged.length > 0 ? brief.whatChanged.join('; ') : 'placed a stone in the position';
  const safeChanges =
    unassisted && options?.session
      ? sanitizeToOccupiedCoordsOnly(rawChanges, options.session, options.allowedCoords)
      : rawChanges;
  const lines = [
    `Move ${brief.moveNumber} (${brief.color} ${brief.gtpCoord}) — Retrospective Move Intent:`,
    `- What changed: ${safeChanges}`,
    `- What I was aiming for: ${brief.aimSummary}`,
  ];
  if (!unassisted && brief.continuation.length > 1) {
    lines.push(`- What might happen next (plausible line, not forced): ${brief.continuation.join(', then ')}`);
  }
  if (brief.acceptedTradeoff) {
    lines.push(`- What I conceded: ${brief.acceptedTradeoff}`);
  }
  if (brief.confidenceNote) {
    lines.push(`- Honesty note: ${brief.confidenceNote}`);
  }
  lines.push('Speak naturally in character using qualified language ("my idea was...", "if you answer..."), without printing internal tags or raw engine scores.');
  return lines.join('\n');
}
