import { useEffect, useState } from 'react';
import type { BoardSize, ReadingDepth, ThemeMode } from '@dao-of-go/shared';
import { CODEX_LESSONS, type LessonTier } from '../../codex/curriculum';
import type { AppearanceTheme } from '../entryTypes';
import { CodexBoard } from './CodexBoard';
import { ScripturesPavilionView } from './ScripturesPavilionView';

export interface CodexViewProps {
  readonly appearance: AppearanceTheme;
  readonly onAppearanceChange: (value: AppearanceTheme) => void;
  readonly themeMode: ThemeMode;
  readonly onThemeModeChange: (value: ThemeMode) => void;
  readonly initialSection?: 'lessons' | 'pavilion';
  readonly initialLessonId?: string;
  readonly returnLabel?: string;
  readonly onBack: () => void;
  readonly onStartGuidedTraining: (options?: { readonly boardSize?: BoardSize }) => void;
}

const tiers: readonly [LessonTier, string][] = [
  ['rules', '1. Complete Rules'], ['tactics', '2. Tactics & Shapes'], ['strategy', '3. Opening & Strategy'],
];
const masteryKey = 'dao-of-go:codex-mastered';

function readMastery(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(masteryKey) ?? '[]');
    return new Set(CODEX_LESSONS.filter(lesson => Array.isArray(saved) && saved.includes(lesson.id)).map(lesson => lesson.id));
  } catch { return new Set(); }
}

export function CodexView(props: CodexViewProps) {
  const { initialSection = 'lessons', initialLessonId, themeMode } = props;
  const [section, setSection] = useState(initialSection);
  const [lessonId, setLessonId] = useState(initialLessonId);
  const [depth, setDepth] = useState<ReadingDepth>('simple');
  const [mastered, setMastered] = useState(readMastery);
  const lesson = CODEX_LESSONS.find(item => item.id === lessonId) ?? CODEX_LESSONS[0]!;
  useEffect(() => {
    setSection(initialSection);
    setLessonId(initialLessonId);
  }, [initialSection, initialLessonId]);

  function openLesson(id: string) {
    setLessonId(id);
    setSection('lessons');
    window.scrollTo(0, 0);
    document.querySelector('[data-codex-scroller="true"]')?.scrollTo(0, 0);
  }
  function markMastered() {
    const next = new Set([...readMastery(), ...mastered, lesson.id]);
    setMastered(next);
    try { localStorage.setItem(masteryKey, JSON.stringify([...next])); } catch { /* Keep mastery in memory. */ }
  }
  const chapterId = initialLessonId && (CODEX_LESSONS.find(item => item.id === initialLessonId)?.scriptureChapterId ?? initialLessonId);
  const classic = themeMode === 'classic';
  const library = classic ? 'Go Library & Compendium' : 'Scriptures Pavilion';
  return <main className="codex-page" data-appearance={props.appearance}>
    <header className="codex-bar">
      <button onClick={props.onBack}>{props.returnLabel ?? (classic ? '← Back to Study Hall' : '← Back to Sanctuary')}</button>
      <nav aria-label="Codex section">
        <button aria-pressed={section === 'lessons'} onClick={() => setSection('lessons')}>Interactive Lessons</button>
        <button aria-pressed={section === 'pavilion'} onClick={() => setSection('pavilion')}>{library}</button>
      </nav>
      <div className="codex-preferences">
        <select aria-label="Reading depth" value={depth} onChange={event => setDepth(event.target.value as ReadingDepth)}>
          <option value="simple">Simple</option><option value="comprehensive">Comprehensive</option>
        </select>
        <select aria-label="Prose theme" value={themeMode} onChange={event => props.onThemeModeChange(event.target.value as ThemeMode)}>
          <option value="classic">Classic</option><option value="xianxia">Xianxia</option>
        </select>
        <select aria-label="Appearance" value={props.appearance} onChange={event => props.onAppearanceChange(event.target.value as AppearanceTheme)}>
          <option value="azure-dark">Azure Dark</option><option value="azure-light">Azure Light</option>
        </select>
      </div>
      <span className="codex-mastery">{mastered.size} / {CODEX_LESSONS.length} mastered</span>
    </header>
    {section === 'pavilion' ? <ScripturesPavilionView key={chapterId} initialChapterId={chapterId} themeMode={themeMode} depth={depth} onOpenLesson={openLesson}/>
      : <div className="codex-layout">
        <nav className="codex-index" aria-label="Lesson index">
          <label className="codex-picker">Choose a lesson<select value={lesson.id} onChange={event => openLesson(event.target.value)}>
            {tiers.map(([tier, label]) => <optgroup key={tier} label={label}>
              {CODEX_LESSONS.filter(item => item.tier === tier).map(item =>
                <option key={item.id} value={item.id}>{mastered.has(item.id) ? '✓ ' : ''}{item.title[themeMode]}</option>)}
            </optgroup>)}
          </select></label>
          <div className="codex-tier-list">{tiers.map(([tier, label]) => {
            const lessons = CODEX_LESSONS.filter(item => item.tier === tier);
            return <section key={tier}><h2>{label} ({lessons.length})</h2>{lessons.map(item =>
              <button key={item.id} aria-current={item.id === lesson.id ? 'step' : undefined} onClick={() => openLesson(item.id)}>
                {mastered.has(item.id) && <span aria-label="Mastered">✓ </span>}{item.title[themeMode]}</button>)}</section>;
          })}</div>
        </nav>
        <CodexBoard key={lesson.id} lesson={lesson} themeMode={themeMode} depth={depth} onMastered={markMastered}
          onNext={() => openLesson(CODEX_LESSONS[(CODEX_LESSONS.indexOf(lesson) + 1) % CODEX_LESSONS.length]!.id)}
          onStartGuidedTraining={props.onStartGuidedTraining}/>
      </div>}
  </main>;
}
