import { describe, expect, it } from 'vitest';
import {
  areRecommendationsActiveForAsk,
  buildTurnRecommendationTelemetry,
  makeTurnExposureKey,
  syncTurnExposure,
} from '../src/go/recommendationTelemetry';

describe('recommendation telemetry exposure tracking', () => {
  it('initializes off or on cleanly at turn start', () => {
    const turnKey = makeTurnExposureKey('game-1', 0, 'playing');

    const initialOff = syncTurnExposure(null, {
      turnKey,
      active: false,
      shownCoords: ['D4', 'F6', 'C3'],
    });
    expect(initialOff).toEqual({
      turnKey: 'game-1:0:playing',
      revealedDuringTurn: false,
      maxCountShown: 0,
      shownCoords: [],
    });
    expect(
      buildTurnRecommendationTelemetry({
        available: true,
        showLearningAids: true,
        showRecommended: false,
        exposure: initialOff,
      }),
    ).toEqual({
      available: true,
      shownAtCommit: false,
      revealedDuringTurn: false,
      countShown: 0,
      shownCoords: [],
      moveSource: 'board',
      source: 'live_client',
    });
    expect(
      areRecommendationsActiveForAsk({
        showLearningAids: true,
        showRecommended: false,
        available: true,
      }),
    ).toBe(false);

    const initialOn = syncTurnExposure(null, {
      turnKey,
      active: true,
      shownCoords: ['D4', 'F6', 'C3'],
    });
    expect(initialOn).toEqual({
      turnKey: 'game-1:0:playing',
      revealedDuringTurn: true,
      maxCountShown: 3,
      shownCoords: ['D4', 'F6', 'C3'],
    });
    expect(
      buildTurnRecommendationTelemetry({
        available: true,
        showLearningAids: true,
        showRecommended: true,
        exposure: initialOn,
      }),
    ).toEqual({
      available: true,
      shownAtCommit: true,
      revealedDuringTurn: true,
      countShown: 3,
      shownCoords: ['D4', 'F6', 'C3'],
      moveSource: 'board',
      source: 'live_client',
    });
    expect(
      areRecommendationsActiveForAsk({
        showLearningAids: true,
        showRecommended: true,
        available: true,
      }),
    ).toBe(true);
  });

  it('latches revealedDuringTurn, maxCountShown, and shownCoords when toggled on then off mid-turn', () => {
    const turnKey = makeTurnExposureKey('game-1', 4, 'playing');

    let exposure = syncTurnExposure(null, {
      turnKey,
      active: false,
      shownCoords: [],
    });
    exposure = syncTurnExposure(exposure, {
      turnKey,
      active: true,
      shownCoords: ['D4', 'F6', 'C3', 'G5', 'E2'],
    });
    expect(exposure).toEqual({
      turnKey,
      revealedDuringTurn: true,
      maxCountShown: 5,
      shownCoords: ['D4', 'F6', 'C3', 'G5', 'E2'],
    });

    // If active count shrinks later in the same turn, maxCountShown retains the peak while shownCoords keeps the deduplicated union.
    exposure = syncTurnExposure(exposure, {
      turnKey,
      active: true,
      shownCoords: ['D4', 'F6', 'C3', 'H2'],
    });
    expect(exposure).toEqual({
      turnKey,
      revealedDuringTurn: true,
      maxCountShown: 5,
      shownCoords: ['D4', 'F6', 'C3', 'G5', 'E2', 'H2'],
    });

    // Toggling recommendations back OFF before committing preserves mid-turn reveal telemetry while Ask uses current visibility.
    const afterHide = syncTurnExposure(exposure, {
      turnKey,
      active: false,
      shownCoords: [],
    });
    expect(afterHide).toBe(exposure);
    expect(
      buildTurnRecommendationTelemetry({
        available: true,
        showLearningAids: true,
        showRecommended: false,
        exposure: afterHide,
      }),
    ).toEqual({
      available: true,
      shownAtCommit: false,
      revealedDuringTurn: true,
      countShown: 5,
      shownCoords: ['D4', 'F6', 'C3', 'G5', 'E2', 'H2'],
      moveSource: 'board',
      source: 'live_client',
    });
    expect(
      areRecommendationsActiveForAsk({
        showLearningAids: true,
        showRecommended: false,
        available: true,
      }),
    ).toBe(false);
  });

  it('resets exposure when turnKey changes and preserves prior exposure even if learning aids toggle off later', () => {
    const turn1 = makeTurnExposureKey('game-1', 4, 'playing');
    const turn2 = makeTurnExposureKey('game-1', 6, 'playing');

    const turn1Revealed = syncTurnExposure(null, {
      turnKey: turn1,
      active: true,
      shownCoords: ['D4', 'F6'],
    });
    const turn2Off = syncTurnExposure(turn1Revealed, {
      turnKey: turn2,
      active: false,
      shownCoords: ['E5'],
    });
    expect(turn2Off).toEqual({
      turnKey: turn2,
      revealedDuringTurn: false,
      maxCountShown: 0,
      shownCoords: [],
    });

    const turn2On = syncTurnExposure(turn1Revealed, {
      turnKey: turn2,
      active: true,
      shownCoords: ['E5', 'C7', 'G4'],
    });
    expect(turn2On).toEqual({
      turnKey: turn2,
      revealedDuringTurn: true,
      maxCountShown: 3,
      shownCoords: ['E5', 'C7', 'G4'],
    });

    expect(
      buildTurnRecommendationTelemetry({
        available: false,
        showLearningAids: false,
        showRecommended: true,
        exposure: turn2On,
      }),
    ).toEqual({
      available: false,
      shownAtCommit: false,
      revealedDuringTurn: true,
      countShown: 3,
      shownCoords: ['E5', 'C7', 'G4'],
      moveSource: 'board',
      source: 'live_client',
    });
    expect(
      areRecommendationsActiveForAsk({
        showLearningAids: false,
        showRecommended: true,
        available: true,
      }),
    ).toBe(false);
  });

  it('latches PASS-only recommendation exposure even if hidden before passing', () => {
    const turnKey = makeTurnExposureKey('game-pass', 42, 'playing');
    const seenPass = syncTurnExposure(null, {
      turnKey,
      active: true,
      shownCoords: ['PASS'],
    });
    expect(seenPass).toEqual({
      turnKey,
      revealedDuringTurn: true,
      maxCountShown: 1,
      shownCoords: ['PASS'],
    });

    const hiddenLater = syncTurnExposure(seenPass, {
      turnKey,
      active: false,
      shownCoords: [],
    });
    expect(
      buildTurnRecommendationTelemetry({
        available: true,
        showLearningAids: true,
        showRecommended: false,
        exposure: hiddenLater,
      }),
    ).toEqual({
      available: true,
      shownAtCommit: false,
      revealedDuringTurn: true,
      countShown: 1,
      shownCoords: ['PASS'],
      moveSource: 'board',
      source: 'live_client',
    });
  });
});
