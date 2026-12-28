import { useMemo, useState, type CSSProperties } from 'react';
import {
  formatDrivingModelLabel,
  type FlowId,
  type GameListSummary,
  type GameReviewStatus,
  type PublicRosterSummary,
  type ThemeMode,
} from '@dao-of-go/shared';
import { getSgfDownloadUrl } from '../api/client';
import type { SavedGamesLedgerProps } from './entryTypes';

const glassCard =
  'rounded-2xl border border-[color:var(--border-glass)] bg-[color:var(--bg-surface)] ' +
  'shadow-[var(--shadow-glass)] backdrop-blur-xl';

const secondaryButton =
  'inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border ' +
  'border-[color:var(--border-glass)] bg-[color:var(--bg-surface-strong)] px-4 text-sm font-semibold ' +
  'text-[color:var(--text-primary)] transition hover:border-[color:var(--border-strong)] ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-cyan)] ' +
  'disabled:cursor-not-allowed disabled:opacity-50';

function toneStyle(colorVar: string, strength = 16): CSSProperties {
  return {
    color: `var(${colorVar})`,
    background: `color-mix(in srgb, var(${colorVar}) ${strength}%, transparent)`,
    borderColor: `color-mix(in srgb, var(${colorVar}) 45%, transparent)`,
  };
}

function statusBadge(g: GameListSummary): { readonly label: string; readonly tone: string } {
  switch (g.status) {
    case 'playing':
      return { label: 'Playing', tone: '--accent-cyan' };
    case 'scoring':
      return { label: 'Scoring', tone: '--accent-amber' };
    case 'won':
      if (g.opponentMode === 'human_local') {
        return { label: g.resultLabel ?? 'Finished', tone: '--accent-azure' };
      }
      return { label: g.resultLabel ? `Won · ${g.resultLabel}` : 'Won', tone: '--accent-emerald' };
    case 'lost':
      if (g.opponentMode === 'human_local') {
        return { label: g.resultLabel ?? 'Finished', tone: '--accent-azure' };
      }
      return { label: g.resultLabel ? `Lost · ${g.resultLabel}` : 'Lost', tone: '--accent-rose' };
    case 'draw':
      return { label: g.resultLabel ?? 'Draw', tone: '--text-secondary' };
  }
}

function flowLabel(flow: FlowId, themeMode: ThemeMode): string {
  const xianxia = themeMode === 'xianxia';
  switch (flow) {
    case 'codex':
      return 'Codex';
    case 'tutor':
      return xianxia ? 'Guided Cultivation' : 'Guided Tutor';
    case 'duel':
      return xianxia ? 'Daoist Duel' : 'Duel';
  }
}

function resolvePersonaName(roster: PublicRosterSummary | null, personaId: string, fallback: string): string {
  if (!roster) return fallback;
  return [...roster.mentors, ...roster.opponents].find((p) => p.id === personaId)?.name ?? fallback;
}

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateFormatter.format(date);
}

function Badge({ label, tone }: { readonly label: string; readonly tone: string }) {
  return (
    <span
      className="inline-flex min-h-[26px] items-center rounded-full border px-2.5 text-xs font-semibold"
      style={toneStyle(tone)}
    >
      {label}
    </span>
  );
}

function reviewStatusBadge(
  reviewStatus: GameReviewStatus | undefined,
): { readonly label: string; readonly tone: string } | null {
  switch (reviewStatus) {
    case 'ready':
      return { label: 'Review Ready', tone: '--accent-emerald' };
    case 'pending':
    case 'running':
      return { label: 'Reviewing…', tone: '--accent-cyan' };
    case 'failed':
      return { label: 'Review Failed', tone: '--accent-rose' };
    case 'stale':
      return { label: 'Review Stale', tone: '--accent-amber' };
    default:
      return null;
  }
}

