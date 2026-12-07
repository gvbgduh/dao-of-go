import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { HUMAN_SL_PROFILES } from '@dao-of-go/shared';
import type {
  AiProviderStatus,
  CoachingFrequency,
  EngineMode,
  GameSettings,
  HumanSLProfile,
  ThemeMode,
  UpdateSettingsRequest,
} from '@dao-of-go/shared';
import type { AppearanceTheme, BackdropId } from './entryTypes';
import { backdrops, classicBackdrops } from './Flow2TutorSetup';
import type { MatchSettingsDrawerProps, QualityTier } from './matchTypes';

type ThinkingLevel = '' | 'low' | 'medium' | 'high';

interface SettingsDraft {
  readonly providerId: string;
  readonly model: string;
  readonly thinkingLevel: ThinkingLevel;
  readonly personaId: string;
  readonly rankOverride: HumanSLProfile | '';
  readonly engineMode: EngineMode;
  readonly coachingFrequency: CoachingFrequency;
  readonly theme: ThemeMode;
  readonly spoilersEnabled: boolean;
}

const THINKING_LEVELS: readonly Exclude<ThinkingLevel, ''>[] = ['low', 'medium', 'high'];

const ENGINE_OPTIONS: readonly { readonly value: EngineMode; readonly label: string }[] = [
  { value: 'katago_human_sl', label: 'KataGo + Human-SL' },
  { value: 'katago_standard', label: 'KataGo Standard' },
  { value: 'offline_demo', label: 'Offline Demo' },
];

const COACHING_OPTIONS: readonly { readonly value: CoachingFrequency; readonly label: string }[] = [
  { value: 'active', label: 'Active — tips every turn' },
  { value: 'mistakes_only', label: 'Mistakes only' },
  { value: 'on_demand', label: 'On demand (Ask)' },
];

const STATUS_LABELS: Record<AiProviderStatus['status'], string> = {
  ready: 'ready',
  passed: 'passed',
  auth_required: 'auth required',
  isolation_failed: 'isolation failed',
  not_installed: 'not installed',
  timeout: 'timeout',
  execution_failed: 'execution failed',
  schema_failed: 'schema failed',
  unconfigured: 'unconfigured',
};

const rankLabel = (profile: HumanSLProfile): string => profile.replace('rank_', '');

function toThinkingLevel(value: string | null): ThinkingLevel {
  return value === 'low' || value === 'medium' || value === 'high' ? value : '';
}

function isRank(value: string): value is HumanSLProfile {
  return (HUMAN_SL_PROFILES as readonly string[]).includes(value);
}

function isEngineMode(value: string): value is EngineMode {
  return value === 'katago_human_sl' || value === 'katago_standard' || value === 'offline_demo';
}

function isCoaching(value: string): value is CoachingFrequency {
  return value === 'active' || value === 'mistakes_only' || value === 'on_demand';
}

function isBackdrop(value: string): value is BackdropId {
  return Object.hasOwn(backdrops, value);
}

