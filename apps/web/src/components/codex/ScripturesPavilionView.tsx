import { useEffect, useRef, useState } from 'react';
import {
  MASTER_WISDOM_POOL, SCRIPTURE_CHAPTERS, WEIQI_GLOSSARY, WEIQI_HISTORY,
  type GlossaryEntry, type ReadingDepth, type ScriptureCategory, type ThemeMode,
} from '@dao-of-go/shared';
import { CODEX_LESSONS } from '../../codex/curriculum';

export interface ScripturesPavilionViewProps {
  readonly themeMode: ThemeMode;
  readonly depth: ReadingDepth;
  readonly initialChapterId?: string;
  readonly onOpenLesson: (id: string) => void;
}

const categories = {
  all: 'All', rules: 'Complete Rules', tactics: 'Tactics & Shapes', strategy: 'Strategy',
  glossary: '中文 Glossary', history: 'History', wisdom: 'Wisdom & Humor',
} as const satisfies Record<ScriptureCategory | 'all' | 'glossary' | 'history' | 'wisdom', string>;

const glossaryCategories = ['all', 'general', 'rules', 'tactics', 'strategy'] as const;
const lessonById = new Map(CODEX_LESSONS.map(lesson => [lesson.id, lesson]));

function searchable(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function Glossary({ depth, onOpenLesson }: Pick<ScripturesPavilionViewProps, 'depth' | 'onOpenLesson'>) {
  const [filter, setFilter] = useState<GlossaryEntry['category'] | 'all'>('all');
  const [query, setQuery] = useState('');
  const needle = searchable(query);
  const entries = WEIQI_GLOSSARY.filter(entry => (filter === 'all' || entry.category === filter)
    && [entry.hanzi, entry.pinyin, entry.japanese, entry.english, entry.simple, entry.comprehensive]
      .some(value => value && searchable(value).includes(needle)));
  return <section aria-label="中文 Glossary">
    <h2>中文 Glossary</h2>
    <label>Search terms and meanings
      <input type="search" value={query} placeholder="气, qi, liberty…" onChange={event => setQuery(event.target.value)}/>
    </label>
    <div className="pavilion-controls" role="group" aria-label="Glossary categories">
      {glossaryCategories.map(category => <button key={category} type="button" aria-pressed={filter === category}
        onClick={() => setFilter(category)}>{category[0]!.toUpperCase() + category.slice(1)}</button>)}
    </div>
    {entries.length === 0 && <p role="status">No matching terms. Try a different spelling or category.</p>}
    <div className="pavilion-grid">{entries.map(({ id, hanzi, pinyin, japanese, english, linkedLessonId, ...entry }) =>
      <article className="glass-card pavilion-card" key={id}>
        <h3><span lang="zh">{hanzi}</span> · {english}</h3>
        <p className="pavilion-meta"><span lang="zh-Latn">{pinyin}</span>
          {japanese && <> · Japanese: <span lang="ja">{japanese}</span></>}</p>
        <p>{entry[depth]}</p>
        {linkedLessonId && <button type="button" onClick={() => onOpenLesson(linkedLessonId)}>Try Lesson →</button>}
      </article>)}</div>
  </section>;
}

export function ScripturesPavilionView(props: ScripturesPavilionViewProps) {
  return <Library key={props.initialChapterId ?? 'all'} {...props}/>;
}

function Library({ themeMode, depth, initialChapterId, onOpenLesson }: ScripturesPavilionViewProps) {
  const targetChapter = SCRIPTURE_CHAPTERS.find(chapter => chapter.id === initialChapterId);
  const [category, setCategory] = useState<keyof typeof categories>(targetChapter?.category ?? 'all');
  const chapterHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (targetChapter) {
      chapterHeading.current?.focus({ preventScroll: true });
      chapterHeading.current?.scrollIntoView?.({ block: 'center' });
    }
  }, [targetChapter]);
  const chapters = SCRIPTURE_CHAPTERS.filter(chapter => category === 'all' || chapter.category === category);
  return <section className="pavilion">
    <h1>{themeMode === 'classic' ? 'Go Library & Compendium' : 'Scriptures Pavilion · 藏经阁'}</h1>
    <nav className="pavilion-controls" aria-label="Library categories">
      {(Object.keys(categories) as (keyof typeof categories)[]).map(key =>
        <button type="button" key={key} aria-pressed={category === key} onClick={() => setCategory(key)}>{categories[key]}</button>)}
    </nav>
    {chapters.map(chapter => <article className="glass-card pavilion-card" key={chapter.id}>
      <p className="pavilion-meta">{categories[chapter.category]}</p>
      <h2 ref={chapter === targetChapter ? chapterHeading : undefined} tabIndex={-1}>{chapter.title[themeMode]}</h2>
      <p>{chapter.subtitle[themeMode]}</p>
      {chapter.sections.map(section => <details key={section.heading.classic}>
        <summary>{section.heading[themeMode]}</summary>
        {section[depth].map(paragraph => <p key={paragraph}>{paragraph}</p>)}
        <aside className="pavilion-takeaway"><strong>Key takeaway</strong><p>{section.keyTakeaway[themeMode]}</p></aside>
      </details>)}
      <div className="pavilion-links">{chapter.linkedLessonIds.map(id =>
        <button type="button" key={id} onClick={() => onOpenLesson(id)}>{lessonById.get(id)?.title[themeMode]} · Try Interactive Lesson →</button>)}</div>
    </article>)}
    {(category === 'all' || category === 'glossary') && <Glossary depth={depth} onOpenLesson={onOpenLesson}/>}
    {(category === 'all' || category === 'history') && <section aria-label="History">
      <h2>History</h2>
      <ol className="pavilion-timeline">{WEIQI_HISTORY.map(epoch => <li key={epoch.id} className="glass-card pavilion-card">
        <p className="pavilion-meta">{epoch.era}</p><h3>{epoch.title[themeMode]}</h3>
        {epoch[depth].map(paragraph => <p key={paragraph}>{paragraph}</p>)}
      </li>)}</ol>
    </section>}
    {(category === 'all' || category === 'wisdom') && <section aria-label="Wisdom & Humor">
      <h2>Wisdom &amp; Humor</h2>
      <div className="pavilion-grid">{MASTER_WISDOM_POOL.map(entry => <article key={entry.id} className="glass-card pavilion-card">
        <p className="pavilion-meta">{entry.trigger}</p><h3>{entry.title[themeMode]}</h3>
        {entry.hanzi && <p lang="zh">{entry.hanzi}</p>}
        {entry.pinyin && <p lang="zh-Latn">{entry.pinyin}</p>}
        <blockquote>{entry.quote[themeMode]}</blockquote><p>{entry.explanation[themeMode][depth]}</p>
      </article>)}</div>
    </section>}
  </section>;
}
