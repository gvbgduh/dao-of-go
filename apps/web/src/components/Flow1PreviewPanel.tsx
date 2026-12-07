import { useId, useMemo, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { createRulesConfig, GoGameSession } from '@dao-of-go/go-core';
import type { BoardSize, SetupStone, ThemeMode } from '@dao-of-go/shared';
import { boardCoordToGtp, getGtpColumns, getHoshiPoints } from '../go/boardState';
import type { BoardCoord } from '../go/boardState';
import type { Flow1PreviewPanelProps } from './entryTypes';

// ---------------------------------------------------------------------------
// Jade Slip Trial — deterministic 9×9 one-liberty capture opener
// ---------------------------------------------------------------------------

const TRIAL_SIZE = 9 as const satisfies BoardSize;
/** White's final liberty: E4 → [col 4, row 5] (row 0 is the top / GTP row 9). */
const TARGET: BoardCoord = { col: 4, row: 5 };

const TRIAL_STONES: readonly SetupStone[] = [
  { color: 'W', vertex: [4, 4] }, // E5 — the trapped White stone
  { color: 'B', vertex: [4, 3] }, // E6
  { color: 'B', vertex: [3, 4] }, // D5
  { color: 'B', vertex: [5, 4] }, // F5
  { color: 'B', vertex: [2, 6] }, // C3 — calm background stone
  { color: 'W', vertex: [6, 2] }, // G7 — calm background stone
];

const TRIAL_RULES = createRulesConfig({
  boardSize: TRIAL_SIZE,
  initialStones: TRIAL_STONES,
  initialPlayer: 'B',
});

type Sign = -1 | 0 | 1;
type SignGrid = readonly (readonly number[])[];

type TrialFeedback =
  | { readonly kind: 'idle' }
  | { readonly kind: 'solved'; readonly gtp: string }
  | { readonly kind: 'miss'; readonly gtp: string; readonly coord: BoardCoord }
  | { readonly kind: 'illegal'; readonly gtp: string; readonly occupied: boolean };

function initialGrid(): SignGrid {
  return GoGameSession.create(TRIAL_RULES).getSignMap();
}

function signAt(grid: SignGrid, { col, row }: BoardCoord): Sign {
  const value = grid[row]?.[col] ?? 0;
  return value > 0 ? 1 : value < 0 ? -1 : 0;
}

function sameCoord(a: BoardCoord, b: BoardCoord): boolean {
  return a.col === b.col && a.row === b.row;
}

// ---------------------------------------------------------------------------
// Shared glass styling helpers (CSS variables keep Azure Dark + Light crisp)
// ---------------------------------------------------------------------------

const glassCard =
  'rounded-2xl border border-[color:var(--border-glass)] bg-[color:var(--bg-surface)] ' +
  'shadow-[var(--shadow-glass)] backdrop-blur-xl';

const textPrimary = 'text-[color:var(--text-primary)]';
const textSecondary = 'text-[color:var(--text-secondary)]';
const textMuted = 'text-[color:var(--text-muted)]';

function toneStyle(colorVar: string, strength = 16): CSSProperties {
  return {
    color: `var(${colorVar})`,
    background: `color-mix(in srgb, var(${colorVar}) ${strength}%, transparent)`,
    borderColor: `color-mix(in srgb, var(${colorVar}) 45%, transparent)`,
  };
}

function Chip({
  active, onClick, children, ariaLabel,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
  readonly ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={ariaLabel}
      onClick={onClick}
      className={
        'min-h-[44px] rounded-full border px-4 text-sm font-semibold transition ' +
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-cyan)] ' +
        (active
          ? ''
          : 'border-[color:var(--border-glass)] bg-[color:var(--bg-surface-strong)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)]')
      }
      style={active ? toneStyle('--accent-azure', 22) : undefined}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// SVG glass mini-board
// ---------------------------------------------------------------------------

const CELL = 40;
const MARGIN = 34;

function TrialBoard({
  grid, hint, ghost, solvedAt, disabled, onTap,
}: {
  readonly grid: SignGrid;
  readonly hint: boolean;
  readonly ghost: BoardCoord | null;
  readonly solvedAt: BoardCoord | null;
  readonly disabled: boolean;
  readonly onTap: (coord: BoardCoord) => void;
}) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const size = TRIAL_SIZE;
  const columns = getGtpColumns(size);
  const hoshi = getHoshiPoints(size);
  const span = CELL * (size - 1);
  const view = span + MARGIN * 2;
  const px = (i: number) => MARGIN + i * CELL;
  const coords: BoardCoord[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) coords.push({ col, row });
  }

  return (
    <svg
      viewBox={`0 0 ${view} ${view}`}
      className="block aspect-square w-full touch-manipulation select-none"
      role="grid"
      aria-label="Jade Slip Trial 9 by 9 board"
    >
      <defs>
        <linearGradient id={`${uid}-glass`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--accent-azure-soft)" stopOpacity="0.55" />
          <stop offset="55%" stopColor="var(--bg-elevated)" stopOpacity="0.35" />
          <stop offset="100%" stopColor="var(--accent-cyan)" stopOpacity="0.18" />
        </linearGradient>
        <radialGradient id={`${uid}-black`} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#6b7280" />
          <stop offset="35%" stopColor="#1f2937" />
          <stop offset="100%" stopColor="#030712" />
        </radialGradient>
        <radialGradient id={`${uid}-white`} cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="60%" stopColor="#e5eef7" />
          <stop offset="100%" stopColor="#a9b8c8" />
        </radialGradient>
        <filter id={`${uid}-shadow`} x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="1.2" dy="2" stdDeviation="1.6" floodColor="#000" floodOpacity="0.35" />
        </filter>
      </defs>

      <rect
        x={4} y={4} width={view - 8} height={view - 8} rx={18}
        fill={`url(#${uid}-glass)`}
        stroke="var(--border-strong)" strokeWidth={1.5}
      />

      {/* Grid lines */}
      <g stroke="var(--text-muted)" strokeOpacity={0.7} strokeWidth={1.1}>
        {Array.from({ length: size }, (_, i) => (
          <g key={i}>
            <line x1={px(0)} y1={px(i)} x2={px(size - 1)} y2={px(i)} />
            <line x1={px(i)} y1={px(0)} x2={px(i)} y2={px(size - 1)} />
          </g>
        ))}
      </g>

      {/* Coordinate labels: A..J skipping I, 9..1 */}
      <g fill="var(--text-muted)" fontSize={12} fontWeight={600} textAnchor="middle">
        {columns.map((letter, i) => (
          <g key={letter}>
            <text x={px(i)} y={MARGIN - 16} dominantBaseline="middle">{letter}</text>
            <text x={px(i)} y={view - MARGIN + 17} dominantBaseline="middle">{letter}</text>
          </g>
        ))}
        {Array.from({ length: size }, (_, row) => (
          <g key={row}>
            <text x={MARGIN - 18} y={px(row)} dominantBaseline="middle">{size - row}</text>
            <text x={view - MARGIN + 18} y={px(row)} dominantBaseline="middle">{size - row}</text>
          </g>
        ))}
      </g>

      {/* Hoshi */}
      <g fill="var(--text-secondary)">
        {hoshi.map((p) => (
          <circle key={`${p.col},${p.row}`} cx={px(p.col)} cy={px(p.row)} r={3.4} />
        ))}
      </g>

      {/* Hint pulse on the final liberty */}
      {hint && !solvedAt && (
        <circle
          cx={px(TARGET.col)} cy={px(TARGET.row)} r={14}
          fill="none" stroke="var(--accent-cyan)" strokeWidth={3}
        >
          <animate attributeName="r" values="11;18;11" dur="1.6s" repeatCount="indefinite" />
          <animate attributeName="opacity" values="1;0.25;1" dur="1.6s" repeatCount="indefinite" />
        </circle>
      )}

      {/* Stones */}
      {coords.map((c) => {
        const sign = signAt(grid, c);
        if (sign === 0) return null;
        return (
          <circle
            key={`s-${c.col},${c.row}`}
            cx={px(c.col)} cy={px(c.row)} r={CELL * 0.46}
            fill={`url(#${uid}-${sign === 1 ? 'black' : 'white'})`}
            stroke={sign === 1 ? '#000' : '#8796a8'} strokeWidth={0.6}
            filter={`url(#${uid}-shadow)`}
          />
        );
      })}

      {/* Ghost of a missed try */}
      {ghost && (
        <circle
          cx={px(ghost.col)} cy={px(ghost.row)} r={CELL * 0.42}
          fill={`url(#${uid}-black)`} opacity={0.4}
          stroke="var(--accent-amber)" strokeWidth={2} strokeDasharray="4 3"
        />
      )}

      {/* Solved marker */}
      {solvedAt && (
        <circle
          cx={px(solvedAt.col)} cy={px(solvedAt.row)} r={CELL * 0.2}
          fill="none" stroke="var(--accent-emerald)" strokeWidth={3}
        />
      )}

      {/* Tap targets (one full cell per intersection) */}
      <g>
        {coords.map((c) => {
          const gtp = boardCoordToGtp(c, size);
          return (
            <rect
              key={`t-${c.col},${c.row}`}
              role="gridcell"
              aria-label={`Play Black at ${gtp}`}
              tabIndex={disabled ? -1 : 0}
              x={px(c.col) - CELL / 2} y={px(c.row) - CELL / 2}
              width={CELL} height={CELL}
              fill="transparent"
              className={disabled ? '' : 'cursor-pointer outline-none focus-visible:fill-[color:var(--accent-azure-soft)]'}
              onClick={disabled ? undefined : () => onTap(c)}
              onKeyDown={disabled ? undefined : (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onTap(c);
                }
              }}
            />
          );
        })}
      </g>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Jade Slip Trial panel
