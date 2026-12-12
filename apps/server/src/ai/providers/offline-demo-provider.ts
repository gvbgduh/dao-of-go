import type { AiMood, CuratedRosterCatalog } from '@dao-of-go/shared';
import {
  resolvePersonaPromptContext,
  resolveReactionContext,
} from '../fellow-daoists-bridge.js';
import { shouldCoach } from '../prompt-builder.js';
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
      proceduralPersona: settings.proceduralPersona,
      effectiveRank: settings.humanSLProfile,
      theme: settings.theme,
      spoilerSettings: settings.spoilerSettings,
    });

    const speakerName = ctx.narrationPersona.name;
    const classic = settings.theme === 'classic';

    if (request.kind === 'ask') {
      const lastTurn = game.turns[game.turns.length - 1];
      const latestTurn = game.turns.findLast((t) => t.playerAssessment !== null);
      const isReviewAsk =
        game.phase === 'finished' ||
        game.phase === 'scoring' ||
        /\b(review|recap|summary|analyze|analyse|postgame|post-game|lessons?)\b/i.test(request.prompt);

      if (isReviewAsk && game.turns.length > 0) {
        const biggestMisses = [...game.turns]
          .filter((t) => t.playerAssessment?.scoreLoss !== null && t.playerAssessment?.scoreLoss !== undefined)
          .sort((a, b) => (b.playerAssessment?.scoreLoss ?? 0) - (a.playerAssessment?.scoreLoss ?? 0))
          .slice(0, 3);
        const turnNotes = biggestMisses
          .filter((t) => (t.playerAssessment?.scoreLoss ?? 0) >= 0.8)
          .map((t) => {
            const best = t.playerAssessment?.topPlayerAlternatives?.[0]?.gtpCoord;
            const loss = t.playerAssessment?.scoreLoss?.toFixed(1) ?? '0.0';
            return best
              ? `Turn ${t.turnNumber} (${t.playerMoveGtp}, -${loss} pts; KataGo favored ${best})`
              : `Turn ${t.turnNumber} (${t.playerMoveGtp}, -${loss} pts)`;
          });
        const scoreSummary = game.finalScore
          ? `${game.finalScore.winner === 'Draw' ? 'Draw' : `${game.finalScore.winner}+${game.finalScore.margin}`}`
          : game.phase;
        const msg = classic
          ? `${speakerName}: Offline game summary (${game.moves.length} moves, ${scoreSummary}). ${
              turnNotes.length > 0
                ? `Key turning points to inspect: ${turnNotes.join('; ')}.`
                : 'No major tactical collapse showed up in the recorded evaluations.'
            } Switch to a live CLI model (agy or codex) for full prose coaching.`
          : `${speakerName}: Here is our offline scroll summary across ${game.moves.length} moves (${scoreSummary}). ${
              turnNotes.length > 0
                ? `Crucial junctures on the board: ${turnNotes.join('; ')}.`
                : 'Your footing stayed steady without sudden collapse.'
            } Step through those turns on the timeline, and select a live CLI model (agy or codex) for deeper prose commentary.`;
        return {
          selectedCandidateId: null,
          mood: 'calm',
          message: msg,
          coaching: turnNotes[0]
            ? `Revisit ${turnNotes[0]} on the timeline to compare shapes and liberties.`
            : 'Watch liberties before starting counter-cuts in tight fighting.',
        };
      }

      const bestAlt = latestTurn?.playerAssessment?.topPlayerAlternatives?.[0]?.gtpCoord;
      const msg = classic
        ? `${speakerName}: ${game.moves.length} moves have been played on the ${game.rules.boardSize}x${game.rules.boardSize} board. Focus on group liberties, shape connections, and the largest open sector.`
        : `${speakerName}: ${game.moves.length} stones have fallen on the ${game.rules.boardSize}x${game.rules.boardSize} board. Guard weak groups first before chasing distant skirmishes.`;

      const coaching = lastTurn?.playerAssessment?.tacticalFacts.summary
        ? `Latest check (${lastTurn.playerMoveGtp}): ${lastTurn.playerAssessment.tacticalFacts.summary}${bestAlt ? `; consider ${bestAlt} as a strong alternative` : ''}.`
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
    const activeAssessment = request.latestPlayerAssessment === undefined ? lastTurn?.playerAssessment : request.latestPlayerAssessment;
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
    const idx = game.turns.length;
    const xianxiaVariants = [
      `${speakerName} settles a white stone on ${coordText}. Steady breath, clear eyes—let us see how you answer.`,
      `${speakerName} answers cleanly at ${coordText}. Notice the shape around this sector before rushing elsewhere.`,
      `${speakerName} claims ${coordText} without hesitation. Count every group's liberties carefully before cutting.`,
      `${speakerName} probes ${coordText}. Every stone tests whether your foundation is solid or hollow.`,
    ];
    const classicVariants = [
      `${speakerName} plays ${coordText}. Watch how liberties and thickness balance across the board.`,
      `${speakerName} answers at ${coordText}. Check nearby weak groups before starting a fight elsewhere.`,
      `${speakerName} chooses ${coordText}. Keep an eye on eye-space and cutting points around both groups.`,
    ];
    const variants = classic ? classicVariants : xianxiaVariants;
    const baseLine = variants[idx % variants.length]!;
    const bestAlt = activeAssessment?.topPlayerAlternatives?.[0]?.gtpCoord;
    const message =
      reaction.quality === 'blunder' && bestAlt
        ? `${baseLine} (That last slip left ${bestAlt} wide open.)`
        : baseLine;

    const coaching = !shouldCoach('turn', settings.coachingFrequency, activeAssessment)
      ? null
      : activeAssessment?.tacticalFacts.summary
        ? bestAlt && (reaction.quality === 'mistake' || reaction.quality === 'blunder' || reaction.quality === 'inaccuracy')
          ? `${activeAssessment.tacticalFacts.summary} — stronger alternative: ${bestAlt} (score loss ${activeAssessment.scoreLoss?.toFixed(1) ?? 'n/a'}).`
          : activeAssessment.tacticalFacts.summary
        : (ctx.rankFraming.uiLabel ? `Pacing note: ${ctx.rankFraming.uiLabel}.` : 'Keep your shapes connected.');

    return {
      selectedCandidateId: firstCand.candidateId,
      mood,
      message,
      coaching,
    };
  }
}