function LedgerRow({
  game, roster, themeMode, onContinueGame, onReviewGame, onOpenInsights, onDeleteGame,
}: {
  readonly game: GameListSummary;
  readonly roster: PublicRosterSummary | null;
  readonly themeMode: ThemeMode;
  readonly onContinueGame: (gameId: string) => void;
  readonly onReviewGame: (gameId: string) => void;
  readonly onOpenInsights?: (gameId: string) => void;
  readonly onDeleteGame?: (gameId: string) => Promise<void> | void;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const isHumanLocal = game.opponentMode === 'human_local';
  const status = statusBadge(game);
  const reviewBadge = reviewStatusBadge(game.reviewStatus);
  const role = isHumanLocal ? 'Referee' : game.flow === 'duel' ? 'Opponent' : 'Mentor';
  const personaName = resolvePersonaName(roster, game.personaId, themeMode === 'classic' ? role : game.personaId);
  const active = game.status === 'playing' || game.status === 'scoring';
  const rank = game.humanSLProfile.replace('rank_', '');
  const modelLabel = isHumanLocal
    ? null
    : formatDrivingModelLabel({
        providerId: game.aiProviderId,
        model: game.aiModel,
        thinkingLevel: game.aiThinkingLevel,
      });
  const modelTitle = [game.aiProviderId, game.aiModel, game.aiThinkingLevel].filter(Boolean).join(' · ');

  async function confirmDelete() {
    if (!onDeleteGame || deleting) return;
    setDeleting(true);
    try {
      await onDeleteGame(game.gameId);
    } finally {
      setDeleting(false);
      setConfirmingDelete(false);
    }
  }

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-[color:var(--border-glass)] bg-[color:var(--bg-surface-strong)] p-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-[color:var(--text-primary)] break-words">
            {isHumanLocal ? 'Black vs. White' : (themeMode === 'xianxia' ? `vs. ${personaName}` : personaName)}
          </span>
          <Badge label={status.label} tone={status.tone} />
          <Badge label={isHumanLocal ? '2P Local' : flowLabel(game.flow, themeMode)} tone="--accent-azure" />
          {reviewBadge && <Badge label={reviewBadge.label} tone={reviewBadge.tone} />}
        </div>
        <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-sm text-[color:var(--text-secondary)]">
          <span>{`${game.boardSize}×${game.boardSize}`}</span>
          {isHumanLocal
            ? <span>Ref: {personaName}</span>
            : <span aria-label={`Rank ${rank}`}>Rank {rank}</span>}
          <span>{`${game.moveCount} moves`}</span>
          {modelLabel && (
            <span className="text-xs text-[color:var(--text-muted)]" title={modelTitle || modelLabel}>
              {modelLabel}
            </span>
          )}
          <span className="text-[color:var(--text-muted)]">
            <time dateTime={game.updatedAt}>{formatUpdatedAt(game.updatedAt)}</time>
          </span>
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {active && (
          <button
            type="button"
            onClick={() => onContinueGame(game.gameId)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border px-4 text-sm font-bold transition hover:brightness-110"
            style={toneStyle('--accent-azure', 24)}
          >
            Continue
          </button>
        )}
        <button type="button" onClick={() => onReviewGame(game.gameId)} className={secondaryButton}>
          Review
        </button>
        {onOpenInsights && game.phase === 'finished' && (
          <button
            type="button"
            onClick={() => onOpenInsights(game.gameId)}
            className={secondaryButton}
          >
            Insights
          </button>
        )}
        <a
          href={getSgfDownloadUrl(game.gameId)}
          download={`${game.gameId}.sgf`}
          className={secondaryButton}
        >
          Export <code className="font-mono text-xs">.sgf</code>
        </a>
        {onDeleteGame && (
          confirmingDelete ? (
            <>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDelete()}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3 text-sm font-bold transition hover:brightness-110 disabled:opacity-50"
                style={toneStyle('--accent-rose', 20)}
              >
                {deleting ? 'Deleting…' : 'Confirm Delete'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmingDelete(false)}
                className={secondaryButton}
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className={secondaryButton}
              aria-label={`Delete game vs. ${personaName}`}
            >
              Delete
            </button>
          )
        )}
      </div>
    </li>
  );
}

type GameGroupFilter = 'all' | 'tutor' | 'duel' | 'human_local';
const PAGE_SIZE_OPTIONS = [5, 10, 20, 50, 100] as const;
type LedgerPageSize = (typeof PAGE_SIZE_OPTIONS)[number];
const LEDGER_PAGE_SIZE_KEY = 'dao-of-go:ledger-page-size';

