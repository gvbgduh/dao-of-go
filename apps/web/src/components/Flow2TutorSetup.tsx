import { useState, type ReactNode } from 'react';
import {
  BOARD_SIZES,
  DEFAULT_RECOMMENDATION_COUNT,
  HUMAN_SL_PROFILES,
  RECOMMENDATION_COUNT_OPTIONS,
} from '@dao-of-go/shared';
import type {
  BoardSize,
  CoachingFrequency,
  EngineMode,
  HumanSLProfile,
  ProceduralPersona,
  RecommendationProfile,
  RemarkStyle,
  RulesetPreset,
  StoneColor,
} from '@dao-of-go/shared';
import {
  resolveModelAndThinkingSelection,
  type BackdropId,
  type Flow2TutorSetupProps,
  type Flow3DuelSetupProps,
  type LocalHumanSetupProps,
} from './entryTypes';

type Setup =
  | { mode: 'tutor'; settings: Flow2TutorSetupProps }
  | {
      mode: 'duel';
      settings: Flow3DuelSetupProps;
      proceduralPersona: ProceduralPersona | null;
      opponentControls: ReactNode;
    }
  | { mode: 'human_local'; settings: LocalHumanSetupProps };

const rulesets: Record<RulesetPreset, string> = {
  chinese: 'Chinese Area (Default)',
  aga: 'AGA',
  japanese: 'Japanese Territory',
  new_zealand: 'New Zealand',
  tromp_taylor: 'Tromp-Taylor',
};
const rank = (profile: HumanSLProfile) => profile.replace('rank_', '');
export const backdrops = {
  'starry-void': 'Astral Starry Void', 'dark-void': 'Dark Void Minimal',
  'nine-serenities': 'Nine Serenities Abyss', 'jade-pavilion': 'Moonlit Jade Pavilion',
  'obsidian-zen': 'Classic Obsidian Zen',
};

export const classicBackdrops: Record<BackdropId, string> = {
  'starry-void': 'Starry Night',
  'dark-void': 'Minimal Dark',
  'nine-serenities': 'Deep Abyss',
  'jade-pavilion': 'Lantern Pavilion',
  'obsidian-zen': 'Obsidian Studio',
};