// ---------------------------------------------------------------------------

const SIZE_NOTES: Record<BoardSize, { readonly xianxia: string; readonly classic: string }> = {
  9: {
    xianxia: '9×9 Quick Tactical Arena — the opener lives here. One trapped stone, zero clutter.',
    classic: '9×9 — the opener lives here. Big targets, pure capturing practice.',
  },
  13: {
    xianxia: '13×13 Inner Court — the same final-liberty seal appears inside bigger skirmishes.',
    classic: '13×13 — the same atari pattern shows up inside larger local fights.',
  },
  19: {
    xianxia: '19×19 Grand Sect Field — spotting that last breath decides whole-board battles.',
    classic: '19×19 — spotting the last liberty still decides full-board fights.',
  },
};

function JadeSlipTrial({
  themeMode, onStartGuidedTraining,
}: Flow1PreviewPanelProps) {
  const xianxia = themeMode === 'xianxia';
  const baseGrid = useMemo(initialGrid, []);
  const [grid, setGrid] = useState<SignGrid>(baseGrid);
  const [feedback, setFeedback] = useState<TrialFeedback>({ kind: 'idle' });
  const [hint, setHint] = useState(false);
  const [solvedCount, setSolvedCount] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [scaleSize, setScaleSize] = useState<BoardSize>(9);

  const solved = feedback.kind === 'solved';

  function reset() {
    setGrid(baseGrid);
    setFeedback({ kind: 'idle' });
    setHint(false);
  }

  function handleTap(coord: BoardCoord) {
    if (solved) return;
    const gtp = boardCoordToGtp(coord, TRIAL_SIZE);
    // Every try is validated against a fresh deterministic session, so wrong moves are safe.
    const session = GoGameSession.create(TRIAL_RULES);
    const result = session.playVertex('B', [coord.col, coord.row]);
    setAttempts((n) => n + 1);
    if (!result.ok) {
      setFeedback({ kind: 'illegal', gtp, occupied: signAt(baseGrid, coord) !== 0 });
      return;
    }
    if (result.move.capturedCount >= 1) {
      setGrid(session.getSignMap());
      setFeedback({ kind: 'solved', gtp });
      setSolvedCount((n) => n + 1);
      setHint(false);
      return;
    }
    setFeedback({ kind: 'miss', gtp, coord });
  }

  const ghost = feedback.kind === 'miss' ? feedback.coord : null;

  let message: ReactNode;
  let messageTone: string;
  switch (feedback.kind) {
    case 'solved':
      messageTone = '--accent-emerald';
      message = xianxia
        ? `Seal severed! By taking ${feedback.gtp}, White's last spirit breath (气) collapsed.`
        : `Capture complete! You took the final liberty at ${feedback.gtp} and removed White's trapped stone.`;
      break;
    case 'miss':
      messageTone = '--accent-amber';
      message = xianxia
        ? `${feedback.gtp} is a fine place to meditate, but White still breathes. Count the open paths around E5.`
        : `${feedback.gtp} is legal, but White at E5 still has a liberty. Which empty point touches it?`;
      break;
    case 'illegal':
      messageTone = '--accent-rose';
      message = feedback.occupied
        ? (xianxia
          ? `${feedback.gtp} is already occupied — even immortals cannot stack stones.`
          : `${feedback.gtp} is already occupied. Pick an empty intersection.`)
        : (xianxia
          ? `The Heavenly Rules forbid ${feedback.gtp}. Try another empty point.`
          : `${feedback.gtp} is not a legal move here. Try another empty point.`);
      break;
    default:
      messageTone = '--accent-azure';
      message = xianxia
        ? 'Black to play. White at E5 is gasping on a single breath (气). Seal it.'
        : 'Black to play. White at E5 has exactly one liberty left (atari). Capture it.';
  }

  return (
    <section className={`${glassCard} flex flex-col gap-4 p-4 sm:p-5`} aria-labelledby="jade-slip-title">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className={`text-xs font-semibold uppercase tracking-[0.18em] ${textMuted}`}>
            {xianxia ? 'Jade Slip Trial · 玉简' : 'Capture Trial'}
          </p>
          <h3 id="jade-slip-title" className={`text-lg font-bold ${textPrimary}`}>
            9×9 One-Liberty Capture Opener
          </h3>
        </div>
        <span
          className="inline-flex min-h-[32px] items-center rounded-full border px-3 text-xs font-semibold"
          style={toneStyle(solvedCount > 0 ? '--accent-emerald' : '--accent-azure')}
          aria-live="polite"
        >
          {solvedCount > 0 ? `Trial Solved ×${solvedCount}` : `Tries: ${attempts}`}
        </span>
      </header>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Lesson board size">
        {([9, 13, 19] as const).map((s) => (
          <Chip key={s} active={scaleSize === s} onClick={() => setScaleSize(s)}>
            {s}×{s}
          </Chip>
        ))}
      </div>
      <p className={`text-sm ${textSecondary}`}>{SIZE_NOTES[scaleSize][themeMode]}</p>

      <div className="mx-auto w-full max-w-[440px]">
        <TrialBoard
          grid={grid}
          hint={hint}
          ghost={ghost}
          solvedAt={solved ? TARGET : null}
          disabled={solved}
          onTap={handleTap}
        />
      </div>

      <p
        role="status"
        aria-live="polite"
        className="rounded-xl border px-4 py-3 text-sm font-medium"
        style={toneStyle(messageTone, 12)}
      >
        {message}
      </p>

      <div className="flex flex-wrap gap-2">
        {!solved && (
          <button
            type="button"
            onClick={() => setHint((h) => !h)}
            aria-pressed={hint}
            className="min-h-[44px] rounded-xl border px-4 text-sm font-semibold transition hover:brightness-110"
            style={toneStyle('--accent-cyan', hint ? 24 : 12)}
          >
            {hint ? 'Hide Hint' : 'Hint'}
          </button>
        )}
        {(solved || feedback.kind !== 'idle') && (
          <button
            type="button"
            onClick={reset}
            className={
              'min-h-[44px] rounded-xl border border-[color:var(--border-glass)] bg-[color:var(--bg-surface-strong)] ' +
              `px-4 text-sm font-semibold ${textPrimary} transition hover:border-[color:var(--border-strong)]`
            }
          >
            Reset Trial
          </button>
        )}
        <button
          type="button"
          onClick={() => onStartGuidedTraining({ boardSize: scaleSize })}
          className={
            'ml-auto min-h-[44px] rounded-xl px-5 text-sm font-bold text-white shadow-[var(--shadow-glass)] ' +
            'bg-[linear-gradient(135deg,var(--accent-azure),var(--accent-cyan))] transition hover:brightness-110 ' +
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-cyan)]'
          }
        >
          Take This Into Guided Training →
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Scriptures Pavilion / Go Library preview
// ---------------------------------------------------------------------------

