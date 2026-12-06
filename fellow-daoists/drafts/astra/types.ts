/** Astra parallel proposal. Erasable TypeScript; no runtime dependencies. */
export const HUMAN_SL_PROFILES = [
  'rank_20k','rank_19k','rank_18k','rank_17k','rank_16k','rank_15k','rank_14k',
  'rank_13k','rank_12k','rank_11k','rank_10k','rank_9k','rank_8k','rank_7k',
  'rank_6k','rank_5k','rank_4k','rank_3k','rank_2k','rank_1k',
  'rank_1d','rank_2d','rank_3d','rank_4d','rank_5d','rank_6d','rank_7d','rank_8d','rank_9d',
] as const;
export type HumanSLProfile = typeof HUMAN_SL_PROFILES[number];
export const PLAYSTYLE_BIASES = ['territory','moyo','aggressive_fight','trickster','balanced'] as const;
export type PlaystyleBias = typeof PLAYSTYLE_BIASES[number];
export const TURN_REACTION_KEYS = ['brilliant','good','inaccuracy','mistake','blunder','hugeCaptureOrKo'] as const;
export type TurnReactionKey = typeof TURN_REACTION_KEYS[number];
export type MoveQuality = Exclude<TurnReactionKey,'hugeCaptureOrKo'>;
export const BACKDROP_IDS = ['astral-starry-void','dark-void-minimal','nine-serenities-abyss','moonlit-jade-pavilion','classic-obsidian-zen'] as const;
export type BackdropId = typeof BACKDROP_IDS[number];
export type ThemeMode = 'xianxia'|'classic';
export interface SpoilerSettings {
  readonly spoilersEnabled: boolean;
  readonly spoilerAllowlist: readonly string[]; // Existing contract: SERIES IDs.
}
export type InspirationSource =
  | { readonly kind:'original'; readonly seriesId:null; readonly archetypeNote:string }
  | { readonly kind:'inspired-by'; readonly seriesId:string; readonly archetypeNote:string };
export interface DefaultSafePersonaContent {
  readonly bio: string;
  readonly speechStyle: string;
  readonly signatureVerbalTics: readonly [string,string] | readonly [string,string,string];
  /** Behaviour directives, never a canned dialogue bank. */
  readonly turnReactions: Readonly<Record<TurnReactionKey,string>>;
  readonly styleExamples: Readonly<Record<TurnReactionKey,string>>;
  readonly sampleOpenerLine: string;
  readonly sampleBlunderRoast: string;
}
export interface ReminiscencePack {
  readonly seriesId: string;
  readonly spoilerGated: true; // Cannot declare an ungated pack.
  readonly promptDirective: string; // Editorial direction, never actual novel lore.
  readonly callbackThemes: readonly string[];
  readonly status: 'metadata_only'|'reviewed_scope';
  readonly bookIds: readonly string[];
  readonly completionScopeId: string|null;
}
/** Local completion acknowledgement binds a frozen scope to series + edition-specific books. */
export interface CompletedReadingScope {
  readonly scopeId: string;
  readonly seriesId: string;
  readonly bookIds: readonly string[];
}
export interface CuratedPersona {
  readonly id: string;
  readonly role: 'flow2_mentor'|'flow3_opponent';
  readonly isDefault: boolean;
  readonly selectionTier: 'core'|'reserve';
  readonly name: string;
  readonly title: string;
  readonly inspirationSource: InspirationSource;
  readonly classicCounterpartName: string;
  readonly classicCounterpartBio: string;
  /** Role preset only; resolve the session's explicit override before engine setup. */
  readonly humanSLProfile: HumanSLProfile;
  readonly playstyleBias: PlaystyleBias;
  readonly recommendedBackdrop: BackdropId;
  readonly dialogueMode: 'llm_generated';
  readonly examplesAreNonBinding: true;
  readonly defaultSafe: DefaultSafePersonaContent;
  readonly reminiscencePack: ReminiscencePack|null;
}
export interface CuratedRosterCatalog {
  readonly schemaVersion: 1;
  readonly spoilerPolicy: 'default_off_strict_separation';
  readonly dialoguePolicy: 'generated_from_directives_examples_only';
  readonly rankPolicy: 'persona_preset_with_player_override';
  readonly mentors: readonly CuratedPersona[];
  readonly opponents: readonly CuratedPersona[];
  readonly expansionRequests: readonly {
    id:string; seriesId:string; status:'source_review_required'; scope:string; notes:string;
  }[];
}

export function resolveHumanSLProfile(persona:CuratedPersona, override?:HumanSLProfile|null):HumanSLProfile {
  const effective = override ?? persona.humanSLProfile;
  if (!(HUMAN_SL_PROFILES as readonly string[]).includes(effective)) throw new Error('Invalid Human-SL rank');
  return effective;
}

