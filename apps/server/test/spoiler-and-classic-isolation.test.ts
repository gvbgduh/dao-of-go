import { afterEach, expect, it } from 'vitest';
import { GoGameSession, OfflineDemoEngineAdapter } from '@dao-of-go/go-core';
import {
  rollProceduralCultivator,
  type CandidateMove,
  type SseEvent,
  type SseEventType,
  type TurnAssessment,
} from '@dao-of-go/shared';
import {
  containsSpoilerOrLoreTerms,
  loadCuratedRosterFromDisk,
  textContainsXianxiaTerms,
} from '../src/ai/fellow-daoists-bridge.js';
import { AiOrchestrator } from '../src/ai/orchestrator.js';
import { buildMaxContextPrompt } from '../src/ai/prompt-builder.js';
import { OfflineDemoAiProvider } from '../src/ai/providers/offline-demo-provider.js';
import type { AiProvider } from '../src/ai/types.js';
import { GameService } from '../src/http/game-service.js';
import { SseHub } from '../src/http/sse-hub.js';
import { SqliteGameRepository } from '../src/repository/sqlite-repository.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function fixture(customize?: (defaults: OfflineDemoAiProvider) => AiProvider) {
  const catalog = await loadCuratedRosterFromDisk();
  const offline = new OfflineDemoAiProvider(catalog);
  const repo = new SqliteGameRepository(':memory:');
  cleanups.push(() => repo.close());
  const orchestrator = new AiOrchestrator({
    catalog, customProviders: customize ? [customize(offline)] : [],
  });
  const events: SseEvent[] = [];
  const sseHub = new class extends SseHub {
    override dispatchReservedEvent(
      id: number, gameId: string, revision: number, type: SseEventType, payload: Record<string, unknown>,
    ): SseEvent {
      const event = super.dispatchReservedEvent(id, gameId, revision, type, payload);
      events.push(event);
      return event;
    }
  }();
  const service = new GameService({ repo, catalog, orchestrator, sseHub });
  return { service, repo, catalog, offline, events };
}

it('rolls repeatable spoiler-safe rivals and projects their Classic identities across play and settings', async () => {
  const { service, repo, catalog, events } = await fixture();
  const seenRealms = new Set<string>();
  const allowedRanks: Record<string, RegExp> = {
    'Qi Condensation': /^rank_1[2-9]k$|^rank_20k$/,
    'Foundation Establishment': /^rank_(?:1[01]|[5-9])k$/,
    'Core Formation': /^rank_(?:[1-4]k|1d)$/,
    'Nascent Soul': /^rank_[2-6]d$/,
    'Dao Ancestor': /^rank_[7-9]d$/,
  };
  for (let seed = 0; seed < 128; seed++) {
    const persona = rollProceduralCultivator(seed);
    seenRealms.add(persona.realm);
    expect(persona.humanSLProfile).toMatch(allowedRanks[persona.realm]!);
    expect(containsSpoilerOrLoreTerms(JSON.stringify(persona), catalog)).toBe(false);
    expect(textContainsXianxiaTerms(persona.classicCounterpartBio)).toBe(false);
  }
  expect(seenRealms.size).toBe(5);

  const persona = rollProceduralCultivator(42);
  expect(rollProceduralCultivator(42)).toEqual(persona);
  const created = await service.createGame({
    gameId: 'rival', flow: 'duel', proceduralPersona: persona, explicitRankOverride: 'rank_12k',
  });
  expect(created.settings).toMatchObject({ personaId: persona.id, proceduralPersona: persona });
  const classic = await service.updateSettings('rival', {
    expectedGameRevision: created.gameRevision, theme: 'classic', rulesetPreset: 'japanese',
    spoilerSettings: { spoilersEnabled: true },
  });
  expect(classic.rules).toMatchObject({ rulesetPreset: 'japanese', komi: 6.5 });
  expect(classic.settings.proceduralPersona).toBeUndefined();
  expect(classic.settings.humanSLProfile).toBe('rank_12k');
  const ask = await service.askQuestion('rival', {
    expectedGameRevision: classic.gameRevision, requestId: 'classic-ask',
    question: 'Does Spirit-Stone Accountant play differently?',
  });
  expect(ask.result.output.message).toContain(persona.classicCounterpartName);
  expect(JSON.stringify(events)).not.toContain('Spirit-Stone Accountant');

  const turn = await service.playTurn('rival', {
    expectedGameRevision: ask.snapshot.gameRevision, requestId: 'classic-turn', move: 'D4',
  });
  const game = await repo.loadGame('rival');
  const { prompt } = buildMaxContextPrompt({
    game, catalog, session: GoGameSession.replayFromPrefix(game.rules, game.moves), mode: 'ask',
  });
  expect(prompt).toContain(persona.classicCounterpartName);
  expect(prompt).toContain(persona.classicCounterpartBio);
  expect(prompt).not.toContain(persona.voiceDirective);
  expect(textContainsXianxiaTerms(prompt)).toBe(false);
  expect(textContainsXianxiaTerms(JSON.stringify(turn.snapshot))).toBe(false);
  expect(turn.snapshot.eligibleBanterHistory.filter((entry) => entry.speakerRole === 'ai'))
    .toEqual(expect.arrayContaining([expect.objectContaining({ speakerName: persona.classicCounterpartName })]));
  await expect(service.updateSettings('rival', {
    expectedGameRevision: turn.snapshot.gameRevision, rulesetPreset: 'aga',
  })).rejects.toThrow('before the first move');
  const newPersona = rollProceduralCultivator(23);
  const switched = await service.updateSettings('rival', {
    expectedGameRevision: turn.snapshot.gameRevision, proceduralPersona: newPersona,
    explicitRankOverride: null, theme: 'xianxia',
  });
  expect(switched.settings).toMatchObject({
    personaId: newPersona.id, proceduralPersona: newPersona, humanSLProfile: newPersona.humanSLProfile,
  });
});

