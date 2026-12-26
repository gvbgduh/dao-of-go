import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import {
  formatDrivingModelLabel,
  type ChineseAreaScoreBreakdown,
  type RulesConfig,
  type RulesetPreset,
  type StoneColor,
} from '@dao-of-go/shared';
import { getSgfDownloadUrl } from '../api/client';
import { getMatchPersonaName, type ScoringOverlayProps } from './matchTypes';

const glass: CSSProperties = {
  background: 'var(--bg-surface-strong)',
  border: '1px solid var(--border-glass)',
  color: 'var(--text-primary)',
  backdropFilter: 'blur(14px)',
  boxShadow: 'var(--shadow-glass)',
};

const buttonBase: CSSProperties = {
  minHeight: 44,
  minWidth: 44,
  padding: '.45rem .85rem',
  borderRadius: '.65rem',
  border: '1px solid var(--border-glass)',
  background: 'transparent',
  color: 'var(--text-primary)',
  font: 'inherit',
  fontWeight: 600,
  cursor: 'pointer',
  textDecoration: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '.35rem',
  whiteSpace: 'nowrap',
};

function tint(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

function accentButton(color: string, disabled: boolean): CSSProperties {
  return {
    ...buttonBase,
    borderColor: tint(color, 60),
    background: tint(color, 16),
    opacity: disabled ? 0.5 : 1,
    cursor: disabled ? 'not-allowed' : 'pointer',
  };
}

const colorName = (color: StoneColor): string => (color === 'B' ? 'Black' : 'White');

const rulesetNames: Record<RulesetPreset, string> = {
  chinese: 'Chinese Area',
  aga: 'AGA',
  japanese: 'Japanese Territory',
  new_zealand: 'New Zealand',
  tromp_taylor: 'Tromp-Taylor',
};

function ScoringFormula({ rules }: { readonly rules: RulesConfig }) {
  const ruleset = rules.rulesetPreset ?? (rules.scoring === 'TERRITORY' ? 'japanese' : 'chinese');
  return (
    <p style={{ margin: '.25rem 0 0', fontSize: '.78rem', color: 'var(--text-secondary)' }}>
      <strong>{rulesetNames[ruleset]}</strong> · {rules.scoring === 'TERRITORY'
        ? 'Territory score = surrounded empty points + captured/dead enemy stones + komi'
        : 'Area score = living stones on board + surrounded empty points + komi'}
      {rules.handicap >= 2 && rules.whiteHandicapBonus !== '0' && ' + White handicap bonus'}
    </p>
  );
}

export function ScoringOverlay(props: ScoringOverlayProps) {
  const { snapshot } = props;
  if (snapshot.phase === 'scoring') return <ScoringBar {...props} />;
  if (snapshot.phase === 'finished' && !props.dismissedFinishedModal) return <FinishedModal {...props} />;
  return null;
}

// ---------------------------------------------------------------------------
// Scoring phase: compact floating bar docked at the top of the stage.
// ---------------------------------------------------------------------------

function ScoringBar(props: ScoringOverlayProps) {
  const { snapshot, proposal, busy, onProposeDeadStones, onApplyDeadStones, onDisputeScoring, onFinalizeScoring } = props;
  const [collapsed, setCollapsed] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const deadCount = snapshot.deadStoneVertices.length;
  const proposalCount = proposal?.deadVertices.length ?? 0;
  const proposalStale = proposal !== null && proposal.gameRevision !== snapshot.gameRevision;
  const isChinese = (snapshot.rules.rulesetPreset ?? 'chinese') === 'chinese';
  const outlineBtn =
    'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border px-2.5 sm:px-3 text-xs sm:text-sm font-semibold transition-colors disabled:opacity-45';

  return (
    <div
      className="scoring-overlay-bar shrink-0 border-b border-[var(--border-glass)] bg-[var(--bg-surface-strong)] px-2.5 py-1.5 text-[var(--text-primary)] sm:px-3"
      role="region"
      aria-label="Dead stone marking"
    >
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <strong className="text-sm font-semibold">Scoring</strong>
          <span
            role="status"
            className="inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold"
            style={{
              color: deadCount > 0 ? 'var(--accent-rose)' : 'var(--text-secondary)',
              borderColor: deadCount > 0 ? tint('var(--accent-rose)', 45) : 'var(--border-glass)',
              background: deadCount > 0 ? tint('var(--accent-rose)', 12) : 'transparent',
            }}
          >
            {deadCount} dead
          </span>
          {!collapsed && !helpOpen && (
            <span className="hidden truncate text-xs text-[var(--text-secondary)] md:inline">
              Tap dead groups to toggle ×, or use Auto-Mark.
            </span>
          )}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {collapsed && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onFinalizeScoring()}
              className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-[var(--accent-emerald)] bg-[var(--accent-emerald)] px-3 text-xs font-semibold text-[#04131f] hover:brightness-110 disabled:opacity-45 sm:text-sm"
            >
              {busy ? 'Working…' : 'Confirm & Score'}
            </button>
          )}
          {!collapsed && (
            <button
              type="button"
              className={outlineBtn + ' size-11 px-0 border-[var(--border-glass)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'}
              aria-label="How scoring works"
              aria-expanded={helpOpen}
              title="How scoring and dead stones work"
              onClick={() => setHelpOpen(v => !v)}
            >
              ?
            </button>
          )}
          <button
            type="button"
            className={outlineBtn + ' border-[var(--border-glass)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand scoring controls' : 'Collapse scoring controls'}
            onClick={() => setCollapsed(v => !v)}
          >
            {collapsed ? 'Expand' : 'Hide'}
          </button>
        </div>
      </div>

      {!collapsed && helpOpen && (
        <div
          role="note"
          className="mt-1.5 rounded-xl border border-[var(--border-glass)] bg-[var(--bg-elevated)] px-3 py-2 text-xs leading-relaxed text-[var(--text-secondary)]"
        >
          <p className="m-0">
            Both players passed. Tap any stone group that can&apos;t survive to toggle it dead (rose ×), or tap{' '}
            <strong className="text-[var(--text-primary)]">Auto-Mark</strong> to ask KataGo.
          </p>
          <p className="mt-1 mb-0">
            {snapshot.rules.scoring === 'TERRITORY'
              ? 'In Territory scoring, dead opponent stones count as captures and open territory under them.'
              : `In ${isChinese ? 'Chinese Area' : 'Area'} scoring, removing dead opponent stones turns those intersections into your territory (a 2-point swing per stone).`}
          </p>
          <ScoringFormula rules={snapshot.rules} />
        </div>
      )}

      {!collapsed && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void onProposeDeadStones()}
            className={outlineBtn}
            style={{ borderColor: tint('var(--accent-azure)', 55), background: tint('var(--accent-azure)', 14) }}
          >
            Auto-Mark
          </button>

          {proposal !== null && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className="text-xs"
                style={{ color: proposalCount > 0 ? 'var(--accent-cyan)' : 'var(--text-muted)' }}
              >
                {proposalCount > 0 ? `${proposalCount} suggested` : 'No dead stones suggested'}
                {proposal.uncertainGroupCount > 0 && ` · ${proposal.uncertainGroupCount} uncertain`}
                {proposalStale && ' · board changed'}
              </span>
              {proposalCount > 0 && (
                <button
                  type="button"
                  disabled={busy || proposalStale}
                  onClick={() => void onApplyDeadStones(proposal)}
                  className={outlineBtn}
                  style={{ borderColor: tint('var(--accent-cyan)', 55), background: tint('var(--accent-cyan)', 14) }}
                >
                  Apply ({proposalCount})
                </button>
              )}
            </div>
          )}

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onDisputeScoring()}
              title="Disagree on dead stones and resume playing"
              className={outlineBtn}
              style={{ borderColor: tint('var(--accent-amber)', 55), background: tint('var(--accent-amber)', 14) }}
            >
              Play On
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onFinalizeScoring()}
              className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-[var(--accent-emerald)] bg-[var(--accent-emerald)] px-3 text-xs font-semibold text-[#04131f] hover:brightness-110 disabled:opacity-45 sm:text-sm"
            >
              {busy ? 'Working…' : 'Confirm & Score'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Finished phase: centered glass summary modal.
// ---------------------------------------------------------------------------

function FinishedModal(props: ScoringOverlayProps) {
  const { snapshot, roster, onDismissFinishedModal, onReturnToSanctuary } = props;
  const finalScore = snapshot.finalScore;
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement;
    }
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onDismissFinishedModal();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(el => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === dialogRef.current || !dialogRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialogRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const previous = previousFocusRef.current;
      previousFocusRef.current = null;
      if (previous?.isConnected) previous.focus();
    };
  }, [onDismissFinishedModal]);

  const headline = finalScore?.winner === 'Draw'
    ? 'Draw'
    : `${finalScore?.winner === 'B' ? 'Black' : 'White'} wins by ${finalScore?.margin ?? 0}`;

  const isHumanLocal = snapshot.settings.opponentMode === 'human_local';
  const personaName = props.personaName ?? getMatchPersonaName(snapshot, roster);
  const lastAiEntry = snapshot.eligibleBanterHistory.findLast(
    (e) =>
      e.speakerRole === 'ai' &&
      !e.fallbackUsed &&
      Boolean(e.model || e.providerId) &&
      (!snapshot.settings.aiConfig.providerId || e.providerId === snapshot.settings.aiConfig.providerId),
  );
  const modelLabel = isHumanLocal
    ? null
    : formatDrivingModelLabel({
        providerId: snapshot.settings.aiConfig.providerId || lastAiEntry?.providerId,
        model: snapshot.settings.aiConfig.model ?? lastAiEntry?.model,
        thinkingLevel: snapshot.settings.aiConfig.thinkingLevel,
      });
  const modelTitle = [
    snapshot.settings.aiConfig.providerId,
    snapshot.settings.aiConfig.model ?? lastAiEntry?.model,
    snapshot.settings.aiConfig.thinkingLevel,
  ].filter(Boolean).join(' · ');
  const playerColor = snapshot.settings.playerColor ?? snapshot.turns[0]?.playerColor ?? 'B';
  let subline = isHumanLocal ? `Black vs. White · Refereed by ${personaName}` : `vs ${personaName}`;
  if (isHumanLocal) {
    if (finalScore?.winner === 'Draw') {
      subline = `Balanced 2-player game · Refereed by ${personaName}`;
    }
  } else if (finalScore && playerColor) {
    if (finalScore.winner === 'Draw') subline = `A perfectly balanced game with ${personaName}.`;
    else if (finalScore.winner === playerColor) subline = `You (${colorName(playerColor)}) prevailed over ${personaName}.`;
    else subline = `${personaName} takes this one. You played ${colorName(playerColor)}.`;
  }

  const accent = finalScore?.winner === 'Draw'
    ? 'var(--accent-cyan)'
    : isHumanLocal
      ? 'var(--accent-azure)'
      : finalScore && playerColor && finalScore.winner !== playerColor
        ? 'var(--accent-amber)'
        : 'var(--accent-emerald)';

  return (
    <div
      className="scoring-overlay-finished"
      onClick={event => {
        if (event.target === event.currentTarget) onDismissFinishedModal();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
        background: 'color-mix(in srgb, var(--bg-canvas) 55%, transparent)',
        backdropFilter: 'blur(4px)',
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="scoring-result-headline"
        style={{
          ...glass,
          width: 'min(30rem, 100%)',
          maxHeight: 'calc(100dvh - 2rem)',
          overflowY: 'auto',
          borderRadius: '1.25rem',
          padding: '1.25rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '.9rem',
          outline: 'none',
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '.75rem', letterSpacing: '.12em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>Game complete</div>
          <h2 id="scoring-result-headline" style={{ margin: '.25rem 0', fontSize: '1.6rem', color: accent }}>
            {headline}
          </h2>
          <p style={{ margin: 0, fontSize: '.85rem', color: 'var(--text-secondary)' }}>{subline}</p>
          {modelLabel && (
            <p style={{ margin: '.2rem 0 0', fontSize: '.75rem', color: 'var(--text-muted)' }} title={modelTitle || modelLabel}>
              Driven by {modelLabel}
            </p>
          )}
          <ScoringFormula rules={snapshot.rules} />
        </div>

        {finalScore ? <ScoreTable score={finalScore} /> : (
          <p style={{ margin: 0, textAlign: 'center', color: 'var(--text-muted)', fontSize: '.85rem' }}>Score breakdown unavailable.</p>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.5rem', justifyContent: 'center' }}>
          {props.onRequestGameReview && (
            <button type="button" disabled={props.busy} onClick={() => { onDismissFinishedModal(); props.onRequestGameReview?.(); }} style={accentButton('var(--accent-azure)', props.busy)}>
              Review Game w/ AI
            </button>
          )}
          <button type="button" onClick={onDismissFinishedModal} style={accentButton('var(--accent-azure)', false)}>
            Review Board
          </button>
          <a href={getSgfDownloadUrl(snapshot.gameId)} download={`${snapshot.gameId}.sgf`} style={accentButton('var(--accent-cyan)', false)}>
            Export .sgf
          </a>
          <button type="button" onClick={onReturnToSanctuary} style={accentButton('var(--accent-emerald)', false)}>
            {snapshot.settings.theme === 'classic' ? 'Return Home' : 'Return to Sanctuary'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ScoreTable({ score }: { readonly score: ChineseAreaScoreBreakdown }) {
  const cell: CSSProperties = { padding: '.35rem .5rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
  const label: CSSProperties = { padding: '.35rem .5rem', textAlign: 'left', color: 'var(--text-secondary)', fontWeight: 400 };
  const dash = <span style={{ color: 'var(--text-muted)' }}>—</span>;
  const fmt = (n: number): string => (Number.isInteger(n) ? `${n}` : n.toFixed(1));
  const row = (name: string, black: ReactNode, white: ReactNode, strong = false) => (
    <tr style={{ borderTop: '1px solid var(--border-glass)', fontWeight: strong ? 700 : 400 }}>
      <th scope="row" style={{ ...label, fontWeight: strong ? 700 : 400, color: strong ? 'var(--text-primary)' : 'var(--text-secondary)' }}>{name}</th>
      <td style={cell}>{black}</td>
      <td style={cell}>{white}</td>
    </tr>
  );

  return (
    <div style={{ border: '1px solid var(--border-glass)', borderRadius: '.85rem', overflow: 'hidden' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '.85rem' }}>
        <caption style={{ captionSide: 'top', textAlign: 'left', padding: '.5rem .5rem .25rem', fontSize: '.72rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.08em' }}>
          Score breakdown
        </caption>
        <thead>
          <tr>
            <th scope="col" style={label} />
            <th scope="col" style={{ ...cell, color: 'var(--text-primary)' }}>● Black</th>
            <th scope="col" style={{ ...cell, color: 'var(--text-primary)' }}>○ White</th>
          </tr>
        </thead>
        <tbody>
          {row('Stones on board', fmt(score.blackStonesOnBoard), fmt(score.whiteStonesOnBoard))}
          {row('Territory', fmt(score.blackTerritoryPoints), fmt(score.whiteTerritoryPoints))}
          {score.scoringSystem === 'TERRITORY' && row('Captures applied',
            fmt(score.blackCapturesApplied ?? 0), fmt(score.whiteCapturesApplied ?? 0))}
          {row('Komi', dash, fmt(score.komiApplied))}
          {row('Handicap bonus', dash, fmt(score.whiteHandicapBonusPoints))}
          {row('Total', fmt(score.blackTotal), fmt(score.whiteTotal), true)}
          {row('Dead stones removed', fmt(score.removedDeadBlackStones), fmt(score.removedDeadWhiteStones))}
        </tbody>
        <tfoot>
          <tr style={{ borderTop: '1px solid var(--border-glass)' }}>
            <th scope="row" style={label}>Neutral dame</th>
            <td colSpan={2} style={{ ...cell, textAlign: 'center' }}>{fmt(score.neutralDamePoints)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
