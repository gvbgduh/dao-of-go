import { lazy, useEffect, useRef, useState } from 'react';
import { BookOpen, Gem, Swords, Sprout, Users } from 'lucide-react';
import type { BackupStatusResponse, BoardSize, GameListSummary, ProvidersListResponse, PublicRosterSummary, ThemeMode } from '@dao-of-go/shared';
import { createGame, deleteGame, fetchBackupStatus, fetchGames, fetchHealth, fetchProviders, fetchRoster, probeProviders, triggerBackupRun } from '../api/client';
import type { AppearanceTheme, BackdropId, Flow2TutorSetupProps } from './entryTypes';
import { LazyViewBoundary } from './LazyViewBoundary';
import { SavedGamesLedger } from './SavedGamesLedger';

const CodexView = lazy(() => import('./codex/CodexView').then((m) => ({ default: m.CodexView })));
import { Flow2TutorSetup } from './Flow2TutorSetup';
import { Flow3DuelSetup } from './Flow3DuelSetup';
import { LocalHumanSetup } from './LocalHumanSetup';

type SetupFlow = 'flow2' | 'flow3' | 'local2p';
type CodexTarget = { readonly section?: 'lessons' | 'pavilion'; readonly lessonId?: string };

export interface EntryHubProps {
  readonly initialSetupFlow?: SetupFlow | null;
  readonly initialBoardSize?: BoardSize;
  readonly onOpenCodex?: (target?: CodexTarget) => void;
  readonly onOpenInsights?: (target?: { readonly tab?: 'home' | 'reviews' | 'progress' | 'memories' | 'journal'; readonly gameId?: string }) => void;
  readonly themeMode?: ThemeMode;
  readonly onThemeModeChange?: (theme: ThemeMode) => void;
  appearance: AppearanceTheme;
  onAppearanceChange: (value: AppearanceTheme) => void;
  backdrop: BackdropId;
  onBackdropChange: (value: BackdropId) => void;
  onOpenGame: (id: string, review: boolean, moveNumber?: number) => void;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Request failed. Please try again.';
}

