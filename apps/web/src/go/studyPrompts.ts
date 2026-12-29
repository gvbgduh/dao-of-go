import type { TurnRecord } from '@dao-of-go/shared';

export interface GuidedStudyAction {
  readonly id: 'study_rec' | 'study_ai_move';
  readonly label: string;
  readonly question: string;
  readonly recommendationsActive: boolean;
}

export interface BuildGuidedStudyActionsInput {
  readonly showLearningAids: boolean;
  readonly showRecommended: boolean;
  readonly isHumanLocal: boolean;
  readonly playing: boolean;
  readonly live: boolean;
  readonly topRecommendedGtp: string | null;
  readonly passRecommended: boolean;
  readonly ghostGtp: string | null;
  readonly ghostLegal: boolean;
  readonly lastTurn: Pick<TurnRecord, 'aiMoveGtp' | 'aiMoveNumber'> | null | undefined;
}

/**
 * Computes contextual quick-study actions rendered inside `More ▾` without
 * adding clutter to the MatchView header or footer.
 */
export function buildGuidedStudyActions(
  input: BuildGuidedStudyActionsInput,
): readonly GuidedStudyAction[] {
  if (!input.showLearningAids || !input.playing || !input.live) {
    return [];
  }

  const actions: GuidedStudyAction[] = [];

  if (input.showRecommended) {
    const topRec =
      input.topRecommendedGtp?.trim().toUpperCase() ||
      (input.passRecommended ? 'PASS' : null);
    const ghost =
      input.ghostLegal && input.ghostGtp
        ? input.ghostGtp.trim().toUpperCase()
        : null;

    if (topRec === 'PASS' && !ghost) {
      actions.push({
        id: 'study_rec',
        label: 'Why pass now?',
        question: 'Why is passing recommended here? Please check whether any meaningful points or unsettled groups remain.',
        recommendationsActive: true,
      });
    } else if (topRec && topRec !== 'PASS') {
      if (ghost && ghost === topRec) {
        actions.push({
          id: 'study_rec',
          label: `Explain ${topRec}`,
          question: `Explain why ${topRec} is recommended here: what is its purpose, the likely reply, and the key Go lesson?`,
          recommendationsActive: true,
        });
      } else if (ghost && ghost !== topRec) {
        actions.push({
          id: 'study_rec',
          label: `Compare ${ghost} vs ${topRec}`,
          question: `Compare ${ghost} vs ${topRec}: explain the likely continuation and key tactical or strategic difference between them.`,
          recommendationsActive: true,
        });
      } else {
        actions.push({
          id: 'study_rec',
          label: `Why ${topRec}?`,
          question: `Why is ${topRec} recommended here compared to a more intuitive alternative? Explain the likely reply and transferable lesson.`,
          recommendationsActive: true,
        });
      }
    }
  }

  if (!input.isHumanLocal && input.lastTurn?.aiMoveGtp) {
    const aiCoord = input.lastTurn.aiMoveGtp.trim().toUpperCase();
    const moveSuffix = input.lastTurn.aiMoveNumber !== null ? ` (Move ${input.lastTurn.aiMoveNumber})` : '';
    actions.push({
      id: 'study_ai_move',
      label: `Why did you play ${aiCoord}?`,
      question: `Why did you play ${aiCoord}${moveSuffix}? What were you aiming for, and what changed on the board?`,
      recommendationsActive: input.showRecommended && Boolean(input.topRecommendedGtp || input.passRecommended),
    });
  }

  return actions;
}
