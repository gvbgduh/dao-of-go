import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type {
  BanterEntry,
  GamePhase,
  RevisionCheckpoint,
  StoredGame,
  TurnRecord,
  UndoneBranchRecord,
  UndoneMoveSummary,
  UndoneTurnSummary,
} from '@dao-of-go/shared';
import { GoGameSession } from '@dao-of-go/go-core';
import { exportGameToSgf } from '@dao-of-go/go-core/sgf';
import {
  type AppendAskBanterInput,
  type AppendAskBanterResult,
  type CommitEngineTurnInput,
  type CompleteTurnNarrationInput,
  type CompleteTurnNarrationResult,
  type CreateGameInput,
  type CreateOrResumeTurnInput,
  type CreateOrResumeTurnResult,
  type GameListSummary,
  GameNotFoundError,
  type GameRepository,
  IdempotencyMismatchError,
  InvalidGameIdError,
  InvalidTurnStateError,
  RevisionConflictError,
  SupersededAttemptError,
  type UndoToMoveCountInput,
  type UndoToRevisionInput,
  type UpdateScoringInput,
  type UpdateSettingsInput,
} from './types.js';

const VALID_GAME_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const REPO_TMP_PREFIX = '.dao-go-repo.';

export function assertValidGameId(gameId: string): void {
  if (!VALID_GAME_ID_PATTERN.test(gameId)) {
    throw new InvalidGameIdError(gameId);
  }
}

export interface RepositoryFsHooks {
  readonly rename?: (oldPath: string, newPath: string) => Promise<void>;
  readonly syncDir?: (dirPath: string) => Promise<void>;
}

async function defaultFsyncDirectory(dirPath: string): Promise<void> {
  const dirFh = await fs.open(dirPath, 'r');
  try {
    await dirFh.sync();
  } finally {
    await dirFh.close();
  }
}

function appendCheckpoint(
  existing: readonly RevisionCheckpoint[],
  gameRevision: number,
  moveCount: number,
  phase: GamePhase,
): readonly RevisionCheckpoint[] {
  return [...existing, { gameRevision, moveCount, phase }];
}

/** Shared game mutations. Backends hold the lock or transaction across the entire callback. */
export abstract class GameRepositoryBase implements GameRepository {
  abstract init(): Promise<void>;
  protected abstract withGameLock<T>(gameId: string, fn: () => Promise<T>): Promise<T>;
  protected abstract readGameUnsafe(gameId: string): Promise<StoredGame>;
  protected abstract writeGameUnsafe(game: StoredGame): Promise<void>;
  protected abstract deleteGameUnsafe(gameId: string): Promise<void>;
  protected abstract gameExistsUnsafe(gameId: string): Promise<boolean>;
  protected abstract listGameIds(): Promise<readonly string[]>;

  async deleteGame(gameId: string): Promise<void> {
    await this.withGameLock(gameId, async () => {
      await this.deleteGameUnsafe(gameId);
    });
  }

