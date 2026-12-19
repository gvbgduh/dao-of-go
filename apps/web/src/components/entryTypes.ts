import type {
  AiProviderConfig,
  BoardSize,
  CoachingFrequency,
  EngineMode,
  GameListSummary,
  HumanSLProfile,
  OpponentMode,
  ProceduralPersona,
  ProvidersListResponse,
  PublicRosterSummary,
  RemarkStyle,
  RulesetPreset,
  StoneColor,
  ThemeMode,
} from '@dao-of-go/shared';

export type AppearanceTheme = 'azure-dark' | 'azure-light';

export type EntryTab = 'flow1' | 'flow2' | 'flow3' | 'local2p';

export type BackdropId =
  | 'starry-void'
  | 'dark-void'
  | 'nine-serenities'
  | 'jade-pavilion'
  | 'obsidian-zen';

export interface SavedGamesLedgerProps {
  readonly games: readonly GameListSummary[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly roster: PublicRosterSummary | null;
  readonly themeMode: ThemeMode;
  readonly onRefresh: () => void;
  readonly onContinueGame: (gameId: string) => void;
  readonly onReviewGame: (gameId: string) => void;
  readonly onOpenInsights?: (gameId: string) => void;
  readonly onDeleteGame?: (gameId: string) => Promise<void> | void;
}

interface MatchSetupProps {
  readonly roster: PublicRosterSummary | null;
  readonly providersInfo: ProvidersListResponse | null;
  readonly probingProviders: boolean;
  readonly onProbeProviders: () => void;
  readonly themeMode: ThemeMode;
  readonly spoilersEnabled: boolean;
  readonly onThemeModeChange: (theme: ThemeMode) => void;
  readonly onSpoilersEnabledChange: (enabled: boolean) => void;
  readonly onClose?: () => void;
  readonly creating: boolean;
  readonly onCreateGame: (options: {
    readonly boardSize: BoardSize;
    readonly rulesetPreset?: RulesetPreset;
    readonly opponentMode?: OpponentMode;
    readonly proceduralPersona?: ProceduralPersona | null;
    readonly komi: number;
    readonly handicap: number;
    readonly playerColor?: StoneColor;
    readonly personaId: string;
    readonly humanSLProfile: HumanSLProfile;
    readonly explicitRankOverride: HumanSLProfile | null;
    readonly engineMode: EngineMode;
    readonly coachingFrequency: CoachingFrequency;
    readonly remarkStyle?: RemarkStyle;
    readonly recommendationCount?: number;
    readonly aiConfig: AiProviderConfig;
  }) => void;
}

export interface Flow2TutorSetupProps extends MatchSetupProps {
  readonly defaultBoardSize: BoardSize;
}

export interface Flow3DuelSetupProps extends MatchSetupProps {
  readonly defaultBoardSize?: BoardSize;
  readonly selectedBackdrop: BackdropId;
  readonly onBackdropChange: (backdrop: BackdropId) => void;
}

export interface LocalHumanSetupProps extends MatchSetupProps {
  readonly defaultBoardSize?: BoardSize;
  readonly selectedBackdrop: BackdropId;
  readonly onBackdropChange: (backdrop: BackdropId) => void;
}