function draftFromSettings(settings: GameSettings): SettingsDraft {
  return {
    providerId: settings.aiConfig.providerId,
    model: settings.aiConfig.model ?? '',
    thinkingLevel: toThinkingLevel(settings.aiConfig.thinkingLevel),
    personaId: settings.personaId,
    rankOverride: settings.explicitRankOverride ?? '',
    engineMode: settings.engineMode,
    coachingFrequency: settings.coachingFrequency,
    theme: settings.theme,
    spoilersEnabled: settings.spoilerSettings.spoilersEnabled,
  };
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

function tint(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

const fieldStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '.3rem',
  fontSize: '.8rem',
  color: 'var(--text-secondary)',
};

const controlStyle: CSSProperties = {
  minHeight: 40,
  padding: '.4rem .6rem',
  borderRadius: '.6rem',
  border: '1px solid var(--border-glass)',
  background: 'var(--bg-elevated)',
  color: 'var(--text-primary)',
  font: 'inherit',
  fontSize: '.9rem',
  width: '100%',
  boxSizing: 'border-box',
};

const buttonBase: CSSProperties = {
  minHeight: 40,
  minWidth: 40,
  padding: '.4rem .8rem',
  borderRadius: '.6rem',
  border: '1px solid var(--border-glass)',
  background: 'transparent',
  color: 'var(--text-primary)',
  font: 'inherit',
  fontWeight: 600,
  cursor: 'pointer',
};

const noteStyle: CSSProperties = { margin: 0, fontSize: '.75rem', color: 'var(--text-muted)', lineHeight: 1.45 };

function Section(props: { readonly title: string; readonly children: ReactNode; readonly hint?: string }) {
  return (
    <fieldset
      style={{
        margin: 0,
        padding: '.75rem',
        border: '1px solid var(--border-glass)',
        borderRadius: '.85rem',
        display: 'flex',
        flexDirection: 'column',
        gap: '.65rem',
        minWidth: 0,
      }}
    >
      <legend style={{ padding: '0 .35rem', fontSize: '.72rem', fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--accent-azure)' }}>
        {props.title}
      </legend>
      {props.hint && <p style={noteStyle}>{props.hint}</p>}
      {props.children}
    </fieldset>
  );
}

function Segmented<T extends string>(props: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly onChange: (value: T) => void;
}) {
  return (
    <div style={fieldStyle}>
      <span>{props.label}</span>
      <div role="radiogroup" aria-label={props.label} style={{ display: 'flex', gap: '.35rem', flexWrap: 'wrap' }}>
        {props.options.map(option => {
          const active = option.value === props.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => { if (!active) props.onChange(option.value); }}
              style={{
                ...buttonBase,
                flex: '1 1 0',
                borderColor: active ? 'var(--accent-azure)' : 'var(--border-glass)',
                background: active ? tint('var(--accent-azure)', 16) : 'transparent',
                color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function MatchSettingsDrawer(props: MatchSettingsDrawerProps) {
  return props.open ? <OpenMatchSettingsDrawer {...props} key={props.snapshot.gameId} /> : null;
}

function OpenMatchSettingsDrawer(props: MatchSettingsDrawerProps) {
  const {
    onClose,
    snapshot,
    roster,
    providersInfo,
    probingProviders,
    onProbeProviders,
    saving,
    onSaveSettings,
    appearance,
    onAppearanceChange,
    backdrop,
    onBackdropChange,
    quality,
    onQualityChange,
  } = props;

  const settings = snapshot.settings;
  const [openingBaseline] = useState(() => ({ settings, draft: draftFromSettings(settings) }));
  const [edits, setEdits] = useState<Partial<SettingsDraft>>({});
  const dirtyFields: ReadonlySet<keyof SettingsDraft> = new Set(Object.keys(edits) as (keyof SettingsDraft)[]);
  const serverDraft = settings === openingBaseline.settings ? openingBaseline.draft : draftFromSettings(settings);
  const draft = { ...serverDraft, ...edits };
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    panelRef.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const personas = useMemo(
    () => [...(roster?.mentors ?? []), ...(roster?.opponents ?? [])],
    [roster],
  );
  const providers = providersInfo?.providers ?? [];
  const selectedProvider = providers.find(p => p.providerId === draft.providerId) ?? null;
  const selectedPersona = personas.find(p => p.id === draft.personaId) ?? null;

  function buildPatch(): Omit<UpdateSettingsRequest, 'expectedGameRevision'> {
    const next: { -readonly [K in keyof Omit<UpdateSettingsRequest, 'expectedGameRevision'>]: Omit<UpdateSettingsRequest, 'expectedGameRevision'>[K] } = {};
    const { aiConfig } = settings;
    const providerId = dirtyFields.has('providerId') ? draft.providerId : aiConfig.providerId;
    const model = dirtyFields.has('model') ? draft.model.trim() || null : aiConfig.model;
    const thinkingLevel = dirtyFields.has('thinkingLevel') ? draft.thinkingLevel || null : aiConfig.thinkingLevel;
    if (providerId !== aiConfig.providerId || model !== aiConfig.model || thinkingLevel !== aiConfig.thinkingLevel) {
      next.aiConfig = { providerId, model, thinkingLevel };
    }
    const override = draft.rankOverride === '' ? null : draft.rankOverride;
    if (dirtyFields.has('personaId') && draft.personaId !== settings.personaId) next.personaId = draft.personaId;
    if (dirtyFields.has('rankOverride') && override !== settings.explicitRankOverride) next.explicitRankOverride = override;
    if (next.personaId !== undefined || next.explicitRankOverride !== undefined) {
      const effective = override ?? selectedPersona?.humanSLProfile ?? settings.humanSLProfile;
      if (effective !== settings.humanSLProfile) next.humanSLProfile = effective;
    }
    if (dirtyFields.has('engineMode') && draft.engineMode !== settings.engineMode) next.engineMode = draft.engineMode;
    if (dirtyFields.has('coachingFrequency') && draft.coachingFrequency !== settings.coachingFrequency) next.coachingFrequency = draft.coachingFrequency;
    if (dirtyFields.has('theme') && draft.theme !== settings.theme) next.theme = draft.theme;
    if (dirtyFields.has('spoilersEnabled') && draft.spoilersEnabled !== settings.spoilerSettings.spoilersEnabled) {
      next.spoilerSettings = { spoilersEnabled: draft.spoilersEnabled };
    }
    return next;
  }

  const patch = buildPatch();

  const dirty = Object.keys(patch).length > 0;

  const update = (changes: Partial<SettingsDraft>) => {
    setEdits(prev => ({ ...prev, ...changes }));
    setSavedAt(null);
    setSaveError(null);
  };

  const apply = async () => {
    if (!dirty || saving) return;
    setSaveError(null);
    const ok = await onSaveSettings(patch);
    if (ok) {
      setEdits(current => {
        const remaining = { ...current };
        for (const field of dirtyFields) {
          if (current[field] === edits[field]) delete remaining[field];
        }
        return remaining;
      });
      setSavedAt(Date.now());
    } else {
      setSaveError('Settings were not saved. The game may have advanced — review and try again.');
    }
  };

  const currentProviderMissing = !providers.some(p => p.providerId === draft.providerId);
  const currentPersonaMissing = !personas.some(p => p.id === draft.personaId);

  return (
    <div
      className="match-settings-backdrop"
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 70,
        display: 'flex',
        justifyContent: 'flex-end',
        background: 'color-mix(in srgb, var(--bg-canvas) 50%, transparent)',
        backdropFilter: 'blur(3px)',
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="match-settings-title"
        tabIndex={-1}
        className="match-settings-drawer"
        style={{
          width: 'min(26rem, 100%)',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-surface-strong)',
          borderLeft: '1px solid var(--border-glass)',
          boxShadow: 'var(--shadow-glass)',
          color: 'var(--text-primary)',
          backdropFilter: 'blur(16px)',
          outline: 'none',
          paddingTop: 'env(safe-area-inset-top)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <header style={{ display: 'flex', alignItems: 'center', gap: '.5rem', padding: '.85rem 1rem', borderBottom: '1px solid var(--border-glass)' }}>
          <h2 id="match-settings-title" style={{ margin: 0, fontSize: '1.05rem', flex: 1 }}>Match settings</h2>
          <button type="button" onClick={onClose} aria-label="Close settings" style={{ ...buttonBase, padding: 0, width: 40 }}>✕</button>
        </header>

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '.9rem' }}>
          <Section title="Immediate visuals" hint="These apply instantly on this device — no server round-trip.">
            <Segmented<AppearanceTheme>
              label="Pavilion"
              value={appearance}
              options={[
                { value: 'azure-dark', label: 'Azure Dark Pavilion' },
                { value: 'azure-light', label: 'Azure Light Pavilion' },
              ]}
              onChange={onAppearanceChange}
            />
            <label style={fieldStyle}>
              Backdrop
              <select
                value={backdrop}
                onChange={event => {
                  if (isBackdrop(event.target.value)) onBackdropChange(event.target.value);
                }}
                style={controlStyle}
              >
                {Object.entries(draft.theme === 'classic' ? classicBackdrops : backdrops).map(([id, name]) => (
                  <option key={id} value={id}>{name}</option>
                ))}
              </select>
            </label>
            <Segmented<QualityTier>
              label="GPU"
              value={quality}
              options={[
                { value: 'high', label: 'High' },
                { value: 'mobile', label: 'Low' },
              ]}
              onChange={onQualityChange}
            />
          </Section>

          <Section title="AI provider">
            <div style={{ display: 'flex', gap: '.5rem', alignItems: 'flex-end' }}>
              <label style={{ ...fieldStyle, flex: 1, minWidth: 0 }}>
                Provider
                <select
                  value={draft.providerId}
                  onChange={event => update({ providerId: event.target.value, model: '', thinkingLevel: '' })}
                  style={controlStyle}
                >
                  {currentProviderMissing && (
                    <option value={draft.providerId}>{draft.providerId} · current</option>
                  )}
                  {providers.map(p => (
                    <option key={p.providerId} value={p.providerId} disabled={!p.enabled}>
                      {p.providerId} · {STATUS_LABELS[p.status]}{!p.enabled ? ' (unavailable)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" onClick={onProbeProviders} disabled={probingProviders} style={{ ...buttonBase, opacity: probingProviders ? 0.6 : 1 }}>
                {probingProviders ? 'Probing…' : 'Probe CLIs'}
              </button>
            </div>
            {selectedProvider && !selectedProvider.enabled && (
              <p style={{ ...noteStyle, color: 'var(--accent-rose)' }}>
                {selectedProvider.providerId} is {STATUS_LABELS[selectedProvider.status]}
                {selectedProvider.reason ? ` — ${selectedProvider.reason}` : ''}. Pick an available provider or probe again.
              </p>
            )}
            <label style={fieldStyle}>
              Model (optional)
              <input
                value={draft.model}
                placeholder={selectedProvider?.defaultModel ?? 'Provider default'}
                onChange={event => update({ model: event.target.value })}
                style={controlStyle}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            {selectedProvider?.supportsThinkingLevel && (
              <label style={fieldStyle}>
                Thinking Level
                <select
                  value={draft.thinkingLevel}
                  onChange={event => update({ thinkingLevel: toThinkingLevel(event.target.value) })}
                  style={controlStyle}
                >
                  <option value="">Provider default</option>
                  {THINKING_LEVELS.map(level => (
                    <option key={level} value={level}>{level}</option>
                  ))}
                </select>
              </label>
            )}
          </Section>

          <Section title="Persona & challenge">
            <label style={fieldStyle}>
              Mentor / Opponent
              <select value={draft.personaId} onChange={event => update({ personaId: event.target.value })} style={controlStyle}>
                {currentPersonaMissing && <option value={draft.personaId}>{draft.theme === 'classic' ? (snapshot.settings.flow === 'duel' ? 'Opponent' : 'Mentor') : draft.personaId}</option>}
                {(roster?.mentors.length ?? 0) > 0 && (
                  <optgroup label="Mentors">
                    {roster?.mentors.map(p => (
                      <option key={p.id} value={p.id}>{p.name} · {rankLabel(p.humanSLProfile)}</option>
                    ))}
                  </optgroup>
                )}
                {(roster?.opponents.length ?? 0) > 0 && (
                  <optgroup label="Opponents">
                    {roster?.opponents.map(p => (
                      <option key={p.id} value={p.id}>{p.name} · {rankLabel(p.humanSLProfile)}</option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            {selectedPersona && <p style={noteStyle}>{selectedPersona.title}</p>}
            <label style={fieldStyle}>
              Rank Override
              <select
                value={draft.rankOverride}
                onChange={event => update({ rankOverride: isRank(event.target.value) ? event.target.value : '' })}
                style={controlStyle}
              >
                <option value="">
                  Persona Default{selectedPersona ? ` (${rankLabel(selectedPersona.humanSLProfile)})` : ''}
                </option>
                {HUMAN_SL_PROFILES.map(profile => (
                  <option key={profile} value={profile}>{rankLabel(profile)}</option>
                ))}
              </select>
            </label>
            <p style={noteStyle}>An explicit rank override persists across persona switches. Choose Persona Default to follow each persona's own strength.</p>
          </Section>

          <Section title="Engine & coaching">
            <label style={fieldStyle}>
              Engine Mode
              <select
                value={draft.engineMode}
                onChange={event => {
                  if (isEngineMode(event.target.value)) update({ engineMode: event.target.value });
                }}
                style={controlStyle}
              >
                {ENGINE_OPTIONS.map(option => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            {providersInfo?.kataGoAvailable === false && draft.engineMode !== 'offline_demo' && (
              <p style={{ ...noteStyle, color: 'var(--accent-amber)' }}>KataGo is not detected on this host; the server may fall back to Offline Demo.</p>
            )}
            <label style={fieldStyle}>
              Coaching Frequency
              <select
                value={draft.coachingFrequency}
                onChange={event => {
                  if (isCoaching(event.target.value)) update({ coachingFrequency: event.target.value });
                }}
                style={controlStyle}
              >
                {COACHING_OPTIONS.map(option => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
          </Section>

          <Section title="Atmosphere">
            <Segmented<ThemeMode>
              label="Prose"
              value={draft.theme}
              options={[
                { value: 'xianxia', label: 'Xianxia' },
                { value: 'classic', label: 'Classic' },
              ]}
              onChange={value => update({ theme: value })}
            />
            <label style={{ display: 'flex', alignItems: 'center', gap: '.6rem', minHeight: 40, cursor: 'pointer', fontSize: '.9rem' }}>
              <input
                type="checkbox"
                checked={draft.spoilersEnabled}
                onChange={event => update({ spoilersEnabled: event.target.checked })}
                style={{ width: 20, height: 20, accentColor: 'var(--accent-azure)' }}
              />
              Spoiler Mode
              <span
                style={{
                  marginLeft: 'auto',
                  fontSize: '.72rem',
                  fontWeight: 700,
                  padding: '.1rem .5rem',
                  borderRadius: 999,
                  color: draft.spoilersEnabled ? 'var(--accent-amber)' : 'var(--accent-emerald)',
                  border: `1px solid ${tint(draft.spoilersEnabled ? 'var(--accent-amber)' : 'var(--accent-emerald)', 45)}`,
                }}
              >
                {draft.spoilersEnabled ? 'ON' : 'OFF'}
              </span>
            </label>
            <p style={noteStyle}>
              OFF (default) keeps every line spoiler-free. ON unlocks lore callbacks and reminiscent banter immediately — no reading logs or extra locks.
            </p>
          </Section>
        </div>

        <footer style={{ display: 'flex', flexDirection: 'column', gap: '.45rem', padding: '.85rem 1rem', borderTop: '1px solid var(--border-glass)' }}>
          {savedAt !== null && !dirty && (
            <p role="status" style={{ ...noteStyle, color: 'var(--accent-emerald)' }}>Match settings saved.</p>
          )}
          {saveError && <p role="alert" style={{ ...noteStyle, color: 'var(--accent-rose)' }}>{saveError}</p>}
          <div style={{ display: 'flex', gap: '.5rem' }}>
            <button type="button" onClick={onClose} style={{ ...buttonBase, flex: '0 0 auto' }}>Close</button>
            <button
              type="button"
              onClick={() => void apply()}
              disabled={!dirty || saving || (selectedProvider !== null && !selectedProvider.enabled)}
              style={{
                ...buttonBase,
                flex: 1,
                borderColor: 'var(--accent-azure)',
                background: tint('var(--accent-azure)', dirty ? 24 : 8),
                opacity: !dirty || saving ? 0.6 : 1,
                cursor: !dirty || saving ? 'not-allowed' : 'pointer',
              }}
            >
              {saving ? 'Applying…' : dirty ? 'Apply Match Settings' : 'No changes to apply'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
