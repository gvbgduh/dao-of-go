import {
  GoGameSession,
  gtpToVertex,
  oppositeColor,
  vertexToGtp,
} from '@dao-of-go/go-core';
import type {
  AlternativeMove,
  BoardSize,
  GradedRecommendedMove,
  PlayedMove,
  StoneColor,
  StudyBranch,
  StudyBranchSource,
  TurnAssessment,
} from '@dao-of-go/shared';
import { detectBoardShapePatterns } from '../intelligence/deterministic-extractor.js';

export interface ReplayedPvTrace {
  readonly continuation: readonly string[];
  readonly verifiedFacts: readonly string[];
  readonly stoppedReason: 'max_plies' | 'end_of_pv' | 'illegal' | 'scoring' | 'no_pv';
  readonly illegalAt?: string;
  readonly leafSession: GoGameSession;
}

function normalizeCoordToken(raw: string): string {
  const upper = raw.trim().toUpperCase();
  return upper === 'PASS' ? 'PASS' : upper;
}

function collectChainSnapshot(
  session: GoGameSession,
): ReadonlyMap<string, { readonly color: StoneColor; readonly stones: readonly string[]; readonly liberties: number }> {
  const board = session.getBoard();
  const size = session.rules.boardSize;
  const visited = new Set<string>();
  const map = new Map<string, { readonly color: StoneColor; readonly stones: readonly string[]; readonly liberties: number }>();
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const sign = board.get([x, y]);
      if (sign !== 1 && sign !== -1) continue;
      const start = `${x},${y}`;
      if (visited.has(start)) continue;
      const chain = board.getChain([x, y]);
      const stones = chain.map(([cx, cy]) => vertexToGtp([cx, cy], size)).sort();
      for (const [cx, cy] of chain) visited.add(`${cx},${cy}`);
      const key = `${sign === 1 ? 'B' : 'W'}:${stones[0]}`;
      map.set(key, {
        color: sign === 1 ? 'B' : 'W',
        stones,
        liberties: board.getLiberties([x, y]).length,
      });
    }
  }
  return map;
}

function describeExistingChainDiff(
  beforeSession: GoGameSession,
  afterSession: GoGameSession,
  anchorColors?: StoneColor,
): readonly string[] {
  const size = beforeSession.rules.boardSize;
  const beforeBoard = beforeSession.getBoard();
  const afterBoard = afterSession.getBoard();
  const facts: string[] = [];

  const beforeChains = collectChainSnapshot(beforeSession);
  const stoneToBeforeChain = new Map<string, string>();
  for (const [key, ch] of beforeChains.entries()) {
    for (const s of ch.stones) stoneToBeforeChain.set(`${ch.color}:${s}`, key);
  }

  const afterChains = collectChainSnapshot(afterSession);
  const mergedKeys = new Map<string, Set<string>>();
  for (const [afterKey, afterCh] of afterChains.entries()) {
    if (anchorColors && afterCh.color !== anchorColors) continue;
    const prevGroups = new Set<string>();
    for (const s of afterCh.stones) {
      const pk = stoneToBeforeChain.get(`${afterCh.color}:${s}`);
      if (pk) prevGroups.add(pk);
    }
    if (prevGroups.size >= 2) {
      mergedKeys.set(afterKey, prevGroups);
    }
  }

  for (const prevGroups of mergedKeys.values()) {
    const labels = Array.from(prevGroups)
      .slice(0, 2)
      .map((pk) => {
        const ch = beforeChains.get(pk);
        return ch ? `${ch.color === 'B' ? 'Black' : 'White'} ${ch.stones[0]}` : pk;
      });
    if (labels.length === 2) {
      facts.push(`connects ${labels[0]} and ${labels[1]}`);
    }
  }

  // Check liberty swings and captures on pre-existing groups.
  let capturedCount = 0;
  let libertyWarnings = 0;
  let libertyRescues = 0;
  for (const [pk, prevCh] of beforeChains.entries()) {
    const rep = prevCh.stones[0];
    if (!rep) continue;
    const v = gtpToVertex(rep, size);
    if (!v) continue;
    const expectedSign = prevCh.color === 'B' ? 1 : -1;
    const survived = prevCh.stones.some((s) => {
      const sv = gtpToVertex(s, size);
      return sv !== null && afterBoard.get([sv[0], sv[1]]) === expectedSign;
    });
    const sideLabel = prevCh.color === 'B' ? 'Black' : 'White';
    if (!survived) {
      if (capturedCount < 2) {
        facts.push(`captures ${sideLabel}'s ${prevCh.stones.length}-stone group (${rep})`);
        capturedCount += 1;
      }
      continue;
    }
    const anchorStone = prevCh.stones.find((s) => {
      const sv = gtpToVertex(s, size);
      return sv !== null && afterBoard.get([sv[0], sv[1]]) === expectedSign;
    });
    if (!anchorStone) continue;
    const av = gtpToVertex(anchorStone, size);
    if (!av) continue;
    const beforeLibs = beforeBoard.getLiberties([v[0], v[1]]).length;
    const afterLibs = afterBoard.getLiberties([av[0], av[1]]).length;
    if (beforeLibs >= 2 && afterLibs === 1 && libertyWarnings < 2) {
      facts.push(`puts ${sideLabel} group (${anchorStone}) into atari`);
      libertyWarnings += 1;
    } else if (beforeLibs === 1 && afterLibs >= 2 && libertyRescues < 2) {
      facts.push(`rescues ${sideLabel} group (${anchorStone}) from atari (${afterLibs} libs)`);
      libertyRescues += 1;
    } else if (
      prevCh.stones.length >= 2 &&
      afterLibs >= beforeLibs + 2 &&
      libertyRescues < 2
    ) {
      facts.push(`strengthens ${sideLabel} group (${anchorStone}): ${beforeLibs} -> ${afterLibs} liberties`);
      libertyRescues += 1;
    }
    void pk;
  }

  return facts.slice(0, 4);
}

