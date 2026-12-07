import type {
  AiMood,
  BanterEntry,
  BoardVertex,
  CandidateMove,
  ChineseAreaScoreBreakdown,
  EngineMode,
  FlowId,
  GamePhase,
  GameSettings,
  HumanSLProfile,
  PlayedMove,
  RulesConfig,
  StoneColor,
  StoredGame,
  ThemeMode,
  TurnAssessment,
  TurnRecord,
} from '@dao-of-go/shared';

export class GameNotFoundError extends Error {
  constructor(gameId: string) {
    super(`Game "${gameId}" not found`);
    this.name = 'GameNotFoundError';
  }
}

export class InvalidGameIdError extends Error {
  constructor(gameId: string) {
    super(`Invalid gameId "${gameId}"`);
    this.name = 'InvalidGameIdError';
  }
}

export class RevisionConflictError extends Error {
  readonly expectedRevision: number;
  readonly actualRevision: number;

  constructor(expectedRevision: number, actualRevision: number) {
    super(`Revision conflict: expected ${expectedRevision}, actual ${actualRevision}`);
    this.name = 'RevisionConflictError';
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

export class IdempotencyMismatchError extends Error {
  constructor(requestId: string) {
    super(`RequestId "${requestId}" reused with different payload`);
    this.name = 'IdempotencyMismatchError';
  }
}

export class SupersededAttemptError extends Error {
  readonly expectedAttemptId: string;
  readonly receivedAttemptId: string;

  constructor(expectedAttemptId: string, receivedAttemptId: string) {
    super(`Superseded attempt "${receivedAttemptId}" (active attempt is "${expectedAttemptId}")`);
    this.name = 'SupersededAttemptError';
    this.expectedAttemptId = expectedAttemptId;
    this.receivedAttemptId = receivedAttemptId;
  }
}

export class InvalidTurnStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTurnStateError';
  }
}

export interface CreateGameInput {
  readonly gameId: string;
  readonly rules: RulesConfig;
  readonly settings: GameSettings;
}

export type GameListStatus = 'playing' | 'scoring' | 'won' | 'lost' | 'draw';

export interface GameListSummary {
  readonly gameId: string;
  readonly gameRevision: number;
  readonly phase: GamePhase;
  readonly status: GameListStatus;
  readonly flow: FlowId;
  readonly theme: ThemeMode;
  readonly humanSLProfile: HumanSLProfile;
  readonly engineMode: EngineMode;
  readonly boardSize: number;
  readonly moveCount: number;
  readonly personaId: string;
  readonly winner: StoneColor | 'Draw' | null;
  readonly margin: number | null;
  readonly resultLabel: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateOrResumeTurnInput {
  readonly gameId: string;
  readonly expectedGameRevision: number;
  readonly requestId: string;
  readonly attemptId: string;
  readonly playerColor: StoneColor;
  readonly playerMove: PlayedMove;
  readonly nextPhaseAfterPlayer: GamePhase;
  readonly playerMessage: string | null;
}

export interface CreateOrResumeTurnResult {
  readonly game: StoredGame;
  readonly turn: TurnRecord;
  readonly idempotentHit: boolean;
}

export interface CommitEngineTurnInput {
  readonly gameId: string;
  readonly turnId: string;
  readonly attemptId: string;
  readonly expectedGameRevision: number;
  readonly playerAssessment: TurnAssessment | null;
  readonly aiColor: StoneColor | null;
  readonly aiMove: PlayedMove | null;
  readonly nextPhaseAfterAi: GamePhase;
  readonly aiAssessment: TurnAssessment | null;
  readonly candidateShortlist: readonly CandidateMove[];
}

export interface CompleteTurnNarrationInput {
  readonly gameId: string;
  readonly turnId: string;
  readonly attemptId: string;
  readonly expectedGameRevision: number;
  readonly selectedCandidateId: string | null;
  readonly aiMessage: string;
  readonly aiMood: AiMood;
  readonly aiCoaching: string | null;
  readonly speakerName: string;
  readonly playerSpeakerName: string;
  readonly containsReminiscenceLore: boolean;
  readonly playerContainsReminiscenceLore?: boolean;
  readonly theme?: BanterEntry['theme'];
  readonly personaId?: string;
  readonly providerId?: BanterEntry['providerId'];
  readonly model?: string | null;
}

export interface AppendAskBanterInput {
  readonly gameId: string;
  readonly expectedGameRevision: number;
  readonly requestId: string;
  readonly playerSpeakerName: string;
  readonly playerQuestion: string;
  readonly aiSpeakerName: string;
  readonly aiMessage: string;
  readonly aiMood: AiMood;
  readonly aiCoaching: string | null;
  readonly containsReminiscenceLore: boolean;
  readonly playerContainsReminiscenceLore?: boolean;
  readonly theme?: BanterEntry['theme'];
  readonly personaId?: string;
  readonly providerId?: BanterEntry['providerId'];
  readonly model?: string | null;
}

export interface UndoToMoveCountInput {
  readonly gameId: string;
  readonly expectedGameRevision: number;
  readonly targetMoveCount: number;
}

export interface UndoToRevisionInput {
  readonly gameId: string;
  readonly expectedGameRevision: number;
  readonly targetRevision: number;
}

export interface UpdateSettingsInput {
  readonly gameId: string;
  readonly expectedGameRevision: number;
  readonly patch: Partial<GameSettings>;
}

export interface UpdateScoringInput {
  readonly gameId: string;
  readonly expectedGameRevision: number;
  readonly action: 'set_dead_stones' | 'dispute' | 'finalize';
  readonly deadStoneVertices?: readonly BoardVertex[];
  readonly finalScore?: ChineseAreaScoreBreakdown | null;
}

export interface GameRepository {
  init(): Promise<void>;
  createGame(input: CreateGameInput): Promise<StoredGame>;
  loadGame(gameId: string): Promise<StoredGame>;
  listGames(): Promise<readonly GameListSummary[]>;
  saveGame(game: StoredGame, expectedGameRevision: number): Promise<StoredGame>;
  createOrResumeTurn(input: CreateOrResumeTurnInput): Promise<CreateOrResumeTurnResult>;
  commitEngineTurnResult(input: CommitEngineTurnInput): Promise<StoredGame>;
  completeTurnNarration(input: CompleteTurnNarrationInput): Promise<StoredGame>;
  appendAskBanter(input: AppendAskBanterInput): Promise<StoredGame>;
  undoToMoveCount(input: UndoToMoveCountInput): Promise<StoredGame>;
  undoToRevision(input: UndoToRevisionInput): Promise<StoredGame>;
  updateSettings(input: UpdateSettingsInput): Promise<StoredGame>;
  updateScoring(input: UpdateScoringInput): Promise<StoredGame>;
  recordLatestEventId(gameId: string, latestEventId: number): Promise<void>;
  exportSgf(gameId: string): Promise<string>;
}
