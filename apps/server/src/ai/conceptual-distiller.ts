import {
  GoGameSession,
  gtpToVertex,
  vertexToGtp,
  vertexToOwnershipIndex,
} from '@dao-of-go/go-core';
import type { KataGoAnalysisResultRaw } from '@dao-of-go/go-core';
import type {
  BoardSize,
  ConceptualDelta,
  ConceptualFact,
  StoneColor,
  StoredGame,
  TurnAssessment,
} from '@dao-of-go/shared';
import { replayPvSafely } from './study-evidence.js';

/**
 * Shared disclosure policy for Ask & study analysis.
 * Question classification (e.g. "review my game so far") MUST NEVER escalate
 * disclosure permissions during active play while recommendations are hidden.
 */
export function resolveAskUnassistedMode(
  game: Pick<StoredGame, 'phase'>,
  recommendationsActive: boolean | undefined,
): boolean {
  if (game.phase === 'finished' || game.phase === 'scoring') {
    return false;
  }
  return recommendationsActive === false;
}

export function coordToBoardRegion9(gtpCoord: string, boardSize: BoardSize): string {
  const upper = gtpCoord.trim().toUpperCase();
  if (!upper || upper === 'PASS') return 'whole board';
  const cols = 'ABCDEFGHJKLMNOPQRST';
  const colIdx = cols.indexOf(upper[0] ?? '');
  const rowNum = Number(upper.slice(1));
  if (colIdx < 0 || colIdx >= boardSize || !Number.isInteger(rowNum) || rowNum < 1 || rowNum > boardSize) {
    return 'whole board';
  }
  const hRatio = colIdx / Math.max(1, boardSize - 1);
  const vRatio = (rowNum - 1) / Math.max(1, boardSize - 1);
  const h = hRatio < 0.36 ? 'left' : hRatio > 0.64 ? 'right' : 'middle';
  const v = vRatio < 0.36 ? 'bottom' : vRatio > 0.64 ? 'upper' : 'middle';
  if (h === 'middle' && v === 'middle') return 'center';
  if (h === 'middle') return `${v === 'upper' ? 'top' : 'bottom'} side`;
  if (v === 'middle') return `${h} side`;
  return `${v}-${h}`;
}

export function collectOccupiedCoordSet(session: GoGameSession): ReadonlySet<string> {
  const board = session.getBoard();
  const size = session.rules.boardSize;
  const occupied = new Set<string>();
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const sign = board.get([x, y]);
      if (sign === 1 || sign === -1) {
        occupied.add(vertexToGtp([x, y], size).toUpperCase());
      }
    }
  }
  return occupied;
}

const NON_COORD_UNIT_AFTER_RE =
  /^\s*(?:stones?|libert(?:y|ies)|points?|moves?|turns?|pl(?:y|ies)|groups?|eyes?|cuts?|times?|seconds?|pts?)\b/i;

/**
 * Extracts normalized in-bounds GTP coordinates from arbitrary prose, handling
 * fullwidth Unicode characters, lowercase letters, and spaced column/row forms
 * like "E 5" while avoiding false matches like "a 2-stone group".
 */
export function extractNormalizedBoardCoords(
  text: string,
  boardSize: BoardSize,
): readonly string[] {
  const normalized = text.normalize('NFKC');
  const found: string[] = [];
  const seen = new Set<string>();
  const record = (rawCol: string, rawRow: string) => {
    const coord = `${rawCol.toUpperCase()}${rawRow}`;
    try {
      const v = gtpToVertex(coord, boardSize);
      if (v && !seen.has(coord)) {
        seen.add(coord);
        found.push(coord);
      }
    } catch {
      // Ignore out-of-bounds tokens.
    }
  };

  // Standard compact coordinates (e.g. D4, e12, d4).
  for (const match of normalized.matchAll(/(?<![A-Za-z0-9])([A-HJ-Ta-hj-t])(1[0-9]|[1-9])(?![0-9A-Za-z])/g)) {
    record(match[1]!, match[2]!);
  }

  // Spaced variants (e.g. "E 5", "D\u00A010"), skipping lowercase "a <num> stones".
  for (const match of normalized.matchAll(/(?<![A-Za-z0-9])([A-HJ-Ta-hj-t])[ \t\u00A0]+(1[0-9]|[1-9])(?![0-9A-Za-z-])/g)) {
    const col = match[1]!;
    const row = match[2]!;
    const endIdx = (match.index ?? 0) + match[0].length;
    const after = normalized.slice(endIdx, endIdx + 24);
    if (col === 'a' && NON_COORD_UNIT_AFTER_RE.test(after)) continue;
    if (NON_COORD_UNIT_AFTER_RE.test(after) && col === col.toLowerCase()) continue;
    record(col, row);
  }

  return found;
}

