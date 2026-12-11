import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { createRulesConfig, GoGameSession, gtpColumnsForSize, gtpToVertex, vertexToGtp } from '@dao-of-go/go-core';
import type { BoardSize, ReadingDepth, ThemeMode } from '@dao-of-go/shared';
import type { CodexLesson, LessonStep } from '../../codex/curriculum';
import { getHoshiPoints } from '../../go/boardState';

export interface CodexBoardProps {
  readonly lesson: CodexLesson;
  readonly themeMode: ThemeMode;
  readonly depth: ReadingDepth;
  readonly reducedMotion?: boolean;
  readonly onMastered: () => void;
  readonly onNext: () => void;
  readonly onStartGuidedTraining: (options?: { readonly boardSize?: BoardSize }) => void;
}

type Feedback = {
  readonly step: LessonStep;
  readonly correct: boolean;
  readonly error?: string;
  readonly ghost?: string;
};

const ruleHints: Readonly<Record<string, string>> = {
  occupied: 'That crossing is occupied. Choose an empty intersection.',
  suicide: 'That move leaves your stones without a liberty and captures nothing. Try another crossing.',
  ko: 'An immediate recapture would repeat the position. Play elsewhere first.',
  superko: 'That move repeats an earlier position. Choose a different continuation.',
};

export function CodexBoard(props: CodexBoardProps) {
  const [attempt, setAttempt] = useState(0);
  return <LessonBoard key={props.lesson.id + '/' + attempt} {...props} reset={() => setAttempt(n => n + 1)} />;
}

