const fs = require('node:fs');
const assert = require('node:assert/strict');

const typesApi = require(process.argv[2]);
const indexApi = require(process.argv[3]);
const data = JSON.parse(fs.readFileSync(process.argv[4], 'utf8'));

// 1. Structural validation & distribution checks
typesApi.assertRoster(data);
const catalog = indexApi.parseRosterCatalog(data);

assert.equal(catalog.mentors.length, 5, 'Expected 5 Flow 2 mentors');
assert.equal(catalog.opponents.length, 16, 'Expected 16 total Flow 3 opponents');

const coreOpponents = indexApi.getCoreOpponents(catalog);
const reserveOpponents = indexApi.getReserveOpponents(catalog);
assert.equal(coreOpponents.length, 12, 'Expected 12 core opponents');
assert.equal(reserveOpponents.length, 4, 'Expected 4 reserve opponents');
assert.equal(catalog.expansionRequests.length, 1, 'Expected 1 tracked expansion request');
assert.equal(catalog.expansionRequests[0].status, 'source_review_required');

const defaultMentor = indexApi.getDefaultMentor(catalog);
assert.equal(defaultMentor.id, 'mentor-seventh-peak-master');
assert.equal(indexApi.listPersonasByRole(catalog, 'flow2_mentor').length, 5);
assert.equal(indexApi.listPersonasByRole(catalog, 'flow3_opponent').length, 16);

const bigSisterMentor = indexApi.getPersonaById(catalog, 'mentor-big-senior-sister');
assert.ok(bigSisterMentor);
assert.equal(bigSisterMentor.role, 'flow2_mentor');
assert.equal(bigSisterMentor.humanSLProfile, 'rank_9d');
assert.equal(bigSisterMentor.name, 'Big Senior Sister');

assert.equal(indexApi.getPersonaById(catalog, 'opp-audacious-captain')?.name, 'Audacious Captain');
assert.equal(indexApi.getPersonaById(catalog, 'opp-unhurried-heir')?.name, 'Unhurried Heir Apparent');
assert.equal(indexApi.getPersonaById(catalog, 'opp-big-senior-sister')?.name, 'Big Senior Sister');
assert.equal(indexApi.getPersonaById(catalog, 'opp-nonexistent'), null);

const mentorBiases = new Set(catalog.mentors.map((m) => m.playstyleBias));
assert.equal(mentorBiases.size, 4, 'Expected 4 distinct mentor playstyle biases across 5 mentors');

const coreStyleCounts = {};
for (const opp of coreOpponents) {
  coreStyleCounts[opp.playstyleBias] = (coreStyleCounts[opp.playstyleBias] || 0) + 1;
}
assert.deepEqual(coreStyleCounts, {
  balanced: 3,
  territory: 3,
  aggressive_fight: 3,
  moyo: 2,
  trickster: 1,
});

// 2. Rank presets, persona-switch override retention & go-easy framing across all 29 ranks
assert.equal(typesApi.HUMAN_SL_PROFILES.length, 29);
assert.equal(typesApi.resolveHumanSLProfile(defaultMentor), 'rank_10k');
for (const rank of typesApi.HUMAN_SL_PROFILES) {
  assert.equal(typesApi.resolveHumanSLProfile(defaultMentor, rank), rank);
}
assert.equal(typesApi.resolveHumanSLProfile(defaultMentor, null), 'rank_10k');
assert.throws(() => typesApi.resolveHumanSLProfile(defaultMentor, 'rank_0k'));

const gentleElder = indexApi.getPersonaById(catalog, 'mentor-gentle-academy-elder');
assert.ok(gentleElder);
assert.deepEqual(
  typesApi.resolvePersonaRankOnSwitch(gentleElder, 'rank_3d'),
  { effectiveRank: 'rank_3d', explicitOverride: 'rank_3d' },
);
assert.deepEqual(
  typesApi.resolvePersonaRankOnSwitch(gentleElder, null),
  { effectiveRank: 'rank_18k', explicitOverride: null },
);
assert.deepEqual(
  typesApi.resolvePersonaRankOnSwitch(gentleElder, undefined),
  { effectiveRank: 'rank_18k', explicitOverride: null },
);
assert.throws(() => typesApi.resolvePersonaRankOnSwitch(gentleElder, 'rank_99k'));

assert.equal(typesApi.compareHumanSLRanks('rank_20k', 'rank_9d'), -28);
assert.equal(typesApi.compareHumanSLRanks('rank_9d', 'rank_9d'), 0);
assert.equal(typesApi.compareHumanSLRanks('rank_5k', 'rank_18k') > 0, true);

assert.deepEqual(
  typesApi.buildRankOverrideFraming(bigSisterMentor, 'rank_9d'),
  {
    presetRank: 'rank_9d',
    effectiveRank: 'rank_9d',
    mode: 'preset',
    rankDelta: 0,
    uiLabel: null,
    narrationCue: null,
  },
);

