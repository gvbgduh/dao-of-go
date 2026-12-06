import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Eye,
  FlipVertical2,
  MessageSquare,
  Orbit,
  RotateCcw,
  Send,
  Sparkles,
} from 'lucide-react';
import { GlassGobanScene, type CameraPose } from './components/GlassGobanScene.tsx';
import { ClarityBoard2D } from './components/ClarityBoard2D.tsx';
import {
  THREE_D_ANGLES,
  buildPreset,
  coordToGtp,
  isBoardCoord,
  tryPlaceStone,
  type BackdropId,
  type BoardSize,
  type CameraPreset,
  type CellValue,
  type Coord,
  type MoodId,
  type PresetId,
  type QualityTier,
  type StoneColor,
  type ThreeDAnglePreset,
} from './goPreview.ts';

interface ChatMessage {
  id: number;
  sender: 'player' | 'opponent';
  moveLabel?: string;
  text: string;
}

const MOOD_QUIPS: Record<MoodId, { xianxia: string; classic: string }> = {
  calm: {
    xianxia: '“Breathe before placing a stone. Even an outer-sect junior notices two liberties eventually.”',
    classic: '“Steady development. Watch your group liberties before pushing further.”',
  },
  amused: {
    xianxia: '“Oh? Attempting a daring cut in plain sight? My spirit tea nearly spilled.”',
    classic: '“An ambitious cut—make sure the surrounding ladder favors you.”',
  },
  startled: {
    xianxia: '“Hmph! That tesuji nearly rattled my Nine Serenities spirit jade.”',
    classic: '“Sharp move! That changes the local balance immediately.”',
  },
  deadpan: {
    xianxia: '“You stared at the edge of the abyss and stepped forward anyway. Bold.”',
    classic: '“Check your own atari before expanding elsewhere.”',
  },
};

