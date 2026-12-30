import { lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BoardSize, ThemeMode } from '@dao-of-go/shared';
import { EntryHub } from './components/EntryHub';
import type { InsightsTab } from './components/InsightsView';
import { LazyViewBoundary } from './components/LazyViewBoundary';
import { backdrops } from './components/Flow2TutorSetup';
import type { AppearanceTheme, BackdropId } from './components/entryTypes';

const MatchView = lazy(() => import('./components/MatchView').then((m) => ({ default: m.MatchView })));
const CodexView = lazy(() => import('./components/codex/CodexView').then((m) => ({ default: m.CodexView })));
const InsightsView = lazy(() => import('./components/InsightsView').then((m) => ({ default: m.InsightsView })));

interface CodexTarget {
  readonly section?: 'lessons' | 'pavilion';
  readonly lessonId?: string;
  readonly themeMode?: ThemeMode;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.offsetParent !== null || el === document.activeElement);
}

function preference(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function selection() {
  const query = new URLSearchParams(location.search);
  const game = query.get('game');
  const moveRaw = query.get('move');
  const parsedMove = moveRaw !== null && /^\d+$/.test(moveRaw) ? Number(moveRaw) : undefined;
  const move = parsedMove !== undefined && Number.isSafeInteger(parsedMove) && parsedMove >= 0 ? parsedMove : undefined;
  const viewParam = query.get('view');
  const view = !game && (viewParam === 'codex' || viewParam === 'insights') ? viewParam : null;
  const section = query.get('section') === 'pavilion' ? 'pavilion' : 'lessons';
  const lesson = query.get('lesson') ?? undefined;
  const tabParam = query.get('tab');
  const insightsTab: InsightsTab | undefined =
    tabParam === 'home' ||
    tabParam === 'reviews' ||
    tabParam === 'progress' ||
    tabParam === 'memories' ||
    tabParam === 'journal'
      ? tabParam
      : undefined;
  const insightsGameId = query.get('focusGame') ?? undefined;
  return {
    id: game,
    review: query.get('review') === '1',
    move,
    view,
    section,
    lesson,
    insightsTab,
    insightsGameId,
  } as const;
}

export function App() {
  const [appearance, setAppearance] = useState<AppearanceTheme>(() => preference('appearance') === 'azure-light' ? 'azure-light' : 'azure-dark');
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => preference('themeMode') === 'classic' ? 'classic' : 'xianxia');
  const [backdrop, setBackdrop] = useState<BackdropId>(() => {
    const saved = preference('backdrop');
    return saved && Object.hasOwn(backdrops, saved) ? saved as BackdropId : 'starry-void';
  });
  const [route, setRoute] = useState(selection);
  const [hubPreset, setHubPreset] = useState<{ flow: 'flow2' | 'flow3' | null; boardSize?: BoardSize; key: number }>({
    flow: null,
    key: 0,
  });
  const [matchCodex, setMatchCodex] = useState<CodexTarget | null>(null);
  const codexDialogRef = useRef<HTMLDivElement | null>(null);
  const codexReturnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!matchCodex) {
      const previous = codexReturnFocusRef.current;
      codexReturnFocusRef.current = null;
      if (previous?.isConnected) previous.focus();
      return;
    }
    codexDialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMatchCodex(null);
        return;
      }
      if (event.key !== 'Tab' || !codexDialogRef.current) return;
      const focusables = getFocusableElements(codexDialogRef.current);
      if (focusables.length === 0) {
        event.preventDefault();
        codexDialogRef.current.focus();
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === codexDialogRef.current || !codexDialogRef.current.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !codexDialogRef.current.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [Boolean(matchCodex)]);

  useLayoutEffect(() => {
    document.documentElement.dataset.appearance = appearance;
    document.documentElement.classList.toggle('dark', appearance === 'azure-dark');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', appearance === 'azure-dark' ? '#080b10' : '#eaf2fa');
    try {
      localStorage.setItem('appearance', appearance);
      localStorage.setItem('backdrop', backdrop);
      localStorage.setItem('themeMode', themeMode);
    } catch { /* Preferences still apply for this visit. */ }
  }, [appearance, backdrop, themeMode]);

  useEffect(() => {
    const sync = () => {
      setMatchCodex(null);
      setRoute(selection());
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  function navigate(next: {
    id?: string | null;
    review?: boolean;
    move?: number;
    view?: 'codex' | 'insights' | null;
    section?: 'lessons' | 'pavilion';
    lessonId?: string;
    insightsTab?: InsightsTab;
    insightsGameId?: string;
  }) {
    const url = new URL(location.href);
    url.searchParams.delete('game');
    url.searchParams.delete('review');
    url.searchParams.delete('move');
    url.searchParams.delete('view');
    url.searchParams.delete('section');
    url.searchParams.delete('lesson');
    url.searchParams.delete('tab');
    url.searchParams.delete('focusGame');

    if (next.id) {
      url.searchParams.set('game', next.id);
      if (next.review) url.searchParams.set('review', '1');
      if (next.move !== undefined && Number.isInteger(next.move) && next.move >= 0) {
        url.searchParams.set('move', String(next.move));
      }
    } else if (next.view === 'codex') {
      url.searchParams.set('view', 'codex');
      if (next.section) url.searchParams.set('section', next.section);
      if (next.lessonId) url.searchParams.set('lesson', next.lessonId);
    } else if (next.view === 'insights') {
      url.searchParams.set('view', 'insights');
      if (next.insightsTab) url.searchParams.set('tab', next.insightsTab);
      if (next.insightsGameId) url.searchParams.set('focusGame', next.insightsGameId);
    }
    setMatchCodex(null);
    history.pushState(null, '', url);
    setRoute(selection());
  }

  function startGuidedFromCodex(options?: { readonly boardSize?: BoardSize }) {
    setMatchCodex(null);
    setHubPreset((prev) => ({ flow: 'flow2', boardSize: options?.boardSize ?? 9, key: prev.key + 1 }));
    navigate({ id: null, view: null });
  }

  if (route.id) {
    const returnToSanctuary = () => {
      setHubPreset((prev) => ({ flow: null, key: prev.key + 1 }));
      navigate({ id: null, view: null });
    };
    return (
      <>
        <div inert={Boolean(matchCodex) || undefined} className="h-dvh w-full min-w-0">
          <LazyViewBoundary
            label="Loading match…"
            resetKey={route.id}
            onBack={returnToSanctuary}
          >
            <MatchView
              key={route.id + '/' + route.review + '/' + (route.move ?? '')}
              gameId={route.id}
              initialReviewMode={route.review}
              initialMoveNumber={route.move}
              appearance={appearance}
              onAppearanceChange={setAppearance}
              backdrop={backdrop}
              onBackdropChange={setBackdrop}
              paused={Boolean(matchCodex)}
              onBackToSanctuary={returnToSanctuary}
              onOpenCodex={(target) => {
                if (!matchCodex && document.activeElement instanceof HTMLElement) {
                  codexReturnFocusRef.current = document.activeElement;
                }
                setMatchCodex(target ?? { section: 'lessons' });
              }}
            />
          </LazyViewBoundary>
        </div>
        {matchCodex && (
          <div
            ref={codexDialogRef}
            tabIndex={-1}
            data-codex-scroller="true"
            role="dialog"
            aria-modal="true"
            aria-label="Interactive Codex"
            className="fixed inset-0 z-[80] overflow-y-auto bg-[var(--bg-canvas)] outline-none"
          >
            <LazyViewBoundary
              label="Loading Interactive Codex…"
              resetKey={`${matchCodex.section ?? 'lessons'}:${matchCodex.lessonId ?? ''}`}
              backLabel="Close Codex"
              onBack={() => setMatchCodex(null)}
            >
              <CodexView
                appearance={appearance}
                onAppearanceChange={setAppearance}
                themeMode={matchCodex.themeMode ?? themeMode}
                onThemeModeChange={(next) => setMatchCodex((curr) => (curr ? { ...curr, themeMode: next } : curr))}
                initialSection={matchCodex.section}
                initialLessonId={matchCodex.lessonId}
                returnLabel="← Return to Match"
                onBack={() => setMatchCodex(null)}
                onStartGuidedTraining={startGuidedFromCodex}
              />
            </LazyViewBoundary>
          </div>
        )}
      </>
    );
  }

  if (route.view === 'codex') {
    const returnFromCodex = () => {
      setHubPreset((prev) => ({ flow: null, key: prev.key + 1 }));
      navigate({ id: null, view: null });
    };
    return (
      <LazyViewBoundary
        label="Loading Interactive Codex…"
        resetKey={`${route.section}:${route.lesson ?? ''}`}
        onBack={returnFromCodex}
      >
        <CodexView
          appearance={appearance}
          onAppearanceChange={setAppearance}
          themeMode={themeMode}
          onThemeModeChange={setThemeMode}
          initialSection={route.section}
          initialLessonId={route.lesson}
          onBack={returnFromCodex}
          onStartGuidedTraining={startGuidedFromCodex}
        />
      </LazyViewBoundary>
    );
  }

  if (route.view === 'insights') {
    const returnFromInsights = () => {
      setHubPreset((prev) => ({ flow: null, key: prev.key + 1 }));
      navigate({ id: null, view: null });
    };
    return (
      <LazyViewBoundary
        label="Loading Chronicle & Journal…"
        resetKey={`${route.insightsTab ?? 'home'}:${route.insightsGameId ?? ''}`}
        onBack={returnFromInsights}
      >
        <InsightsView
          appearance={appearance}
          onAppearanceChange={setAppearance}
          themeMode={themeMode}
          onThemeModeChange={setThemeMode}
          initialTab={route.insightsTab}
          initialGameId={route.insightsGameId}
          onBack={returnFromInsights}
          onOpenGame={(id, review, move) => navigate({ id, review, move })}
          onOpenCodex={(target) => navigate({ view: 'codex', section: target?.section, lessonId: target?.lessonId })}
        />
      </LazyViewBoundary>
    );
  }

  return (
    <EntryHub
      key={hubPreset.key}
      initialSetupFlow={hubPreset.flow}
      initialBoardSize={hubPreset.boardSize}
      themeMode={themeMode}
      onThemeModeChange={setThemeMode}
      appearance={appearance}
      onAppearanceChange={setAppearance}
      backdrop={backdrop}
      onBackdropChange={setBackdrop}
      onOpenCodex={(target) => navigate({ view: 'codex', section: target?.section, lessonId: target?.lessonId })}
      onOpenInsights={(target) =>
        navigate({ view: 'insights', insightsTab: target?.tab, insightsGameId: target?.gameId })
      }
      onOpenGame={(id, review, move) => navigate({ id, review, move })}
    />
  );
}
