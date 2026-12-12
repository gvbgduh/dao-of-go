import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProvidersListResponse, PublicRosterSummary, ThemeMode } from '@dao-of-go/shared';
import { fetchProviders, fetchRoster, getSgfDownloadUrl, probeProviders } from '../api/client';
import { boardCoordToGtp, computeBoardTacticalOverlays, recommendCodexLessonId, validateLocalMove, type BoardCoord } from '../go/boardState';
import { useGameController } from '../hooks/useGameController';
import { ClarityBoard2D } from './board/ClarityBoard2D';
import { GlassGobanScene, type CameraPose, type Metrics } from './board/GlassGobanScene';
import { THREE_D_ANGLES, type CameraPreset, type ThreeDAnglePreset } from './board/boardTypes';
import { backdrops, classicBackdrops } from './Flow2TutorSetup';
import type { AppearanceTheme, BackdropId } from './entryTypes';
import { getMatchPersonaName, type MatchSettingsDrawerProps, type QualityTier } from './matchTypes';
import { MatchSettingsDrawer } from './MatchSettingsDrawer';
import { ScoringOverlay } from './ScoringOverlay';
import { TurnTimelinePanel } from './TurnTimelinePanel';

export interface MatchViewProps {
  gameId: string;
  initialReviewMode?: boolean;
  appearance: AppearanceTheme;
  onAppearanceChange: (appearance: AppearanceTheme) => void;
  backdrop: BackdropId;
  onBackdropChange: (backdrop: BackdropId) => void;
  paused?: boolean;
  onBackToSanctuary: () => void;
  onOpenCodex?: (target?: { readonly section?: 'lessons' | 'pavilion'; readonly lessonId?: string; readonly themeMode?: ThemeMode }) => void;
}

const control = 'inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-[var(--border-glass)] bg-[var(--bg-elevated)] px-3 text-sm hover:border-[var(--border-strong)] disabled:opacity-45';
const panel = 'border-[var(--border-glass)] bg-[var(--bg-surface-strong)]';
const directions = [['←', -1, 0, 'left'], ['↑', 0, -1, 'up'], ['↓', 0, 1, 'down'], ['→', 1, 0, 'right']] as const;
const stageLabel = { idle: '', submitting: 'Placing…', asking: 'Asking…', engine_pending: 'Thinking…', narration_pending: 'Thinking…' };