it('gates reminiscence across turns, Asks, snapshots and replayed SSE when settings change', async () => {
  const marker = 'Master Seventh';
  const prompts: string[] = [];
  const { service, repo, catalog, events } = await fixture((offline) => ({
    providerId: 'openai_api',
    getStatus: () => ({ ...offline.getStatus(), providerId: 'openai_api' }),
    async execute(request) {
      prompts.push(request.prompt);
      const output = await offline.execute(request);
      return { ...output, message: `${marker} was mentioned.` };
    },
  }));
  const persona = [...catalog.mentors, ...catalog.opponents].find((p) => p.reminiscencePack !== null)!;
  const created = await service.createGame({
    gameId: 'isolation', personaId: persona.id,
    aiConfig: { providerId: 'openai_api', model: null, thinkingLevel: null },
  });
  expect(created.settings.spoilerSettings.spoilersEnabled).toBe(false);

  const offTurn = await service.playTurn('isolation', {
    expectedGameRevision: created.gameRevision, requestId: 'off-turn', move: 'D4', playerMessage: marker,
  });
  const offAsk = await service.askQuestion('isolation', {
    expectedGameRevision: offTurn.snapshot.gameRevision, requestId: 'off-ask', question: marker,
  });
  expect(prompts).toHaveLength(2);
  expect(JSON.stringify(prompts)).not.toMatch(/Opt-In Reminiscence Guidance|Master Seventh/);
  expect(JSON.stringify([offTurn, offAsk, events])).not.toContain(marker);
  expect(offAsk.result.fallbackUsed).toBe(true);

  const enabled = await service.updateSettings('isolation', {
    expectedGameRevision: offAsk.snapshot.gameRevision, spoilerSettings: { spoilersEnabled: true },
  });
  const nextMove = GoGameSession.replayFromPrefix(enabled.rules, enabled.moves)
    .validateVertex(enabled.currentTurn, [4, 4]) === null ? 'E5' : 'A1';
  const onTurn = await service.playTurn('isolation', {
    expectedGameRevision: enabled.gameRevision, requestId: 'on-turn', move: nextMove, playerMessage: 'Any thoughts?',
  });
  const onAsk = await service.askQuestion('isolation', {
    expectedGameRevision: onTurn.snapshot.gameRevision, requestId: 'on-ask', question: 'Any further thoughts?',
  });
  expect(prompts[2]).toContain(persona.reminiscencePack!.promptDirective);
  expect(prompts[3]).toContain(persona.reminiscencePack!.promptDirective);
  expect(onTurn.turn.aiMessage).toContain(marker);
  expect(onAsk.result.output.message).toContain(marker);

  const disabled = await service.updateSettings('isolation', {
    expectedGameRevision: onAsk.snapshot.gameRevision, spoilerSettings: { spoilersEnabled: false },
  });
  const disabledGame = await repo.loadGame('isolation');
  const offReplay = events.map((event) => service.projectBufferedSseEvent(event, disabledGame));
  expect(JSON.stringify([disabled, offReplay])).not.toContain(marker);
  expect(offReplay.filter((event) => event?.payload.redacted === true).length).toBeGreaterThan(0);

  const classic = await service.updateSettings('isolation', {
    expectedGameRevision: disabled.gameRevision, theme: 'classic', spoilerSettings: { spoilersEnabled: true },
  });
  const classicGame = await repo.loadGame('isolation');
  const buffered = events.map((event) => service.projectBufferedSseEvent(event, classicGame));
  expect(JSON.stringify([classic, buffered])).not.toContain(marker);
  expect(classic.eligibleBanterHistory).toEqual([]);
});

