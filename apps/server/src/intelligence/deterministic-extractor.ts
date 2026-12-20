import { GoGameSession } from '@dao-of-go/go-core';
import {
  DEFAULT_SPOILER_SETTINGS,
  getPersonaById,
  type AlternativeMove,
  type BoardSize,
  type CuratedRosterCatalog,
  type GameConceptObservation,
  type GameRecommendationMetrics,
  type GameStrongMoment,
  type GameTurningPoint,
  type GoConceptId,
  type HumanSLProfile,
  type JournalCandidateItem,
  type MoveQuality,
  type PersonaMemoryItem,
  type RulesetPreset,
  type StoneColor,
  type StoredGame,
  type ThemeMode,
  type TurnRecord,
} from '@dao-of-go/shared';
import {
  containsSpoilerOrLoreTerms,
  filterEligibleHistory,
  textContainsXianxiaTerms,
} from '../ai/fellow-daoists-bridge.js';

export interface ExtractedTurnEvidence {
  readonly turnId: string;
  readonly turnNumber: number;
  readonly moveNumber: number;
  readonly color: StoneColor;
  readonly coord: string;
  readonly isPass: boolean;
  readonly moveQuality: MoveQuality | null;
  readonly scoreLoss: number | null;
  readonly winrateAfter: number | null;
  readonly tacticalSummary: string;
  readonly concepts: readonly GoConceptId[];
  readonly assisted: boolean | null;
  readonly explicitAccepted: boolean;
  readonly independentSound: boolean;
  readonly topAlternatives: readonly AlternativeMove[];
  readonly boardSnapshotJson: string;
}

export interface ExtractedGameEvidence {
  readonly gameId: string;
  readonly gameRevision: number;
  readonly boardSize: BoardSize;
  readonly rulesetPreset: RulesetPreset;
  readonly personaId: string;
  readonly humanSLProfile: HumanSLProfile;
  readonly theme: ThemeMode;
  readonly spoilerEligible: boolean;
  readonly terminalReason: string;
  readonly finalResultLabel: string | null;
  readonly recommendationMetrics: GameRecommendationMetrics;
  readonly turnEvidences: readonly ExtractedTurnEvidence[];
  readonly turningPoints: readonly GameTurningPoint[];
  readonly strongMoments: readonly GameStrongMoment[];
  readonly conceptObservations: readonly GameConceptObservation[];
  readonly journalCandidates: readonly JournalCandidateItem[];
  readonly personaMoments: readonly PersonaMemoryItem[];
  readonly deterministicSummary: string;
}

const SOUND_QUALITIES = new Set<MoveQuality>(['brilliant', 'good']);

export function isMoveSound(turn: Pick<TurnRecord, 'playerAssessment'>): boolean {
  const pa = turn.playerAssessment;
  if (!pa) return false;
  if (pa.moveQuality && SOUND_QUALITIES.has(pa.moveQuality)) return true;
  if (pa.scoreLoss !== null && pa.scoreLoss <= 0.8 && pa.moveQuality !== 'mistake' && pa.moveQuality !== 'blunder') {
    return true;
  }
  return false;
}

function parseEdgeDistance(gtpCoord: string, boardSize: BoardSize): number | null {
  const upper = gtpCoord.trim().toUpperCase();
  if (!upper || upper === 'PASS') return null;
  const cols = 'ABCDEFGHJKLMNOPQRST';
  const colIdx = cols.indexOf(upper[0] ?? '');
  const rowNum = Number(upper.slice(1));
  if (colIdx < 0 || colIdx >= boardSize || !Number.isInteger(rowNum) || rowNum < 1 || rowNum > boardSize) {
    return null;
  }
  const xDist = Math.min(colIdx, boardSize - 1 - colIdx);
  const yDist = Math.min(rowNum - 1, boardSize - rowNum);
  return Math.min(xDist, yDist);
}

