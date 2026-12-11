import type {
  AiProviderConfig,
  BoardSize,
  CoachingFrequency,
  EngineMode,
  GameListSummary,
  HumanSLProfile,
  ProceduralPersona,
  ProvidersListResponse,
  PublicRosterSummary,
  RulesetPreset,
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
    readonly proceduralPersona?: ProceduralPersona | null;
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

export interface Flow2TutorSetupProps extends MatchSetupProps {
  readonly defaultBoardSize: BoardSize;
}

export interface Flow3DuelSetupProps extends MatchSetupProps {
  readonly defaultBoardSize?: BoardSize;
  readonly selectedBackdrop: BackdropId;
  readonly onBackdropChange: (backdrop: BackdropId) => void;
}