export default function App() {
  const initial = useMemo(() => buildPreset('midgame-13'), []);
  const [size, setSize] = useState<BoardSize>(initial.size);
  const [board, setBoard] = useState<CellValue[]>(initial.board);
  const [seenPositions, setSeenPositions] = useState<CellValue[][]>([]);
  const [boardRevision, setBoardRevision] = useState(0);
  const [lastMove, setLastMove] = useState<Coord | null>(initial.lastMove);
  const [turnColor, setTurnColor] = useState<StoneColor>(initial.nextTurn);
  const [ghostCoord, setGhostCoord] = useState<Coord | null>(null);
  const [hoverCoord, setHoverCoord] = useState<Coord | null>(null);

  const [last3dAngle, setLast3dAngle] = useState<ThreeDAnglePreset>('orbit');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('orbit');
  const [cameraRevision, setCameraRevision] = useState(0);
  const [restore3DPose, setRestore3DPose] = useState(false);
  const saved3DPose = useRef<CameraPose | null>(null);
  const [viewOpen, setViewOpen] = useState(false);
  const viewMenu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!viewOpen) return;
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    document.addEventListener('pointerdown', event => {
      if (event.target instanceof Node && !viewMenu.current?.contains(event.target)) {
        setViewOpen(false);
      }
    }, options);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        viewMenu.current?.querySelector('button')?.focus();
        setViewOpen(false);
      }
    }, options);
    return () => controller.abort();
  }, [viewOpen]);
  const [autoFlipBack, setAutoFlipBack] = useState(true);
  const [topdownZoom, setTopdownZoom] = useState(1);
  const [zoomRevision, setZoomRevision] = useState(0);
  const [displayedZoom, setDisplayedZoom] = useState<number | null>(1);
  const [renderMode, setRenderMode] = useState<'3d' | '2d'>('3d');
  const [backdrop, setBackdrop] = useState<BackdropId>('starry-void');
  const [mood, setMood] = useState<MoodId>('calm');
  const [xianxiaTheme, setXianxiaTheme] = useState(true);
  const [quality, setQuality] = useState<QualityTier>('high');
  const [metrics, setMetrics] = useState<{ fps: number; p95: number } | null>(null);
  const [webglLost, setWebglLost] = useState(false);
  const [canvasRetryKey, setCanvasRetryKey] = useState(0);

  const showClarity = useCallback(() => {
    setMetrics(null);
    setViewOpen(false);
    setHoverCoord(null);
    setRenderMode('2d');
  }, []);

  const handleWebglError = useCallback(() => {
    setWebglLost(true);
    showClarity();
  }, [showClarity]);

  const retry3D = useCallback(() => {
    setWebglLost(false);
    setCanvasRetryKey(key => key + 1);
    setDisplayedZoom(topdownZoom);
    setRenderMode('3d');
  }, [topdownZoom]);

  const [messageInput, setMessageInput] = useState('');
  const [showChat, setShowChat] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 1,
      sender: 'opponent',
      moveLabel: initial.lastMove ? coordToGtp(initial.lastMove, initial.size) : undefined,
      text: MOOD_QUIPS.calm.xianxia,
    },
  ]);

  const [readThrough, setReadThrough] = useState(0);
  const [hiddenToast, setHiddenToast] = useState(0);
  const historyList = useRef<HTMLDivElement>(null);
  const latest = messages[messages.length - 1]!;
  const unread = latest.id > readThrough;
  const toastVisible = !showChat && unread && latest.id > hiddenToast;

  useEffect(() => {
    if (showChat) {
      setReadThrough(latest.id);
      const list = historyList.current;
      if (list) list.scrollTop = list.scrollHeight;
    }
    if (!toastVisible) return;
    const timeout = window.setTimeout(() => setHiddenToast(hidden => Math.max(hidden, latest.id)), 4500);
    return () => window.clearTimeout(timeout);
  }, [latest.id, showChat, toastVisible]);

  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const loadPreset = useCallback((preset: PresetId) => {
    const next = buildPreset(preset);
    setSize(next.size);
    setBoard(next.board);
    setSeenPositions([]);
    setBoardRevision(revision => revision + 1);
    setLastMove(next.lastMove);
    setTurnColor(next.nextTurn);
    setGhostCoord(null);
    setHoverCoord(null);
    setTopdownZoom(1);
    setDisplayedZoom(1);
    setZoomRevision(revision => revision + 1);
    setViewOpen(false);
    setStatusNotice(`Loaded ${preset} (${next.size}×${next.size})`);
  }, []);

  const handleSizeSwitch = useCallback(
    (nextSize: BoardSize) => {
      const preset: PresetId =
        nextSize === 9 ? 'opening-9' : nextSize === 13 ? 'midgame-13' : 'stress-19';
      loadPreset(preset);
    },
    [loadPreset],
  );

  function selectCameraPreset(preset: ThreeDAnglePreset) {
    setViewOpen(false);
    setHoverCoord(null);
    setRestore3DPose(false);
    setLast3dAngle(preset);
    setCameraPreset(preset);
    setCameraRevision(revision => revision + 1);
  }

  const returnTo3D = useCallback(() => {
    setViewOpen(false);
    setHoverCoord(null);
    setRestore3DPose(true);
    setCameraPreset(last3dAngle);
  }, [last3dAngle]);

  function toggleTopDownFlip() {
    if (cameraPreset === 'topdown') {
      returnTo3D();
      return;
    }
    setDisplayedZoom(topdownZoom);
    setHoverCoord(null);
    setViewOpen(false);
    setCameraPreset('topdown');
  }

  const handleSelectCoord = useCallback(
    (coord: Coord) => {
      if (!isBoardCoord(coord, size)) {
        setGhostCoord(null);
        return;
      }
      setGhostCoord(coord);
      setStatusNotice(null);
    },
    [size],
  );

  const nudgeGhost = useCallback(
    (dc: number, dr: number) => {
      setGhostCoord(current => {
        const base = current ?? { col: Math.floor(size / 2), row: Math.floor(size / 2) };
        const col = Math.max(0, Math.min(size - 1, base.col + dc));
        const row = Math.max(0, Math.min(size - 1, base.row + dr));
        return { col, row };
      });
      setStatusNotice(null);
    },
    [size],
  );

  const ghostValid = ghostCoord !== null && isBoardCoord(ghostCoord, size);
  const ghostOccupied = ghostValid
    && board[ghostCoord.row * size + ghostCoord.col] !== 0;

  const trimmedMessage = messageInput.trim();
  const canPlace = ghostValid && !ghostOccupied;
  const canSendOnly = ghostCoord === null && trimmedMessage.length > 0;
  const canSubmit = canPlace || canSendOnly;

  const submitAction = useCallback(() => {
    if (ghostCoord) {
      if (!isBoardCoord(ghostCoord, size)) {
        setGhostCoord(null);
        setHoverCoord(null);
        setStatusNotice('That intersection is outside the current board.');
        return;
      }
      const res = tryPlaceStone(board, size, ghostCoord, turnColor, seenPositions);
      if (!res.ok) {
        setStatusNotice(`Illegal move (${res.reason}) at ${coordToGtp(ghostCoord, size)}.`);
        return;
      }

      const label = coordToGtp(ghostCoord, size);
      const nextMood: MoodId = res.capturedCount > 0 ? 'startled' : 'calm';

      setBoard(res.nextBoard);
      setSeenPositions(previous => [...previous, board]);
      setHoverCoord(null);
      setLastMove(ghostCoord);
      setGhostCoord(null);
      setTurnColor((c) => (c === 1 ? -1 : 1));
      setMood(nextMood);
      setStatusNotice(
        res.capturedCount > 0 ? `Placed ${label} (captured ${res.capturedCount})` : `Placed ${label}`,
      );

      setMessages(prev => {
        const next = [...prev];
        if (trimmedMessage) {
          next.push({ id: next.length + 1, sender: 'player', moveLabel: label, text: trimmedMessage });
        }
        next.push({
          id: next.length + 1, sender: 'opponent', moveLabel: label,
          text: xianxiaTheme ? MOOD_QUIPS[nextMood].xianxia : MOOD_QUIPS[nextMood].classic,
        });
        return next;
      });
      setMessageInput('');

      if (autoFlipBack && cameraPreset === 'topdown') {
        setTopdownZoom(1);
        setDisplayedZoom(1);
        returnTo3D();
      }
      return;
    }

    if (!trimmedMessage) return;
    setMessages(prev => [...prev,
      { id: prev.length + 1, sender: 'player', text: trimmedMessage },
      { id: prev.length + 2, sender: 'opponent', text: xianxiaTheme
        ? '“Count the liberties of the nearest group with me. Even a spirit needs room to breathe.”'
        : '“Let’s start with the nearest group. How many liberties can you count?”' },
    ]);
    setMessageInput('');
  }, [autoFlipBack, board, cameraPreset, ghostCoord, returnTo3D, seenPositions, size, trimmedMessage, turnColor, xianxiaTheme]);

  const activeCoordLabel = ghostCoord
    ? `${coordToGtp(ghostCoord, size)}${ghostOccupied ? ' · occupied' : ''}`
    : hoverCoord
      ? coordToGtp(hoverCoord, size)
      : 'Aim or use arrows';

  const opponentName = xianxiaTheme ? 'Seventh-Peak Dry Master' : 'Classic Go Sensei';
  const overlayButton = 'min-h-11 rounded-xl border border-white/15 bg-slate-950/90 px-3 text-xs font-semibold text-slate-100 shadow-lg';

  return (
    <div className="relative flex flex-col h-[100dvh] w-screen bg-slate-950 text-slate-100 overflow-hidden">
      {/* Top Controls Bar */}
      <header className="z-20 shrink-0 border-b border-white/10 bg-slate-950/75 backdrop-blur-md px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
          <span className="font-semibold tracking-tight text-sm sm:text-base">Dao of Go</span>
          <button
            type="button"
            onClick={() => setXianxiaTheme((v) => !v)}
            className="text-[11px] px-2 py-0.5 rounded-full border border-cyan-400/30 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
          >
            {xianxiaTheme ? 'Xianxia' : 'Classic'}
          </button>
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300">
            {renderMode === '3d' && metrics ? `${metrics.fps} FPS · p95 ${metrics.p95.toFixed(1)} ms` : '—'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {/* Board Sizes */}
          <div className="flex rounded-lg bg-slate-900 border border-white/10 p-0.5">
            {([9, 13, 19] as BoardSize[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => handleSizeSwitch(s)}
                className={`px-2 py-1 text-xs rounded-md font-medium cursor-pointer ${
                  size === s ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                {s}×{s}
              </button>
            ))}
          </div>

          <select
            aria-label="Backdrop"
            value={backdrop}
            onChange={(e) => setBackdrop(e.target.value as BackdropId)}
            className="text-xs rounded-lg bg-slate-900 border border-white/10 px-2 py-1 text-slate-200"
          >
            <option value="starry-void">Starry Void</option>
            <option value="dark-void">Dark Void</option>
            <option value="nine-serenities">Nine Serenities</option>
            <option value="jade-pavilion">Jade Pavilion</option>
            <option value="obsidian-zen">Obsidian Zen</option>
          </select>

          <button
            type="button"
            onClick={renderMode === '3d' ? showClarity : retry3D}
            className={`flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border cursor-pointer ${
              renderMode === '2d'
                ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                : 'border-white/10 bg-slate-900 text-slate-200'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            {renderMode === '3d' ? '2D Clarity' : '3D Glass'}
          </button>

          <button
            type="button"
            onClick={() => setQuality((q) => (q === 'high' ? 'mobile' : 'high'))}
            className="inline-flex px-2 py-1 text-xs rounded-lg border border-white/10 bg-slate-900 text-slate-300 cursor-pointer"
          >
            GPU: {quality === 'high' ? 'High' : 'Low'}
          </button>
        </div>
      </header>

      {webglLost && (
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-amber-400/25 bg-amber-950/70 px-3 text-xs text-amber-100">
          <span role="status">3D rendering is unavailable. The board is in 2D Clarity.</span>
          <button type="button" onClick={retry3D} className="shrink-0 px-2 py-2 font-semibold underline cursor-pointer">
            Retry 3D
          </button>
        </div>
      )}

      {/* Main Canvas Stage */}
      <main className="relative flex-1 min-h-0 [container-type:size]">
        {renderMode === '3d' && !webglLost ? (
          <GlassGobanScene
            canvasRetryKey={canvasRetryKey}
            boardRevision={boardRevision}
            size={size}
            board={board}
            lastMove={lastMove}
            ghostCoord={ghostCoord}
            playerTurnColor={turnColor}
            cameraPreset={cameraPreset}
            cameraRevision={cameraRevision}
            restore3DPose={restore3DPose}
            saved3DPose={saved3DPose}
            topdownZoom={topdownZoom}
            zoomRevision={zoomRevision}
            onTopdownZoomChange={setDisplayedZoom}
            backdrop={backdrop}
            mood={mood}
            quality={quality}
            xianxiaTheme={xianxiaTheme}
            reducedMotion={reducedMotion}
            onSelectCoord={handleSelectCoord}
            onHoverCoord={setHoverCoord}
            onFps={setMetrics}
            onWebglError={handleWebglError}
          />
        ) : (
          <ClarityBoard2D
            size={size}
            board={board}
            lastMove={lastMove}
            ghostCoord={ghostCoord}
            playerTurnColor={turnColor}
            onSelectCoord={handleSelectCoord}
          />
        )}

        <button type="button" onClick={() => setShowChat(open => !open)}
          aria-label={`Conversation, ${messages.length} messages${unread ? ', unread' : ''}`}
          aria-expanded={showChat} aria-controls="conversation"
          className={`${overlayButton} absolute top-3 left-3 z-10 min-w-11 flex items-center justify-center gap-1.5`}>
          <MessageSquare className="size-4 text-cyan-200" />
          <span className="rounded-full bg-white/10 px-1.5 tabular-nums">{messages.length}</span>
          {!showChat && unread && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-cyan-300" />}
        </button>

        {toastVisible && (
          <div className="absolute top-16 left-3 z-10 flex w-max max-w-[min(19rem,calc(100%-1.5rem))] items-start rounded-xl border border-cyan-300/25 bg-slate-950/90 shadow-xl">
            <button type="button" onClick={() => setShowChat(true)} aria-label={`Open conversation: ${latest.text}`}
              className="min-w-0 px-3 py-2 text-left text-xs">
              <span className="block font-semibold text-cyan-200">{latest.sender === 'player' ? 'You' : opponentName}</span>
              <span role="status" className="line-clamp-3">{latest.text}</span>
            </button>
            <button type="button" aria-label="Dismiss message" onClick={() => setHiddenToast(latest.id)}
              className="min-h-8 min-w-8 text-lg text-slate-300">×</button>
          </div>
        )}

        {showChat && (
          <aside id="conversation" aria-label="Conversation history"
            className="absolute left-3 top-16 bottom-auto z-20 flex max-h-[calc(100%-4.75rem)] w-[min(23rem,calc(100%-1.5rem))] flex-col rounded-xl border border-white/15 bg-slate-950/95 shadow-2xl">
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-3">
              <h2 className="text-sm font-semibold">Conversation</h2>
              <button type="button" className="min-h-11 text-xs capitalize text-cyan-200" onClick={() => {
                const moods: MoodId[] = ['calm', 'amused', 'startled', 'deadpan'];
                setMood(current => moods[(moods.indexOf(current) + 1) % moods.length]!);
              }}>Mood: {mood}</button>
            </header>
            <div ref={historyList} className="flex max-h-64 flex-col gap-2 overflow-y-auto p-3">
              {messages.map(m => (
                <div key={m.id} className={`max-w-[90%] shrink-0 rounded-xl px-3 py-2 text-xs break-words ${m.sender === 'player'
                  ? 'self-end bg-amber-400/10 text-amber-100' : 'self-start bg-cyan-400/10 text-cyan-100'}`}>
                  <strong className="mb-0.5 block">{m.sender === 'player' ? 'You' : opponentName}{m.moveLabel && ` (${m.moveLabel})`}</strong>
                  {m.text}
                </div>
              ))}
            </div>
          </aside>
        )}

        {renderMode === '3d' && (
          <div className="absolute bottom-3 right-3 z-10 flex items-center gap-1.5">
            {cameraPreset === 'topdown' && (
              <select aria-label="Top-down zoom" value={displayedZoom ?? 'custom'} className={overlayButton}
                onChange={event => {
                  const zoom = Number(event.target.value);
                  if (zoom !== 1 && zoom !== 1.8 && zoom !== 2.6) return;
                  setDisplayedZoom(zoom);
                  setTopdownZoom(zoom);
                  setZoomRevision(revision => revision + 1);
                }}>
                {displayedZoom === null && <option value="custom" disabled>Custom</option>}
                {[1, 1.8, 2.6].map(zoom => <option key={zoom} value={zoom}>{zoom}×</option>)}
              </select>
            )}
            <div ref={viewMenu} className="relative">
              <button type="button" aria-expanded={viewOpen} aria-controls="view-options"
                className={`${overlayButton} flex items-center gap-1.5`} onClick={() => setViewOpen(open => !open)}>
                <Orbit className="size-4 text-cyan-200" />View
              </button>
              {viewOpen && (
                <div id="view-options" className="absolute right-0 bottom-full mb-1.5 grid max-h-[calc(100cqh-4.5rem)] w-max overflow-y-auto rounded-xl border border-white/15 bg-slate-950/95 p-1 shadow-xl">
                  {THREE_D_ANGLES.map(angle => (
                    <button key={angle.id} type="button" onClick={() => selectCameraPreset(angle.id)}
                      aria-pressed={cameraPreset === angle.id}
                      className="min-h-11 rounded-lg px-3 text-left text-xs aria-pressed:bg-cyan-400/15 aria-pressed:text-cyan-200">
                      {angle.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" onClick={toggleTopDownFlip}
              className={`${overlayButton} flex items-center gap-1.5 text-cyan-200`}>
              <FlipVertical2 className="size-4" />{cameraPreset === 'topdown' ? 'Flip to 3D' : 'Top-Down'}
            </button>
          </div>
        )}
      </main>

      {/* Bottom Turn & Message Bar */}
      <footer className="z-20 shrink-0 border-t border-white/10 bg-slate-950/85 backdrop-blur-md px-3 py-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-3 h-3 rounded-full border shrink-0 ${
                turnColor === 1 ? 'bg-slate-900 border-cyan-400' : 'bg-slate-100 border-slate-400'
              }`}
            />
            <span className="font-mono font-semibold text-cyan-300">{activeCoordLabel}</span>
            {ghostCoord && (
              <button
                type="button"
                onClick={() => {
                  setGhostCoord(null);
                  setHoverCoord(null);
                  setStatusNotice(null);
                }}
                aria-label="Clear selected stone"
                className="rounded px-1.5 py-0.5 text-[11px] border border-white/10 bg-slate-900 text-slate-300 hover:text-white cursor-pointer"
              >
                Clear
              </button>
            )}
            {statusNotice && <span className="text-slate-400 truncate">{statusNotice}</span>}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label className="flex items-center gap-1 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoFlipBack}
                onChange={(e) => setAutoFlipBack(e.target.checked)}
                className="accent-cyan-400"
              />
              Auto-flip
            </label>
            <button
              type="button"
              onClick={() => handleSizeSwitch(size)}
              title="Reset preset"
              className="p-1.5 rounded-lg border border-white/10 bg-slate-900 text-slate-300 hover:text-white cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Fine Nudge Controls + Message Input + Confirm */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="max-sm:basis-full flex items-center justify-between sm:justify-start gap-0.5 rounded-lg bg-slate-900 border border-white/10 p-0.5 shrink-0">
            <button type="button" onClick={() => nudgeGhost(-1, 0)} aria-label="Nudge left" className="grid place-items-center min-h-11 min-w-11 max-sm:flex-1 text-slate-300 hover:text-white cursor-pointer">
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => nudgeGhost(0, -1)} aria-label="Nudge up" className="grid place-items-center min-h-11 min-w-11 max-sm:flex-1 text-slate-300 hover:text-white cursor-pointer">
              <ArrowUp className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => nudgeGhost(0, 1)} aria-label="Nudge down" className="grid place-items-center min-h-11 min-w-11 max-sm:flex-1 text-slate-300 hover:text-white cursor-pointer">
              <ArrowDown className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => nudgeGhost(1, 0)} aria-label="Nudge right" className="grid place-items-center min-h-11 min-w-11 max-sm:flex-1 text-slate-300 hover:text-white cursor-pointer">
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <input
            type="text"
            value={messageInput}
            onChange={(e) => setMessageInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && canSubmit) {
                submitAction();
              }
            }}
            aria-label="Message for opponent"
            placeholder={canPlace ? 'Add a message with your move…' : 'Message opponent, or aim a stone to place…'}
            className="flex-1 min-w-0 rounded-xl border border-white/15 bg-slate-900/90 px-3 py-2 text-base [@media(pointer:fine)]:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
          />

          <button
            type="button"
            disabled={!canSubmit}
            onClick={submitAction}
            className="flex items-center min-h-11 gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-400 text-slate-950 font-semibold text-xs sm:text-sm disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{ghostCoord ? `Place ${coordToGtp(ghostCoord, size)}` : canSendOnly ? 'Send' : 'Place'}</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