/**
 * Safely replays a KataGo PV starting from `rootMoveGtp` on a cloned session.
 * Deduplicates `rawPv[0]` when KataGo already includes `rootMoveGtp` as the PV head.
 */
export function replayPvSafely(
  session: GoGameSession,
  rootMoveGtp: string,
  rawPv: readonly string[] | undefined,
  maxPlies = 4,
): ReplayedPvTrace {
  const rootNorm = normalizeCoordToken(rootMoveGtp);
  const clampedMax = Math.max(1, Math.min(8, maxPlies));
  const sim = GoGameSession.replayFromPrefix(
    session.rules,
    session.getMoves(),
    { targetPhase: 'playing' },
  );
  const startMover = sim.getCurrentTurn();
  const signMapBeforeFirst = sim.getSignMap();

  const normalizedPv = (rawPv ?? [])
    .map(normalizeCoordToken)
    .filter(Boolean);
  const sequence: string[] = [rootNorm];
  const pvTail = normalizedPv[0] === rootNorm ? normalizedPv.slice(1) : normalizedPv;
  for (const coord of pvTail) {
    if (sequence.length >= clampedMax) break;
    sequence.push(coord);
  }

  const replayed: string[] = [];
  const verifiedFacts: string[] = [];
  let stoppedReason: ReplayedPvTrace['stoppedReason'] =
    sequence.length === 1 && pvTail.length === 0 ? 'end_of_pv' : 'max_plies';
  let illegalAt: string | undefined;

  const openingCutoff = session.rules.boardSize === 9 ? 10 : session.rules.boardSize === 13 ? 16 : 24;
  const endgameStart = session.rules.boardSize === 9 ? 46 : session.rules.boardSize === 13 ? 90 : 160;
  let mover: StoneColor = startMover;
  let totalCaptures: Record<StoneColor, number> = { B: 0, W: 0 };

  for (let i = 0; i < sequence.length; i += 1) {
    const coord = sequence[i]!;
    if (sim.getPhase() !== 'playing') {
      stoppedReason = 'scoring';
      break;
    }
    const res = sim.playGtp(mover, coord);
    if (!res.ok) {
      stoppedReason = i === 0 ? 'illegal' : 'illegal';
      illegalAt = coord;
      break;
    }
    replayed.push(coord === 'PASS' ? 'PASS' : res.move.gtpCoord);
    totalCaptures[mover] += res.move.capturedCount;
    if (i === 0 && !res.move.isPass) {
      const patterns = detectBoardShapePatterns({
        boardSize: session.rules.boardSize,
        signMapBefore: signMapBeforeFirst,
        signMapAfter: sim.getSignMap(),
        gtpCoord: res.move.gtpCoord,
        color: mover,
        capturedCount: res.move.capturedCount,
        inMidgame:
          session.getMoves().length + 1 > openingCutoff &&
          session.getMoves().length + 1 < endgameStart,
      });
      if (patterns.length > 0) {
        verifiedFacts.push(`forms ${patterns.map((p) => p.replaceAll('_', ' ')).join(', ')}`);
      }
      if (res.tacticalFacts.isSelfAtari && res.tacticalFacts.capturedStones === 0) {
        verifiedFacts.push(`${res.move.gtpCoord} puts own stone in self-atari (1 liberty)`);
      }
      if (res.tacticalFacts.isKoCapture) {
        verifiedFacts.push(`${res.move.gtpCoord} starts a ko capture`);
      }
      if (res.tacticalFacts.summary.includes('snapback')) {
        verifiedFacts.push(`${res.move.gtpCoord} triggers a snapback capture`);
      }
    }
    if (res.enteredScoring) {
      stoppedReason = 'scoring';
      verifiedFacts.push('sequence reaches two consecutive passes (scoring)');
      break;
    }
    mover = oppositeColor(mover);
  }

  if (replayed.length > 0) {
    const chainDiffs = describeExistingChainDiff(session, sim);
    for (const f of chainDiffs) {
      if (!verifiedFacts.includes(f)) verifiedFacts.push(f);
    }
    if (totalCaptures.B > 0 && !verifiedFacts.some((f) => f.includes('captures'))) {
      verifiedFacts.push(`Black captures ${totalCaptures.B} stone(s) in the line`);
    }
    if (totalCaptures.W > 0 && !verifiedFacts.some((f) => f.includes('captures'))) {
      verifiedFacts.push(`White captures ${totalCaptures.W} stone(s) in the line`);
    }
  }

  if (replayed.length === 0 && rawPv === undefined) {
    stoppedReason = 'no_pv';
  }

  return {
    continuation: replayed,
    verifiedFacts: verifiedFacts.slice(0, 5),
    stoppedReason,
    ...(illegalAt ? { illegalAt } : {}),
    leafSession: sim,
  };
}