  async createGame(input: CreateGameInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      if (await this.gameExistsUnsafe(input.gameId)) {
        throw new Error(`Game "${input.gameId}" already exists`);
      }

      const now = new Date().toISOString();
      const initialMoves = input.initialMoves ? [...input.initialMoves] : [];
      const initialBanterHistory = input.initialBanterHistory ? [...input.initialBanterHistory] : [];
      const game: StoredGame = {
        schemaVersion: 1,
        gameId: input.gameId,
        gameRevision: 1,
        phase: 'playing',
        rules: input.rules,
        moves: initialMoves,
        settings: input.settings,
        turns: [],
        banterHistory: initialBanterHistory,
        deadStoneVertices: [],
        finalScore: null,
        revisionCheckpoints: [{ gameRevision: 1, moveCount: initialMoves.length, phase: 'playing' }],
        latestEventId: 0,
        createdAt: now,
        updatedAt: now,
      };
      await this.writeGameUnsafe(game);
      return structuredClone(game);
    });
  }

  async loadGame(gameId: string): Promise<StoredGame> {
    return this.withGameLock(gameId, async () => {
      const game = await this.readGameUnsafe(gameId);
      return structuredClone(game);
    });
  }

  async listGames(): Promise<readonly GameListSummary[]> {
    const summaries: GameListSummary[] = [];
    for (const gameId of await this.listGameIds()) {
      try {
        const g = await this.loadGame(gameId);
        const playerColor = g.settings.playerColor ?? g.turns[0]?.playerColor ?? 'B';
        const winner = g.finalScore?.winner ?? null;
        const margin = g.finalScore?.margin ?? null;
        const status: GameListSummary['status'] =
          g.phase === 'playing'
            ? 'playing'
            : g.phase === 'scoring'
              ? 'scoring'
              : winner === playerColor
                ? 'won'
                : winner === 'Draw' || winner === null
                  ? 'draw'
                  : 'lost';
        const resultLabel =
          g.finalScore === null
            ? null
            : g.finalScore.winner === 'Draw'
              ? 'Draw'
              : `${g.finalScore.winner}+${g.finalScore.margin}`;

        const lastRealAi = [...g.banterHistory]
          .reverse()
          .find((b) => b.speakerRole === 'ai' && !b.fallbackUsed && b.model);
        const lastAnyAi = [...g.banterHistory]
          .reverse()
          .find((b) => b.speakerRole === 'ai' && b.model);
        summaries.push({
          gameId: g.gameId,
          gameRevision: g.gameRevision,
          phase: g.phase,
          status,
          flow: g.settings.flow,
          ...(g.settings.opponentMode ? { opponentMode: g.settings.opponentMode } : {}),
          theme: g.settings.theme,
          humanSLProfile: g.settings.humanSLProfile,
          engineMode: g.settings.engineMode,
          boardSize: g.rules.boardSize,
          moveCount: g.moves.length,
          personaId: g.settings.personaId,
          winner,
          margin,
          resultLabel,
          aiProviderId: g.settings.aiConfig.providerId || lastRealAi?.providerId,
          aiModel: g.settings.aiConfig.model ?? lastRealAi?.model ?? lastAnyAi?.model ?? null,
          aiThinkingLevel: g.settings.aiConfig.thinkingLevel ?? null,
          createdAt: g.createdAt,
          updatedAt: g.updatedAt,
        });
      } catch {
        // Ignore unreadable/corrupt file entries during directory summary listing.
      }
    }
    summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return summaries;
  }

  async saveGame(game: StoredGame, expectedGameRevision: number): Promise<StoredGame> {
    return this.withGameLock(game.gameId, async () => {
      const current = await this.readGameUnsafe(game.gameId);
      if (current.gameRevision !== expectedGameRevision) {
        throw new RevisionConflictError(expectedGameRevision, current.gameRevision);
      }
      const nextRevision = current.gameRevision + 1;
      const next: StoredGame = {
        ...game,
        gameId: current.gameId,
        gameRevision: nextRevision,
        latestEventId: Math.max(game.latestEventId, current.latestEventId),
        revisionCheckpoints: appendCheckpoint(
          current.revisionCheckpoints,
          nextRevision,
          game.moves.length,
          game.phase,
        ),
        updatedAt: new Date().toISOString(),
      };
      await this.writeGameUnsafe(next);
      return structuredClone(next);
    });
  }

  async createOrResumeTurn(input: CreateOrResumeTurnInput): Promise<CreateOrResumeTurnResult> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      const existingIdx = game.turns.findIndex((t) => t.requestId === input.requestId);
      if (existingIdx >= 0) {
        const existing = game.turns[existingIdx]!;
        const samePayload =
          existing.playerColor === input.playerColor &&
          existing.playerMoveGtp === input.playerMove.gtpCoord &&
          existing.playerMoveSgf === input.playerMove.sgfCoord &&
          existing.playerCapturedCount === input.playerMove.capturedCount &&
          existing.playerMessage === input.playerMessage &&
          (input.recommendationTelemetry === undefined ||
            existing.recommendationTelemetry === undefined ||
            isDeepStrictEqual(existing.recommendationTelemetry, input.recommendationTelemetry));
        if (!samePayload) {
          throw new IdempotencyMismatchError(input.requestId);
        }
        if (
          input.expectedGameRevision !== existing.preTurnGameRevision &&
          input.expectedGameRevision !== game.gameRevision
        ) {
          throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
        }

        // If still in engine_pending and caller supplies a new attemptId, fence prior attempt by updating attemptId!
        if (existing.phase === 'engine_pending' && existing.attemptId !== input.attemptId) {
          const updatedTurn: TurnRecord = {
            ...existing,
            attemptId: input.attemptId,
            updatedAt: new Date().toISOString(),
          };
          const nextTurns = game.turns.slice();
          nextTurns[existingIdx] = updatedTurn;
          const updatedGame: StoredGame = {
            ...game,
            turns: nextTurns,
            updatedAt: updatedTurn.updatedAt,
          };
          await this.writeGameUnsafe(updatedGame);
          return {
            game: structuredClone(updatedGame),
            turn: structuredClone(updatedTurn),
            idempotentHit: true,
          };
        }

        return {
          game: structuredClone(game),
          turn: structuredClone(existing),
          idempotentHit: true,
        };
      }

      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      if (game.phase !== 'playing') {
        throw new InvalidTurnStateError(`Cannot start turn while game phase is "${game.phase}"`);
      }
      const activePending = game.turns.find(
        (t) => t.phase === 'engine_pending' || t.phase === 'narration_pending',
      );
      if (activePending) {
        throw new InvalidTurnStateError(
          `Turn ${activePending.turnId} is still in "${activePending.phase}"`,
        );
      }

      const now = new Date().toISOString();
      const nextRevision = game.gameRevision + 1;
      const nextMoves = [...game.moves, input.playerMove];
      const turn: TurnRecord = {
        turnId: `turn_${crypto.randomUUID()}`,
        turnNumber: game.turns.length + 1,
        requestId: input.requestId,
        attemptId: input.attemptId,
        preTurnGameRevision: game.gameRevision,
        gameRevision: nextRevision,
        phase: 'engine_pending',
        playerColor: input.playerColor,
        playerMoveNumber: input.playerMove.moveNumber,
        playerMoveGtp: input.playerMove.gtpCoord,
        playerMoveSgf: input.playerMove.sgfCoord,
        playerCapturedCount: input.playerMove.capturedCount,
        playerMessage: input.playerMessage,
        playerAssessment: null,
        ...(input.recommendationTelemetry !== undefined
          ? { recommendationTelemetry: input.recommendationTelemetry }
          : {}),
        aiColor: null,
        aiMoveNumber: null,
        aiMoveGtp: null,
        aiMoveSgf: null,
        aiCapturedCount: 0,
        aiAssessment: null,
        candidateShortlist: [],
        selectedCandidateId: null,
        aiMessage: null,
        aiMood: null,
        aiCoaching: null,
        createdAt: now,
        updatedAt: now,
      };

      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        phase: input.nextPhaseAfterPlayer,
        moves: nextMoves,
        turns: [...game.turns, turn],
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          nextMoves.length,
          input.nextPhaseAfterPlayer,
        ),
        updatedAt: now,
      };
      await this.writeGameUnsafe(updated);
      return {
        game: structuredClone(updated),
        turn: structuredClone(turn),
        idempotentHit: false,
      };
    });
  }

  async commitEngineTurnResult(input: CommitEngineTurnInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      const turnIdx = game.turns.findIndex((t) => t.turnId === input.turnId);
      if (turnIdx < 0) {
        throw new InvalidTurnStateError(`Turn "${input.turnId}" not found`);
      }
      const turn = game.turns[turnIdx]!;

      if (turn.attemptId !== input.attemptId) {
        throw new SupersededAttemptError(turn.attemptId, input.attemptId);
      }

      if (turn.phase === 'narration_pending' || turn.phase === 'complete') {
        return structuredClone(game);
      }
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      if (turn.phase !== 'engine_pending') {
        throw new InvalidTurnStateError(
          `Expected turn "${turn.turnId}" in engine_pending, got "${turn.phase}"`,
        );
      }

      const now = new Date().toISOString();
      const nextRevision = game.gameRevision + 1;
      const updatedTurn: TurnRecord = {
        ...turn,
        gameRevision: nextRevision,
        phase: 'narration_pending',
        playerAssessment: input.playerAssessment,
        aiColor: input.aiColor,
        aiMoveNumber: input.aiMove ? input.aiMove.moveNumber : null,
        aiMoveGtp: input.aiMove?.gtpCoord ?? null,
        aiMoveSgf: input.aiMove?.sgfCoord ?? null,
        aiCapturedCount: input.aiMove?.capturedCount ?? 0,
        aiAssessment: input.aiAssessment,
        ...(input.recommendedNextMoves ? { recommendedNextMoves: input.recommendedNextMoves } : {}),
        ...(input.candidateSelectionTelemetry ? { candidateSelectionTelemetry: input.candidateSelectionTelemetry } : {}),
        candidateShortlist: input.candidateShortlist,
        updatedAt: now,
      };

      const nextTurns = game.turns.slice();
      nextTurns[turnIdx] = updatedTurn;
      const nextMoves = input.aiMove ? [...game.moves, input.aiMove] : game.moves;

      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        phase: input.nextPhaseAfterAi,
        moves: nextMoves,
        turns: nextTurns,
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          nextMoves.length,
          input.nextPhaseAfterAi,
        ),
        updatedAt: now,
      };
      await this.writeGameUnsafe(updated);
      return structuredClone(updated);
    });
  }

  async completeTurnNarration(input: CompleteTurnNarrationInput): Promise<CompleteTurnNarrationResult> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      const turnIdx = game.turns.findIndex((t) => t.turnId === input.turnId);
      if (turnIdx < 0) {
        throw new InvalidTurnStateError(`Turn "${input.turnId}" not found`);
      }
      const turn = game.turns[turnIdx]!;

      if (turn.attemptId !== input.attemptId) {
        throw new SupersededAttemptError(turn.attemptId, input.attemptId);
      }

      if (turn.phase === 'complete') {
        return {
          game: structuredClone(game),
          committed: false,
        };
      }
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      if (turn.phase !== 'narration_pending') {
        throw new InvalidTurnStateError(
          `Expected turn "${turn.turnId}" in narration_pending, got "${turn.phase}"`,
        );
      }

      const now = new Date().toISOString();
      const nextRevision = game.gameRevision + 1;
      const updatedTurn: TurnRecord = {
        ...turn,
        gameRevision: nextRevision,
        phase: 'complete',
        selectedCandidateId: input.selectedCandidateId,
        aiMessage: input.aiMessage,
        aiMood: input.aiMood,
        aiCoaching: input.aiCoaching,
        ...(input.fallbackUsed !== undefined ? { fallbackUsed: input.fallbackUsed } : {}),
        ...(input.fallbackReason !== undefined ? { fallbackReason: input.fallbackReason } : {}),
        updatedAt: now,
      };

      const nextTurns = game.turns.slice();
      nextTurns[turnIdx] = updatedTurn;

      const entryTheme = input.theme ?? game.settings.theme;
      const entryPersonaId = input.personaId ?? game.settings.personaId;

      const newBanter: BanterEntry[] = [];
      if (turn.playerMessage) {
        newBanter.push({
          entryId: `banter_${crypto.randomUUID()}`,
          turnNumber: turn.turnNumber,
          turnId: turn.turnId,
          gameRevision: nextRevision,
          speakerRole: 'player',
          speakerName: input.playerSpeakerName,
          message: turn.playerMessage,
          theme: entryTheme,
          personaId: entryPersonaId,
          containsReminiscenceLore: input.playerContainsReminiscenceLore ?? false,
          createdAt: now,
        });
      }
      if (input.aiMessage !== null && input.aiMessage.trim().length > 0) {
        newBanter.push({
          entryId: `banter_${crypto.randomUUID()}`,
          turnNumber: turn.turnNumber,
          turnId: turn.turnId,
          gameRevision: nextRevision,
          speakerRole: 'ai',
          speakerName: input.speakerName,
          message: input.aiMessage,
          ...(input.aiMood ? { mood: input.aiMood } : {}),
          coaching: input.aiCoaching,
          theme: entryTheme,
          personaId: entryPersonaId,
          containsReminiscenceLore: input.containsReminiscenceLore,
          providerId: input.providerId,
          model: input.model,
          ...(input.fallbackUsed !== undefined ? { fallbackUsed: input.fallbackUsed } : {}),
          ...(input.fallbackReason !== undefined ? { fallbackReason: input.fallbackReason } : {}),
          createdAt: now,
        });
      }

      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        turns: nextTurns,
        banterHistory: [...game.banterHistory, ...newBanter],
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          game.moves.length,
          game.phase,
        ),
        updatedAt: now,
      };
      await this.writeGameUnsafe(updated);
      return {
        game: structuredClone(updated),
        committed: true,
      };
    });
  }

  async appendAskBanter(input: AppendAskBanterInput): Promise<AppendAskBanterResult> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      const askTurnId = `ask_${input.requestId}`;
      const existingPlayerEntry = game.banterHistory.find(
        (b) => b.turnId === askTurnId && b.speakerRole === 'player',
      );
      if (existingPlayerEntry) {
        if (existingPlayerEntry.message !== input.playerQuestion) {
          throw new IdempotencyMismatchError(input.requestId);
        }
        return { game: structuredClone(game), committed: false };
      }
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }

      const now = new Date().toISOString();
      const nextRevision = game.gameRevision + 1;
      const turnNumber = game.turns.length;
      const entryTheme = input.theme ?? game.settings.theme;
      const entryPersonaId = input.personaId ?? game.settings.personaId;
      const playerContainsLore =
        input.playerContainsReminiscenceLore ?? input.containsReminiscenceLore;

      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        banterHistory: [
          ...game.banterHistory,
          {
            entryId: `banter_${crypto.randomUUID()}`,
            turnNumber,
            turnId: askTurnId,
            gameRevision: nextRevision,
            speakerRole: 'player',
            speakerName: input.playerSpeakerName,
            message: input.playerQuestion,
            theme: entryTheme,
            personaId: entryPersonaId,
            containsReminiscenceLore: playerContainsLore,
            createdAt: now,
          },
          {
            entryId: `banter_${crypto.randomUUID()}`,
            turnNumber,
            turnId: askTurnId,
            gameRevision: nextRevision,
            speakerRole: 'ai',
            speakerName: input.aiSpeakerName,
            message: input.aiMessage,
            mood: input.aiMood,
            coaching: input.aiCoaching,
            theme: entryTheme,
            personaId: entryPersonaId,
            containsReminiscenceLore: input.containsReminiscenceLore,
            providerId: input.providerId,
            model: input.model,
            ...(input.fallbackUsed !== undefined ? { fallbackUsed: input.fallbackUsed } : {}),
            ...(input.fallbackReason !== undefined ? { fallbackReason: input.fallbackReason } : {}),
            createdAt: now,
          },
        ],
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          game.moves.length,
          game.phase,
        ),
        updatedAt: now,
      };
      await this.writeGameUnsafe(updated);
      return { game: structuredClone(updated), committed: true };
    });
  }

  private buildUndoState(
    game: StoredGame,
    targetMoveCount: number,
    targetPhase: GamePhase,
    maxKeptRevision: number | null,
  ): StoredGame {
    const keptMoves = game.moves.slice(0, targetMoveCount);
    const replayed = GoGameSession.replayFromPrefix(game.rules, keptMoves, {
      targetPhase,
    });

    const isHumanLocal = game.settings.opponentMode === 'human_local';

    // Preserve exact move-to-turn ownership even under partial takebacks (AI undone, player move kept).
    const keptTurns: TurnRecord[] = [];
    for (const turn of game.turns) {
      if (turn.playerMoveNumber > targetMoveCount) {
        break;
      }
      if (isHumanLocal || (turn.aiMoveNumber !== null && turn.aiMoveNumber <= targetMoveCount)) {
        keptTurns.push(turn);
      } else {
        // Player move retained while AI move was undone: strip AI move, recommendations, selection telemetry & narration cleanly.
        const {
          candidateSelectionTelemetry: _droppedSel,
          recommendedNextMoves: _droppedRecs,
          ...keptTurnRest
        } = turn;
        keptTurns.push({
          ...keptTurnRest,
          aiColor: null,
          aiMoveNumber: null,
          aiMoveGtp: null,
          aiMoveSgf: null,
          aiCapturedCount: 0,
          aiAssessment: null,
          candidateShortlist: [],
          selectedCandidateId: null,
          aiMessage: null,
          aiMood: null,
          aiCoaching: null,
          phase: 'complete',
          updatedAt: new Date().toISOString(),
        });
      }
    }

    const keptTurnIds = new Set(keptTurns.map((t) => t.turnId));
    const keptBanter = game.banterHistory.filter((b) => {
      if (maxKeptRevision !== null && b.gameRevision > maxKeptRevision) {
        return false;
      }
      if (b.turnId === 'opening_ai_move') {
        return targetMoveCount >= 1;
      }
      if (b.turnId.startsWith('ask_')) {
        if (b.turnNumber > keptTurns.length) return false;
        if (!isHumanLocal && b.turnNumber === keptTurns.length && keptTurns.length > 0) {
          const lastKeptTurn = keptTurns[keptTurns.length - 1]!;
          if (lastKeptTurn.aiMoveNumber === null && b.gameRevision > lastKeptTurn.gameRevision) {
            return false;
          }
        }
        return true;
      }
      const parentTurn = keptTurns.find((t) => t.turnId === b.turnId);
      if (!parentTurn || !keptTurnIds.has(b.turnId)) return false;
      // If AI move of a partial turn was undone, only keep player message banter.
      if (!isHumanLocal && parentTurn.aiMoveNumber === null && b.speakerRole === 'ai') return false;
      return true;
    });

    const now = new Date().toISOString();
    const nextRevision = game.gameRevision + 1;
    const nextPhase = replayed.getPhase();

    const removedMoves: UndoneMoveSummary[] = game.moves.slice(targetMoveCount).map((m) => ({
      moveNumber: m.moveNumber,
      color: m.color,
      gtpCoord: m.gtpCoord,
      capturedCount: m.capturedCount,
    }));
    const keptBanterIds = new Set(keptBanter.map((b) => b.entryId));
    const removedBanter = game.banterHistory.filter((b) => !keptBanterIds.has(b.entryId));
    const undoneTurns: UndoneTurnSummary[] = [];
    for (const turn of game.turns) {
      const playerUndone = turn.playerMoveNumber > targetMoveCount;
      const aiUndone = !isHumanLocal && turn.aiMoveNumber !== null && turn.aiMoveNumber > targetMoveCount;
      if (!playerUndone && !aiUndone) continue;
      undoneTurns.push({
        turnId: turn.turnId,
        turnNumber: turn.turnNumber,
        playerColor: turn.playerColor,
        playerMoveNumber: turn.playerMoveNumber,
        playerMoveGtp: turn.playerMoveGtp,
        playerMessage: turn.playerMessage,
        playerMoveQuality: turn.playerAssessment?.moveQuality ?? null,
        playerScoreLoss: turn.playerAssessment?.scoreLoss ?? null,
        playerTacticalSummary: turn.playerAssessment?.tacticalFacts.summary ?? null,
        aiColor: turn.aiColor,
        aiMoveNumber: turn.aiMoveNumber,
        aiMoveGtp: turn.aiMoveGtp,
        aiTacticalSummary: turn.aiAssessment?.tacticalFacts.summary ?? null,
        selectedCandidateId: turn.selectedCandidateId,
        pickedNonDefault: turn.candidateSelectionTelemetry?.pickedNonDefault ?? false,
        ...(turn.candidateSelectionTelemetry
          ? { candidateSelectionTelemetry: turn.candidateSelectionTelemetry }
          : {}),
        ...(turn.recommendationTelemetry
          ? { recommendationTelemetry: turn.recommendationTelemetry }
          : {}),
      });
    }
    const existingBranches = game.undoneBranches ?? [];
    const nextUndoneBranches: UndoneBranchRecord[] =
      removedMoves.length > 0 || removedBanter.length > 0 || undoneTurns.length > 0
        ? [
            ...existingBranches,
            {
              undoId: `undo_${crypto.randomUUID()}`,
              undoneAt: now,
              fromRevision: game.gameRevision,
              toRevision: nextRevision,
              fromMoveCount: game.moves.length,
              toMoveCount: targetMoveCount,
              undoneMoves: removedMoves,
              undoneTurns,
              undoneBanter: removedBanter,
            },
          ]
        : [...existingBranches];

    return {
      ...game,
      gameRevision: nextRevision,
      phase: nextPhase,
      moves: replayed.getMoves(),
      turns: keptTurns,
      banterHistory: keptBanter,
      ...(nextUndoneBranches.length > 0 ? { undoneBranches: nextUndoneBranches } : {}),
      deadStoneVertices: [],
      finalScore: null,
      revisionCheckpoints: appendCheckpoint(
        game.revisionCheckpoints,
        nextRevision,
        keptMoves.length,
        nextPhase,
      ),
      updatedAt: now,
    };
  }

  async undoToMoveCount(input: UndoToMoveCountInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      if (
        !Number.isInteger(input.targetMoveCount) ||
        input.targetMoveCount < 0 ||
        input.targetMoveCount > game.moves.length
      ) {
        throw new InvalidTurnStateError(
          `Cannot undo to moveCount ${input.targetMoveCount} out of ${game.moves.length}`,
        );
      }
      const updated = this.buildUndoState(game, input.targetMoveCount, 'playing', null);
      await this.writeGameUnsafe(updated);
      return structuredClone(updated);
    });
  }

  async undoToRevision(input: UndoToRevisionInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      const checkpoint = game.revisionCheckpoints.find(
        (cp) => cp.gameRevision === input.targetRevision,
      );
      if (!checkpoint || checkpoint.moveCount > game.moves.length) {
        throw new InvalidTurnStateError(
          `Target revision ${input.targetRevision} is not a reachable ancestor in "${input.gameId}"`,
        );
      }
      const updated = this.buildUndoState(
        game,
        checkpoint.moveCount,
        checkpoint.phase === 'finished' ? 'scoring' : checkpoint.phase,
        input.targetRevision,
      );
      await this.writeGameUnsafe(updated);
      return structuredClone(updated);
    });
  }

  async updateSettings(input: UpdateSettingsInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }
      const nextRevision = game.gameRevision + 1;
      let turns = game.turns;
      if (input.latestTurnRecommendedNextMoves !== undefined && game.turns.length > 0) {
        const lastIdx = game.turns.length - 1;
        const lastTurn = game.turns[lastIdx]!;
        if (lastTurn.phase === 'complete' || lastTurn.phase === 'narration_pending') {
          let nextLast: TurnRecord;
          if (input.latestTurnRecommendedNextMoves === null) {
            const { recommendedNextMoves: _removed, ...rest } = lastTurn;
            nextLast = rest;
          } else {
            nextLast = {
              ...lastTurn,
              recommendedNextMoves: input.latestTurnRecommendedNextMoves,
            };
          }
          const nextTurns = game.turns.slice();
          nextTurns[lastIdx] = nextLast;
          turns = nextTurns;
        }
      }
      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        rules: input.rules ?? game.rules,
        settings: { ...game.settings, ...input.patch },
        turns,
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          game.moves.length,
          game.phase,
        ),
        updatedAt: new Date().toISOString(),
      };
      await this.writeGameUnsafe(updated);
      return structuredClone(updated);
    });
  }

  async updateScoring(input: UpdateScoringInput): Promise<StoredGame> {
    return this.withGameLock(input.gameId, async () => {
      const game = await this.readGameUnsafe(input.gameId);
      if (game.gameRevision !== input.expectedGameRevision) {
        throw new RevisionConflictError(input.expectedGameRevision, game.gameRevision);
      }

      const now = new Date().toISOString();
      const nextRevision = game.gameRevision + 1;

      if (input.action === 'set_dead_stones') {
        if (game.phase !== 'scoring') {
          throw new InvalidTurnStateError(`Cannot update dead stones in phase "${game.phase}"`);
        }
        const updated: StoredGame = {
          ...game,
          gameRevision: nextRevision,
          deadStoneVertices: input.deadStoneVertices ?? [],
          revisionCheckpoints: appendCheckpoint(
            game.revisionCheckpoints,
            nextRevision,
            game.moves.length,
            game.phase,
          ),
          updatedAt: now,
        };
        await this.writeGameUnsafe(updated);
        return structuredClone(updated);
      }

      if (input.action === 'dispute') {
        if (game.phase !== 'scoring') {
          throw new InvalidTurnStateError(`Cannot dispute scoring in phase "${game.phase}"`);
        }
        const session = GoGameSession.replayFromPrefix(game.rules, game.moves, {
          targetPhase: game.phase,
        });
        session.disputeScoring();
        const nextPhase = session.getPhase();
        const updated: StoredGame = {
          ...game,
          gameRevision: nextRevision,
          phase: nextPhase,
          deadStoneVertices: [],
          finalScore: null,
          revisionCheckpoints: appendCheckpoint(
            game.revisionCheckpoints,
            nextRevision,
            game.moves.length,
            nextPhase,
          ),
          updatedAt: now,
        };
        await this.writeGameUnsafe(updated);
        return structuredClone(updated);
      }

      if (game.phase !== 'scoring') {
        throw new InvalidTurnStateError(`Cannot finalize scoring in phase "${game.phase}"`);
      }
      const updated: StoredGame = {
        ...game,
        gameRevision: nextRevision,
        phase: 'finished',
        deadStoneVertices: input.deadStoneVertices ?? game.deadStoneVertices,
        finalScore: input.finalScore ?? null,
        revisionCheckpoints: appendCheckpoint(
          game.revisionCheckpoints,
          nextRevision,
          game.moves.length,
          'finished',
        ),
        updatedAt: now,
      };
      await this.writeGameUnsafe(updated);
      return structuredClone(updated);
    });
  }

  async recordLatestEventId(gameId: string, latestEventId: number): Promise<void> {
    await this.withGameLock(gameId, async () => {
      const game = await this.readGameUnsafe(gameId);
      if (latestEventId <= game.latestEventId) return;
      const updated: StoredGame = {
        ...game,
        latestEventId,
      };
      await this.writeGameUnsafe(updated);
    });
  }

  async exportSgf(gameId: string): Promise<string> {
    const game = await this.loadGame(gameId);
    const result =
      game.finalScore && game.finalScore.winner !== 'Draw'
        ? `${game.finalScore.winner}+${game.finalScore.margin}`
        : game.finalScore?.winner === 'Draw'
          ? '0'
          : undefined;
    const isHumanLocal = game.settings.opponentMode === 'human_local';
    const humanColor = game.settings.playerColor ?? 'B';
    return exportGameToSgf({
      rules: game.rules,
      moves: game.moves,
      playerBlack: isHumanLocal ? 'Black' : humanColor === 'B' ? 'Player' : game.settings.personaId,
      playerWhite: isHumanLocal ? 'White' : humanColor === 'W' ? 'Player' : game.settings.personaId,
      result,
    });
  }
}