function readSavedPageSize(): LedgerPageSize {
  try {
    const raw = Number(window.localStorage.getItem(LEDGER_PAGE_SIZE_KEY));
    if ((PAGE_SIZE_OPTIONS as readonly number[]).includes(raw)) {
      return raw as LedgerPageSize;
    }
  } catch {
    // Ignore storage access failures.
  }
  return 10;
}

function matchesGameGroup(game: GameListSummary, group: GameGroupFilter): boolean {
  if (group === 'all') return true;
  if (group === 'human_local') return game.opponentMode === 'human_local';
  if (group === 'duel') return game.opponentMode !== 'human_local' && game.flow === 'duel';
  return game.opponentMode !== 'human_local' && game.flow === 'tutor';
}

export function SavedGamesLedger({
  games, loading, error, roster, themeMode, onRefresh, onContinueGame, onReviewGame, onOpenInsights, onDeleteGame,
}: SavedGamesLedgerProps) {
  const xianxia = themeMode === 'xianxia';
  const [activeGroup, setActiveGroup] = useState<GameGroupFilter>('all');
  const [pageSize, setPageSize] = useState<LedgerPageSize>(readSavedPageSize);
  const [page, setPage] = useState(1);

  const groupCounts = useMemo(() => {
    let tutor = 0;
    let duel = 0;
    let humanLocal = 0;
    for (const g of games) {
      if (g.opponentMode === 'human_local') humanLocal += 1;
      else if (g.flow === 'duel') duel += 1;
      else if (g.flow === 'tutor') tutor += 1;
    }
    return { all: games.length, tutor, duel, human_local: humanLocal };
  }, [games]);

  const groups: ReadonlyArray<{ readonly id: GameGroupFilter; readonly label: string; readonly count: number }> = [
    { id: 'all', label: 'All', count: groupCounts.all },
    { id: 'tutor', label: xianxia ? 'Guided Cultivation' : 'Guided Tutor', count: groupCounts.tutor },
    { id: 'duel', label: xianxia ? 'Daoist Duel' : 'Focused Sparring', count: groupCounts.duel },
    { id: 'human_local', label: xianxia ? 'Pass & Play (2P)' : 'Local 2-Player', count: groupCounts.human_local },
  ];

  const filteredGames = useMemo(
    () => games.filter((g) => matchesGameGroup(g, activeGroup)),
    [games, activeGroup],
  );
  const totalPages = Math.max(1, Math.ceil(filteredGames.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const pagedGames = filteredGames.slice(startIdx, startIdx + pageSize);
  const rangeStart = filteredGames.length === 0 ? 0 : startIdx + 1;
  const rangeEnd = Math.min(filteredGames.length, startIdx + pageSize);

  function handleSelectGroup(group: GameGroupFilter) {
    setActiveGroup(group);
    setPage(1);
  }

  function handlePageSizeChange(nextSize: number) {
    if (!(PAGE_SIZE_OPTIONS as readonly number[]).includes(nextSize)) return;
    const typed = nextSize as LedgerPageSize;
    setPageSize(typed);
    setPage(1);
    try {
      window.localStorage.setItem(LEDGER_PAGE_SIZE_KEY, String(typed));
    } catch {
      // Ignore storage quota/access failures.
    }
  }

  let body;
  if (error) {
    body = (
      <div
        role="alert"
        className="flex flex-col items-start gap-3 rounded-xl border p-4 text-sm sm:flex-row sm:items-center sm:justify-between"
        style={toneStyle('--accent-rose', 10)}
      >
        <span>
          {xianxia ? 'The ledger scroll would not unfurl: ' : 'Could not load saved games: '}
          {error}
        </span>
        <button type="button" onClick={onRefresh} className={secondaryButton} disabled={loading}>
          Retry
        </button>
      </div>
    );
  } else if (loading && games.length === 0) {
    body = (
      <ul className="flex flex-col gap-3" aria-busy="true" aria-label="Loading saved games">
        {[0, 1, 2].map((i) => (
          <li
            key={i}
            className="h-[84px] animate-pulse rounded-xl border border-[color:var(--border-glass)] bg-[color:var(--bg-surface-strong)]"
          />
        ))}
      </ul>
    );
  } else if (games.length === 0) {
    body = (
      <p className="rounded-xl border border-dashed border-[color:var(--border-strong)] p-6 text-center text-sm text-[color:var(--text-secondary)]">
        No saved matches yet. Start a Guided Cultivation or Daoist Duel above.
      </p>
    );
  } else if (filteredGames.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-[color:var(--border-strong)] p-6 text-center text-sm text-[color:var(--text-secondary)]">
        <p>No saved games in this category yet.</p>
        <button type="button" onClick={() => handleSelectGroup('all')} className={secondaryButton}>
          Show All
        </button>
      </div>
    );
  } else {
    body = (
      <>
        <ul className="flex flex-col gap-3" aria-busy={loading}>
          {pagedGames.map((g) => (
            <LedgerRow
              key={g.gameId}
              game={g}
              roster={roster}
              themeMode={themeMode}
              onContinueGame={onContinueGame}
              onReviewGame={onReviewGame}
              onOpenInsights={onOpenInsights}
              onDeleteGame={onDeleteGame}
            />
          ))}
        </ul>
        {totalPages > 1 && (
          <nav
            aria-label="Saved games pagination"
            className="flex flex-wrap items-center justify-between gap-2 pt-1"
          >
            <button
              type="button"
              onClick={() => setPage(Math.max(1, safePage - 1))}
              disabled={safePage <= 1}
              className={secondaryButton}
            >
              ← Prev
            </button>
            <span className="text-sm font-medium text-[color:var(--text-secondary)] tabular-nums">
              Page {safePage} of {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage(Math.min(totalPages, safePage + 1))}
              disabled={safePage >= totalPages}
              className={secondaryButton}
            >
              Next →
            </button>
          </nav>
        )}
      </>
    );
  }

  return (
    <section className={`${glassCard} flex flex-col gap-4 p-4 sm:p-5`} aria-labelledby="saved-games-title">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[color:var(--text-muted)]">
            {xianxia ? 'Match Ledger · 棋谱' : 'Saved Games'}
          </p>
          <h3 id="saved-games-title" className="text-lg font-bold text-[color:var(--text-primary)]">
            {xianxia ? 'Records of Past Duels' : 'Your Match History'}
            {games.length > 0 && (
              <span className="ml-2 text-sm font-medium text-[color:var(--text-muted)]">
                ({activeGroup === 'all' ? games.length : `${filteredGames.length} / ${games.length}`})
              </span>
            )}
          </h3>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className={secondaryButton}
          aria-label="Refresh saved games"
        >
          <span aria-hidden="true" className={loading ? 'inline-block animate-spin' : 'inline-block'}>⟳</span>
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>
      {games.length > 0 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div role="group" aria-label="Filter saved games by mode" className="flex flex-wrap gap-2">
            {groups.map((group) => {
              const active = activeGroup === group.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectGroup(group.id)}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3 text-sm font-semibold transition hover:border-[color:var(--border-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-cyan)]"
                  style={
                    active
                      ? toneStyle('--accent-azure', 20)
                      : {
                          borderColor: 'var(--border-glass)',
                          background: 'var(--bg-surface-strong)',
                          color: 'var(--text-secondary)',
                        }
                  }
                >
                  {group.label} ({group.count})
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--text-secondary)]">
            <span role="status" aria-live="polite" aria-atomic="true" className="tabular-nums">
              {filteredGames.length === 0
                ? 'Showing 0 of 0'
                : `Showing ${rangeStart}–${rangeEnd} of ${filteredGames.length}`}
            </span>
            <label className="inline-flex items-center gap-2">
              <span className="text-xs font-medium text-[color:var(--text-muted)]">Per page</span>
              <select
                aria-label="Games per page"
                value={pageSize}
                onChange={(e) => handlePageSizeChange(Number(e.target.value))}
                className="min-h-[44px] rounded-xl border border-[color:var(--border-glass)] bg-[color:var(--bg-surface-strong)] px-3 text-sm font-semibold text-[color:var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-cyan)]"
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>{size}</option>
                ))}
              </select>
            </label>
          </div>
        </div>
      )}
      {body}
    </section>
  );
}
