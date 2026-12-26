import { useState, type CSSProperties } from 'react';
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

export function SavedGamesLedger({
  games, loading, error, roster, themeMode, onRefresh, onContinueGame, onReviewGame, onOpenInsights, onDeleteGame,
}: SavedGamesLedgerProps) {
  const xianxia = themeMode === 'xianxia';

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
  } else {
    body = (
      <ul className="flex flex-col gap-3" aria-busy={loading}>
        {games.map((g) => (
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
              <span className="ml-2 text-sm font-medium text-[color:var(--text-muted)]">({games.length})</span>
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
      {body}
    </section>
  );
}
