import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import {
  DEFAULT_RECOMMENDATION_COUNT,
  HUMAN_SL_PROFILES,
  normalizeRecommendationCount,
  RECOMMENDATION_COUNT_OPTIONS,
} from '@dao-of-go/shared';
import type {
  AiProviderStatus,
  BackupStatusResponse,
  CoachingFrequency,
  EngineMode,
  GameSettings,
  HumanSLProfile,
  PublicRosterSummary,
  RecommendationProfile,
  RemarkStyle,
  ThemeMode,
  UpdateSettingsRequest,
} from '@dao-of-go/shared';
import { fetchBackupStatus, fetchRoster, triggerBackupRun } from '../api/client';
import { resolveModelAndThinkingSelection, type AppearanceTheme, type BackdropId } from './entryTypes';
import { backdrops, classicBackdrops } from './Flow2TutorSetup';
import type { MatchSettingsDrawerProps, QualityTier } from './matchTypes';

type ThinkingLevel = '' | 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';

interface SettingsDraft {
  readonly providerId: string;
  readonly model: string;
  readonly thinkingLevel: ThinkingLevel;
  readonly personaId: string;
  readonly rankOverride: HumanSLProfile | '';
  readonly engineMode: EngineMode;
  readonly coachingFrequency: CoachingFrequency;
  readonly remarkStyle: RemarkStyle;
  readonly recommendationCount: number;
  readonly recommendationProfile: RecommendationProfile;
  readonly enrichedAnalysis: boolean;
  readonly theme: ThemeMode;
  readonly spoilersEnabled: boolean;
}