/**
 * Strips any coordinate that is NOT currently occupied on `session` (so empty
 * intersections and previously captured stones that are now empty never appear).
 */
export function sanitizeToOccupiedCoordsOnly(
  text: string,
  session: GoGameSession,
  allowedEmptyCoords?: ReadonlySet<string>,
): string {
  const occupied = collectOccupiedCoordSet(session);
  const size = session.rules.boardSize;
  const normalized = text.normalize('NFKC');
  const isAllowed = (coord: string): boolean =>
    occupied.has(coord) || Boolean(allowedEmptyCoords?.has(coord));

  let out = normalized.replace(
    /(?<![A-Za-z0-9])([A-HJ-Ta-hj-t])(1[0-9]|[1-9])(?![0-9A-Za-z])/g,
    (full, rawCol: string, rawRow: string) => {
      const coord = `${rawCol.toUpperCase()}${rawRow}`;
      try {
        const v = gtpToVertex(coord, size);
        if (!v) return full;
      } catch {
        return full;
      }
      return isAllowed(coord) ? full : 'a nearby area';
    },
  );
  out = out.replace(
    /(?<![A-Za-z0-9])([A-HJ-Ta-hj-t])[ \t\u00A0]+(1[0-9]|[1-9])(?![0-9A-Za-z-])/g,
    (full, rawCol: string, rawRow: string, offset: number) => {
      const coord = `${rawCol.toUpperCase()}${rawRow}`;
      const after = out.slice(offset + full.length, offset + full.length + 24);
      if (rawCol === 'a' && NON_COORD_UNIT_AFTER_RE.test(after)) return full;
      if (rawCol === rawCol.toLowerCase() && NON_COORD_UNIT_AFTER_RE.test(after)) return full;
      try {
        const v = gtpToVertex(coord, size);
        if (!v) return full;
      } catch {
        return full;
      }
      return isAllowed(coord) ? full : 'a nearby area';
    },
  );
  return out;
}

export function detectUnassistedCoordLeak(
  text: string,
  session: GoGameSession,
  allowedCoords: ReadonlySet<string> = new Set(),
): { readonly leakedCoords: readonly string[] } {
  const occupied = collectOccupiedCoordSet(session);
  const allowedUpper = new Set(Array.from(allowedCoords, (c) => c.trim().toUpperCase()));
  const mentioned = extractNormalizedBoardCoords(text, session.rules.boardSize);
  const leaked = mentioned.filter((c) => !occupied.has(c) && !allowedUpper.has(c));
  return { leakedCoords: leaked };
}

/**
 * Projects earlier banter safely into an unassisted prompt without mutating stored history.
 * Any empty intersection that is neither currently occupied nor explicitly allowed
 * is masked so prior assisted suggestions do not leak after hiding recommendations.
 */
export function projectBanterForUnassisted(
  text: string,
  session: GoGameSession,
  allowedCoords: ReadonlySet<string> = new Set(),
): string {
  const occupied = collectOccupiedCoordSet(session);
  const allowedUpper = new Set(Array.from(allowedCoords, (c) => c.trim().toUpperCase()));
  const size = session.rules.boardSize;
  const normalized = text.normalize('NFKC');
  const keepCoord = (coord: string): boolean => occupied.has(coord) || allowedUpper.has(coord);

  let out = normalized.replace(
    /(?<![A-Za-z0-9])([A-HJ-Ta-hj-t])(1[0-9]|[1-9])(?![0-9A-Za-z])/g,
    (full, rawCol: string, rawRow: string) => {
      const coord = `${rawCol.toUpperCase()}${rawRow}`;
      try {
        const v = gtpToVertex(coord, size);
        if (!v) return full;
      } catch {
        return full;
      }
      return keepCoord(coord) ? full : '[earlier intersection hidden]';
    },
  );
  out = out.replace(
    /(?<![A-Za-z0-9])([A-HJ-Ta-hj-t])[ \t\u00A0]+(1[0-9]|[1-9])(?![0-9A-Za-z-])/g,
    (full, rawCol: string, rawRow: string, offset: number) => {
      const coord = `${rawCol.toUpperCase()}${rawRow}`;
      const after = out.slice(offset + full.length, offset + full.length + 24);
      if (rawCol === 'a' && NON_COORD_UNIT_AFTER_RE.test(after)) return full;
      if (rawCol === rawCol.toLowerCase() && NON_COORD_UNIT_AFTER_RE.test(after)) return full;
      try {
        const v = gtpToVertex(coord, size);
        if (!v) return full;
      } catch {
        return full;
      }
      return keepCoord(coord) ? full : '[earlier intersection hidden]';
    },
  );
  return out;
}