it('applies coaching frequency to turn guidance and keeps Ask and short_subtext replies unified with coaching=null', async () => {
  const { service, repo, catalog, offline } = await fixture();
  const created = await service.createGame({ gameId: 'coaching', flow: 'duel' });
  const game = await repo.loadGame(created.gameId);
  const session = GoGameSession.create(game.rules);
  const played = session.playGtp('B', 'D4');
  if (!played.ok) throw new Error('Expected D4 to be legal');
  const engine = new OfflineDemoEngineAdapter();
  const baseAssessment = engine.assessMove(session, 'B', game.settings.humanSLProfile, played.tacticalFacts);
  const candidateShortlist: readonly CandidateMove[] = engine.selectCandidateShortlist(
    session, 'W', game.gameRevision,
  ).candidates;
  const wisdomHint = { title: 'Stay connected', quote: 'Watch the cutting points.' };
  const cases = [
    ['on_demand', 'blunder', true, false],
    ['mistakes_only', 'good', false, false],
    ['mistakes_only', null, false, false],
    ['mistakes_only', null, true, true],
    ['mistakes_only', 'inaccuracy', false, true],
    ['mistakes_only', 'mistake', false, true],
    ['mistakes_only', 'blunder', false, true],
    ['active', 'good', false, true],
  ] as const;

  for (const [coachingFrequency, moveQuality, isSelfAtari, expected] of cases) {
    const configured = { ...game, settings: { ...game.settings, coachingFrequency } };
    const latestPlayerAssessment: TurnAssessment = {
      ...baseAssessment, moveQuality,
      tacticalFacts: { ...baseAssessment.tacticalFacts, isSelfAtari, summary: 'Check this group’s liberties.' },
    };
    const { prompt } = buildMaxContextPrompt({
      mode: 'turn', game: configured, session, catalog, candidateShortlist, latestPlayerAssessment, wisdomHint,
    });
    const output = await offline.execute({
      kind: 'turn', game: configured, prompt, candidateShortlist, latestPlayerAssessment, latestCapturedCount: 0,
      expectedGameRevision: game.gameRevision, aiConfig: game.settings.aiConfig, outputSchema: {},
    });
    expect(prompt).toContain('Set "coaching": null');
    expect(prompt.includes('without unsolicited instruction')).toBe(!expected);
    expect(prompt.includes(wisdomHint.quote)).toBe(expected);
    expect(output.coaching).toBeNull();
    expect(output.message).not.toMatch(/katago/i);
  }

  const onDemand = { ...game, settings: { ...game.settings, coachingFrequency: 'on_demand' as const } };
  const { prompt } = buildMaxContextPrompt({
    mode: 'ask', game: onDemand, session, catalog, playerQuestion: 'How do liberties work?', wisdomHint,
  });
  const answer = await offline.execute({
    kind: 'ask', game: onDemand, prompt, expectedGameRevision: game.gameRevision,
    aiConfig: game.settings.aiConfig, outputSchema: {},
  });
  expect(prompt).toContain('Direct Question:');
  expect(prompt).not.toContain(wisdomHint.quote);
  expect(answer.coaching).toBeNull();

  // Explicit Coaching Tip Ask receives Coaching Tip guidance + wisdom hook, still unified inside message.
  const tipPrompt = buildMaxContextPrompt({
    mode: 'ask', game: onDemand, session, catalog,
    playerQuestion: 'Please give me a focused coaching tip on this position.',
    wisdomHint,
  }).prompt;
  const tipAnswer = await offline.execute({
    kind: 'ask', game: onDemand, prompt: tipPrompt, expectedGameRevision: game.gameRevision,
    aiConfig: game.settings.aiConfig, outputSchema: {},
  });
  expect(tipPrompt).toContain('Coaching Tip Task:');
  expect(tipPrompt).toContain(wisdomHint.quote);
  expect(tipAnswer.coaching).toBeNull();

  // Short remarks remain Classic-isolated and Spoiler-OFF safe across turn & comment modes.
  const shortClassic = {
    ...game,
    settings: {
      ...game.settings,
      theme: 'classic' as const,
      opponentMode: 'human_local' as const,
      remarkStyle: 'short_subtext' as const,
      spoilerSettings: { spoilersEnabled: true },
    },
  };
  const shortPrompt = buildMaxContextPrompt({
    mode: 'comment', game: shortClassic, session, catalog, latestPlayerAssessment: baseAssessment, wisdomHint,
  }).prompt;
  const shortOut = await offline.execute({
    kind: 'comment', game: shortClassic, prompt: shortPrompt,
    latestPlayerAssessment: baseAssessment, latestCapturedCount: 0,
    expectedGameRevision: game.gameRevision, aiConfig: game.settings.aiConfig, outputSchema: {},
  });
  expect(shortPrompt).toContain('Short Turn Remarks Mode:');
  expect(shortPrompt).not.toContain(wisdomHint.quote);
  expect(textContainsXianxiaTerms(shortPrompt)).toBe(false);
  expect(textContainsXianxiaTerms(shortOut.message)).toBe(false);
  expect(shortOut.selectedCandidateId).toBeNull();
  expect(shortOut.coaching).toBeNull();
  expect(shortOut.message.length).toBeLessThanOrEqual(220);
});