export function classifyMoveConcepts(input: {
  readonly boardSize: BoardSize;
  readonly moveNumber: number;
  readonly turn: TurnRecord;
}): readonly GoConceptId[] {
  const { boardSize, moveNumber, turn } = input;
  const pa = turn.playerAssessment;
  const summary = (pa?.tacticalFacts.summary ?? '').toLowerCase();
  const isPass = turn.playerMoveGtp.trim().toLowerCase() === 'pass';
  const concepts = new Set<GoConceptId>();

  if (pa?.tacticalFacts.isKoCapture || summary.includes('ko')) {
    concepts.add('ko_tactics');
  }
  if (
    !isPass &&
    (pa?.tacticalFacts.isSelfAtari ||
      (pa?.tacticalFacts.adjacentAtariCount ?? 0) > 0 ||
      (pa !== null && pa.tacticalFacts.placedGroupLiberties <= 2) ||
      turn.playerCapturedCount > 0 ||
      summary.includes('atari') ||
      summary.includes('libert'))
  ) {
    concepts.add('liberties_atari');
  }

  const openingCutoff = boardSize === 9 ? 10 : boardSize === 13 ? 16 : 24;
  const endgameStart = boardSize === 9 ? 46 : boardSize === 13 ? 90 : 160;
  if (!isPass && moveNumber <= openingCutoff) {
    concepts.add('opening_direction');
  }
  if (isPass || moveNumber >= endgameStart) {
    concepts.add('endgame_counting');
  }

  if (
    summary.includes('cut') ||
    summary.includes('connect') ||
    summary.includes('split') ||
    (pa?.tacticalFacts.adjacentAtariCount ?? 0) >= 1
  ) {
    concepts.add('connection_cut');
  }

  if (
    summary.includes('eye') ||
    summary.includes('vital') ||
    summary.includes('alive') ||
    (!isPass &&
      pa !== null &&
      moveNumber > openingCutoff &&
      pa.tacticalFacts.placedGroupLiberties <= 2 &&
      turn.playerCapturedCount === 0)
  ) {
    concepts.add('life_death_eyes');
  }

  if (
    (pa?.tacticalFacts.isSelfAtari && turn.playerCapturedCount > 0) ||
    summary.includes('snapback') ||
    summary.includes('sacrific')
  ) {
    concepts.add('sacrifice_trade');
  }

  const edgeDist = parseEdgeDistance(turn.playerMoveGtp, boardSize);
  if (
    !isPass &&
    ((edgeDist !== null && edgeDist >= 2 && edgeDist <= 3 && moveNumber <= openingCutoff + 8) ||
      Math.abs(pa?.rootScoreSwing ?? 0) >= 2.0)
  ) {
    concepts.add('territory_influence');
  }

  if (pa?.moveQuality === 'brilliant' || Math.abs(pa?.rootScoreSwing ?? 0) >= 1.5) {
    concepts.add('initiative_sente');
  }

  if (
    concepts.size === 0 ||
    (!isPass && (pa?.scoreLoss ?? 0) >= 1.2 && !concepts.has('opening_direction'))
  ) {
    concepts.add('shape_efficiency');
  }

  return Array.from(concepts).slice(0, 3);
}

function buildCompactBoardSnapshot(session: GoGameSession, lastCoord: string | null): string {
  const size = session.rules.boardSize;
  const signMap = session.getSignMap();
  const black: string[] = [];
  const white: string[] = [];
  const cols = 'ABCDEFGHJKLMNOPQRST';

  for (let y = 0; y < size; y++) {
    const row = signMap[y];
    if (!row) continue;
    for (let x = 0; x < size; x++) {
      const sign = row[x];
      if (sign !== 1 && sign !== -1) continue;
      const gtp = `${cols[x]}${size - y}`;
      if (sign === 1) black.push(gtp);
      else white.push(gtp);
    }
  }

  return JSON.stringify({
    boardSize: size,
    moveNumber: session.getMoves().length,
    nextTurn: session.getCurrentTurn(),
    lastCoord,
    B: black,
    W: white,
  });
}