export function distillConceptualPosition(input: {
  readonly session: GoGameSession;
  readonly mover: StoneColor;
  readonly analysis: KataGoAnalysisResultRaw | null | undefined;
  readonly playedAssessment?: TurnAssessment | null;
  readonly beforeSession?: GoGameSession | null;
}): ConceptualDelta | null {
  const { session, mover, analysis, playedAssessment, beforeSession } = input;
  const topInfo = (analysis?.moveInfos ?? [])
    .slice()
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))[0];
  if (!analysis || (!topInfo && !analysis.rootInfo)) {
    return null;
  }

  const size = session.rules.boardSize;
  const rawLead =
    typeof topInfo?.scoreLead === 'number' && Number.isFinite(topInfo.scoreLead)
      ? topInfo.scoreLead
      : typeof analysis.rootInfo?.scoreLead === 'number' && Number.isFinite(analysis.rootInfo.scoreLead)
        ? analysis.rootInfo.scoreLead
        : 0;
  const moverLead = mover === 'B' ? rawLead : -rawLead;
  const abs = Math.abs(moverLead);
  const balanceBand =
    abs < 2.0
      ? 'close / roughly even'
      : moverLead > 0
        ? abs < 6.0
          ? `${mover === 'B' ? 'Black' : 'White'} holds a slight edge`
          : `${mover === 'B' ? 'Black' : 'White'} holds a comfortable edge`
        : abs < 6.0
          ? `${mover === 'B' ? 'White' : 'Black'} holds a slight edge`
          : `${mover === 'B' ? 'White' : 'Black'} holds a comfortable edge`;

  const urgencyRegion = topInfo ? coordToBoardRegion9(topInfo.move, size) : 'whole board';
  const facts: ConceptualFact[] = [];
  let seq = 1;
  const addFact = (
    provenance: ConceptualFact['provenance'],
    category: ConceptualFact['category'],
    anchorGroups: readonly string[],
    rawSummary: string,
  ) => {
    const clean = sanitizeToOccupiedCoordsOnly(rawSummary, session);
    facts.push({
      id: `cf_${seq++}`,
      provenance,
      category,
      anchorGroups,
      summary: clean,
    });
  };

  // [Verified] Existing-chain liberty pressure on the current board.
  const board = session.getBoard();
  const visited = new Set<string>();
  const vulnerableChains: Array<{ readonly color: StoneColor; readonly stone: string; readonly count: number; readonly libs: number }> = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const sign = board.get([x, y]);
      if (sign !== 1 && sign !== -1) continue;
      const key = `${x},${y}`;
      if (visited.has(key)) continue;
      const chain = board.getChain([x, y]);
      for (const [cx, cy] of chain) visited.add(`${cx},${cy}`);
      const libs = board.getLiberties([x, y]).length;
      if (libs <= 2) {
        vulnerableChains.push({
          color: sign === 1 ? 'B' : 'W',
          stone: vertexToGtp([x, y], size),
          count: chain.length,
          libs,
        });
      }
    }
  }
  vulnerableChains.sort((a, b) => a.libs - b.libs || b.count - a.count);
  for (const ch of vulnerableChains.slice(0, 2)) {
    const side = ch.color === 'B' ? 'Black' : 'White';
    const label = `${side} ${ch.count}-stone group (${ch.stone})`;
    addFact(
      'verified',
      ch.libs === 1 ? 'capture' : 'liberty',
      [label],
      ch.libs === 1
        ? `${label} is in atari with only 1 liberty left`
        : `${label} is short on liberties (${ch.libs} remaining)`,
    );
  }

  // [Estimated] Ownership safety on existing groups.
  if (analysis.ownership && analysis.ownership.length === size * size) {
    const ownVisited = new Set<string>();
    const unsettled: string[] = [];
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const sign = board.get([x, y]);
        if (sign !== 1 && sign !== -1) continue;
        const key = `${x},${y}`;
        if (ownVisited.has(key)) continue;
        const chain = board.getChain([x, y]);
        let sum = 0;
        let count = 0;
        for (const [cx, cy] of chain) {
          ownVisited.add(`${cx},${cy}`);
          const val = analysis.ownership[vertexToOwnershipIndex([cx, cy], size)];
          if (typeof val === 'number' && Number.isFinite(val)) {
            sum += sign * val;
            count += 1;
          }
        }
        if (count > 0) {
          const mean = sum / count;
          if (mean > -0.35 && mean < 0.35 && unsettled.length < 2) {
            const side = sign === 1 ? 'Black' : 'White';
            unsettled.push(`${side} ${chain.length}-stone group (${vertexToGtp([x, y], size)})`);
          }
        }
      }
    }
    if (unsettled.length > 0) {
      addFact(
        'estimated',
        'eye_space',
        unsettled,
        `${unsettled.join(' and ')} remain unsettled / contested`,
      );
    }
  }

  // [Inferred] Conceptual lesson from replaying top PV (sanitized strictly to occupied stones).
  if (topInfo && topInfo.move.toUpperCase() !== 'PASS' && (topInfo.pv?.length ?? 0) > 0) {
    const trace = replayPvSafely(session, topInfo.move, topInfo.pv, 4);
    const hasConnect = trace.verifiedFacts.some((f) => f.includes('connects'));
    const hasCapture = trace.verifiedFacts.some((f) => f.includes('capture'));
    const hasAtari = trace.verifiedFacts.some((f) => f.includes('atari'));
    const hasStrength = trace.verifiedFacts.some((f) => f.includes('strengthens') || f.includes('rescues'));
    if (hasConnect) {
      addFact(
        'inferred',
        'connection',
        [],
        `Keeping separated stones linked near the ${urgencyRegion} matters more than chasing side territory`,
      );
    } else if (hasCapture || hasAtari) {
      addFact(
        'inferred',
        'urgency',
        [],
        `Tactical liberty pressure in the ${urgencyRegion} looks urgent before expanding elsewhere`,
      );
    } else if (hasStrength) {
      addFact(
        'inferred',
        'shape',
        [],
        `Stabilizing an existing group in the ${urgencyRegion} helps keep the position resilient`,
      );
    } else {
      addFact(
        'inferred',
        'territory',
        [],
        `The highest directional priority sits around the ${urgencyRegion} rather than small local exchanges`,
      );
    }
  }

  let playedVsBestSummary: string | undefined;
  if (playedAssessment && beforeSession && playedAssessment.unknownReason !== 'offline_demo') {
    const loss = playedAssessment.scoreLoss ?? 0;
    const alt = playedAssessment.topPlayerAlternatives?.[0];
    if (loss >= 1.5 && alt) {
      const region = coordToBoardRegion9(alt.gtpCoord, size);
      playedVsBestSummary = sanitizeToOccupiedCoordsOnly(
        `The previous move drifted away from the most urgent focus in the ${region}; weigh existing weak groups and cutting tension before taking quieter points.`,
        session,
      );
    }
  }

  return {
    balanceBand,
    urgencyRegion,
    facts: facts.slice(0, 5),
    ...(playedVsBestSummary ? { playedVsBestSummary } : {}),
  };
}

