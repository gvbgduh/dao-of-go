import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BoardSize } from '@dao-of-go/shared';
import type { BoardCellValue as CellValue, BoardCoord as Coord, BoardStoneSign as StoneColor } from '../../go/boardState';
import { getGtpColumns, getHoshiPoints, coordKey } from '../../go/boardState';
import { clampZoom, panLimit, ZOOM_PRESETS, isBoardCoord, isBoardSize, type BoardOverlays } from './boardTypes';

interface ClarityBoard2DProps extends BoardOverlays {
  tapResetKey?: string | number;
  size: BoardSize;
  board: CellValue[];
  lastMove: Coord | null;
  ghostCoord: Coord | null;
  playerTurnColor: StoneColor;
  onHoverCoord?: (coord: Coord | null) => void;
  onSelectCoord: (coord: Coord) => void;
}

const VIEW_SIZE = 520;
function clampPan(nextPan: { x: number; y: number }, zoom: number): { x: number; y: number } {
  const maxPan = panLimit(VIEW_SIZE, zoom);
  return {
    x: Math.max(-maxPan, Math.min(maxPan, nextPan.x)),
    y: Math.max(-maxPan, Math.min(maxPan, nextPan.y)),
  };
}

function matchZoomPreset(zoom: number): number | null {
  return ZOOM_PRESETS.find((preset) => Math.abs(zoom - preset) <= 0.02) ?? null;
}

