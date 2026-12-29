import type { GameSettings, HumanSLProfile, StoneColor } from './types.js';

export const DEFAULT_ENRICHED_ANALYSIS = true;

export function isEnrichedAnalysisEnabled(
  settings?: Pick<GameSettings, 'enrichedAnalysis'> | null,
): boolean {
  return settings?.enrichedAnalysis ?? DEFAULT_ENRICHED_ANALYSIS;
}

export type EvidenceProvenance = 'verified' | 'estimated' | 'inferred';

export type ConceptualFactCategory =
  | 'liberty'
  | 'capture'
  | 'connection'
  | 'cut'
  | 'eye_space'
  | 'territory'
  | 'urgency'
  | 'shape'
  | 'balance';

export interface ConceptualFact {
  readonly id: string;
  readonly provenance: EvidenceProvenance;
  readonly category: ConceptualFactCategory;
  readonly anchorGroups: readonly string[];
  readonly summary: string;
}

export interface ConceptualDelta {
  readonly balanceBand: string;
  readonly urgencyRegion: string;
  readonly facts: readonly ConceptualFact[];
  readonly playedVsBestSummary?: string;
}

export type StudyBranchSource =
  | 'displayed'
  | 'named'
  | 'played'
  | 'intuitive_contrast';

export interface StudyBranch {
  readonly move: string;
  readonly source: StudyBranchSource;
  readonly visits?: number | null;
  readonly scoreLead?: number | null;
  readonly scoreLoss?: number | null;
  readonly humanPolicy?: number | null;
  readonly continuation: readonly string[];
  readonly verifiedFacts: readonly string[];
  readonly estimatedFacts: readonly string[];
  readonly inferredFacts: readonly string[];
  readonly uncertaintyNote?: string | null;
}

export type MoveIntentUrgency =
  | 'answered_threat'
  | 'counterattack'
  | 'tenuki_big_point'
  | 'local_development'
  | 'endgame_finish';

export interface MoveIntentBrief {
  readonly moveNumber: number;
  readonly color: StoneColor;
  readonly gtpCoord: string;
  readonly selectedCandidateId: string | null;
  readonly rankProfile: HumanSLProfile;
  readonly styleTag: string;
  readonly humanPolicy: number | null;
  readonly strongScoreLoss: number | null;
  readonly whatChanged: readonly string[];
  readonly aimSummary: string;
  readonly continuation: readonly string[];
  readonly acceptedTradeoff: string | null;
  readonly urgencyContext: MoveIntentUrgency;
  readonly confidenceNote?: string | null;
}

export type AnalysisBrokerQueryKind =
  | 'explainRecommendation'
  | 'compareAlternatives'
  | 'explainPlayedMove'
  | 'evaluateVariation';

export interface AnalysisBrokerQuery {
  readonly kind: AnalysisBrokerQueryKind;
  readonly moves?: readonly string[];
  readonly variation?: readonly string[];
  readonly moveNumber?: number | null;
  readonly source?: 'deterministic' | 'planner';
}

export interface AnalysisBrokerEvidence {
  readonly evidenceId: string;
  readonly kind: AnalysisBrokerQueryKind;
  readonly status: 'ok' | 'partial' | 'rejected' | 'unavailable';
  readonly headline: string;
  readonly details: readonly string[];
  readonly branches?: readonly StudyBranch[];
  readonly intentBrief?: MoveIntentBrief | null;
  readonly disagreementNote?: string | null;
  readonly redactedForUnassisted?: boolean;
}
