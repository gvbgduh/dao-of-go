import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Eye,
  FlipVertical2,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  ZoomIn,
} from 'lucide-react';
import { GlassGobanScene } from './components/GlassGobanScene.tsx';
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

  const [last3dAngle, setLast3dAngle] = useState<ThreeDAnglePreset>('side34');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('side34');
  const [autoFlipBack, setAutoFlipBack] = useState(true);
  const [topdownZoom, setTopdownZoom] = useState(1);
  const [renderMode, setRenderMode] = useState<'3d' | '2d'>('3d');
  const [backdrop, setBackdrop] = useState<BackdropId>('starry-void');
  const [mood, setMood] = useState<MoodId>('calm');
  const [xianxiaTheme, setXianxiaTheme] = useState(true);
  const [quality, setQuality] = useState<QualityTier>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'mobile' : 'high',
  );
  const [metrics, setMetrics] = useState<{ fps: number; p95: number } | null>(null);
  const [webglLost, setWebglLost] = useState(false);
  const [canvasRetryKey, setCanvasRetryKey] = useState(0);

  const showClarity = useCallback(() => {
    setMetrics(null);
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
    setRenderMode('3d');
  }, []);

  const [messageInput, setMessageInput] = useState('');
  const [showChat, setShowChat] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 1,
      sender: 'opponent',
      moveLabel: 'H7',
      text: MOOD_QUIPS.calm.xianxia,
    },
  ]);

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

  const selectCameraPreset = useCallback((preset: CameraPreset) => {
    if (preset !== 'topdown' && preset !== 'orbit') setLast3dAngle(preset);
    if (autoFlipBack && preset !== 'topdown') setTopdownZoom(1);
    setCameraPreset(preset);
  }, [autoFlipBack]);

  const cycle3dAngle = useCallback(() => {
    const idx = THREE_D_ANGLES.findIndex((a) => a.id === last3dAngle);
    const next = THREE_D_ANGLES[(idx + 1) % THREE_D_ANGLES.length]!.id;
    selectCameraPreset(next);
  }, [last3dAngle, selectCameraPreset]);

  const toggleTopDownFlip = useCallback(() => {
    selectCameraPreset(cameraPreset === 'topdown' ? last3dAngle : 'topdown');
  }, [cameraPreset, last3dAngle, selectCameraPreset]);

  function askOpponent() {
    const text = messageInput.trim();
    if (!text) return;
    setMessages(prev => [...prev,
      { id: prev.length + 1, sender: 'player', text },
      { id: prev.length + 2, sender: 'opponent', text: xianxiaTheme
        ? '“Count the liberties of the nearest group with me. Even a spirit needs room to breathe.”'
        : '“Let’s start with the nearest group. How many liberties can you count?”' },
    ]);
    setMessageInput('');
    setShowChat(true);
  }

  const handleSelectCoord = useCallback(
    (coord: Coord) => {
      if (!isBoardCoord(coord, size)) {
        setGhostCoord(null);
        return;
      }
      if (board[coord.row * size + coord.col] !== 0) {
        setGhostCoord(null);
        setStatusNotice(`${coordToGtp(coord, size)} is occupied.`);
        return;
      }
      setGhostCoord(coord);
      setStatusNotice(null);
    },
    [board, size],
  );

  const nudgeGhost = useCallback(
    (dc: number, dr: number) => {
      const base = ghostCoord ?? { col: Math.floor(size / 2), row: Math.floor(size / 2) };
      const col = Math.max(0, Math.min(size - 1, base.col + dc));
      const row = Math.max(0, Math.min(size - 1, base.row + dr));
      setGhostCoord({ col, row });
    },
    [ghostCoord, size],
  );

  const confirmMove = useCallback(() => {
    if (!ghostCoord) return;
    if (!isBoardCoord(ghostCoord, size)) {
      setGhostCoord(null);
      setHoverCoord(null);
      setStatusNotice('That intersection is outside the current board.');
      return;
    }
    const res = tryPlaceStone(board, size, ghostCoord, turnColor, seenPositions);
    if (!res.ok) {
      setGhostCoord(null);
      setHoverCoord(null);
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

    setMessages(prev => [...prev, {
      id: prev.length + 1, sender: 'opponent', moveLabel: label,
      text: xianxiaTheme ? MOOD_QUIPS[nextMood].xianxia : MOOD_QUIPS[nextMood].classic,
    }]);

    if (autoFlipBack && cameraPreset === 'topdown') {
      setTopdownZoom(1);
      setCameraPreset(last3dAngle);
    }
  }, [autoFlipBack, board, cameraPreset, ghostCoord, last3dAngle, seenPositions, size, turnColor, xianxiaTheme]);

  const activeCoordLabel = ghostCoord
    ? coordToGtp(ghostCoord, size)
    : hoverCoord
      ? coordToGtp(hoverCoord, size)
      : 'Aim on board';

  const opponentName = xianxiaTheme ? 'Seventh-Peak Dry Master' : 'Classic Go Sensei';
  const latestOpponentMsg = [...messages].reverse().find((m) => m.sender === 'opponent')?.text ?? '';
  const active3dLabel = THREE_D_ANGLES.find((a) => a.id === last3dAngle)?.label ?? 'Side 3/4';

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
            GPU: {quality === 'high' ? 'High' : 'Mobile'}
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
      <main className="relative flex-1 min-h-0">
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
            topdownZoom={topdownZoom}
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

        {/* Opponent Presence Dialogue Overlay */}
        <div className="pointer-events-none absolute top-3 left-3 right-3 sm:right-auto sm:max-w-md z-10">
          <div className="pointer-events-auto rounded-xl border border-white/12 bg-slate-950/70 backdrop-blur-md px-3 py-2 shadow-lg">
            <div className="flex items-center justify-between gap-2 text-[11px] text-cyan-300 mb-0.5">
              <span className="font-semibold">{opponentName}</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setMood((m) =>
                      m === 'calm'
                        ? 'amused'
                        : m === 'amused'
                          ? 'startled'
                          : m === 'startled'
                            ? 'deadpan'
                            : 'calm',
                    )
                  }
                  className="px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/10 text-slate-300 capitalize cursor-pointer"
                >
                  Mood: {mood}
                </button>
                <button
                  type="button"
                  onClick={() => setShowChat((v) => !v)}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/5 hover:bg-white/10 text-slate-200 cursor-pointer"
                >
                  <MessageSquare className="w-3 h-3" />
                  {messages.length}
                </button>
              </div>
            </div>
            <p className="text-xs text-slate-200 leading-snug">{latestOpponentMsg}</p>
          </div>
        </div>

        {/* Collapsible Chat Drawer */}
        {showChat && (
          <aside className="absolute top-24 left-3 right-3 sm:left-3 sm:right-auto sm:w-96 max-h-56 overflow-y-auto z-20 rounded-xl border border-white/15 bg-slate-950/90 backdrop-blur-lg p-3 space-y-2 shadow-2xl">
            {messages.map((m) => (
              <div key={m.id} className="text-xs">
                <span className={m.sender === 'player' ? 'text-amber-300 font-semibold' : 'text-cyan-300 font-semibold'}>
                  {m.sender === 'player' ? 'You' : opponentName}
                  {m.moveLabel ? ` (${m.moveLabel})` : ''}:{' '}
                </span>
                <span className="text-slate-200">{m.text}</span>
              </div>
            ))}
          </aside>
        )}

        {/* Camera Angle Switcher & Top-Down Flip Controls */}
        <div className="absolute bottom-3 right-3 z-10 flex flex-col items-end gap-2">
          {renderMode === '3d' && cameraPreset === 'topdown' && (
            <div className="flex items-center gap-1 rounded-xl border border-cyan-400/25 bg-slate-950/80 backdrop-blur-md p-1">
              <ZoomIn className="w-3.5 h-3.5 text-cyan-300 ml-1" />
              {[1, 1.8, 2.6].map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setTopdownZoom(z)}
                  className={`px-2 py-1 text-xs rounded-lg cursor-pointer ${
                    topdownZoom === z ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300'
                  }`}
                >
                  {z}×
                </button>
              ))}
            </div>
          )}

          {renderMode === '3d' && (
            <div className="flex flex-wrap justify-end items-center gap-1.5">
              {/* Desktop 3D Perspective Switcher */}
              <div className="hidden md:flex rounded-xl border border-white/10 bg-slate-950/80 backdrop-blur-md p-1 gap-1">
                {THREE_D_ANGLES.map((ang) => (
                  <button
                    key={ang.id}
                    type="button"
                    onClick={() => selectCameraPreset(ang.id)}
                    className={`px-2.5 py-1 text-xs rounded-lg cursor-pointer ${
                      cameraPreset === ang.id
                        ? 'bg-white/15 text-white font-medium'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {ang.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => selectCameraPreset('orbit')}
                  className={`px-2.5 py-1 text-xs rounded-lg cursor-pointer ${
                    cameraPreset === 'orbit'
                      ? 'bg-white/15 text-white font-medium'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Orbit
                </button>
              </div>

              {/* Mobile 1-Tap 3D Angle Cycle Pill */}
              <button
                type="button"
                onClick={cycle3dAngle}
                className="md:hidden flex items-center gap-1 px-2.5 py-2.5 rounded-xl text-xs font-medium bg-slate-900/90 text-slate-200 border border-white/15 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5 text-cyan-300" />
                <span>{active3dLabel}</span>
              </button>

              <button
                type="button"
                onClick={toggleTopDownFlip}
                className={`flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold shadow-lg border cursor-pointer transition ${
                  cameraPreset === 'topdown'
                    ? 'bg-cyan-400 text-slate-950 border-cyan-300'
                    : 'bg-slate-900/90 text-cyan-200 border-cyan-400/40 hover:bg-slate-800'
                }`}
              >
                <FlipVertical2 className="w-4 h-4" />
                {cameraPreset === 'topdown' ? `Flip to ${active3dLabel}` : 'Top-Down Surface'}
              </button>
            </div>
          )}
        </div>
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
            {renderMode === '3d' && (
              <button
                type="button"
                onClick={() => selectCameraPreset('orbit')}
                title="Free Orbit"
                className="md:hidden p-1.5 rounded-lg border border-white/10 bg-slate-900 text-slate-300 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Fine Nudge Controls + Message Input + Confirm */}
        <div className="flex flex-wrap items-center gap-2">
          {ghostCoord && (
            <div className="max-sm:basis-full flex items-center gap-0.5 rounded-lg bg-slate-900 border border-white/10 p-0.5 shrink-0">
              <button type="button" onClick={() => nudgeGhost(-1, 0)} aria-label="Nudge left" className="grid place-items-center min-h-11 min-w-11 text-slate-300 hover:text-white cursor-pointer">
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => nudgeGhost(0, -1)} aria-label="Nudge up" className="grid place-items-center min-h-11 min-w-11 text-slate-300 hover:text-white cursor-pointer">
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => nudgeGhost(0, 1)} aria-label="Nudge down" className="grid place-items-center min-h-11 min-w-11 text-slate-300 hover:text-white cursor-pointer">
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => nudgeGhost(1, 0)} aria-label="Nudge right" className="grid place-items-center min-h-11 min-w-11 text-slate-300 hover:text-white cursor-pointer">
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <input
            type="text"
            value={messageInput}
            onChange={(e) => setMessageInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) askOpponent();
            }}
            aria-label="Question for opponent" placeholder="Ask your opponent…"
            className="flex-1 min-w-0 rounded-xl border border-white/15 bg-slate-900/90 px-3 py-2 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
          />

          <button type="button" onClick={askOpponent} disabled={!messageInput.trim()}
            className="min-h-11 min-w-11 rounded-xl bg-slate-800 px-3 text-sm disabled:opacity-35">Ask</button>
          <button
            type="button"
            disabled={!ghostCoord}
            onClick={confirmMove}
            className="flex items-center min-h-11 gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-400 text-slate-950 font-semibold text-xs sm:text-sm disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{ghostCoord ? `Place ${coordToGtp(ghostCoord, size)}` : 'Place'}</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
