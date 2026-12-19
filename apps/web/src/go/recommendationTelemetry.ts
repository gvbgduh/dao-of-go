import type { GamePhase, TurnRecommendationTelemetry } from '@dao-of-go/shared';

export interface TurnRecommendationExposureState {
  readonly turnKey: string;
  readonly revealedDuringTurn: boolean;
  readonly maxCountShown: number;
  readonly shownCoords: readonly string[];
}

export function makeTurnExposureKey(
  gameId: string,
  moveCount: number,
  phase: GamePhase,
): string {
  return `${gameId}:${moveCount}:${phase}`;
}

function coordsEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((coord, idx) => coord === b[idx]);
}

export function syncTurnExposure(
  prev: TurnRecommendationExposureState | null,
  input: {
    readonly turnKey: string;
    readonly active: boolean;
    readonly shownCoords: readonly string[];
  },
): TurnRecommendationExposureState {
  const uniqueShown = Array.from(new Set(input.shownCoords));
  const actuallyShown = input.active && uniqueShown.length > 0;

  if (!prev || prev.turnKey !== input.turnKey) {
    return actuallyShown
      ? {
          turnKey: input.turnKey,
          revealedDuringTurn: true,
          maxCountShown: uniqueShown.length,
          shownCoords: uniqueShown,
        }
      : {
          turnKey: input.turnKey,
          revealedDuringTurn: false,
          maxCountShown: 0,
          shownCoords: [],
        };
  }

  if (!actuallyShown) {
    return prev;
  }

  const nextMaxCount = Math.max(prev.maxCountShown, uniqueShown.length);
  const unionCoords = Array.from(new Set([...prev.shownCoords, ...uniqueShown]));
  if (
    prev.revealedDuringTurn &&
    nextMaxCount === prev.maxCountShown &&
    coordsEqual(prev.shownCoords, unionCoords)
  ) {
    return prev;
  }

  return {
    turnKey: prev.turnKey,
    revealedDuringTurn: true,
    maxCountShown: nextMaxCount,
    shownCoords: unionCoords,
  };
}

export function areRecommendationsActiveForAsk(input: {
  readonly showLearningAids: boolean;
  readonly showRecommended: boolean;
  readonly available?: boolean;
}): boolean {
  if (input.available === false) return false;
  return Boolean(input.showLearningAids && input.showRecommended);
}

export function buildTurnRecommendationTelemetry(input: {
  readonly available: boolean;
  readonly showLearningAids: boolean;
  readonly showRecommended: boolean;
  readonly exposure: TurnRecommendationExposureState;
}): TurnRecommendationTelemetry {
  const shownAtCommit = Boolean(input.available && input.showLearningAids && input.showRecommended);
  const revealedDuringTurn = Boolean(input.exposure.revealedDuringTurn || shownAtCommit);
  return {
    available: input.available,
    shownAtCommit,
    revealedDuringTurn,
    countShown: revealedDuringTurn ? input.exposure.maxCountShown : 0,
    shownCoords: revealedDuringTurn ? [...input.exposure.shownCoords] : [],
    moveSource: 'board',
    source: 'live_client',
  };
}
