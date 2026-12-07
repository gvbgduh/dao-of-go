import type {
  AiMood,
  BoardVertex,
  DeadGroupProposal,
  GameSnapshot,
  ProvidersListResponse,
  PublicRosterSummary,
  UpdateSettingsRequest,
} from '@dao-of-go/shared';
import type { SseStatus } from '../api/sse';
import type { VisualMoodId } from '../go/boardState';
import type { PendingTurnStage } from '../hooks/useGameController';
import type { AppearanceTheme, BackdropId } from './entryTypes';

export type QualityTier = 'high' | 'mobile';

export interface StreamingNarrationView {
  readonly turnId: string;
  readonly text: string;
  readonly mood: AiMood | null;
  readonly coaching: string | null;
}

export interface TurnTimelinePanelProps {
  readonly snapshot: GameSnapshot;
  readonly roster: PublicRosterSummary | null;
  readonly previewMoveCount: number | null;
  readonly onSelectPreviewMoveCount: (moveCount: number | null) => void;
  readonly streamingNarration: StreamingNarrationView | null;
  readonly pendingStage: PendingTurnStage;
  readonly sseStatus: SseStatus;
  readonly visualMood: VisualMoodId;
  readonly onCycleMood?: () => void;
  readonly onClose?: () => void;
}

export interface ScoringOverlayProps {
  readonly snapshot: GameSnapshot;
  readonly proposal: DeadGroupProposal | null;
  readonly busy: boolean;
  readonly roster: PublicRosterSummary | null;
  readonly dismissedFinishedModal: boolean;
  readonly onDismissFinishedModal: () => void;
  readonly onProposeDeadStones: () => Promise<DeadGroupProposal | null>;
  readonly onApplyDeadStones: (deadVertices: readonly BoardVertex[]) => Promise<boolean>;
  readonly onDisputeScoring: () => Promise<boolean>;
  readonly onFinalizeScoring: () => Promise<boolean>;
  readonly onReturnToSanctuary: () => void;
}

export interface MatchSettingsDrawerProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly snapshot: GameSnapshot;
  readonly roster: PublicRosterSummary | null;
  readonly providersInfo: ProvidersListResponse | null;
  readonly probingProviders: boolean;
  readonly onProbeProviders: () => void;
  readonly saving: boolean;
  readonly onSaveSettings: (
    patch: Omit<UpdateSettingsRequest, 'expectedGameRevision'>,
  ) => Promise<boolean>;
  readonly appearance: AppearanceTheme;
  readonly onAppearanceChange: (value: AppearanceTheme) => void;
  readonly backdrop: BackdropId;
  readonly onBackdropChange: (backdrop: BackdropId) => void;
  readonly quality: QualityTier;
  readonly onQualityChange: (quality: QualityTier) => void;
}