export function ClarityBoard2D({
  deadStoneKeys, highlightCoords, libertyCoords, atariCoords, interactive = true,
  tapResetKey,
  size,
  board,
  lastMove,
  ghostCoord,
  playerTurnColor,
  onSelectCoord, onHoverCoord,
}: ClarityBoard2DProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [displayedZoom, setDisplayedZoom] = useState<number | null>(1);

  const svgRef = useRef<SVGSVGElement>(null);
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  const onSelectRef = useRef(onSelectCoord);
  zoomRef.current = zoom;
  panRef.current = pan;
  onSelectRef.current = onSelectCoord;

  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const tapRef = useRef<{ id: number; startX: number; startY: number; downCoord: Coord | null; aborted: boolean } | null>(null);
  const pinchRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    zoom: number;
    pan: { x: number; y: number };
  } | null>(null);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setDisplayedZoom(1);
    pointersRef.current.clear();
    tapRef.current = null;
    pinchRef.current = null;
  }, [size]);

  useLayoutEffect(() => {
    tapRef.current = null;
    const pointers = pointersRef.current;
    function cancelGesture() {
      pointers.clear();
      tapRef.current = null;
      pinchRef.current = null;
      onHoverCoord?.(null);
    }
    window.addEventListener('blur', cancelGesture);
    return () => {
      window.removeEventListener('blur', cancelGesture);
      cancelGesture();
    };
  }, [tapResetKey, interactive, onHoverCoord, size]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    function onWheel(event: WheelEvent) {
      event.preventDefault();
      if (tapRef.current) tapRef.current.aborted = true;
      const nextZoom = clampZoom(zoomRef.current * Math.exp(-event.deltaY * 0.0015));
      const nextPan = clampPan(panRef.current, nextZoom);
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setZoom(nextZoom);
      setPan(nextPan);
      setDisplayedZoom(matchZoomPreset(nextZoom));
    }
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [size]);

  if (!isBoardSize(size)) return null;

  const pad = 34;
  const inner = VIEW_SIZE - pad * 2;
  const step = inner / (size - 1);
  const cols = getGtpColumns(size);
  const hoshi = getHoshiPoints(size);
  const ghostValid = ghostCoord !== null && isBoardCoord(ghostCoord, size);
  const ghostOccupied = ghostValid && board[ghostCoord.row * size + ghostCoord.col] !== 0;

  const vbSize = VIEW_SIZE / zoom;
  const vbX = (VIEW_SIZE - vbSize) / 2 - pan.x;
  const vbY = (VIEW_SIZE - vbSize) / 2 - pan.y;

  function clientToGridCoord(clientX: number, clientY: number): Coord | null {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const curZoom = zoomRef.current;
    const curPan = panRef.current;
    const curVbSize = VIEW_SIZE / curZoom;
    const curVbX = (VIEW_SIZE - curVbSize) / 2 - curPan.x;
    const curVbY = (VIEW_SIZE - curVbSize) / 2 - curPan.y;
    const scale = Math.min(rect.width / curVbSize, rect.height / curVbSize);
    const offsetX = (rect.width - curVbSize * scale) / 2;
    const offsetY = (rect.height - curVbSize * scale) / 2;
    const svgX = curVbX + (clientX - rect.left - offsetX) / scale;
    const svgY = curVbY + (clientY - rect.top - offsetY) / scale;
    const col = Math.round((svgX - pad) / step);
    const row = Math.round((svgY - pad) / step);
    const maxOffset = step * 0.52;
    if (
      !isBoardCoord({ col, row }, size)
      || Math.abs(svgX - (pad + col * step)) > maxOffset
      || Math.abs(svgY - (pad + row * step)) > maxOffset
    ) {
      return null;
    }
    return { col, row };
  }

  function svgScalePerPixel(): number {
    const svg = svgRef.current;
    if (!svg) return 1;
    const rect = svg.getBoundingClientRect();
    const minSide = Math.max(1, Math.min(rect.width, rect.height));
    return (VIEW_SIZE / zoomRef.current) / minSide;
  }

  function handlePointerDown(event: React.PointerEvent<SVGSVGElement>) {
    const pointers = pointersRef.current;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    onHoverCoord?.(null);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic or unsupported pointers may lack capture.
    }
    if (pointers.size === 1 && event.isPrimary && event.button === 0) {
      tapRef.current = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        downCoord: clientToGridCoord(event.clientX, event.clientY),
        aborted: false,
      };
    } else if (pointers.size === 2) {
      if (tapRef.current) tapRef.current.aborted = true;
      const pts = Array.from(pointers.values());
      const p1 = pts[0]!;
      const p2 = pts[1]!;
      pinchRef.current = {
        dist: Math.max(10, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
        midX: (p1.x + p2.x) / 2,
        midY: (p1.y + p2.y) / 2,
        zoom: zoomRef.current,
        pan: panRef.current,
      };
    } else if (tapRef.current) {
      tapRef.current.aborted = true;
    }
  }

  function handlePointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const pointers = pointersRef.current;
    const prevPoint = pointers.get(event.pointerId);
    if (!prevPoint) {
      if (event.pointerType !== 'touch') onHoverCoord?.(clientToGridCoord(event.clientX, event.clientY));
      return;
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size === 2 && pinchRef.current) {
      const pts = Array.from(pointers.values());
      const p1 = pts[0]!;
      const p2 = pts[1]!;
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;
      const nextZoom = clampZoom(pinchRef.current.zoom * (dist / pinchRef.current.dist));
      const rect = event.currentTarget.getBoundingClientRect();
      const minSide = Math.max(1, Math.min(rect.width, rect.height));
      const scaleFactor = (VIEW_SIZE / nextZoom) / minSide;
      const nextPan = clampPan(
        {
          x: pinchRef.current.pan.x + (midX - pinchRef.current.midX) * scaleFactor,
          y: pinchRef.current.pan.y + (midY - pinchRef.current.midY) * scaleFactor,
        },
        nextZoom,
      );
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setZoom(nextZoom);
      setPan(nextPan);
      setDisplayedZoom(matchZoomPreset(nextZoom));
      return;
    }

    if (pointers.size === 1 && tapRef.current?.id === event.pointerId) {
      if (!tapRef.current.aborted) {
        const distFromStart = Math.hypot(event.clientX - tapRef.current.startX, event.clientY - tapRef.current.startY);
        if (distFromStart <= 8) return;
        tapRef.current.aborted = true;
      }
      const dx = event.clientX - prevPoint.x;
      const dy = event.clientY - prevPoint.y;
      const unitPerPx = svgScalePerPixel();
      const nextPan = clampPan(
        { x: panRef.current.x + dx * unitPerPx, y: panRef.current.y + dy * unitPerPx },
        zoomRef.current,
      );
      panRef.current = nextPan;
      setPan(nextPan);
    }
  }

  function finishPointer(event: React.PointerEvent<SVGSVGElement>, allowTap: boolean) {
    const pointers = pointersRef.current;
    const tap = tapRef.current;
    const wasSingle = pointers.size === 1 && tap?.id === event.pointerId;

    if (allowTap && wasSingle && !tap.aborted &&
        event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY))) {
      const dist = Math.hypot(event.clientX - tap.startX, event.clientY - tap.startY);
      if (dist <= 8) {
        const coord = clientToGridCoord(event.clientX, event.clientY);
        if (interactive && coord && tap.downCoord &&
            coord.col === tap.downCoord.col && coord.row === tap.downCoord.row) {
          onSelectRef.current(coord);
        }
      }
    }

    onHoverCoord?.(null);
    pointers.delete(event.pointerId);
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release failure.
    }
    if (pointers.size < 2) pinchRef.current = null;
    if (pointers.size === 0 || tap?.id === event.pointerId) tapRef.current = null;
  }

  function handleSelectZoom(nextZoom: number) {
    if (!ZOOM_PRESETS.includes(nextZoom)) return;
    let nextPan = { x: 0, y: 0 };
    if (nextZoom > 1) {
      if (ghostValid) {
        const gx = pad + ghostCoord.col * step;
        const gy = pad + ghostCoord.row * step;
        nextPan = clampPan({ x: VIEW_SIZE / 2 - gx, y: VIEW_SIZE / 2 - gy }, nextZoom);
      } else {
        nextPan = clampPan(panRef.current, nextZoom);
      }
    }
    zoomRef.current = nextZoom;
    panRef.current = nextPan;
    setZoom(nextZoom);
    setPan(nextPan);
    setDisplayedZoom(nextZoom);
  }

  return (
    <div className="relative w-full h-full flex items-center justify-center p-2 sm:p-4 bg-slate-950/90">
      <div className="relative w-full max-w-[min(88vw,64dvh,calc(100cqh-2rem))] aspect-square rounded-2xl border border-cyan-400/25 bg-slate-900/80 shadow-[0_0_50px_rgba(34,211,238,0.14)] p-2 overflow-hidden">
        <svg
          ref={svgRef}
          viewBox={`${vbX} ${vbY} ${vbSize} ${vbSize}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => onHoverCoord?.(null)}
          onPointerUp={(e) => finishPointer(e, true)}
          onPointerCancel={(e) => finishPointer(e, false)}
          onLostPointerCapture={(e) => finishPointer(e, false)}
          className="w-full h-full touch-none select-none cursor-grab active:cursor-grabbing"
        >
          <defs>
            <radialGradient id="stoneB" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#475569" />
              <stop offset="45%" stopColor="#0f172a" />
              <stop offset="100%" stopColor="#020617" />
            </radialGradient>
            <radialGradient id="stoneW" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="70%" stopColor="#e2e8f0" />
              <stop offset="100%" stopColor="#94a3b8" />
            </radialGradient>
          </defs>

          {/* Grid lines & labels */}
          {Array.from({ length: size }, (_, i) => {
            const p = pad + i * step;
            return (
              <g key={i}>
                <line x1={pad} y1={p} x2={VIEW_SIZE - pad} y2={p} stroke="#22d3ee" strokeOpacity={0.35} strokeWidth={1.1} />
                <line x1={p} y1={pad} x2={p} y2={VIEW_SIZE - pad} stroke="#22d3ee" strokeOpacity={0.35} strokeWidth={1.1} />
                <text x={p} y={pad - 14} textAnchor="middle" fill="#94a3b8" fontSize={size === 19 ? 10 : 12}>
                  {cols[i]}
                </text>
                <text x={pad - 15} y={p + 4} textAnchor="middle" fill="#94a3b8" fontSize={size === 19 ? 10 : 12}>
                  {size - i}
                </text>
              </g>
            );
          })}

          {/* Hoshi */}
          {hoshi.map((pt, i) => (
            <circle
              key={i}
              cx={pad + pt.col * step}
              cy={pad + pt.row * step}
              r={size === 19 ? 3 : 4}
              fill="#67e8f9"
              fillOpacity={0.8}
            />
          ))}

          {/* Stones */}
          {board.map((val, idx) => {
            if (val !== 1 && val !== -1) return null;
            const col = idx % size;
            const row = Math.floor(idx / size);
            if (!isBoardCoord({ col, row }, size)) return null;
            const cx = pad + col * step;
            const cy = pad + row * step;
            return (
              <g key={idx}>
                <circle
                  cx={cx}
                  cy={cy}
                  r={step * 0.46}
                  fill={val === 1 ? 'url(#stoneB)' : 'url(#stoneW)'}
                  stroke={val === 1 ? '#38bdf8' : '#cbd5e1'}
                  strokeOpacity={val === 1 ? 0.35 : 0.7}
                  strokeWidth={1}
                />
                {deadStoneKeys?.has(coordKey({ col, row })) && <path transform={`translate(${cx} ${cy}) scale(${step})`} d="M-.2,-.2 L.2,.2 M-.2,.2 L.2,-.2" stroke="#fb7185" strokeWidth=".09" />}
                {lastMove && lastMove.col === col && lastMove.row === row && (
                  <circle cx={cx} cy={cy} r={step * 0.2} fill="none" stroke="#22d3ee" strokeWidth={2} />
                )}
              </g>
            );
          })}

          {highlightCoords?.map(point => <circle key={coordKey(point)} cx={pad + point.col * step} cy={pad + point.row * step}
            r={step * .46} fill="none" stroke="#67e8f9" opacity={.75} strokeWidth={2} />)}
          {libertyCoords?.map(point => isBoardCoord(point, size) && board[point.row * size + point.col] === 0 &&
            <circle key={coordKey(point)} cx={pad + point.col * step} cy={pad + point.row * step}
              r={step * .12} fill="#12453f" stroke="#67ffda" strokeWidth={step * .045} />)}
          {atariCoords?.map(point => isBoardCoord(point, size) && Math.abs(board[point.row * size + point.col] ?? 0) === 1 &&
            <circle key={coordKey(point)} cx={pad + point.col * step} cy={pad + point.row * step}
              r={step * .38} fill="none" stroke="#ff936d" strokeWidth={step * .07} />)}
          {/* Ghost Preview */}
          {ghostValid && (
            <g>
              <circle
                cx={pad + ghostCoord.col * step}
                cy={pad + ghostCoord.row * step}
                r={step * 0.45}
                fill={ghostOccupied ? 'none' : playerTurnColor === 1 ? '#1e293b' : '#f8fafc'}
                fillOpacity={0.62}
                stroke={ghostOccupied ? '#fb7185' : '#22d3ee'}
                strokeWidth={2}
              />
            </g>
          )}
        </svg>
      </div>

      {/* Single-cell 2D Zoom Dropdown */}
      <div className="absolute bottom-3 right-3 z-10 flex items-center gap-1.5">
        <select
          aria-label="2D zoom"
          value={displayedZoom ?? 'custom'}
          onChange={(e) => handleSelectZoom(Number(e.target.value))}
          className="min-h-11 rounded-xl border border-white/15 bg-slate-950/90 px-3 text-xs font-semibold text-slate-100 shadow-lg cursor-pointer"
        >
          {displayedZoom === null && <option value="custom" disabled>Custom</option>}
          {ZOOM_PRESETS.map((z) => (
            <option key={z} value={z}>{z}×</option>
          ))}
        </select>
      </div>
    </div>
  );
}
