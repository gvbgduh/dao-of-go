import { getGtpColumns, getHoshiPoints, isBoardCoord, isBoardSize, type BoardSize, type CellValue, type Coord, type StoneColor } from '../goPreview.ts';

interface ClarityBoard2DProps {
  size: BoardSize;
  board: CellValue[];
  lastMove: Coord | null;
  ghostCoord: Coord | null;
  playerTurnColor: StoneColor;
  onSelectCoord: (coord: Coord) => void;
}

export function ClarityBoard2D({
  size,
  board,
  lastMove,
  ghostCoord,
  playerTurnColor,
  onSelectCoord,
}: ClarityBoard2DProps) {
  if (!isBoardSize(size)) return null;
  const pad = 34;
  const viewSize = 520;
  const inner = viewSize - pad * 2;
  const step = inner / (size - 1);
  const cols = getGtpColumns(size);
  const hoshi = getHoshiPoints(size);
  const ghostValid = ghostCoord !== null && isBoardCoord(ghostCoord, size);
  const ghostOccupied = ghostValid && board[ghostCoord.row * size + ghostCoord.col] !== 0;

  return (
    <div className="w-full h-full flex items-center justify-center p-2 sm:p-4 bg-slate-950/90">
      <div className="relative w-full max-w-[min(88vw,64dvh,calc(100cqh-2rem))] aspect-square rounded-2xl border border-cyan-400/25 bg-slate-900/80 shadow-[0_0_50px_rgba(34,211,238,0.14)] p-2">
        <svg viewBox={`0 0 ${viewSize} ${viewSize}`} className="w-full h-full touch-none select-none">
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
                <line x1={pad} y1={p} x2={viewSize - pad} y2={p} stroke="#22d3ee" strokeOpacity={0.35} strokeWidth={1.1} />
                <line x1={p} y1={pad} x2={p} y2={viewSize - pad} stroke="#22d3ee" strokeOpacity={0.35} strokeWidth={1.1} />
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
                {lastMove && lastMove.col === col && lastMove.row === row && (
                  <circle cx={cx} cy={cy} r={step * 0.2} fill="none" stroke="#22d3ee" strokeWidth={2} />
                )}
              </g>
            );
          })}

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

          {/* Invisible hit targets */}
          {Array.from({ length: size * size }, (_, idx) => {
            const col = idx % size;
            const row = Math.floor(idx / size);
            return (
              <rect
                key={idx}
                x={pad + col * step - step / 2}
                y={pad + row * step - step / 2}
                width={step}
                height={step}
                fill="transparent"
                className="cursor-pointer"
                onClick={() => onSelectCoord({ col, row })}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
