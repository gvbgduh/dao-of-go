import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatDrivingModelLabel,
  formatMoveGradeRange,
  GO_CONCEPT_RUBRIC,
  type GoConceptId,
  type ProvidersListResponse,
  type PublicRosterSummary,
  type ThemeMode,
} from '@dao-of-go/shared';
import { fetchProviders, fetchRoster, getSgfDownloadUrl, probeProviders } from '../api/client';
import { createJournalEntry } from '../api/intelligence';
import { boardCoordToGtp, computeBoardTacticalOverlays, computeToastDurationMs, coordKey, countUnreadAiMessages, recommendCodexLessonId, validateLocalMove, type BoardCoord } from '../go/boardState';
import {
  areRecommendationsActiveForAsk,
  buildTurnRecommendationTelemetry,
  makeTurnExposureKey,
  syncTurnExposure,
  type TurnRecommendationExposureState,
} from '../go/recommendationTelemetry';
import { buildGuidedStudyActions } from '../go/studyPrompts';
import { useGameController } from '../hooks/useGameController';
import { ClarityBoard2D } from './board/ClarityBoard2D';
import type { CameraPose, Metrics } from './board/GlassGobanScene';
import { Board3DLoadBoundary, Board3DSuspenseFallback } from './LazyViewBoundary';
import {
  INITIAL_GESTURE_DIAGNOSTICS,
  RECOMMENDATION_TIER_COLORS,
  THREE_D_ANGLES,
  ZOOM_PRESETS,
  type CameraPreset,
  type GestureDiagnosticReason,
  type GestureDiagnostics,
  type ThreeDAnglePreset,
} from './board/boardTypes';
import { MatchComposer, type MatchComposerActionHandlers } from './MatchComposer';
import { trapDialogTabKey } from './dialogA11y';
import type { AppearanceTheme, BackdropId } from './entryTypes';
import { getMatchPersonaName, type JournalSaveTarget, type MatchSettingsDrawerProps, type QualityTier } from './matchTypes';
import { MatchSettingsDrawer } from './MatchSettingsDrawer';
import { ScoringOverlay } from './ScoringOverlay';
import { TurnTimelinePanel } from './TurnTimelinePanel';

export interface MatchViewProps {
  gameId: string;
  initialReviewMode?: boolean;
  initialMoveNumber?: number;
  appearance: AppearanceTheme;
  onAppearanceChange: (appearance: AppearanceTheme) => void;
  backdrop: BackdropId;
  onBackdropChange: (backdrop: BackdropId) => void;
  paused?: boolean;
  onBackToSanctuary: () => void;
  onOpenCodex?: (target?: { readonly section?: 'lessons' | 'pavilion'; readonly lessonId?: string; readonly themeMode?: ThemeMode }) => void;
}

const controlBase = 'min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-[var(--border-glass)] bg-[var(--bg-elevated)] px-2.5 xl:px-3 text-xs sm:text-sm hover:border-[var(--border-strong)] disabled:opacity-45';
const control = 'inline-flex ' + controlBase;
const panel = 'border-[var(--border-glass)] bg-[var(--bg-surface-strong)]';
const directions = [['←', -1, 0, 'left'], ['↑', 0, -1, 'up'], ['↓', 0, 1, 'down'], ['→', 1, 0, 'right']] as const;

function getPendingStageLabel(
  stage: ReturnType<typeof useGameController>['pendingStage'],
  isHumanLocal: boolean,
  tutorMode: boolean,
): string {
  switch (stage) {
    case 'submitting':
      return 'Placing…';
    case 'engine_pending':
      return isHumanLocal ? 'Evaluating…' : 'Opponent thinking…';
    case 'narration_pending':
      return isHumanLocal ? 'Referee commenting…' : (tutorMode ? 'Mentor responding…' : 'Opponent responding…');
    case 'asking':
      return tutorMode ? 'Mentor answering…' : 'Asking…';
    default:
      return '';
  }
}

function compactLegalityReason(reason: string): string {
  switch (reason) {
    case 'occupied': return 'Occupied';
    case 'ko': return 'Ko';
    case 'superko': return 'Superko';
    case 'suicide': return 'Suicide';
    case 'wrong_turn': return 'Wait';
    case 'wrong_phase': return 'Paused';
    case 'out_of_bounds':
    case 'invalid_coord':
      return 'Invalid';
    default:
      return reason;
  }
}

