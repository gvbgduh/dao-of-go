import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type {
  BanterEntry,
  FlowId,
  MoveQuality,
  StoneColor,
  TurnAssessment,
  TurnRecord,
} from '@dao-of-go/shared';
import type { SseStatus } from '../api/sse';
import type { VisualMoodId } from '../go/boardState';
import type { PendingTurnStage } from '../hooks/useGameController';
import { getMatchPersonaName, type TurnTimelinePanelProps } from './matchTypes';

// ---------------------------------------------------------------------------
// Labels & palettes (theme-token driven so Azure Dark & Azure Light both work)
// ---------------------------------------------------------------------------

const FLOW_LABELS: Record<FlowId, string> = {
  codex: 'Flow 1 · Codex',
  tutor: 'Flow 2 · Tutor',
  duel: 'Flow 3 · Duel',
};

const SSE_LABELS: Record<SseStatus, { readonly label: string; readonly color: string }> = {
  open: { label: 'live', color: 'var(--accent-emerald)' },
  reconnecting: { label: 'reconnecting', color: 'var(--accent-amber)' },
  connecting: { label: 'connecting', color: 'var(--accent-cyan)' },
  closed: { label: 'closed', color: 'var(--accent-rose)' },
};

const MOOD_LABELS: Record<VisualMoodId, string> = {
  calm: 'Calm',
  amused: 'Amused',
  startled: 'Startled',
  deadpan: 'Deadpan',
};

const QUALITY_COLORS: Record<MoveQuality, string> = {
  brilliant: 'var(--accent-cyan)',
  good: 'var(--accent-emerald)',
  inaccuracy: 'var(--accent-amber)',
  mistake: 'var(--accent-rose)',
  blunder: 'var(--accent-rose)',
};

const STAGE_LABELS: Record<Exclude<PendingTurnStage, 'idle'>, string> = {
  submitting: 'Thinking...',
  engine_pending: 'Evaluating position...',
  narration_pending: 'Composing reply...',
  asking: 'Answering question...',
};

const colorName = (color: StoneColor): string => (color === 'B' ? 'Black' : 'White');

// ---------------------------------------------------------------------------
// Inline style tokens
// ---------------------------------------------------------------------------

const panelStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
  height: '100%',
  background: 'var(--bg-surface-strong)',
  border: '1px solid var(--border-glass)',
  borderRadius: '1rem',
  color: 'var(--text-primary)',
  backdropFilter: 'blur(14px)',
  overflow: 'hidden',
};

const headerStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '.5rem',
  padding: '.75rem .875rem',
  borderBottom: '1px solid var(--border-glass)',
};

const pillBase: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '.35rem',
  padding: '.15rem .55rem',
  borderRadius: '999px',
  fontSize: '.72rem',
  fontWeight: 600,
  lineHeight: 1.4,
  border: '1px solid var(--border-glass)',
  color: 'var(--text-secondary)',
  background: 'transparent',
  whiteSpace: 'nowrap',
};

const buttonBase: CSSProperties = {
  minHeight: 44,
  minWidth: 44,
  padding: '.4rem .75rem',
  borderRadius: '.6rem',
  border: '1px solid var(--border-glass)',
  background: 'transparent',
  color: 'var(--text-primary)',
  font: 'inherit',
  cursor: 'pointer',
};

const cardBase: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '.4rem',
  padding: '.65rem .75rem',
  borderRadius: '.75rem',
  border: '1px solid var(--border-glass)',
  background: 'transparent',
  color: 'var(--text-primary)',
  textAlign: 'left',
  font: 'inherit',
  width: '100%',
};

const mutedText: CSSProperties = { color: 'var(--text-muted)', fontSize: '.75rem' };
const secondaryText: CSSProperties = { color: 'var(--text-secondary)', fontSize: '.85rem', margin: 0, whiteSpace: 'pre-wrap' };

