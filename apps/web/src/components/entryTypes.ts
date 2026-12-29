import type {
  AiModelOption,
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
  RecommendationProfile,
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
    readonly recommendationProfile?: RecommendationProfile;
    readonly enrichedAnalysis?: boolean;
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

const EFFORT_SUFFIX_PATTERN = /^(.+)-(none|low|medium|high|xhigh|max)$/i;

export interface ResolvedModelSelection {
  readonly baseModelId: string;
  readonly inferredThinkingLevel: string | null;
  readonly matchedOption: AiModelOption | null;
  readonly isCustom: boolean;
}

export function resolveModelAndThinkingSelection(
  modelId: string,
  thinkingLevel: string,
  modelOptions: readonly AiModelOption[],
  defaultModel: string | null | undefined,
): ResolvedModelSelection {
  const trimmedModel = modelId.trim();
  const trimmedThinking = thinkingLevel.trim().toLowerCase();

  if (!trimmedModel) {
    const cleanDefault = defaultModel?.trim() || '';
    if (cleanDefault) {
      const exactDefault = modelOptions.find((m) => m.id === cleanDefault) ?? null;
      if (exactDefault) {
        return {
          baseModelId: '',
          inferredThinkingLevel: trimmedThinking || null,
          matchedOption: exactDefault,
          isCustom: false,
        };
      }
      const parsedDefault = EFFORT_SUFFIX_PATTERN.exec(cleanDefault);
      if (parsedDefault?.[1] && parsedDefault[2]) {
        const baseId = parsedDefault[1];
        const level = parsedDefault[2].toLowerCase();
        const family = modelOptions.find(
          (m) =>
            m.id.toLowerCase() === baseId.toLowerCase() &&
            (!m.supportedThinkingLevels?.length || m.supportedThinkingLevels.includes(level)),
        ) ?? null;
        if (family) {
          return {
            baseModelId: '',
            inferredThinkingLevel: trimmedThinking || level,
            matchedOption: family,
            isCustom: false,
          };
        }
      }
    }
    return {
      baseModelId: '',
      inferredThinkingLevel: trimmedThinking || null,
      matchedOption: null,
      isCustom: false,
    };
  }

  const exact = modelOptions.find((m) => m.id === trimmedModel) ?? null;
  if (exact) {
    return {
      baseModelId: exact.id,
      inferredThinkingLevel: trimmedThinking || null,
      matchedOption: exact,
      isCustom: false,
    };
  }

  const parsed = EFFORT_SUFFIX_PATTERN.exec(trimmedModel);
  if (parsed?.[1] && parsed[2]) {
    const baseId = parsed[1];
    const level = parsed[2].toLowerCase();
    const family = modelOptions.find(
      (m) =>
        m.id.toLowerCase() === baseId.toLowerCase() &&
        (!m.supportedThinkingLevels?.length || m.supportedThinkingLevels.includes(level)),
    ) ?? null;
    if (family) {
      return {
        baseModelId: family.id,
        inferredThinkingLevel: trimmedThinking || level,
        matchedOption: family,
        isCustom: false,
      };
    }
  }

  return {
    baseModelId: trimmedModel,
    inferredThinkingLevel: trimmedThinking || null,
    matchedOption: null,
    isCustom: true,
  };
}