export function buildStudyBranch(input: {
  readonly session: GoGameSession;
  readonly move: string;
  readonly source: StudyBranchSource;
  readonly rawPv?: readonly string[];
  readonly visits?: number | null;
  readonly scoreLead?: number | null;
  readonly scoreLoss?: number | null;
  readonly humanPolicy?: number | null;
  readonly maxPlies?: number;
  readonly estimatedFacts?: readonly string[];
  readonly inferredFacts?: readonly string[];
}): StudyBranch {
  const trace = replayPvSafely(input.session, input.move, input.rawPv, input.maxPlies ?? 4);
  const uncertaintyParts: string[] = [];
  if (trace.stoppedReason === 'illegal' && trace.illegalAt) {
    uncertaintyParts.push(`PV stopped early at ${trace.illegalAt} (illegal on replay)`);
  }
  if (input.visits !== undefined && input.visits !== null && input.visits < 10) {
    uncertaintyParts.push(`low search confidence (${input.visits} visits)`);
  }
  if (trace.continuation.length <= 1 && normalizeCoordToken(input.move) !== 'PASS') {
    uncertaintyParts.push('continuation beyond this move was not returned');
  }
  const inferred = input.inferredFacts ? [...input.inferredFacts] : [];
  if (inferred.length === 0 && input.humanPolicy !== undefined && input.humanPolicy !== null) {
    if (input.humanPolicy >= 0.25) {
      inferred.push('very natural / intuitive human choice at this rank');
    } else if (input.humanPolicy < 0.04 && input.source === 'displayed') {
      inferred.push('unusual / counter-intuitive move that typical kyu players often overlook');
    }
  }
  return {
    move: normalizeCoordToken(input.move),
    source: input.source,
    visits: input.visits ?? null,
    scoreLead: input.scoreLead ?? null,
    scoreLoss: input.scoreLoss ?? null,
    humanPolicy: input.humanPolicy ?? null,
    continuation: trace.continuation,
    verifiedFacts: trace.verifiedFacts,
    estimatedFacts: input.estimatedFacts ? [...input.estimatedFacts] : [],
    inferredFacts: inferred,
    uncertaintyNote: uncertaintyParts.length > 0 ? uncertaintyParts.join('; ') : null,
  };
}

export function formatStudyBranchLine(branch: StudyBranch): string {
  const pvText = branch.continuation.length > 1
    ? `plausible line: ${branch.continuation.join('->')}`
    : branch.continuation.length === 1
      ? `move: ${branch.continuation[0]}`
      : 'no legal continuation';
  const parts: string[] = [pvText];
  if (branch.scoreLoss !== null && branch.scoreLoss !== undefined) {
    parts.push(
      branch.scoreLoss <= 0.15
        ? 'top choice (~0.0 loss)'
        : `~-${branch.scoreLoss.toFixed(1)} pts vs best`,
    );
  }
  if (branch.verifiedFacts.length > 0) {
    parts.push(branch.verifiedFacts.slice(0, 2).join('; '));
  }
  if (branch.estimatedFacts.length > 0) {
    parts.push(branch.estimatedFacts.slice(0, 2).join('; '));
  }
  if (branch.inferredFacts.length > 0) {
    parts.push(branch.inferredFacts[0]!);
  }
  if (branch.uncertaintyNote) {
    parts.push(`note: ${branch.uncertaintyNote}`);
  }
  return parts.join(' | ');
}