function tint(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

function pill(color: string): CSSProperties {
  return { ...pillBase, color, borderColor: tint(color, 45), background: tint(color, 12) };
}

// ---------------------------------------------------------------------------
// Feed model: turn cards interleaved with standalone Ask exchanges
// ---------------------------------------------------------------------------

interface TurnFeedItem {
  readonly kind: 'turn';
  readonly key: string;
  readonly sortRevision: number;
  readonly sortTurn: number;
  readonly tiebreak: string;
  readonly turn: TurnRecord;
}

interface AskFeedItem {
  readonly kind: 'ask';
  readonly key: string;
  readonly sortRevision: number;
  readonly sortTurn: number;
  readonly tiebreak: string;
  readonly entries: readonly BanterEntry[];
}

type FeedItem = TurnFeedItem | AskFeedItem;

function buildFeed(turns: readonly TurnRecord[], banter: readonly BanterEntry[]): FeedItem[] {
  const items: FeedItem[] = turns.map(turn => ({
    kind: 'turn',
    key: `${turn.gameRevision}-main-${turn.turnNumber}`,
    // A turn begins from its pre-turn revision; Asks committed at or before that
    // revision were asked before this stone was placed, so they sort first.
    sortRevision: turn.preTurnGameRevision + 0.5,
    sortTurn: turn.turnNumber,
    tiebreak: turn.turnId,
    turn,
  }));

  const asks = new Map<string, BanterEntry[]>();
  for (const entry of banter) {
    if (!entry.turnId.startsWith('ask_')) continue;
    const group = asks.get(entry.turnId);
    if (group) group.push(entry);
    else asks.set(entry.turnId, [entry]);
  }
  for (const [turnId, entries] of asks) {
    const ordered = [...entries].sort((a, b) => {
      if (a.speakerRole !== b.speakerRole) {
        if (a.speakerRole === 'player') return -1;
        if (b.speakerRole === 'player') return 1;
      }
      return a.createdAt.localeCompare(b.createdAt) || a.entryId.localeCompare(b.entryId);
    });
    const first = ordered[0];
    if (!first) continue;
    items.push({
      kind: 'ask',
      key: `ask-${turnId}`,
      sortRevision: Math.min(...ordered.map(e => e.gameRevision)),
      sortTurn: first.turnNumber,
      tiebreak: `${first.createdAt}-${first.entryId}`,
      entries: ordered,
    });
  }

  return items.sort(
    (a, b) =>
      a.sortRevision - b.sortRevision ||
      a.sortTurn - b.sortTurn ||
      a.tiebreak.localeCompare(b.tiebreak),
  );
}

// ---------------------------------------------------------------------------
// Small presentational pieces
// ---------------------------------------------------------------------------

function StoneDot({ color }: { readonly color: StoneColor }) {
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-block',
        width: '.8rem',
        height: '.8rem',
        borderRadius: '50%',
        flex: '0 0 auto',
        background: color === 'B' ? 'radial-gradient(circle at 35% 30%, #4b5563, #05070a)' : 'radial-gradient(circle at 35% 30%, #ffffff, #cbd5e1)',
        border: '1px solid var(--border-strong)',
      }}
    />
  );
}

function MoveLine(props: {
  readonly who: string;
  readonly color: StoneColor;
  readonly gtp: string;
  readonly captures: number;
  readonly extra?: ReactNode;
}) {
  const isPass = props.gtp.toLowerCase() === 'pass';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '.45rem', flexWrap: 'wrap' }}>
      <StoneDot color={props.color} />
      <span style={{ fontSize: '.8rem', color: 'var(--text-muted)' }}>{props.who}</span>
      <strong style={{ fontVariantNumeric: 'tabular-nums', letterSpacing: '.02em' }}>
        {colorName(props.color)} {isPass ? 'passes' : props.gtp}
      </strong>
      {props.captures > 0 && (
        <span style={pill('var(--accent-amber)')}>
          +{props.captures} capture{props.captures === 1 ? '' : 's'}
        </span>
      )}
      {props.extra}
    </div>
  );
}

function QualityBadge({ assessment }: { readonly assessment: TurnAssessment | null }) {
  if (!assessment || !assessment.moveQuality) return null;
  const quality = assessment.moveQuality;
  const loss = assessment.scoreLoss;
  const lossText = typeof loss === 'number' && Number.isFinite(loss)
    ? ` · ${loss > 0 ? '−' : ''}${Math.abs(loss).toFixed(1)} pts`
    : '';
  return (
    <span style={pill(QUALITY_COLORS[quality])} title="Engine assessment of your move">
      {quality}{lossText}
    </span>
  );
}