/** Adapt already assessed quality; never grade moves here or replace quality with spectacle. */
export function resolveReactionContext(input:{moveQuality:MoveQuality|null; capturedCount:number; isKoFight:boolean}, largeCaptureThreshold=4) {
  if (!Number.isInteger(input.capturedCount) || input.capturedCount<0) throw new Error('Invalid captured count');
  if (!Number.isInteger(largeCaptureThreshold) || largeCaptureThreshold<1) throw new Error('Invalid capture threshold');
  return {
    quality:input.moveQuality,
    event: input.isKoFight || input.capturedCount>=largeCaptureThreshold ? 'hugeCaptureOrKo' as const : null,
  };
}

/** Eligible editorial metadata only. This is NOT a loader or authorisation for invented lore. */
export function selectReminiscenceDirective(persona:CuratedPersona, settings:SpoilerSettings,
  completion:{readonly completedScopes:readonly CompletedReadingScope[]}, theme:ThemeMode):ReminiscencePack|null {
  const pack=persona.reminiscencePack;
  if (theme!=='xianxia' || !pack || pack.spoilerGated!==true || settings.spoilersEnabled!==true) return null;
  if (persona.inspirationSource.kind!=='inspired-by' || persona.inspirationSource.seriesId!==pack.seriesId) return null;
  if (!settings.spoilerAllowlist.includes(pack.seriesId) || pack.status!=='reviewed_scope') return null;
  if (!pack.completionScopeId?.trim() || pack.bookIds.length===0 || pack.bookIds.some(id=>!id.trim())) return null;
  const uniqueBooks=new Set(pack.bookIds);
  if (uniqueBooks.size!==pack.bookIds.length) return null;
  const acknowledged=completion.completedScopes.some(scope=>
    scope.scopeId===pack.completionScopeId && scope.seriesId===pack.seriesId &&
    scope.bookIds.length===uniqueBooks.size && new Set(scope.bookIds).size===scope.bookIds.length &&
    scope.bookIds.every(id=>uniqueBooks.has(id)));
  return acknowledged ? pack : null;
}

function projectHooks(hooks:Readonly<Record<TurnReactionKey,string>>):Readonly<Record<TurnReactionKey,string>> {
  return {brilliant:hooks.brilliant,good:hooks.good,inaccuracy:hooks.inaccuracy,
    mistake:hooks.mistake,blunder:hooks.blunder,hugeCaptureOrKo:hooks.hugeCaptureOrKo};
}

/** Safe prompt projection only; never serialize the entire persona into an LLM request. */
export function buildNarrationPersona(persona:CuratedPersona, theme:ThemeMode) {
  const rule='Generate fresh dialogue from these style directions. Examples are non-binding demonstrations, not lines to recite. Use only provided Go facts and eligible match history; invent no novel facts or board tactics.';
  if (theme==='classic') return {
    name:persona.classicCounterpartName, bio:persona.classicCounterpartBio,
    role:persona.role, instructions:rule+' Use clear Go language without cultivation or novel references.',
  };
  return {
    name:persona.name, title:persona.title, role:persona.role,
    instructions:rule+' Use only this surface persona. Do not infer a canonical identity or retrieve lore.',
    bio:persona.defaultSafe.bio, speechStyle:persona.defaultSafe.speechStyle,
    signatureVerbalTics:persona.defaultSafe.signatureVerbalTics.slice(0,3),
    turnReactions:projectHooks(persona.defaultSafe.turnReactions),
    styleExamples:projectHooks(persona.defaultSafe.styleExamples),
    sampleOpenerLine:persona.defaultSafe.sampleOpenerLine,
    sampleBlunderRoast:persona.defaultSafe.sampleBlunderRoast,
  };
}

function fail(where:string):never { throw new Error('Invalid roster: '+where); }
function object(value:unknown, where:string):Record<string,unknown> {
  if (!value || typeof value!=='object' || Array.isArray(value)) fail(where);
  return value as Record<string,unknown>;
}
function exactKeys(value:Record<string,unknown>, keys:readonly string[], where:string) {
  if (Object.keys(value).length!==keys.length || keys.some(k=>!(k in value))) fail(where+' fields');
}
function text(value:unknown,where:string):asserts value is string {
  if (typeof value!=='string' || !value.trim()) fail(where);
}
function oneOf(value:unknown,choices:readonly unknown[],where:string) {
  if (!choices.includes(value)) fail(where);
}
function strings(value:unknown,where:string,min=0):asserts value is string[] {
  if (!Array.isArray(value) || value.length<min) fail(where);
  value.forEach((v:unknown)=>text(v,where));
}