function inferConceptTagsLocal(text: string): readonly GoConceptId[] {
  const lower = text.toLowerCase();
  const tags: GoConceptId[] = [];
  const add = (id: GoConceptId) => {
    if (!tags.includes(id)) tags.push(id);
  };
  if (/\b(?:ponnuki|kosumi|diamond|bamboo|tiger'?s?\s*mouth|empty\s+triangle|shape|hane)\b/.test(lower)) add('shape_efficiency');
  if (/\b(?:two\s+eyes?|double\s+eyes?|false\s+eye|eyes?|alive|dead|suicide)\b/.test(lower)) add('life_death_eyes');
  if (/\b(?:ko|superko|recapture)\b/.test(lower)) add('ko_tactics');
  if (/\b(?:snapback|throw[- ]?in|sacrific|trade[- ]?off)\b/.test(lower)) add('sacrifice_trade');
  if (/\b(?:atari|libert(?:y|ies)|captur)\b/.test(lower)) add('liberties_atari');
  if (/\b(?:cut|cutting|connect|seam|ladder|net|geta)\b/.test(lower)) add('connection_cut');
  if (/\b(?:sente|gote|tenuki|initiative|urgent|elsewhere)\b/.test(lower)) add('initiative_sente');
  if (/\b(?:endgame|pass(?:ing)?|scor(?:e|ing)|count(?:ing)?|dame|border)\b/.test(lower)) add('endgame_counting');
  if (/\b(?:territory|influence|moyo|framework|thickness)\b/.test(lower)) add('territory_influence');
  return tags.slice(0, 5);
}

const CAMERA_ANGLE_STORAGE_KEY = 'dao-of-go:camera-angle';
const LAST_ACTIVE_COACHING_FREQ_KEY_PREFIX = 'dao-of-go:last-active-coaching-freq:';
type ActiveCoachingFrequency = 'active' | 'mistakes_only' | 'on_demand';

function readSavedActiveCoachingFreq(modeKey: string, fallback: ActiveCoachingFrequency): ActiveCoachingFrequency {
  try {
    const saved = window.localStorage.getItem(LAST_ACTIVE_COACHING_FREQ_KEY_PREFIX + modeKey);
    if (saved === 'active' || saved === 'mistakes_only' || saved === 'on_demand') return saved;
  } catch {
    // Ignore storage access failures.
  }
  return fallback;
}

function readSavedAngle(): ThreeDAnglePreset {
  try {
    const saved = window.localStorage.getItem(CAMERA_ANGLE_STORAGE_KEY);
    if (saved && THREE_D_ANGLES.some(preset => preset.id === saved)) {
      return saved as ThreeDAnglePreset;
    }
  } catch {
    // Ignore storage access failures.
  }
  return 'front';
}

export function MatchView(props: MatchViewProps) {
  const game = useGameController(props.gameId);
  const { snapshot, boardView, previewMoveCount, pendingStage } = game;
  const theme = snapshot?.settings.theme;
  const tutorMode = snapshot?.settings.flow === 'tutor';
  const isHumanLocal = snapshot?.settings.opponentMode === 'human_local';
  const showLearningAids = tutorMode || isHumanLocal;
  const [libertyPreference, setLibertyPreference] = useState<boolean | null>(null);
  const showLiberties = libertyPreference ?? tutorMode;
  const [showRecommended, setShowRecommended] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const [isDesktop, setIsDesktop] = useState(() => matchMedia('(min-width: 1024px)').matches);
  const [isTabletOrUp, setIsTabletOrUp] = useState(() => matchMedia('(min-width: 768px)').matches);
  useEffect(() => {
    const desk = matchMedia('(min-width: 1024px)');
    const tab = matchMedia('(min-width: 768px)');
    const sync = () => {
      setIsDesktop(desk.matches);
      setIsTabletOrUp(tab.matches);
    };
    sync();
    desk.addEventListener('change', sync);
    tab.addEventListener('change', sync);
    return () => {
      desk.removeEventListener('change', sync);
      tab.removeEventListener('change', sync);
    };
  }, []);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let rafId: number | null = null;
    const syncInset = () => {
      rafId = null;
      if (viewport.scale > 1.02) {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== 'TEXTAREA' && activeTag !== 'INPUT') {
          setKeyboardInset(0);
          return;
        }
        const scaledGap = Math.max(0, Math.round(window.innerHeight - viewport.height * viewport.scale));
        const next = scaledGap > 100 ? scaledGap : 0;
        setKeyboardInset(prev => (prev === next ? prev : next));
        return;
      }
      const next = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
      setKeyboardInset(prev => (prev === next ? prev : next));
    };
    const schedule = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(syncInset);
    };
    syncInset();
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
    };
  }, []);
  const spoilersEnabled = snapshot?.settings.spoilerSettings.spoilersEnabled;
  const rosterKey = theme + '/' + spoilersEnabled;
  const [projection, setProjection] = useState<{ key: string; roster: PublicRosterSummary } | null>(null);
  const roster = projection?.key === rosterKey ? projection.roster : null;
  const [providersInfo, setProviders] = useState<ProvidersListResponse | null>(null);
  // Scoring, settings, and undo hold the controller's mutation lock without a turn stage.
  const [updating, setUpdating] = useState(false);
  async function update<T>(operation: () => Promise<T>) {
    setUpdating(true);
    try { return await operation(); }
    finally { setUpdating(false); }
  }
  const saveSettings: MatchSettingsDrawerProps['onSaveSettings'] = patch =>
    update(() => game.updateSettings(patch));
  const [probing, setProbing] = useState(false);
  const [serviceError, setServiceError] = useState('');
  useEffect(() => {
    if (!theme) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetchRoster({ theme, spoilersEnabled, signal }).then(roster => {
      if (!signal.aborted) setProjection({ key: rosterKey, roster });
    }).catch(error => { if (!signal.aborted) setServiceError(String(error)); });
    return () => controller.abort();
  }, [theme, spoilersEnabled, rosterKey]);
  useEffect(() => {
    const controller = new AbortController();
    fetchProviders({ signal: controller.signal }).then(setProviders).catch(error => {
      if (!controller.signal.aborted) setServiceError(String(error));
    });
    return () => controller.abort();
  }, []);
  async function probe() {
    setProbing(true);
    try { await probeProviders(); setProviders(await fetchProviders()); }
    catch (error) { setServiceError(String(error)); }
    finally { setProbing(false); }
  }

  const [clarity, setClarity] = useState(false);
  const [lost, setLost] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const LazyGlassGobanScene = useMemo(
    () => lazy(() => import('./board/GlassGobanScene').then((m) => ({ default: m.GlassGobanScene }))),
    [retryKey],
  );
  const [angle, setAngle] = useState<ThreeDAnglePreset>(readSavedAngle);
  const [camera, setCamera] = useState<CameraPreset>(angle);
  const [cameraRevision, bumpCamera] = useState(0);
  const [restorePose, setRestorePose] = useState(false);
  const savedPose = useRef<CameraPose | null>(null);
  const [zoom, setZoom] = useState(1);
  const [displayZoom, setDisplayZoom] = useState<number | null>(1);
  const [zoomRevision, bumpZoom] = useState(0);
  const [quality, setQuality] = useState<QualityTier>('high');
  const metricsRef = useRef<Metrics | null>(null);
  const gestureStatsRef = useRef<GestureDiagnostics>(INITIAL_GESTURE_DIAGNOSTICS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsOpenRef = useRef(settingsOpen);
  settingsOpenRef.current = settingsOpen;
  const [diagnosticsMetrics, setDiagnosticsMetrics] = useState<Metrics | null>(null);
  const [gestureDiagnostics, setGestureDiagnostics] = useState<GestureDiagnostics>(INITIAL_GESTURE_DIAGNOSTICS);
  const handleFps = useCallback((next: Metrics) => {
    metricsRef.current = next;
    if (settingsOpenRef.current) setDiagnosticsMetrics(next);
  }, []);
  const handleGestureEvent = useCallback((reason: GestureDiagnosticReason) => {
    const curr = gestureStatsRef.current;
    const next: GestureDiagnostics = { ...curr, [reason]: curr[reason] + 1 };
    gestureStatsRef.current = next;
    if (settingsOpenRef.current) setGestureDiagnostics(next);
  }, []);
  useEffect(() => {
    if (settingsOpen) {
      setDiagnosticsMetrics(metricsRef.current);
      setGestureDiagnostics(gestureStatsRef.current);
    }
  }, [settingsOpen]);
  const [reducedMotion, setReducedMotion] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const updateMotion = () => setReducedMotion(media.matches);
    media.addEventListener('change', updateMotion);
    return () => media.removeEventListener('change', updateMotion);
  }, []);
  const [hover, setHover] = useState<BoardCoord | null>(null);
  const hoverCoord = useCallback((coord: BoardCoord | null) => {
    setHover(current => current?.col === coord?.col && current?.row === coord?.row ? current : coord);
  }, []);
  const [ghost, setGhost] = useState<BoardCoord | null>(null);
  const [inspectCoord, setInspectCoord] = useState<BoardCoord | null>(null);
  const [message, setMessage] = useState('');
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const [drawer, setDrawer] = useState(false);
  const [rail, setRail] = useState(true);
  const [dismissed, setDismissed] = useState(false);
  const [legendPinned, setLegendPinned] = useState(false);
  const [legendHover, setLegendHover] = useState(false);
  const legendOpen = legendPinned || legendHover;
  const [moreOpen, setMoreOpen] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);
  const legendRef = useRef<HTMLDivElement>(null);
  const legendTriggerRef = useRef<HTMLButtonElement>(null);
  const legendPopoverRef = useRef<HTMLDivElement>(null);
  const legendCloseTimerRef = useRef<number | null>(null);
  const legendFocusOnOpenRef = useRef(false);
  const openLegendHover = useCallback(() => {
    if (legendCloseTimerRef.current !== null) {
      window.clearTimeout(legendCloseTimerRef.current);
      legendCloseTimerRef.current = null;
    }
    setLegendHover(true);
  }, []);
  const scheduleLegendHoverClose = useCallback(() => {
    if (legendCloseTimerRef.current !== null) window.clearTimeout(legendCloseTimerRef.current);
    legendCloseTimerRef.current = window.setTimeout(() => {
      legendCloseTimerRef.current = null;
      setLegendHover(false);
    }, 160);
  }, []);
  useEffect(() => () => {
    if (legendCloseTimerRef.current !== null) window.clearTimeout(legendCloseTimerRef.current);
  }, []);
  useEffect(() => {
    if (!legendOpen || !legendFocusOnOpenRef.current) return;
    legendFocusOnOpenRef.current = false;
    const raf = requestAnimationFrame(() => legendPopoverRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [legendOpen, legendPinned]);
  const moreRef = useRef<HTMLDivElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const drawerTriggerRef = useRef<HTMLButtonElement>(null);
  const previousDrawerFocus = useRef<HTMLElement | null>(null);
  const composerActionHandlersRef = useRef<MatchComposerActionHandlers | null>(null);
  const commentaryModeKey = isHumanLocal ? 'human_local' : (snapshot?.settings.flow ?? 'tutor');
  const defaultActiveFreq: ActiveCoachingFrequency = tutorMode ? 'active' : 'mistakes_only';
  const lastActiveCoachingFreqRef = useRef<ActiveCoachingFrequency>(defaultActiveFreq);
  useEffect(() => {
    lastActiveCoachingFreqRef.current = readSavedActiveCoachingFreq(commentaryModeKey, defaultActiveFreq);
  }, [commentaryModeKey, defaultActiveFreq]);
  useEffect(() => {
    const freq = snapshot?.settings.coachingFrequency;
    if (freq === 'active' || freq === 'mistakes_only' || freq === 'on_demand') {
      lastActiveCoachingFreqRef.current = freq;
      try {
        window.localStorage.setItem(LAST_ACTIVE_COACHING_FREQ_KEY_PREFIX + commentaryModeKey, freq);
      } catch {
        // Ignore storage quota/access failures.
      }
    }
  }, [snapshot?.settings.coachingFrequency, commentaryModeKey]);

  useEffect(() => {
    if (!moreOpen) return;
    const raf = requestAnimationFrame(() => {
      const menu = moreMenuRef.current;
      if (!menu) return;
      const items = Array.from(
        menu.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not([disabled])'),
      ).filter(el => el.getBoundingClientRect().width > 0);
      items[0]?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [moreOpen]);

  useEffect(() => {
    if (!legendOpen && !moreOpen && !viewOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (legendOpen && target && !legendRef.current?.contains(target) && !legendPopoverRef.current?.contains(target)) {
        setLegendPinned(false);
        setLegendHover(false);
      }
      if (moreOpen && target && !moreRef.current?.contains(target) && !moreMenuRef.current?.contains(target)) {
        setMoreOpen(false);
      }
      if (viewOpen && target && !viewRef.current?.contains(target)) {
        setViewOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (legendOpen) {
        if (legendCloseTimerRef.current !== null) {
          window.clearTimeout(legendCloseTimerRef.current);
          legendCloseTimerRef.current = null;
        }
        setLegendPinned(false);
        setLegendHover(false);
        legendTriggerRef.current?.focus();
      }
      if (moreOpen) {
        setMoreOpen(false);
        moreTriggerRef.current?.focus();
      }
      if (viewOpen) setViewOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [legendOpen, moreOpen, viewOpen]);

  const reviewInitialized = useRef(false);
  useEffect(() => {
    if (!snapshot || reviewInitialized.current) return;
    reviewInitialized.current = true;
    if (props.initialReviewMode) {
      if (snapshot.phase === 'finished') setDismissed(true);
      const targetMove =
        props.initialMoveNumber !== undefined && Number.isInteger(props.initialMoveNumber)
          ? Math.max(0, Math.min(snapshot.moves.length, props.initialMoveNumber))
          : snapshot.moves.length;
      game.setPreviewMoveCount(targetMove);
    }
  }, [snapshot, props.initialReviewMode, props.initialMoveNumber, game.setPreviewMoveCount]);

  interface JournalDraftState {
    readonly target: JournalSaveTarget;
    readonly note: string;
    readonly conceptTags: readonly GoConceptId[];
    readonly saving: boolean;
    readonly error: string | null;
  }
  const [journalDraft, setJournalDraft] = useState<JournalDraftState | null>(null);
  const [journalSavedNotice, setJournalSavedNotice] = useState('');
  const journalDialogRef = useRef<HTMLDivElement>(null);
  const journalReturnFocusRef = useRef<HTMLElement | null>(null);
  const openSaveToJournal = useCallback((target: JournalSaveTarget) => {
    if (document.activeElement instanceof HTMLElement) {
      journalReturnFocusRef.current = document.activeElement;
    }
    setJournalSavedNotice('');
    if (target.kind === 'ask') {
      const aiEntry = [...target.entries].reverse().find((e) => e.speakerRole === 'ai');
      const playerEntry = target.entries.find((e) => e.speakerRole === 'player');
      setJournalDraft({
        target,
        note: aiEntry?.message.trim() ?? '',
        conceptTags: inferConceptTagsLocal(`${playerEntry?.message ?? ''}\n${aiEntry?.message ?? ''}`),
        saving: false,
        error: null,
      });
    } else {
      setJournalDraft({
        target,
        note: `Move ${target.turn.playerMoveNumber} (${target.turn.playerColor} ${target.turn.playerMoveGtp}): `,
        conceptTags: [],
        saving: false,
        error: null,
      });
    }
  }, []);
  const closeSaveToJournal = useCallback(() => {
    setJournalDraft(null);
  }, []);
  useEffect(() => {
    if (!journalDraft) {
      const prev = journalReturnFocusRef.current;
      journalReturnFocusRef.current = null;
      if (prev?.isConnected) prev.focus();
      return;
    }
    journalDialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setJournalDraft(null);
        return;
      }
      if (journalDialogRef.current) trapDialogTabKey(event, journalDialogRef.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [Boolean(journalDraft)]);
  const [hiddenToast, setHiddenToast] = useState('');
  const [readWatermark, setReadWatermark] = useState<string | null>(null);
  const aiBanterEntries = useMemo(
    () => snapshot?.eligibleBanterHistory.filter(entry => entry.speakerRole === 'ai') ?? [],
    [snapshot?.eligibleBanterHistory],
  );
  const latest = aiBanterEntries.at(-1);
  const unreadCount = snapshot ? countUnreadAiMessages(snapshot.eligibleBanterHistory, readWatermark) : 0;
  useEffect(() => {
    if (!snapshot) return;
    const latestId = latest?.entryId ?? '';
    const chatVisible = (!isDesktop && drawer) || (isDesktop && rail);
    if (readWatermark === null || chatVisible) {
      if (readWatermark !== latestId) setReadWatermark(latestId);
      return;
    }
    if (readWatermark !== '' && !aiBanterEntries.some(entry => entry.entryId === readWatermark)) {
      setReadWatermark(latestId);
    }
  }, [snapshot, aiBanterEntries, latest?.entryId, isDesktop, drawer, rail, readWatermark]);
  useEffect(() => {
    if (!latest) return;
    if (drawer || isDesktop) { setHiddenToast(latest.entryId); return; }
    const timer = setTimeout(() => setHiddenToast(latest.entryId), computeToastDurationMs(latest.message));
    return () => clearTimeout(timer);
  }, [latest?.entryId, latest?.message, drawer, isDesktop]);
  const finishedModalOpen = snapshot?.phase === 'finished' && !dismissed;
  const mobileDrawerOpen = !isDesktop && drawer;
  const drawerWasOpen = useRef(false);
  useEffect(() => {
    if (!mobileDrawerOpen) {
      if (drawerWasOpen.current) {
        drawerWasOpen.current = false;
        const prev = previousDrawerFocus.current;
        previousDrawerFocus.current = null;
        if (prev?.isConnected) prev.focus();
        else drawerTriggerRef.current?.focus();
      }
      return;
    }
    drawerWasOpen.current = true;
    if (document.activeElement instanceof HTMLElement) {
      previousDrawerFocus.current = document.activeElement;
    }
    drawerRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (settingsOpen || finishedModalOpen) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        setDrawer(false);
        return;
      }
      if (drawerRef.current) trapDialogTabKey(event, drawerRef.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileDrawerOpen, settingsOpen, finishedModalOpen]);
  const loseContext = useCallback(() => {
    setLost(true); setClarity(true); metricsRef.current = null; setDiagnosticsMetrics(null); setHover(null);
  }, []);
  const legality = useMemo(() => ghost && snapshot?.phase === 'playing' && previewMoveCount === null
    ? validateLocalMove(snapshot.rules, snapshot.moves, ghost) : null, [ghost, snapshot, previewMoveCount]);

  const idle = pendingStage === 'idle' && !updating && !game.mutationBusy;
  const live = previewMoveCount === null;
  const playing = live && snapshot?.phase === 'playing';
  const ghostCoord = playing && idle ? ghost : null;
  const selected = ghostCoord ?? inspectCoord ?? hover;
  const rules = snapshot?.rules;
  const moves = snapshot ? game.visibleMoves : undefined;
  const activeOptimistic = live ? game.optimisticMove : null;
  const positionKey = useMemo(() => {
    if (!snapshot || !boardView) return '';
    const opt = activeOptimistic
      ? `${activeOptimistic.color}:${activeOptimistic.coord.col},${activeOptimistic.coord.row}`
      : '';
    return `${snapshot.gameId}:${boardView.size}:${boardView.board.join('')}:${boardView.currentTurn}:${snapshot.phase}:${previewMoveCount ?? 'live'}:${opt}`;
  }, [snapshot, boardView, previewMoveCount, activeOptimistic]);
  const positionKeyRef = useRef(positionKey);
  positionKeyRef.current = positionKey;
  const tactical = useMemo(() => {
    if (!rules || !moves || (!showLiberties && !tutorMode)) return null;
    const prefix = previewMoveCount === null ? moves : moves.slice(0, previewMoveCount);
    return computeBoardTacticalOverlays(rules, prefix, showLiberties ? selected : null, activeOptimistic);
  }, [rules, moves, previewMoveCount, selected, showLiberties, tutorMode, activeOptimistic]);

  const wasBusyRef = useRef(false);
  useEffect(() => {
    if (!showLiberties || (wasBusyRef.current && idle && playing)) {
      setInspectCoord(null);
    }
    wasBusyRef.current = !idle;
  }, [showLiberties, idle, playing]);

  const turnExposureKey = snapshot
    ? makeTurnExposureKey(snapshot.gameId, snapshot.moves.length, snapshot.phase)
    : '';
  const isTurnAidActive = Boolean(showLearningAids && showRecommended && playing);
  const currentRecommendedGtps = useMemo(() => {
    if (!snapshot || !isTurnAidActive) return [];
    const gtps = game.recommendedCoords.map((rec) => boardCoordToGtp(rec, snapshot.rules.boardSize));
    if (game.passRecommended) return ['PASS', ...gtps];
    return gtps;
  }, [snapshot, isTurnAidActive, game.recommendedCoords, game.passRecommended]);
  const [rawTurnExposure, setTurnExposure] = useState<TurnRecommendationExposureState | null>(null);
  const turnExposure = useMemo(
    () => syncTurnExposure(rawTurnExposure, {
      turnKey: turnExposureKey,
      active: isTurnAidActive,
      shownCoords: currentRecommendedGtps,
    }),
    [rawTurnExposure, turnExposureKey, isTurnAidActive, currentRecommendedGtps],
  );
  useEffect(() => {
    if (!snapshot) return;
    setTurnExposure((prev) => syncTurnExposure(prev, {
      turnKey: turnExposureKey,
      active: isTurnAidActive,
      shownCoords: currentRecommendedGtps,
    }));
  }, [snapshot, turnExposureKey, isTurnAidActive, currentRecommendedGtps]);

  const setPreviewRef = useRef(game.setPreviewMoveCount);
  setPreviewRef.current = game.setPreviewMoveCount;
  const preview = useCallback((count: number | null) => {
    setGhost(null);
    setInspectCoord(null);
    setHover(null);
    setDrawer(false);
    setPreviewRef.current(count);
  }, []);
  const closeDrawer = useCallback(() => setDrawer(false), []);

  const back = (
    <button
      className={control}
      aria-label={theme === 'classic' ? 'Back to Home' : 'Back to Sanctuary'}
      title={theme === 'classic' ? 'Return Home' : 'Return to Sanctuary'}
      onClick={props.onBackToSanctuary}
    >
      ← <span className="sr-only sm:not-sr-only sm:ml-1">{theme === 'classic' ? 'Home' : 'Sanctuary'}</span>
    </button>
  );
  if (!snapshot || !boardView) return <main className="p-4">{back}<p role="status">{game.error || 'Loading match…'}</p>
    {game.error && <button className={control} onClick={() => void game.refreshSnapshot()}>Retry</button>}</main>;

  const { size, board, currentTurn } = boardView;
  const canRecover = game.localStage === 'idle' &&
    (pendingStage === 'engine_pending' || pendingStage === 'narration_pending');
  const label = selected ? boardCoordToGtp(selected, size) : '';
  const trimmed = message.trim();
  const canPlace = playing && idle && legality?.ok;
  const personaName = getMatchPersonaName(snapshot, roster);
  const lastAiEntry = aiBanterEntries.findLast(
    (e) =>
      !e.fallbackUsed &&
      Boolean(e.model || e.providerId) &&
      (!snapshot.settings.aiConfig.providerId || e.providerId === snapshot.settings.aiConfig.providerId),
  );
  const drivingModelLabel = isHumanLocal
    ? null
    : formatDrivingModelLabel({
        providerId: snapshot.settings.aiConfig.providerId || lastAiEntry?.providerId,
        model: snapshot.settings.aiConfig.model ?? lastAiEntry?.model,
        thinkingLevel: snapshot.settings.aiConfig.thinkingLevel,
      });
  const drivingModelTitle = [
    snapshot.settings.aiConfig.providerId,
    snapshot.settings.aiConfig.model ?? lastAiEntry?.model,
    snapshot.settings.aiConfig.thinkingLevel,
  ].filter(Boolean).join(' · ');
  const lastTurn = snapshot.turns.at(-1);
  const studyActions = buildGuidedStudyActions({
    showLearningAids,
    showRecommended,
    isHumanLocal,
    playing,
    live,
    topRecommendedGtp: game.recommendedCoords[0]
      ? boardCoordToGtp(game.recommendedCoords[0], size)
      : null,
    passRecommended: game.passRecommended,
    ghostGtp: ghostCoord ? boardCoordToGtp(ghostCoord, size) : null,
    ghostLegal: Boolean(ghostCoord && legality?.ok),
    lastTurn,
  });
  const recommended = recommendCodexLessonId({
    phase: snapshot.phase, latestTurn: lastTurn, atariCount: tactical?.atariCoords.length ?? 0,
  });
  const visibleTactics = showLiberties ? tactical : null;
  function select(coord: BoardCoord) {
    if (live && !idle && (playing || snapshot?.phase === 'scoring')) {
      handleGestureEvent('busy');
    }
    if (idle && live) {
      if (snapshot?.phase === 'scoring') {
        if (board[coord.row * size + coord.col]) void update(() => game.toggleDeadStoneGroup(coord));
        return;
      }
      if (playing) {
        setInspectCoord(null);
        setGhost(coord);
        return;
      }
    }
    if (!showLiberties) return;
    setInspectCoord(prev => (prev && coordKey(prev) === coordKey(coord) ? null : coord));
  }
  function nudge(dx: number, dy: number) {
    const center = Math.floor(size / 2);
    setGhost(point => ({
      col: Math.min(size - 1, Math.max(0, (point?.col ?? center) + dx)),
      row: Math.min(size - 1, Math.max(0, (point?.row ?? center) + dy)),
    }));
  }
  function toggleRenderer() {
    if (clarity) { setLost(false); setRetryKey(key => key + 1); }
    setClarity(!clarity); metricsRef.current = null; setDiagnosticsMetrics(null); setHover(null);
  }
  function getTurnTelemetry() {
    return buildTurnRecommendationTelemetry({
      available: game.recommendedCoords.length > 0 || game.passRecommended,
      showLearningAids,
      showRecommended,
      exposure: turnExposure,
    });
  }
  function getAskRecommendationsActive() {
    return areRecommendationsActiveForAsk({
      showLearningAids,
      showRecommended,
      available: game.recommendedCoords.length > 0 || game.passRecommended,
    });
  }
  function requestGameReview() {
    if (!live || !idle) return;
    setDismissed(true);
    if (!isDesktop) setDrawer(true);
    const activePlaying = snapshot?.phase === 'playing';
    const recActive = activePlaying ? getAskRecommendationsActive() : true;
    void game.askQuestion(
      activePlaying && !recActive
        ? 'Please give me a conceptual recap of this game so far: summarize the overall flow, highlight key played turning points (without suggesting alternative or next-move coordinates), explain one key habit to practice next, and share an encouraging note.'
        : 'Please give me a structured review of this game: summarize the overall flow, highlight 2-3 pivotal turning points with better coordinates, explain one key habit I should practice next, and share a closing encouraging note.',
      { recommendationsActive: recActive },
    );
  }
  function requestCoachingTip() {
    if (!live || !idle) return;
    if (!isDesktop) setDrawer(true);
    const recommendationsActive = getAskRecommendationsActive();
    void game.askQuestion(
      recommendationsActive
        ? 'Please give me a focused coaching tip on this position: what matters most right now and which 1-2 intersections should I watch?'
        : 'Please give me a focused conceptual coaching tip on this position: what tactical or strategic priority matters most right now without giving away exact coordinates?',
      { recommendationsActive },
    );
  }
  const boardPaused = Boolean(props.paused) || settingsOpen || finishedModalOpen || mobileDrawerOpen;
  const activeHighlightCoords = showLearningAids && showRecommended
    ? (live ? game.recommendedCoords : game.highlightCoords)
    : [];
  const isScoring = snapshot.phase === 'scoring';
  const useTallPlaceButton = isTabletOrUp && !isScoring;
  const showPassRecommendation = Boolean(showLearningAids && showRecommended && playing && game.passRecommended);
  const currentCoachingFreq = snapshot.settings.coachingFrequency;
  const remarksEnabled = currentCoachingFreq !== 'off';
  function toggleTurnRemarks() {
    if (!idle) return;
    const nextFreq = remarksEnabled ? 'off' : lastActiveCoachingFreqRef.current;
    void saveSettings({ coachingFrequency: nextFreq });
  }
  async function handlePlace() {
    if (!ghostCoord) return;
    if (!idle || !live) {
      handleGestureEvent('busy');
      return;
    }
    const coord = ghostCoord;
    const outgoing = message.trim();
    const submittedKey = positionKeyRef.current;
    setGhost(null);
    setMessage('');
    const ok = await game.placeMove(coord, outgoing || null, getTurnTelemetry());
    if (!ok) {
      if (positionKeyRef.current === submittedKey) {
        setGhost(current => current ?? coord);
      }
      setMessage(current => current || outgoing);
    }
  }
  const playerColor = snapshot.settings.playerColor ?? 'B';
  const minUndoMoves =
    !isHumanLocal &&
    snapshot.rules.initialPlayer !== playerColor &&
    snapshot.moves[0]?.color === snapshot.rules.initialPlayer
      ? 1
      : 0;
  const canReview = snapshot.moves.length >= 4 || snapshot.phase === 'finished';
  const showMoreMenu = showLearningAids || canReview || !isDesktop;
  const activeStageLabel = getPendingStageLabel(pendingStage, isHumanLocal, tutorMode);
  const inspectedCoord = showLiberties ? (inspectCoord ?? hover) : null;
  let footerStatusText = 'Select point';
  let footerStatusTone: 'muted' | 'active' | 'legal' | 'illegal' = 'muted';
  if (activeStageLabel) {
    footerStatusText =
      pendingStage === 'asking' && showLearningAids && !isScoring
        ? 'Answering… Recommend unlocks shortly'
        : inspectedCoord
          ? `${activeStageLabel} · ${boardCoordToGtp(inspectedCoord, size)}`
          : activeStageLabel;
    footerStatusTone = 'active';
  } else if (isScoring) {
    footerStatusText = 'Tap group: dead/alive';
  } else if (!live) {
    footerStatusText = `Previewing M${previewMoveCount}`;
    footerStatusTone = 'active';
  } else if (ghostCoord) {
    const coordLabel = boardCoordToGtp(ghostCoord, size);
    if (legality?.ok) {
      footerStatusText = `${coordLabel} · Legal`;
      footerStatusTone = 'legal';
    } else if (legality && !legality.ok) {
      footerStatusText = `${coordLabel} · ${compactLegalityReason(legality.reason)}`;
      footerStatusTone = 'illegal';
    } else {
      footerStatusText = coordLabel;
      footerStatusTone = 'legal';
    }
  } else if (inspectCoord) {
    footerStatusText = `Inspect · ${boardCoordToGtp(inspectCoord, size)}`;
    footerStatusTone = 'active';
  } else if (hover) {
    const hoverLabel = boardCoordToGtp(hover, size);
    const occupied = board[hover.row * size + hover.col] !== 0;
    footerStatusText = occupied ? `${hoverLabel} · Occupied` : hoverLabel;
    footerStatusTone = occupied ? 'illegal' : 'muted';
  } else if (showPassRecommendation) {
    footerStatusText = 'Pass recommended';
    footerStatusTone = 'active';
  }
  const sgfUrl = getSgfDownloadUrl(props.gameId);
  const boardProps = { boardRevision: size, board, size, lastMove: boardView.lastMove, ghostCoord,
    playerTurnColor: currentTurn === 'B' ? 1 as const : -1 as const, onSelectCoord: select,
    libertyCoords: visibleTactics?.libertyCoords, atariCoords: visibleTactics?.atariCoords,
    interactive: !settingsOpen && !props.paused && !mobileDrawerOpen && !finishedModalOpen && !journalDraft,
    deadStoneKeys: game.deadStoneKeys, highlightCoords: activeHighlightCoords };
  const timelineProps = { snapshot, roster, personaName, previewMoveCount, onSelectPreviewMoveCount: preview,
    streamingNarration: game.streamingNarration, pendingStage, sseStatus: game.sseStatus, visualMood: game.latestVisualMood,
    onSaveToJournal: openSaveToJournal };
  const backgroundInert = settingsOpen || mobileDrawerOpen || Boolean(journalDraft) || undefined;

  return <main className="flex h-dvh w-full min-w-0 flex-col overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]"
    style={keyboardInset > 0 ? { paddingBottom: keyboardInset, overflowY: 'auto' } : undefined}>
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div className="flex min-h-0 flex-1 flex-col" inert={backgroundInert}>
    <header inert={finishedModalOpen || undefined} className="fixed inset-x-0 top-0 z-20 flex min-h-[52px] items-center gap-1.5 border-b border-[var(--border-glass)] bg-[var(--bg-header-solid)] px-2 pb-1 pt-[max(0.25rem,env(safe-area-inset-top))] sm:gap-2 sm:px-3 min-w-0">
      {back}
      <div className="min-w-0 flex-1 md:flex md:items-center md:gap-2.5">
        <strong className="block truncate text-sm leading-tight" title={isHumanLocal ? `Black vs. White · Ref: ${personaName}` : personaName}>
          {isHumanLocal ? 'Black vs. White' : personaName}
        </strong>
        <div className="flex items-center gap-x-2 truncate text-[11px] leading-tight text-[var(--text-muted)] sm:text-xs">
          {isHumanLocal ? (
            <>
              <span className={activeStageLabel ? 'hidden sm:inline' : ''}>2P Local</span>
              <span className="hidden sm:inline truncate max-w-[11rem]" title={personaName}>Ref: {personaName}</span>
            </>
          ) : (
            <>
              <span className={activeStageLabel ? 'hidden sm:inline' : ''}>{snapshot.settings.humanSLProfile.replace('rank_', '')}</span>
              {drivingModelLabel && (
                <span className="hidden md:inline truncate max-w-[12rem] text-[var(--text-muted)]" title={drivingModelTitle || drivingModelLabel}>
                  · {drivingModelLabel}
                </span>
              )}
            </>
          )}
          <span className={activeStageLabel ? 'hidden sm:inline' : ''} title="Enemy stones captured so far by Black and White">B {boardView.captures.B} / W {boardView.captures.W}</span>
          <span className={activeStageLabel ? 'hidden sm:inline' : ''}>M{boardView.moveCount}</span>
          {activeStageLabel ? (
            <span
              role="status"
              aria-live="polite"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] sm:text-xs font-semibold text-[var(--accent-cyan)]"
              style={{
                borderColor: 'color-mix(in srgb, var(--accent-cyan) 50%, transparent)',
                background: 'color-mix(in srgb, var(--accent-cyan) 15%, transparent)',
              }}
            >
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--accent-cyan)] animate-pulse motion-reduce:animate-none" />
              <span>{activeStageLabel}</span>
            </span>
          ) : (
            <strong className="capitalize text-[var(--text-primary)]">{live && snapshot.phase !== 'playing' ? snapshot.phase : currentTurn === 'B' ? 'Black' : 'White'}</strong>
          )}
        </div>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {props.onOpenCodex && <button className={control} onClick={() => props.onOpenCodex?.({ section: 'lessons', themeMode: theme })}>Codex</button>}
        {snapshot.phase === 'finished' && dismissed && (
          <button className={control} onClick={() => setDismissed(false)}>
            Score<span className="sr-only sm:not-sr-only sm:ml-1">Summary</span>
          </button>
        )}
        <button className={control} onClick={() => setSettingsOpen(true)}>Settings</button>
      </div>
    </header>
    <div aria-hidden="true" className="shrink-0 h-[calc(49px+max(0.25rem,env(safe-area-inset-top)))]" />
    {(game.error || serviceError) && <div role="alert" inert={finishedModalOpen || undefined} className="flex items-center gap-2 px-2 py-1 text-xs text-[var(--accent-rose)]">{game.error || serviceError} <button className={control} onClick={() => { game.clearError(); setServiceError(''); }}>Dismiss</button></div>}
    {(game.notice || journalSavedNotice) && <p role="status" inert={finishedModalOpen || undefined} className="px-2 py-0.5 text-xs text-[var(--text-secondary)]">{journalSavedNotice || game.notice}</p>}
    {!live && <button inert={finishedModalOpen || undefined} className={control + ' mx-2 my-1'} onClick={() => preview(null)}>Viewing Move {previewMoveCount} / {game.visibleMoves.length} · Return to Live</button>}
    {canRecover && <div inert={finishedModalOpen || undefined} className={panel + ' flex flex-wrap items-center gap-2 border-b px-2 py-1'}>
      <span role="status" className="text-xs sm:text-sm">A saved turn is waiting to finish.</span>
      <button className={control} disabled={!live || updating} onClick={async () => {
        if (await game.resumePendingTurn()) setGhost(null);
      }}>Resume Turn</button>
      <button className={control} disabled={!live || updating} onClick={async () => {
        if (await update(game.undoLastTurn)) setGhost(null);
      }}>Take Back Move</button>
    </div>}
    {lost && <div role="status" inert={finishedModalOpen || undefined} className="flex items-center gap-2 px-2 py-1 text-xs">WebGL unavailable · Showing 2D Clarity <button className={control} onClick={toggleRenderer}>Retry 3D</button></div>}
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
    <div className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {snapshot.phase !== 'playing' && (
          <ScoringOverlay snapshot={snapshot} roster={roster} personaName={personaName} busy={!idle || !live} proposal={game.proposal}
            dismissedFinishedModal={dismissed} onDismissFinishedModal={() => setDismissed(true)} onProposeDeadStones={() => update(game.proposeDeadStones)}
            onApplyDeadStones={proposal => update(() => game.applyDeadStones(proposal))} onDisputeScoring={() => update(game.disputeScoring)} onFinalizeScoring={() => update(game.finalizeScoring)}
            onRequestGameReview={requestGameReview} onReturnToSanctuary={props.onBackToSanctuary}/>
        )}
        <section aria-label="Go board" className="relative min-h-0 min-w-0 flex-1 [container-type:size]">
          <div inert={finishedModalOpen || undefined} className="relative h-full w-full">
          {clarity
            ? <ClarityBoard2D {...boardProps} tapResetKey={positionKey}
                zoom={zoom} zoomRevision={zoomRevision} onZoomChange={setDisplayZoom} onHoverCoord={hoverCoord} onGestureEvent={handleGestureEvent}/>
            : (
              <Board3DLoadBoundary key={retryKey} onError={loseContext}>
                <Suspense fallback={<Board3DSuspenseFallback />}>
                  <LazyGlassGobanScene {...boardProps} tapResetKey={positionKey} canvasRetryKey={retryKey}
                    cameraPreset={camera} cameraRevision={cameraRevision} restore3DPose={restorePose} saved3DPose={savedPose}
                    topdownZoom={zoom} zoomRevision={zoomRevision} onTopdownZoomChange={setDisplayZoom} backdrop={props.backdrop}
                    mood={game.latestVisualMood} quality={quality} reducedMotion={reducedMotion} xianxiaTheme={theme === 'xianxia'}
                    paused={boardPaused}
                    onHoverCoord={hoverCoord} onGestureEvent={handleGestureEvent} onWebglError={loseContext} onFps={handleFps}/>
                </Suspense>
              </Board3DLoadBoundary>
            )}
          {!isDesktop && (
            <button ref={drawerTriggerRef} className={control + ' absolute left-2 top-2 gap-1.5'}
              onClick={() => setDrawer(true)}>
              <span aria-hidden="true">☰</span>
              <span className="hidden sm:inline">Conversation</span>
              <span className="sm:hidden">Chat</span>
              {unreadCount > 0 && (
                <span
                  aria-label={`${unreadCount} unread message${unreadCount === 1 ? '' : 's'}`}
                  className="inline-flex min-w-5 items-center justify-center rounded-full bg-[var(--accent-azure)] px-1.5 py-0.5 text-[11px] font-bold leading-none text-[var(--accent-azure-ink)]"
                >
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          )}
          {isDesktop && (
            <button className={control + ' absolute right-2 top-2 gap-1.5'} aria-pressed={rail} onClick={() => setRail(!rail)}>
              <span>{rail ? 'Hide' : 'Show'} timeline</span>
              {!rail && unreadCount > 0 && (
                <span
                  aria-label={`${unreadCount} unread message${unreadCount === 1 ? '' : 's'}`}
                  className="inline-flex min-w-5 items-center justify-center rounded-full bg-[var(--accent-azure)] px-1.5 py-0.5 text-[11px] font-bold leading-none text-[var(--accent-azure-ink)]"
                >
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          )}
          <div ref={viewRef} className="absolute bottom-2 right-2 z-10 flex items-center gap-1">
            {(clarity || camera === 'topdown') && (
              <select aria-label={clarity ? '2D zoom' : 'Top-down zoom'} className={control}
                value={displayZoom ?? 'custom'} onChange={e => {
                  const value = Number(e.target.value);
                  if (!Number.isFinite(value)) return;
                  setDisplayZoom(value); setZoom(value); bumpZoom(n => n + 1);
                }}>
                {displayZoom === null && <option value="custom" disabled>Custom</option>}
                {ZOOM_PRESETS.map(z => <option key={z} value={z}>{z}×</option>)}
              </select>
            )}
            <div className="relative">
              <button type="button" className={control} aria-label="View presets" aria-expanded={viewOpen} aria-haspopup="menu"
                onClick={() => setViewOpen(v => !v)}>◎ View</button>
              {viewOpen && (
                <div role="menu" aria-label="Board view options" className={panel + ' absolute right-0 bottom-full mb-1.5 z-30 grid w-44 gap-1 rounded-xl border p-1 shadow-lg'}>
                  <button role="menuitem" className={control + ' justify-start'} aria-pressed={clarity}
                    onClick={() => { setViewOpen(false); toggleRenderer(); }}>
                    {clarity ? '3D Glass Board' : '2D Clarity Mode'}
                  </button>
                  <div className="my-0.5 border-t border-[var(--border-glass)]" />
                  {THREE_D_ANGLES.map(preset => (
                    <button key={preset.id} role="menuitem" className={control + ' justify-start'} aria-pressed={!clarity && camera === preset.id}
                      onClick={() => {
                        setViewOpen(false);
                        setRestorePose(false);
                        setAngle(preset.id);
                        setCamera(preset.id);
                        try {
                          window.localStorage.setItem(CAMERA_ANGLE_STORAGE_KEY, preset.id);
                        } catch {
                          // Ignore storage quota/access failures.
                        }
                        bumpCamera(n => n + 1);
                        if (clarity) toggleRenderer();
                      }}>{preset.label}</button>
                  ))}
                </div>
              )}
            </div>
            <button className={control} aria-pressed={!clarity && camera === 'topdown'} onClick={() => {
              if (clarity) toggleRenderer();
              const returning = !clarity && camera === 'topdown';
              setRestorePose(returning); setCamera(returning ? angle : 'topdown'); setDisplayZoom(zoom);
            }}>{!clarity && camera === 'topdown' ? 'Flip to 3D' : 'Top-Down'}</button>
          </div>
          {!isDesktop && latest && hiddenToast !== latest.entryId && !drawer && live && (
            <div
              role="region"
              aria-label="Latest chat message"
              className={panel + ' absolute left-2 right-2 top-14 z-20 flex items-start gap-1 rounded-xl border p-1 shadow-lg'}
            >
              <button
                type="button"
                className="min-h-11 min-w-0 max-h-[45vh] flex-1 overflow-y-auto rounded-lg px-2 py-1.5 text-left text-sm leading-snug hover:bg-[var(--bg-elevated)]"
                onClick={() => {
                  setHiddenToast(latest.entryId);
                  setReadWatermark(latest.entryId);
                  setDrawer(true);
                }}
              >
                <span className="block whitespace-pre-wrap break-words">{latest.message}</span>
              </button>
              <button
                type="button"
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                aria-label="Dismiss chat popup"
                title="Dismiss and mark read"
                onClick={() => {
                  setHiddenToast(latest.entryId);
                  setReadWatermark(latest.entryId);
                }}
              >
                ✕
              </button>
            </div>
          )}
          </div>
        </section>
      </div>
      {isDesktop && rail && (
        <aside inert={finishedModalOpen || undefined} className={panel + ' min-h-0 w-[clamp(18.5rem,22vw,21.5rem)] shrink-0 overflow-hidden border-l'}>
          <TurnTimelinePanel {...timelineProps} />
        </aside>
      )}
    </div>
    <footer inert={finishedModalOpen || undefined} className={panel + ' relative shrink-0 space-y-1 border-t px-2 py-1 lg:px-3 sm:py-1.5'}>
      {legendOpen && (
        <div
          id="board-legend-popover"
          ref={legendPopoverRef}
          tabIndex={-1}
          role="region"
          aria-label="Board marker legend"
          onMouseEnter={openLegendHover}
          onMouseLeave={scheduleLegendHoverClose}
          className={panel + ' absolute left-2 sm:left-3 bottom-full mb-2 z-40 w-80 max-w-[calc(100vw-1rem)] max-h-[68dvh] overflow-y-auto rounded-xl border p-3 text-xs shadow-xl space-y-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-cyan)]'}
        >
          <div>
            <div className="mb-1.5 font-semibold text-[var(--text-primary)]">Board Markers</div>
            <ul className="space-y-1.5 text-[var(--text-secondary)]">
              <li className="flex items-center gap-2">
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
                  <circle cx="10" cy="10" r="9" fill="#0c1017" />
                  <circle cx="10" cy="10" r="4.2" fill="#67ffda" stroke="#081820" strokeWidth="1.5" />
                </svg>
                <span><strong>Liberties</strong> — open points adjacent to a group</span>
              </li>
              <li className="flex items-center gap-2">
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
                  <circle cx="10" cy="10" r="9" fill="#0c1017" />
                  <circle cx="10" cy="10" r="6" fill="none" stroke="#ff936d" strokeWidth="2.4" />
                </svg>
                <span><strong>Atari</strong> — group with only 1 liberty left</span>
              </li>
              <li className="flex items-center gap-2">
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
                  <circle cx="10" cy="10" r="9" fill="#0c1017" />
                  <path d="M6 6 L14 14 M6 14 L14 6" stroke="#fb7185" strokeWidth="2.4" strokeLinecap="round" />
                </svg>
                <span><strong>Dead stones</strong> — marked dead during scoring</span>
              </li>
            </ul>
          </div>
          <div className="border-t border-[var(--border-glass)] pt-2">
            <div className="mb-1 font-semibold text-[var(--text-primary)]">
              Move Quality &amp; Recommendations ({size}×{size})
            </div>
            <p className="mb-1.5 text-xs leading-snug text-[var(--text-muted)]">
              Recommendation rings use seven point-loss tiers from Gold to Dark Red and compare displayed board candidates (or pass if Pass ★ shows). Chat tags grade played moves by estimated point loss vs. the best move; exceptional played moves can earn a separate Platinum Brilliant badge.
            </p>
            <ul className="space-y-1.5 text-[var(--text-secondary)]">
              <li className="flex items-center gap-2">
                <span aria-hidden="true" className="quality-badge-platinum inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] leading-none">
                  ✦
                </span>
                <span><strong>Brilliant</strong> <span className="text-[var(--text-muted)]">(Platinum tag)</span> · rare hidden best move</span>
              </li>
              <li className="flex items-center gap-2">
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
                  <circle cx="10" cy="10" r="9" fill="#0c1017" />
                  <circle cx="10" cy="10" r="6" fill="none" stroke={RECOMMENDATION_TIER_COLORS.optimal} strokeWidth="2.6" />
                </svg>
                <span><strong>Gold · Optimal</strong> <span className="text-[var(--text-muted)]">(good)</span> · {formatMoveGradeRange('optimal', size)}</span>
              </li>
              <li className="flex items-center gap-2">
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
                  <circle cx="10" cy="10" r="9" fill="#0c1017" />
                  <circle cx="10" cy="10" r="6" fill="none" stroke={RECOMMENDATION_TIER_COLORS.strong} strokeWidth="2.2" strokeDasharray="3 2" />
                </svg>
                <span><strong>Purple · Strong</strong> <span className="text-[var(--text-muted)]">(good)</span> · {formatMoveGradeRange('strong', size)}</span>
              </li>
              <li className="flex items-center gap-2">
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
                  <circle cx="10" cy="10" r="9" fill="#0c1017" />
                  <circle cx="10" cy="10" r="6" fill="none" stroke={RECOMMENDATION_TIER_COLORS.solid} strokeWidth="2.2" strokeDasharray="3 2" />
                </svg>
                <span><strong>Blue · Solid</strong> <span className="text-[var(--text-muted)]">(inaccuracy)</span> · {formatMoveGradeRange('solid', size)}</span>
              </li>
              <li className="flex items-center gap-2">
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
                  <circle cx="10" cy="10" r="9" fill="#0c1017" />
                  <circle cx="10" cy="10" r="6" fill="none" stroke={RECOMMENDATION_TIER_COLORS.playable} strokeWidth="2.2" strokeDasharray="3 2" />
                </svg>
                <span><strong>Green · Playable</strong> <span className="text-[var(--text-muted)]">(inaccuracy)</span> · {formatMoveGradeRange('playable', size)}</span>
              </li>
              <li className="flex items-center gap-2">
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
                  <circle cx="10" cy="10" r="9" fill="#0c1017" />
                  <circle cx="10" cy="10" r="6" fill="none" stroke={RECOMMENDATION_TIER_COLORS.mistake} strokeWidth="2.2" strokeDasharray="3 2" />
                </svg>
                <span><strong>Grey · Mistake</strong> · {formatMoveGradeRange('mistake', size)}</span>
              </li>
              <li className="flex items-center gap-2">
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
                  <circle cx="10" cy="10" r="9" fill="#0c1017" />
                  <circle cx="10" cy="10" r="6" fill="none" stroke={RECOMMENDATION_TIER_COLORS.bad} strokeWidth="2.2" strokeDasharray="3 2" />
                </svg>
                <span><strong>Light red · Bad</strong> <span className="text-[var(--text-muted)]">(blunder)</span> · {formatMoveGradeRange('bad', size)}</span>
              </li>
              <li className="flex items-center gap-2">
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">
                  <circle cx="10" cy="10" r="9" fill="#0c1017" />
                  <circle cx="10" cy="10" r="6" fill="none" stroke={RECOMMENDATION_TIER_COLORS.blunder} strokeWidth="2.5" strokeDasharray="3 2" />
                </svg>
                <span><strong>Dark red · Severe blunder</strong> · {formatMoveGradeRange('blunder', size)} <span className="text-[var(--text-muted)]">(or 9×9 self-atari penalty)</span></span>
              </li>
            </ul>
          </div>
        </div>
      )}
      <div className={useTallPlaceButton ? 'flex items-stretch gap-2' : ''}>
      <div className={useTallPlaceButton ? 'min-w-0 flex-1 space-y-1' : 'space-y-1'}>
      <div className="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
        <div role="group" aria-label="Board helpers" className="flex items-center gap-1">
          <button className={control + ' aid-toggle'} aria-pressed={showLiberties} title="Toggle liberty dots and atari rings" onClick={() => setLibertyPreference(!showLiberties)}>
            Liberties
          </button>
          {showLearningAids && !isScoring && (
            <button
              className={control + ' aid-toggle'}
              aria-pressed={showRecommended}
              disabled={pendingStage === 'asking'}
              aria-label={pendingStage === 'asking' ? 'Recommend (locked while answering)' : undefined}
              title={pendingStage === 'asking' ? 'Answering… Recommendation settings will unlock shortly.' : 'Toggle grade-colored candidate next moves'}
              onClick={() => {
                if (pendingStage === 'asking' || game.isMutationBusy()) return;
                setShowRecommended(!showRecommended);
              }}
            >
              Recommend
            </button>
          )}
          <button
            type="button"
            className={controlBase + ' aid-toggle hidden lg:inline-flex'}
            aria-pressed={remarksEnabled}
            disabled={!idle}
            title={remarksEnabled
              ? 'Skip automatic AI turn commentary so moves never wait on the LLM (Ask & Review still work)'
              : 'Re-enable automatic AI turn commentary'}
            onClick={toggleTurnRemarks}
          >
            Remarks
          </button>
          {showLearningAids && !isScoring && (
            <button className={controlBase + ' hidden xl:inline-flex'} disabled={!playing || !idle || !live} title={isHumanLocal || theme === 'classic' ? 'Request a gentle hint' : 'Consult Elder for a strategic hint'} onClick={() => {
              if (!isDesktop) setDrawer(true);
              void game.askQuestion(
                'Please give me a gentle strategic nudge for my next move without spoiling a single coordinate right away.',
                { recommendationsActive: getAskRecommendationsActive() },
              );
            }}>{isHumanLocal || theme === 'classic' ? 'Hint' : 'Elder'}</button>
          )}
          <div ref={legendRef} className="inline-flex" onMouseEnter={openLegendHover} onMouseLeave={scheduleLegendHoverClose}>
            <button
              ref={legendTriggerRef}
              type="button"
              className={control + ' size-11 px-0'}
              aria-label="Board overlay legend"
              aria-expanded={legendOpen}
              aria-controls="board-legend-popover"
              onClick={() => {
                if (legendPinned) {
                  setLegendPinned(false);
                } else {
                  legendFocusOnOpenRef.current = true;
                  setLegendPinned(true);
                }
              }}
            >
              ⓘ
            </button>
          </div>
          {showMoreMenu && (
            <div ref={moreRef} className="relative inline-flex">
              <button
                ref={moreTriggerRef}
                type="button"
                className={control + ' gap-1.5'}
                aria-label={showPassRecommendation && !isDesktop ? 'More actions, pass recommended' : undefined}
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                aria-controls="match-more-menu"
                onClick={() => setMoreOpen(v => !v)}
              >
                <span aria-hidden={showPassRecommendation && !isDesktop ? true : undefined}>More ▾</span>
                {showPassRecommendation && !isDesktop && (
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full bg-[#f5c542]"
                    title="Pass is recommended"
                  />
                )}
              </button>
              {moreOpen && (
                <div
                  id="match-more-menu"
                  ref={moreMenuRef}
                  role="menu"
                  aria-label={showLearningAids ? 'Tutor and match actions' : 'Match actions'}
                  onKeyDown={(event) => {
                    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
                    const menu = moreMenuRef.current;
                    if (!menu) return;
                    const items = Array.from(
                      menu.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not([disabled])'),
                    ).filter(el => el.getBoundingClientRect().width > 0);
                    if (items.length === 0) return;
                    event.preventDefault();
                    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
                    if (event.key === 'Home') { items[0]?.focus(); return; }
                    if (event.key === 'End') { items[items.length - 1]?.focus(); return; }
                    const nextIdx = event.key === 'ArrowDown'
                      ? (idx + 1) % items.length
                      : (idx <= 0 ? items.length - 1 : idx - 1);
                    items[nextIdx]?.focus();
                  }}
                  className={panel + ' absolute left-0 bottom-full mb-2 z-40 grid w-60 max-w-[calc(100vw-1rem)] max-h-[min(65vh,calc(100dvh-9rem))] overflow-y-auto gap-1 rounded-xl border p-1.5 shadow-xl'}
                >
                  <button
                    role="menuitemcheckbox"
                    aria-checked={remarksEnabled}
                    className={controlBase + ' flex lg:hidden w-full justify-start'}
                    disabled={!idle}
                    onClick={() => {
                      setMoreOpen(false);
                      moreTriggerRef.current?.focus();
                      toggleTurnRemarks();
                    }}
                  >
                    Turn Remarks: {remarksEnabled ? 'On' : 'Off'}
                  </button>
                  {showLearningAids && !isScoring && (
                    <button role="menuitem" className={controlBase + ' flex xl:hidden w-full justify-start'} disabled={!playing || !idle || !live} onClick={() => {
                      setMoreOpen(false);
                      if (!isDesktop) setDrawer(true);
                      void game.askQuestion(
                        'Please give me a gentle strategic nudge for my next move without spoiling a single coordinate right away.',
                        { recommendationsActive: getAskRecommendationsActive() },
                      );
                    }}>{isHumanLocal || theme === 'classic' ? 'Hint' : 'Consult Elder'}</button>
                  )}
                  {studyActions.map((action) => (
                    <button
                      key={action.id}
                      role="menuitem"
                      className={control + ' w-full justify-start text-left'}
                      disabled={!playing || !idle || !live}
                      onClick={() => {
                        setMoreOpen(false);
                        if (!isDesktop) setDrawer(true);
                        void game.askQuestion(action.question, {
                          recommendationsActive: action.recommendationsActive,
                        });
                      }}
                    >
                      {action.label}
                    </button>
                  ))}
                  {showLearningAids && lastTurn && (
                    <button role="menuitem" className={control + ' w-full justify-start'} disabled={!idle || !live} onClick={() => {
                      setMoreOpen(false);
                      if (!isDesktop) setDrawer(true);
                      void game.askQuestion(
                        `Please explain the tactical reason behind the assessment for Move ${lastTurn.playerMoveNumber} (${lastTurn.playerMoveGtp}).`,
                        { recommendationsActive: getAskRecommendationsActive() },
                      );
                    }}>Ask Why (Move {lastTurn.playerMoveNumber} · {lastTurn.playerMoveGtp})</button>
                  )}
                  {showLearningAids && (
                    <button role="menuitem" className={control + ' w-full justify-start'} disabled={!idle || !live} onClick={() => {
                      setMoreOpen(false);
                      requestCoachingTip();
                    }}>Coaching Tip</button>
                  )}
                  {canReview && (
                    <button role="menuitem" className={control + ' w-full justify-start'} disabled={!idle || !live} onClick={() => {
                      setMoreOpen(false);
                      requestGameReview();
                    }}>Review Game</button>
                  )}
                  {showLearningAids && props.onOpenCodex && (
                    <button role="menuitem" className={control + ' w-full justify-start'} onClick={() => {
                      setMoreOpen(false);
                      props.onOpenCodex?.({ section: 'lessons', lessonId: recommended.lessonId, themeMode: theme });
                    }}>Learn: {recommended.label}</button>
                  )}
                  {!isScoring && (
                    <>
                      <button
                        role="menuitem"
                        className={controlBase + ' flex lg:hidden w-full justify-start' + (showPassRecommendation ? ' pass-recommended' : '')}
                        disabled={!playing || !idle}
                        onClick={async () => {
                          setMoreOpen(false);
                          if (await game.passTurn(null, getTurnTelemetry())) setGhost(null);
                        }}
                      >
                        {showPassRecommendation ? 'Pass Turn ★ (Recommended)' : 'Pass Turn'}
                      </button>
                      <button role="menuitem" className={controlBase + ' flex lg:hidden w-full justify-start'} disabled={!playing || !idle || snapshot.moves.length <= minUndoMoves} onClick={async () => {
                        setMoreOpen(false);
                        if (await update(game.undoLastTurn)) { setGhost(null); setHover(null); }
                      }}>Undo Last Turn</button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-1 md:ml-auto">
          <span
            role="status"
            aria-live="polite"
            title={footerStatusText}
            className={
              'mr-auto min-w-[4.25rem] max-w-[9.5rem] truncate whitespace-nowrap text-xs sm:text-sm font-medium md:mr-1 xl:max-w-none ' +
              (footerStatusTone === 'illegal'
                ? 'text-[var(--accent-rose)]'
                : footerStatusTone === 'legal'
                  ? 'text-[var(--accent-emerald)]'
                  : footerStatusTone === 'active'
                    ? 'text-[var(--accent-cyan)]'
                    : 'text-[var(--text-secondary)]')
            }
          >
            {footerStatusText}
          </span>
          {!isScoring && ghostCoord && (
            <button className={control} onClick={() => { setGhost(null); setHover(null); }}>Clear</button>
          )}
          {!isScoring && directions.map(([arrow, dx, dy, direction]) => <button key={direction} aria-label={'Nudge ' + direction} className={control + ' size-11 px-0'} disabled={!playing || !idle}
            onClick={() => nudge(dx, dy)}>{arrow}</button>)}
          {!isScoring && (
            <button
              className={controlBase + ' hidden lg:inline-flex' + (showPassRecommendation ? ' pass-recommended' : '')}
              disabled={!playing || !idle}
              aria-label={showPassRecommendation ? 'Pass (recommended)' : undefined}
              title={showPassRecommendation ? 'Board looks settled — engine recommends passing' : undefined}
              onClick={async () => { if (await game.passTurn(null, getTurnTelemetry())) setGhost(null); }}
            >
              {showPassRecommendation ? 'Pass ★' : 'Pass'}
            </button>
          )}
          {!isScoring && <button className={controlBase + ' hidden lg:inline-flex'} disabled={!playing || !idle || snapshot.moves.length <= minUndoMoves} onClick={async () => { if (await update(game.undoLastTurn)) { setGhost(null); setHover(null); } }}>Undo</button>}
        </div>
      </div>
      <MatchComposer
        value={message}
        onChange={setMessage}
        ariaLabel={isHumanLocal ? 'Note or question for referee' : 'Message or question for AI'}
        placeholder={isScoring ? 'Ask a question about dead stones or scoring' : 'Optional note with Place, or question for Ask'}
        isScoring={isScoring}
        hidePlaceButton={useTallPlaceButton}
        actionHandlersRef={composerActionHandlersRef}
        canAsk={Boolean(trimmed && idle && live)}
        askTitle={!live ? 'Return to the live board to ask a question.' : 'Ask a question mid-turn without placing a stone'}
        canPlace={Boolean(canPlace)}
        placeLabel={'Place' + (ghostCoord ? ' ' + label : '')}
        pendingStage={pendingStage}
        keyboardInset={keyboardInset}
        onAsk={async () => {
          const outgoing = message.trim();
          if (!outgoing || !idle || !live) return;
          setMessage('');
          const ok = await game.askQuestion(outgoing, { recommendationsActive: getAskRecommendationsActive() });
          if (!ok) setMessage(current => current || outgoing);
        }}
        onPlace={handlePlace}
      />
      </div>
      {useTallPlaceButton && (
        <button
          type="button"
          aria-label={pendingStage === 'submitting' ? 'Placing…' : ('Place' + (ghostCoord ? ' ' + label : ''))}
          disabled={!canPlace}
          title="Place the selected stone (and send any typed note together)"
          onPointerDown={() => composerActionHandlersRef.current?.onPointerDown()}
          onPointerUp={() => composerActionHandlersRef.current?.onPointerRelease()}
          onPointerCancel={() => composerActionHandlersRef.current?.onPointerRelease()}
          onClick={handlePlace}
          className="inline-flex min-h-[5.75rem] max-h-28 w-20 lg:w-[5.75rem] xl:w-[6.5rem] shrink-0 flex-col items-center justify-center gap-0.5 self-end rounded-xl border border-[var(--accent-azure)] bg-[var(--accent-azure)] px-2 text-sm font-semibold text-[var(--accent-azure-ink)] shadow-sm hover:brightness-110 disabled:opacity-45"
        >
          {pendingStage === 'submitting' ? (
            <span>Placing…</span>
          ) : (
            <>
              <span className="leading-tight">Place</span>
              {ghostCoord && (
                <span className="text-base font-bold leading-tight tabular-nums">{label}</span>
              )}
            </>
          )}
        </button>
      )}
      </div>
    </footer>
    </div>
    </div>
    {mobileDrawerOpen && (
      <div
        inert={finishedModalOpen || undefined}
        className="fixed inset-0 z-40 flex bg-black/40 lg:hidden"
        onClick={event => { if (event.target === event.currentTarget) setDrawer(false); }}
      >
        <aside
          ref={drawerRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="Conversation and timeline"
          className={panel + ' h-full w-[min(100%,25rem)] overflow-hidden border-r shadow-xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] outline-none'}
        >
          <TurnTimelinePanel {...timelineProps} onClose={closeDrawer} />
        </aside>
      </div>
    )}
    </div>
    <MatchSettingsDrawer {...props} open={settingsOpen} onClose={closeSettings} snapshot={snapshot} roster={roster}
      providersInfo={providersInfo} probingProviders={probing} onProbeProviders={probe} saving={!idle} onSaveSettings={saveSettings}
      quality={quality} onQualityChange={setQuality} sgfUrl={sgfUrl} metrics={!clarity ? diagnosticsMetrics : null} gestureStats={gestureDiagnostics}/>
    {journalDraft && snapshot && (() => {
      const target = journalDraft.target;
      const isAskTarget = target.kind === 'ask';
      const askAiEntry = isAskTarget ? [...target.entries].reverse().find((e) => e.speakerRole === 'ai') : undefined;
      const askPlayerEntry = isAskTarget ? target.entries.find((e) => e.speakerRole === 'player') : undefined;
      const dialogTitle = isAskTarget
        ? `Save Q&A (Move #${target.moveNumber})`
        : `Save Turn ${target.turn.turnNumber} (Move ${target.turn.playerMoveNumber} · ${target.turn.playerMoveGtp})`;
      const previewReply = isAskTarget ? askAiEntry?.message : target.turn.aiMessage;
      const saveMoveNo = isAskTarget ? target.moveNumber : target.turn.playerMoveNumber;
      const rankShort = snapshot.settings.humanSLProfile.replace('rank_', '');
      const coordPart = !isAskTarget ? ` (${target.turn.playerMoveGtp})` : '';
      const readableSnapshot = `${size}×${size} vs ${personaName} (${rankShort}) · Move #${saveMoveNo}${coordPart}`;
      const dialogueToSave = (isAskTarget
        ? [
            askPlayerEntry ? `You: ${askPlayerEntry.message}` : '',
            askAiEntry ? `${personaName}: ${askAiEntry.message}` : '',
          ].filter(Boolean).join(' | ') || null
        : target.turn.aiMessage ?? null)?.slice(0, 8000) ?? null;
      return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3"
        onClick={(event) => { if (event.target === event.currentTarget && !journalDraft.saving) closeSaveToJournal(); }}
      >
        <div
          ref={journalDialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label="Save note to Comprehension Journal"
          className={panel + ' w-full max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border p-4 shadow-2xl outline-none space-y-3'}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">{dialogTitle}</h2>
            <button type="button" className={control} disabled={journalDraft.saving} onClick={closeSaveToJournal}>Close</button>
          </div>
          {previewReply && (
            <div className="space-y-1.5">
              <p className="rounded-lg border border-[var(--border-glass)] bg-[var(--bg-elevated)] p-2 text-xs text-[var(--text-secondary)] line-clamp-4">
                {personaName}: {previewReply}
              </p>
              {!isAskTarget && (
                <button
                  type="button"
                  className={control + ' text-xs'}
                  onClick={() => {
                    setJournalDraft((curr) =>
                      curr
                        ? {
                            ...curr,
                            note: previewReply,
                            conceptTags:
                              curr.conceptTags.length > 0
                                ? curr.conceptTags
                                : inferConceptTagsLocal(previewReply),
                            error: null,
                          }
                        : curr,
                    );
                  }}
                >
                  Use mentor&apos;s reply
                </button>
              )}
            </div>
          )}
          <div className="space-y-1">
            <span className="text-xs font-semibold text-[var(--text-muted)]">Concept tags (optional)</span>
            <div className="flex flex-wrap gap-1.5">
              {GO_CONCEPT_RUBRIC.map((concept) => {
                const selectedTag = journalDraft.conceptTags.includes(concept.id);
                return (
                  <button
                    key={concept.id}
                    type="button"
                    aria-pressed={selectedTag}
                    onClick={() => {
                      setJournalDraft((curr) => curr ? ({
                        ...curr,
                        conceptTags: selectedTag
                          ? curr.conceptTags.filter((id) => id !== concept.id)
                          : [...curr.conceptTags, concept.id].slice(0, 5),
                      }) : curr);
                    }}
                    className={
                      'min-h-11 rounded-lg border px-2.5 text-xs font-medium transition ' +
                      (selectedTag
                        ? 'border-[var(--accent-cyan)] bg-[var(--accent-azure-soft)] text-[var(--accent-cyan)]'
                        : 'border-[var(--border-glass)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]')
                    }
                  >
                    {theme === 'classic' ? concept.classicLabel : concept.label}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="grid gap-1 text-xs font-semibold text-[var(--text-muted)]">
            Your comprehension note
            <textarea
              rows={isAskTarget ? 5 : 3}
              maxLength={7000}
              value={journalDraft.note}
              onChange={(event) => {
                const val = event.target.value;
                setJournalDraft((curr) => (curr ? { ...curr, note: val, error: null } : curr));
              }}
              className="w-full rounded-lg border border-[var(--border-glass)] bg-[var(--bg-elevated)] p-2.5 text-sm font-normal text-[var(--text-primary)]"
              placeholder="Write what you noticed about liberties, shape, or whole-board priority..."
            />
          </label>
          {journalDraft.error && (
            <p role="alert" className="text-xs text-[var(--accent-rose)]">{journalDraft.error}</p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className={control} disabled={journalDraft.saving} onClick={closeSaveToJournal}>Cancel</button>
            <button
              type="button"
              disabled={journalDraft.saving || !journalDraft.note.trim()}
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--accent-azure)] bg-[var(--accent-azure)] px-4 text-sm font-semibold text-[var(--accent-azure-ink)] hover:brightness-110 disabled:opacity-50"
              onClick={async () => {
                const trimmedNote = journalDraft.note.trim();
                if (!trimmedNote) return;
                setJournalDraft((curr) => (curr ? { ...curr, saving: true, error: null } : curr));
                try {
                  await createJournalEntry({
                    gameId: snapshot.gameId,
                    moveNo: saveMoveNo,
                    conceptTags: journalDraft.conceptTags,
                    boardSnapshot: readableSnapshot,
                    relevantDialogue: dialogueToSave,
                    playerNote: trimmedNote,
                    confirmedByPlayer: true,
                    theme: snapshot.settings.theme,
                    spoilerEligible:
                      snapshot.settings.theme === 'xianxia' &&
                      snapshot.settings.spoilerSettings.spoilersEnabled === true,
                  });
                  setJournalSavedNotice(`Saved Move #${saveMoveNo} to Comprehension Journal.`);
                  setJournalDraft(null);
                } catch (err) {
                  const errMsg = err instanceof Error ? err.message : 'Failed to save journal entry';
                  setJournalDraft((curr) => (curr ? { ...curr, saving: false, error: errMsg } : curr));
                }
              }}
            >
              {journalDraft.saving ? 'Saving…' : 'Save Note'}
            </button>
          </div>
        </div>
      </div>
      );
    })()}
  </main>;
}