function SpeechBubble(props: { readonly speaker: string; readonly align: 'left' | 'right'; readonly accent: string; readonly children: ReactNode }) {
  return (
    <div
      style={{
        alignSelf: props.align === 'right' ? 'flex-end' : 'flex-start',
        maxWidth: '92%',
        padding: '.45rem .65rem',
        borderRadius: props.align === 'right' ? '.75rem .75rem .2rem .75rem' : '.75rem .75rem .75rem .2rem',
        background: tint(props.accent, 10),
        border: `1px solid ${tint(props.accent, 30)}`,
      }}
    >
      <div style={{ ...mutedText, fontWeight: 600, marginBottom: '.15rem' }}>{props.speaker}</div>
      <p style={{ ...secondaryText, color: 'var(--text-primary)' }}>{props.children}</p>
    </div>
  );
}

function CoachingTip({ text }: { readonly text: string }) {
  return (
    <div
      style={{
        padding: '.45rem .6rem',
        borderRadius: '.6rem',
        borderLeft: '3px solid var(--accent-cyan)',
        background: tint('var(--accent-cyan)', 8),
      }}
    >
      <div style={{ ...mutedText, color: 'var(--accent-cyan)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em' }}>
        Coaching tip
      </div>
      <p style={secondaryText}>{text}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

function readBookmarks(storageKey: string): readonly string[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function TurnTimelinePanel(props: TurnTimelinePanelProps) {
  return <GameTimeline key={props.snapshot.gameId} {...props} />;
}

function GameTimeline(props: TurnTimelinePanelProps) {
  const {
    snapshot,
    roster,
    previewMoveCount,
    onSelectPreviewMoveCount,
    streamingNarration,
    pendingStage,
    sseStatus,
    visualMood,
    onCycleMood,
    onClose,
  } = props;

  const personaId = snapshot.settings.personaId;
  const persona = useMemo(
    () => [...(roster?.mentors ?? []), ...(roster?.opponents ?? [])].find(p => p.id === personaId) ?? null,
    [roster, personaId],
  );
  const personaName = props.personaName ?? getMatchPersonaName(snapshot, roster);
  const storageKey = `dao-of-go:bookmarks:${snapshot.gameId}`;
  const [bookmarks, setBookmarks] = useState(() => readBookmarks(storageKey));
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);

  useEffect(() => {
    // The desktop rail and mobile drawer can both be mounted in the same window.
    function syncBookmarks(event: Event) {
      setBookmarks((event as CustomEvent<readonly string[]>).detail);
    }
    function syncStorage(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) setBookmarks(readBookmarks(storageKey));
    }
    window.addEventListener(storageKey, syncBookmarks);
    window.addEventListener('storage', syncStorage);
    return () => {
      window.removeEventListener(storageKey, syncBookmarks);
      window.removeEventListener('storage', syncStorage);
    };
  }, [storageKey]);

  function toggleBookmark(turnId: string) {
    const next = bookmarks.includes(turnId)
      ? bookmarks.filter(id => id !== turnId) : [...bookmarks, turnId];
    setBookmarks(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // The filter still works during this match when storage is unavailable.
    }
    window.dispatchEvent(new CustomEvent(storageKey, { detail: next }));
  }
  const roleLabel = snapshot.settings.flow === 'duel' ? 'Opponent' : 'Mentor';
  const totalMoves = snapshot.moves.length;

  const feed = useMemo(
    () => buildFeed(snapshot.turns, snapshot.eligibleBanterHistory),
    [snapshot.turns, snapshot.eligibleBanterHistory],
  );

  const bookmarkedTurns = feed.filter(item => item.kind === 'turn' && bookmarks.includes(item.turn.turnId));
  const visibleFeed = bookmarkedOnly ? bookmarkedTurns : feed;

  // Hide the streaming card once the matching turn has fully landed its narration.
  const streamingTurn = streamingNarration
    ? snapshot.turns.find(t => t.turnId === streamingNarration.turnId) ?? null
    : null;
  const streamingSettled = streamingTurn !== null && streamingTurn.phase === 'complete' && streamingTurn.aiMessage !== null;
  const showLive = !bookmarkedOnly && ((streamingNarration !== null && !streamingSettled) || pendingStage !== 'idle');

  // Auto-scroll feed to the newest entry while following live play.
  const feedRef = useRef<HTMLDivElement | null>(null);
  const streamingLength = streamingNarration?.text.length ?? 0;
  useEffect(() => {
    if (previewMoveCount !== null || bookmarkedOnly) return;
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [feed.length, streamingLength, pendingStage, previewMoveCount, bookmarkedOnly]);

  // Keep the active scrub chip in view.
  const scrubRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const strip = scrubRef.current;
    if (!strip) return;
    const active = strip.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [previewMoveCount, totalMoves]);

  const selectMove = (moveCount: number) => {
    if (moveCount >= totalMoves && previewMoveCount === null) return;
    onSelectPreviewMoveCount(previewMoveCount === moveCount || moveCount >= totalMoves ? null : moveCount);
  };

  const sse = SSE_LABELS[sseStatus];
  const moodLabel = MOOD_LABELS[visualMood];

  return (
    <section style={panelStyle} aria-label="Turn timeline and conversation" className="turn-timeline-panel">
      <header style={headerStyle}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '.5rem' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={mutedText}>{roleLabel}</div>
            <h2
              style={{ margin: 0, fontSize: '1.05rem', lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              title={persona?.title ? `${personaName} — ${persona.title}` : personaName}
            >
              {personaName}
            </h2>
            {persona?.title && (
              <div style={{ ...mutedText, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{persona.title}</div>
            )}
          </div>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close timeline" style={{ ...buttonBase, padding: 0, width: 40 }}>
              ✕
            </button>
          )}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.35rem', alignItems: 'center' }}>
          <span style={pill('var(--accent-azure)')}>{FLOW_LABELS[snapshot.settings.flow]}</span>
          <span style={pill(sse.color)} role="status" aria-label={`Connection ${sse.label}`}>
            <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: sse.color }} />
            {sse.label}
          </span>
          <button
            type="button"
            aria-pressed={bookmarkedOnly}
            onClick={() => setBookmarkedOnly(value => !value)}
            style={{ ...(bookmarkedOnly ? pill('var(--accent-amber)') : pillBase), minHeight: 44, cursor: 'pointer' }}
          >
            ★ Bookmarked ({bookmarkedTurns.length})
          </button>
          {onCycleMood ? (
            <button
              type="button"
              onClick={onCycleMood}
              style={{ ...pill('var(--accent-cyan)'), cursor: 'pointer', font: 'inherit', fontSize: '.72rem', fontWeight: 600 }}
              title="Cycle mood preview"
            >
              Mood · {moodLabel}
            </button>
          ) : (
            <span style={pill('var(--accent-cyan)')}>Mood · {moodLabel}</span>
          )}
        </div>
        {previewMoveCount !== null && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '.5rem',
              padding: '.45rem .6rem',
              borderRadius: '.65rem',
              background: tint('var(--accent-amber)', 14),
              border: `1px solid ${tint('var(--accent-amber)', 45)}`,
            }}
          >
            <strong style={{ flex: 1, fontSize: '.9rem' }}>
              Viewing Move {previewMoveCount} / {totalMoves}
            </strong>
            <button
              type="button"
              onClick={() => onSelectPreviewMoveCount(null)}
              style={{ ...buttonBase, borderColor: 'var(--accent-amber)', color: 'var(--text-primary)', fontWeight: 600 }}
            >
              Return to Live
            </button>
          </div>
        )}
      </header>

      {/* Quick Move Scrub strip */}
      <div
        ref={scrubRef}
        role="toolbar"
        aria-label="Move scrubber"
        style={{
          display: 'flex',
          gap: '.3rem',
          padding: '.45rem .875rem',
          overflowX: 'auto',
          borderBottom: '1px solid var(--border-glass)',
          flex: '0 0 auto',
        }}
      >
        <ScrubChip
          label="Start"
          active={previewMoveCount === 0}
          onClick={() => selectMove(0)}
          disabled={totalMoves === 0}
        />
        {snapshot.moves.map((move, index) => {
          const count = index + 1;
          const isLast = count === totalMoves;
          return (
            <ScrubChip
              key={`${move.moveNumber}-${move.gtpCoord}-${count}`}
              label={`${count}`}
              title={`Move ${count}: ${colorName(move.color)} ${move.isPass ? 'pass' : move.gtpCoord}`}
              stone={move.color}
              active={previewMoveCount === count || (isLast && previewMoveCount === null)}
              onClick={() => selectMove(count)}
            />
          );
        })}
        <ScrubChip
          label="Live"
          active={previewMoveCount === null}
          accent="var(--accent-emerald)"
          onClick={() => onSelectPreviewMoveCount(null)}
        />
      </div>

      {/* Timeline & conversation feed */}
      <div
        ref={feedRef}
        aria-live="polite"
        style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '.75rem .875rem', display: 'flex', flexDirection: 'column', gap: '.6rem' }}
      >
        {visibleFeed.length === 0 && !showLive && (
          <div style={{ ...cardBase, alignItems: 'center', textAlign: 'center', padding: '1.25rem 1rem', borderStyle: 'dashed' }}>
            <div style={{ fontSize: '1.5rem' }} aria-hidden="true">◎</div>
            <p style={{ ...secondaryText, maxWidth: '26ch' }}>
              {bookmarkedOnly ? 'No bookmarked turns yet.' : 'Board is set. Tap an intersection to aim, Ask a question anytime, or Place your opening stone.'}
            </p>
          </div>
        )}

        {visibleFeed.map(item =>
          item.kind === 'turn' ? (
            <TurnCard
              key={item.key}
              turn={item.turn}
              personaName={personaName}
              previewMoveCount={previewMoveCount}
              onSelect={selectMove}
              isBookmarked={bookmarks.includes(item.turn.turnId)}
              onToggleBookmark={toggleBookmark}
            />
          ) : (
            <AskCard key={item.key} entries={item.entries} personaName={personaName} />
          ),
        )}

        {showLive && (
          <div
            style={{
              ...cardBase,
              borderColor: tint('var(--accent-azure)', 55),
              background: tint('var(--accent-azure)', 8),
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '.45rem' }}>
              <LiveDots />
              <strong style={{ fontSize: '.85rem' }}>{personaName}</strong>
              <span style={mutedText}>
                {pendingStage !== 'idle' ? STAGE_LABELS[pendingStage] : 'Composing reply...'}
              </span>
            </div>
            {streamingNarration && streamingNarration.text.length > 0 && !streamingSettled && (
              <p style={{ ...secondaryText, color: 'var(--text-primary)' }}>
                {streamingNarration.text}
                <span aria-hidden="true" style={{ color: 'var(--accent-azure)' }}>▍</span>
              </p>
            )}
            {streamingNarration?.coaching && !streamingSettled && <CoachingTip text={streamingNarration.coaching} />}
          </div>
        )}
      </div>
    </section>
  );
}