const goEasyNamed = typesApi.buildRankOverrideFraming(bigSisterMentor, 'rank_15k', {
  playerName: 'Alex',
  theme: 'xianxia',
});
assert.equal(goEasyNamed.mode, 'go_easy');
assert.equal(goEasyNamed.rankDelta < 0, true);
assert.equal(goEasyNamed.uiLabel, 'Please go easy on Alex');
assert.equal(typeof goEasyNamed.narrationCue === 'string' && goEasyNamed.narrationCue.includes('Please go easy on Alex'), true);

const goEasyXianxiaDefault = typesApi.buildRankOverrideFraming(bigSisterMentor, 'rank_15k', {
  playerName: '   ',
  theme: 'xianxia',
});
assert.equal(goEasyXianxiaDefault.uiLabel, 'Please go easy on this junior');
assert.equal(typeof goEasyXianxiaDefault.narrationCue === 'string' && goEasyXianxiaDefault.narrationCue.length > 10, true);

const goEasyClassicDefault = typesApi.buildRankOverrideFraming(bigSisterMentor, 'rank_15k', {
  theme: 'classic',
});
assert.equal(goEasyClassicDefault.uiLabel, 'Please go easy on me');
assert.equal(typeof goEasyClassicDefault.narrationCue === 'string' && goEasyClassicDefault.narrationCue.includes('Please go easy on me'), true);

const pushHarder = typesApi.buildRankOverrideFraming(gentleElder, 'rank_5k', { theme: 'xianxia' });
assert.equal(pushHarder.mode, 'push_harder');
assert.equal(pushHarder.rankDelta > 0, true);
assert.equal(pushHarder.uiLabel, 'No holding back');
assert.equal(typeof pushHarder.narrationCue === 'string' && pushHarder.narrationCue.length > 10, true);

assert.throws(() => typesApi.buildRankOverrideFraming(bigSisterMentor, 'rank_0k'));

// 3. Independent move quality + hugeCaptureOrKo event semantics
assert.deepEqual(
  typesApi.resolveReactionContext({ moveQuality: 'blunder', capturedCount: 8, isKoFight: true }),
  { quality: 'blunder', event: 'hugeCaptureOrKo' },
);
assert.deepEqual(
  typesApi.resolveReactionContext({ moveQuality: null, capturedCount: 8, isKoFight: false }),
  { quality: null, event: 'hugeCaptureOrKo' },
);
assert.deepEqual(
  typesApi.resolveReactionContext({ moveQuality: 'good', capturedCount: 3, isKoFight: false }),
  { quality: 'good', event: null },
);
assert.deepEqual(
  typesApi.resolveReactionContext({ moveQuality: 'inaccuracy', capturedCount: 4, isKoFight: false }),
  { quality: 'inaccuracy', event: 'hugeCaptureOrKo' },
);
assert.throws(() => typesApi.resolveReactionContext({ moveQuality: null, capturedCount: -1, isKoFight: false }));
assert.throws(() => typesApi.resolveReactionContext({ moveQuality: null, capturedCount: 0, isKoFight: false }, 0));

// 4. Safe prompt projection, Classic isolation & individualized Classic bios
const classicBios = new Set();
for (const p of [...catalog.mentors, ...catalog.opponents]) {
  classicBios.add(p.classicCounterpartBio);
  assert.equal(/\bA aggressive\b/i.test(p.classicCounterpartBio), false);

  const xianxiaProjection = typesApi.buildNarrationPersona(p, 'xianxia');
  assert.equal(xianxiaProjection.inspirationSource, undefined);
  assert.equal(xianxiaProjection.reminiscencePack, undefined);
  assert.equal(xianxiaProjection.name, p.name);
  assert.equal(JSON.stringify(xianxiaProjection).includes('Yun Zhi'), false);

  const classicProjection = typesApi.buildNarrationPersona(p, 'classic');
  assert.equal(classicProjection.name, p.classicCounterpartName);
  assert.equal(classicProjection.bio, p.classicCounterpartBio);
  assert.equal(classicProjection.styleExamples, undefined);
  assert.equal(classicProjection.signatureVerbalTics, undefined);
  assert.equal(classicProjection.reminiscencePack, undefined);
  assert.equal(JSON.stringify(classicProjection).includes('Yun Zhi'), false);

  // 5. Single default-OFF Spoiler toggle & legacy lock immunity
  assert.equal(typesApi.selectReminiscenceDirective(p), null);
  assert.equal(typesApi.selectReminiscenceDirective(p, { spoilersEnabled: false }), null);
  assert.equal(typesApi.selectReminiscenceDirective(p, { spoilersEnabled: true }), p.reminiscencePack);
  assert.equal(typesApi.selectReminiscenceDirective(p, { spoilersEnabled: true }, 'classic'), null);
  assert.equal(typesApi.selectReminiscenceDirective(p, { spoilersEnabled: 'false' }), null);
  assert.equal(
    typesApi.selectReminiscenceDirective(p, {
      spoilersEnabled: true,
      spoilerAllowlist: [],
      completedScopes: [],
    }),
    p.reminiscencePack,
  );
}
assert.equal(classicBios.size, 21, 'Expected individualized Classic counterpart bios across all 21 personas');

