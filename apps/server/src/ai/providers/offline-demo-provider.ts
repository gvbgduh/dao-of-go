import type { AiMood, CuratedRosterCatalog, MoveQuality } from '@dao-of-go/shared';
import { resolveAskUnassistedMode } from '../conceptual-distiller.js';
import {
  resolvePersonaPromptContext,
  resolveReactionContext,
} from '../fellow-daoists-bridge.js';
import { shouldCoach } from '../prompt-builder.js';
import type { AiProvider, AiProviderRequest, AiProviderStatus, AiValidatedOutput } from '../types.js';

function pickShortRemark(input: {
  readonly classic: boolean;
  readonly isHumanLocal: boolean;
  readonly moverColorLabel: string;
  readonly commentTargetCoord: string;
  readonly replyCoord: string | null;
  readonly quality: MoveQuality | null;
  readonly personaId: string;
  readonly turnIndex: number;
  readonly bestAlt?: string;
}): string {
  const {
    classic,
    isHumanLocal,
    moverColorLabel,
    commentTargetCoord,
    replyCoord,
    quality,
    personaId,
    turnIndex,
    bestAlt,
  } = input;
  const gentle = personaId.includes('gentle') || personaId.includes('elder') || personaId.includes('tea');
  const subject = isHumanLocal ? `${moverColorLabel} at ${commentTargetCoord}` : commentTargetCoord;
  const replyLead = replyCoord ? `${replyCoord}. ` : '';
  const altHint = bestAlt ? ` (${bestAlt} had something to say.)` : '';

  if (quality === 'blunder') {
    const lines = classic
      ? [
          `${replyLead}${subject} was generous. Even the board raised an eyebrow.${altHint}`,
          gentle
            ? `${replyLead}A surprise detour on ${subject}—perhaps glance near ${bestAlt ?? 'the weak group'} next.`
            : `${replyLead}Bold gift on ${subject}.${altHint}`,
        ]
      : [
          `${replyLead}${subject}? Bold strategy—donating stones to build character.${altHint}`,
          gentle
            ? `${replyLead}That stone at ${subject} wandered off without an escort.${altHint}`
            : `${replyLead}An ambitious charity at ${subject}.${altHint}`,
        ];
    return lines[turnIndex % lines.length]!;
  }

  if (quality === 'mistake' || quality === 'inaccuracy') {
    const lines = classic
      ? [
          `${replyLead}A slight looseness around ${subject}; patience pays here.${altHint}`,
          gentle
            ? `${replyLead}${subject} leans a fraction fast—keep an eye on your base.`
            : `${replyLead}${subject} leaves a small draft in the corner.`,
        ]
      : [
          `${replyLead}${subject} rushes the breeze; the quieter point waits nearby.${altHint}`,
          gentle
            ? `${replyLead}Close, yet ${subject} forgot to check the side door.`
            : `${replyLead}${subject} tastes fine, though the shape grew a little thin.`,
        ];
    return lines[turnIndex % lines.length]!;
  }

  if (quality === 'brilliant') {
    const target = isHumanLocal ? subject : (replyCoord ?? subject);
    const lines = classic
      ? [
          `Sharp at ${subject}. ${replyLead ? `I answer at ${replyCoord}. ` : ''}Almost inconveniently clean.`,
          gentle ? `Lovely timing on ${subject}.` : `Well spotted at ${target}.`,
        ]
      : [
          `Clean strike at ${subject}. Looks like someone brought real reading today.${replyCoord ? ` (${replyCoord}.)` : ''}`,
          gentle ? `Graceful timing on ${subject}—the whole corner breathes.` : `${subject}? Unfairly sharp.${replyCoord ? ` ${replyCoord}.` : ''}`,
        ];
    return lines[turnIndex % lines.length]!;
  }

  const calmTarget = isHumanLocal ? subject : (replyCoord ?? subject);
  const calmLines = classic
    ? [
        `${calmTarget} keeps the balance steady.`,
        gentle ? `Measured play at ${calmTarget}.` : `Solid footing on ${calmTarget}.`,
        `Quiet pressure around ${calmTarget}; the next exchange decides it.`,
      ]
    : [
        `${calmTarget} settles like a cold cup of tea—calm outside, sharp underneath.`,
        gentle ? `Gentle footing at ${calmTarget}; the board listens.` : `Measured on ${calmTarget}. Let us see who blinks.`,
        `Nothing loud about ${calmTarget}—just enough weight to tilt the scale.`,
      ];
  return calmLines[turnIndex % calmLines.length]!;
}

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
    const isHumanLocal = settings.opponentMode === 'human_local';
    const isUnassistedMode =
      request.kind === 'ask'
        ? resolveAskUnassistedMode(game, request.recommendationsActive)
        : request.recommendationsActive === false;
    const isShortTurn =
      request.kind !== 'ask' && (settings.remarkStyle ?? 'standard') === 'short_subtext';

    if (request.kind === 'ask') {
      const lastTurn = game.turns[game.turns.length - 1];
      const latestTurn = game.turns.findLast((t) => t.playerAssessment !== null);
      const isReviewAsk =
        request.askIntent === 'game_review' ||
        (request.askIntent === undefined &&
          (game.phase === 'finished' ||
            game.phase === 'scoring' ||
            /\b(review|recap|summary|analyze|analyse|postgame|post-game|lessons?)\b/i.test(request.prompt)));
      const isCoachingTipAsk =
        !isReviewAsk &&
        (request.askIntent === 'coaching_tip' ||
          (request.askIntent === undefined &&
            /\b(coaching tip|tactical tip|coach me on this position|request coaching tip)\b/i.test(request.prompt)));

      if (isReviewAsk && game.turns.length > 0) {
        const biggestMisses = [...game.turns]
          .filter((t) => t.playerAssessment?.scoreLoss !== null && t.playerAssessment?.scoreLoss !== undefined)
          .sort((a, b) => (b.playerAssessment?.scoreLoss ?? 0) - (a.playerAssessment?.scoreLoss ?? 0))
          .slice(0, 3);
        const turnNotes = biggestMisses
          .filter((t) => (t.playerAssessment?.scoreLoss ?? 0) >= 0.8)
          .map((t) => {
            const best = isUnassistedMode
              ? undefined
              : t.playerAssessment?.topPlayerAlternatives?.[0]?.gtpCoord;
            const loss = t.playerAssessment?.scoreLoss?.toFixed(1) ?? '0.0';
            return best
              ? `Turn ${t.turnNumber} (${t.playerMoveGtp}, -${loss} pts; stronger option was ${best})`
              : isUnassistedMode
                ? `Turn ${t.turnNumber} (${t.playerMoveGtp})`
                : `Turn ${t.turnNumber} (${t.playerMoveGtp}, -${loss} pts)`;
          });
        const scoreSummary = game.finalScore
          ? `${game.finalScore.winner === 'Draw' ? 'Draw' : `${game.finalScore.winner}+${game.finalScore.margin}`}`
          : game.phase;
        const takeaway = turnNotes[0]
          ? ` Revisit ${turnNotes[0]} on the timeline to compare shapes and liberties.`
          : ' Watch group liberties before starting counter-cuts in tight fighting.';
        const msg = classic
          ? `${speakerName}: Offline game summary (${game.moves.length} moves, ${scoreSummary}). ${
              turnNotes.length > 0
                ? `Key turning points to inspect: ${turnNotes.join('; ')}.`
                : 'No major tactical collapse showed up in the recorded moves.'
            }${takeaway} Switch to a live CLI model (agy or codex) for full prose commentary.`
          : `${speakerName}: Here is our scroll summary across ${game.moves.length} moves (${scoreSummary}). ${
              turnNotes.length > 0
                ? `Crucial junctures on the board: ${turnNotes.join('; ')}.`
                : 'Your footing stayed steady without sudden collapse.'
            }${takeaway} Step through those turns on the timeline, or connect a live model (agy or codex) for richer discussion.`;
        return {
          selectedCandidateId: null,
          mood: 'calm',
          message: msg,
          coaching: null,
        };
      }

      const bestAlt = isUnassistedMode
        ? undefined
        : latestTurn?.playerAssessment?.topPlayerAlternatives?.[0]?.gtpCoord;
      if (isCoachingTipAsk) {
        const fact = lastTurn?.playerAssessment?.tacticalFacts.summary;
        const tipLine = fact
          ? `Looking at ${lastTurn?.playerMoveGtp}: ${fact}${bestAlt ? `, while ${bestAlt} offers a steadier continuation` : ''}.`
          : 'Count adjacent empty liberties and protect any group with two or fewer liberties before expanding elsewhere.';
        const msg = classic
          ? `${speakerName}: ${tipLine}`
          : `${speakerName}: A quiet pointer for this board—${tipLine}`;
        return {
          selectedCandidateId: null,
          mood: 'focused',
          message: msg,
          coaching: null,
        };
      }

      const msg = classic
        ? `${speakerName}: ${game.moves.length} moves have been played on the ${game.rules.boardSize}x${game.rules.boardSize} board. Guard weak group liberties, check cutting points, and prioritize the largest open side.${bestAlt ? ` Around here, ${bestAlt} also looks active.` : ''}`
        : `${speakerName}: ${game.moves.length} stones rest on the ${game.rules.boardSize}x${game.rules.boardSize} board. Steady your weak groups before chasing distant skirmishes.${bestAlt ? ` ${bestAlt} is worth a careful glance.` : ''}`;

      return {
        selectedCandidateId: null,
        mood: 'calm',
        message: msg,
        coaching: null,
      };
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
            : isShortTurn && (reaction.quality === 'inaccuracy' || reaction.quality === 'mistake')
              ? 'teasing'
              : 'calm';

    const idx = game.turns.length;
    const bestAlt = isUnassistedMode
      ? undefined
      : activeAssessment?.topPlayerAlternatives?.[0]?.gtpCoord;

    if (request.kind === 'comment') {
      const lastMove = game.moves.at(-1);
      const moverColorLabel = lastMove?.color === 'W' ? 'White' : 'Black';
      const playedGtp = lastMove?.gtpCoord ?? 'pass';

      if (isShortTurn) {
        return {
          selectedCandidateId: null,
          mood,
          message: pickShortRemark({
            classic,
            isHumanLocal: true,
            moverColorLabel,
            commentTargetCoord: playedGtp,
            replyCoord: null,
            quality: reaction.quality,
            personaId: settings.personaId,
            turnIndex: idx,
            bestAlt,
          }),
          coaching: null,
        };
      }

      const wantsGuidance = shouldCoach('comment', settings.coachingFrequency, activeAssessment);
      const guidanceSuffix = wantsGuidance && activeAssessment?.tacticalFacts.summary
        ? bestAlt && (reaction.quality === 'mistake' || reaction.quality === 'blunder' || reaction.quality === 'inaccuracy')
          ? ` (${activeAssessment.tacticalFacts.summary}; ${bestAlt} was steadier.)`
          : ` (${activeAssessment.tacticalFacts.summary}.)`
        : '';

      const refereeVariants = classic
        ? [
            `${moverColorLabel} plays ${playedGtp}. Watch the surrounding liberties before answering.`,
            `${moverColorLabel} chooses ${playedGtp}. Check whether adjacent groups stay connected.`,
            `${moverColorLabel} steps into ${playedGtp}, testing the local balance.`,
          ]
        : [
            `${moverColorLabel} settles at ${playedGtp}. Let us see how the other side answers that calm pressure.`,
            `${moverColorLabel} places ${playedGtp}. Every stone asks whether the nearby shape is solid or hollow.`,
            `${moverColorLabel} probes ${playedGtp}. Count both sides' breathing room before counter-attacking.`,
          ];
      return {
        selectedCandidateId: null,
        mood,
        message: `${refereeVariants[idx % refereeVariants.length]!}${guidanceSuffix}`,
        coaching: null,
      };
    }

    const firstCand = request.candidateShortlist[0];
    if (!firstCand) {
      throw new Error('OfflineDemoAiProvider requires a non-empty candidateShortlist for turn mode');
    }

    const coordText = firstCand.gtpCoord;
    const playerPlayedCoord = lastTurn?.playerMoveGtp ?? coordText;
    if (isShortTurn) {
      return {
        selectedCandidateId: firstCand.candidateId,
        mood,
        message: pickShortRemark({
          classic,
          isHumanLocal: false,
          moverColorLabel: 'White',
          commentTargetCoord: playerPlayedCoord,
          replyCoord: coordText,
          quality: reaction.quality,
          personaId: settings.personaId,
          turnIndex: idx,
          bestAlt,
        }),
        coaching: null,
      };
    }

    const xianxiaVariants = [
      `${speakerName} settles a stone on ${coordText}. Steady breath, clear eyes—let us see how you answer.`,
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
    const wantsGuidance = shouldCoach('turn', settings.coachingFrequency, activeAssessment);
    const tacticalAddition = !wantsGuidance
      ? ''
      : activeAssessment?.tacticalFacts.summary
        ? bestAlt && (reaction.quality === 'mistake' || reaction.quality === 'blunder' || reaction.quality === 'inaccuracy')
          ? ` (${activeAssessment.tacticalFacts.summary} — ${bestAlt} was much steadier.)`
          : ` (${activeAssessment.tacticalFacts.summary}.)`
        : '';
    const message =
      !tacticalAddition && reaction.quality === 'blunder' && bestAlt
        ? `${baseLine} (That last slip left ${bestAlt} wide open.)`
        : `${baseLine}${tacticalAddition}`;

    return {
      selectedCandidateId: firstCand.candidateId,
      mood,
      message,
      coaching: null,
    };
  }
}