export function MatchSetup(props: Setup) {
  const { mode, settings } = props;
  const duel = mode === 'duel';
  const humanLocal = mode === 'human_local';
  const tutor = mode === 'tutor';
  const classic = settings.themeMode === 'classic';
  const [boardSize, setSize] = useState<BoardSize>(settings.defaultBoardSize ?? (duel ? 13 : 9));
  const [all, setAll] = useState(false);
  const [personaId, setPersona] = useState('');
  const [override, setOverride] = useState<HumanSLProfile | ''>('');
  const [playerColor, setPlayerColor] = useState<StoneColor>('B');
  const [handicap, setHandicap] = useState(0);
  const [rulesetPreset, setRuleset] = useState<RulesetPreset>('chinese');
  const [manualKomi, setManualKomi] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const defaultKomi = rulesetPreset === 'tromp_taylor'
    ? '7.5'
    : handicap >= 2
      ? '0.5'
      : rulesetPreset === 'japanese'
        ? '6.5'
        : '7.5';
  const komi = manualKomi ?? defaultKomi;
  const parsedKomi = Number(komi);
  const validKomi = Number.isFinite(parsedKomi) && Math.abs(parsedKomi * 2 - Math.round(parsedKomi * 2)) < 1e-9;
  const [frequency, setFrequency] = useState<CoachingFrequency>(tutor ? 'active' : 'mistakes_only');
  const [remarkStyle, setRemarkStyle] = useState<RemarkStyle>('standard');
  const [recommendationCount, setRecommendationCount] = useState<number>(DEFAULT_RECOMMENDATION_COUNT);
  const [recommendationProfile, setRecommendationProfile] = useState<RecommendationProfile>('superhuman');
  const [enrichedAnalysis, setEnrichedAnalysis] = useState(true);
  const [engine, setEngine] = useState<EngineMode | null>(null);
  const [providerId, setProvider] = useState('');
  const [model, setModel] = useState('');
  const [customModel, setCustomModel] = useState(false);
  const [thinking, setThinking] = useState('');
  const providers = settings.providersInfo?.providers ?? [];
  const provider = providers.find(p => p.enabled && p.providerId === providerId)
    ?? providers.find(p => p.enabled && ['agy', 'codex'].includes(p.providerId))
    ?? providers.find(p => p.enabled && p.providerId === 'offline_demo');
  const modelOptions = provider?.availableModels ?? [];
  const resolvedModel = resolveModelAndThinkingSelection(
    model,
    thinking,
    modelOptions,
    provider?.defaultModel,
  );
  const selectedModelOption = resolvedModel.matchedOption;
  const thinkingOptions = selectedModelOption?.supportedThinkingLevels
    ?? (provider?.supportsThinkingLevel ? ['low', 'medium', 'high'] : []);
  const usingCustomModel = customModel || (model !== '' && resolvedModel.isCustom);
  const engineMode = engine ?? (settings.providersInfo?.kataGoAvailable ? 'katago_human_sl' : 'offline_demo');
  const personas = humanLocal
    ? [...(settings.roster?.mentors ?? []), ...(settings.roster?.opponents ?? [])]
    : duel
      ? settings.roster?.opponents.filter(p => all || p.selectionTier === 'core')
      : settings.roster?.mentors;
  const persona = personas?.find(p => p.id === personaId) ?? personas?.find(p => p.isDefault) ?? personas?.[0];
  const proceduralPersona = props.mode === 'duel' ? props.proceduralPersona : null;
  const selectedPersona = proceduralPersona ?? persona;
  const canGoEasy = tutor && Boolean(persona) &&
    HUMAN_SL_PROFILES.indexOf(persona!.humanSLProfile) > HUMAN_SL_PROFILES.indexOf('rank_15k');
  const role = humanLocal ? 'Referee' : duel ? 'Opponent' : 'Mentor';
  const heading = humanLocal
    ? (classic ? 'Local 2-Player Match' : 'Pass & Play Courtyard')
    : duel
      ? (classic ? 'Match setup' : 'Challenge Hall Arena')
      : (classic ? 'Guided training' : 'Warm Courtyard Training');

  return <form className={'glass-panel match-setup ' + (duel || humanLocal ? 'arena' : 'courtyard')} onSubmit={e => {
    e.preventDefault();
    if (!validKomi) {
      setFormError('Komi must be a whole or half number (e.g. 7.5, 6.5, 0.5, -7.5).');
      return;
    }
    setFormError('');
    if (!selectedPersona || !provider || settings.creating) return;
    const effectiveThinking = provider.supportsThinkingLevel && thinkingOptions.length > 0
      ? thinking || null
      : null;
    settings.onCreateGame({
      boardSize,
      handicap,
      opponentMode: humanLocal ? 'human_local' : 'ai',
      ...(humanLocal ? {} : { playerColor }),
      rulesetPreset,
      proceduralPersona,
      komi: parsedKomi,
      personaId: selectedPersona.id,
      explicitRankOverride: humanLocal ? null : (override || null),
      humanSLProfile: humanLocal ? selectedPersona.humanSLProfile : (override || selectedPersona.humanSLProfile),
      engineMode,
      coachingFrequency: frequency,
      remarkStyle,
      recommendationCount,
      recommendationProfile,
      enrichedAnalysis,
      aiConfig: {
        providerId: provider.providerId,
        model: model.trim() || null,
        thinkingLevel: effectiveThinking,
      },
    });
  }}>
    <header className="flex items-start justify-between gap-3">
      <h2 className="min-w-0 flex-1">{heading}</h2>
      <button type="button" className="min-h-[44px] shrink-0" onClick={settings.onClose}>✕ Close</button>
    </header>
    <fieldset><legend>{humanLocal ? 'Choose your referee & commentator' : duel ? 'Choose your opponent' : 'Choose your mentor'}</legend>
      <div className="fieldset-stack">
      {props.mode === 'duel' && props.opponentControls}
      {!proceduralPersona && <>
        {duel && <label>Opponent pool<select value={all ? 'all' : 'core'} onChange={e => setAll(e.target.value === 'all')}>
          <option value="core">Core opponents</option><option value="all">All opponents</option></select></label>}
        <label>{role}<select value={persona?.id ?? ''} onChange={e => setPersona(e.target.value)}>
          {!persona && <option value=''>{classic ? role : 'Loading roster…'}</option>}
          {personas?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        {persona && <article className="glass-card persona">
          <small>
            {humanLocal
              ? 'Referee & Commentator'
              : `${duel ? 'Opponent' : 'Teaching mentor'} · ${rank(persona.humanSLProfile)} · ${persona.playstyleBias.replaceAll('_', ' ')}`}
          </small>
          <h3>{duel && <span className="versus">You <i>vs.</i> </span>}{persona.name}</h3><p>{persona.title}</p><p>{persona.bio}</p>
        </article>}
        {canGoEasy && persona && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Gentle pacing shortcut">
            <button
              type="button"
              className="min-h-[44px]"
              aria-pressed={override !== ''}
              onClick={() => setOverride(override === 'rank_18k' ? '' : 'rank_18k')}
            >
              {override
                ? `${classic ? 'Gentle pace' : 'Going easy'} (${rank(override)}) · Reset to ${rank(persona.humanSLProfile)}`
                : (classic ? 'Play gently (Beginner · 18k)' : 'Senior, please go easy on me (18k)')}
            </button>
            {(['rank_20k', 'rank_18k', 'rank_15k', 'rank_12k'] as const).map(presetRank => (
              <button
                key={presetRank}
                type="button"
                className="min-h-[44px]"
                aria-pressed={override === presetRank}
                onClick={() => setOverride(override === presetRank ? '' : presetRank)}
              >
                {rank(presetRank)}
              </button>
            ))}
          </div>
        )}
      </>}
      </div>
    </fieldset>
    <fieldset><legend>Match settings</legend><div className="field-grid">
      <label>{duel ? 'Arena board size' : 'Board size'}<select value={boardSize} onChange={e => setSize(Number(e.target.value) as BoardSize)}>
        {(duel ? [...BOARD_SIZES].reverse() : BOARD_SIZES).map(n => <option key={n} value={n}>{n}×{n}{tutor && n === 9 ? ' · Recommended' : ''}</option>)}</select></label>
      {!humanLocal && (
        <label>{duel ? 'Challenge rank override' : 'Rank override'}<select value={override} onChange={e => setOverride(e.target.value as typeof override)}>
          <option value="">{role} Default{selectedPersona ? ` (${rank(selectedPersona.humanSLProfile)})` : ''}</option>{HUMAN_SL_PROFILES.map(r => <option key={r} value={r}>{rank(r)}</option>)}</select></label>
      )}
      {tutor && persona && override && HUMAN_SL_PROFILES.indexOf(override) < HUMAN_SL_PROFILES.indexOf(persona.humanSLProfile) &&
        <p className="full-field">{classic ? 'Your mentor will play at the selected rank.' : '“Please go easy.” Your mentor agrees to leave the thunderbolts at home.'}</p>}
      <label>Ruleset<select value={rulesetPreset} onChange={e => setRuleset(e.target.value as RulesetPreset)}>
        {Object.entries(rulesets).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      {!humanLocal && (
        <label>Your color<select value={playerColor} onChange={e => setPlayerColor(e.target.value === 'W' ? 'W' : 'B')}>
          <option value="B">Black (moves first)</option>
          <option value="W">White (+komi)</option>
        </select></label>
      )}
      <label>Handicap<select value={handicap} onChange={e => setHandicap(Number(e.target.value))}>{[0,2,3,4].map(n => <option key={n}>{n}</option>)}</select></label>
      <label>Komi<input required type="number" step="0.5" min="-99.5" max="99.5" list="komi-presets" value={komi} onChange={e => { setFormError(''); setManualKomi(e.target.value); }}/>
        <datalist id="komi-presets">{['7.5','6.5','0.5','-7.5'].map(n => <option key={n} value={n}/>)}</datalist></label>
      {handicap >= 2 && (
        <p className="full-field" role="note">
          {humanLocal
            ? `Black begins with ${handicap} handicap stones; White plays the first turn.`
            : playerColor === 'B'
              ? `You play Black with ${handicap} handicap stones; the AI plays White's opening move.`
              : `The AI starts with ${handicap} Black handicap stones; you play White's opening move.`}
        </p>
      )}
      {!humanLocal && handicap < 2 && playerColor === 'W' && (
        <p className="full-field" role="note">
          You play White (+{komi} komi); the AI plays Black&apos;s opening move.
        </p>
      )}
      {formError && <p className="full-field" role="alert">{formError}</p>}
      <label>{humanLocal ? 'Referee commentary' : duel ? 'Coaching cap' : 'Coaching frequency'}<select value={frequency} onChange={e => setFrequency(e.target.value as CoachingFrequency)}>
        <option value="active">Active</option><option value="mistakes_only">Mistakes only</option><option value="on_demand">On demand</option><option value="off">Off — no automatic turn remarks</option></select></label>
      <label>Remark style<select value={remarkStyle} onChange={e => setRemarkStyle(e.target.value === 'short_subtext' ? 'short_subtext' : 'standard')}>
        <option value="standard">Standard — full replies</option>
        <option value="short_subtext">Short &amp; Witty — punchy subtext</option>
      </select></label>
      <label>Recommendation level<select value={recommendationProfile} onChange={e => {
        const val = e.target.value;
        setRecommendationProfile(val === 'superhuman' ? 'superhuman' : val as HumanSLProfile);
      }}>
        <option value="superhuman">Superhuman (KataGo default)</option>
        {HUMAN_SL_PROFILES.map(r => <option key={r} value={r}>{rank(r)} (Human-SL)</option>)}
      </select></label>
      <label>Recommended moves<select value={recommendationCount} onChange={e => setRecommendationCount(Number(e.target.value))}>
        {RECOMMENDATION_COUNT_OPTIONS.map(n => (
          <option key={n} value={n}>
            {n === DEFAULT_RECOMMENDATION_COUNT ? `${n} moves (default)` : `${n} moves`}
          </option>
        ))}
      </select></label>
      {(props.mode === 'duel' || props.mode === 'human_local') && <label>Arena backdrop<select value={props.settings.selectedBackdrop} onChange={e => props.settings.onBackdropChange(e.target.value as BackdropId)}>
        {Object.entries(classic ? classicBackdrops : backdrops).map(([id,name]) => <option key={id} value={id}>{name}</option>)}</select></label>}
    </div></fieldset>
    <fieldset><legend>Engine &amp; narration</legend><div className="field-grid">
      <label>Engine mode<select value={engineMode} onChange={e => setEngine(e.target.value as EngineMode)}>
        <option value="katago_human_sl">KataGo + Human-SL</option><option value="katago_standard">KataGo Standard</option><option value="offline_demo">Offline Demo</option></select></label>
      {settings.providersInfo?.kataGoAvailable === false && <p>Install local KataGo weights with <code>npm run setup:katago</code>.</p>}
      <label>AI provider<select value={provider?.providerId ?? ''} onChange={e => { setProvider(e.target.value); setModel(''); setCustomModel(false); setThinking(''); }}>
        {!provider && <option value="">Choose an available provider</option>}
        {providers.map(p => <option key={p.providerId} value={p.providerId} disabled={!p.enabled}>{p.providerId} · {p.status.replaceAll('_', ' ')}</option>)}</select></label>
      <button type="button" className="min-h-[44px]" disabled={settings.probingProviders} onClick={settings.onProbeProviders}>{settings.probingProviders ? 'Probing…' : 'Probe CLIs'}</button>
      <label>Model
        <select
          key={provider?.providerId ?? 'none'}
          value={usingCustomModel ? '__custom__' : model}
          onChange={e => {
            const val = e.target.value;
            if (val === '__custom__') {
              setCustomModel(true);
            } else {
              setCustomModel(false);
              setModel(val);
              const nextOpts = val
                ? (modelOptions.find(m => m.id === val)?.supportedThinkingLevels ?? [])
                : (resolveModelAndThinkingSelection('', '', modelOptions, provider?.defaultModel).matchedOption?.supportedThinkingLevels ?? []);
              if (thinking && !nextOpts.includes(thinking)) {
                setThinking('');
              }
            }
          }}
        >
          <option value="">Provider default{provider?.defaultModel ? ` (${provider.defaultModel})` : ''}</option>
          {modelOptions.map(opt => (
            <option key={opt.id} value={opt.id}>{opt.label === opt.id ? opt.id : `${opt.label} (${opt.id})`}</option>
          ))}
          <option value="__custom__">Custom model ID…</option>
        </select>
      </label>
      {usingCustomModel && (
        <label>Custom model ID
          <input value={model} placeholder={provider?.defaultModel ?? 'Enter model ID'} onChange={e => setModel(e.target.value)}/>
        </label>
      )}
      {provider?.supportsThinkingLevel && thinkingOptions.length > 0 && (
        <label>Reasoning Level
          <select value={thinking} onChange={e => setThinking(e.target.value)}>
            <option value="">
              Provider default{!model && resolvedModel.inferredThinkingLevel ? ` (${resolvedModel.inferredThinkingLevel})` : ''}
            </option>
            {thinkingOptions.map(v => <option key={v} value={v}>{v}</option>)}
          </select>
        </label>
      )}
      <label className="full-field spoiler min-h-[44px]"><input type="checkbox" checked={enrichedAnalysis} onChange={e => setEnrichedAnalysis(e.target.checked)}/> Enriched Analysis</label>
      <p className="full-field">Explain move ideas, compare alternatives and explore likely replies. Uses more AI tokens and may take longer for detailed questions. Hidden recommendations stay hidden.</p>
    </div></fieldset>
    <fieldset><legend>Atmosphere</legend>
      <div className="fieldset-stack">
        <label>Prose<select value={settings.themeMode} onChange={e => settings.onThemeModeChange(e.target.value === 'classic' ? 'classic' : 'xianxia')}>
          <option value="xianxia">Xianxia</option><option value="classic">Classic</option></select></label>
        <label className="spoiler"><input type="checkbox" checked={settings.spoilersEnabled} onChange={e => settings.onSpoilersEnabledChange(e.target.checked)}/> Spoiler Mode</label>
        <p>Off by default for zero spoilers. Turn on for lore reminiscences without reading-log locks.</p>
      </div>
    </fieldset>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="min-h-[44px]" onClick={settings.onClose}>Cancel</button>
      <button className="primary-action min-h-[44px]" disabled={settings.creating || !selectedPersona || !provider}>{settings.creating ? 'Opening match…' :
        humanLocal
          ? (classic ? 'Start 2-Player Match' : 'Begin Pass & Play')
          : duel
            ? (classic ? 'Start Match' : 'Enter Challenge Arena')
            : (classic ? 'Start Guided Match' : 'Begin Guided Cultivation')}</button>
    </div>
  </form>;
}

export function Flow2TutorSetup(settings: Flow2TutorSetupProps) {
  return <MatchSetup mode="tutor" settings={settings}/>;
}
