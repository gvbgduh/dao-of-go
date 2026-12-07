import type {
  AiProviderConfig,
  BoardSize,
  CoachingFrequency,
  EngineMode,
  GameListSummary,
  HumanSLProfile,
  ProvidersListResponse,
  PublicRosterSummary,
  ThemeMode,
} from '@dao-of-go/shared';

export type AppearanceTheme = 'azure-dark' | 'azure-light';

export type EntryTab = 'flow1' | 'flow2' | 'flow3';

export type BackdropId =
  | 'starry-void'
  | 'dark-void'
  | 'nine-serenities'
  | 'jade-pavilion'
  | 'obsidian-zen';

export interface Flow1PreviewPanelProps {
  readonly themeMode: ThemeMode;
  readonly onStartGuidedTraining: (options?: { readonly boardSize?: BoardSize }) => void;
}

export interface SavedGamesLedgerProps {
  readonly games: readonly GameListSummary[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly roster: PublicRosterSummary | null;
  readonly themeMode: ThemeMode;
  readonly onRefresh: () => void;
  readonly onContinueGame: (gameId: string) => void;
  readonly onReviewGame: (gameId: string) => void;
}

export interface Flow2TutorSetupProps {
  readonly roster: PublicRosterSummary | null;
  readonly providersInfo: ProvidersListResponse | null;
  readonly probingProviders: boolean;
  readonly onProbeProviders: () => void;
  readonly themeMode: ThemeMode;
  readonly spoilersEnabled: boolean;
  readonly onThemeModeChange: (theme: ThemeMode) => void;
  readonly onSpoilersEnabledChange: (enabled: boolean) => void;
  readonly defaultBoardSize: BoardSize;
  readonly creating: boolean;
  readonly onCreateGame: (options: {
    readonly boardSize: BoardSize;
    readonly komi: number;
    readonly handicap: number;
    readonly personaId: string;
    readonly humanSLProfile: HumanSLProfile;
    readonly explicitRankOverride: HumanSLProfile | null;
    readonly engineMode: EngineMode;
    readonly coachingFrequency: CoachingFrequency;
    readonly aiConfig: AiProviderConfig;
  }) => void;
}

export interface Flow3DuelSetupProps {
  readonly roster: PublicRosterSummary | null;
  readonly providersInfo: ProvidersListResponse | null;
  readonly probingProviders: boolean;
  readonly onProbeProviders: () => void;
  readonly themeMode: ThemeMode;
  readonly spoilersEnabled: boolean;
  readonly onThemeModeChange: (theme: ThemeMode) => void;
  readonly onSpoilersEnabledChange: (enabled: boolean) => void;
  readonly selectedBackdrop: BackdropId;
  readonly onBackdropChange: (backdrop: BackdropId) => void;
  readonly creating: boolean;
  readonly onCreateGame: (options: {
    readonly boardSize: BoardSize;
    readonly komi: number;
    readonly handicap: number;
    readonly personaId: string;
    readonly humanSLProfile: HumanSLProfile;
    readonly explicitRankOverride: HumanSLProfile | null;
    readonly engineMode: EngineMode;
    readonly coachingFrequency: CoachingFrequency;
    readonly aiConfig: AiProviderConfig;
  }) => void;
}
