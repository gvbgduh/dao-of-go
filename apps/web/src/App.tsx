import { useEffect, useLayoutEffect, useState } from 'react';
import { MatchView } from './components/MatchView';
import { EntryHub } from './components/EntryHub';
import { backdrops } from './components/Flow2TutorSetup';
import type { AppearanceTheme, BackdropId } from './components/entryTypes';

function preference(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function selection() {
  const query = new URLSearchParams(location.search);
  return { id: query.get('game'), review: query.get('review') === '1' };
}

export function App() {
  const [appearance, setAppearance] = useState<AppearanceTheme>(() => preference('appearance') === 'azure-light' ? 'azure-light' : 'azure-dark');
  const [backdrop, setBackdrop] = useState<BackdropId>(() => {
    const saved = preference('backdrop');
    return saved && Object.hasOwn(backdrops, saved) ? saved as BackdropId : 'starry-void';
  });
  const [game, setGame] = useState(selection);
  useLayoutEffect(() => {
    document.documentElement.dataset.appearance = appearance;
    document.documentElement.classList.toggle('dark', appearance === 'azure-dark');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', appearance === 'azure-dark' ? '#080b10' : '#eaf2fa');
    try { localStorage.setItem('appearance', appearance); localStorage.setItem('backdrop', backdrop); } catch { /* Preferences still apply for this visit. */ }
  }, [appearance, backdrop]);
  useEffect(() => {
    const sync = () => setGame(selection());
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  function navigate(id: string | null, review: boolean) {
    const url = new URL(location.href);
    if (id) url.searchParams.set('game', id); else url.searchParams.delete('game');
    if (review) url.searchParams.set('review', '1'); else url.searchParams.delete('review');
    history.pushState(null, '', url);
    setGame(selection());
  }
  if (game.id) return <MatchView key={game.id + '/' + game.review} gameId={game.id} initialReviewMode={game.review}
    appearance={appearance} onAppearanceChange={setAppearance} backdrop={backdrop} onBackdropChange={setBackdrop}
    onBackToSanctuary={() => navigate(null, false)}/>;
  return <EntryHub appearance={appearance} onAppearanceChange={setAppearance} backdrop={backdrop} onBackdropChange={setBackdrop} onOpenGame={navigate}/>;
}