export function EntryHub(props: EntryHubProps) {
  const [activeSetup, setActiveSetup] = useState<SetupFlow | null>(props.initialSetupFlow ?? null);
  const [localCodex, setLocalCodex] = useState<CodexTarget | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  function closeSetup() {
    setActiveSetup(null);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (!activeSetup) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) closeSetup();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeSetup]);
  const [localTheme, setLocalTheme] = useState<ThemeMode>('xianxia');
  const theme = props.themeMode ?? localTheme;
  const setTheme = props.onThemeModeChange ?? setLocalTheme;
  const [spoilers, setSpoilers] = useState(false);
  const [size, setSize] = useState<BoardSize | undefined>(props.initialBoardSize);
  const [games, setGames] = useState<readonly GameListSummary[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [gamesError, setGamesError] = useState<string | null>(null);
  const [rosterResult, setRoster] = useState<{ key: string; roster: PublicRosterSummary } | null>(null);
  const [providers, setProviders] = useState<ProvidersListResponse | null>(null);
  const [health, setHealth] = useState<boolean | null>(null);
  const [backupStatus, setBackupStatus] = useState<BackupStatusResponse | null>(null);
  const [retryingBackup, setRetryingBackup] = useState(false);
  const [backupRetryError, setBackupRetryError] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [rosterError, setRosterError] = useState('');
  const [retry, setRetry] = useState(0);
  const createLock = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const rosterKey = theme + String(spoilers);
  const roster = rosterResult?.key === rosterKey ? rosterResult.roster : null;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true); setGamesError(null);
    fetchGames({ signal }).then(setGames).catch(e => { if (!signal.aborted) setGamesError(message(e)); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refresh]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setRosterError('');
    fetchRoster({ theme, spoilersEnabled: spoilers, signal }).then(result => setRoster({ key: rosterKey, roster: result }))
      .catch(e => { if (!signal.aborted) setRosterError(message(e)); });
    return () => controller.abort();
  }, [theme, spoilers, rosterKey, retry]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetchHealth({ signal }).then(h => setHealth(h.kataGoAvailable)).catch(() => {});
    fetchProviders({ signal }).then(setProviders).catch(e => { if (!signal.aborted) setError(message(e)); });
    const refreshBackup = () => {
      fetchBackupStatus({ signal }).then(setBackupStatus).catch(() => {});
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
  }, [retry]);
  useEffect(() => {
    if (!backupStatus?.inProgress) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      fetchBackupStatus({ signal: controller.signal }).then(setBackupStatus).catch(() => {});
    }, 2000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [backupStatus?.inProgress]);
  async function retryBackup() {
    setRetryingBackup(true);
    setBackupRetryError(null);
    try {
      const updated = await triggerBackupRun();
      setBackupStatus(updated);
    } catch (e) {
      setBackupRetryError(message(e));
      try {
        setBackupStatus(await fetchBackupStatus());
      } catch {}
    } finally {
      setRetryingBackup(false);
    }
  }
  async function probe() {
    setProbing(true); setError('');
    try { await probeProviders(); setProviders(await fetchProviders()); }
    catch (e) { setError(message(e)); }
    finally { setProbing(false); }
  }
  async function start(flow: 'duel' | 'tutor', options: Parameters<Flow2TutorSetupProps['onCreateGame']>[0]) {
    if (createLock.current) return;
    createLock.current = true;
    setCreating(true); setError('');
    try {
      const game = await createGame({ ...options, flow, theme, spoilerSettings: { spoilersEnabled: spoilers } });
      if (!mountedRef.current) return;
      props.onOpenGame(game.gameId, false);
    } catch (e) {
      if (mountedRef.current) setError(message(e));
    } finally {
      createLock.current = false;
      if (mountedRef.current) setCreating(false);
    }
  }
  async function handleDeleteGame(gameId: string) {
    setError('');
    try {
      await deleteGame(gameId);
      setGames(prev => prev.filter(g => g.gameId !== gameId));
    } catch (e) {
      setError(message(e));
    }
  }
  const shared = { onClose: closeSetup, roster, providersInfo: providers, probingProviders: probing, onProbeProviders: probe,
    themeMode: theme, spoilersEnabled: spoilers, onThemeModeChange: setTheme, onSpoilersEnabledChange: setSpoilers, creating };
  const classic = theme === 'classic';
  const portals = [
    { id: 'flow1', badge: 'Flow 1', title: 'Interactive Codex', hint: 'Learn with hands-on trials', Icon: BookOpen },
    { id: 'flow2', badge: 'Flow 2', title: classic ? 'Guided Tutor' : 'Guided Cultivation', hint: 'Practice with a mentor', Icon: Sprout },
    { id: 'flow3', badge: 'Flow 3', title: classic ? 'Focused Sparring' : 'Daoist Duel', hint: 'Challenge an opponent', Icon: Swords },
    { id: 'local2p', badge: '2P Local', title: classic ? 'Local 2-Player' : 'Pass & Play (2P)', hint: 'Black & White locally with referee remarks', Icon: Users },
  ] as const;
  const kata = providers?.kataGoAvailable ?? health;
  const cliCount = providers?.providers.filter(p => p.enabled && p.tier === 'cli').length;
  const openCodex = props.onOpenCodex ?? setLocalCodex;
  if (localCodex) {
    return (
      <LazyViewBoundary
        label="Loading Interactive Codex…"
        resetKey={`${localCodex.section ?? 'lessons'}:${localCodex.lessonId ?? ''}`}
        onBack={() => setLocalCodex(null)}
      >
        <CodexView
          appearance={props.appearance}
          onAppearanceChange={props.onAppearanceChange}
          themeMode={theme}
          onThemeModeChange={setTheme}
          initialSection={localCodex.section}
          initialLessonId={localCodex.lessonId}
          onBack={() => setLocalCodex(null)}
          onStartGuidedTraining={options => {
            setSize(options?.boardSize); setLocalCodex(null); setActiveSetup('flow2');
          }}
        />
      </LazyViewBoundary>
    );
  }
  return <main className="sanctuary max-w-7xl mx-auto px-4 py-5 sm:px-6">
    <header className="hall-bar"><strong className="hall-brand"><Gem aria-hidden="true"/> Dao of Go</strong>
      <div className="hall-controls"><button onClick={() => props.onAppearanceChange(props.appearance === 'azure-dark' ? 'azure-light' : 'azure-dark')}>
        Azure {props.appearance === 'azure-dark' ? 'Dark' : 'Light'} Pavilion</button>
        <button aria-label={'Prose theme: ' + theme + '. Switch theme'} onClick={() => setTheme(classic ? 'xianxia' : 'classic')}>{classic ? 'Classic' : 'Xianxia'}</button>
        {props.onOpenInsights && (
          <button type="button" onClick={() => props.onOpenInsights?.({ tab: 'home' })}>
            {classic ? 'Study Insights & Journal' : 'Chronicle & Journal'}
          </button>
        )}
        <span className="readiness">KataGo {kata === null ? 'unknown' : kata ? 'ready' : 'offline'} · {cliCount === undefined ? 'CLI unknown' : cliCount + ' CLI ready'}</span></div></header>
    <h1>{classic ? 'Go study hall' : 'Sanctuary Hall'}</h1>
    <nav className="portal-grid" aria-label="Choose a flow">{portals.map(({ id, badge, title, hint, Icon }) =>
      <div key={id} className="glass-card portal-shell"><button className="portal" aria-expanded={id === 'flow1' ? undefined : activeSetup === id} onClick={event => {
        if (id === 'flow1') openCodex({ section: 'lessons' });
        else { trigger.current = event.currentTarget; setActiveSetup(id); }
      }}>
        <Icon aria-hidden="true"/><small>{badge}</small><strong>{title}</strong><span>{hint}</span></button>
      {id === 'flow1' && <button className="library-link" onClick={() => openCodex({ section: 'pavilion' })}>
        {classic ? 'Open Go Library' : 'Open Scriptures Pavilion'} →</button>}</div>)}</nav>
    {(error || rosterError) && <div role="alert" className="glass-card">{[error, rosterError].filter(Boolean).join(' · ')} <button onClick={() => { setError(''); setRetry(n => n + 1); }}>Refresh setup</button></div>}
    {backupStatus?.warning && (
      <div
        role="alert"
        className="glass-card flex flex-wrap items-center justify-between gap-3 border-amber-400/50 bg-amber-500/10 px-4 py-3 text-sm"
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="font-semibold text-[var(--accent-amber)]">{backupStatus.warning}</p>
          <p className="text-xs text-[var(--text-muted)]">
            Last successful backup: {backupStatus.lastSuccessAt ? new Date(backupStatus.lastSuccessAt).toLocaleString() : 'none yet'}
            {backupRetryError ? ` · Latest retry: ${backupRetryError}` : ''}
          </p>
        </div>
        <button
          type="button"
          className="min-h-11 rounded-xl border border-amber-400/60 bg-amber-500/15 px-3.5 py-2 text-sm font-semibold hover:bg-amber-500/25 disabled:opacity-60"
          disabled={retryingBackup}
          onClick={() => void retryBackup()}
        >
          {retryingBackup ? 'Retrying…' : 'Retry Backup'}
        </button>
      </div>
    )}
    <div className={activeSetup ? 'hall-columns' : 'hall-overview'}>{activeSetup && <section key={activeSetup} className="flow-content">
      {activeSetup === 'flow2' ? <Flow2TutorSetup {...shared} defaultBoardSize={size ?? 9} onCreateGame={options => start('tutor', options)}/>
        : activeSetup === 'local2p' ? <LocalHumanSetup {...shared} defaultBoardSize={props.initialBoardSize ?? 9} selectedBackdrop={props.backdrop} onBackdropChange={props.onBackdropChange} onCreateGame={options => start('duel', options)}/>
        : <Flow3DuelSetup {...shared} defaultBoardSize={props.initialBoardSize} selectedBackdrop={props.backdrop} onBackdropChange={props.onBackdropChange} onCreateGame={options => start('duel', options)}/>}
    </section>}<aside><SavedGamesLedger games={games} loading={loading} error={gamesError} roster={roster} themeMode={theme}
      onRefresh={() => setRefresh(n => n + 1)} onContinueGame={(id: string) => props.onOpenGame(id, false)} onReviewGame={(id: string) => props.onOpenGame(id, true)}
      onOpenInsights={props.onOpenInsights ? (id: string) => props.onOpenInsights?.({ tab: 'reviews', gameId: id }) : undefined}
      onDeleteGame={handleDeleteGame}/></aside></div>
  </main>;
}