export function formatAssistedRecommendationsWithPvs(
  gradedRecs: readonly GradedRecommendedMove[],
  session: GoGameSession,
  enriched: boolean,
  maxPvItems = 5,
): {
  readonly soundLine: string | null;
  readonly riskyLine: string | null;
  readonly pvLinesSection: string | null;
} {
  const soundRecs = gradedRecs.filter(
    (m) =>
      m.tier === 'optimal' ||
      m.tier === 'strong' ||
      m.tier === 'solid' ||
      m.tier === 'playable',
  );
  const riskyRecs = gradedRecs.filter(
    (m) => m.tier === 'mistake' || m.tier === 'bad' || m.tier === 'blunder',
  );

  const soundLine =
    soundRecs.length > 0
      ? soundRecs.map((m) => `${m.gtpCoord}(${m.scoreLead.toFixed(1)})`).join(', ')
      : null;
  const riskyLine =
    riskyRecs.length > 0
      ? riskyRecs.map((m) => `${m.gtpCoord}(${m.tier}, -${m.scoreDrop.toFixed(1)} pts)`).join(', ')
      : null;

  if (!enriched) {
    return { soundLine, riskyLine, pvLinesSection: null };
  }

  const pvNotes: string[] = [];
  for (const m of gradedRecs.slice(0, maxPvItems)) {
    if (!m.pv || m.pv.length === 0) continue;
    const trace = replayPvSafely(session, m.gtpCoord, m.pv, 4);
    if (trace.continuation.length <= 1 && trace.verifiedFacts.length === 0) continue;
    const parts: string[] = [];
    if (trace.continuation.length > 1) parts.push(`line: ${trace.continuation.join('->')}`);
    if (trace.verifiedFacts.length > 0) parts.push(trace.verifiedFacts.slice(0, 2).join('; '));
    pvNotes.push(`- ${m.gtpCoord} (${m.tier}): ${parts.join(' | ')}`);
  }

  return {
    soundLine,
    riskyLine,
    pvLinesSection: pvNotes.length > 0 ? pvNotes.join('\n') : null,
  };
}

export function buildLatestMoveBreakdown(input: {
  readonly beforeSession: GoGameSession;
  readonly playerMove: PlayedMove;
  readonly playerAssessment: TurnAssessment | null;
}): string | null {
  const { beforeSession, playerMove, playerAssessment } = input;
  if (!playerAssessment || playerAssessment.unknownReason === 'offline_demo') return null;
  const quality = playerAssessment.moveQuality;
  const loss = playerAssessment.scoreLoss ?? 0;
  const topAlt: AlternativeMove | undefined = playerAssessment.topPlayerAlternatives?.[0];
  if (!topAlt) return null;

  const playedUpper = playerMove.gtpCoord.trim().toUpperCase();
  const topUpper = topAlt.gtpCoord.trim().toUpperCase();
  if (quality === 'brilliant' || quality === 'good' || (loss < 0.8 && playedUpper === topUpper)) {
    const trace = replayPvSafely(
      beforeSession,
      playedUpper,
      playedUpper === topUpper ? topAlt.pv : undefined,
      4,
    );
    if (trace.verifiedFacts.length === 0 && trace.continuation.length <= 1) return null;
    const parts = [
      `Move ${playerMove.moveNumber} (${playerMove.color} ${playedUpper}) was ${quality ?? 'sound'}`,
      ...(trace.verifiedFacts.length > 0 ? [`effect: ${trace.verifiedFacts.slice(0, 2).join('; ')}`] : []),
      ...(trace.continuation.length > 1 ? [`plausible follow-up: ${trace.continuation.join('->')}`] : []),
    ];
    return parts.join(' | ');
  }

  if (loss < 0.8 || playedUpper === topUpper) return null;
  const altTrace = replayPvSafely(beforeSession, topUpper, topAlt.pv, 4);
  const parts = [
    `Move ${playerMove.moveNumber} (${playerMove.color} ${playedUpper}) lost ~${loss.toFixed(1)} pts (${quality ?? 'slip'}; ${playerAssessment.tacticalFacts.summary})`,
    `Stronger alternative ${topUpper}${altTrace.continuation.length > 1 ? ` [plausible line: ${altTrace.continuation.join('->')}]` : ''}${altTrace.verifiedFacts.length > 0 ? ` (${altTrace.verifiedFacts.slice(0, 2).join('; ')})` : ''}`,
  ];
  return parts.join(' | ');
}

export function getBoardSizeFromSession(session: GoGameSession): BoardSize {
  return session.rules.boardSize;
}
