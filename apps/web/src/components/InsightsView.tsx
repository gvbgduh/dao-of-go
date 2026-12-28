import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { GoGameSession } from '@dao-of-go/go-core';
import {
  COMPREHENSION_STAGES,
  formatDrivingModelLabel,
  GO_CONCEPT_RUBRIC,
  type ComprehensionExercise,
  type ComprehensionExerciseEvaluation,
  type ComprehensionStage,
  type GameListSummary,
  type GameReviewStatus,
  type GameReviewStatusResponse,
  type GoConceptId,
  type GoShapePatternId,
  type IntelligenceOverviewResponse,
  type JournalCandidateItem,
  type JournalEntryRecord,
  type PersonaMemoriesResponse,
  type PersonaMemoryItem,
  type ProgressReviewResponse,
  type PublicComprehensionExercise,
  type PublicRosterSummary,
  type ThemeMode,
} from '@dao-of-go/shared';
import { fetchGames, fetchRoster } from '../api/client';
import { getMoveQualityBadgeMeta } from './moveQualityPalette';
import {
  createJournalEntry,
  deleteJournalEntry,
  dismissJournalCandidate,
  evaluateComprehensionExercise,
  fetchGameReviewStatus,
  fetchIntelligenceOverview,
  fetchJournalEntries,
  fetchPersonaMemories,
  generateComprehensionExercise,
  generateProgressReview,
  retryGameReview,
  triggerReviewCatchUp,
  updateJournalEntry,
  updatePersonaMemory,
} from '../api/intelligence';
import { boardCoordToGtp, gtpCoordToBoardCoord, type BoardCellValue, type BoardCoord } from '../go/boardState';
import { ClarityBoard2D } from './board/ClarityBoard2D';
import type { BoardHighlightPoint } from './board/boardTypes';
import type { AppearanceTheme } from './entryTypes';

export type InsightsTab = 'home' | 'reviews' | 'progress' | 'memories' | 'journal';

export interface InsightsViewProps {
  readonly appearance: AppearanceTheme;
  readonly onAppearanceChange: (value: AppearanceTheme) => void;
  readonly themeMode: ThemeMode;
  readonly onThemeModeChange: (value: ThemeMode) => void;
  readonly initialTab?: InsightsTab;
  readonly initialGameId?: string;
  readonly onBack: () => void;
  readonly onOpenGame: (gameId: string, review: boolean, moveNumber?: number) => void;
  readonly onOpenCodex?: (target?: {
    readonly section?: 'lessons' | 'pavilion';
    readonly lessonId?: string;
    readonly themeMode?: ThemeMode;
  }) => void;
}

const SURFACE_PANEL =
  'min-w-0 rounded-2xl border border-[var(--border-glass)] bg-[var(--bg-surface)] p-4 sm:p-5 backdrop-blur-xl [overflow-wrap:anywhere]';
const ELEVATED_CARD =
  'min-w-0 rounded-xl border border-[var(--border-glass)] bg-[var(--bg-elevated)] p-3.5 sm:p-4 [overflow-wrap:anywhere]';
const PRIMARY_BUTTON =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-azure)] px-4 py-2 text-sm font-semibold text-[var(--accent-azure-ink)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50';
const SECONDARY_BUTTON =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-glass)] bg-[var(--bg-surface-strong)] px-3.5 py-2 text-sm font-semibold text-[var(--text-primary)] transition hover:border-[var(--border-strong)] hover:bg-[var(--accent-azure-soft)] disabled:cursor-not-allowed disabled:opacity-50';
const DANGER_BUTTON =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-glass)] bg-[var(--bg-surface-strong)] px-3.5 py-2 text-sm font-semibold text-[var(--accent-rose)] transition hover:border-[var(--accent-rose)] disabled:cursor-not-allowed disabled:opacity-50';
const FIELD_INPUT =
  'min-h-[44px] w-full max-w-full min-w-0 rounded-xl border border-[var(--border-glass)] bg-[var(--bg-surface-strong)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]';
const TEXTAREA_INPUT =
  'min-h-[96px] w-full max-w-full min-w-0 rounded-xl border border-[var(--border-glass)] bg-[var(--bg-surface-strong)] px-3 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]';

const DATE_FORMATTER = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function formatDate(iso: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : DATE_FORMATTER.format(parsed);
}

function toneStyle(colorVar: string, strength = 16): CSSProperties {
  return {
    color: `var(${colorVar})`,
    background: `color-mix(in srgb, var(${colorVar}) ${strength}%, transparent)`,
    borderColor: `color-mix(in srgb, var(${colorVar}) 45%, transparent)`,
  };
}

function Badge({ children, tone = '--text-secondary' }: { readonly children: ReactNode; readonly tone?: string }) {
  return (
    <span
      className="inline-flex min-h-[26px] items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-snug"
      style={toneStyle(tone)}
    >
      {children}
    </span>
  );
}

function conceptLabel(conceptId: string, themeMode: ThemeMode): string {
  const entry = GO_CONCEPT_RUBRIC.find((c) => c.id === conceptId);
  if (!entry) return conceptId.replace(/_/g, ' ');
  return themeMode === 'xianxia' ? entry.label : entry.classicLabel;
}

function formatRank(profile: string): string {
  return profile.startsWith('rank_') ? profile.slice(5) : profile;
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatStage(stage: ComprehensionStage): string {
  switch (stage) {
    case 'recognition':
      return '1 · Recognition';
    case 'explanation':
      return '2 · Explanation';
    case 'discovery':
      return '3 · Discovery';
    case 'transfer':
      return '4 · Transfer';
    case 'contextual_mastery':
      return '5 · Contextual Mastery';
  }
}

function formatExerciseKind(kind: ComprehensionExercise['kind']): string {
  switch (kind) {
    case 'recognition':
      return 'Recognition';
    case 'explanation':
      return 'Explanation';
    case 'discovery':
      return 'Discovery';
    case 'transfer':
      return 'Transfer';
    case 'contextual_mastery':
      return 'Contextual Mastery';
  }
}

function formatQualityBand(band: ComprehensionExerciseEvaluation['moveQualityBand'], soundChoice: boolean): {
  readonly label: string;
  readonly tone: string;
} {
  switch (band) {
    case 'strong':
      return { label: 'Strong Move', tone: '--accent-emerald' };
    case 'playable':
      return { label: 'Playable Move', tone: '--accent-cyan' };
    case 'questionable':
      return { label: 'Questionable Move', tone: '--accent-amber' };
    case 'illegal':
      return { label: 'Illegal Move', tone: '--accent-rose' };
    default:
      return {
        label: soundChoice ? 'Sound Choice' : 'Worth Revisiting',
        tone: soundChoice ? '--accent-emerald' : '--accent-amber',
      };
  }
}

function formatPercent(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || Number.isNaN(rate)) return '—';
  return `${Math.round(rate * 100)}%`;
}

function formatLoss(loss: number | null | undefined): string {
  if (loss === null || loss === undefined || Number.isNaN(loss)) return '—';
  return `${loss.toFixed(1)} pts`;
}

function reviewStatusMeta(status: GameReviewStatus): { readonly label: string; readonly tone: string } {
  switch (status) {
    case 'ready':
      return { label: 'Review Ready', tone: '--accent-emerald' };
    case 'pending':
      return { label: 'Pending…', tone: '--accent-cyan' };
    case 'running':
      return { label: 'Running…', tone: '--accent-cyan' };
    case 'failed':
      return { label: 'Review Failed', tone: '--accent-rose' };
    case 'stale':
      return { label: 'Stale', tone: '--accent-amber' };
    case 'idle':
      return { label: 'Idle', tone: '--text-muted' };
  }
}

function resolvePersonaName(roster: PublicRosterSummary | null, personaId: string): string {
  if (!roster) return personaId;
  return [...roster.mentors, ...roster.opponents].find((p) => p.id === personaId)?.name ?? personaId;
}

const PATTERN_LABELS: Readonly<Record<GoShapePatternId, string>> = {
  ponnuki: 'Ponnuki',
  kosumi: 'Kosumi',
  tigers_mouth: "Tiger's Mouth",
  bamboo_joint: 'Bamboo Joint',
  empty_triangle: 'Empty Triangle',
  contact_hane: 'Contact Hane',
  snapback: 'Snapback',
};

const CODEX_LESSON_LABELS: Readonly<Record<string, string>> = {
  'snapback-tesuji': 'Snapback',
  'snapback-throw-in': 'Throw-In Snapback',
  'kosumi-diagonal': 'Kosumi Diagonal',
  'ponnuki-diamond': 'Ponnuki Diamond',
  'good-vs-bad-shapes': 'Good vs. Bad Shapes',
  'suicide-capture-exception': 'Capture Exception',
  'intersections-and-liberties': 'Liberties',
  'capture-opener': 'First Capture',
  'save-atari-stone': 'Escaping Atari',
  'two-eyes-life': 'Two Eyes',
  'false-eye-kill': 'False Eyes',
  'cut-and-connect': 'Cut & Connect',
  'ladder-chase': 'Ladders',
  'ladder-breaker': 'Ladder Breakers',
  'net-geta': 'Net (Geta)',
  'make-a-base': 'Make a Base',
  'corners-sides-center': 'Corners & Sides',
  'territory-vs-influence': 'Territory vs. Influence',
  'sente-and-tenuki': 'Sente & Tenuki',
  'ko-rule': 'Ko Rule',
  'area-scoring': 'Area Scoring',
  'invasion-and-endgame': 'Endgame',
};

function formatCodexLessonLabel(lessonId: string): string {
  return (
    CODEX_LESSON_LABELS[lessonId] ??
    lessonId
      .split('-')
      .map((w) => (w ? `${w[0]!.toUpperCase()}${w.slice(1)}` : ''))
      .join(' ')
  );
}

function gameModelText(game: GameListSummary | null | undefined): string | null {
  if (!game || game.opponentMode === 'human_local') return null;
  return formatDrivingModelLabel({
    providerId: game.aiProviderId,
    model: game.aiModel,
    thinkingLevel: game.aiThinkingLevel,
  });
}