type Depth = 'simple' | 'comprehensive';

const CORE_RULE: Record<ThemeMode, Record<Depth, readonly string[]>> = {
  xianxia: {
    simple: [
      'Every stone draws spirit breath (气) from the empty points directly beside it — up, down, left, right.',
      'Seal every breath and the stone dissolves from the board. That is a capture (提子).',
    ],
    comprehensive: [
      'Breaths (气) are the empty intersections orthogonally adjacent to a stone. Diagonals do not count — a common trap for fresh disciples.',
      'Stones of one color touching orthogonally share their breaths as a single chain. Seal the whole chain and every stone in it is lifted at once.',
      'A chain down to one breath is in 打吃 (atari). Answer it by extending, connecting, or counter-attacking — or accept the loss with dignity.',
      'You may not place a stone that has no breath unless it captures (no suicide), and you may not instantly recapture to repeat a position (ko, 劫).',
    ],
  },
  classic: {
    simple: [
      'Each stone has liberties: the empty points directly next to it (up, down, left, right).',
      'When a stone or group loses its last liberty, it is captured and removed.',
    ],
    comprehensive: [
      'Liberties are empty intersections orthogonally adjacent to a stone; diagonal points never count.',
      'Orthogonally connected stones of the same color form a group that shares liberties and is captured together.',
      'A group with exactly one liberty is in atari (打吃). Common responses: extend, connect, capture an adjacent attacker, or sacrifice.',
      'Suicide is illegal unless the move captures, and positional superko forbids recreating an earlier board position (ko, 劫).',
    ],
  },
};

