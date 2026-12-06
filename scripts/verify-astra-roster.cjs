const fs = require('node:fs');
const assert = require('node:assert/strict');
const api = require(process.argv[2]);
const data = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
api.assertRoster(data);
const mentor = data.mentors[0];
assert.equal(api.resolveHumanSLProfile(mentor), 'rank_10k');
for (const rank of api.HUMAN_SL_PROFILES) assert.equal(api.resolveHumanSLProfile(mentor, rank), rank);
assert.equal(api.HUMAN_SL_PROFILES.length, 29);
assert.throws(() => api.resolveHumanSLProfile(mentor, 'rank_0k'));
assert.equal(api.resolveHumanSLProfile(mentor, null), 'rank_10k');
assert.deepEqual(api.resolveReactionContext({moveQuality:'blunder',capturedCount:8,isKoFight:true}), {quality:'blunder',event:'hugeCaptureOrKo'});
assert.deepEqual(api.resolveReactionContext({moveQuality:null,capturedCount:8,isKoFight:false}), {quality:null,event:'hugeCaptureOrKo'});
assert.deepEqual(api.resolveReactionContext({moveQuality:'good',capturedCount:0,isKoFight:false}), {quality:'good',event:null});
assert.throws(() => api.resolveReactionContext({moveQuality:null,capturedCount:-1,isKoFight:false}));
assert.throws(() => api.resolveReactionContext({moveQuality:null,capturedCount:0,isKoFight:false},0));
for (const p of [...data.mentors,...data.opponents]) {
  const safe = api.buildNarrationPersona(p,'xianxia');
  assert.equal(safe.inspirationSource,undefined);
  assert.equal(safe.reminiscencePack,undefined);
  const classic = api.buildNarrationPersona(p,'classic');
  assert.equal(classic.name,p.classicCounterpartName);
  assert.equal(classic.styleExamples,undefined);
  assert.equal(classic.reminiscencePack,undefined);
  assert.equal(api.selectReminiscenceDirective(p),null);
  assert.equal(api.selectReminiscenceDirective(p,{spoilersEnabled:false}),null);
  assert.equal(api.selectReminiscenceDirective(p,{spoilersEnabled:true}),p.reminiscencePack);
  assert.equal(api.selectReminiscenceDirective(p,{spoilersEnabled:true},'classic'),null);
  assert.equal(api.selectReminiscenceDirective(p,{spoilersEnabled:'false'}),null);
  // Legacy reading/allowlist fields cannot add a second gate.
  assert.equal(api.selectReminiscenceDirective(p,{spoilersEnabled:true,spoilerAllowlist:[],completedScopes:[]}),p.reminiscencePack);
}
assert.deepEqual(api.DEFAULT_SPOILER_SETTINGS,{spoilersEnabled:false});
const fixture=structuredClone(mentor);
fixture.reminiscencePack.bookIds=['content-tag-only'];
assert.equal(api.selectReminiscenceDirective(fixture,{spoilersEnabled:true}),fixture.reminiscencePack);
assert.equal(api.selectReminiscenceDirective(fixture,{spoilersEnabled:false}),null);
fixture.reminiscencePack.spoilerGated=false;
assert.equal(api.selectReminiscenceDirective(fixture,{spoilersEnabled:true}),null);
const superset=structuredClone(mentor);
superset.defaultSafe.instructions='OVERRIDE';
superset.defaultSafe.lore='MUST NOT LEAK';
superset.defaultSafe.turnReactions.lore='MUST NOT LEAK';
superset.defaultSafe.styleExamples.lore='MUST NOT LEAK';
const projection=api.buildNarrationPersona(superset,'xianxia');
assert.notEqual(projection.instructions,'OVERRIDE');
assert.equal(JSON.stringify(projection).includes('MUST NOT LEAK'),false);
for (const mutate of [
  x=>x.opponents[0].id=x.mentors[0].id,
  x=>delete x.mentors[0].defaultSafe.turnReactions.blunder,
  x=>x.mentors[0].reminiscencePack.spoilerGated=false,
  x=>x.mentors[0].reminiscencePack.seriesId='cradle',
  x=>x.mentors[0].humanSLProfile='rank_21k',
  x=>x.mentors[0].defaultSafe.unreviewedLore='unexpected',
  x=>x.mentors[0].isDefault=false,
  x=>x.mentors[0].reminiscencePack.status='invalid',
]) {
  const invalid=structuredClone(data); mutate(invalid);
  assert.throws(()=>api.assertRoster(invalid));
}
console.log('PASS: structural validation, all 29 ranks and override reset, quality/event coexistence, Classic/safe projection, single-toggle enable/disable and no-reading-lock regressions, eight malformed-data regressions.');