const THINKING_LEVELS: readonly Exclude<ThinkingLevel, ''>[] = ['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];

const ENGINE_OPTIONS: readonly { readonly value: EngineMode; readonly label: string }[] = [
  { value: 'katago_human_sl', label: 'KataGo + Human-SL' },
  { value: 'katago_standard', label: 'KataGo Standard' },
  { value: 'offline_demo', label: 'Offline Demo' },
];

const COACHING_OPTIONS: readonly { readonly value: CoachingFrequency; readonly label: string }[] = [
  { value: 'active', label: 'Active — comment every turn' },
  { value: 'mistakes_only', label: 'Mistakes only' },
  { value: 'on_demand', label: 'On demand (Ask / notes)' },
  { value: 'off', label: 'Off — no automatic turn remarks' },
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
  return value === 'none' || value === 'low' || value === 'medium' || value === 'high' || value === 'xhigh' || value === 'max' || value === 'ultra'
    ? value
    : '';
}

function isRank(value: string): value is HumanSLProfile {
  return (HUMAN_SL_PROFILES as readonly string[]).includes(value);
}

function isEngineMode(value: string): value is EngineMode {
  return value === 'katago_human_sl' || value === 'katago_standard' || value === 'offline_demo';
}

function isCoaching(value: string): value is CoachingFrequency {
  return value === 'active' || value === 'mistakes_only' || value === 'on_demand' || value === 'off';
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
    remarkStyle: settings.remarkStyle ?? 'standard',
    recommendationCount: normalizeRecommendationCount(settings.recommendationCount),
    recommendationProfile: settings.recommendationProfile ?? 'superhuman',
    enrichedAnalysis: settings.enrichedAnalysis ?? true,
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
  minHeight: 44,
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
  minHeight: 44,
  minWidth: 44,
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
    sgfUrl,
    metrics,
    gestureStats,
  } = props;

  const settings = snapshot.settings;
  const isHumanLocal = settings.opponentMode === 'human_local';
  const [openingBaseline] = useState(() => ({ settings, draft: draftFromSettings(settings) }));
  const [edits, setEdits] = useState<Partial<SettingsDraft>>({});
  const dirtyFields: ReadonlySet<keyof SettingsDraft> = new Set(Object.keys(edits) as (keyof SettingsDraft)[]);
  const serverDraft = settings === openingBaseline.settings ? openingBaseline.draft : draftFromSettings(settings);
  const draft = { ...serverDraft, ...edits };
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<BackupStatusResponse | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [backupActionError, setBackupActionError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const refreshBackup = () => {
      fetchBackupStatus({ signal: controller.signal })
        .then(status => { if (!controller.signal.aborted) setBackupStatus(status); })
        .catch(() => {});
    };
    refreshBackup();
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') refreshBackup();
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      controller.abort();
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, []);
  useEffect(() => {
    if (!backupStatus?.inProgress) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      fetchBackupStatus({ signal: controller.signal })
        .then(status => { if (!controller.signal.aborted) setBackupStatus(status); })
        .catch(() => {});
    }, 2000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [backupStatus?.inProgress]);

  async function runManualBackup() {
    setBackingUp(true);
    setBackupActionError(null);
    try {
      const updated = await triggerBackupRun();
      setBackupStatus(updated);
    } catch (cause) {
      setBackupActionError(cause instanceof Error ? cause.message : 'Backup failed.');
      try {
        setBackupStatus(await fetchBackupStatus());
      } catch {}
    } finally {
      setBackingUp(false);
    }
  }

  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement;
    }
    panelRef.current?.focus();
    return () => {
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusables = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(el => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) {
        event.preventDefault();
        panelRef.current.focus();
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === panelRef.current || !panelRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !panelRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const needsDraftRoster = draft.theme !== settings.theme || draft.spoilersEnabled !== settings.spoilerSettings.spoilersEnabled;
  const draftRosterKey = `${draft.theme}/${draft.spoilersEnabled}`;
  const [draftProjection, setDraftProjection] = useState<{ key: string; roster: PublicRosterSummary } | null>(null);
  useEffect(() => {
    if (!needsDraftRoster) return;
    const controller = new AbortController();
    fetchRoster({ theme: draft.theme, spoilersEnabled: draft.spoilersEnabled, signal: controller.signal })
      .then(projected => {
        if (!controller.signal.aborted) setDraftProjection({ key: draftRosterKey, roster: projected });
      })
      .catch(() => { /* Fall back to current roster until applied or retried. */ });
    return () => controller.abort();
  }, [needsDraftRoster, draft.theme, draft.spoilersEnabled, draftRosterKey]);

  const activeRoster = needsDraftRoster
    ? (draftProjection?.key === draftRosterKey ? draftProjection.roster : roster)
    : roster;

  const personas = useMemo(
    () => [...(activeRoster?.mentors ?? []), ...(activeRoster?.opponents ?? [])],
    [activeRoster],
  );
  const providers = providersInfo?.providers ?? [];
  const selectedProvider = providers.find(p => p.providerId === draft.providerId) ?? null;
  const modelOptions = selectedProvider?.availableModels ?? [];
  const resolvedModel = resolveModelAndThinkingSelection(
    draft.model,
    draft.thinkingLevel,
    modelOptions,
    selectedProvider?.defaultModel,
  );
  const selectedModelOption = resolvedModel.matchedOption;
  const thinkingOptions = selectedModelOption?.supportedThinkingLevels ?? THINKING_LEVELS;
  const [customModelMode, setCustomModelMode] = useState(() =>
    Boolean(settings.aiConfig.model) &&
    resolveModelAndThinkingSelection(
      settings.aiConfig.model ?? '',
      settings.aiConfig.thinkingLevel ?? '',
      modelOptions,
      selectedProvider?.defaultModel,
    ).isCustom,
  );
  const usingCustomModel = customModelMode || (draft.model !== '' && resolvedModel.isCustom);
  const displayModelValue = usingCustomModel ? '__custom__' : resolvedModel.baseModelId;
  const displayThinkingValue: ThinkingLevel = draft.thinkingLevel
    ? draft.thinkingLevel
    : resolvedModel.baseModelId && resolvedModel.baseModelId !== draft.model
      ? toThinkingLevel(resolvedModel.inferredThinkingLevel)
      : '';
  const selectedPersona = personas.find(p => p.id === draft.personaId) ?? null;

  const recCountOptions = (RECOMMENDATION_COUNT_OPTIONS as readonly number[]).includes(draft.recommendationCount)
    ? RECOMMENDATION_COUNT_OPTIONS
    : [...RECOMMENDATION_COUNT_OPTIONS, draft.recommendationCount].sort((a, b) => a - b);

  function buildPatch(): Omit<UpdateSettingsRequest, 'expectedGameRevision'> {
    const next: { -readonly [K in keyof Omit<UpdateSettingsRequest, 'expectedGameRevision'>]: Omit<UpdateSettingsRequest, 'expectedGameRevision'>[K] } = {};
    const { aiConfig } = settings;
    const providerId = dirtyFields.has('providerId') ? draft.providerId : aiConfig.providerId;
    const model = dirtyFields.has('model')
      ? (draft.model.trim() || null)
      : dirtyFields.has('thinkingLevel') &&
          aiConfig.model !== null &&
          resolvedModel.baseModelId &&
          resolvedModel.baseModelId !== aiConfig.model
        ? resolvedModel.baseModelId
        : aiConfig.model;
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
    if (dirtyFields.has('remarkStyle') && draft.remarkStyle !== (settings.remarkStyle ?? 'standard')) next.remarkStyle = draft.remarkStyle;
    if (dirtyFields.has('recommendationCount') && draft.recommendationCount !== normalizeRecommendationCount(settings.recommendationCount)) {
      next.recommendationCount = draft.recommendationCount;
    }
    if (dirtyFields.has('recommendationProfile') && draft.recommendationProfile !== (settings.recommendationProfile ?? 'superhuman')) {
      next.recommendationProfile = draft.recommendationProfile;
    }
    if (dirtyFields.has('enrichedAnalysis') && draft.enrichedAnalysis !== (settings.enrichedAnalysis ?? true)) {
      next.enrichedAnalysis = draft.enrichedAnalysis;
    }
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
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 id="match-settings-title" style={{ margin: 0, fontSize: '1.05rem' }}>Match settings</h2>
            <div style={{ fontSize: '.72rem', color: 'var(--text-muted)', textTransform: 'capitalize' }}>
              {isHumanLocal ? '2P · Pass & Play' : snapshot.settings.flow === 'tutor' ? 'Flow 2 · Guided Tutor' : snapshot.settings.flow === 'duel' ? 'Flow 3 · Duel' : 'Flow 1 · Codex'} · {snapshot.rules.boardSize}×{snapshot.rules.boardSize}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close settings" style={{ ...buttonBase, padding: 0, width: 44 }}>✕</button>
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
            {(metrics || sgfUrl || gestureStats) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '.45rem', paddingTop: '.2rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '.5rem', flexWrap: 'wrap' }}>
                  {metrics && (
                    <span style={{ fontSize: '.75rem', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                      3D Telemetry: {metrics.fps} FPS · p95 {Math.round(metrics.p95)} ms
                    </span>
                  )}
                  {sgfUrl && (
                    <a
                      href={sgfUrl}
                      download={`${snapshot.gameId}.sgf`}
                      style={{
                        ...buttonBase,
                        marginLeft: 'auto',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        textDecoration: 'none',
                      }}
                    >
                      Export .sgf
                    </a>
                  )}
                </div>
                {gestureStats && (
                  <details style={{ fontSize: '.72rem', color: 'var(--text-muted)' }}>
                    <summary style={{ cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>
                      Tap diagnostics ({gestureStats.accepted} accepted)
                    </summary>
                    <dl style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '.2rem .75rem', margin: '.25rem 0 0', fontVariantNumeric: 'tabular-nums' }}>
                      <dt>Accepted taps</dt><dd style={{ margin: 0 }}>{gestureStats.accepted}</dd>
                      <dt>Movement exceeded</dt><dd style={{ margin: 0 }}>{gestureStats.moved}</dd>
                      <dt>Intersection changed</dt><dd style={{ margin: 0 }}>{gestureStats.boundary}</dd>
                      <dt>Position reset</dt><dd style={{ margin: 0 }}>{gestureStats.reset}</dd>
                      <dt>Pointer cancelled</dt><dd style={{ margin: 0 }}>{gestureStats.cancelled}</dd>
                      <dt>Overlay intercepted</dt><dd style={{ margin: 0 }}>{gestureStats.obscured}</dd>
                      <dt>Controller busy</dt><dd style={{ margin: 0 }}>{gestureStats.busy}</dd>
                    </dl>
                  </details>
                )}
              </div>
            )}
          </Section>

          <Section title="AI provider">
            <div style={{ display: 'flex', gap: '.5rem', alignItems: 'flex-end' }}>
              <label style={{ ...fieldStyle, flex: 1, minWidth: 0 }}>
                Provider
                <select
                  value={draft.providerId}
                  onChange={event => {
                    setCustomModelMode(false);
                    update({ providerId: event.target.value, model: '', thinkingLevel: '' });
                  }}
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
              Model
              <select
                value={displayModelValue}
                onChange={event => {
                  const value = event.target.value;
                  if (value === '__custom__') {
                    setCustomModelMode(true);
                  } else {
                    setCustomModelMode(false);
                    const nextOpts = value
                      ? (modelOptions.find(m => m.id === value)?.supportedThinkingLevels ?? THINKING_LEVELS)
                      : (resolveModelAndThinkingSelection('', '', modelOptions, selectedProvider?.defaultModel).matchedOption?.supportedThinkingLevels ?? THINKING_LEVELS);
                    const preserveThinking =
                      displayThinkingValue && nextOpts.includes(displayThinkingValue)
                        ? displayThinkingValue
                        : '';
                    update({ model: value, thinkingLevel: preserveThinking });
                  }
                }}
                style={controlStyle}
              >
                <option value="">
                  Provider default{selectedProvider?.defaultModel ? ` (${selectedProvider.defaultModel})` : ''}
                </option>
                {modelOptions.map(opt => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label === opt.id ? opt.id : `${opt.label} (${opt.id})`}
                  </option>
                ))}
                <option value="__custom__">Custom model ID…</option>
              </select>
            </label>
            {usingCustomModel && (
              <label style={fieldStyle}>
                Custom model ID
                <input
                  value={draft.model}
                  placeholder={selectedProvider?.defaultModel ?? 'Enter model ID'}
                  onChange={event => update({ model: event.target.value })}
                  style={controlStyle}
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
            )}
            {selectedProvider?.supportsThinkingLevel && thinkingOptions.length > 0 && (
              <label style={fieldStyle}>
                Reasoning Level
                <select
                  value={displayThinkingValue}
                  onChange={event => update({ thinkingLevel: toThinkingLevel(event.target.value) })}
                  style={controlStyle}
                >
                  <option value="">
                    Provider default{!draft.model && resolvedModel.inferredThinkingLevel ? ` (${resolvedModel.inferredThinkingLevel})` : ''}
                  </option>
                  {thinkingOptions.map(level => (
                    <option key={level} value={level}>{level}</option>
                  ))}
                </select>
              </label>
            )}
          </Section>

          <Section title={isHumanLocal ? 'Referee & commentator' : 'Persona & challenge'}>
            <label style={fieldStyle}>
              {isHumanLocal ? 'Referee / Commentator' : 'Mentor / Opponent'}
              <select value={draft.personaId} onChange={event => update({ personaId: event.target.value })} style={controlStyle}>
                {currentPersonaMissing && <option value={draft.personaId}>{draft.theme === 'classic' ? (isHumanLocal ? 'Referee' : snapshot.settings.flow === 'duel' ? 'Opponent' : 'Mentor') : draft.personaId}</option>}
                {(activeRoster?.mentors.length ?? 0) > 0 && (
                  <optgroup label="Mentors">
                    {activeRoster?.mentors.map(p => (
                      <option key={p.id} value={p.id}>
                        {isHumanLocal ? p.name : `${p.name} · ${rankLabel(p.humanSLProfile)}`}
                      </option>
                    ))}
                  </optgroup>
                )}
                {(activeRoster?.opponents.length ?? 0) > 0 && (
                  <optgroup label="Opponents">
                    {activeRoster?.opponents.map(p => (
                      <option key={p.id} value={p.id}>
                        {isHumanLocal ? p.name : `${p.name} · ${rankLabel(p.humanSLProfile)}`}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            {selectedPersona && <p style={noteStyle}>{selectedPersona.title}</p>}
            {!isHumanLocal && snapshot.settings.flow !== 'duel' && selectedPersona &&
              HUMAN_SL_PROFILES.indexOf(selectedPersona.humanSLProfile) > HUMAN_SL_PROFILES.indexOf('rank_15k') && (
              <button
                type="button"
                aria-pressed={draft.rankOverride !== ''}
                onClick={() => update({ rankOverride: draft.rankOverride === 'rank_18k' ? '' : 'rank_18k' })}
                style={{
                  ...buttonBase,
                  width: '100%',
                  borderColor: draft.rankOverride ? 'var(--accent-emerald)' : 'var(--border-glass)',
                  background: draft.rankOverride ? tint('var(--accent-emerald)', 16) : 'transparent',
                }}
              >
                {draft.rankOverride
                  ? `Going easy (${rankLabel(draft.rankOverride)}) · Restore ${rankLabel(selectedPersona.humanSLProfile)}`
                  : (draft.theme === 'classic' ? 'Play gently (Beginner · 18k)' : 'Senior, please go easy on me (18k)')}
              </button>
            )}
            {!isHumanLocal && (
              <>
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
              </>
            )}
          </Section>

          <Section title="Engine & commentary">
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
              {isHumanLocal ? 'Referee Commentary' : 'Coaching Frequency'}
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
            <p style={noteStyle}>
              {isHumanLocal
                ? 'On demand stays silent unless you attach a note to Place; Off skips all automatic turn calls. Explicit Ask, Hint, and Review always work.'
                : 'On demand keeps opponent turn banter without unsolicited coaching; Off skips all automatic turn LLM calls for instant AI moves. Explicit Ask, Hint, and Review always work.'}
            </p>
            <Segmented<RemarkStyle>
              label="Remark Style"
              value={draft.remarkStyle}
              options={[
                { value: 'standard', label: 'Standard' },
                { value: 'short_subtext', label: 'Short & Witty' },
              ]}
              onChange={value => update({ remarkStyle: value })}
            />
            <p style={noteStyle}>
              Orthogonal to commentary frequency — Short &amp; Witty keeps turn remarks and explicit Ask answers crisp and punchy with subtle subtext (even when automatic commentary is Off).
            </p>
            <label style={fieldStyle}>
              Recommendation Level
              <select
                value={draft.recommendationProfile}
                onChange={event => {
                  const val = event.target.value;
                  update({ recommendationProfile: val === 'superhuman' ? 'superhuman' : (isRank(val) ? val : 'superhuman') });
                }}
                style={controlStyle}
              >
                <option value="superhuman">Superhuman (KataGo default)</option>
                {HUMAN_SL_PROFILES.map(profile => (
                  <option key={profile} value={profile}>{rankLabel(profile)} (Human-SL)</option>
                ))}
              </select>
            </label>
            <p style={noteStyle}>
              Independent of mentor/opponent rank — e.g., play an 18k mentor while viewing 9d or Superhuman board hints (default: Superhuman).
            </p>
            {draft.engineMode !== 'katago_human_sl' && draft.recommendationProfile !== 'superhuman' && (
              <p style={{ ...noteStyle, color: 'var(--accent-amber)' }}>
                Human-SL rank recommendations require Engine Mode set to KataGo + Human-SL.
              </p>
            )}
            <label style={fieldStyle}>
              Recommended Moves
              <select
                value={draft.recommendationCount}
                onChange={event => update({ recommendationCount: Number(event.target.value) })}
                style={controlStyle}
              >
                {recCountOptions.map(n => (
                  <option key={n} value={n}>
                    {n === 1 ? '1 move' : n === DEFAULT_RECOMMENDATION_COUNT ? `${n} moves (default)` : `${n} moves`}
                  </option>
                ))}
              </select>
            </label>
            <p style={noteStyle}>
              Controls how many grade-colored candidate rings appear when Recommend is on (Gold → Purple → Blue → Green → Grey → Light Red → Dark Red).
            </p>
            <label style={{ display: 'flex', alignItems: 'center', gap: '.6rem', minHeight: 44, cursor: 'pointer', fontSize: '.9rem' }}>
              <input
                type="checkbox"
                checked={draft.enrichedAnalysis}
                onChange={event => update({ enrichedAnalysis: event.target.checked })}
                style={{ width: 20, height: 20, accentColor: 'var(--accent-azure)' }}
              />
              Enriched Analysis
              <span
                style={{
                  marginLeft: 'auto',
                  fontSize: '.72rem',
                  fontWeight: 700,
                  padding: '.1rem .5rem',
                  borderRadius: 999,
                  color: draft.enrichedAnalysis ? 'var(--accent-emerald)' : 'var(--text-muted)',
                  border: `1px solid ${tint(draft.enrichedAnalysis ? 'var(--accent-emerald)' : 'var(--border-glass)', 45)}`,
                }}
              >
                {draft.enrichedAnalysis ? 'ON' : 'OFF'}
              </span>
            </label>
            <p style={noteStyle}>
              Explain move ideas, compare alternatives and explore likely replies. Uses more AI tokens and may take longer for detailed questions. Hidden recommendations stay hidden.
            </p>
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
            <label style={{ display: 'flex', alignItems: 'center', gap: '.6rem', minHeight: 44, cursor: 'pointer', fontSize: '.9rem' }}>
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

          {backupStatus?.configured && (
            <Section title="Backup">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '.5rem', flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <p style={{ ...noteStyle, color: backupStatus.warning ? 'var(--accent-amber)' : 'var(--text-primary)', fontWeight: 600 }}>
                    {backupStatus.warning
                      ? backupStatus.warning
                      : backupStatus.inProgress || backingUp
                        ? 'Backup in progress…'
                        : backupStatus.pendingChanges
                          ? 'Pending changes ready to back up'
                          : 'Private backup up to date'}
                  </p>
                  <p style={noteStyle}>
                    Last backup: {backupStatus.lastSuccessAt ? new Date(backupStatus.lastSuccessAt).toLocaleString() : 'none yet'}
                    {backupActionError ? ` · ${backupActionError}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void runManualBackup()}
                  disabled={backingUp || backupStatus.inProgress}
                  style={{
                    ...buttonBase,
                    borderColor: backupStatus.warning ? 'var(--accent-amber)' : 'var(--border-glass)',
                    opacity: backingUp || backupStatus.inProgress ? 0.6 : 1,
                  }}
                >
                  {backingUp || backupStatus.inProgress ? 'Backing up…' : backupStatus.warning ? 'Retry Backup' : 'Back Up Now'}
                </button>
              </div>
            </Section>
          )}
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