export function MatchView(props: MatchViewProps) {
  const game = useGameController(props.gameId);
  const { snapshot, boardView, previewMoveCount, pendingStage } = game;
  const theme = snapshot?.settings.theme;
  const tutorMode = snapshot?.settings.flow === 'tutor';
  const [libertyPreference, setLibertyPreference] = useState<boolean | null>(null);
  const showLiberties = libertyPreference ?? tutorMode;
  const [showRecommended, setShowRecommended] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const syncInset = () => setKeyboardInset(Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop));
    syncInset();
    viewport.addEventListener('resize', syncInset);
    viewport.addEventListener('scroll', syncInset);
    return () => {
      viewport.removeEventListener('resize', syncInset);
      viewport.removeEventListener('scroll', syncInset);
    };
  }, []);
  const spoilersEnabled = snapshot?.settings.spoilerSettings.spoilersEnabled;
  const rosterKey = theme + '/' + spoilersEnabled;
  const [projection, setProjection] = useState<{ key: string; roster: PublicRosterSummary } | null>(null);
  const roster = projection?.key === rosterKey ? projection.roster : null;
  const [providersInfo, setProviders] = useState<ProvidersListResponse | null>(null);
  // Scoring, settings, and undo hold the controller's mutation lock without a turn stage.
  const [updating, setUpdating] = useState(false);
  async function update<T>(operation: () => Promise<T>) {
    setUpdating(true);
    try { return await operation(); }
    finally { setUpdating(false); }
  }
  const saveSettings: MatchSettingsDrawerProps['onSaveSettings'] = patch =>
    update(() => game.updateSettings(patch));
  const [probing, setProbing] = useState(false);
  const [serviceError, setServiceError] = useState('');
  useEffect(() => {
    if (!theme) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetchRoster({ theme, spoilersEnabled, signal }).then(roster => {
      if (!signal.aborted) setProjection({ key: rosterKey, roster });
    }).catch(error => { if (!signal.aborted) setServiceError(String(error)); });
    return () => controller.abort();
  }, [theme, spoilersEnabled, rosterKey]);
  useEffect(() => {
    const controller = new AbortController();
    fetchProviders({ signal: controller.signal }).then(setProviders).catch(error => {
      if (!controller.signal.aborted) setServiceError(String(error));
    });
    return () => controller.abort();
  }, []);
  async function probe() {
    setProbing(true);
    try { await probeProviders(); setProviders(await fetchProviders()); }
    catch (error) { setServiceError(String(error)); }
    finally { setProbing(false); }
  }

  const [clarity, setClarity] = useState(false);
  const [lost, setLost] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [camera, setCamera] = useState<CameraPreset>('orbit');
  const [angle, setAngle] = useState<ThreeDAnglePreset>('orbit');
  const [cameraRevision, bumpCamera] = useState(0);
  const [restorePose, setRestorePose] = useState(false);
  const savedPose = useRef<CameraPose | null>(null);
  const [zoom, setZoom] = useState(1);
  const [displayZoom, setDisplayZoom] = useState<number | null>(1);
  const [zoomRevision, bumpZoom] = useState(0);
  const [quality, setQuality] = useState<QualityTier>('high');
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [reducedMotion, setReducedMotion] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [hover, setHover] = useState<BoardCoord | null>(null);
  const hoverCoord = useCallback((coord: BoardCoord | null) => {
    setHover(current => current?.col === coord?.col && current?.row === coord?.row ? current : coord);
  }, []);
  const [ghost, setGhost] = useState<BoardCoord | null>(null);
  const [message, setMessage] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const [drawer, setDrawer] = useState(false);
  const [rail, setRail] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  const reviewInitialized = useRef(false);
  useEffect(() => {
    if (!snapshot || reviewInitialized.current) return;
    reviewInitialized.current = true;
    if (props.initialReviewMode) {
      if (snapshot.phase === 'finished') setDismissed(true);
      game.setPreviewMoveCount(snapshot.moves.length);
    }
  }, [snapshot, props.initialReviewMode, game.setPreviewMoveCount]);
  const [hiddenToast, setHiddenToast] = useState('');
  const latest = snapshot?.eligibleBanterHistory.findLast(entry => entry.speakerRole === 'ai');
  useEffect(() => {
    if (!latest) return;
    if (drawer) { setHiddenToast(latest.entryId); return; }
    const timer = setTimeout(() => setHiddenToast(latest.entryId), 4500);
    return () => clearTimeout(timer);
  }, [latest?.entryId, drawer]);
  const finishedModalOpen = snapshot?.phase === 'finished' && !dismissed;
  useEffect(() => {
    if (!drawer || settingsOpen || finishedModalOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDrawer(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer, settingsOpen, finishedModalOpen]);
  const loseContext = useCallback(() => {
    setLost(true); setClarity(true); setMetrics(null); setHover(null);
  }, []);
  const legality = useMemo(() => ghost && snapshot?.phase === 'playing' && previewMoveCount === null
    ? validateLocalMove(snapshot.rules, snapshot.moves, ghost) : null, [ghost, snapshot, previewMoveCount]);

  const live = previewMoveCount === null;
  const playing = live && snapshot?.phase === 'playing';
  const ghostCoord = playing ? ghost : null;
  const selected = ghostCoord ?? hover;
  const rules = snapshot?.rules;
  const moves = snapshot ? game.visibleMoves : undefined;
  const tactical = useMemo(() => {
    if (!rules || !moves || (!showLiberties && !tutorMode)) return null;
    const prefix = previewMoveCount === null ? moves : moves.slice(0, previewMoveCount);
    return computeBoardTacticalOverlays(rules, prefix, showLiberties ? selected : null);
  }, [rules, moves, previewMoveCount, selected, showLiberties, tutorMode]);

  const back = <button className={control} onClick={props.onBackToSanctuary}>← {theme === 'classic' ? 'Home' : 'Sanctuary'}</button>;
  if (!snapshot || !boardView) return <main className="p-4">{back}<p role="status">{game.error || 'Loading match…'}</p>
    {game.error && <button className={control} onClick={() => void game.refreshSnapshot()}>Retry</button>}</main>;

  const { size, board, currentTurn } = boardView;
  const idle = pendingStage === 'idle' && !updating;
  const canRecover = game.localStage === 'idle' &&
    (pendingStage === 'engine_pending' || pendingStage === 'narration_pending');
  const label = selected ? boardCoordToGtp(selected, size) : '';
  const trimmed = message.trim();
  const canPlace = playing && idle && legality?.ok;
  const personaName = getMatchPersonaName(snapshot, roster);
  const lastTurn = snapshot.turns.at(-1);
  const recommended = recommendCodexLessonId({
    phase: snapshot.phase, latestTurn: lastTurn, atariCount: tactical?.atariCoords.length ?? 0,
  });
  const visibleTactics = showLiberties && boardView.moveCount === (previewMoveCount ?? game.visibleMoves.length)
    ? tactical : null;
  function preview(count: number | null) {
    setGhost(null); setHover(null); setDrawer(false); game.setPreviewMoveCount(count);
  }
  function select(coord: BoardCoord) {
    if (!idle || !live) return;
    if (snapshot?.phase === 'scoring' && board[coord.row * size + coord.col]) void update(() => game.toggleDeadStoneGroup(coord));
    if (playing) setGhost(coord);
  }
  function nudge(dx: number, dy: number) {
    const center = Math.floor(size / 2);
    setGhost(point => ({
      col: Math.min(size - 1, Math.max(0, (point?.col ?? center) + dx)),
      row: Math.min(size - 1, Math.max(0, (point?.row ?? center) + dy)),
    }));
  }
  function toggleRenderer() {
    if (clarity) { setLost(false); setRetryKey(key => key + 1); }
    setClarity(!clarity); setMetrics(null); setHover(null);
  }
  function requestGameReview() {
    if (!live || !idle) return;
    setDismissed(true);
    if (window.innerWidth < 1024) setDrawer(true);
    void game.askQuestion(
      'Please give me a structured review of this game: summarize the overall flow, highlight 2-3 pivotal turning points with better coordinates, explain one key habit I should practice next, and share a closing encouraging note.',
    );
  }
  const boardPaused = Boolean(props.paused) || settingsOpen || finishedModalOpen;
  const activeHighlightCoords = tutorMode && showRecommended
    ? (live ? game.recommendedCoords : game.highlightCoords)
    : [];
  const boardProps = { boardRevision: size, board, size, lastMove: boardView.lastMove, ghostCoord,
    playerTurnColor: currentTurn === 'B' ? 1 as const : -1 as const, onSelectCoord: select,
    libertyCoords: visibleTactics?.libertyCoords, atariCoords: visibleTactics?.atariCoords,
    interactive: live && idle && snapshot.phase !== 'finished' && !settingsOpen && !props.paused,
    deadStoneKeys: game.deadStoneKeys, highlightCoords: activeHighlightCoords };
  const timelineProps = { snapshot, roster, personaName, previewMoveCount, onSelectPreviewMoveCount: preview,
    streamingNarration: game.streamingNarration, pendingStage, sseStatus: game.sseStatus, visualMood: game.latestVisualMood };
  return <main className="flex h-dvh w-full min-w-0 flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    style={keyboardInset > 0 ? { paddingBottom: keyboardInset + 44, overflowY: 'auto' } : undefined}>
    <div className="flex min-h-0 flex-1 flex-col" inert={settingsOpen || undefined}>
    <header inert={finishedModalOpen || undefined} className={panel + ' relative z-20 border-b px-2 py-1.5 sm:px-4'}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {back}<strong>{personaName}</strong>
        {props.onOpenCodex && <button className={control} onClick={() => props.onOpenCodex?.({ section: 'lessons', themeMode: theme })}>Codex</button>}
        <span>{snapshot.settings.humanSLProfile.replace('rank_', '')}</span>
        <span className="rounded-full bg-[var(--accent-azure-soft)] px-2 capitalize">{snapshot.settings.flow}</span>
        <span title="Enemy stones captured so far by Black and White">Captures B {boardView.captures.B} / W {boardView.captures.W}</span><span>Move {boardView.moveCount}</span>
        <strong className="capitalize">{live && snapshot.phase !== 'playing' ? snapshot.phase : currentTurn === 'B' ? 'Black' : 'White'}</strong>
        {!clarity && metrics && <span>{metrics.fps} FPS</span>}
      </div>
      <div className="mt-1 flex items-center gap-1 overflow-x-auto sm:flex-wrap">
        <button className={control} onClick={toggleRenderer}>{clarity ? '3D Glass' : '2D Clarity'}</button>
        <select aria-label="Backdrop" className={control + ' max-w-44 sm:max-w-none'} value={props.backdrop} onChange={e => props.onBackdropChange(e.target.value as BackdropId)}>
          {Object.entries(theme === 'classic' ? classicBackdrops : backdrops).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        <button className={control} onClick={() => setQuality(quality === 'high' ? 'mobile' : 'high')}>GPU: {quality === 'high' ? 'High' : 'Low'}</button>
        <button className={control} onClick={() => props.onAppearanceChange(props.appearance === 'azure-dark' ? 'azure-light' : 'azure-dark')}>
          Azure {props.appearance === 'azure-dark' ? 'Dark' : 'Light'}</button>
        <button className={control} onClick={() => setSettingsOpen(true)}>Settings</button>
        {!tutorMode && <button className={control} aria-pressed={showLiberties} onClick={() => setLibertyPreference(!showLiberties)}>
          {showLiberties ? 'Hide Liberties' : 'Show Liberties'}
        </button>}
        <a className={control} href={getSgfDownloadUrl(props.gameId)} download>Export .sgf</a>
        {snapshot.phase === 'finished' && dismissed && <button className={control} onClick={() => setDismissed(false)}>Score Summary</button>}
      </div>
    </header>
    {(game.error || serviceError) && <div role="alert" inert={finishedModalOpen || undefined}>{game.error || serviceError} <button className={control} onClick={() => { game.clearError(); setServiceError(''); }}>Dismiss</button></div>}
    {game.notice && <p role="status" inert={finishedModalOpen || undefined}>{game.notice}</p>}
    {!live && <button inert={finishedModalOpen || undefined} className={control} onClick={() => preview(null)}>Viewing Move {previewMoveCount} / {game.visibleMoves.length} · Return to Live</button>}
    {canRecover && <div inert={finishedModalOpen || undefined} className={panel + ' flex flex-wrap items-center gap-2 border-b px-2 py-1'}>
      <span role="status">A saved turn is waiting to finish.</span>
      <button className={control} disabled={!live || updating} onClick={async () => {
        if (await game.resumePendingTurn()) setGhost(null);
      }}>Resume Turn</button>
      <button className={control} disabled={!live || updating} onClick={async () => {
        if (await update(game.undoLastTurn)) setGhost(null);
      }}>Take Back Move</button>
    </div>}
    {lost && <div role="status" inert={finishedModalOpen || undefined}>WebGL unavailable · Showing 2D Clarity <button className={control} onClick={toggleRenderer}>Retry 3D</button></div>}
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div className="flex min-h-0 min-w-0 flex-1">
      <section aria-label="Go board" className="relative min-h-0 min-w-0 flex-1 [container-type:size]">
        <div inert={finishedModalOpen || undefined} className="relative h-full w-full">
        {clarity ? <ClarityBoard2D {...boardProps} tapResetKey={`${snapshot.gameRevision}:${boardView.moveCount}:${snapshot.phase}`} onHoverCoord={hoverCoord}/> : <GlassGobanScene {...boardProps} canvasRetryKey={retryKey}
          cameraPreset={camera} cameraRevision={cameraRevision} restore3DPose={restorePose} saved3DPose={savedPose}
          topdownZoom={zoom} zoomRevision={zoomRevision} onTopdownZoomChange={setDisplayZoom} backdrop={props.backdrop}
          mood={game.latestVisualMood} quality={quality} reducedMotion={reducedMotion} xianxiaTheme={theme === 'xianxia'}
          paused={boardPaused}
          onHoverCoord={hoverCoord} onWebglError={loseContext} onFps={setMetrics}/>}
        <button className={control + ' absolute left-2 lg:!hidden ' + (snapshot.phase === 'scoring' ? 'bottom-2' : 'top-2')} onClick={() => setDrawer(true)}>☰ Conversation</button>
        <button className={control + ' absolute right-2 top-2 max-lg:!hidden'} onClick={() => setRail(!rail)}>{rail ? 'Hide' : 'Show'} timeline</button>
        <div className="absolute bottom-2 right-2 z-10 flex items-center gap-1">
          {!clarity && camera === 'topdown' && <select aria-label="Top-down zoom" className={control}
            value={displayZoom ?? 'custom'} onChange={e => { const value = Number(e.target.value); setDisplayZoom(value); setZoom(value); bumpZoom(n => n + 1); }}>
            {displayZoom === null && <option value="custom">Custom</option>}{[1, 1.8, 2.6].map(z => <option key={z} value={z}>{z}×</option>)}</select>}
          <details className="relative"><summary className={control + ' cursor-pointer'} aria-label="View presets">◎ View</summary>
            <div className={panel + ' absolute right-0 bottom-full mb-1.5 z-30 grid w-40 gap-1 rounded-xl border p-1 shadow-lg'}>
              {THREE_D_ANGLES.map(preset => <button key={preset.id} className={control} aria-pressed={!clarity && camera === preset.id}
                onClick={e => { e.currentTarget.closest('details')?.removeAttribute('open'); setRestorePose(false); setAngle(preset.id);
                  setCamera(preset.id); bumpCamera(n => n + 1); if (clarity) toggleRenderer(); }}>{preset.label}</button>)}
            </div></details>
          <button className={control} aria-pressed={!clarity && camera === 'topdown'} onClick={() => {
            if (clarity) toggleRenderer();
            const returning = !clarity && camera === 'topdown';
            setRestorePose(returning); setCamera(returning ? angle : 'topdown'); setDisplayZoom(zoom);
          }}>{!clarity && camera === 'topdown' ? 'Flip to 3D' : 'Top-Down'}</button>
        </div>
        {latest && hiddenToast !== latest.entryId && !drawer && live && <button className={panel + ' absolute left-2 right-2 top-14 line-clamp-2 rounded-xl border p-2 text-left text-sm lg:hidden'}
          onClick={() => setDrawer(true)}>{latest.message}</button>}
        </div>
        {snapshot.phase !== 'playing' && <ScoringOverlay snapshot={snapshot} roster={roster} personaName={personaName} busy={!idle || !live} proposal={game.proposal}
          dismissedFinishedModal={dismissed} onDismissFinishedModal={() => setDismissed(true)} onProposeDeadStones={() => update(game.proposeDeadStones)}
          onApplyDeadStones={proposal => update(() => game.applyDeadStones(proposal))} onDisputeScoring={() => update(game.disputeScoring)} onFinalizeScoring={() => update(game.finalizeScoring)}
          onRequestGameReview={requestGameReview} onReturnToSanctuary={props.onBackToSanctuary}/>}
      </section>
      {rail && <aside inert={finishedModalOpen || undefined} className={panel + ' hidden min-h-0 w-[22rem] overflow-hidden border-l lg:block xl:w-[25rem]'}><TurnTimelinePanel {...timelineProps} /></aside>}
    </div>
    <footer inert={finishedModalOpen || undefined} className={panel + ' shrink-0 space-y-1 border-t px-2 py-2 sm:px-4'}>
      {tutorMode && <div role="group" aria-label="Tutor actions" className="flex items-center gap-1 overflow-x-auto sm:flex-wrap">
        <button className={control} aria-pressed={showLiberties} onClick={() => setLibertyPreference(!showLiberties)}>
          {showLiberties ? 'Hide Liberties' : 'Show Liberties'}
        </button>
        <button className={control} aria-pressed={showRecommended} onClick={() => setShowRecommended(!showRecommended)}>
          {showRecommended ? 'Hide Recommendations' : 'Recommend Moves'}
        </button>
        <button className={control} disabled={!playing || !idle || !live} onClick={() => void game.askQuestion(
          'Please give me a gentle strategic nudge for my next move without spoiling a single coordinate right away.',
        )}>{theme === 'classic' ? 'Hint' : 'Consult Elder'}</button>
        {snapshot.moves.length >= 2 && playing && idle && <button className={control} onClick={async () => {
          if (await update(game.undoLastTurn)) { setGhost(null); setHover(null); }
        }}>Try Again</button>}
        {lastTurn && <button className={control} disabled={!idle || !live} onClick={() => void game.askQuestion(
          `Please explain the tactical reason behind the assessment for Turn ${lastTurn.turnNumber}: ${lastTurn.playerMoveGtp}.`,
        )}>Ask Why</button>}
        {(snapshot.moves.length >= 4 || snapshot.phase === 'finished') && (
          <button className={control} disabled={!idle || !live} onClick={requestGameReview}>Review Game</button>
        )}
        {props.onOpenCodex && <button className={control} onClick={() =>
          props.onOpenCodex?.({ section: 'lessons', lessonId: recommended.lessonId, themeMode: theme })
        }>Learn: {recommended.label}</button>}
      </div>}
      {(showLiberties || (tutorMode && showRecommended)) && (
        <p className="text-xs text-[var(--text-muted)]">
          {[
            showLiberties ? 'Teal dots: liberties · Orange rings: atari (1 liberty)' : null,
            tutorMode && showRecommended ? 'Cyan rings: recommended moves' : null,
          ].filter(Boolean).join(' · ')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-auto text-sm" role="status">{stageLabel[pendingStage] || (label ? label + (legality && !legality.ok ? ' · ' + legality.message : '') :
          snapshot.phase === 'scoring' ? 'Tap a group to mark it dead' : 'Select an intersection')}</span>
        <button className={control} disabled={!ghostCoord} onClick={() => { setGhost(null); setHover(null); }}>Clear</button>
        {directions.map(([arrow, dx, dy, direction]) => <button key={direction} aria-label={'Nudge ' + direction} className={control + ' size-11'} disabled={!playing || !idle}
          onClick={() => nudge(dx, dy)}>{arrow}</button>)}
        <button className={control} disabled={!playing || !idle} onClick={async () => { if (await game.passTurn()) setGhost(null); }}>Pass</button>
        <button className={control} disabled={!playing || !idle || !snapshot.moves.length} onClick={async () => { if (await update(game.undoLastTurn)) setGhost(null); }}>Undo</button>
      </div>
      <div className="flex min-w-0 gap-1">
        <input aria-label="Message or question for AI" placeholder="Optional note sent with Place, or type a question & press Ask" value={message} onChange={e => setMessage(e.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-[var(--border-glass)] bg-[var(--bg-elevated)] px-3 text-base"/>
        <button className={control + ' min-h-11'} disabled={!trimmed || !idle || !live} title={!live ? 'Return to the live board to ask a question.' : 'Ask a question mid-turn without placing a stone'} onClick={async () => {
          const outgoing = trimmed;
          setMessage('');
          const ok = await game.askQuestion(outgoing);
          if (!ok) setMessage(current => current || outgoing);
        }}>{pendingStage === 'asking' ? 'Asking…' : 'Ask'}</button>
        <button className={control + ' min-h-11 border-[var(--accent-azure)]'} disabled={!canPlace} title="Place the selected stone (and send any typed note together)" onClick={async () => {
          if (!ghostCoord) return;
          const coord = ghostCoord;
          const outgoing = trimmed;
          setGhost(null);
          setMessage('');
          const ok = await game.placeMove(coord, outgoing || null);
          if (!ok) {
            setGhost(current => current ?? coord);
            setMessage(current => current || outgoing);
          }
        }}>{pendingStage === 'submitting' ? 'Placing…' : 'Place' + (ghostCoord ? ' ' + label : '')}</button>
      </div>
    </footer>
    {drawer && (
      <div
        inert={finishedModalOpen || undefined}
        className="absolute inset-0 z-40 flex bg-black/40 lg:hidden"
        onClick={event => { if (event.target === event.currentTarget) setDrawer(false); }}
      >
        <aside
          role="dialog"
          aria-label="Conversation and timeline"
          className={panel + ' h-full w-[min(100%,25rem)] overflow-hidden border-r shadow-xl pb-[env(safe-area-inset-bottom)]'}
        >
          <TurnTimelinePanel {...timelineProps} onClose={() => setDrawer(false)} />
        </aside>
      </div>
    )}
    </div>
    </div>
    <MatchSettingsDrawer {...props} open={settingsOpen} onClose={closeSettings} snapshot={snapshot} roster={roster}
      providersInfo={providersInfo} probingProviders={probing} onProbeProviders={probe} saving={!idle} onSaveSettings={saveSettings}
      quality={quality} onQualityChange={setQuality}/>
  </main>;
}
