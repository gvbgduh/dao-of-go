import { useEffect, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { ChineseAreaScoreBreakdown, RulesConfig, RulesetPreset, StoneColor } from '@dao-of-go/shared';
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
  const deadCount = snapshot.deadStoneVertices.length;
  const proposalCount = proposal?.deadVertices.length ?? 0;
  const proposalStale = proposal !== null && proposal.gameRevision !== snapshot.gameRevision;

  return (
    <div
      className="scoring-overlay-bar"
      role="region"
      aria-label="Dead stone marking"
      style={{
        ...glass,
        position: 'absolute',
        top: 'max(.75rem, env(safe-area-inset-top))',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 20,
        width: 'min(46rem, calc(100% - 1.5rem))',
        borderRadius: '1rem',
        padding: '.6rem .75rem',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '.5rem .75rem',
        pointerEvents: 'auto',
      }}
    >
      <div style={{ flex: '1 1 14rem', minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '.5rem', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '.95rem' }}>Mark dead stones</strong>
          <span
            role="status"
            style={{
              fontSize: '.75rem',
              fontWeight: 700,
              padding: '.1rem .5rem',
              borderRadius: 999,
              color: deadCount > 0 ? 'var(--accent-rose)' : 'var(--text-secondary)',
              border: `1px solid ${deadCount > 0 ? tint('var(--accent-rose)', 45) : 'var(--border-glass)'}`,
              background: deadCount > 0 ? tint('var(--accent-rose)', 10) : 'transparent',
            }}
          >
            {deadCount} dead
          </span>
        </div>
        <p style={{ margin: '.15rem 0 0', fontSize: '.78rem', color: 'var(--text-secondary)' }}>
          Tap any stone on the board to toggle its connected group dead/alive.
        </p>
        <ScoringFormula rules={snapshot.rules} />
        {proposal && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '.5rem', marginTop: '.35rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '.78rem', color: 'var(--accent-cyan)' }}>
              {proposalCount} stones proposed dead
              {proposal.uncertainGroupCount > 0 && ` · ${proposal.uncertainGroupCount} uncertain group${proposal.uncertainGroupCount === 1 ? '' : 's'}`}
              {proposalStale && ' · board changed since proposal'}
            </span>
            {proposalCount > 0 && (
              <button
                type="button"
                disabled={busy || proposalStale}
                onClick={() => void onApplyDeadStones(proposal)}
                style={accentButton('var(--accent-cyan)', busy || proposalStale)}
              >
                Apply Proposal
              </button>
            )}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.4rem', justifyContent: 'flex-end' }}>
        <button type="button" disabled={busy} onClick={() => void onProposeDeadStones()} style={accentButton('var(--accent-azure)', busy)}>
          Auto-Propose
        </button>
        <button type="button" disabled={busy} onClick={() => void onDisputeScoring()} style={accentButton('var(--accent-amber)', busy)}>
          Dispute &amp; Play On
        </button>
        <button type="button" disabled={busy} onClick={() => void onFinalizeScoring()} style={accentButton('var(--accent-emerald)', busy)}>
          {busy ? 'Working…' : 'Confirm & Score'}
        </button>
      </div>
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

  const personaName = props.personaName ?? getMatchPersonaName(snapshot, roster);
  const playerColor = snapshot.settings.playerColor ?? snapshot.turns[0]?.playerColor ?? 'B';
  let subline = `vs ${personaName}`;
  if (finalScore && playerColor) {
    if (finalScore.winner === 'Draw') subline = `A perfectly balanced game with ${personaName}.`;
    else if (finalScore.winner === playerColor) subline = `You (${colorName(playerColor)}) prevailed over ${personaName}.`;
    else subline = `${personaName} takes this one. You played ${colorName(playerColor)}.`;
  }

  const accent = finalScore?.winner === 'Draw' ? 'var(--accent-cyan)' : finalScore && playerColor && finalScore.winner !== playerColor ? 'var(--accent-amber)' : 'var(--accent-emerald)';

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
