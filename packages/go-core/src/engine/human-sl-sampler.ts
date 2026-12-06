import type { CandidateMove, StoneColor } from '@dao-of-go/shared';
import {
  gtpToVertex,
  policyIndexToVertex,
  vertexToGtp,
  vertexToPolicyIndex,
  vertexToSgf,
} from '../coords.js';
import type { GoGameSession } from '../game.js';
import {
  convertBlackScoreLeadToPerspective,
  convertBlackWinrateToPerspective,
  type KataGoMoveInfoRaw,
} from './assessment.js';

export class HumanSLPolicyUnavailableError extends Error {
  constructor(message = 'Human-SL policy head returned zero legal probability mass') {
    super(message);
    this.name = 'HumanSLPolicyUnavailableError';
  }
}

export interface SampleHumanSLMoveInput {
  readonly session: GoGameSession;
  readonly mover: StoneColor;
  readonly gameRevision: number;
  readonly humanPolicy?: readonly number[];
  readonly standardPolicy?: readonly number[];
  readonly moveInfos?: readonly KataGoMoveInfoRaw[];
  readonly requireHumanPolicy?: boolean;
  readonly randomFn?: () => number;
  readonly maxCandidates?: number;
}

export interface SampledHumanSLResult {
  readonly chosenMove: CandidateMove;
  readonly candidates: readonly CandidateMove[];
  readonly samplingSource: 'human_sl_policy' | 'standard_policy' | 'move_infos' | 'pass_fallback';
}

interface ScoredLegalSlot {
  readonly policyIndex: number;
  readonly vertex: readonly [number, number] | null;
  readonly gtpCoord: string;
  readonly sgfCoord: string;
  readonly isPass: boolean;
  readonly weight: number;
}

function collectLegalPolicySlots(
  session: GoGameSession,
  mover: StoneColor,
  policy: readonly number[] | undefined,
): ScoredLegalSlot[] {
  if (!policy) return [];
  const size = session.rules.boardSize;
  const maxIndex = size * size;
  const slots: ScoredLegalSlot[] = [];

  for (let idx = 0; idx <= maxIndex && idx < policy.length; idx++) {
    const raw = policy[idx];
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
      continue;
    }
    const vertex = policyIndexToVertex(idx, size);
    if (session.validateVertex(mover, vertex) !== null) {
      continue;
    }
    slots.push({
      policyIndex: idx,
      vertex,
      gtpCoord: vertexToGtp(vertex, size),
      sgfCoord: vertexToSgf(vertex, size),
      isPass: vertex === null,
      weight: raw,
    });
  }
  return slots;
}

function sampleWeightedIndex(slots: readonly ScoredLegalSlot[], randomValue: number): number {
  const total = slots.reduce((sum, s) => sum + s.weight, 0);
  if (total <= 0) return 0;
  const target = Math.max(0, Math.min(0.999999999, randomValue)) * total;
  let cumulative = 0;
  for (let i = 0; i < slots.length; i++) {
    cumulative += slots[i]!.weight;
    if (target < cumulative) {
      return i;
    }
  }
  return slots.length - 1;
}

/**
 * Samples rank-calibrated moves strictly from KataGo's `humanPolicy` (including pass slot `size*size`)
 * filtered through local `GoGameSession` legality. When `requireHumanPolicy` is true, refuses to fall
 * back silently to superhuman `moveInfos[0]`.
 */