/** Full structural checks for this draft, plus cross-field invariants. Does not audit prose for spoilers. */
export function assertRoster(value:unknown):asserts value is CuratedRosterCatalog {
  const root=object(value,'root');
  exactKeys(root,['schemaVersion','spoilerPolicy','dialoguePolicy','rankPolicy','mentors','opponents','expansionRequests'],'root');
  oneOf(root.schemaVersion,[1],'schemaVersion');
  oneOf(root.spoilerPolicy,['default_off_strict_separation'],'spoilerPolicy');
  oneOf(root.dialoguePolicy,['generated_from_directives_examples_only'],'dialoguePolicy');
  oneOf(root.rankPolicy,['persona_preset_with_player_override'],'rankPolicy');
  if (!Array.isArray(root.mentors) || root.mentors.length!==4 || !Array.isArray(root.opponents)) fail('role arrays');
  const ids=new Set<string>();
  let defaults=0, coreOpponents=0;
  for (const [role,list] of [['flow2_mentor',root.mentors],['flow3_opponent',root.opponents]] as const) {
    for (const raw of list) {
      const p=object(raw,'persona');
      exactKeys(p,['id','role','isDefault','selectionTier','name','title','inspirationSource','classicCounterpartName','classicCounterpartBio','humanSLProfile','playstyleBias','recommendedBackdrop','dialogueMode','examplesAreNonBinding','defaultSafe','reminiscencePack'],'persona');
      for (const k of ['id','name','title','classicCounterpartName','classicCounterpartBio']) text(p[k],k);
      const id=p.id as string;
      if (!/^[a-z][a-z0-9-]+$/.test(id) || ids.has(id)) fail('unique id');
      ids.add(id);
      oneOf(p.role,[role],'role');
      oneOf(p.isDefault,[true,false],'isDefault');
      oneOf(p.selectionTier,['core','reserve'],'selectionTier');
      if (p.isDefault) {
        if (role!=='flow2_mentor' || id!=='mentor-seventh-peak-master' || p.selectionTier!=='core') fail('default mentor');
        defaults++;
      }
      if (role==='flow3_opponent' && p.selectionTier==='core') coreOpponents++;
      oneOf(p.humanSLProfile,HUMAN_SL_PROFILES,'rank');
      oneOf(p.playstyleBias,PLAYSTYLE_BIASES,'bias');
      oneOf(p.recommendedBackdrop,BACKDROP_IDS,'backdrop');
      oneOf(p.dialogueMode,['llm_generated'],'dialogueMode');
      oneOf(p.examplesAreNonBinding,[true],'examplesAreNonBinding');
      const source=object(p.inspirationSource,'source');
      exactKeys(source,['kind','seriesId','archetypeNote'],'source');
      oneOf(source.kind,['original','inspired-by'],'source kind');
      text(source.archetypeNote,'source note');
      if (source.kind==='original') {
        if (source.seriesId!==null || p.reminiscencePack!==null) fail('original source');
      } else text(source.seriesId,'seriesId');
      const safe=object(p.defaultSafe,'defaultSafe');
      exactKeys(safe,['bio','speechStyle','signatureVerbalTics','turnReactions','styleExamples','sampleOpenerLine','sampleBlunderRoast'],'defaultSafe');
      for (const k of ['bio','speechStyle','sampleOpenerLine','sampleBlunderRoast']) text(safe[k],k);
      strings(safe.signatureVerbalTics,'tics',2);
      if (safe.signatureVerbalTics.length>3) fail('tics maximum');
      for (const field of ['turnReactions','styleExamples']) {
        const hooks=object(safe[field],field);
        exactKeys(hooks,TURN_REACTION_KEYS,field);
        TURN_REACTION_KEYS.forEach(k=>text(hooks[k],field+'.'+k));
      }
      if (p.reminiscencePack!==null) {
        const pack=object(p.reminiscencePack,'pack');
        exactKeys(pack,['seriesId','spoilerGated','promptDirective','callbackThemes','status','bookIds','completionScopeId'],'pack');
        text(pack.seriesId,'pack series');
        if (pack.seriesId!==source.seriesId || source.kind!=='inspired-by') fail('pack source mismatch');
        oneOf(pack.spoilerGated,[true],'spoilerGated');
        text(pack.promptDirective,'pack directive');
        strings(pack.callbackThemes,'callback themes',1);
        strings(pack.bookIds,'bookIds');
        if (new Set(pack.bookIds).size!==pack.bookIds.length) fail('duplicate bookIds');
        oneOf(pack.status,['metadata_only','reviewed_scope'],'pack status');
        if (pack.status==='reviewed_scope') {
          text(pack.completionScopeId,'completionScopeId');
          if (!pack.bookIds.length) fail('empty completion scope');
        } else if (pack.completionScopeId!==null || pack.bookIds.length!==0) fail('unreviewed scope');
      }
    }
  }
  if (defaults!==1 || coreOpponents<10 || coreOpponents>12) fail('roster counts');
  if (!Array.isArray(root.expansionRequests)) fail('expansionRequests');
  const requestIds=new Set<string>();
  root.expansionRequests.forEach((raw:unknown)=>{
    const request=object(raw,'expansion');
    exactKeys(request,['id','seriesId','status','scope','notes'],'expansion');
    for (const k of ['id','seriesId','scope','notes']) text(request[k],k);
    oneOf(request.status,['source_review_required'],'expansion status');
    const id=request.id as string;
    if (ids.has(id) || requestIds.has(id)) fail('duplicate expansion id');
    requestIds.add(id);
  });
}
