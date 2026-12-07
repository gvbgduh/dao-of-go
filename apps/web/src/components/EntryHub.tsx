import { useEffect, useRef, useState } from 'react';
import { BookOpen, Gem, Swords, Sprout } from 'lucide-react';
import type { BoardSize, GameListSummary, ProvidersListResponse, PublicRosterSummary, ThemeMode } from '@dao-of-go/shared';
import { createGame, fetchGames, fetchHealth, fetchProviders, fetchRoster, probeProviders } from '../api/client';
import type { AppearanceTheme, BackdropId, EntryTab, Flow2TutorSetupProps } from './entryTypes';
import { Flow1PreviewPanel } from './Flow1PreviewPanel';
import { SavedGamesLedger } from './SavedGamesLedger';
import { Flow2TutorSetup } from './Flow2TutorSetup';
import { Flow3DuelSetup } from './Flow3DuelSetup';

interface HubProps {
  appearance: AppearanceTheme;
  onAppearanceChange: (value: AppearanceTheme) => void;
  backdrop: BackdropId;
  onBackdropChange: (value: BackdropId) => void;
  onOpenGame: (id: string, review: boolean) => void;
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Request failed. Please try again.';
}

export function EntryHub(props: HubProps) {
  const [tab, setTab] = useState<EntryTab>('flow1');
  const [theme, setTheme] = useState<ThemeMode>('xianxia');
  const [spoilers, setSpoilers] = useState(false);
  const [size, setSize] = useState<BoardSize>(9);
  const [games, setGames] = useState<readonly GameListSummary[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [gamesError, setGamesError] = useState<string | null>(null);
  const [rosterResult, setRoster] = useState<{ key: string; roster: PublicRosterSummary } | null>(null);
  const [providers, setProviders] = useState<ProvidersListResponse | null>(null);
  const [health, setHealth] = useState<boolean | null>(null);
  const [probing, setProbing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [rosterError, setRosterError] = useState('');
  const [retry, setRetry] = useState(0);
  const createLock = useRef(false);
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
    return () => controller.abort();
  }, [retry]);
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
      props.onOpenGame(game.gameId, false);
    } catch (e) { setError(message(e)); }
    finally { createLock.current = false; setCreating(false); }
  }
  const shared = { roster, providersInfo: providers, probingProviders: probing, onProbeProviders: probe,
    themeMode: theme, spoilersEnabled: spoilers, onThemeModeChange: setTheme, onSpoilersEnabledChange: setSpoilers, creating };
  const classic = theme === 'classic';
  const portals = [
    { id: 'flow1', title: 'Interactive Codex', hint: 'Learn with hands-on trials', Icon: BookOpen },
    { id: 'flow2', title: classic ? 'Guided Tutor' : 'Guided Cultivation', hint: 'Practice with a mentor', Icon: Sprout },
    { id: 'flow3', title: classic ? 'Focused Sparring' : 'Daoist Duel', hint: 'Challenge an opponent', Icon: Swords },
  ] as const;
  const kata = providers?.kataGoAvailable ?? health;
  const cliCount = providers?.providers.filter(p => p.enabled && p.tier === 'cli').length;
  return <main className="sanctuary max-w-7xl mx-auto px-4 py-5 sm:px-6">
    <header className="hall-bar"><strong className="hall-brand"><Gem aria-hidden="true"/> Dao of Go</strong>
      <div className="hall-controls"><button onClick={() => props.onAppearanceChange(props.appearance === 'azure-dark' ? 'azure-light' : 'azure-dark')}>
        Azure {props.appearance === 'azure-dark' ? 'Dark' : 'Light'} Pavilion</button>
        <button aria-label={'Prose theme: ' + theme + '. Switch theme'} onClick={() => setTheme(classic ? 'xianxia' : 'classic')}>{classic ? 'Classic' : 'Xianxia'}</button>
        <span className="readiness">KataGo {kata === null ? 'unknown' : kata ? 'ready' : 'offline'} · {cliCount === undefined ? 'CLI unknown' : cliCount + ' CLI ready'}</span></div></header>
    <h1>{classic ? 'Go study hall' : 'Sanctuary Hall'}</h1>
    <nav className="portal-grid" aria-label="Choose a flow">{portals.map(({ id, title, hint, Icon }, i) =>
      <button key={id} className="glass-card portal" aria-pressed={tab === id} onClick={() => setTab(id)}>
        <Icon aria-hidden="true"/><small>Flow {i + 1}</small><strong>{title}</strong><span>{hint}</span></button>)}</nav>
    {(error || rosterError) && <div role="alert" className="glass-card">{[error, rosterError].filter(Boolean).join(' · ')} <button onClick={() => { setError(''); setRetry(n => n + 1); }}>Refresh setup</button></div>}
    <div className="hall-columns"><section key={tab} className="flow-content">
      {tab === 'flow1' && <Flow1PreviewPanel themeMode={theme} onStartGuidedTraining={(options?: { readonly boardSize?: BoardSize }) => { setSize(options?.boardSize ?? 9); setTab('flow2'); }}/>}
      {tab === 'flow2' && <Flow2TutorSetup {...shared} defaultBoardSize={size} onCreateGame={options => start('tutor', options)}/>}
      {tab === 'flow3' && <Flow3DuelSetup {...shared} selectedBackdrop={props.backdrop} onBackdropChange={props.onBackdropChange} onCreateGame={options => start('duel', options)}/>}
    </section><aside><SavedGamesLedger games={games} loading={loading} error={gamesError} roster={roster} themeMode={theme}
      onRefresh={() => setRefresh(n => n + 1)} onContinueGame={(id: string) => props.onOpenGame(id, false)} onReviewGame={(id: string) => props.onOpenGame(id, true)}/></aside></div>
  </main>;
}