export function formatConceptualDeltaForPrompt(delta: ConceptualDelta | null | undefined): string | null {
  if (!delta) return null;
  const lines = [
    `Balance band: ${delta.balanceBand} | Urgent region: ${delta.urgencyRegion}`,
    ...delta.facts.map((f) => `- [${f.provenance}] ${f.summary}`),
  ];
  if (delta.playedVsBestSummary) {
    lines.push(`- [inferred] ${delta.playedVsBestSummary}`);
  }
  lines.push(
    'Translate these observations naturally into plain Go concepts (never print bracketed labels, raw scores, or any unplayed board coordinates).',
  );
  return lines.join('\n');
}

export function buildSafeConceptualFallbackMessage(input: {
  readonly theme: 'xianxia' | 'classic';
  readonly delta?: ConceptualDelta | null;
}): string {
  const region = input.delta?.urgencyRegion ?? 'active fighting area';
  const cue = input.delta?.facts[0]?.summary;
  if (input.theme === 'classic') {
    return cue
      ? `Focus on the ${region}: ${cue}. Check liberties, eye space, and connections before playing elsewhere.`
      : `Pause and inspect the ${region}: count liberties on weak groups, check cutting points, and decide what is most urgent before claiming small territory.`;
  }
  return cue
    ? `Keep your eyes steady on the ${region}: ${cue}. Guard your groups' breath and seams before chasing distant gains.`
    : `Steady your gaze on the ${region}—count weak groups' breath, watch for cuts, and find what demands urgency before grabbing small edges.`;
}
