import type {
  AiMood,
  BanterEntry,
  DeadGroupProposal,
  GameSnapshot,
  ProvidersListResponse,
  PublicRosterSummary,
  TurnRecord,
  UpdateSettingsRequest,
} from '@dao-of-go/shared';
import type { SseStatus } from '../api/sse';
import type { VisualMoodId } from '../go/boardState';
import type { PendingTurnStage } from '../hooks/useGameController';
import type { AppearanceTheme, BackdropId } from './entryTypes';
import type { GestureDiagnostics } from './board/boardTypes';

export function getMatchPersonaName(snapshot: GameSnapshot, roster: PublicRosterSummary | null): string {
  const { personaId, proceduralPersona, theme, flow } = snapshot.settings;
  if (proceduralPersona) {
    return theme === 'classic' ? proceduralPersona.classicCounterpartName : proceduralPersona.name;
  }
  const persona = [...roster?.mentors ?? [], ...roster?.opponents ?? []].find(entry => entry.id === personaId);
  if (persona) return persona.name;
  // Classic snapshots can omit the procedural persona and only expose its projected banter name.
  if (personaId.startsWith('procedural-')) {
    const speaker = snapshot.eligibleBanterHistory.findLast(entry =>
      entry.speakerRole === 'ai' && entry.personaId === personaId && entry.speakerName !== personaId);
    if (speaker?.speakerName) return speaker.speakerName;
  }
  return flow === 'duel' ? 'Opponent' : 'Mentor';
}

export type QualityTier = 'high' | 'mobile';

export interface StreamingNarrationView {
  readonly turnId: string;
  readonly text: string;
  readonly mood: AiMood | null;
  readonly coaching: string | null;
}

export type JournalSaveTarget =
  | { readonly kind: 'turn'; readonly turn: TurnRecord }
  | { readonly kind: 'ask'; readonly entries: readonly BanterEntry[]; readonly moveNumber: number };

export interface TurnTimelinePanelProps {
  readonly snapshot: GameSnapshot;
  readonly roster: PublicRosterSummary | null;
  readonly personaName?: string;
  readonly previewMoveCount: number | null;
  readonly onSelectPreviewMoveCount: (moveCount: number | null) => void;
  readonly streamingNarration: StreamingNarrationView | null;
  readonly pendingStage: PendingTurnStage;
  readonly sseStatus: SseStatus;
  readonly visualMood: VisualMoodId;
  readonly onCycleMood?: () => void;
  readonly onSaveToJournal?: (target: JournalSaveTarget) => void;
  readonly onClose?: () => void;
}

export interface ScoringOverlayProps {
  readonly snapshot: GameSnapshot;
  readonly proposal: DeadGroupProposal | null;
  readonly busy: boolean;
  readonly roster: PublicRosterSummary | null;
  readonly personaName?: string;
  readonly dismissedFinishedModal: boolean;
  readonly onDismissFinishedModal: () => void;
  readonly onProposeDeadStones: () => Promise<DeadGroupProposal | null>;
  readonly onApplyDeadStones: (proposal: DeadGroupProposal) => Promise<boolean>;
  readonly onDisputeScoring: () => Promise<boolean>;
  readonly onFinalizeScoring: () => Promise<boolean>;
  readonly onReturnToSanctuary: () => void;
  readonly onRequestGameReview?: () => void;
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
  readonly sgfUrl?: string;
  readonly metrics?: { readonly fps: number; readonly p95: number } | null;
  readonly gestureStats?: GestureDiagnostics | null;
}