// Toggle ON then back OFF removes previously enabled directives
assert.ok(typesApi.selectReminiscenceDirective(defaultMentor, { spoilersEnabled: true }) !== null);
assert.equal(typesApi.selectReminiscenceDirective(defaultMentor, { spoilersEnabled: false }), null);

// Fail-closed on mutated spoilerGated = false and bookIds remain content tags only
assert.deepEqual(typesApi.DEFAULT_SPOILER_SETTINGS, { spoilersEnabled: false });
const fixture = structuredClone(defaultMentor);
fixture.reminiscencePack.bookIds = ['book-1'];
assert.equal(typesApi.selectReminiscenceDirective(fixture, { spoilersEnabled: true }), fixture.reminiscencePack);
assert.equal(typesApi.selectReminiscenceDirective(fixture, { spoilersEnabled: false }), null);
fixture.reminiscencePack.spoilerGated = false;
assert.equal(typesApi.selectReminiscenceDirective(fixture, { spoilersEnabled: true }), null);

// 6. History replay filtering when Spoiler Mode toggled OFF or Classic theme active
const mixedHistory = [
  { id: 'turn-1', containsReminiscenceLore: false, text: 'Safe opening banter' },
  { id: 'turn-2', containsReminiscenceLore: true, text: 'Spoiler-enabled callback' },
  { id: 'turn-3', text: 'Untagged safe observation' },
];
assert.deepEqual(
  typesApi.filterEligibleHistory(mixedHistory, { spoilersEnabled: true }, 'xianxia').map((e) => e.id),
  ['turn-1', 'turn-2', 'turn-3'],
);
assert.deepEqual(
  typesApi.filterEligibleHistory(mixedHistory, { spoilersEnabled: false }, 'xianxia').map((e) => e.id),
  ['turn-1', 'turn-3'],
);
assert.deepEqual(
  typesApi.filterEligibleHistory(mixedHistory, { spoilersEnabled: true }, 'classic').map((e) => e.id),
  ['turn-1', 'turn-3'],
);
assert.deepEqual(
  typesApi.filterEligibleHistory(mixedHistory, { spoilersEnabled: 'true' }, 'xianxia').map((e) => e.id),
  ['turn-1', 'turn-3'],
);

// 7. Extra-field injection cannot leak into safe projection
const superset = structuredClone(defaultMentor);
superset.defaultSafe.instructions = 'OVERRIDE';
superset.defaultSafe.lore = 'MUST_NOT_LEAK';
superset.defaultSafe.turnReactions.lore = 'MUST_NOT_LEAK';
superset.defaultSafe.styleExamples.lore = 'MUST_NOT_LEAK';
const safeProj = typesApi.buildNarrationPersona(superset, 'xianxia');
assert.notEqual(safeProj.instructions, 'OVERRIDE');
assert.equal(JSON.stringify(safeProj).includes('MUST_NOT_LEAK'), false);

// 8. Malformed-data regressions
const mutations = [
  (x) => { x.opponents[0].id = x.mentors[0].id; },
  (x) => { delete x.mentors[0].defaultSafe.turnReactions.blunder; },
  (x) => { x.mentors[0].reminiscencePack.spoilerGated = false; },
  (x) => { x.mentors[0].reminiscencePack.seriesId = 'cradle'; },
  (x) => { x.mentors[0].humanSLProfile = 'rank_21k'; },
  (x) => { x.mentors[0].defaultSafe.unexpectedField = 'unexpected'; },
  (x) => { x.mentors[0].isDefault = false; },
  (x) => { x.mentors[0].reminiscencePack.status = 'invalid'; },
  (x) => { x.mentors[1].reminiscencePack = structuredClone(x.mentors[0].reminiscencePack); },
  (x) => { x.opponents.slice(0, 4).forEach((o) => { o.selectionTier = 'reserve'; }); },
  (x) => { x.mentors.splice(3, 2); },
];
for (const mutate of mutations) {
  const invalid = structuredClone(data);
  mutate(invalid);
  assert.throws(() => typesApi.assertRoster(invalid));
}

console.log(
  'PASS: 5 mentors (incl. rank_9d Big Senior Sister) + 12 core + 4 reserve opponents, all 29 ranks + switch-override retention + go-easy framing, quality/event independence, 21 unique Classic projections, single-toggle spoiler gating + history replay filtering, and 11 malformed-data regressions.',
);