interface GlossaryEntry {
  readonly hanzi: string;
  readonly pinyin: string;
  readonly english: string;
  readonly simple: string;
  readonly comprehensive: string;
}

const GLOSSARY: readonly GlossaryEntry[] = [
  {
    hanzi: '围棋', pinyin: 'Wéiqí', english: 'Go',
    simple: 'Literally “surrounding game.”',
    comprehensive: 'Literally “encirclement board game”; called Go in Japan and Baduk in Korea. Over 2,500 years old.',
  },
  {
    hanzi: '气', pinyin: 'qì', english: 'Liberties',
    simple: 'Empty points next to a stone.',
    comprehensive: 'The same character as “breath” or vital energy — stones live while they breathe.',
  },
  {
    hanzi: '打吃', pinyin: 'dǎchī', english: 'Atari',
    simple: 'One liberty left — capture threatened.',
    comprehensive: 'A direct threat to capture next move. Saying it aloud is polite in beginner games.',
  },
  {
    hanzi: '劫', pinyin: 'jié', english: 'Ko',
    simple: 'No instant recapture back and forth.',
    comprehensive: 'Means “calamity.” You must play elsewhere (a ko threat) before retaking, so positions never loop.',
  },
  {
    hanzi: '两眼活棋', pinyin: 'liǎngyǎn huóqí', english: 'Two-eye life',
    simple: 'A group with two eyes can never be captured.',
    comprehensive: 'Two separate internal empty points can never both be filled by the opponent, so the group lives unconditionally.',
  },
  {
    hanzi: '征子', pinyin: 'zhēngzǐ', english: 'Ladder',
    simple: 'A zig-zag chase that captures at the edge.',
    comprehensive: 'Repeated ataris drive a stone diagonally across the board; a friendly “ladder breaker” stone in its path spoils the chase.',
  },
  {
    hanzi: '手筋', pinyin: 'shǒujīn', english: 'Tesuji',
    simple: 'A clever, sharp local move.',
    comprehensive: 'The skilful best move in a local fight — throw-ins, snapbacks, and nets all qualify.',
  },
  {
    hanzi: '先手 / 后手', pinyin: 'xiānshǒu / hòushǒu', english: 'Sente / Gote',
    simple: 'Keeping vs. losing the initiative.',
    comprehensive: 'Sente forces a reply so you play first elsewhere; gote ends your local sequence and hands over the initiative.',
  },
];