export class JsonFileGameRepository extends GameRepositoryBase {
  readonly dataDir: string;
  private readonly locks = new Map<string, Promise<void>>();
  private initPromise: Promise<void> | null = null;
  private initialized = false;
  private readonly renameFn: (oldPath: string, newPath: string) => Promise<void>;
  private readonly syncDirFn: (dirPath: string) => Promise<void>;

  constructor(dataDir: string, fsHooks?: RepositoryFsHooks) {
    super();
    this.dataDir = path.resolve(dataDir);
    this.renameFn = fsHooks?.rename ?? fs.rename;
    this.syncDirFn = fsHooks?.syncDir ?? defaultFsyncDirectory;
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      await fs.mkdir(this.dataDir, { recursive: true });
      await this.syncDirFn(path.dirname(this.dataDir)).catch(() => {
        // Parent directory (e.g. /tmp or repo root) may not be owned/syncable; dataDir itself MUST sync.
      });
      await this.syncDirFn(this.dataDir);

      // Clean up orphaned temporary files from prior crashed runs only once before accepting writes.
      const entries = await fs.readdir(this.dataDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && entry.name.startsWith(REPO_TMP_PREFIX) && entry.name.endsWith('.tmp')) {
          await fs.rm(path.join(this.dataDir, entry.name), { force: true });
        }
      }
      this.initialized = true;
    })();

    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  private async ensureReady(): Promise<void> {
    if (!this.initialized) {
      await this.init();
    }
  }

  private gameFilePath(gameId: string): string {
    assertValidGameId(gameId);
    return path.join(this.dataDir, `${gameId}.json`);
  }

  private async atomicWriteJson(targetPath: string, data: unknown): Promise<void> {
    const dir = path.dirname(targetPath);
    const base = path.basename(targetPath);
    const tmpPath = path.join(dir, `${REPO_TMP_PREFIX}${base}.${process.pid}.${crypto.randomUUID()}.tmp`);
    const serialized = `${JSON.stringify(data, null, 2)}\n`;

    const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL;
    let fh: fs.FileHandle | null = null;
    let renamed = false;

    try {
      fh = await fs.open(tmpPath, flags, 0o600);
      await fh.writeFile(serialized, 'utf8');
      await fh.sync();
      await fh.close();
      fh = null;
      await this.renameFn(tmpPath, targetPath);
      renamed = true;
      await this.syncDirFn(dir);
    } catch (err) {
      if (fh) {
        await fh.close().catch(() => {});
      }
      if (!renamed) {
        await fs.rm(tmpPath, { force: true }).catch(() => {});
      }
      throw err;
    }
  }

  protected async withGameLock<T>(gameId: string, fn: () => Promise<T>): Promise<T> {
    assertValidGameId(gameId);
    await this.ensureReady();
    const prev = this.locks.get(gameId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => current);
    this.locks.set(gameId, tail);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(gameId) === tail) {
        this.locks.delete(gameId);
      }
    }
  }

  protected readGameUnsafe(gameId: string): Promise<StoredGame> {
    return this.readPersistedGame(gameId);
  }

  /** Reads one atomically published game file without initializing or mutating the directory. */
  async readPersistedGame(gameId: string): Promise<StoredGame> {
    const filePath = this.gameFilePath(gameId);
    let stat;
    try {
      stat = await fs.lstat(filePath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        throw new GameNotFoundError(gameId);
      }
      throw err;
    }

    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Game file for "${gameId}" is not a regular non-symlink file`);
    }

    const fh = await fs.open(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    let raw: string;
    try {
      raw = await fh.readFile('utf8');
    } finally {
      await fh.close();
    }
    const parsed = JSON.parse(raw) as StoredGame;
    if (parsed.gameId !== gameId) {
      throw new Error(`Embedded gameId "${parsed.gameId}" does not match filename "${gameId}"`);
    }
    if ((parsed.settings?.remarkStyle as string | undefined) === 'off') {
      return {
        ...parsed,
        settings: {
          ...parsed.settings,
          coachingFrequency: 'off',
          remarkStyle: 'standard',
        },
      };
    }
    return parsed;
  }

  protected async writeGameUnsafe(game: StoredGame): Promise<void> {
    const filePath = this.gameFilePath(game.gameId);
    await this.atomicWriteJson(filePath, game);
  }

  protected async deleteGameUnsafe(gameId: string): Promise<void> {
    const filePath = this.gameFilePath(gameId);
    try {
      await fs.unlink(filePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        throw new GameNotFoundError(gameId);
      }
      throw err;
    }
    await this.syncDirFn(this.dataDir);
  }

  protected async gameExistsUnsafe(gameId: string): Promise<boolean> {
    try {
      await fs.lstat(this.gameFilePath(gameId));
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return false;
      throw err;
    }
  }

  protected async listGameIds(): Promise<readonly string[]> {
    await this.ensureReady();
    const entries = await fs.readdir(this.dataDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name.slice(0, -'.json'.length))
      .filter((id) => VALID_GAME_ID_PATTERN.test(id));
  }
}
