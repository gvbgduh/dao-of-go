import type { AiMood, CuratedRosterCatalog } from '@dao-of-go/shared';
import {
  resolvePersonaPromptContext,
  resolveReactionContext,
} from '../fellow-daoists-bridge.js';
import type { AiProvider, AiProviderRequest, AiProviderStatus, AiValidatedOutput } from '../types.js';

export class OfflineDemoAiProvider implements AiProvider {
  readonly providerId = 'offline_demo' as const;
  private readonly catalog: CuratedRosterCatalog;

  constructor(catalog: CuratedRosterCatalog) {
    this.catalog = catalog;
  }

  getContextWindowTokens(_model: string | null): number {
    return 128_000;
  }

  getStatus(): AiProviderStatus {
    return {
      providerId: 'offline_demo',
      tier: 'demo',
      enabled: true,
      status: 'ready',
      reason: 'Always available offline persona narration',
      supportsThinkingLevel: false,
      defaultModel: 'scripted-demo-v1',
      lastProbedAt: null,
    };
  }

  async execute(request: AiProviderRequest): Promise<AiValidatedOutput> {
    const { game } = request;
    const { settings } = game;
    const ctx = resolvePersonaPromptContext({
      catalog: this.catalog,
      personaId: settings.personaId,
      effectiveRank: settings.humanSLProfile,
      theme: settings.theme,
      spoilerSettings: settings.spoilerSettings,
    });

    const speakerName =
      settings.theme === 'classic' ? ctx.persona.classicCounterpartName : ctx.persona.name;

    if (request.kind === 'ask') {
      const lastTurn = game.turns[game.turns.length - 1];
      const msg =
        settings.theme === 'classic'
          ? `${speakerName}: There are ${game.moves.length} moves played on the ${game.rules.boardSize}x${game.rules.boardSize} board. Focus on group liberties and keeping connected shapes.`
          : `${speakerName}: ${game.moves.length} moves have been played on the ${game.rules.boardSize}x${game.rules.boardSize} board. Guard your liberties cleanly before seeking distant gains.`;

      const coaching =
        lastTurn?.playerAssessment?.tacticalFacts.summary
          ? `Latest stone check: ${lastTurn.playerAssessment.tacticalFacts.summary}.`
          : 'Count adjacent empty points before answering in a tight corner.';

      return {
        selectedCandidateId: null,
        mood: 'calm',
        message: msg,
        coaching,
      };
    }

    const firstCand = request.candidateShortlist[0];
    if (!firstCand) {
      throw new Error('OfflineDemoAiProvider requires a non-empty candidateShortlist for turn mode');
    }

    const lastTurn = game.turns[game.turns.length - 1];
    const activeAssessment = request.latestPlayerAssessment ?? lastTurn?.playerAssessment ?? null;
    const activeCapturedCount = request.latestCapturedCount ?? lastTurn?.playerCapturedCount ?? 0;
    const reaction = resolveReactionContext({
      moveQuality: activeAssessment?.moveQuality ?? null,
      capturedCount: activeCapturedCount,
      isKoFight: activeAssessment?.tacticalFacts.isKoCapture ?? false,
    });

    const mood: AiMood =
      reaction.quality === 'blunder'
        ? 'stern'
        : reaction.quality === 'brilliant'
          ? 'impressed'
          : reaction.event === 'hugeCaptureOrKo'
            ? 'focused'
            : 'calm';

    const coordText = firstCand.gtpCoord;
    const message =
      settings.theme === 'classic'
        ? `${speakerName} plays ${coordText}. Watch the balance of liberties and steady influence across the board.`
        : `${speakerName} sets down ${coordText}. Steady breath, clear eyes—let the board answer for itself.`;

    const isMistakeOrWorse =
      reaction.quality === 'inaccuracy' ||
      reaction.quality === 'mistake' ||
      reaction.quality === 'blunder';

    const shouldIncludeCoaching =
      settings.coachingFrequency === 'active' ||
      (settings.coachingFrequency === 'mistakes_only' && isMistakeOrWorse);

    const coaching = !shouldIncludeCoaching
      ? null
      : activeAssessment?.tacticalFacts.summary ??
        (ctx.rankFraming.uiLabel ? `Pacing note: ${ctx.rankFraming.uiLabel}.` : 'Keep your shapes connected.');

    return {
      selectedCandidateId: firstCand.candidateId,
      mood,
      message,
      coaching,
    };
  }
}
