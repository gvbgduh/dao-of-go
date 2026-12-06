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
  assert.equal(api.selectReminiscenceDirective(p,{spoilersEnabled:true,spoilerAllowlist:[p.inspirationSource.seriesId]},{completedScopes:[]},'xianxia'),null);
}
// Synthetic reviewed scope: not an actual approved book or production payload.
const fixture=structuredClone(mentor);
fixture.reminiscencePack.status='reviewed_scope';
fixture.reminiscencePack.bookIds=['test-book'];
fixture.reminiscencePack.completionScopeId='test-scope';
const enabled={spoilersEnabled:true,spoilerAllowlist:['beyond-the-timescape']};
const completed={completedScopes:[{scopeId:'test-scope',seriesId:'beyond-the-timescape',bookIds:['test-book']}]};
assert.equal(api.selectReminiscenceDirective(fixture,enabled,completed,'xianxia'),fixture.reminiscencePack);
assert.equal(api.selectReminiscenceDirective(fixture,{...enabled,spoilersEnabled:false},completed,'xianxia'),null);
assert.equal(api.selectReminiscenceDirective(fixture,{...enabled,spoilerAllowlist:['cradle']},completed,'xianxia'),null);
assert.equal(api.selectReminiscenceDirective(fixture,enabled,{completedScopes:[]},'xianxia'),null);
assert.equal(api.selectReminiscenceDirective(fixture,enabled,completed,'classic'),null);
assert.equal(api.selectReminiscenceDirective(fixture,{...enabled,spoilersEnabled:'false'},completed,'xianxia'),null);
fixture.reminiscencePack.bookIds.push('another-book');
assert.equal(api.selectReminiscenceDirective(fixture,enabled,completed,'xianxia'),null);
fixture.reminiscencePack.bookIds=['test-book'];
assert.equal(api.selectReminiscenceDirective(fixture,enabled,{completedScopes:[{scopeId:'test-scope',seriesId:'cradle',bookIds:['test-book']}]},'xianxia'),null);
fixture.reminiscencePack.spoilerGated=false;
assert.equal(api.selectReminiscenceDirective(fixture,enabled,completed,'xianxia'),null);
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
  x=>x.mentors[0].reminiscencePack.status='reviewed_scope',
]) {
  const invalid=structuredClone(data); mutate(invalid);
  assert.throws(()=>api.assertRoster(invalid));
}
console.log('PASS: structural validation, all 29 ranks and override reset, quality/event coexistence, Classic/safe projection, spoiler gate matrix, eight malformed-data regressions.');