const WISDOM: Record<ThemeMode, Record<Depth, readonly string[]>> = {
  xianxia: {
    simple: [
      'Weiqi stands among the Four Arts (琴棋书画) — zither, Go, calligraphy, painting — that every refined cultivator was expected to polish.',
      'Pavilion proverb: “Haste loses stones.” The elders say it with tea in hand, and they never spill.',
    ],
    comprehensive: [
      'Weiqi stands among the Four Arts (琴棋书画) — zither, Go, calligraphy, painting — that every refined cultivator was expected to polish.',
      'Pavilion proverb: “Haste loses stones.” The elders say it with tea in hand, and they never spill.',
      'Classic wisdom: “When the opponent’s vital point is your vital point, take it.” It is also the closest thing the Pavilion has to a dating guide.',
      'An old tale tells of a woodcutter who paused to watch two sages play one game. When he picked up his axe again, the handle had rotted away — a century had passed. Please set a reminder.',
    ],
  },
  classic: {
    simple: [
      'Go was one of the Four Arts (琴棋书画) of the Chinese scholar: zither, Go, calligraphy, and painting.',
      'Proverb: “Haste loses stones.” Slow down, count liberties, then play.',
    ],
    comprehensive: [
      'Go was one of the Four Arts (琴棋书画) of the Chinese scholar: zither, Go, calligraphy, and painting.',
      'Proverb: “Haste loses stones.” Slow down, count liberties, then play.',
      'Proverb: “Your opponent’s key point is your key point.” Shape matters to both sides.',
      'The Lanke (烂柯) legend: a woodcutter watched two old men play a single game, then found his axe handle rotted to dust — decades had passed. Go time is real.',
    ],
  },
};