function formatFinalResultLabel(game: StoredGame): string | null {
  if (!game.finalScore) {
    return game.terminalReason ? game.terminalReason : null;
  }
  if (game.finalScore.winner === 'Draw') return 'Draw';
  return `${game.finalScore.winner}+${game.finalScore.margin}`;
}

function isBanterEligibleForExtraction(
  text: string,
  theme: ThemeMode,
  spoilersEnabled: boolean,
  catalog?: CuratedRosterCatalog,
): boolean {
  if (!text.trim()) return false;
  if (theme === 'classic' && textContainsXianxiaTerms(text)) return false;
  if (catalog && (!spoilersEnabled || theme === 'classic') && containsSpoilerOrLoreTerms(text, catalog)) {
    return false;
  }
  return true;
}

export function extractGameEvidence(
  game: StoredGame,
  catalog?: CuratedRosterCatalog,
): ExtractedGameEvidence {
  const theme = game.settings.theme;
  const spoilerSettings = game.settings.spoilerSettings ?? DEFAULT_SPOILER_SETTINGS;
  const spoilersAllowed = theme === 'xianxia' && spoilerSettings.spoilersEnabled === true;

  // Replay moves incrementally so turning points and journal candidates carry exact board snapshots.
  const snapshotsByMoveNumber = new Map<number, string>();
  const replaySession = GoGameSession.create(game.rules);
  snapshotsByMoveNumber.set(0, buildCompactBoardSnapshot(replaySession, null));
  for (const move of game.moves) {
    const res = replaySession.playVertex(move.color, move.vertex);
    if (!res.ok) {
      throw new Error(
        `Failed replaying move #${move.moveNumber} during extraction for "${game.gameId}": ${res.message}`,
      );
    }
    if (replaySession.getPhase() === 'scoring' && move.moveNumber < game.moves.length) {
      replaySession.disputeScoring();
    }
    snapshotsByMoveNumber.set(move.moveNumber, buildCompactBoardSnapshot(replaySession, move.gtpCoord));
  }

  let evaluatedTurns = 0;
  let assistedTurns = 0;
  let unassistedTurns = 0;
  let unknownTurns = 0;
  let explicitAcceptedTurns = 0;
  let independentSoundTurns = 0;
  let assistedLossSum = 0;
  let assistedLossCount = 0;
  let unassistedLossSum = 0;
  let unassistedLossCount = 0;

  const conceptStats = new Map<
    GoConceptId,
    {
      observations: number;
      soundCount: number;
      slipCount: number;
      unassistedObservations: number;
      unassistedSoundCount: number;
      assistedObservations: number;
      assistedSoundCount: number;
      evaluatedObservations: number;
      unassistedEvaluatedObservations: number;
      assistedEvaluatedObservations: number;
      exampleMoveNumbers: number[];
    }
  >();

  const turnEvidences: ExtractedTurnEvidence[] = [];

  for (const turn of game.turns) {
    const pa = turn.playerAssessment;
    const isEvaluated = Boolean(
      pa && pa.unknownReason !== 'offline_demo' && pa.unknownReason !== 'no_katago',
    );
    const rt = turn.recommendationTelemetry;
    const assisted: boolean | null =
      rt === undefined || rt.source === 'unknown'
        ? null
        : rt.shownAtCommit || rt.revealedDuringTurn;

    const explicitAccepted =
      assisted === true &&
      (rt?.moveSource === 'recommendation_chip' || rt?.matchedShownCoord === true);
    const sound = isEvaluated && isMoveSound(turn);
    const independentSound = assisted === false && sound;

    if (assisted === true) {
      assistedTurns += 1;
      if (explicitAccepted) explicitAcceptedTurns += 1;
    } else if (assisted === false) {
      unassistedTurns += 1;
      if (independentSound) independentSoundTurns += 1;
    } else {
      unknownTurns += 1;
    }

    if (isEvaluated && pa) {
      evaluatedTurns += 1;
      if (pa.scoreLoss !== null) {
        if (assisted === true) {
          assistedLossSum += pa.scoreLoss;
          assistedLossCount += 1;
        } else if (assisted === false) {
          unassistedLossSum += pa.scoreLoss;
          unassistedLossCount += 1;
        }
      }
    }

    const concepts = classifyMoveConcepts({
      boardSize: game.rules.boardSize,
      moveNumber: turn.playerMoveNumber,
      turn,
    });
    const isSlip =
      isEvaluated &&
      (pa?.moveQuality === 'mistake' ||
        pa?.moveQuality === 'blunder' ||
        pa?.moveQuality === 'inaccuracy' ||
        (pa?.scoreLoss ?? 0) >= 1.5);

    for (const conceptId of concepts) {
      const bucket = conceptStats.get(conceptId) ?? {
        observations: 0,
        soundCount: 0,
        slipCount: 0,
        unassistedObservations: 0,
        unassistedSoundCount: 0,
        assistedObservations: 0,
        assistedSoundCount: 0,
        evaluatedObservations: 0,
        unassistedEvaluatedObservations: 0,
        assistedEvaluatedObservations: 0,
        exampleMoveNumbers: [],
      };
      bucket.observations += 1;
      if (isEvaluated) bucket.evaluatedObservations += 1;
      if (sound) bucket.soundCount += 1;
      if (isSlip) bucket.slipCount += 1;
      if (assisted === false) {
        bucket.unassistedObservations += 1;
        if (isEvaluated) bucket.unassistedEvaluatedObservations += 1;
        if (sound) bucket.unassistedSoundCount += 1;
      } else if (assisted === true) {
        bucket.assistedObservations += 1;
        if (isEvaluated) bucket.assistedEvaluatedObservations += 1;
        if (sound) bucket.assistedSoundCount += 1;
      }
      if (bucket.exampleMoveNumbers.length < 4) {
        bucket.exampleMoveNumbers.push(turn.playerMoveNumber);
      }
      conceptStats.set(conceptId, bucket);
    }

    turnEvidences.push({
      turnId: turn.turnId,
      turnNumber: turn.turnNumber,
      moveNumber: turn.playerMoveNumber,
      color: turn.playerColor,
      coord: turn.playerMoveGtp,
      isPass: turn.playerMoveGtp.trim().toLowerCase() === 'pass',
      moveQuality: pa?.moveQuality ?? null,
      scoreLoss: pa?.scoreLoss ?? null,
      winrateAfter: pa?.winrateAfter ?? null,
      tacticalSummary: pa?.tacticalFacts.summary ?? 'Standard board progression',
      concepts,
      assisted,
      explicitAccepted,
      independentSound,
      topAlternatives: pa?.topPlayerAlternatives.slice(0, 3) ?? [],
      boardSnapshotJson:
        snapshotsByMoveNumber.get(turn.playerMoveNumber) ??
        buildCompactBoardSnapshot(replaySession, turn.playerMoveGtp),
    });
  }

  const turningPoints: GameTurningPoint[] = [...turnEvidences]
    .filter((t) => (t.scoreLoss ?? 0) >= 1.0 || t.moveQuality === 'mistake' || t.moveQuality === 'blunder')
    .sort((a, b) => (b.scoreLoss ?? 0) - (a.scoreLoss ?? 0) || a.moveNumber - b.moveNumber)
    .slice(0, 3)
    .map((t) => ({
      turnId: t.turnId,
      turnNumber: t.turnNumber,
      moveNumber: t.moveNumber,
      color: t.color,
      coord: t.coord,
      moveQuality: t.moveQuality,
      scoreLoss: t.scoreLoss,
      winrateAfter: t.winrateAfter,
      tacticalSummary: t.tacticalSummary,
      topAlternatives: t.topAlternatives,
      concepts: t.concepts,
      assisted: t.assisted,
    }));

  const strongMoments: GameStrongMoment[] = [...turnEvidences]
    .filter((t) => !t.isPass && (t.moveQuality === 'brilliant' || (t.moveQuality === 'good' && (t.scoreLoss ?? 99) <= 0.4)))
    .sort((a, b) => {
      const aRank = a.moveQuality === 'brilliant' ? 0 : 1;
      const bRank = b.moveQuality === 'brilliant' ? 0 : 1;
      return aRank - bRank || (a.scoreLoss ?? 99) - (b.scoreLoss ?? 99) || a.moveNumber - b.moveNumber;
    })
    .slice(0, 3)
    .map((t) => ({
      turnId: t.turnId,
      turnNumber: t.turnNumber,
      moveNumber: t.moveNumber,
      color: t.color,
      coord: t.coord,
      moveQuality: t.moveQuality,
      scoreLoss: t.scoreLoss,
      tacticalSummary: t.tacticalSummary,
      concepts: t.concepts,
      assisted: t.assisted,
    }));

  const curatedPersona = catalog ? getPersonaById(catalog, game.settings.personaId) : null;
  const personaDisplayName =
    theme === 'classic'
      ? (game.settings.proceduralPersona?.classicCounterpartName ??
          curatedPersona?.classicCounterpartName ??
          game.settings.personaId)
      : (game.settings.proceduralPersona?.name ?? curatedPersona?.name ?? game.settings.personaId);

  const eligibleBanter = filterEligibleHistory(
    game.banterHistory.map((b) => ({ ...b, id: b.entryId })),
    spoilerSettings,
    theme,
  ).filter(
    (b) =>
      (theme !== 'classic' || b.theme !== 'xianxia') &&
      [b.speakerName, b.message, b.coaching ?? ''].every((fragment) =>
        isBanterEligibleForExtraction(fragment, theme, spoilersAllowed, catalog),
      ),
  );

  const safeSpeakerLabel = (entry: { readonly speakerRole: string; readonly speakerName: string }) => {
    if (entry.speakerRole === 'ai') return personaDisplayName;
    return theme === 'classic' ? 'Player' : entry.speakerName;
  };

  const journalCandidates: JournalCandidateItem[] = [];
  const usedMoves = new Set<number>();
  for (const tp of turningPoints.slice(0, 2)) {
    usedMoves.add(tp.moveNumber);
    const banterLine = eligibleBanter.find(
      (b) => b.turnNumber === tp.turnNumber && b.speakerRole === 'ai',
    );
    const bestAlt = tp.topAlternatives[0]?.gtpCoord;
    const altNote = bestAlt ? ` Alternative ${bestAlt} kept stronger balance.` : '';
    journalCandidates.push({
      candidateId: `cand_${game.gameId}_m${tp.moveNumber}`,
      gameId: game.gameId,
      moveNumber: tp.moveNumber,
      coord: tp.coord,
      conceptTags: tp.concepts,
      boardSnapshot: snapshotsByMoveNumber.get(tp.moveNumber) ?? '{}',
      relevantDialogue: banterLine ? `${safeSpeakerLabel(banterLine)}: ${banterLine.message}` : '',
      suggestedReflection: `At move ${tp.moveNumber} (${tp.color} ${tp.coord}), examine ${tp.concepts[0] ?? 'shape'}: ${tp.tacticalSummary}.${altNote}`,
      engineEvidence: `quality=${tp.moveQuality ?? 'unknown'}, scoreLoss=${tp.scoreLoss !== null ? tp.scoreLoss.toFixed(1) : 'n/a'}${bestAlt ? `, topAlt=${bestAlt}` : ''}`,
      promotedEntryId: null,
    });
  }
  if (journalCandidates.length < 2 && strongMoments[0] && !usedMoves.has(strongMoments[0].moveNumber)) {
    const sm = strongMoments[0];
    const banterLine = eligibleBanter.find(
      (b) => b.turnNumber === sm.turnNumber && b.speakerRole === 'ai',
    );
    journalCandidates.push({
      candidateId: `cand_${game.gameId}_m${sm.moveNumber}`,
      gameId: game.gameId,
      moveNumber: sm.moveNumber,
      coord: sm.coord,
      conceptTags: sm.concepts,
      boardSnapshot: snapshotsByMoveNumber.get(sm.moveNumber) ?? '{}',
      relevantDialogue: banterLine ? `${safeSpeakerLabel(banterLine)}: ${banterLine.message}` : '',
      suggestedReflection: `Good intuition at move ${sm.moveNumber} (${sm.color} ${sm.coord}): ${sm.tacticalSummary}.`,
      engineEvidence: `quality=${sm.moveQuality ?? 'good'}, scoreLoss=${sm.scoreLoss !== null ? sm.scoreLoss.toFixed(1) : '0.0'}`,
      promotedEntryId: null,
    });
  }
  if (journalCandidates.length === 0 && turnEvidences.length > 0) {
    const evaluatedNonPass = turnEvidences
      .filter((t) => !t.isPass && t.scoreLoss !== null)
      .sort((a, b) => a.scoreLoss! - b.scoreLoss! || a.moveNumber - b.moveNumber);
    const nonPass = turnEvidences.filter((t) => !t.isPass);
    const pick =
      evaluatedNonPass[0] ??
      nonPass[Math.floor((nonPass.length - 1) / 2)] ??
      turnEvidences[turnEvidences.length - 1];
    if (pick) {
      const banterLine = eligibleBanter.find(
        (b) => b.turnNumber === pick.turnNumber && b.speakerRole === 'ai',
      );
      const bestAlt = pick.topAlternatives[0]?.gtpCoord;
      const altNote = bestAlt && bestAlt !== pick.coord ? ` Compare with ${bestAlt}.` : '';
      const resultLabel = formatFinalResultLabel(game);
      const resultNote = resultLabel ? ` (${resultLabel})` : '';
      journalCandidates.push({
        candidateId: `cand_${game.gameId}_m${pick.moveNumber}`,
        gameId: game.gameId,
        moveNumber: pick.moveNumber,
        coord: pick.coord,
        conceptTags: pick.concepts,
        boardSnapshot: snapshotsByMoveNumber.get(pick.moveNumber) ?? '{}',
        relevantDialogue: banterLine ? `${safeSpeakerLabel(banterLine)}: ${banterLine.message}` : '',
        suggestedReflection: `Steady game takeaway${resultNote} at move ${pick.moveNumber} (${pick.color} ${pick.coord}): ${pick.tacticalSummary}.${altNote}`,
        engineEvidence: `quality=${pick.moveQuality ?? 'steady'}, scoreLoss=${pick.scoreLoss !== null ? pick.scoreLoss.toFixed(1) : 'n/a'}, fallback=clean_game`,
        promotedEntryId: null,
      });
    }
  }

  const personaMoments: PersonaMemoryItem[] = [];
  const finalLabel = formatFinalResultLabel(game);
  const createdAt = game.updatedAt || new Date().toISOString();

  if (turningPoints[0]) {
    const tp = turningPoints[0];
    const aiBanter = eligibleBanter.find((b) => b.turnNumber === tp.turnNumber && b.speakerRole === 'ai');
    personaMoments.push({
      memoryId: `mem_${game.gameId}_tp_${tp.moveNumber}`,
      sourceGameId: game.gameId,
      moveNumber: tp.moveNumber,
      kind: 'turning_point',
      factVsFiction: 'grounded_event',
      summary: `In the ${game.rules.boardSize}x${game.rules.boardSize} match with ${personaDisplayName}${finalLabel ? ` (${finalLabel})` : ''}, move ${tp.moveNumber} (${tp.coord}) became a pivotal moment (${tp.tacticalSummary}).`,
      ...(aiBanter ? { personaQuote: aiBanter.message.slice(0, 220) } : {}),
      createdAt,
    });
  }

  const playerAsk = eligibleBanter.find((b) => b.speakerRole === 'player' && b.message.trim().length >= 8);
  if (playerAsk) {
    const reply = eligibleBanter.find(
      (b) => b.turnId === playerAsk.turnId && b.speakerRole === 'ai',
    );
    personaMoments.push({
      memoryId: `mem_${game.gameId}_q_${playerAsk.turnNumber}`,
      sourceGameId: game.gameId,
      moveNumber: playerAsk.turnNumber > 0 ? playerAsk.turnNumber : null,
      kind: 'question',
      factVsFiction: 'grounded_event',
      summary: `Player asked ${personaDisplayName}: "${playerAsk.message.slice(0, 120)}"`,
      playerQuote: playerAsk.message.slice(0, 180),
      ...(reply ? { personaQuote: reply.message.slice(0, 200) } : {}),
      createdAt,
    });
  }

  if (strongMoments[0] && personaMoments.length < 3) {
    const sm = strongMoments[0];
    personaMoments.push({
      memoryId: `mem_${game.gameId}_good_${sm.moveNumber}`,
      sourceGameId: game.gameId,
      moveNumber: sm.moveNumber,
      kind: 'milestone',
      factVsFiction: 'grounded_event',
      summary: `${personaDisplayName} noted a sharp ${sm.moveQuality ?? 'good'} decision at move ${sm.moveNumber} (${sm.coord}).`,
      createdAt,
    });
  }

  const conceptObservations: GameConceptObservation[] = Array.from(conceptStats.entries()).map(
    ([conceptId, stats]) => ({
      conceptId,
      observations: stats.observations,
      soundCount: stats.soundCount,
      slipCount: stats.slipCount,
      unassistedObservations: stats.unassistedObservations,
      unassistedSoundCount: stats.unassistedSoundCount,
      assistedObservations: stats.assistedObservations,
      assistedSoundCount: stats.assistedSoundCount,
      evaluatedObservations: stats.evaluatedObservations,
      unassistedEvaluatedObservations: stats.unassistedEvaluatedObservations,
      assistedEvaluatedObservations: stats.assistedEvaluatedObservations,
      exampleMoveNumbers: stats.exampleMoveNumbers,
    }),
  );

  const avgLossAssisted = assistedLossCount > 0 ? Number((assistedLossSum / assistedLossCount).toFixed(2)) : null;
  const avgLossUnassisted = unassistedLossCount > 0 ? Number((unassistedLossSum / unassistedLossCount).toFixed(2)) : null;

  const recommendationMetrics: GameRecommendationMetrics = {
    totalTurns: game.turns.length,
    evaluatedTurns,
    assistedTurns,
    unassistedTurns,
    unknownTurns,
    explicitAcceptedTurns,
    independentSoundTurns,
    assistedMeasuredTurns: assistedLossCount,
    unassistedMeasuredTurns: unassistedLossCount,
    avgScoreLossAssisted: avgLossAssisted,
    avgScoreLossUnassisted: avgLossUnassisted,
  };

  const summaryParts = [
    `${game.rules.boardSize}x${game.rules.boardSize} ${game.rules.rulesetPreset ?? 'chinese'} match (${game.moves.length} moves${finalLabel ? `, ${finalLabel}` : ''}).`,
    `Turns: ${unassistedTurns} unassisted, ${assistedTurns} assisted, ${unknownTurns} unknown telemetry.`,
  ];
  if (turningPoints[0]) {
    summaryParts.push(
      `Primary turning point: Move ${turningPoints[0].moveNumber} (${turningPoints[0].coord}, loss ${turningPoints[0].scoreLoss?.toFixed(1) ?? 'n/a'}).`,
    );
  }
  if (strongMoments[0]) {
    summaryParts.push(
      `Strongest decision: Move ${strongMoments[0].moveNumber} (${strongMoments[0].coord}).`,
    );
  }

  return {
    gameId: game.gameId,
    gameRevision: game.gameRevision,
    boardSize: game.rules.boardSize,
    rulesetPreset: game.rules.rulesetPreset ?? 'chinese',
    personaId: game.settings.personaId,
    humanSLProfile: game.settings.humanSLProfile,
    theme,
    spoilerEligible: spoilersAllowed,
    terminalReason: game.terminalReason ?? (game.phase === 'finished' ? 'scored' : game.phase),
    finalResultLabel: finalLabel,
    recommendationMetrics,
    turnEvidences,
    turningPoints,
    strongMoments,
    conceptObservations,
    journalCandidates,
    personaMoments,
    deterministicSummary: summaryParts.join(' '),
  };
}
