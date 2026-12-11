import { useEffect, useLayoutEffect, useState } from 'react';
import type { BoardSize, ThemeMode } from '@dao-of-go/shared';
import { MatchView } from './components/MatchView';
import { EntryHub } from './components/EntryHub';
import { CodexView } from './components/codex/CodexView';
import { backdrops } from './components/Flow2TutorSetup';
import type { AppearanceTheme, BackdropId } from './components/entryTypes';

interface CodexTarget {
  readonly section?: 'lessons' | 'pavilion';
  readonly lessonId?: string;
}

function preference(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function selection() {
  const query = new URLSearchParams(location.search);
  const game = query.get('game');
  const view = !game && query.get('view') === 'codex' ? 'codex' : null;
  const section = query.get('section') === 'pavilion' ? 'pavilion' : 'lessons';
  const lesson = query.get('lesson') ?? undefined;
  return { id: game, review: query.get('review') === '1', view, section, lesson } as const;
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

  function navigate(next: { id?: string | null; review?: boolean; view?: 'codex' | null; section?: 'lessons' | 'pavilion'; lessonId?: string }) {
    const url = new URL(location.href);
    if (next.id) {
      url.searchParams.set('game', next.id);
      if (next.review) url.searchParams.set('review', '1'); else url.searchParams.delete('review');
      url.searchParams.delete('view');
      url.searchParams.delete('section');
      url.searchParams.delete('lesson');
    } else if (next.view === 'codex') {
      url.searchParams.delete('game');
      url.searchParams.delete('review');
      url.searchParams.set('view', 'codex');
      if (next.section) url.searchParams.set('section', next.section); else url.searchParams.delete('section');
      if (next.lessonId) url.searchParams.set('lesson', next.lessonId); else url.searchParams.delete('lesson');
    } else {
      url.searchParams.delete('game');
      url.searchParams.delete('review');
      url.searchParams.delete('view');
      url.searchParams.delete('section');
      url.searchParams.delete('lesson');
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
    return (
      <>
        <MatchView
          key={route.id + '/' + route.review}
          gameId={route.id}
          initialReviewMode={route.review}
          appearance={appearance}
          onAppearanceChange={setAppearance}
          backdrop={backdrop}
          onBackdropChange={setBackdrop}
          onBackToSanctuary={() => {
            setHubPreset((prev) => ({ flow: null, key: prev.key + 1 }));
            navigate({ id: null, view: null });
          }}
          onOpenCodex={(target) => setMatchCodex(target ?? { section: 'lessons' })}
        />
        {matchCodex && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Interactive Codex"
            className="fixed inset-0 z-[80] overflow-y-auto bg-[var(--bg-canvas)]"
          >
            <CodexView
              appearance={appearance}
              onAppearanceChange={setAppearance}
              themeMode={themeMode}
              onThemeModeChange={setThemeMode}
              initialSection={matchCodex.section}
              initialLessonId={matchCodex.lessonId}
              returnLabel="← Return to Match"
              onBack={() => setMatchCodex(null)}
              onStartGuidedTraining={startGuidedFromCodex}
            />
          </div>
        )}
      </>
    );
  }

  if (route.view === 'codex') {
    return (
      <CodexView
        appearance={appearance}
        onAppearanceChange={setAppearance}
        themeMode={themeMode}
        onThemeModeChange={setThemeMode}
        initialSection={route.section}
        initialLessonId={route.lesson}
        onBack={() => {
          setHubPreset((prev) => ({ flow: null, key: prev.key + 1 }));
          navigate({ id: null, view: null });
        }}
        onStartGuidedTraining={startGuidedFromCodex}
      />
    );
  }

  return (
    <EntryHub
      key={hubPreset.key}
      initialSetupFlow={hubPreset.flow}
      initialBoardSize={hubPreset.boardSize}
      appearance={appearance}
      onAppearanceChange={setAppearance}
      backdrop={backdrop}
      onBackdropChange={setBackdrop}
      onOpenCodex={(target) => navigate({ view: 'codex', section: target?.section, lessonId: target?.lessonId })}
      onOpenGame={(id, review) => navigate({ id, review })}
    />
  );
}