function gameModelTitle(game: GameListSummary | null | undefined): string | undefined {
  if (!game) return undefined;
  const parts = [game.aiProviderId, game.aiModel, game.aiThinkingLevel].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

function gameLabel(game: GameListSummary, roster: PublicRosterSummary | null): string {
  const persona = resolvePersonaName(roster, game.personaId);
  const rank = formatRank(game.humanSLProfile);
  const result = game.resultLabel ?? (game.phase === 'finished' ? 'Finished' : game.status);
  const model = gameModelText(game);
  return `${game.boardSize}×${game.boardSize} vs ${persona} (${rank}) · ${result}${model ? ` · ${model}` : ''}`;
}

function formatBoardSnapshotSummary(snapshot: string | null | undefined): string | null {
  if (!snapshot) return null;
  const trimmed = snapshot.trim();
  if (!trimmed || trimmed.startsWith('{') || trimmed.startsWith('[')) return null;
  return trimmed;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function formatRetrievalTier(tier: ProgressReviewResponse['retrievalStats']['tierUsed']): string {
  switch (tier) {
    case 'context_pack':
      return 'Context Pack';
    case 'structured_heads':
      return 'Precomputed Digests';
    case 'fts_expanded':
      return 'Indexed Search';
    case 'raw_fallback':
      return 'Full Scan';
  }
}

function formatArtifactCategory(category: string): string {
  switch (category) {
    case 'game_review':
      return 'Game Review';
    case 'journal_candidate':
      return 'Journal Drafts';
    case 'persona_memory':
      return 'Mentor Memory';
    case 'context_pack':
      return 'Context Digest';
    case 'concept':
      return 'Concept';
    case 'tendency':
      return 'Tendency';
    case 'perception_delta':
      return 'Update Log';
    default:
      return category.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
}

function formatScopeKey(scopeKey: string, themeMode: ThemeMode): string {
  if (scopeKey === 'global') return 'Overall';
  if (scopeKey.startsWith('concept:')) return conceptLabel(scopeKey.slice('concept:'.length), themeMode);
  if (scopeKey.startsWith('game:')) return 'This Game';
  if (scopeKey.startsWith('persona:')) return themeMode === 'xianxia' ? 'Mentor' : 'Partner';
  return scopeKey.replace(/_/g, ' ');
}

function humanizeText(text: string, themeMode: ThemeMode): string {
  let out = text;
  for (const entry of GO_CONCEPT_RUBRIC) {
    if (out.includes(entry.id)) {
      const replacement = themeMode === 'xianxia' ? entry.label : entry.classicLabel;
      out = out.split(entry.id).join(replacement);
    }
  }
  out = out
    .replace(/\bgame_[0-9a-f-]{8,}\b/gi, 'this match')
    .replace(/\bpost_game_reflection\b/gi, 'Post-game reflection')
    .replace(/\bqa_highlight\b/gi, 'Q&A highlight')
    .replace(/fallback=loss_review/gi, 'Loss review highlight')
    .replace(/fallback=clean_game/gi, 'Clean game highlight');
  return out;
}

function ExpandableJournalNote({
  text,
  expanded,
  onToggle,
}: {
  readonly text: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => {
      setOverflows(el.scrollHeight > el.clientHeight + 2);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, expanded]);

  return (
    <>
      <p
        ref={ref}
        className={`mt-2 whitespace-pre-line text-sm leading-relaxed text-[var(--text-primary)] ${
          expanded ? '' : 'line-clamp-5'
        }`}
      >
        {text}
      </p>
      {(overflows || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          className={`${SECONDARY_BUTTON} mt-2 px-3 text-xs`}
          onClick={onToggle}
        >
          {expanded ? 'Show less' : 'Show full note'}
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Tab 0: Your Path / At a Glance (Additive Learner-Centered Landing)
// ---------------------------------------------------------------------------

function ChronicleHomePanel({
  overview,
  games,
  roster,
  themeMode,
  latestGame,
  latestReviewResponse,
  loadingLatestReview,
  journalEntries,
  journalCandidates,
  onNavigateTab,
  onOpenAddJournalNote,
  onOpenGameReview,
  onOpenGame,
  onPromoteCandidate,
}: {
  readonly overview: IntelligenceOverviewResponse;
  readonly games: readonly GameListSummary[];
  readonly roster: PublicRosterSummary | null;
  readonly themeMode: ThemeMode;
  readonly latestGame: GameListSummary | null;
  readonly latestReviewResponse: GameReviewStatusResponse | null;
  readonly loadingLatestReview: boolean;
  readonly journalEntries: readonly JournalEntryRecord[];
  readonly journalCandidates: readonly JournalCandidateItem[];
  readonly onNavigateTab: (tab: InsightsTab) => void;
  readonly onOpenAddJournalNote: () => void;
  readonly onOpenGameReview: (gameId: string) => void;
  readonly onOpenGame: (gameId: string, review: boolean, moveNumber?: number) => void;
  readonly onPromoteCandidate?: (cand: JournalCandidateItem) => Promise<void>;
}) {
  const isXianxia = themeMode === 'xianxia';
  const [expandedEntryIds, setExpandedEntryIds] = useState<ReadonlySet<string>>(() => new Set());
  const [savingCandidateId, setSavingCandidateId] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const finishedGames = useMemo(() => games.filter((g) => g.phase === 'finished'), [games]);
  const confirmedEntries = useMemo(
    () =>
      journalEntries
        .filter((e) => !e.spoilerEligible && e.confirmedByPlayer)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [journalEntries],
  );
  const latestGameCandidates = useMemo(
    () =>
      latestGame
        ? journalCandidates.filter(
            (c) => c.gameId === latestGame.gameId && !c.promotedEntryId && !c.dismissed,
          )
        : [],
    [journalCandidates, latestGame],
  );
  const activeDraftCount = useMemo(
    () => journalCandidates.filter((c) => !c.promotedEntryId && !c.dismissed).length,
    [journalCandidates],
  );
  const latestGameModel = gameModelText(latestGame);
  const unassistedGamesCount = overview.tendency?.unassistedGamesCount ?? 0;

  const latestReview = latestReviewResponse?.review ?? null;
  const latestPatterns = latestReview?.notablePatterns ?? [];
  const celebrate = latestReview?.strongMoments[0] ?? null;
  const revisit = latestReview?.turningPoints[0] ?? null;
  const latestReflection =
    latestReview?.postGameDiscussion?.playerReflections[
      latestReview.postGameDiscussion.playerReflections.length - 1
    ] ?? null;
  const nextCue =
    latestReview?.coachingDigest?.nextGameCue ??
    'Before answering locally, pause and check if another area on the board is more urgent.';
  const focusIdeas = (overview.tendency?.recurringMistakeConcepts ?? []).slice(0, 2);

  return (
    <div className="grid min-w-0 gap-4">
      <section className={SURFACE_PANEL}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">
              {isXianxia ? 'Your Path So Far' : 'Your Study Snapshot'}
            </h2>
            <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
              {finishedGames.length} finished {finishedGames.length === 1 ? 'game' : 'games'} ·{' '}
              {unassistedGamesCount} with unassisted play ·{' '}
              {confirmedEntries.length} saved journal {confirmedEntries.length === 1 ? 'note' : 'notes'}
            </p>
          </div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className={`${SURFACE_PANEL} flex flex-col justify-between gap-4`}>
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">What You&apos;ve Discovered</h2>
              <Badge tone="--accent-emerald">{confirmedEntries.length} saved</Badge>
            </div>

            {(latestPatterns.length > 0 || latestGameCandidates.length > 0) && (
              <div className={ELEVATED_CARD}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--accent-cyan)]">
                    New from your latest game
                  </span>
                  {latestGameCandidates.length > 0 && (
                    <button
                      type="button"
                      className="inline-flex min-h-[44px] items-center text-xs font-semibold text-[var(--accent-cyan)] underline-offset-2 hover:underline"
                      onClick={() => onNavigateTab('journal')}
                    >
                      Review {latestGameCandidates.length} new {latestGameCandidates.length === 1 ? 'draft' : 'drafts'} →
                    </button>
                  )}
                </div>
                {latestPatterns.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {latestPatterns.slice(0, 4).map((p) => (
                      <Badge key={p.patternId} tone="--accent-cyan">
                        {p.label} ×{p.count}
                      </Badge>
                    ))}
                  </div>
                )}
                {latestGameCandidates[0] && (
                  <div className="mt-2 grid gap-2 border-t border-[var(--border-glass)] pt-2">
                    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                      {humanizeText(latestGameCandidates[0].suggestedReflection, themeMode)}
                    </p>
                    {draftError && (
                      <p role="alert" className="text-xs text-[var(--accent-rose)]">{draftError}</p>
                    )}
                    {onPromoteCandidate && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={SECONDARY_BUTTON}
                          disabled={savingCandidateId === latestGameCandidates[0].candidateId}
                          onClick={async () => {
                            const cand = latestGameCandidates[0]!;
                            setDraftError(null);
                            setSavingCandidateId(cand.candidateId);
                            try {
                              await onPromoteCandidate(cand);
                            } catch (err) {
                              setDraftError(errorMessage(err, 'Could not save draft'));
                            } finally {
                              setSavingCandidateId(null);
                            }
                          }}
                        >
                          {savingCandidateId === latestGameCandidates[0].candidateId
                            ? 'Saving…'
                            : 'Save to Journal'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {confirmedEntries.length > 0 ? (
              <div className="grid gap-2.5">
                {confirmedEntries.slice(0, 3).map((entry) => {
                  const isExpanded = expandedEntryIds.has(entry.entryId);
                  const isFromLatest = Boolean(latestGame && entry.gameId === latestGame.gameId);
                  return (
                    <article key={entry.entryId} className={ELEVATED_CARD}>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isFromLatest && <Badge tone="--accent-emerald">Latest game</Badge>}
                        {entry.moveNo !== null && <Badge tone="--accent-cyan">Move #{entry.moveNo}</Badge>}
                        {entry.conceptTags.slice(0, 2).map((cid) => (
                          <Badge key={cid} tone="--accent-azure">
                            {conceptLabel(cid, themeMode)}
                          </Badge>
                        ))}
                      </div>
                      <ExpandableJournalNote
                        text={entry.playerNote}
                        expanded={isExpanded}
                        onToggle={() =>
                          setExpandedEntryIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(entry.entryId)) next.delete(entry.entryId);
                            else next.add(entry.entryId);
                            return next;
                          })
                        }
                      />
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className={ELEVATED_CARD}>
                <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
                  Capture the insights that actually click for you—no textbook checklist needed.
                  {activeDraftCount > 0
                    ? ` You have ${activeDraftCount} suggested ${activeDraftCount === 1 ? 'draft' : 'drafts'} ready to review.`
                    : ''}
                </p>
              </div>
            )}

            {latestReflection && (
              <blockquote className="rounded-xl border-l-2 border-[var(--accent-cyan)] bg-[var(--bg-elevated)] px-3 py-2 text-xs italic text-[var(--text-secondary)]">
                Latest reflection: &ldquo;{latestReflection.playerMessage}&rdquo;
              </blockquote>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {confirmedEntries.length > 0 ? (
              <>
                <button type="button" className={PRIMARY_BUTTON} onClick={() => onNavigateTab('journal')}>
                  Read in My Journal →
                </button>
                <button type="button" className={SECONDARY_BUTTON} onClick={onOpenAddJournalNote}>
                  + Add Note
                </button>
              </>
            ) : (
              <button type="button" className={PRIMARY_BUTTON} onClick={onOpenAddJournalNote}>
                + Add Note
              </button>
            )}
          </div>
        </section>

        <section className={`${SURFACE_PANEL} flex flex-col justify-between gap-4`}>
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Your Latest Game</h2>
              {latestGame?.resultLabel && <Badge tone="--accent-azure">{latestGame.resultLabel}</Badge>}
            </div>

            {!latestGame ? (
              <div className={ELEVATED_CARD}>
                <p className="text-sm text-[var(--text-secondary)]">
                  Finish a game to see a highlight to celebrate, one decision worth revisiting, and your post-game words here.
                </p>
              </div>
            ) : loadingLatestReview && !latestReview ? (
              <div className={ELEVATED_CARD}>
                <p className="text-sm text-[var(--text-secondary)]">Loading your latest game summary…</p>
              </div>
            ) : (
              <>
                <div className={ELEVATED_CARD}>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    {latestGame.boardSize}×{latestGame.boardSize} vs {resolvePersonaName(roster, latestGame.personaId)} ({formatRank(latestGame.humanSLProfile)})
                    {latestGameModel && (
                      <span className="ml-1.5 text-xs font-normal text-[var(--text-muted)]" title={gameModelTitle(latestGame)}>
                        · {latestGameModel}
                      </span>
                    )}
                  </p>
                  {latestReview && (
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">
                      {latestReview.recommendationMetrics.unassistedTurns} unassisted ·{' '}
                      {latestReview.recommendationMetrics.assistedTurns} assisted
                      {latestReview.undoStats?.undoCount
                        ? ` · ${latestReview.undoStats.undoCount} takeback${latestReview.undoStats.undoCount === 1 ? '' : 's'}`
                        : ''}
                    </p>
                  )}
                </div>

                {celebrate && (
                  <div className={ELEVATED_CARD}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge tone="--accent-emerald">Moment to Celebrate</Badge>
                      <button
                        type="button"
                        className={`${SECONDARY_BUTTON} px-3 text-xs`}
                        onClick={() => onOpenGame(latestGame.gameId, true, celebrate.moveNumber)}
                      >
                        Replay Move #{celebrate.moveNumber} →
                      </button>
                    </div>
                    <p className="mt-2 text-sm text-[var(--text-primary)]">
                      Move #{celebrate.moveNumber} ({celebrate.coord}): {celebrate.tacticalSummary}
                    </p>
                  </div>
                )}

                {revisit && (
                  <div className={ELEVATED_CARD}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge tone="--accent-amber">Decision to Revisit</Badge>
                      <button
                        type="button"
                        className={`${SECONDARY_BUTTON} px-3 text-xs`}
                        onClick={() => onOpenGame(latestGame.gameId, true, revisit.moveNumber)}
                      >
                        Replay Move #{revisit.moveNumber} →
                      </button>
                    </div>
                    <p className="mt-2 text-sm text-[var(--text-primary)]">
                      Move #{revisit.moveNumber} ({revisit.coord}
                      {revisit.scoreLoss !== null ? `, -${revisit.scoreLoss.toFixed(1)} pts` : ''})
                      {revisit.topAlternatives[0]?.gtpCoord && revisit.topAlternatives[0].gtpCoord !== revisit.coord
                        ? ` · compare with ${revisit.topAlternatives[0].gtpCoord}`
                        : ''}
                    </p>
                  </div>
                )}

                {latestReflection && (
                  <div className={ELEVATED_CARD}>
                    <Badge tone="--accent-cyan">Your Post-Game Words</Badge>
                    <p className="mt-1.5 text-xs italic text-[var(--text-secondary)]">
                      &ldquo;{latestReflection.playerMessage}&rdquo;
                    </p>
                  </div>
                )}
              </>
            )}
          </div>

          {latestGame && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={PRIMARY_BUTTON}
                onClick={() => onOpenGameReview(latestGame.gameId)}
              >
                Open Full Game Review →
              </button>
            </div>
          )}
        </section>

        <section className={`${SURFACE_PANEL} flex flex-col justify-between gap-4`}>
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">One Idea for Your Next Game</h2>
              <Badge tone="--accent-cyan">Light focus</Badge>
            </div>

            <div className={ELEVATED_CARD}>
              <p className="text-sm font-medium leading-relaxed text-[var(--text-primary)]">{nextCue}</p>
            </div>

            {focusIdeas.length > 0 && (
              <div className={ELEVATED_CARD}>
                <p className="text-xs font-semibold text-[var(--text-secondary)]">Patterns showing up gently</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {focusIdeas.map((cid) => (
                    <Badge key={cid} tone="--accent-azure">
                      {conceptLabel(cid, themeMode)}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Intuition leads first: play, notice what feels surprising, then peek at the deeper rubric or progress review whenever you want.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" className={PRIMARY_BUTTON} onClick={() => onNavigateTab('progress')}>
              Open Rubric, Practice &amp; Progress →
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 1: Game Reviews
// ---------------------------------------------------------------------------

function ReviewsTabPanel({
  games,
  overview,
  roster,
  themeMode,
  initialGameId,
  onOpenGame,
  onOpenCodex,
  onJournalEntryCreated,
  onCandidatePromoted,
  onRefreshOverview,
}: {
  readonly games: readonly GameListSummary[];
  readonly overview: IntelligenceOverviewResponse | null;
  readonly roster: PublicRosterSummary | null;
  readonly themeMode: ThemeMode;
  readonly initialGameId?: string;
  readonly onOpenGame: (gameId: string, review: boolean, moveNumber?: number) => void;
  readonly onOpenCodex?: InsightsViewProps['onOpenCodex'];
  readonly onJournalEntryCreated: (entry: JournalEntryRecord) => void;
  readonly onCandidatePromoted: (candidateId: string) => void;
  readonly onRefreshOverview: () => void;
}) {
  const statusMap = useMemo(() => {
    const map = new Map<string, GameReviewStatus>();
    for (const item of overview?.gamesWithReviewStatus ?? []) {
      map.set(item.gameId, item.status);
    }
    return map;
  }, [overview]);

  const orderedGames = useMemo(() => {
    return [...games].sort((a, b) => {
      const aFinished = a.phase === 'finished' ? 0 : 1;
      const bFinished = b.phase === 'finished' ? 0 : 1;
      if (aFinished !== bFinished) return aFinished - bFinished;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [games]);

  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [reviewResponse, setReviewResponse] = useState<GameReviewStatusResponse | null>(null);
  const [loadingReview, setLoadingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [catchingUpAll, setCatchingUpAll] = useState(false);
  const [reviewTick, setReviewTick] = useState(0);
  const [savedTurningPointIds, setSavedTurningPointIds] = useState<ReadonlySet<string>>(() => new Set());
  const [promotedCandidateIds, setPromotedCandidateIds] = useState<ReadonlySet<string>>(() => new Set());
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [reflectionAnnouncement, setReflectionAnnouncement] = useState('');
  const prevReflectionSyncRef = useRef<string | undefined>(undefined);
  const reviewDetailRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (orderedGames.length === 0) {
      setSelectedGameId(null);
      return;
    }
    if (initialGameId && orderedGames.some((g) => g.gameId === initialGameId)) {
      setSelectedGameId(initialGameId);
      return;
    }
    setSelectedGameId((prev) => {
      if (prev && orderedGames.some((g) => g.gameId === prev)) return prev;
      const preferred =
        orderedGames.find((g) => (statusMap.get(g.gameId) ?? g.reviewStatus) === 'ready') ??
        orderedGames.find((g) => g.phase === 'finished') ??
        orderedGames[0];
      return preferred?.gameId ?? null;
    });
  }, [orderedGames, initialGameId, statusMap]);

  const selectedGameIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!selectedGameId) {
      selectedGameIdRef.current = null;
      setReviewResponse(null);
      return;
    }
    const isInitialLoadForGame = selectedGameIdRef.current !== selectedGameId;
    selectedGameIdRef.current = selectedGameId;
    const controller = new AbortController();
    if (isInitialLoadForGame) {
      setLoadingReview(true);
      setActionStatus(null);
    }
    setReviewError(null);
    fetchGameReviewStatus(
      selectedGameId,
      { theme: themeMode, spoilersEnabled: false },
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setReviewResponse(res);
          setLoadingReview(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setReviewError(errorMessage(err, 'Unable to load post-game review.'));
          setLoadingReview(false);
        }
      });
    return () => controller.abort();
  }, [selectedGameId, themeMode, reviewTick]);

  const selectedGame = useMemo(
    () => orderedGames.find((g) => g.gameId === selectedGameId) ?? null,
    [orderedGames, selectedGameId],
  );

  const effectiveStatus: GameReviewStatus =
    reviewResponse?.status ??
    (selectedGameId ? statusMap.get(selectedGameId) ?? selectedGame?.reviewStatus ?? 'idle' : 'idle');

  const unreviewedFinishedCount = useMemo(
    () =>
      orderedGames.filter((g) => {
        if (g.phase !== 'finished') return false;
        const st = statusMap.get(g.gameId) ?? g.reviewStatus ?? 'idle';
        return st === 'idle' || st === 'stale' || st === 'failed';
      }).length,
    [orderedGames, statusMap],
  );

  const hasActiveBackgroundWork =
    effectiveStatus === 'pending' ||
    effectiveStatus === 'running' ||
    reviewResponse?.reflectionSyncStatus === 'updating' ||
    (overview?.pendingJobsCount ?? 0) > 0;

  useEffect(() => {
    if (!hasActiveBackgroundWork) return;
    const timer = window.setTimeout(() => {
      onRefreshOverview();
      setReviewTick((t) => t + 1);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [hasActiveBackgroundWork, onRefreshOverview, reviewTick, overview]);

  const canRetry =
    Boolean(selectedGameId) &&
    selectedGame?.phase === 'finished' &&
    (effectiveStatus === 'failed' || effectiveStatus === 'stale' || effectiveStatus === 'idle');

  async function handleCatchUpAll() {
    if (catchingUpAll) return;
    setCatchingUpAll(true);
    setReviewError(null);
    setActionStatus(null);
    try {
      const res = await triggerReviewCatchUp();
      onRefreshOverview();
      setReviewTick((t) => t + 1);
      setActionStatus(
        res.enqueued > 0
          ? `Queued ${res.enqueued} finished game(s) for background review.`
          : 'Background review worker checked all finished games.',
      );
    } catch (err) {
      setReviewError(errorMessage(err, 'Failed to queue finished games for review.'));
    } finally {
      setCatchingUpAll(false);
    }
  }

  const currentReflectionSync = reviewResponse?.reflectionSyncStatus;
  useEffect(() => {
    const prev = prevReflectionSyncRef.current;
    prevReflectionSyncRef.current = currentReflectionSync;
    if (currentReflectionSync === 'updating') {
      setReflectionAnnouncement('Syncing post-game chat…');
    } else if (prev === 'updating' && currentReflectionSync === 'synced') {
      setReflectionAnnouncement('Post-game reflections synced.');
    } else if (currentReflectionSync === 'failed') {
      setReflectionAnnouncement('Could not sync post-game chat.');
    } else if (!currentReflectionSync) {
      setReflectionAnnouncement('');
    }
  }, [currentReflectionSync]);

  async function handleRetry() {
    if (!selectedGameId || retrying) return;
    setRetrying(true);
    setReviewError(null);
    setActionStatus(null);
    try {
      await retryGameReview(selectedGameId);
      onRefreshOverview();
      setReviewTick((t) => t + 1);
      setActionStatus('Post-game review queued / updated.');
    } catch (err) {
      setReviewError(errorMessage(err, 'Failed to retry review.'));
    } finally {
      setRetrying(false);
    }
  }

  async function handleSaveTurningPoint(tp: NonNullable<GameReviewStatusResponse['review']>['turningPoints'][number]) {
    if (!selectedGameId || !reviewResponse?.review) return;
    setActionStatus(null);
    try {
      const res = await createJournalEntry({
        gameId: selectedGameId,
        moveNo: tp.moveNumber,
        conceptTags: tp.concepts,
        boardSnapshot: `${reviewResponse.review.boardSize}×${reviewResponse.review.boardSize} · Move ${tp.moveNumber} (${tp.color} ${tp.coord})`,
        playerNote: tp.tacticalSummary,
        mentorReflection: tp.topAlternatives[0]
          ? `Engine reference: ${tp.topAlternatives.slice(0, 2).map((a) => a.gtpCoord).join(', ')}`
          : null,
        confirmedByPlayer: true,
        theme: themeMode,
        spoilerEligible: false,
      });
      setSavedTurningPointIds((prev) => new Set(prev).add(tp.turnId));
      onJournalEntryCreated(res.entry);
      setActionStatus(`Saved Move #${tp.moveNumber} (${tp.coord}) to your journal.`);
    } catch (err) {
      setReviewError(errorMessage(err, 'Could not save turning point to journal.'));
    }
  }

  async function handlePromoteCandidate(c: GameReviewStatusResponse['candidates'][number]) {
    if (!selectedGameId) return;
    setActionStatus(null);
    try {
      const res = await createJournalEntry({
        gameId: selectedGameId,
        moveNo: c.moveNumber,
        candidateId: c.candidateId,
        conceptTags: c.conceptTags,
        boardSnapshot: c.boardSnapshot,
        relevantDialogue: c.relevantDialogue,
        playerNote: c.suggestedReflection,
        mentorReflection: c.engineEvidence,
        confirmedByPlayer: true,
        theme: themeMode,
        spoilerEligible: false,
      });
      setPromotedCandidateIds((prev) => new Set(prev).add(c.candidateId));
      onJournalEntryCreated(res.entry);
      onCandidatePromoted(c.candidateId);
      setActionStatus(`Promoted Move #${c.moveNumber} (${c.coord}) to your journal.`);
    } catch (err) {
      setReviewError(errorMessage(err, 'Could not promote suggestion to journal.'));
    }
  }

  if (orderedGames.length === 0) {
    return (
      <section className={SURFACE_PANEL}>
        <h2 className="text-lg font-semibold">No Matches Recorded Yet</h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Finish a match in Guided Tutor or Daoist Duel to generate post-game review artifacts, turning points, and concept observations.
        </p>
      </section>
    );
  }

  const review = reviewResponse?.review ?? null;

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)] lg:items-start">
      <aside className={SURFACE_PANEL} aria-label="Recorded games">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Games ({orderedGames.length})</h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {unreviewedFinishedCount > 0 && (
              <button
                type="button"
                className={`${PRIMARY_BUTTON} px-3 text-xs`}
                disabled={catchingUpAll}
                onClick={handleCatchUpAll}
              >
                {catchingUpAll ? 'Queueing…' : `Review All Unreviewed (${unreviewedFinishedCount})`}
              </button>
            )}
            <button
              type="button"
              className={SECONDARY_BUTTON}
              onClick={() => {
                onRefreshOverview();
                setReviewTick((t) => t + 1);
              }}
            >
              Refresh
            </button>
          </div>
        </div>

        <label className="mt-3 block text-xs font-medium text-[var(--text-secondary)]">
          Quick Select
          <select
            className={`${FIELD_INPUT} mt-1`}
            value={selectedGameId ?? ''}
            onChange={(e) => setSelectedGameId(e.target.value)}
          >
            {orderedGames.map((g) => (
              <option key={g.gameId} value={g.gameId}>
                {gameLabel(g, roster)}
              </option>
            ))}
          </select>
        </label>

        <div className="mt-3 grid max-h-[32rem] gap-2 overflow-y-auto pr-0.5">
          {orderedGames.map((g) => {
            const st = statusMap.get(g.gameId) ?? g.reviewStatus ?? 'idle';
            const meta = reviewStatusMeta(st);
            const active = g.gameId === selectedGameId;
            return (
              <div
                key={g.gameId}
                className="flex min-w-0 items-center justify-between gap-2 rounded-xl border p-2 transition"
                style={{
                  background: active ? 'var(--accent-azure-soft)' : 'var(--bg-elevated)',
                  borderColor: active ? 'var(--border-strong)' : 'var(--border-glass)',
                }}
              >
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedGameId(g.gameId);
                    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                      reviewDetailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                  }}
                  className="flex min-h-[44px] min-w-0 flex-1 flex-col items-start gap-1 rounded-lg px-2 py-1 text-left"
                >
                  <div className="flex w-full flex-wrap items-center justify-between gap-1.5">
                    <span className="text-sm font-semibold text-[var(--text-primary)]">
                      {g.boardSize}×{g.boardSize} · {resolvePersonaName(roster, g.personaId)}
                    </span>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                  </div>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {g.resultLabel ?? (g.phase === 'finished' ? 'Finished' : 'In Progress')} · {g.moveCount} moves · {formatRank(g.humanSLProfile)}
                    {gameModelText(g) && (
                      <span className="text-[var(--text-muted)]" title={gameModelTitle(g)}> · {gameModelText(g)}</span>
                    )}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">{formatDate(g.updatedAt)}</span>
                </button>
                <button
                  type="button"
                  className={`${SECONDARY_BUTTON} shrink-0 px-2.5 text-xs`}
                  aria-label={`Open ${g.boardSize}x${g.boardSize} vs ${resolvePersonaName(roster, g.personaId)}`}
                  onClick={() => onOpenGame(g.gameId, g.phase === 'finished')}
                >
                  Open →
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      <div ref={reviewDetailRef} className="grid min-w-0 scroll-mt-24 gap-4">
        {selectedGame && (
          <section className={SURFACE_PANEL}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold">
                    {selectedGame.boardSize}×{selectedGame.boardSize} vs {resolvePersonaName(roster, selectedGame.personaId)}
                  </h2>
                  <Badge tone={reviewStatusMeta(effectiveStatus).tone}>
                    {reviewStatusMeta(effectiveStatus).label}
                  </Badge>
                  <span role="status" aria-live="polite" className={reviewResponse?.reflectionSyncStatus === 'updating' ? 'inline-flex' : 'sr-only'}>
                    {reviewResponse?.reflectionSyncStatus === 'updating' ? (
                      <Badge tone="--accent-cyan">Syncing post-game chat…</Badge>
                    ) : (
                      reflectionAnnouncement
                    )}
                  </span>
                  {review?.llmSynthesized && <Badge tone="--accent-cyan">AI Narrative</Badge>}
                </div>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">
                  {review?.finalResultLabel ?? selectedGame.resultLabel ?? selectedGame.status} · {selectedGame.moveCount} moves ·{' '}
                  {formatRank(selectedGame.humanSLProfile)}
                  {gameModelText(selectedGame) && (
                    <span className="text-[var(--text-muted)]" title={gameModelTitle(selectedGame)}>
                      {' '}· {gameModelText(selectedGame)}
                    </span>
                  )}{' '}
                  · Updated {formatDate(selectedGame.updatedAt)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canRetry && (
                  <button type="button" className={PRIMARY_BUTTON} disabled={retrying} onClick={handleRetry}>
                    {retrying
                      ? 'Queueing…'
                      : effectiveStatus === 'idle'
                        ? 'Generate Review'
                        : 'Retry Review'}
                  </button>
                )}
                {!canRetry &&
                  (reviewResponse?.reflectionSyncStatus === 'pending_refresh' ||
                    reviewResponse?.reflectionSyncStatus === 'failed') && (
                    <button
                      type="button"
                      className={SECONDARY_BUTTON}
                      disabled={retrying}
                      onClick={handleRetry}
                    >
                      {retrying ? 'Updating…' : 'Update with Post-Game Chat'}
                    </button>
                  )}
                {(effectiveStatus === 'pending' || effectiveStatus === 'running') && (
                  <button
                    type="button"
                    className={SECONDARY_BUTTON}
                    onClick={() => setReviewTick((t) => t + 1)}
                  >
                    Check Status
                  </button>
                )}
                <button
                  type="button"
                  className={SECONDARY_BUTTON}
                  onClick={() => onOpenGame(selectedGame.gameId, true)}
                >
                  Open Board Review →
                </button>
              </div>
            </div>

            {reviewResponse?.staleReason && (
              <p className="mt-3 rounded-xl border border-[var(--border-glass)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--accent-amber)]">
                Review note: {reviewResponse.staleReason}
              </p>
            )}
            {reviewResponse?.job?.error && (
              <p className="mt-3 rounded-xl border border-[var(--border-glass)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--accent-rose)]">
                Last job error: {reviewResponse.job.error}
              </p>
            )}
            {reviewError && (
              <p className="mt-3 rounded-xl border border-[var(--border-glass)] bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--accent-rose)]">
                {reviewError}
              </p>
            )}
            {actionStatus && (
              <p className="mt-3 rounded-xl border border-[var(--border-strong)] bg-[var(--accent-azure-soft)] px-3 py-2 text-sm text-[var(--text-primary)]">
                {actionStatus}
              </p>
            )}
            {loadingReview && (
              <p className="mt-3 text-sm text-[var(--text-secondary)]">Loading game review details…</p>
            )}

            {!loadingReview && !review && (
              <div className={`${ELEVATED_CARD} mt-4`}>
                <p className="text-sm text-[var(--text-secondary)]">
                  {selectedGame.phase !== 'finished'
                    ? 'This match is still in progress. Post-game intelligence is generated once the match finishes.'
                    : effectiveStatus === 'pending' || effectiveStatus === 'running'
                      ? 'Post-game review is currently running in the background. Use Check Status in a moment.'
                      : 'No completed review artifact is available for this game yet. Use Retry Review to generate it.'}
                </p>
              </div>
            )}

            {review && (
              <div className="mt-4 grid min-w-0 gap-4">
                <div className={ELEVATED_CARD}>
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    {themeMode === 'xianxia' ? 'Mentor Chronicle' : 'Mentor Summary'}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-primary)]">
                    {review.mentorSummary}
                  </p>
                </div>

                {review.postGameDiscussion &&
                  review.postGameDiscussion.playerReflections.length > 0 && (
                    <div className={ELEVATED_CARD}>
                      <h3 className="text-sm font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Post-Game Reflections
                      </h3>
                      <div className="mt-2 grid gap-2.5">
                        {review.postGameDiscussion.playerReflections.map((refl) => (
                          <div
                            key={refl.askTurnId}
                            className="rounded-lg border border-[var(--border-glass)] bg-[var(--bg-surface)] px-3 py-2.5"
                          >
                            <p className="text-sm leading-relaxed text-[var(--text-primary)]">
                              “{refl.playerMessage}”
                            </p>
                            {refl.aiReplyExcerpt && (
                              <p className="mt-1.5 border-l-2 border-[var(--border-strong)] pl-2.5 text-xs italic text-[var(--text-secondary)]">
                                {refl.aiReplyExcerpt}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className={ELEVATED_CARD}>
                    <div className="text-xs text-[var(--text-muted)]">Unassisted Turns</div>
                    <div className="mt-1 text-xl font-bold text-[var(--accent-emerald)]">
                      {review.recommendationMetrics.unassistedTurns}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Avg loss: {formatLoss(review.recommendationMetrics.avgScoreLossUnassisted)}
                    </div>
                  </div>
                  <div className={ELEVATED_CARD}>
                    <div className="text-xs text-[var(--text-muted)]">Assisted Turns</div>
                    <div className="mt-1 text-xl font-bold text-[var(--accent-cyan)]">
                      {review.recommendationMetrics.assistedTurns}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Avg loss: {formatLoss(review.recommendationMetrics.avgScoreLossAssisted)}
                    </div>
                  </div>
                  <div className={ELEVATED_CARD}>
                    <div className="text-xs text-[var(--text-muted)]">Independent Sound Turns</div>
                    <div className="mt-1 text-xl font-bold text-[var(--text-primary)]">
                      {review.recommendationMetrics.independentSoundTurns}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Evaluated: {review.recommendationMetrics.evaluatedTurns} / {review.recommendationMetrics.totalTurns}
                    </div>
                  </div>
                  <div className={ELEVATED_CARD}>
                    <div className="text-xs text-[var(--text-muted)]">Recommendations Followed</div>
                    <div className="mt-1 text-xl font-bold text-[var(--text-primary)]">
                      {review.recommendationMetrics.explicitAcceptedTurns}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Unknown rec state: {review.recommendationMetrics.unknownTurns}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {review && review.conceptObservations.length > 0 && (
          <section className={SURFACE_PANEL}>
            <h3 className="text-base font-semibold">Concept Observations</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {review.conceptObservations.map((obs) => (
                <div key={obs.conceptId} className={ELEVATED_CARD}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{conceptLabel(obs.conceptId, themeMode)}</span>
                    <Badge tone="--accent-azure">
                      {obs.soundCount}/{obs.observations} sound
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                    Unassisted: {obs.unassistedSoundCount}/{obs.unassistedObservations} · Assisted:{' '}
                    {obs.assistedSoundCount}/{obs.assistedObservations} · Slips: {obs.slipCount}
                  </p>
                  {obs.exampleMoveNumbers.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {obs.exampleMoveNumbers.slice(0, 4).map((moveNo) => (
                        <button
                          key={moveNo}
                          type="button"
                          className={`${SECONDARY_BUTTON} px-2.5 text-xs`}
                          onClick={() => onOpenGame(review.gameId, true, moveNo)}
                        >
                          Move #{moveNo}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {review && review.notablePatterns && review.notablePatterns.length > 0 && (
          <section className={SURFACE_PANEL}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold">Shapes &amp; Patterns Spotted</h3>
              <Badge tone="--accent-cyan">{review.notablePatterns.length} detected</Badge>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {review.notablePatterns.map((pat) => (
                <article key={pat.patternId} className={ELEVATED_CARD}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{pat.label}</span>
                      <Badge tone="--accent-cyan">×{pat.count}</Badge>
                    </div>
                    {pat.relatedCodexLessonId && onOpenCodex && (
                      <button
                        type="button"
                        className={`${SECONDARY_BUTTON} px-3 text-xs`}
                        onClick={() =>
                          onOpenCodex({
                            section: 'lessons',
                            lessonId: pat.relatedCodexLessonId,
                            themeMode,
                          })
                        }
                      >
                        Learn in Codex →
                      </button>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {pat.summary}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {pat.moveNumbers.slice(0, 4).map((moveNum, idx) => (
                      <button
                        key={`${pat.patternId}-${moveNum}-${idx}`}
                        type="button"
                        className={`${SECONDARY_BUTTON} px-2.5 text-xs`}
                        onClick={() => onOpenGame(review.gameId, true, moveNum)}
                      >
                        Move #{moveNum} ({pat.coords[idx] ?? ''}) →
                      </button>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {review && review.turningPoints.length > 0 && (
          <section className={SURFACE_PANEL}>
            <h3 className="text-base font-semibold">Key Turning Points</h3>
            <div className="mt-3 grid gap-3">
              {review.turningPoints.map((tp) => {
                const saved = savedTurningPointIds.has(tp.turnId);
                return (
                  <article key={tp.turnId} className={ELEVATED_CARD}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">
                          Move #{tp.moveNumber} · {tp.color} {tp.coord}
                        </span>
                        {tp.moveQuality && (() => {
                          const qm = getMoveQualityBadgeMeta(tp.moveQuality, tp.scoreLoss, review.boardSize);
                          return (
                            <span
                              className={`inline-flex min-h-[26px] items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-snug ${qm.className}`}
                              style={qm.style}
                              title={qm.title}
                              aria-label={qm.title}
                            >
                              {qm.displayLabel}
                            </span>
                          );
                        })()}
                        <Badge tone={tp.assisted === false ? '--accent-emerald' : tp.assisted === true ? '--accent-cyan' : '--text-muted'}>
                          {tp.assisted === false ? 'Unassisted' : tp.assisted === true ? 'Assisted' : 'Unknown Rec'}
                        </Badge>
                        {tp.scoreLoss !== null && <Badge tone="--accent-rose">-{tp.scoreLoss.toFixed(1)} pts</Badge>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={SECONDARY_BUTTON}
                          onClick={() => onOpenGame(review.gameId, true, tp.moveNumber)}
                        >
                          Replay Move →
                        </button>
                        <button
                          type="button"
                          className={SECONDARY_BUTTON}
                          disabled={saved}
                          onClick={() => handleSaveTurningPoint(tp)}
                        >
                          {saved ? 'Saved to Journal' : 'Save to Journal'}
                        </button>
                      </div>
                    </div>
                    <p className="mt-2 text-sm text-[var(--text-secondary)]">{tp.tacticalSummary}</p>
                    {tp.topAlternatives.length > 0 && (
                      <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                        Top engine alternatives:{' '}
                        {tp.topAlternatives
                          .slice(0, 3)
                          .map((alt) => `${alt.gtpCoord} (${alt.scoreLead >= 0 ? '+' : ''}${alt.scoreLead.toFixed(1)})`)
                          .join(' · ')}
                      </p>
                    )}
                    {(tp.concepts.length > 0 || (tp.detectedPatterns && tp.detectedPatterns.length > 0)) && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {tp.detectedPatterns?.map((pid) => (
                          <Badge key={pid} tone="--accent-cyan">
                            {PATTERN_LABELS[pid]}
                          </Badge>
                        ))}
                        {tp.concepts.map((cid) => (
                          <Badge key={cid} tone="--accent-azure">
                            {conceptLabel(cid, themeMode)}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {review && review.strongMoments.length > 0 && (
          <section className={SURFACE_PANEL}>
            <h3 className="text-base font-semibold">Strong Moments</h3>
            <div className="mt-3 grid gap-3">
              {review.strongMoments.map((sm) => (
                <article key={sm.turnId} className={ELEVATED_CARD}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">
                        Move #{sm.moveNumber} · {sm.color} {sm.coord}
                      </span>
                      {sm.moveQuality && (() => {
                        const qm = getMoveQualityBadgeMeta(sm.moveQuality, sm.scoreLoss, review.boardSize);
                        return (
                          <span
                            className={`inline-flex min-h-[26px] items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-snug ${qm.className}`}
                            style={qm.style}
                            title={qm.title}
                            aria-label={qm.title}
                          >
                            {qm.displayLabel}
                          </span>
                        );
                      })()}
                      <Badge tone={sm.assisted === false ? '--accent-emerald' : '--text-muted'}>
                        {sm.assisted === false ? 'Unassisted' : sm.assisted === true ? 'Assisted' : 'Unknown Rec'}
                      </Badge>
                    </div>
                    <button
                      type="button"
                      className={SECONDARY_BUTTON}
                      onClick={() => onOpenGame(review.gameId, true, sm.moveNumber)}
                    >
                      Replay Move →
                    </button>
                  </div>
                  <p className="mt-2 text-sm text-[var(--text-secondary)]">{sm.tacticalSummary}</p>
                  {sm.detectedPatterns && sm.detectedPatterns.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {sm.detectedPatterns.map((pid) => (
                        <Badge key={pid} tone="--accent-cyan">
                          {PATTERN_LABELS[pid]}
                        </Badge>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}

        {reviewResponse && reviewResponse.candidates.length > 0 && (
          <section className={SURFACE_PANEL}>
            <h3 className="text-base font-semibold">Mentor Journal Suggestions</h3>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Promote any candidate below to add it to your confirmed journal.
            </p>
            <div className="mt-3 grid gap-3">
              {reviewResponse.candidates.map((c) => {
                const alreadyPromoted = Boolean(c.promotedEntryId) || promotedCandidateIds.has(c.candidateId);
                return (
                  <article key={c.candidateId} className={ELEVATED_CARD}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">
                          Move #{c.moveNumber} ({c.coord})
                        </span>
                        {c.conceptTags.map((cid) => (
                          <Badge key={cid} tone="--accent-azure">
                            {conceptLabel(cid, themeMode)}
                          </Badge>
                        ))}
                      </div>
                      <button
                        type="button"
                        className={PRIMARY_BUTTON}
                        disabled={alreadyPromoted}
                        onClick={() => handlePromoteCandidate(c)}
                      >
                        {alreadyPromoted ? 'Promoted to Journal' : 'Promote to Journal'}
                      </button>
                    </div>
                    <p className="mt-2 text-sm text-[var(--text-primary)]">{humanizeText(c.suggestedReflection, themeMode)}</p>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">{humanizeText(c.engineEvidence, themeMode)}</p>
                    {c.relevantDialogue && (
                      <blockquote className="mt-2 border-l-2 border-[var(--border-strong)] pl-3 text-xs italic text-[var(--text-muted)]">
                        {c.relevantDialogue}
                      </blockquote>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {reviewResponse?.perceptionDelta && reviewResponse.perceptionDelta.changes.length > 0 && (
          <section className={SURFACE_PANEL}>
            <details className="group">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <span>Technical update log (Perception Delta)</span>
                <Badge tone="--text-muted">{reviewResponse.perceptionDelta.changes.length} updates</Badge>
              </summary>
              <div className="mt-3 grid gap-2">
                {reviewResponse.perceptionDelta.changes.map((ch, idx) => (
                  <div key={`${ch.category}-${ch.scopeKey}-${idx}`} className={`${ELEVATED_CARD} flex flex-wrap items-center justify-between gap-2`}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                        <Badge tone="--accent-cyan">{formatArtifactCategory(ch.category)}</Badge>
                        <span>{formatScopeKey(ch.scopeKey, themeMode)}</span>
                        <span className="text-[var(--text-muted)]">
                          {ch.action} (v{ch.previousVersion ?? 0} → v{ch.newVersion})
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[var(--text-secondary)]">
                        {humanizeText(ch.whyChanged, themeMode)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </details>
          </section>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 2: Comprehension & Progress
// ---------------------------------------------------------------------------

function ProgressTabPanel({
  overview,
  games,
  roster,
  themeMode,
  onSelectGameReview,
  onOpenGame,
  onOpenCodex,
  onJournalEntryCreated,
  onRefreshOverview,
}: {
  readonly overview: IntelligenceOverviewResponse | null;
  readonly games: readonly GameListSummary[];
  readonly roster: PublicRosterSummary | null;
  readonly themeMode: ThemeMode;
  readonly onSelectGameReview: (gameId: string) => void;
  readonly onOpenGame: (gameId: string, review: boolean, moveNumber?: number) => void;
  readonly onOpenCodex?: InsightsViewProps['onOpenCodex'];
  readonly onJournalEntryCreated?: (entry: JournalEntryRecord) => void;
  readonly onRefreshOverview: () => void;
}) {
  const statusMap = useMemo(() => {
    const map = new Map<string, GameReviewStatus>();
    for (const item of overview?.gamesWithReviewStatus ?? []) {
      map.set(item.gameId, item.status);
    }
    return map;
  }, [overview]);

  const finishedGames = useMemo(
    () => games.filter((g) => g.phase === 'finished').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [games],
  );
  const [selectedGameIds, setSelectedGameIds] = useState<readonly string[]>([]);
  const [useAiNarrative, setUseAiNarrative] = useState(false);
  const [progressReview, setProgressReview] = useState<ProgressReviewResponse | null>(null);
  const [loadingProgressReview, setLoadingProgressReview] = useState(false);
  const [progressError, setProgressError] = useState<string | null>(null);

  // Optional reflection exercise state (opt-in, never blocking)
  const exerciseSectionRef = useRef<HTMLElement | null>(null);
  const exerciseRequestSeqRef = useRef(0);
  const [exerciseConcept, setExerciseConcept] = useState<GoConceptId | ''>('');
  const [exerciseKind, setExerciseKind] = useState<ComprehensionExercise['kind']>('explanation');
  const [exercise, setExercise] = useState<PublicComprehensionExercise | null>(null);
  const [exerciseNotice, setExerciseNotice] = useState<string | null>(null);
  const [loadingExercise, setLoadingExercise] = useState(false);
  const [selectedCoord, setSelectedCoord] = useState('');
  const [explanationText, setExplanationText] = useState('');
  const [evaluating, setEvaluating] = useState(false);
  const [evaluation, setEvaluation] = useState<ComprehensionExerciseEvaluation | null>(null);
  const [seenExerciseKeys, setSeenExerciseKeys] = useState<readonly string[]>([]);
  const [savingTakeaway, setSavingTakeaway] = useState(false);
  const [savedTakeaway, setSavedTakeaway] = useState(false);
  const [takeawayError, setTakeawayError] = useState<string | null>(null);

  const conceptMap = useMemo(() => {
    const map = new Map<GoConceptId, IntelligenceOverviewResponse['concepts'][number]>();
    for (const c of overview?.concepts ?? []) {
      map.set(c.conceptId, c);
    }
    return map;
  }, [overview]);

  const exerciseBoard = useMemo(() => {
    if (!exercise) return null;
    const session = GoGameSession.replayFromPrefix(exercise.rules, exercise.moves);
    const board: BoardCellValue[] = session.getSignMap().flat();
    const lastVertex = exercise.moves.at(-1)?.vertex ?? null;
    const lastMove: BoardCoord | null = lastVertex ? { col: lastVertex[0], row: lastVertex[1] } : null;
    const playerTurnColor: 1 | -1 = session.getCurrentTurn() === 'B' ? 1 : -1;
    const highlightCoords: BoardHighlightPoint[] = (exercise.candidateOptions ?? [])
      .map((gtp) => gtpCoordToBoardCoord(gtp, exercise.boardSize))
      .filter((c): c is BoardCoord => c !== null)
      .map((c) => ({ ...c, tier: 'solid' as const }));
    return { board, lastMove, playerTurnColor, highlightCoords };
  }, [exercise]);

  const selectedBoardCoord = useMemo(() => {
    if (!exercise || !selectedCoord.trim()) return null;
    return gtpCoordToBoardCoord(selectedCoord.trim().toUpperCase(), exercise.boardSize);
  }, [exercise, selectedCoord]);

  function toggleGameSelection(gameId: string) {
    setSelectedGameIds((prev) =>
      prev.includes(gameId) ? prev.filter((id) => id !== gameId) : [...prev, gameId],
    );
  }

  async function handleGenerateProgressReview() {
    setLoadingProgressReview(true);
    setProgressError(null);
    try {
      const res = await generateProgressReview({
        gameIds: selectedGameIds.length > 0 ? selectedGameIds : undefined,
        theme: themeMode,
        spoilersEnabled: false,
        useLlm: useAiNarrative,
      });
      setProgressReview(res);
    } catch (err) {
      setProgressError(errorMessage(err, 'Failed to generate progress review.'));
    } finally {
      setLoadingProgressReview(false);
    }
  }

  async function handleGenerateExercise(overrides?: {
    readonly conceptId?: GoConceptId | '';
    readonly kind?: ComprehensionExercise['kind'];
    readonly excludeCurrent?: boolean;
  }) {
    const reqSeq = ++exerciseRequestSeqRef.current;
    setLoadingExercise(true);
    setEvaluating(false);
    setExerciseNotice(null);
    setEvaluation(null);
    setSelectedCoord('');
    setExplanationText('');
    setSavedTakeaway(false);
    setTakeawayError(null);
    const targetConcept = overrides?.conceptId !== undefined ? overrides.conceptId : exerciseConcept;
    const targetKind = overrides?.kind ?? exerciseKind;
    const baseExclude =
      overrides?.excludeCurrent && exercise
        ? [
            ...seenExerciseKeys.filter(
              (k) => k !== `${exercise.sourceGameId}:${exercise.sourceMoveNumber}`,
            ),
            `${exercise.sourceGameId}:${exercise.sourceMoveNumber}`,
          ].slice(-40)
        : seenExerciseKeys;
    try {
      const res = await generateComprehensionExercise({
        conceptId: targetConcept || undefined,
        kind: targetKind,
        excludeKeys: baseExclude.length > 0 ? baseExclude : undefined,
        theme: themeMode,
      });
      if (reqSeq !== exerciseRequestSeqRef.current) return;
      if (!res.exercise) {
        setExercise(null);
        setExerciseNotice('No suitable position was found yet. Try another prompt type or concept.');
      } else {
        setExercise(res.exercise);
        const generatedKey = `${res.exercise.sourceGameId}:${res.exercise.sourceMoveNumber}`;
        setSeenExerciseKeys(
          [...baseExclude.filter((k) => k !== generatedKey), generatedKey].slice(-40),
        );
      }
    } catch (err) {
      if (reqSeq !== exerciseRequestSeqRef.current) return;
      setExerciseNotice(errorMessage(err, 'Unable to generate reflection exercise.'));
    } finally {
      if (reqSeq === exerciseRequestSeqRef.current) {
        setLoadingExercise(false);
      }
    }
  }

  function handlePracticeConcept(conceptId: GoConceptId) {
    if (loadingExercise || evaluating) return;
    setExerciseConcept(conceptId);
    exerciseSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    void handleGenerateExercise({ conceptId });
  }

  async function handleEvaluateExercise() {
    if (!exercise || !explanationText.trim()) return;
    const reqSeq = ++exerciseRequestSeqRef.current;
    const targetExerciseId = exercise.exerciseId;
    setEvaluating(true);
    setExerciseNotice(null);
    try {
      const res = await evaluateComprehensionExercise({
        exerciseId: targetExerciseId,
        selectedCoord: selectedCoord.trim() ? selectedCoord.trim().toUpperCase() : null,
        explanationText: explanationText.trim(),
      });
      if (reqSeq !== exerciseRequestSeqRef.current) return;
      setEvaluation(res);
      if (res.awardedEvidenceType) {
        onRefreshOverview();
      }
    } catch (err) {
      if (reqSeq !== exerciseRequestSeqRef.current) return;
      setExerciseNotice(errorMessage(err, 'Failed to evaluate your reflection.'));
    } finally {
      if (reqSeq === exerciseRequestSeqRef.current) {
        setEvaluating(false);
      }
    }
  }

  async function handleSaveTakeaway() {
    if (!exercise || !evaluation) return;
    setSavingTakeaway(true);
    setTakeawayError(null);
    try {
      const isNovel = exercise.sourceGameId.startsWith('novel:');
      const pickNote = selectedCoord.trim()
        ? `Choice ${selectedCoord.trim().toUpperCase()}. `
        : '';
      const playerNote = `[${conceptLabel(exercise.conceptId, themeMode)} · ${formatExerciseKind(exercise.kind)}] ${pickNote}${explanationText.trim()}`;
      const mentorReflection = evaluation.revealedContext
        ? `${evaluation.feedback}\n\n${evaluation.revealedContext}`
        : evaluation.feedback;
      const res = await createJournalEntry({
        ...(isNovel
          ? {}
          : { gameId: exercise.sourceGameId, moveNo: exercise.sourceMoveNumber }),
        conceptTags: [exercise.conceptId],
        playerNote: playerNote.slice(0, 1800),
        mentorReflection: mentorReflection.slice(0, 1800),
        confirmedByPlayer: true,
        theme: themeMode,
        spoilerEligible: false,
      });
      setSavedTakeaway(true);
      onJournalEntryCreated?.(res.entry);
    } catch (err) {
      setTakeawayError(errorMessage(err, 'Failed to save takeaway to My Journal.'));
    } finally {
      setSavingTakeaway(false);
    }
  }

  function resolveMomentGameId(moveNumber: number, coord: string): string | null {
    if (selectedGameIds.length === 1) return selectedGameIds[0] ?? null;
    if (overview?.tendency?.gameIds.length === 1) return overview.tendency.gameIds[0] ?? null;
    if (finishedGames.length === 1) return finishedGames[0]?.gameId ?? null;
    for (const c of overview?.concepts ?? []) {
      const match = c.recentEvidence.find((e) => e.moveNumber === moveNumber && e.coord === coord);
      if (match) return match.gameId;
    }
    return null;
  }

  const tendency = overview?.tendency ?? null;

  return (
    <div className="grid min-w-0 gap-5">
      {/* Player Tendency Summary */}
      <section className={SURFACE_PANEL}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">
              {themeMode === 'xianxia' ? 'Cultivation Tendency & Independent Play' : 'Player Tendency & Independent Play'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Unassisted turns are weighted separately from engine-assisted turns.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="--accent-emerald">Auto-updates after each game</Badge>
            {tendency && <Badge tone="--accent-azure">{pluralize(tendency.gamesAnalyzed, 'game')} analyzed</Badge>}
          </div>
        </div>

        {!tendency ? (
          <p className="mt-3 text-sm text-[var(--text-secondary)]">
            Tendency metrics appear automatically after post-game reviews finish for completed matches.
          </p>
        ) : (
          <div className="mt-4 grid min-w-0 gap-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className={ELEVATED_CARD}>
                <div className="text-xs text-[var(--text-muted)]">Unassisted Turns</div>
                <div className="mt-1 text-xl font-bold text-[var(--accent-emerald)]">{tendency.unassistedTurns}</div>
                <div className="text-xs text-[var(--text-secondary)]">
                  Avg loss: {formatLoss(tendency.avgScoreLossUnassisted)}
                </div>
              </div>
              <div className={ELEVATED_CARD}>
                <div className="text-xs text-[var(--text-muted)]">Assisted Turns</div>
                <div className="mt-1 text-xl font-bold text-[var(--accent-cyan)]">{tendency.assistedTurns}</div>
                <div className="text-xs text-[var(--text-secondary)]">
                  Avg loss: {formatLoss(tendency.avgScoreLossAssisted)}
                </div>
              </div>
              <div className={ELEVATED_CARD}>
                <div className="text-xs text-[var(--text-muted)]">Evaluated Turns</div>
                <div className="mt-1 text-xl font-bold">{tendency.totalEvaluatedTurns}</div>
                <div className="text-xs text-[var(--text-secondary)]">
                  Unknown rec: {tendency.unknownRecTurns}
                </div>
              </div>
              <div className={ELEVATED_CARD}>
                <div className="text-xs text-[var(--text-muted)]">Independent Trend</div>
                <div className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                  {tendency.independentDecisionTrend}
                </div>
              </div>
            </div>

            <div className={ELEVATED_CARD}>
              <p className="text-sm text-[var(--text-primary)]">{tendency.narrativeSummary}</p>
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">{tendency.uncertaintyNote}</p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className={ELEVATED_CARD}>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-amber)]">
                  Recurring Focus Areas
                </h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {tendency.recurringMistakeConcepts.length === 0 ? (
                    <span className="text-xs text-[var(--text-secondary)]">None flagged yet.</span>
                  ) : (
                    tendency.recurringMistakeConcepts.map((cid) => (
                      <Badge key={cid} tone="--accent-amber">
                        {conceptLabel(cid, themeMode)}
                      </Badge>
                    ))
                  )}
                </div>
              </div>
              <div className={ELEVATED_CARD}>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--accent-emerald)]">
                  Emerging Strengths
                </h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {tendency.emergingStrengthConcepts.length === 0 ? (
                    <span className="text-xs text-[var(--text-secondary)]">Building evidence…</span>
                  ) : (
                    tendency.emergingStrengthConcepts.map((cid) => (
                      <Badge key={cid} tone="--accent-emerald">
                        {conceptLabel(cid, themeMode)}
                      </Badge>
                    ))
                  )}
                </div>
              </div>
            </div>

            {tendency.byDifficulty.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold">By Opponent Strength</h3>
                <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {tendency.byDifficulty.map((b) => (
                    <div key={b.humanSLProfile} className={ELEVATED_CARD}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold">{formatRank(b.humanSLProfile)}</span>
                        <Badge tone="--accent-azure">{pluralize(b.gamesCount, 'game')}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-[var(--text-secondary)]">
                        Unassisted: {b.unassistedTurns} ({formatLoss(b.avgScoreLossUnassisted)}) · Assisted:{' '}
                        {b.assistedTurns} · Sound rate: {formatPercent(b.soundRate)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 10-Concept Rubric */}
      <section className={SURFACE_PANEL}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">10-Concept Comprehension Rubric</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Tracks recognition, explanation, discovery, transfer, and contextual mastery across games.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="--accent-emerald">Auto-updates after each game</Badge>
            <span className="text-xs text-[var(--text-muted)]">
              {COMPREHENSION_STAGES.length} qualitative stages · No XP or forced drills
            </span>
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {GO_CONCEPT_RUBRIC.map((rubric) => {
            const data = conceptMap.get(rubric.id);
            const stage = data?.stage ?? 'recognition';
            const coverage = data?.coverage ?? 'sparse';
            const coverageTone =
              coverage === 'solid' ? '--accent-emerald' : coverage === 'emerging' ? '--accent-cyan' : '--text-muted';
            const totalSamples =
              (data?.unassistedSamples ?? 0) +
              (data?.assistedSamples ?? 0) +
              (data?.unknownRecSamples ?? 0);
            const totalReflections =
              (data?.explanationEvidenceCount ?? 0) +
              (data?.transferEvidenceCount ?? 0) +
              (data?.contextualEvidenceCount ?? 0);
            const isUnobserved = !data || (totalSamples === 0 && totalReflections === 0);
            const qualitativeSummary = isUnobserved
              ? 'Not yet observed in reviewed games — try Practice to explore this concept.'
              : data.qualitativeSummary ??
                `Observed across ${data.distinctGameIds.length} ${data.distinctGameIds.length === 1 ? 'game' : 'games'} (${data.unassistedSamples} unassisted, ${data.assistedSamples} assisted samples).`;
            return (
              <article key={rubric.id} className={ELEVATED_CARD}>
                <div className="flex flex-col gap-2 xl:flex-row xl:items-start xl:justify-between">
                  <div className="min-w-0 xl:flex-1">
                    <h3 className="text-sm font-semibold">
                      {themeMode === 'xianxia' ? rubric.label : rubric.classicLabel}
                    </h3>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">{rubric.description}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      className={`${SECONDARY_BUTTON} min-h-[44px] px-3 text-xs`}
                      disabled={loadingExercise || evaluating}
                      onClick={() => handlePracticeConcept(rubric.id)}
                    >
                      Practice →
                    </button>
                    {onOpenCodex && rubric.relatedCodexLessons.length > 0 && (
                      <button
                        type="button"
                        className={`${SECONDARY_BUTTON} min-h-[44px] px-3 text-xs`}
                        onClick={() =>
                          onOpenCodex({
                            section: 'lessons',
                            lessonId: rubric.relatedCodexLessons[0],
                            themeMode,
                          })
                        }
                      >
                        Codex →
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <Badge tone={isUnobserved ? '--text-muted' : '--accent-azure'}>
                    {isUnobserved ? 'Not yet observed' : formatStage(stage)}
                  </Badge>
                  <Badge tone={coverageTone}>Coverage: {coverage}</Badge>
                  {data && <Badge tone="--text-secondary">Confidence: {Math.round(data.confidence * 100)}%</Badge>}
                  {(data?.unassistedDifficulties?.length ?? 0) >= 2 && (
                    <Badge tone="--accent-emerald">Cross-rank unassisted</Badge>
                  )}
                </div>

                <p className="mt-2 text-xs text-[var(--text-primary)]">{qualitativeSummary}</p>

                <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                  Unassisted: {data?.unassistedSamples ?? 0} {data?.unassistedSamples === 1 ? 'sample' : 'samples'} ({formatPercent(data?.unassistedSoundRate)}) ·
                  Assisted: {data?.assistedSamples ?? 0} {data?.assistedSamples === 1 ? 'sample' : 'samples'} ({formatPercent(data?.assistedSoundRate)})
                </p>
                {data?.distinctDifficulties && data.distinctDifficulties.length > 0 && (
                  <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                    Ranks: {data.distinctDifficulties.map((p) => formatRank(p)).join(', ')}
                  </p>
                )}
                {data && (
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                    Explanations: {data.explanationEvidenceCount} · Transfers: {data.transferEvidenceCount}
                    {(data.contextualEvidenceCount ?? 0) > 0
                      ? ` · Contextual: ${data.contextualEvidenceCount}`
                      : ''}{' '}
                    · {humanizeText(data.whyChanged, themeMode)}
                  </p>
                )}
                {onOpenCodex && rubric.relatedCodexLessons.length > 1 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-[var(--text-muted)]">Lessons:</span>
                    {rubric.relatedCodexLessons.map((lessonId) => (
                      <button
                        key={lessonId}
                        type="button"
                        className="min-h-[44px] rounded-full border border-[var(--border-glass)] bg-[var(--bg-surface)] px-3 text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent-azure)] hover:text-[var(--text-primary)]"
                        onClick={() =>
                          onOpenCodex({
                            section: 'lessons',
                            lessonId,
                            themeMode,
                          })
                        }
                      >
                        {formatCodexLessonLabel(lessonId)}
                      </button>
                    ))}
                  </div>
                )}
                {data && data.recentEvidence.length > 0 && (
                  <details className="mt-2 rounded-lg border border-[var(--border-glass)] bg-[var(--bg-surface)] px-2.5 py-1.5">
                    <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold text-[var(--text-primary)]">
                      <span>Evidence &amp; game moves ({data.recentEvidence.length})</span>
                      <span className="text-[var(--text-muted)]">▾</span>
                    </summary>
                    <div className="mt-1.5 grid gap-2 pb-1">
                      {[...data.recentEvidence].reverse().map((ev, evIdx) => {
                        const isNovelEv = ev.gameId.startsWith('novel:');
                        return (
                          <div
                            key={`${ev.gameId}-${ev.moveNumber}-${ev.coord}-${evIdx}`}
                            className="flex flex-col gap-2 rounded-lg border border-[var(--border-glass)] bg-[var(--bg-elevated)] px-2.5 py-2 xl:flex-row xl:items-start xl:justify-between"
                          >
                            <div className="min-w-0 xl:flex-1">
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                                <span>
                                  {isNovelEv
                                    ? 'Novel Study'
                                    : `Move #${ev.moveNumber} · ${ev.coord}`}
                                </span>
                                <Badge
                                  tone={
                                    ev.kind !== 'play'
                                      ? '--accent-cyan'
                                      : ev.assisted === false
                                        ? '--accent-emerald'
                                        : ev.assisted === true
                                          ? '--accent-cyan'
                                          : '--text-muted'
                                  }
                                >
                                  {ev.kind !== 'play'
                                    ? 'Reflection'
                                    : ev.assisted === false
                                      ? 'Unassisted'
                                      : ev.assisted === true
                                        ? 'Assisted'
                                        : 'Unknown'}
                                </Badge>
                                <Badge
                                  tone={
                                    ev.kind !== 'play'
                                      ? ev.sound
                                        ? '--accent-emerald'
                                        : '--accent-cyan'
                                      : ev.evaluated === false
                                        ? '--text-muted'
                                        : ev.sound
                                          ? '--accent-emerald'
                                          : '--accent-amber'
                                  }
                                >
                                  {ev.kind !== 'play'
                                    ? ev.sound
                                      ? 'Sound'
                                      : 'Revisit'
                                    : ev.evaluated === false
                                      ? 'Unevaluated'
                                      : ev.sound
                                        ? 'Sound'
                                        : 'Slip'}
                                </Badge>
                              </div>
                              <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                                {humanizeText(ev.note, themeMode)}
                              </p>
                            </div>
                            {!isNovelEv && (
                              <button
                                type="button"
                                className={`${SECONDARY_BUTTON} min-h-[44px] shrink-0 self-start px-2.5 text-xs`}
                                onClick={() => onOpenGame(ev.gameId, true, ev.moveNumber)}
                              >
                                Replay Move →
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </details>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {/* Optional Longitudinal Progress Review */}
      <section className={SURFACE_PANEL}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">Optional Longitudinal Progress Review</h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Filter a specific subset of games or toggle AI narrative for an on-demand multi-game coaching synthesis. Tendency &amp; Comprehension above already update automatically across all finished games.
            </p>
          </div>
          <Badge tone="--accent-cyan">On demand</Badge>
        </div>

        {finishedGames.length > 0 && (
          <div className="mt-3 grid max-h-80 gap-2 overflow-y-auto">
            {finishedGames.map((g) => {
              const st = statusMap.get(g.gameId) ?? g.reviewStatus ?? 'idle';
              const meta = reviewStatusMeta(st);
              return (
                <div
                  key={g.gameId}
                  className="flex flex-col gap-2 rounded-xl border border-[var(--border-glass)] bg-[var(--bg-elevated)] px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <label className="flex min-h-[44px] w-full cursor-pointer items-center gap-2.5 rounded-lg px-1 text-xs focus-within:ring-2 focus-within:ring-[var(--accent-azure)] sm:w-auto sm:min-w-0 sm:flex-1">
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={selectedGameIds.includes(g.gameId)}
                      onChange={() => toggleGameSelection(g.gameId)}
                    />
                    <span
                      aria-hidden="true"
                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border text-xs font-bold transition ${
                        selectedGameIds.includes(g.gameId)
                          ? 'border-[var(--accent-azure)] bg-[var(--accent-azure)] text-[var(--accent-azure-ink)]'
                          : 'border-[var(--border-strong)] bg-[var(--bg-surface-strong)] text-transparent'
                      }`}
                    >
                      ✓
                    </span>
                    <span className="min-w-0">
                      <span className="block font-medium text-[var(--text-primary)]">{gameLabel(g, roster)}</span>
                      <span className="block text-[11px] text-[var(--text-muted)]">
                        {formatDate(g.updatedAt)}
                      </span>
                    </span>
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5 pl-7 sm:shrink-0 sm:pl-0">
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                    <button
                      type="button"
                      className={`${SECONDARY_BUTTON} px-2.5 text-xs`}
                      onClick={() => onSelectGameReview(g.gameId)}
                    >
                      Review
                    </button>
                    <button
                      type="button"
                      className={`${SECONDARY_BUTTON} px-2.5 text-xs`}
                      onClick={() => onOpenGame(g.gameId, true)}
                    >
                      Open →
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg px-1 text-sm text-[var(--text-secondary)] focus-within:ring-2 focus-within:ring-[var(--accent-azure)]">
            <input
              type="checkbox"
              className="sr-only"
              checked={useAiNarrative}
              onChange={(e) => setUseAiNarrative(e.target.checked)}
            />
            <span
              aria-hidden="true"
              className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border text-xs font-bold transition ${
                useAiNarrative
                  ? 'border-[var(--accent-azure)] bg-[var(--accent-azure)] text-[var(--accent-azure-ink)]'
                  : 'border-[var(--border-strong)] bg-[var(--bg-surface-strong)] text-transparent'
              }`}
            >
              ✓
            </span>
            <span>Use AI narrative (uses enabled provider)</span>
          </label>
          <button
            type="button"
            className={PRIMARY_BUTTON}
            disabled={loadingProgressReview || finishedGames.length === 0}
            onClick={handleGenerateProgressReview}
          >
            {loadingProgressReview ? 'Synthesizing…' : 'Generate Progress Review'}
          </button>
        </div>

        {progressError && <p className="mt-3 text-sm text-[var(--accent-rose)]">{progressError}</p>}

        {progressReview && (
          <div className="mt-4 grid gap-3">
            <div className={ELEVATED_CARD}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="--accent-azure">{pluralize(progressReview.gamesCovered, 'game')} covered</Badge>
                <Badge tone="--accent-emerald">{progressReview.unassistedTurns} unassisted</Badge>
                <Badge tone="--accent-cyan">{progressReview.assistedTurns} assisted</Badge>
                <Badge tone="--text-muted">
                  Source: {formatRetrievalTier(progressReview.retrievalStats.tierUsed)} · ~{progressReview.retrievalStats.estimatedTokens} tok ·{' '}
                  {progressReview.retrievalStats.latencyMs} ms
                </Badge>
                {progressReview.llmSynthesized && <Badge tone="--accent-cyan">AI Narrative</Badge>}
              </div>
              <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed">{progressReview.summary}</p>
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">{progressReview.uncertaintyNote}</p>
            </div>

            {progressReview.representativeMoments.length > 0 && (
              <div className="grid gap-2">
                <h3 className="text-sm font-semibold">Representative Moments</h3>
                {progressReview.representativeMoments.map((m) => {
                  const targetGameId = resolveMomentGameId(m.moveNumber, m.coord);
                  return (
                    <div key={m.turnId} className={`${ELEVATED_CARD} flex flex-wrap items-center justify-between gap-2`}>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold">
                          Move #{m.moveNumber} · {m.color} {m.coord}
                          {m.scoreLoss !== null ? ` (-${m.scoreLoss.toFixed(1)} pts)` : ''}
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{m.tacticalSummary}</p>
                      </div>
                      {targetGameId && (
                        <button
                          type="button"
                          className={SECONDARY_BUTTON}
                          onClick={() => onOpenGame(targetGameId, true, m.moveNumber)}
                        >
                          Replay Move →
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Optional Reflection Exercise */}
      <section ref={exerciseSectionRef} className={SURFACE_PANEL}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">Optional Reflection Exercise</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              On-demand only (never automatic or forced): pull one real position, transformed board, or novel principle puzzle anytime you want to practice explaining why a move works.
            </p>
          </div>
          <Badge tone="--accent-cyan">On demand</Badge>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,13rem)_auto] sm:items-end">
          <label className="block text-xs font-medium text-[var(--text-secondary)]">
            Concept (optional)
            <select
              className={`${FIELD_INPUT} mt-1 min-h-[44px]`}
              value={exerciseConcept}
              onChange={(e) => setExerciseConcept(e.target.value as GoConceptId | '')}
            >
              <option value="">Any concept</option>
              {GO_CONCEPT_RUBRIC.map((c) => (
                <option key={c.id} value={c.id}>
                  {themeMode === 'xianxia' ? c.label : c.classicLabel}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-medium text-[var(--text-secondary)]">
            Prompt Type
            <select
              className={`${FIELD_INPUT} mt-1 min-h-[44px]`}
              value={exerciseKind}
              onChange={(e) => setExerciseKind(e.target.value as ComprehensionExercise['kind'])}
            >
              <option value="explanation">Explanation</option>
              <option value="discovery">Discovery</option>
              <option value="transfer">Transfer</option>
              <option value="contextual_mastery">Contextual Mastery</option>
              <option value="recognition">Recognition</option>
            </select>
          </label>

          <button
            type="button"
            className={`${PRIMARY_BUTTON} min-h-[44px]`}
            disabled={loadingExercise}
            onClick={() => void handleGenerateExercise()}
          >
            {loadingExercise ? 'Preparing…' : 'Generate Optional Reflection Exercise'}
          </button>
        </div>

        {exerciseNotice && <p className="mt-3 text-sm text-[var(--text-secondary)]">{exerciseNotice}</p>}

        {exercise && exerciseBoard && (
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start">
            <div className="flex flex-col items-center gap-2">
              <div className="relative aspect-square w-full max-w-[24rem] overflow-hidden rounded-2xl border border-[var(--border-glass)] [container-type:size]">
                <ClarityBoard2D
                  size={exercise.boardSize}
                  board={exerciseBoard.board}
                  lastMove={exerciseBoard.lastMove}
                  ghostCoord={selectedBoardCoord}
                  playerTurnColor={exerciseBoard.playerTurnColor}
                  highlightCoords={exerciseBoard.highlightCoords}
                  interactive={!evaluation}
                  onSelectCoord={(coord) => setSelectedCoord(boardCoordToGtp(coord, exercise.boardSize))}
                />
              </div>
              <span className="text-xs text-[var(--text-muted)]">
                Click a board intersection or select a candidate option below.
              </span>
            </div>

            <div className={`${ELEVATED_CARD} grid gap-3`}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="--accent-azure">{conceptLabel(exercise.conceptId, themeMode)}</Badge>
                <Badge tone="--accent-cyan">{formatExerciseKind(exercise.kind)}</Badge>
                <Badge tone="--text-secondary">
                  {exercise.origin === 'synthetic_corpus'
                    ? 'Novel Study Board'
                    : exercise.origin === 'transformed_game'
                      ? 'Rotated / Mirrored Board'
                      : 'From Your Game'}
                </Badge>
                {exercise.predictionBeforeReveal && (
                  <Badge tone="--accent-amber">Prediction Before Reveal</Badge>
                )}
                {(evaluation || (!exercise.predictionBeforeReveal && (!exercise.origin || exercise.origin === 'real_game'))) && (
                  <Badge tone="--text-muted">Source Move #{exercise.sourceMoveNumber}</Badge>
                )}
              </div>

              <p className="text-sm font-medium text-[var(--text-primary)]">{exercise.prompt}</p>
              <p className="text-xs text-[var(--text-secondary)]">{exercise.explanationPrompt}</p>
              {exercise.novelVariationNote && (
                <p className="text-xs italic text-[var(--text-muted)]">{exercise.novelVariationNote}</p>
              )}

              {exercise.candidateOptions && exercise.candidateOptions.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-[var(--text-secondary)]">Candidate Intersections</div>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {exercise.candidateOptions.map((opt) => {
                      const active = selectedCoord.trim().toUpperCase() === opt.toUpperCase();
                      return (
                        <button
                          key={opt}
                          type="button"
                          aria-pressed={active}
                          disabled={evaluating || Boolean(evaluation)}
                          className={`${active ? PRIMARY_BUTTON : SECONDARY_BUTTON} min-h-[44px]`}
                          onClick={() => setSelectedCoord(opt)}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-[8rem] flex-1 text-xs font-medium text-[var(--text-secondary)]">
                  Selected Coordinate (optional)
                  <input
                    type="text"
                    className={`${FIELD_INPUT} mt-1 min-h-[44px]`}
                    value={selectedCoord}
                    disabled={evaluating || Boolean(evaluation)}
                    placeholder="e.g. D4"
                    onChange={(e) => setSelectedCoord(e.target.value)}
                  />
                </label>
                {selectedCoord && (
                  <button
                    type="button"
                    disabled={evaluating || Boolean(evaluation)}
                    className={`${SECONDARY_BUTTON} min-h-[44px]`}
                    onClick={() => setSelectedCoord('')}
                  >
                    Clear
                  </button>
                )}
              </div>

              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Your Explanation
                <textarea
                  className={`${TEXTAREA_INPUT} mt-1`}
                  value={explanationText}
                  disabled={evaluating || Boolean(evaluation)}
                  placeholder="Describe what matters in this position (liberties, shape, direction, sente, comparing alternatives, or what you are unsure about)..."
                  onChange={(e) => setExplanationText(e.target.value)}
                />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={`${PRIMARY_BUTTON} min-h-[44px]`}
                  disabled={evaluating || Boolean(evaluation) || !explanationText.trim()}
                  onClick={handleEvaluateExercise}
                >
                  {evaluating ? 'Checking…' : evaluation ? 'Evaluated ✓' : 'Check Understanding'}
                </button>
                <button
                  type="button"
                  className={`${SECONDARY_BUTTON} min-h-[44px]`}
                  disabled={loadingExercise || evaluating}
                  onClick={() => void handleGenerateExercise({ excludeCurrent: true })}
                >
                  Another Position
                </button>
              </div>

              {evaluation && (() => {
                const qualityBadge = formatQualityBand(evaluation.moveQualityBand, evaluation.soundChoice);
                return (
                  <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-strong)] p-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={qualityBadge.tone}>{qualityBadge.label}</Badge>
                      <Badge tone="--accent-cyan">
                        Alignment: {Math.round(evaluation.conceptualAlignment * 100)}%
                      </Badge>
                      {evaluation.awardedEvidenceType && (
                        <Badge tone="--accent-emerald">
                          Recorded: {formatExerciseKind(evaluation.awardedEvidenceType)}
                        </Badge>
                      )}
                      {evaluation.comparedAlternatives && (
                        <Badge tone="--accent-azure">Compared Alternatives</Badge>
                      )}
                      {evaluation.uncertaintyAcknowledged && (
                        <Badge tone="--text-secondary">Honest uncertainty noted</Badge>
                      )}
                    </div>
                    <p className="mt-2 text-sm text-[var(--text-primary)]">{evaluation.feedback}</p>
                    {evaluation.revealedContext && (
                      <p className="mt-2 rounded-lg border border-[var(--border-glass)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                        {evaluation.revealedContext}
                      </p>
                    )}
                    {evaluation.expectedSoundCoords && evaluation.expectedSoundCoords.length > 0 && (
                      <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                        Strong sound option(s): {evaluation.expectedSoundCoords.join(', ')}
                      </p>
                    )}
                    {evaluation.playableCoords && evaluation.playableCoords.length > 0 && (
                      <p className="mt-1 text-xs text-[var(--text-secondary)]">
                        Playable alternative(s): {evaluation.playableCoords.join(', ')}
                      </p>
                    )}
                    {evaluation.factualErrors.length > 0 && (
                      <ul className="mt-2 list-disc pl-5 text-xs text-[var(--accent-rose)]">
                        {evaluation.factualErrors.map((errText, idx) => (
                          <li key={idx}>{errText}</li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className={`${SECONDARY_BUTTON} min-h-[44px] text-xs`}
                        disabled={savingTakeaway || savedTakeaway}
                        onClick={() => void handleSaveTakeaway()}
                      >
                        {savedTakeaway
                          ? 'Saved to My Journal ✓'
                          : savingTakeaway
                            ? 'Saving…'
                            : 'Save Takeaway to My Journal'}
                      </button>
                      {!exercise.sourceGameId.startsWith('novel:') && (
                        <button
                          type="button"
                          className={`${SECONDARY_BUTTON} min-h-[44px] text-xs`}
                          onClick={() =>
                            onOpenGame(exercise.sourceGameId, true, exercise.sourceMoveNumber)
                          }
                        >
                          Replay in Match →
                        </button>
                      )}
                      {takeawayError && (
                        <span className="text-xs text-[var(--accent-rose)]">{takeawayError}</span>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 3: Persona Memories
// ---------------------------------------------------------------------------

function formatMemoryKind(kind: PersonaMemoryItem['kind']): string {
  switch (kind) {
    case 'turning_point':
      return 'Turning Point';
    case 'banter_callback':
      return 'Banter Callback';
    case 'question':
      return 'Question';
    case 'milestone':
      return 'Milestone';
  }
}

function formatFallbackPersonaLabel(personaId: string): string {
  if (/^proc(?:edural)?[-_]/i.test(personaId)) {
    return 'Procedural Opponent';
  }
  return (
    personaId
      .replace(/^(mentor|opponent)[-_]+/i, '')
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ') || 'Study Partner'
  );
}

function MemoriesTabPanel({
  roster,
  themeMode,
  games,
  onOpenGame,
}: {
  readonly roster: PublicRosterSummary | null;
  readonly themeMode: ThemeMode;
  readonly games: readonly GameListSummary[];
  readonly onOpenGame: (gameId: string, review: boolean, moveNumber?: number) => void;
}) {
  const allPersonas = useMemo(() => {
    if (!roster) return [];
    return [...roster.mentors, ...roster.opponents];
  }, [roster]);

  const playedStatsByPersona = useMemo(() => {
    const map = new Map<
      string,
      { count: number; themeCount: number; latestAt: string }
    >();
    for (const g of games) {
      if (g.phase !== 'finished' || g.opponentMode === 'human_local') continue;
      const prev = map.get(g.personaId);
      const latestAt = !prev || g.updatedAt > prev.latestAt ? g.updatedAt : prev.latestAt;
      map.set(g.personaId, {
        count: (prev?.count ?? 0) + 1,
        themeCount: (prev?.themeCount ?? 0) + (g.theme === themeMode ? 1 : 0),
        latestAt,
      });
    }
    return map;
  }, [games, themeMode]);

  const extraPersonas = useMemo(() => {
    const known = new Set(allPersonas.map((p) => p.id));
    const extras: Array<{ readonly id: string; readonly name: string; readonly title: string }> = [];
    for (const personaId of playedStatsByPersona.keys()) {
      if (known.has(personaId)) continue;
      known.add(personaId);
      extras.push({
        id: personaId,
        name: formatFallbackPersonaLabel(personaId),
        title: 'Procedural Opponent',
      });
    }
    return extras;
  }, [allPersonas, playedStatsByPersona]);

  const allSelectableIds = useMemo(
    () => new Set([...allPersonas.map((p) => p.id), ...extraPersonas.map((p) => p.id)]),
    [allPersonas, extraPersonas],
  );

  const playedPersonaOptions = useMemo(() => {
    const byId = new Map<string, { readonly id: string; readonly name: string; readonly title: string }>();
    for (const p of allPersonas) byId.set(p.id, p);
    for (const p of extraPersonas) byId.set(p.id, p);
    return Array.from(playedStatsByPersona.entries())
      .map(([id, stats]) => ({
        persona: byId.get(id) ?? { id, name: formatFallbackPersonaLabel(id), title: 'Partner' },
        stats,
      }))
      .sort(
        (a, b) =>
          b.stats.themeCount - a.stats.themeCount ||
          b.stats.latestAt.localeCompare(a.stats.latestAt),
      );
  }, [allPersonas, extraPersonas, playedStatsByPersona]);

  const playedIdSet = useMemo(
    () => new Set(playedPersonaOptions.map((item) => item.persona.id)),
    [playedPersonaOptions],
  );

  const selectionSeqRef = useRef(0);
  const [selectedPersonaId, setSelectedPersonaId] = useState<string>('');
  const [memoriesResp, setMemoriesResp] = useState<PersonaMemoriesResponse | null>(null);
  const [memoryFilter, setMemoryFilter] = useState<'all' | 'active' | 'suppressed'>('all');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  useEffect(() => {
    if (allSelectableIds.size === 0) return;
    setSelectedPersonaId((prev) => {
      if (prev && allSelectableIds.has(prev)) return prev;
      return playedPersonaOptions[0]?.persona.id ?? allPersonas[0]?.id ?? extraPersonas[0]?.id ?? '';
    });
  }, [allSelectableIds, playedPersonaOptions, allPersonas, extraPersonas]);

  useEffect(() => {
    if (!selectedPersonaId) return;
    const reqSeq = ++selectionSeqRef.current;
    const controller = new AbortController();
    setMemoriesResp(null);
    setLoading(true);
    setBusy(false);
    setError(null);
    setEditingId(null);
    setMemoryFilter('all');
    fetchPersonaMemories(
      { personaId: selectedPersonaId, theme: themeMode, spoilersEnabled: false },
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted && reqSeq === selectionSeqRef.current) {
          setMemoriesResp(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && reqSeq === selectionSeqRef.current) {
          setMemoriesResp(null);
          setError(errorMessage(err, 'Unable to load persona memories.'));
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [selectedPersonaId, themeMode]);

  async function mutateMemory(req: Parameters<typeof updatePersonaMemory>[1]) {
    if (!selectedPersonaId || busy) return;
    const reqSeq = selectionSeqRef.current;
    const targetPersonaId = selectedPersonaId;
    const targetTheme = themeMode;
    setBusy(true);
    setError(null);
    try {
      const updated = await updatePersonaMemory(targetPersonaId, {
        theme: targetTheme,
        spoilersEnabled: false,
        ...req,
      });
      if (reqSeq !== selectionSeqRef.current) return;
      setMemoriesResp(updated);
      setEditingId(null);
    } catch (err) {
      if (reqSeq !== selectionSeqRef.current) return;
      setError(errorMessage(err, 'Failed to update persona memories.'));
    } finally {
      if (reqSeq === selectionSeqRef.current) {
        setBusy(false);
      }
    }
  }

  function startEdit(m: PersonaMemoryItem) {
    setEditingId(m.memoryId);
    setEditText(m.summary);
  }

  const payload = memoriesResp?.payload ?? null;
  const isDisabled = payload?.disabled ?? false;
  const suppressedMemoriesCount = useMemo(
    () => (payload?.memories ?? []).filter((m) => m.suppressed).length,
    [payload],
  );
  useEffect(() => {
    if (memoryFilter === 'suppressed' && suppressedMemoriesCount === 0) {
      setMemoryFilter('all');
    }
  }, [memoryFilter, suppressedMemoriesCount]);
  const filteredMemories = useMemo(() => {
    const items = payload?.memories ?? [];
    if (memoryFilter === 'active') return items.filter((m) => !m.suppressed);
    if (memoryFilter === 'suppressed') return items.filter((m) => m.suppressed);
    return items;
  }, [payload, memoryFilter]);
  const selectedPersonaName =
    allPersonas.find((p) => p.id === selectedPersonaId)?.name ??
    extraPersonas.find((p) => p.id === selectedPersonaId)?.name ??
    formatFallbackPersonaLabel(selectedPersonaId);
  const remainingMentors = (roster?.mentors ?? []).filter((p) => !playedIdSet.has(p.id));
  const remainingOpponents = (roster?.opponents ?? []).filter((p) => !playedIdSet.has(p.id));
  const remainingExtras = extraPersonas.filter((p) => !playedIdSet.has(p.id));

  if (allPersonas.length === 0 && extraPersonas.length === 0) {
    return (
      <section className={SURFACE_PANEL}>
        <p className="text-sm text-[var(--text-secondary)]">No roster personas loaded yet.</p>
      </section>
    );
  }

  return (
    <div className="grid min-w-0 gap-4">
      <section className={SURFACE_PANEL}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="min-w-[14rem] flex-1 text-xs font-medium text-[var(--text-secondary)]">
            {themeMode === 'xianxia' ? 'Fellow Daoist' : 'Study Mentor / Opponent'}
            <select
              className={`${FIELD_INPUT} mt-1`}
              value={selectedPersonaId}
              onChange={(e) => setSelectedPersonaId(e.target.value)}
            >
              {playedPersonaOptions.length > 0 && (
                <optgroup label="Played Together">
                  {playedPersonaOptions.map(({ persona, stats }) => (
                    <option key={persona.id} value={persona.id}>
                      {persona.name} —{' '}
                      {stats.themeCount === 0
                        ? `${pluralize(stats.count, 'game')} (${themeMode === 'classic' ? 'Xianxia' : 'Classic'})`
                        : stats.themeCount < stats.count
                          ? `${stats.themeCount} ${themeMode === 'classic' ? 'Classic' : 'Xianxia'} / ${stats.count} total`
                          : pluralize(stats.count, 'game')}
                    </option>
                  ))}
                </optgroup>
              )}
              {remainingMentors.length > 0 && (
                <optgroup label="Mentors">
                  {remainingMentors.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {remainingOpponents.length > 0 && (
                <optgroup label="Opponents">
                  {remainingOpponents.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {remainingExtras.length > 0 && (
                <optgroup label="Other / Procedural Opponents">
                  {remainingExtras.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>

          <button
            type="button"
            className={isDisabled ? PRIMARY_BUTTON : SECONDARY_BUTTON}
            disabled={busy || loading}
            onClick={() => mutateMemory({ disabled: !isDisabled })}
          >
            {isDisabled ? 'Enable Memories for This Persona' : 'Disable Memories for This Persona'}
          </button>
        </div>

        {error && <p className="mt-3 text-sm text-[var(--accent-rose)]">{error}</p>}
        {loading && <p className="mt-3 text-sm text-[var(--text-secondary)]">Loading memories…</p>}

        {!loading && payload && (
          <div className="mt-4 grid gap-3">
            {isDisabled && (
              <div className={ELEVATED_CARD}>
                <Badge tone="--accent-amber">Memories Disabled</Badge>
                <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                  Memories are currently disabled for {selectedPersonaName} and will not be surfaced in new matches.
                </p>
              </div>
            )}
            {payload.relationshipSummary && (
              <div className={ELEVATED_CARD}>
                <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Shared History Summary
                </div>
                <p className="mt-1 text-sm text-[var(--text-primary)]">{payload.relationshipSummary}</p>
              </div>
            )}
          </div>
        )}

        {!loading && (!payload || payload.memories.length === 0) && (
          <p className="mt-4 text-sm text-[var(--text-secondary)]">
            No {themeMode === 'classic' ? 'Classic' : 'Xianxia'} (spoiler-safe) memories saved with {selectedPersonaName} yet. Memories are kept strictly separate between Xianxia, Classic, and Spoiler Mode (OFF by default). Finish a match in this mode with post-game review ready to build shared memories.
          </p>
        )}
      </section>

      {!loading && payload && payload.memories.length > 0 && (
        <section className={SURFACE_PANEL}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">Saved Memories ({payload.memories.length})</h3>
            {suppressedMemoriesCount > 0 && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter saved memories">
                {(
                  [
                    ['all', `All (${payload.memories.length})`],
                    ['active', `Active (${payload.memories.length - suppressedMemoriesCount})`],
                    ['suppressed', `Suppressed (${suppressedMemoriesCount})`],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={memoryFilter === value}
                    className={`${memoryFilter === value ? PRIMARY_BUTTON : SECONDARY_BUTTON} min-h-[44px] px-3 text-xs`}
                    onClick={() => setMemoryFilter(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="mt-3 grid gap-3">
            {filteredMemories.map((m) => {
              const isEditing = editingId === m.memoryId;
              const gameExists = games.some((g) => g.gameId === m.sourceGameId);
              return (
                <article key={m.memoryId} className={ELEVATED_CARD}>
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={m.factVsFiction === 'grounded_event' ? '--accent-emerald' : '--accent-cyan'}>
                        {m.factVsFiction === 'grounded_event' ? 'Grounded Event' : 'Playful Callback'}
                      </Badge>
                      <Badge tone="--text-secondary">{formatMemoryKind(m.kind)}</Badge>
                      {m.suppressed && <Badge tone="--accent-amber">Suppressed</Badge>}
                      {m.editedByPlayer && <Badge tone="--accent-azure">Edited</Badge>}
                    </div>
                    <span className="text-xs text-[var(--text-muted)]">{formatDate(m.createdAt)}</span>
                  </div>

                  {isEditing ? (
                    <div className="mt-3 grid gap-2">
                      <textarea
                        className={TEXTAREA_INPUT}
                        aria-label="Edit memory summary"
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={PRIMARY_BUTTON}
                          disabled={busy || !editText.trim()}
                          onClick={() => mutateMemory({ editMemory: { memoryId: m.memoryId, summary: editText.trim() } })}
                        >
                          Save
                        </button>
                        <button type="button" className={SECONDARY_BUTTON} onClick={() => setEditingId(null)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="mt-2 text-sm text-[var(--text-primary)]">{m.summary}</p>
                      {m.playerQuote && (
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">Player: “{m.playerQuote}”</p>
                      )}
                      {m.personaQuote && (
                        <p className="mt-1 text-xs italic text-[var(--text-muted)]">
                          {selectedPersonaName}: “{m.personaQuote}”
                        </p>
                      )}
                    </>
                  )}

                  {!isEditing && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={() => startEdit(m)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className={SECONDARY_BUTTON}
                        disabled={busy}
                        onClick={() =>
                          mutateMemory(m.suppressed ? { restoreMemoryId: m.memoryId } : { suppressMemoryId: m.memoryId })
                        }
                      >
                        {m.suppressed ? 'Restore' : 'Suppress'}
                      </button>
                      <button
                        type="button"
                        className={DANGER_BUTTON}
                        disabled={busy}
                        onClick={() => mutateMemory({ deleteMemoryId: m.memoryId })}
                      >
                        Delete
                      </button>
                      {gameExists && (
                        <button
                          type="button"
                          className={SECONDARY_BUTTON}
                          onClick={() => onOpenGame(m.sourceGameId, true, m.moveNumber ?? undefined)}
                        >
                          {m.moveNumber ? `Replay Move #${m.moveNumber} →` : 'Open Game →'}
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 4: My Journal
// ---------------------------------------------------------------------------

function JournalTabPanel({
  entries,
  candidates,
  games,
  roster,
  themeMode,
  autoOpenComposerTick,
  onAutoOpenComposerConsumed,
  onOpenGame,
  onEntriesChange,
  onPromoteCandidate,
  onDismissCandidate,
}: {
  readonly entries: readonly JournalEntryRecord[];
  readonly candidates: readonly JournalCandidateItem[];
  readonly games: readonly GameListSummary[];
  readonly roster: PublicRosterSummary | null;
  readonly themeMode: ThemeMode;
  readonly autoOpenComposerTick?: number;
  readonly onAutoOpenComposerConsumed?: () => void;
  readonly onOpenGame: (gameId: string, review: boolean, moveNumber?: number) => void;
  readonly onEntriesChange: (updater: (prev: readonly JournalEntryRecord[]) => readonly JournalEntryRecord[]) => void;
  readonly onPromoteCandidate: (cand: JournalCandidateItem, noteOverride?: string) => Promise<void>;
  readonly onDismissCandidate: (gameId: string, candidateId: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<'all' | 'confirmed' | 'suggestions'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [conceptFilter, setConceptFilter] = useState<GoConceptId | ''>('');
  const [showAllDrafts, setShowAllDrafts] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);

  useEffect(() => {
    if (autoOpenComposerTick && autoOpenComposerTick > 0) {
      setShowAddForm(true);
      onAutoOpenComposerConsumed?.();
    }
  }, [autoOpenComposerTick, onAutoOpenComposerConsumed]);
  const [newGameId, setNewGameId] = useState('');
  const [newMoveNo, setNewMoveNo] = useState('');
  const [newConceptTags, setNewConceptTags] = useState<readonly GoConceptId[]>([]);
  const [newPlayerNote, setNewPlayerNote] = useState('');
  const [savingNew, setSavingNew] = useState(false);

  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editNote, setEditNote] = useState('');
  const [editConceptTags, setEditConceptTags] = useState<readonly string[]>([]);
  const [editingCandidateId, setEditingCandidateId] = useState<string | null>(null);
  const [candidateNoteDraft, setCandidateNoteDraft] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const hasSearchOrConceptFilter = Boolean(normalizedQuery || conceptFilter);

  const visibleEntries = useMemo(() => {
    const safe = entries.filter((e) => !e.spoilerEligible);
    const byTab =
      filter === 'confirmed'
        ? safe.filter((e) => e.confirmedByPlayer)
        : filter === 'suggestions'
          ? safe.filter((e) => !e.confirmedByPlayer)
          : safe;
    return byTab.filter((entry) => {
      if (conceptFilter && !entry.conceptTags.includes(conceptFilter)) return false;
      if (!normalizedQuery) return true;
      const entryGame = entry.gameId ? games.find((g) => g.gameId === entry.gameId) ?? null : null;
      const haystack = [
        entry.playerNote,
        entry.mentorReflection ?? '',
        humanizeText(entry.mentorReflection ?? '', themeMode),
        entry.relevantDialogue ?? '',
        entry.moveNo !== null ? `move ${entry.moveNo} #${entry.moveNo}` : '',
        entryGame ? gameLabel(entryGame, roster) : '',
        ...entry.conceptTags.map((cid) => conceptLabel(cid, themeMode)),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [entries, filter, conceptFilter, normalizedQuery, games, roster, themeMode]);

  const visibleCandidates = useMemo(() => {
    if (filter === 'confirmed') return [];
    return candidates
      .filter((c) => !c.promotedEntryId && !c.dismissed)
      .filter((c) => {
        if (conceptFilter && !c.conceptTags.includes(conceptFilter)) return false;
        if (!normalizedQuery) return true;
        const sourceGame = games.find((g) => g.gameId === c.gameId) ?? null;
        const haystack = [
          c.suggestedReflection,
          humanizeText(c.suggestedReflection, themeMode),
          c.engineEvidence,
          humanizeText(c.engineEvidence, themeMode),
          c.relevantDialogue,
          c.coord,
          `move ${c.moveNumber} #${c.moveNumber}`,
          sourceGame ? gameLabel(sourceGame, roster) : '',
          ...c.conceptTags.map((cid) => conceptLabel(cid, themeMode)),
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(normalizedQuery);
      });
  }, [candidates, filter, conceptFilter, normalizedQuery, games, roster, themeMode]);

  const displayedCandidates = useMemo(() => {
    if (showAllDrafts || hasSearchOrConceptFilter || visibleCandidates.length <= 6) {
      return visibleCandidates;
    }
    return visibleCandidates.slice(0, 6);
  }, [visibleCandidates, showAllDrafts, hasSearchOrConceptFilter]);

  const confirmedCount = useMemo(() => entries.filter((e) => !e.spoilerEligible && e.confirmedByPlayer).length, [entries]);
  const unconfirmedEntriesCount = useMemo(
    () => entries.filter((e) => !e.spoilerEligible && !e.confirmedByPlayer).length,
    [entries],
  );
  const activeCandidatesCount = useMemo(
    () => candidates.filter((c) => !c.promotedEntryId && !c.dismissed).length,
    [candidates],
  );
  const suggestionCount = unconfirmedEntriesCount + activeCandidatesCount;

  function resolveCandidateGame(gameId: string): GameListSummary | null {
    return games.find((g) => g.gameId === gameId) ?? null;
  }

  async function handleSaveCandidate(cand: JournalCandidateItem, noteOverride?: string) {
    setBusyId(cand.candidateId);
    setError(null);
    try {
      await onPromoteCandidate(cand, noteOverride);
      setEditingCandidateId(null);
    } catch (err) {
      setError(errorMessage(err, 'Failed to save journal draft.'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDismissCandidateClick(cand: JournalCandidateItem) {
    setBusyId(cand.candidateId);
    setError(null);
    try {
      await onDismissCandidate(cand.gameId, cand.candidateId);
    } catch (err) {
      setError(errorMessage(err, 'Failed to dismiss journal draft.'));
    } finally {
      setBusyId(null);
    }
  }

  function toggleNewConcept(cid: GoConceptId) {
    setNewConceptTags((prev) => (prev.includes(cid) ? prev.filter((id) => id !== cid) : [...prev, cid]));
  }

  async function handleCreateEntry() {
    if (!newPlayerNote.trim() || savingNew) return;
    setSavingNew(true);
    setError(null);
    const parsedMove = newMoveNo.trim() ? Number.parseInt(newMoveNo.trim(), 10) : null;
    try {
      const res = await createJournalEntry({
        gameId: newGameId || null,
        moveNo: parsedMove && Number.isFinite(parsedMove) && parsedMove > 0 ? parsedMove : null,
        conceptTags: newConceptTags,
        playerNote: newPlayerNote.trim(),
        confirmedByPlayer: true,
        theme: themeMode,
        spoilerEligible: false,
      });
      onEntriesChange((prev) => [res.entry, ...prev]);
      setNewGameId('');
      setNewMoveNo('');
      setNewConceptTags([]);
      setNewPlayerNote('');
      setShowAddForm(false);
    } catch (err) {
      setError(errorMessage(err, 'Failed to create journal entry.'));
    } finally {
      setSavingNew(false);
    }
  }

  async function handleConfirmEntry(entryId: string) {
    setBusyId(entryId);
    setError(null);
    try {
      const res = await updateJournalEntry(entryId, { confirmedByPlayer: true });
      onEntriesChange((prev) =>
        prev.map((e) =>
          e.entryId === entryId
            ? e.playerNoteProjected
              ? { ...e, confirmedByPlayer: res.entry.confirmedByPlayer, updatedAt: res.entry.updatedAt }
              : res.entry
            : e,
        ),
      );
    } catch (err) {
      setError(errorMessage(err, 'Failed to confirm journal entry.'));
    } finally {
      setBusyId(null);
    }
  }

  function toggleEditConcept(cid: string) {
    setEditConceptTags((prev) => (prev.includes(cid) ? prev.filter((id) => id !== cid) : [...prev, cid]));
  }

  async function handleSaveEdit(entryId: string) {
    if (!editNote.trim()) return;
    setBusyId(entryId);
    setError(null);
    try {
      const res = await updateJournalEntry(entryId, {
        playerNote: editNote.trim(),
        conceptTags: editConceptTags,
      });
      onEntriesChange((prev) => prev.map((e) => (e.entryId === entryId ? res.entry : e)));
      setEditingEntryId(null);
    } catch (err) {
      setError(errorMessage(err, 'Failed to update journal entry.'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteEntry(entryId: string) {
    setBusyId(entryId);
    setError(null);
    try {
      await deleteJournalEntry(entryId);
      onEntriesChange((prev) => prev.filter((e) => e.entryId !== entryId));
    } catch (err) {
      setError(errorMessage(err, 'Failed to delete journal entry.'));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="grid min-w-0 gap-4">
      <section className={SURFACE_PANEL}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter journal entries">
            <button
              type="button"
              aria-pressed={filter === 'all'}
              className={filter === 'all' ? PRIMARY_BUTTON : SECONDARY_BUTTON}
              onClick={() => setFilter('all')}
            >
              All ({confirmedCount + suggestionCount})
            </button>
            <button
              type="button"
              aria-pressed={filter === 'confirmed'}
              className={filter === 'confirmed' ? PRIMARY_BUTTON : SECONDARY_BUTTON}
              onClick={() => setFilter('confirmed')}
            >
              Confirmed ({confirmedCount})
            </button>
            <button
              type="button"
              aria-pressed={filter === 'suggestions'}
              className={filter === 'suggestions' ? PRIMARY_BUTTON : SECONDARY_BUTTON}
              onClick={() => setFilter('suggestions')}
            >
              Suggestions ({suggestionCount})
            </button>
          </div>

          <button
            type="button"
            aria-expanded={showAddForm}
            className={PRIMARY_BUTTON}
            onClick={() => setShowAddForm((open) => !open)}
          >
            {showAddForm ? 'Close Form' : 'Add Journal Entry'}
          </button>
        </div>

        <div className="mt-3 grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_auto] sm:items-center">
          <input
            type="search"
            aria-label="Search journal notes and drafts"
            className={FIELD_INPUT}
            value={searchQuery}
            placeholder="Search notes, drafts, moves, or quotes…"
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <select
            aria-label="Filter journal by concept"
            className={FIELD_INPUT}
            value={conceptFilter}
            onChange={(e) => setConceptFilter(e.target.value as GoConceptId | '')}
          >
            <option value="">All concepts</option>
            {GO_CONCEPT_RUBRIC.map((c) => (
              <option key={c.id} value={c.id}>
                {themeMode === 'xianxia' ? c.label : c.classicLabel}
              </option>
            ))}
          </select>
          {hasSearchOrConceptFilter && (
            <button
              type="button"
              className={`${SECONDARY_BUTTON} min-h-[44px]`}
              onClick={() => {
                setSearchQuery('');
                setConceptFilter('');
              }}
            >
              Clear
            </button>
          )}
        </div>

        {error && <p className="mt-3 text-sm text-[var(--accent-rose)]">{error}</p>}

        {showAddForm && (
          <div className={`${ELEVATED_CARD} mt-4 grid gap-3`}>
            <h3 className="text-sm font-semibold">New Study Journal Entry</h3>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Game (optional)
                <select
                  className={`${FIELD_INPUT} mt-1`}
                  value={newGameId}
                  onChange={(e) => setNewGameId(e.target.value)}
                >
                  <option value="">No specific game</option>
                  {games.map((g) => (
                    <option key={g.gameId} value={g.gameId}>
                      {gameLabel(g, roster)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Move # (optional)
                <input
                  type="number"
                  min={1}
                  className={`${FIELD_INPUT} mt-1`}
                  value={newMoveNo}
                  placeholder="e.g. 24"
                  onChange={(e) => setNewMoveNo(e.target.value)}
                />
              </label>
            </div>

            <div>
              <div className="text-xs font-medium text-[var(--text-secondary)]">Concept Tags</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {GO_CONCEPT_RUBRIC.map((c) => {
                  const active = newConceptTags.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={active}
                      className={`${active ? PRIMARY_BUTTON : SECONDARY_BUTTON} px-3 text-xs`}
                      onClick={() => toggleNewConcept(c.id)}
                    >
                      {themeMode === 'xianxia' ? c.label : c.classicLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Reflection Note
              <textarea
                className={`${TEXTAREA_INPUT} mt-1`}
                value={newPlayerNote}
                placeholder="Write what you noticed, a rule of thumb to remember, or a question for next time..."
                onChange={(e) => setNewPlayerNote(e.target.value)}
              />
            </label>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={PRIMARY_BUTTON}
                disabled={savingNew || !newPlayerNote.trim()}
                onClick={handleCreateEntry}
              >
                {savingNew ? 'Saving…' : 'Save Journal Entry'}
              </button>
              <button type="button" className={SECONDARY_BUTTON} onClick={() => setShowAddForm(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      {visibleEntries.length === 0 && visibleCandidates.length === 0 ? (
        <section className={SURFACE_PANEL}>
          <p className="text-sm text-[var(--text-secondary)]">
            {hasSearchOrConceptFilter
              ? 'No journal entries or drafts match your current search/filter.'
              : 'No journal entries in this view yet. Add a note above or wait for completed post-game reviews to generate agent drafts.'}
          </p>
          {hasSearchOrConceptFilter && (
            <button
              type="button"
              className={`${SECONDARY_BUTTON} mt-3 min-h-[44px]`}
              onClick={() => {
                setSearchQuery('');
                setConceptFilter('');
              }}
            >
              Clear Filters
            </button>
          )}
        </section>
      ) : null}

      {visibleEntries.length > 0 && (
        <section className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <h2 className="text-base font-semibold">Your Saved Entries</h2>
            <Badge tone="--accent-emerald">{pluralize(visibleEntries.length, 'entry', 'entries')}</Badge>
          </div>
          {visibleEntries.map((entry) => {
            const isEditing = editingEntryId === entry.entryId;
            const isBusy = busyId === entry.entryId;
            const entryGame = entry.gameId ? games.find((g) => g.gameId === entry.gameId) ?? null : null;
            const gameExists = Boolean(entryGame);
            const cleanSnapshot = formatBoardSnapshotSummary(entry.boardSnapshot);
            return (
              <article key={entry.entryId} className={SURFACE_PANEL}>
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={entry.confirmedByPlayer ? '--accent-emerald' : '--accent-amber'}>
                      {entry.confirmedByPlayer ? 'Confirmed' : 'Suggestion'}
                    </Badge>
                    {entry.moveNo !== null && <Badge tone="--accent-cyan">Move #{entry.moveNo}</Badge>}
                    {entryGame && (
                      <Badge tone="--text-secondary">
                        {entryGame.boardSize}×{entryGame.boardSize} · {resolvePersonaName(roster, entryGame.personaId)}
                        {gameModelText(entryGame) ? ` · ${gameModelText(entryGame)}` : ''}
                      </Badge>
                    )}
                    {entry.conceptTags.map((cid) => (
                      <Badge key={cid} tone="--accent-azure">
                        {conceptLabel(cid, themeMode)}
                      </Badge>
                    ))}
                  </div>
                  <span className="text-xs text-[var(--text-muted)]">{formatDate(entry.createdAt)}</span>
                </div>

                {cleanSnapshot && (
                  <p className="mt-2 text-xs text-[var(--text-muted)]">{cleanSnapshot}</p>
                )}

                {isEditing ? (
                  <div className="mt-3 grid gap-2.5">
                    <div>
                      <div className="text-xs font-medium text-[var(--text-secondary)]">Concept Tags</div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {GO_CONCEPT_RUBRIC.map((c) => {
                          const active = editConceptTags.includes(c.id);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              aria-pressed={active}
                              className={`${active ? PRIMARY_BUTTON : SECONDARY_BUTTON} min-h-[44px] px-3 text-xs`}
                              onClick={() => toggleEditConcept(c.id)}
                            >
                              {themeMode === 'xianxia' ? c.label : c.classicLabel}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <textarea
                      className={TEXTAREA_INPUT}
                      aria-label="Edit journal reflection note"
                      value={editNote}
                      onChange={(e) => setEditNote(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={PRIMARY_BUTTON}
                        disabled={isBusy || !editNote.trim()}
                        onClick={() => handleSaveEdit(entry.entryId)}
                      >
                        Save
                      </button>
                      <button type="button" className={SECONDARY_BUTTON} onClick={() => setEditingEntryId(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[var(--text-primary)]">{entry.playerNote}</p>
                )}

                {entry.mentorReflection && (
                  <p className="mt-2 whitespace-pre-line text-xs text-[var(--text-secondary)]">
                    <strong>Engine / Mentor Note:</strong> {humanizeText(entry.mentorReflection, themeMode)}
                  </p>
                )}
                {entry.relevantDialogue && (
                  <blockquote className="mt-2 border-l-2 border-[var(--border-strong)] pl-3 text-xs italic text-[var(--text-muted)]">
                    {entry.relevantDialogue}
                  </blockquote>
                )}

                {!isEditing && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {!entry.confirmedByPlayer && (
                      <button
                        type="button"
                        className={PRIMARY_BUTTON}
                        disabled={isBusy}
                        onClick={() => handleConfirmEntry(entry.entryId)}
                      >
                        Confirm / Promote
                      </button>
                    )}
                    {entry.playerNoteProjected ? (
                      <span className="inline-flex min-h-[44px] items-center text-xs text-[var(--text-muted)]">
                        Switch to Xianxia Prose to edit original wording
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={SECONDARY_BUTTON}
                        disabled={isBusy}
                        onClick={() => {
                          setEditingEntryId(entry.entryId);
                          setEditNote(entry.playerNote);
                          setEditConceptTags(entry.conceptTags);
                        }}
                      >
                        Edit
                      </button>
                    )}
                    <button
                      type="button"
                      className={DANGER_BUTTON}
                      disabled={isBusy}
                      onClick={() => handleDeleteEntry(entry.entryId)}
                    >
                      Delete
                    </button>
                    {gameExists && entry.gameId && (
                      <button
                        type="button"
                        className={SECONDARY_BUTTON}
                        onClick={() => onOpenGame(entry.gameId!, true, entry.moveNo ?? undefined)}
                      >
                        Replay on Board →
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </section>
      )}

      {visibleCandidates.length > 0 && (
        <section className={SURFACE_PANEL}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold">Agent Drafts from Your Completed Games</h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Automatically extracted key turning points and strong moves ready to save to your confirmed journal (or edit first).
              </p>
            </div>
            <Badge tone="--accent-cyan">{pluralize(visibleCandidates.length, 'draft')}</Badge>
          </div>

          <div className="mt-3 grid gap-3">
            {displayedCandidates.map((c) => {
              const isBusy = busyId === c.candidateId;
              const isEditing = editingCandidateId === c.candidateId;
              const sourceGame = resolveCandidateGame(c.gameId);
              return (
                <article key={c.candidateId} className={ELEVATED_CARD}>
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="--accent-cyan">Agent Draft</Badge>
                      <Badge tone="--accent-azure">
                        Move #{c.moveNumber} ({c.coord})
                      </Badge>
                      {c.conceptTags.map((cid) => (
                        <Badge key={cid} tone="--text-secondary">
                          {conceptLabel(cid, themeMode)}
                        </Badge>
                      ))}
                    </div>
                    {sourceGame && (
                      <span className="text-xs text-[var(--text-muted)]" title={gameModelTitle(sourceGame)}>
                        {sourceGame.boardSize}×{sourceGame.boardSize} · {resolvePersonaName(roster, sourceGame.personaId)}
                        {gameModelText(sourceGame) ? ` · ${gameModelText(sourceGame)}` : ''}
                      </span>
                    )}
                  </div>

                  {isEditing ? (
                    <div className="mt-3 grid gap-2">
                      <textarea
                        className={TEXTAREA_INPUT}
                        aria-label="Edit draft reflection"
                        value={candidateNoteDraft}
                        onChange={(e) => setCandidateNoteDraft(e.target.value)}
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={PRIMARY_BUTTON}
                          disabled={isBusy || !candidateNoteDraft.trim()}
                          onClick={() => handleSaveCandidate(c, candidateNoteDraft.trim())}
                        >
                          {isBusy ? 'Saving…' : 'Save Edited Draft'}
                        </button>
                        <button
                          type="button"
                          className={SECONDARY_BUTTON}
                          disabled={isBusy}
                          onClick={() => setEditingCandidateId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 text-sm leading-relaxed text-[var(--text-primary)]">{humanizeText(c.suggestedReflection, themeMode)}</p>
                  )}

                  {c.engineEvidence && (
                    <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                      <strong>Engine evidence:</strong> {humanizeText(c.engineEvidence, themeMode)}
                    </p>
                  )}
                  {c.relevantDialogue && (
                    <blockquote className="mt-2 border-l-2 border-[var(--border-strong)] pl-3 text-xs italic text-[var(--text-muted)]">
                      {c.relevantDialogue}
                    </blockquote>
                  )}

                  {!isEditing && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={PRIMARY_BUTTON}
                        disabled={isBusy}
                        onClick={() => handleSaveCandidate(c)}
                      >
                        {isBusy ? 'Saving…' : 'Save to Journal'}
                      </button>
                      <button
                        type="button"
                        className={SECONDARY_BUTTON}
                        disabled={isBusy}
                        onClick={() => {
                          setEditingCandidateId(c.candidateId);
                          setCandidateNoteDraft(c.suggestedReflection);
                        }}
                      >
                        Edit &amp; Save
                      </button>
                      {sourceGame && (
                        <button
                          type="button"
                          className={SECONDARY_BUTTON}
                          onClick={() => onOpenGame(c.gameId, true, c.moveNumber)}
                        >
                          Replay Move #{c.moveNumber} →
                        </button>
                      )}
                      <button
                        type="button"
                        className={DANGER_BUTTON}
                        disabled={isBusy}
                        onClick={() => handleDismissCandidateClick(c)}
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
          {!hasSearchOrConceptFilter && visibleCandidates.length > 6 && (
            <div className="mt-3 flex justify-center">
              <button
                type="button"
                aria-expanded={showAllDrafts}
                className={`${SECONDARY_BUTTON} min-h-[44px]`}
                onClick={() => setShowAllDrafts((prev) => !prev)}
              >
                {showAllDrafts ? 'Show fewer drafts' : `Show all ${visibleCandidates.length} drafts`}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main InsightsView Component
// ---------------------------------------------------------------------------

export function InsightsView(props: InsightsViewProps) {
  const {
    appearance,
    onAppearanceChange,
    themeMode,
    onThemeModeChange,
    initialTab,
    initialGameId,
    onBack,
    onOpenGame,
    onOpenCodex,
  } = props;

  // D8 (Spoiler Mode toggle) strictly OFF by default; zero spoiler text displayed here.
  const [spoilersEnabled] = useState(false);
  const [activeTab, setActiveTab] = useState<InsightsTab>(initialTab ?? (initialGameId ? 'reviews' : 'home'));
  const [latestReviewResponse, setLatestReviewResponse] = useState<GameReviewStatusResponse | null>(null);
  const [loadingLatestReview, setLoadingLatestReview] = useState(false);
  const [autoOpenComposerTick, setAutoOpenComposerTick] = useState(0);
  const [overview, setOverview] = useState<IntelligenceOverviewResponse | null>(null);
  const [games, setGames] = useState<readonly GameListSummary[]>([]);
  const [roster, setRoster] = useState<PublicRosterSummary | null>(null);
  const [journalEntries, setJournalEntries] = useState<readonly JournalEntryRecord[]>([]);
  const [journalCandidates, setJournalCandidates] = useState<readonly JournalCandidateItem[]>([]);
  const [focusedGameId, setFocusedGameId] = useState<string | undefined>(initialGameId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (initialGameId) setFocusedGameId(initialGameId);
  }, [initialGameId]);

  const refreshAll = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      fetchIntelligenceOverview({ signal: controller.signal }),
      fetchGames({ signal: controller.signal }),
      fetchRoster({ theme: themeMode, spoilersEnabled, signal: controller.signal }),
      fetchJournalEntries({ theme: themeMode, spoilersEnabled }, { signal: controller.signal }),
    ])
      .then(([ov, g, r, j]) => {
        if (controller.signal.aborted) return;
        setOverview(ov);
        setGames(g);
        setRoster(r);
        setJournalEntries(j.entries);
        setJournalCandidates(j.candidates ?? []);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(err, 'Failed to load insights data.'));
        setLoading(false);
      });
    return () => controller.abort();
  }, [themeMode, spoilersEnabled, refreshTick]);

  const latestFinishedGame = useMemo(() => {
    const finished = games.filter((g) => g.phase === 'finished');
    if (finished.length === 0) return null;
    return [...finished].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    )[0]!;
  }, [games]);

  const latestReviewOverviewStatus = useMemo(
    () =>
      latestFinishedGame
        ? overview?.gamesWithReviewStatus.find((g) => g.gameId === latestFinishedGame.gameId)?.status ?? null
        : null,
    [overview, latestFinishedGame],
  );

  useEffect(() => {
    if (!overview?.storageSupported || !latestFinishedGame) {
      setLatestReviewResponse(null);
      return;
    }
    const controller = new AbortController();
    setLoadingLatestReview(true);
    fetchGameReviewStatus(
      latestFinishedGame.gameId,
      { theme: themeMode, spoilersEnabled },
      { signal: controller.signal },
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setLatestReviewResponse(res);
        setLoadingLatestReview(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLatestReviewResponse(null);
        setLoadingLatestReview(false);
      });
    return () => controller.abort();
  }, [overview?.storageSupported, latestFinishedGame?.gameId, latestReviewOverviewStatus, themeMode, spoilersEnabled, refreshTick]);

  useEffect(() => {
    if (
      latestReviewResponse?.status !== 'pending' &&
      latestReviewResponse?.status !== 'running'
    ) {
      return;
    }
    const timer = setTimeout(() => {
      setRefreshTick((t) => t + 1);
    }, 3500);
    return () => clearTimeout(timer);
  }, [latestReviewResponse?.status]);

  const handlePromoteJournalCandidate = useCallback(
    async (cand: JournalCandidateItem, noteOverride?: string) => {
      const sourceGame = games.find((g) => g.gameId === cand.gameId) ?? null;
      const readableSnapshot = sourceGame
        ? `${sourceGame.boardSize}×${sourceGame.boardSize} vs ${resolvePersonaName(roster, sourceGame.personaId)} · Move #${cand.moveNumber} (${cand.coord})`
        : formatBoardSnapshotSummary(cand.boardSnapshot);
      const res = await createJournalEntry({
        gameId: cand.gameId,
        moveNo: cand.moveNumber,
        candidateId: cand.candidateId,
        conceptTags: cand.conceptTags,
        boardSnapshot: readableSnapshot,
        relevantDialogue: cand.relevantDialogue,
        playerNote: noteOverride ?? cand.suggestedReflection,
        mentorReflection: cand.engineEvidence,
        confirmedByPlayer: true,
        theme: themeMode,
        spoilerEligible: false,
      });
      setJournalEntries((prev) => [res.entry, ...prev]);
      setJournalCandidates((prev) => prev.filter((item) => item.candidateId !== cand.candidateId));
    },
    [games, roster, themeMode],
  );

  const handleDismissJournalCandidate = useCallback(async (gameId: string, candidateId: string) => {
    await dismissJournalCandidate(gameId, candidateId);
    setJournalCandidates((prev) => prev.filter((item) => item.candidateId !== candidateId));
  }, []);

  const isXianxia = themeMode === 'xianxia';
  const backLabel = isXianxia ? '← Back to Sanctuary' : '← Back to Study Hall';
  const pageTitle = isXianxia ? 'Chronicle & Comprehension Journal' : 'Study Insights & Journal';
  const pageSubtitle = isXianxia
    ? 'Post-match reflection, cultivation concepts, fellow Daoist memories, and your personal chronicle.'
    : 'Post-game analysis, concept comprehension, study partner memories, and personal notes.';

  const navigateToTab = useCallback((tab: InsightsTab, focusTabButton = false) => {
    setActiveTab(tab);
    if (focusTabButton) {
      requestAnimationFrame(() => {
        document.getElementById(`insights-tab-${tab}`)?.focus();
      });
    }
  }, []);

  const tabs: readonly { readonly id: InsightsTab; readonly label: string }[] = [
    { id: 'home', label: isXianxia ? 'Your Path' : 'At a Glance' },
    { id: 'reviews', label: 'Game Reviews' },
    { id: 'progress', label: 'Comprehension & Progress' },
    { id: 'memories', label: isXianxia ? 'Fellow Daoists' : 'Study Partners' },
    { id: 'journal', label: 'My Journal' },
  ];

  return (
    <main
      data-appearance={appearance}
      className="min-h-dvh w-full min-w-0 overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)] [overflow-wrap:anywhere]"
    >
      <header className="sticky top-0 z-10 border-b border-[var(--border-glass)] bg-[var(--bg-header-solid)] px-3 pb-2.5 pt-[max(1.75rem,calc(env(safe-area-inset-top)+0.75rem))] sm:px-6">
        <div className="mx-auto flex w-full max-w-6xl min-w-0 items-center justify-between gap-2">
          <button
            type="button"
            aria-label={backLabel}
            className={`${SECONDARY_BUTTON} shrink-0 whitespace-nowrap px-3 text-xs sm:px-3.5 sm:text-sm`}
            onClick={onBack}
          >
            <span className="sm:hidden">← Back</span>
            <span className="hidden sm:inline">{backLabel}</span>
          </button>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              aria-label={appearance === 'azure-dark' ? 'Switch to Azure Light' : 'Switch to Azure Dark'}
              className={`${SECONDARY_BUTTON} shrink-0 whitespace-nowrap px-2.5 text-xs sm:px-3.5 sm:text-sm`}
              onClick={() => onAppearanceChange(appearance === 'azure-dark' ? 'azure-light' : 'azure-dark')}
            >
              <span className="sm:hidden">{appearance === 'azure-dark' ? 'Light' : 'Dark'}</span>
              <span className="hidden sm:inline">{appearance === 'azure-dark' ? 'Azure Light' : 'Azure Dark'}</span>
            </button>
            <button
              type="button"
              aria-label={themeMode === 'xianxia' ? 'Switch to Classic Prose' : 'Switch to Xianxia Prose'}
              className={`${SECONDARY_BUTTON} shrink-0 whitespace-nowrap px-2.5 text-xs sm:px-3.5 sm:text-sm`}
              onClick={() => onThemeModeChange(themeMode === 'xianxia' ? 'classic' : 'xianxia')}
            >
              <span className="sm:hidden">{themeMode === 'xianxia' ? 'Classic' : 'Xianxia'}</span>
              <span className="hidden sm:inline">{themeMode === 'xianxia' ? 'Classic Prose' : 'Xianxia Prose'}</span>
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-6xl min-w-0 gap-5 px-3 py-4 sm:px-6 sm:py-6">
        <div className="min-w-0">
          <h1 className="text-lg font-bold tracking-tight sm:text-xl">{pageTitle}</h1>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{pageSubtitle}</p>
        </div>
        {loading && !overview && (
          <section className={SURFACE_PANEL}>
            <p className="text-sm text-[var(--text-secondary)]">Loading study insights and journal records…</p>
          </section>
        )}

        {error && !overview && (
          <section className={SURFACE_PANEL}>
            <h2 className="text-base font-semibold text-[var(--accent-rose)]">Unable to Load Insights</h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">{error}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={PRIMARY_BUTTON} onClick={refreshAll}>
                Retry
              </button>
              <button type="button" className={SECONDARY_BUTTON} onClick={onBack}>
                {backLabel}
              </button>
            </div>
          </section>
        )}

        {overview && !overview.storageSupported && (
          <section className={SURFACE_PANEL}>
            <Badge tone="--accent-amber">SQLite Storage Required</Badge>
            <h2 className="mt-2 text-lg font-semibold">Post-Game Intelligence Unavailable</h2>
            <p className="mt-1.5 max-w-2xl text-sm text-[var(--text-secondary)]">
              Post-game intelligence, comprehension tracking, persona memories, and the study journal require SQLite storage (
              <code className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-xs">DAO_OF_GO_STORAGE=sqlite</code>
              ).
            </p>
            <div className="mt-4">
              <button type="button" className={PRIMARY_BUTTON} onClick={onBack}>
                {backLabel}
              </button>
            </div>
          </section>
        )}

        {overview && overview.storageSupported && (
          <>
            <nav aria-label="Insights sections">
              <div
                role="tablist"
                aria-label={pageTitle}
                className="flex flex-wrap gap-2 rounded-2xl border border-[var(--border-glass)] bg-[var(--bg-surface)] p-2"
              >
                {tabs.map((tab, tabIdx) => {
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      id={`insights-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      tabIndex={selected ? 0 : -1}
                      aria-selected={selected}
                      aria-controls={`insights-panel-${tab.id}`}
                      className={selected ? PRIMARY_BUTTON : SECONDARY_BUTTON}
                      onClick={() => navigateToTab(tab.id)}
                      onKeyDown={(e) => {
                        let nextIdx: number | null = null;
                        if (e.key === 'ArrowRight') nextIdx = (tabIdx + 1) % tabs.length;
                        else if (e.key === 'ArrowLeft') nextIdx = (tabIdx - 1 + tabs.length) % tabs.length;
                        else if (e.key === 'Home') nextIdx = 0;
                        else if (e.key === 'End') nextIdx = tabs.length - 1;
                        if (nextIdx !== null) {
                          e.preventDefault();
                          navigateToTab(tabs[nextIdx]!.id, true);
                        }
                      }}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </nav>

            <div
              id={`insights-panel-${activeTab}`}
              role="tabpanel"
              aria-labelledby={`insights-tab-${activeTab}`}
              className="min-w-0"
            >
              {activeTab === 'home' && (
                <ChronicleHomePanel
                  overview={overview}
                  games={games}
                  roster={roster}
                  themeMode={themeMode}
                  latestGame={latestFinishedGame}
                  latestReviewResponse={latestReviewResponse}
                  loadingLatestReview={loadingLatestReview}
                  journalEntries={journalEntries}
                  journalCandidates={journalCandidates}
                  onNavigateTab={(tab) => navigateToTab(tab, true)}
                  onOpenAddJournalNote={() => {
                    setAutoOpenComposerTick((n) => n + 1);
                    navigateToTab('journal', true);
                  }}
                  onOpenGameReview={(gameId) => {
                    setFocusedGameId(gameId);
                    navigateToTab('reviews', true);
                  }}
                  onOpenGame={onOpenGame}
                  onPromoteCandidate={handlePromoteJournalCandidate}
                />
              )}
              {activeTab === 'reviews' && (
                <ReviewsTabPanel
                  games={games}
                  overview={overview}
                  roster={roster}
                  themeMode={themeMode}
                  initialGameId={focusedGameId}
                  onOpenGame={onOpenGame}
                  onOpenCodex={onOpenCodex}
                  onJournalEntryCreated={(entry) => setJournalEntries((prev) => [entry, ...prev])}
                  onCandidatePromoted={(candidateId) =>
                    setJournalCandidates((prev) => prev.filter((item) => item.candidateId !== candidateId))
                  }
                  onRefreshOverview={refreshAll}
                />
              )}
              {activeTab === 'progress' && (
                <ProgressTabPanel
                  overview={overview}
                  games={games}
                  roster={roster}
                  themeMode={themeMode}
                  onSelectGameReview={(gameId) => {
                    setFocusedGameId(gameId);
                    setActiveTab('reviews');
                  }}
                  onOpenGame={onOpenGame}
                  onOpenCodex={onOpenCodex}
                  onJournalEntryCreated={(entry) => setJournalEntries((prev) => [entry, ...prev])}
                  onRefreshOverview={refreshAll}
                />
              )}
              {activeTab === 'memories' && (
                <MemoriesTabPanel
                  roster={roster}
                  themeMode={themeMode}
                  games={games}
                  onOpenGame={onOpenGame}
                />
              )}
              {activeTab === 'journal' && (
                <JournalTabPanel
                  entries={journalEntries}
                  candidates={journalCandidates}
                  games={games}
                  roster={roster}
                  themeMode={themeMode}
                  autoOpenComposerTick={autoOpenComposerTick}
                  onAutoOpenComposerConsumed={() => setAutoOpenComposerTick(0)}
                  onOpenGame={onOpenGame}
                  onEntriesChange={setJournalEntries}
                  onPromoteCandidate={handlePromoteJournalCandidate}
                  onDismissCandidate={handleDismissJournalCandidate}
                />
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