function ScripturesPavilion({ themeMode }: { readonly themeMode: ThemeMode }) {
  const xianxia = themeMode === 'xianxia';
  const [depth, setDepth] = useState<Depth>('simple');
  const comprehensive = depth === 'comprehensive';

  const card =
    'rounded-xl border border-[color:var(--border-glass)] bg-[color:var(--bg-surface-strong)] p-4';

  return (
    <section className={`${glassCard} flex flex-col gap-4 p-4 sm:p-5`} aria-labelledby="pavilion-title">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className={`text-xs font-semibold uppercase tracking-[0.18em] ${textMuted}`}>
            {xianxia ? 'Scriptures Pavilion · 藏经阁' : 'Go Library Preview'}
          </p>
          <h3 id="pavilion-title" className={`text-lg font-bold ${textPrimary}`}>
            {xianxia ? 'Scrolls for the Freshly Initiated' : 'Rules & Terms at a Glance'}
          </h3>
        </div>
        <div className="flex gap-2" role="group" aria-label="Reading depth">
          <Chip active={!comprehensive} onClick={() => setDepth('simple')}>Simple</Chip>
          <Chip active={comprehensive} onClick={() => setDepth('comprehensive')}>Comprehensive</Chip>
        </div>
      </header>

      <article className={card}>
        <h4 className={`mb-2 font-bold ${textPrimary}`}>
          {xianxia ? '气与提子 · Breath & Capture' : 'Liberties & Capture · 气与提子'}
        </h4>
        <ul className={`list-disc space-y-1.5 pl-5 text-sm leading-relaxed ${textSecondary}`}>
          {CORE_RULE[themeMode][depth].map((line) => <li key={line}>{line}</li>)}
        </ul>
      </article>

      <article className={card}>
        <h4 className={`mb-3 font-bold ${textPrimary}`}>
          {xianxia ? '中文 Sect Slang · Glossary' : '中文 Go Terminology'}
        </h4>
        <dl className="grid gap-2 sm:grid-cols-2">
          {GLOSSARY.map((entry) => (
            <div
              key={entry.hanzi}
              className="rounded-lg border border-[color:var(--border-glass)] bg-[color:var(--bg-surface)] p-3"
            >
              <dt className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-lg font-bold text-[color:var(--accent-azure)]" lang="zh-Hans">{entry.hanzi}</span>
                <span className={`text-sm italic ${textSecondary}`}>{entry.pinyin}</span>
                <span className={`text-xs font-semibold uppercase tracking-wide ${textMuted}`}>{entry.english}</span>
              </dt>
              <dd className={`mt-1 text-sm ${textSecondary}`}>
                {comprehensive ? entry.comprehensive : entry.simple}
              </dd>
            </div>
          ))}
        </dl>
      </article>

      <article className={card}>
        <h4 className={`mb-2 font-bold ${textPrimary}`}>
          {xianxia ? 'History & Master Wisdom' : 'History & Classic Humor'}
        </h4>
        <ul className={`space-y-2 text-sm leading-relaxed ${textSecondary}`}>
          {WISDOM[themeMode][depth].map((line) => (
            <li key={line} className="border-l-2 border-[color:var(--accent-cyan)] pl-3">{line}</li>
          ))}
        </ul>
      </article>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Flow 1 preview panel
// ---------------------------------------------------------------------------

type Flow1Tab = 'trial' | 'pavilion';

export function Flow1PreviewPanel({ themeMode, onStartGuidedTraining }: Flow1PreviewPanelProps) {
  const [tab, setTab] = useState<Flow1Tab>('trial');
  const xianxia = themeMode === 'xianxia';
  const tabs: readonly { readonly id: Flow1Tab; readonly label: string }[] = [
    { id: 'trial', label: xianxia ? 'Jade Slip Trial' : 'Capture Trial' },
    { id: 'pavilion', label: xianxia ? 'Scriptures Pavilion' : 'Go Library' },
  ];

  return (
    <div className="flex flex-col gap-4">
      {/* Mobile / tablet switch; desktop shows both side by side. */}
      <div
        role="tablist"
        aria-label="Interactive Codex sections"
        className={`${glassCard} flex gap-1 p-1 lg:hidden`}
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={
              'min-h-[44px] flex-1 rounded-xl px-3 text-sm font-semibold transition ' +
              (tab === t.id ? textPrimary : textSecondary)
            }
            style={tab === t.id ? toneStyle('--accent-azure', 20) : undefined}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div className={tab === 'trial' ? 'block' : 'hidden lg:block'}>
          <JadeSlipTrial themeMode={themeMode} onStartGuidedTraining={onStartGuidedTraining} />
        </div>
        <div className={tab === 'pavilion' ? 'block' : 'hidden lg:block'}>
          <ScripturesPavilion themeMode={themeMode} />
        </div>
      </div>
    </div>
  );
}