function LessonBoard({ lesson, themeMode, depth, reducedMotion, onMastered, onNext, onStartGuidedTraining, reset }:
  CodexBoardProps & { readonly reset: () => void }) {
  const size = lesson.boardSize;
  const rules = useMemo(() => createRulesConfig({
    boardSize: size, initialPlayer: lesson.initialPlayer, initialStones: lesson.initialStones,
  }), [lesson, size]);
  const [session, setSession] = useState(() => GoGameSession.create(rules));
  const [stepIndex, setStepIndex] = useState(0);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [hint, setHint] = useState(false);
  const [explain, setExplain] = useState(false);
  const [allLiberties, setAllLiberties] = useState(false);
  const [focusCoord, setFocusCoord] = useState(vertexToGtp([0, 0], size));
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const solved = stepIndex === lesson.steps.length;
  const step = lesson.steps[Math.min(stepIndex, lesson.steps.length - 1)]!;
  const board = useMemo(() => session.getBoard(), [session]);
  const rows = useMemo(() => session.getSignMap(), [session]);
  const liberties = useMemo(() => {
    const origins = allLiberties
      ? rows.flatMap((row, y) => row.flatMap((stone, x) => stone ? [vertexToGtp([x, y], size)] : []))
      : step.showLibertiesAt ?? [];
    const dots = new Set<string>();
    for (const coord of origins) {
      const v = gtpToVertex(coord, size);
      if (!v || !board.get([v[0], v[1]])) continue;
      for (const liberty of board.getLiberties([v[0], v[1]])) dots.add(vertexToGtp(liberty, size));
    }
    return dots;
  }, [allLiberties, rows, step, size, board]);

  function play(coord: string) {
    if (solved || pending) return;
    const next = GoGameSession.replayFromPrefix(rules, session.getMoves());
    const result = next.playGtp(next.getCurrentTurn(), coord);
    if (!result.ok || !step.acceptedMoves.includes(coord)) {
      setFeedback({
        step, correct: false,
        error: result.ok ? undefined : ruleHints[result.reason] ?? result.message,
        ghost: result.ok ? coord : undefined,
      });
      return;
    }
    setFeedback({ step, correct: true });
    setHint(false);
    setExplain(false);
    setSession(next);
    function advance() {
      setStepIndex(stepIndex + 1);
      if (stepIndex + 1 === lesson.steps.length) onMastered();
    }
    const reply = step.opponentReply;
    if (!reply) { advance(); return; }
    function respond() {
      const answered = GoGameSession.replayFromPrefix(rules, next.getMoves());
      const played = answered.playGtp(answered.getCurrentTurn(), reply!);
      setPending(false);
      if (!played.ok) {
        setSession(session);
        setFeedback({ step, correct: false, error: played.message });
        return;
      }
      setSession(answered);
      advance();
    }
    if (reducedMotion ?? window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) respond();
    else {
      setPending(true);
      timer.current = window.setTimeout(respond, 350);
    }
  }

  function navigate(event: KeyboardEvent<SVGGElement>, x: number, y: number, coord: string) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!event.repeat) play(coord);
      return;
    }
    const offsets: Record<string, readonly [number, number]> = {
      ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
    };
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    const col = Math.min(size - 1, Math.max(0, x + offset[0]));
    const row = Math.min(size - 1, Math.max(0, y + offset[1]));
    event.currentTarget.ownerSVGElement?.querySelector<SVGGElement>(`[data-coord="${vertexToGtp([col, row], size)}"]`)?.focus();
  }

  const id = useId();
  const cell = 44;
  const toPixel = (index: number) => cell + index * cell;
  const extent = (size + 1) * cell;
  const columns = gtpColumnsForSize(size);
  return <article className="glass-panel codex-board">
    <header><h2>{lesson.title[themeMode]}</h2><p>{lesson.goal[themeMode]}</p></header>
    <div className="codex-board-bar">
      <strong>Step {Math.min(stepIndex + 1, lesson.steps.length)} of {lesson.steps.length}</strong>
      <span>{solved ? 'Lesson complete' : pending ? 'Opponent replying…' : session.getCurrentTurn() === 'B' ? 'Black to play' : 'White to play'}</span>
    </div>
    <p>{solved ? lesson.takeaway[themeMode][depth] : step.prompt[themeMode][depth]}</p>
    <div className="codex-board-scroll" style={{ maxWidth: '100%', overflow: 'auto', maxHeight: '65svh' }}>
      <svg role="grid" aria-label={size + ' by ' + size + ' Go board'} aria-rowcount={size} aria-colcount={size}
        viewBox={`0 0 ${extent} ${extent}`}
        width={size === 9 ? '100%' : extent}
        height={size === 9 ? undefined : extent}
        style={size === 9
          ? { display: 'block', width: '100%', maxWidth: extent, height: 'auto', marginInline: 'auto', color: 'var(--text-muted)' }
          : { display: 'block', minWidth: extent, marginInline: 'auto', color: 'var(--text-muted)' }}>
        <defs>
          <radialGradient id={id + '-black'} cx=".32" cy=".24" r=".8">
            <stop stopColor="#718697"/><stop offset=".44" stopColor="#233546"/><stop offset="1" stopColor="#060b12"/>
          </radialGradient>
          <radialGradient id={id + '-white'} cx=".32" cy=".24" r=".8">
            <stop stopColor="white"/><stop offset=".55" stopColor="#e2f2f9"/><stop offset="1" stopColor="#8ba2b4"/>
          </radialGradient>
        </defs>
        <g aria-hidden="true" fill="currentColor" textAnchor="middle" fontSize="12">
          {columns.map((column, i) => <g key={column}>
            <path d={`M${toPixel(i)} ${cell}V${toPixel(size - 1)} M${cell} ${toPixel(i)}H${toPixel(size - 1)}`}
              fill="none" stroke="var(--text-muted)" strokeOpacity=".65"/>
            <text x={toPixel(i)} y={16}>{column}</text><text x={15} y={toPixel(i) + 4}>{size - i}</text>
          </g>)}
          {getHoshiPoints(size).map(({ col, row }) => <circle key={col + ',' + row} cx={toPixel(col)} cy={toPixel(row)} r="3.3"/>)}
        </g>
        {rows.map((row, y) => <g key={y} role="row" aria-rowindex={y + 1}>
          {row.map((stone, x) => {
            const coord = vertexToGtp([x, y], size);
            const atari = !!stone && step.atariAt?.includes(coord) && board.getLiberties([x, y]).length === 1;
            return <g key={x} role="gridcell" aria-colindex={x + 1} data-coord={coord}
              aria-label={[coord, stone === 1 ? 'Black' : stone === -1 ? 'White' : 'empty', atari && 'atari',
                liberties.has(coord) && 'liberty', hint && coord === step.hintCoord && 'hint'].filter(Boolean).join(', ')}
              transform={`translate(${toPixel(x)} ${toPixel(y)})`}
              tabIndex={focusCoord === coord ? 0 : -1} aria-disabled={pending || solved}
              onFocus={() => setFocusCoord(coord)} onKeyDown={e => navigate(e, x, y, coord)}
              onClick={() => play(coord)} style={{ cursor: solved || pending ? 'default' : 'pointer' }}>
              <rect x={-22} y={-22} width={44} height={44} fill="transparent"/>
              {stone !== 0 && <circle r={18} stroke="#708599" strokeWidth=".8" fill={`url(#${id}-${stone === 1 ? 'black' : 'white'})`}/>}
              {atari && <circle r={20} stroke="var(--accent-rose)" strokeWidth="2" fill="none"/>}
              {liberties.has(coord) && <circle r={5} fill="var(--accent-emerald)" stroke="var(--bg-canvas)" strokeWidth="1.5"/>}
              {feedback?.ghost === coord && <circle r={17} fill="var(--accent-amber)" fillOpacity=".4" stroke="var(--accent-amber)"/>}
              {hint && coord === step.hintCoord && <circle className="codex-hint" r={14} fill="none" strokeWidth="3" stroke="var(--accent-cyan)"/>}
            </g>;
          })}
        </g>)}
      </svg>
    </div>
    <div role="status" className="codex-feedback">
      {feedback && <p>{feedback.correct ? feedback.step.onCorrect[themeMode] : feedback.step.onWrong[themeMode]} {feedback.error}</p>}
      {hint && <p>Hint · {step.hintCoord}</p>}
    </div>
    <div className="codex-board-actions">
      <button disabled={solved || pending} aria-pressed={hint} onClick={() => setHint(!hint)}>{hint ? 'Hide Hint' : 'Hint'}</button>
      <button aria-pressed={allLiberties} onClick={() => setAllLiberties(!allLiberties)}>Show All Liberties · 气</button>
      <button aria-expanded={explain} aria-controls={id + '-why'} onClick={() => setExplain(!explain)}>Explain Why</button>
      {lesson.steps.some(s => s.acceptedMoves.includes('pass')) && <button disabled={solved || pending} onClick={() => play('pass')}>Pass</button>}
      <button onClick={reset}>Reset Lesson</button>
    </div>
    {explain && <p id={id + '-why'}>{lesson.takeaway[themeMode].comprehensive}</p>}
    <div className="codex-board-actions">
      {solved && <button className="primary-action" onClick={onNext}>Next Lesson →</button>}
      <button onClick={() => onStartGuidedTraining({ boardSize: size })}>Practice This in Guided Training →</button>
    </div>
  </article>;
}