function ScrubChip(props: {
  readonly label: string;
  readonly title?: string;
  readonly active: boolean;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly stone?: StoneColor;
  readonly accent?: string;
}) {
  const accent = props.accent ?? 'var(--accent-azure)';
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.disabled}
      title={props.title ?? props.label}
      aria-pressed={props.active}
      data-active={props.active ? 'true' : 'false'}
      style={{
        ...buttonBase,
        flex: '0 0 auto',
        minWidth: 40,
        padding: '.25rem .55rem',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '.3rem',
        fontSize: '.78rem',
        fontVariantNumeric: 'tabular-nums',
        borderColor: props.active ? accent : 'var(--border-glass)',
        background: props.active ? tint(accent, 18) : 'transparent',
        color: props.active ? 'var(--text-primary)' : 'var(--text-secondary)',
        opacity: props.disabled ? 0.45 : 1,
        cursor: props.disabled ? 'default' : 'pointer',
      }}
    >
      {props.stone && <StoneDot color={props.stone} />}
      {props.label}
    </button>
  );
}

function TurnCard(props: {
  readonly turn: TurnRecord;
  readonly personaName: string;
  readonly previewMoveCount: number | null;
  readonly onSelect: (moveCount: number) => void;
  readonly isBookmarked: boolean;
  readonly onToggleBookmark: (turnId: string) => void;
}) {
  const { turn, personaName, previewMoveCount, onSelect, isBookmarked, onToggleBookmark } = props;
  const targetMove = turn.aiMoveNumber ?? turn.playerMoveNumber;
  const isPreviewed = previewMoveCount !== null && (previewMoveCount === targetMove || previewMoveCount === turn.playerMoveNumber);
  const failed = turn.phase === 'failed';
  const pending = turn.phase === 'engine_pending' || turn.phase === 'narration_pending';

  return (
    <article
      style={{
        ...cardBase,
        borderColor: isPreviewed ? 'var(--accent-amber)' : failed ? tint('var(--accent-rose)', 50) : 'var(--border-glass)',
        background: isPreviewed ? tint('var(--accent-amber)', 8) : 'transparent',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '.5rem' }}>
        <button
          type="button"
          onClick={() => onSelect(targetMove)}
          aria-pressed={isPreviewed}
          title={isPreviewed ? 'Return to live board' : `Preview board after move ${targetMove}`}
          style={{
            display: 'flex',
            flex: 1,
            minWidth: 0,
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '.5rem',
            minHeight: 44,
            padding: 0,
            border: 'none',
            background: 'transparent',
            color: 'inherit',
            font: 'inherit',
            cursor: 'pointer',
            textAlign: 'left',
          }}
        >
          <span style={{ ...mutedText, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase' }}>
            Turn {turn.turnNumber}
          </span>
          <span style={{ ...mutedText, color: isPreviewed ? 'var(--accent-amber)' : 'var(--text-muted)' }}>
            {isPreviewed ? 'Viewing ◂ tap for live' : `Move ${targetMove} ▸`}
          </span>
        </button>
        <button
          type="button"
          aria-pressed={isBookmarked}
          aria-label={`Bookmark turn ${turn.turnNumber}`}
          onClick={() => onToggleBookmark(turn.turnId)}
          style={{ ...buttonBase, padding: 0, color: isBookmarked ? 'var(--accent-amber)' : 'inherit' }}
        >
          {isBookmarked ? '★' : '☆'}
        </button>
      </div>

      <MoveLine
        who="You"
        color={turn.playerColor}
        gtp={turn.playerMoveGtp}
        captures={turn.playerCapturedCount}
        extra={<QualityBadge assessment={turn.playerAssessment} />}
      />
      {turn.playerMessage && (
        <SpeechBubble speaker="You" align="right" accent="var(--accent-azure)">
          {turn.playerMessage}
        </SpeechBubble>
      )}

      {turn.aiColor && turn.aiMoveGtp && (
        <MoveLine who={personaName} color={turn.aiColor} gtp={turn.aiMoveGtp} captures={turn.aiCapturedCount} />
      )}
      {turn.aiMessage && (
        <SpeechBubble speaker={personaName} align="left" accent="var(--accent-cyan)">
          {turn.aiMessage}
        </SpeechBubble>
      )}
      {turn.aiCoaching && <CoachingTip text={turn.aiCoaching} />}

      {pending && !turn.aiMessage && (
        <span style={mutedText}>{turn.phase === 'engine_pending' ? 'Evaluating position...' : 'Composing reply...'}</span>
      )}
      {failed && (
        <span style={{ ...mutedText, color: 'var(--accent-rose)' }}>This turn did not complete. The board stays authoritative.</span>
      )}
    </article>
  );
}

function AskCard(props: { readonly entries: readonly BanterEntry[]; readonly personaName: string }) {
  return (
    <article
      style={{
        ...cardBase,
        borderStyle: 'dashed',
        borderColor: tint('var(--accent-cyan)', 40),
      }}
    >
      <span style={{ ...mutedText, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--accent-cyan)' }}>
        Ask
      </span>
      {props.entries.map(entry => {
        const isPlayer = entry.speakerRole === 'player';
        const isSystem = entry.speakerRole === 'system';
        if (isSystem) {
          return (
            <p key={entry.entryId} style={{ ...mutedText, margin: 0 }}>
              {entry.message}
            </p>
          );
        }
        return (
          <div key={entry.entryId} style={{ display: 'flex', flexDirection: 'column', gap: '.35rem' }}>
            <SpeechBubble
              speaker={isPlayer ? 'You' : entry.speakerName || props.personaName}
              align={isPlayer ? 'right' : 'left'}
              accent={isPlayer ? 'var(--accent-azure)' : 'var(--accent-cyan)'}
            >
              {entry.message}
            </SpeechBubble>
            {!isPlayer && entry.coaching && <CoachingTip text={entry.coaching} />}
          </div>
        );
      })}
    </article>
  );
}

function LiveDots() {
  return (
    <span aria-hidden="true" style={{ display: 'inline-flex', gap: 3 }}>
      {[0, 1, 2].map(i => (
        <span
          key={i}
          style={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            background: 'var(--accent-azure)',
            opacity: 0.4 + i * 0.3,
          }}
        />
      ))}
    </span>
  );
}