export function sampleHumanSLMove(input: SampleHumanSLMoveInput): SampledHumanSLResult {
  const {
    session,
    mover,
    gameRevision,
    humanPolicy,
    standardPolicy,
    moveInfos = [],
    requireHumanPolicy = false,
    randomFn = Math.random,
    maxCandidates = 4,
  } = input;

  if (session.getPhase() !== 'playing') {
    throw new Error(`Cannot sample move in game phase "${session.getPhase()}"`);
  }

  const size = session.rules.boardSize;
  const infoMap = new Map<string, KataGoMoveInfoRaw>();
  for (const info of moveInfos) {
    infoMap.set(info.move.trim().toUpperCase(), info);
  }

  const buildCandidate = (
    idx: number,
    gtpCoord: string,
    sgfCoord: string,
    vertex: readonly [number, number] | null,
    isPass: boolean,
    styleTag: string,
  ): CandidateMove => {
    const policyIdx = vertexToPolicyIndex(vertex, size);
    const hpRaw = humanPolicy?.[policyIdx];
    const spRaw = standardPolicy?.[policyIdx];
    const info = infoMap.get(gtpCoord.toUpperCase());

    return {
      candidateId: `cand_${idx + 1}`,
      gtpCoord,
      sgfCoord,
      vertex,
      isPass,
      gameRevision,
      humanPolicy: typeof hpRaw === 'number' && Number.isFinite(hpRaw) && hpRaw >= 0 ? hpRaw : null,
      prior: typeof spRaw === 'number' && Number.isFinite(spRaw) && spRaw >= 0 ? spRaw : (info?.prior ?? null),
      winrate: info ? convertBlackWinrateToPerspective(info.winrate, mover) : null,
      scoreLead: info ? convertBlackScoreLeadToPerspective(info.scoreLead, mover) : null,
      pv: info?.pv ? info.pv.slice(0, 6) : [],
      styleTag,
    };
  };

  const humanSlots = collectLegalPolicySlots(session, mover, humanPolicy);
  if (humanSlots.length > 0) {
    const pickedIdx = sampleWeightedIndex(humanSlots, randomFn());
    const chosenSlot = humanSlots[pickedIdx]!;

    const sorted = humanSlots.slice().sort((a, b) => b.weight - a.weight);
    const orderedSlots: ScoredLegalSlot[] = [chosenSlot];
    const seen = new Set<string>([chosenSlot.gtpCoord]);
    for (const slot of sorted) {
      if (orderedSlots.length >= maxCandidates) break;
      if (!seen.has(slot.gtpCoord)) {
        seen.add(slot.gtpCoord);
        orderedSlots.push(slot);
      }
    }

    const candidates = orderedSlots.map((slot, i) =>
      buildCandidate(
        i,
        slot.gtpCoord,
        slot.sgfCoord,
        slot.vertex,
        slot.isPass,
        i === 0 ? 'human_sl_sampled' : 'human_sl_alternative',
      ),
    );
    return {
      chosenMove: candidates[0]!,
      candidates,
      samplingSource: 'human_sl_policy',
    };
  }

  if (requireHumanPolicy) {
    throw new HumanSLPolicyUnavailableError();
  }

  const sortedInfos = moveInfos
    .slice()
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
    .filter((info) => {
      try {
        const vertex = gtpToVertex(info.move, size);
        return session.validateVertex(mover, vertex) === null;
      } catch {
        return false;
      }
    });

  if (sortedInfos.length > 0) {
    const candidates = sortedInfos.slice(0, maxCandidates).map((info, i) => {
      const vertex = gtpToVertex(info.move, size);
      const isPass = vertex === null;
      return buildCandidate(
        i,
        vertexToGtp(vertex, size),
        vertexToSgf(vertex, size),
        vertex,
        isPass,
        i === 0 ? 'standard_top' : 'standard_alternative',
      );
    });
    return {
      chosenMove: candidates[0]!,
      candidates,
      samplingSource: 'move_infos',
    };
  }

  const stdSlots = collectLegalPolicySlots(session, mover, standardPolicy);
  if (stdSlots.length > 0) {
    const sorted = stdSlots.slice().sort((a, b) => b.weight - a.weight);
    const candidates = sorted
      .slice(0, maxCandidates)
      .map((s, i) =>
        buildCandidate(i, s.gtpCoord, s.sgfCoord, s.vertex, s.isPass, 'standard_policy'),
      );
    return {
      chosenMove: candidates[0]!,
      candidates,
      samplingSource: 'standard_policy',
    };
  }

  const passCandidate = buildCandidate(0, 'pass', '', null, true, 'pass_fallback');
  return {
    chosenMove: passCandidate,
    candidates: [passCandidate],
    samplingSource: 'pass_fallback',
  };
}
