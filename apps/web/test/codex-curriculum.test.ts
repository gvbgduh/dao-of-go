import { describe, expect, it } from 'vitest';
import {
  createRulesConfig,
  GoGameSession,
  gtpToVertex,
  isVertexInBounds,
  oppositeColor,
} from '@dao-of-go/go-core';
import {
  MASTER_WISDOM_POOL,
  SCRIPTURE_CHAPTERS,
  selectSituationalWisdom,
  WEIQI_GLOSSARY,
  WEIQI_HISTORY,
} from '../../../packages/shared/src/scriptures.js';
import type { WisdomTrigger } from '../../../packages/shared/src/scriptures.js';
import { CODEX_LESSONS } from '../src/codex/curriculum';

const SPOILER_PATTERNS = [
  /yun\s*zhi/i,
  /master\s*seventh/i,
  /er\s*gen/i,
  /beyond\s+the\s+timescape/i,
  /ying\s*ke/i,
  /seven\s+blood\s+eyes/i,
  /xu\s*qing/i,
];

const XIANXIA_CLASSIC_FORBIDDEN = [
  /\bcultivat(?:ion|or|ing)\b/i,
  /\bdaoist\b/i,
  /\bdao\b/i,
  /qi\s*condensation/i,
  /nascent\s*soul/i,
  /fellow\s*daoist/i,
  /seventh[- ]peak/i,
  /(?:junior|senior)\s+(?:brother|sister)/i,
  /\bsect\b/i,
  /\bimmortal\b/i,
  /\btribulation\b/i,
  /\bjade\s*slip\b/i,
  /\bspirit\b/i,
  /\bdisciple\b/i,
];

function collectAllStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(collectAllStrings);
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(collectAllStrings);
  }
  return [];
}

function collectClassicStrings(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(collectClassicStrings);
  if (value && typeof value === 'object') {
    const out: string[] = [];
    for (const [key, nested] of Object.entries(value)) {
      if (key === 'classic') {
        out.push(...collectAllStrings(nested));
      } else {
        out.push(...collectClassicStrings(nested));
      }
    }
    return out;
  }
  return [];
}

describe('Interactive Codex curriculum (M5-2)', () => {
  it('contains 22 ordered lessons across all 3 tiers and all 3 board sizes', () => {
    expect(CODEX_LESSONS).toHaveLength(22);
    expect(CODEX_LESSONS.map((l) => l.order)).toEqual(
      Array.from({ length: 22 }, (_, idx) => idx + 1),
    );

    const ids = new Set(CODEX_LESSONS.map((l) => l.id));
    expect(ids.size).toBe(22);

    expect(CODEX_LESSONS.filter((l) => l.tier === 'rules')).toHaveLength(6);
    expect(CODEX_LESSONS.filter((l) => l.tier === 'tactics')).toHaveLength(11);
    expect(CODEX_LESSONS.filter((l) => l.tier === 'strategy')).toHaveLength(5);

    const sizes = new Set(CODEX_LESSONS.map((l) => l.boardSize));
    expect(sizes).toEqual(new Set([9, 13, 19]));
  });

  it('starts with the canonical 9x9 capture-opener matching Flow 1 preview', () => {
    const opener = CODEX_LESSONS[0];
    expect(opener?.id).toBe('capture-opener');
    expect(opener?.boardSize).toBe(9);
    expect(opener?.initialPlayer).toBe('B');
    expect(opener?.initialStones).toContainEqual({ color: 'W', vertex: [4, 4] });
    expect(opener?.steps[0]?.acceptedMoves).toEqual(['E4']);
  });

  it('replays every single one of the 22 lessons deterministically with GoGameSession', () => {
    for (const lesson of CODEX_LESSONS) {
      expect(lesson.steps.length).toBeGreaterThanOrEqual(1);

      const seenVertices = new Set<string>();
      for (const stone of lesson.initialStones) {
        expect(isVertexInBounds(stone.vertex, lesson.boardSize)).toBe(true);
        const key = `${stone.vertex[0]},${stone.vertex[1]}`;
        expect(seenVertices.has(key)).toBe(false);
        seenVertices.add(key);
      }

      const rules = createRulesConfig({
        boardSize: lesson.boardSize,
        initialStones: lesson.initialStones,
        initialPlayer: lesson.initialPlayer,
      });

      const mainSession = GoGameSession.create(rules);
      expect(mainSession.getCurrentTurn()).toBe(lesson.initialPlayer);

      for (const step of lesson.steps) {
        expect(step.acceptedMoves.length).toBeGreaterThanOrEqual(1);
        expect(step.acceptedMoves).toContain(step.hintCoord);

        for (const markerList of [step.showLibertiesAt, step.atariAt, step.highlightCoords]) {
          if (!markerList) continue;
          for (const gtp of markerList) {
            const v = gtpToVertex(gtp, lesson.boardSize);
            expect(v).not.toBeNull();
          }
        }

        // Verify EVERY accepted move (and any opponentReply after it) is 100% legal
        const prefixMoves = mainSession.getMoves();
        for (const altCoord of step.acceptedMoves) {
          const branch = GoGameSession.replayFromPrefix(rules, prefixMoves);
          const turn = branch.getCurrentTurn();
          const altResult = branch.playGtp(turn, altCoord);
          expect(altResult.ok, `${lesson.id} accepted move ${altCoord} failed`).toBe(true);

          if (step.opponentReply) {
            const replyResult = branch.playGtp(oppositeColor(turn), step.opponentReply);
            expect(
              replyResult.ok,
              `${lesson.id} reply ${step.opponentReply} after ${altCoord} failed`,
            ).toBe(true);
          }
        }

        // Advance main session along hintCoord + opponentReply
        const turn = mainSession.getCurrentTurn();
        const hintResult = mainSession.playGtp(turn, step.hintCoord);
        expect(hintResult.ok).toBe(true);
        if (step.opponentReply) {
          const replyResult = mainSession.playGtp(oppositeColor(turn), step.opponentReply);
          expect(replyResult.ok).toBe(true);
        }
      }
    }
  });

  it('verifies capture counts, suicide, ko, and scoring semantics on key lessons', () => {
    const captureTargets: Record<string, { readonly stepIndex: number; readonly minCaptures: number }> = {
      'capture-opener': { stepIndex: 0, minCaptures: 1 },
      'intersections-and-liberties': { stepIndex: 0, minCaptures: 2 },
      'suicide-capture-exception': { stepIndex: 0, minCaptures: 2 },
      'false-eye-kill': { stepIndex: 1, minCaptures: 8 },
      'ladder-chase': { stepIndex: 2, minCaptures: 3 },
      'ladder-breaker': { stepIndex: 1, minCaptures: 2 },
      'net-geta': { stepIndex: 1, minCaptures: 2 },
      'snapback-tesuji': { stepIndex: 1, minCaptures: 5 },
      'snapback-throw-in': { stepIndex: 1, minCaptures: 5 },
      'cut-and-connect': { stepIndex: 1, minCaptures: 2 },
      'ponnuki-diamond': { stepIndex: 0, minCaptures: 1 },
    };

    for (const [lessonId, expected] of Object.entries(captureTargets)) {
      const lesson = CODEX_LESSONS.find((l) => l.id === lessonId);
      expect(lesson).toBeDefined();
      if (!lesson) continue;

      const session = GoGameSession.create(
        createRulesConfig({
          boardSize: lesson.boardSize,
          initialStones: lesson.initialStones,
          initialPlayer: lesson.initialPlayer,
        }),
      );

      for (let i = 0; i < lesson.steps.length; i += 1) {
        const step = lesson.steps[i];
        if (!step) continue;
        const moveRes = session.playGtp(session.getCurrentTurn(), step.hintCoord);
        expect(moveRes.ok).toBe(true);
        if (i === expected.stepIndex && moveRes.ok) {
          expect(moveRes.move.capturedCount).toBeGreaterThanOrEqual(expected.minCaptures);
        }
        if (step.opponentReply) {
          const repRes = session.playGtp(session.getCurrentTurn(), step.opponentReply);
          expect(repRes.ok).toBe(true);
        }
      }
    }

    // Suicide lesson: J1 is illegal suicide, A9 captures 2
    const suicideLesson = CODEX_LESSONS.find((l) => l.id === 'suicide-capture-exception')!;
    const suicideSession = GoGameSession.create(
      createRulesConfig({
        boardSize: suicideLesson.boardSize,
        initialStones: suicideLesson.initialStones,
        initialPlayer: suicideLesson.initialPlayer,
      }),
    );
    const illegalSuicide = suicideSession.playGtp('B', 'J1');
    expect(illegalSuicide).toMatchObject({ ok: false, reason: 'suicide' });

    // Ko lesson: D5 is illegal ko on step 3
    const koLesson = CODEX_LESSONS.find((l) => l.id === 'ko-rule')!;
    const koSession = GoGameSession.create(
      createRulesConfig({
        boardSize: koLesson.boardSize,
        initialStones: koLesson.initialStones,
        initialPlayer: koLesson.initialPlayer,
      }),
    );
    expect(koSession.playGtp('B', 'D5').ok).toBe(true);
    expect(koSession.playGtp('W', 'H7').ok).toBe(true);
    expect(koSession.playGtp('B', 'J6').ok).toBe(true);
    expect(koSession.playGtp('W', 'E5').ok).toBe(true);
    expect(koSession.playGtp('B', 'D5')).toMatchObject({ ok: false, reason: 'ko' });
    expect(koSession.playGtp('B', 'B2').ok).toBe(true);

    // Area scoring lesson: 2 consecutive passes enter scoring
    const scoringLesson = CODEX_LESSONS.find((l) => l.id === 'area-scoring')!;
    const scoringSession = GoGameSession.create(
      createRulesConfig({
        boardSize: scoringLesson.boardSize,
        initialStones: scoringLesson.initialStones,
        initialPlayer: scoringLesson.initialPlayer,
      }),
    );
    expect(scoringSession.playGtp('B', 'D5').ok).toBe(true);
    expect(scoringSession.playGtp('W', 'pass').ok).toBe(true);
    const secondPass = scoringSession.playGtp('B', 'pass');
    expect(secondPass).toMatchObject({ ok: true, enteredScoring: true });

    // Snapback lesson: B9 in step 1 is suicide; D9 -> W B9 -> B A9 captures 5
    const snapLesson = CODEX_LESSONS.find((l) => l.id === 'snapback-tesuji')!;
    const snapSession = GoGameSession.create(
      createRulesConfig({
        boardSize: snapLesson.boardSize,
        initialStones: snapLesson.initialStones,
        initialPlayer: snapLesson.initialPlayer,
      }),
    );
    expect(snapSession.playGtp('B', 'B9')).toMatchObject({ ok: false, reason: 'suicide' });

    // Kosumi lesson: E6 forms diagonal kosumi, W E5 wedges, B D6 connects
    const kosumiLesson = CODEX_LESSONS.find((l) => l.id === 'kosumi-diagonal')!;
    expect(kosumiLesson.steps).toHaveLength(2);
    expect(kosumiLesson.steps[0]?.acceptedMoves).toEqual(['E6']);
    expect(kosumiLesson.steps[0]?.opponentReply).toBe('E5');
    expect(kosumiLesson.steps[1]?.acceptedMoves).toEqual(['D6']);

    // Ponnuki lesson: F5 captures single interior stone E5, W G5 presses, follow-ups legal
    const ponnukiLesson = CODEX_LESSONS.find((l) => l.id === 'ponnuki-diamond')!;
    expect(ponnukiLesson.steps).toHaveLength(2);
    expect(ponnukiLesson.steps[0]?.acceptedMoves).toEqual(['F5']);
    expect(ponnukiLesson.steps[0]?.opponentReply).toBe('G5');
    expect(ponnukiLesson.steps[1]?.acceptedMoves).toEqual(['G6', 'G4', 'F6', 'F4']);

    // Throw-in snapback lesson: B F9 -> W E9 -> B F9 captures 5 and emits 'snapback'; wrong B E9 lets W connect at F9
    const throwSnapLesson = CODEX_LESSONS.find((l) => l.id === 'snapback-throw-in')!;
    const tsSession = GoGameSession.create(
      createRulesConfig({
        boardSize: throwSnapLesson.boardSize,
        initialStones: throwSnapLesson.initialStones,
        initialPlayer: throwSnapLesson.initialPlayer,
      }),
    );
    expect(tsSession.playGtp('B', 'F9').ok).toBe(true);
    expect(tsSession.playGtp('W', 'E9').ok).toBe(true);
    const tsFinal = tsSession.playGtp('B', 'F9');
    expect(tsFinal.ok).toBe(true);
    if (tsFinal.ok) {
      expect(tsFinal.move.capturedCount).toBe(5);
      expect(tsFinal.tacticalFacts.summary).toContain('snapback');
    }
    const wrongSession = GoGameSession.create(
      createRulesConfig({
        boardSize: throwSnapLesson.boardSize,
        initialStones: throwSnapLesson.initialStones,
        initialPlayer: throwSnapLesson.initialPlayer,
      }),
    );
    expect(wrongSession.playGtp('B', 'E9').ok).toBe(true);
    const wConnect = wrongSession.playGtp('W', 'F9');
    expect(wConnect.ok).toBe(true);
    if (wConnect.ok) {
      expect(wConnect.move.capturedCount).toBe(1);
    }
  });
});

describe('Scriptures Pavilion reference data & cross-links (M5-2b)', () => {
  it('links all lessons and chapters symmetrically and validates glossary lesson IDs', () => {
    expect(SCRIPTURE_CHAPTERS).toHaveLength(8);
    expect(WEIQI_GLOSSARY.length).toBeGreaterThanOrEqual(25);
    expect(WEIQI_HISTORY).toHaveLength(4);
    expect(MASTER_WISDOM_POOL.length).toBeGreaterThanOrEqual(16);

    const chapterMap = new Map(SCRIPTURE_CHAPTERS.map((c) => [c.id, c]));
    const lessonIds = new Set(CODEX_LESSONS.map((l) => l.id));

    for (const lesson of CODEX_LESSONS) {
      const chapter = chapterMap.get(lesson.scriptureChapterId);
      expect(chapter, `Missing chapter ${lesson.scriptureChapterId} for ${lesson.id}`).toBeDefined();
      expect(chapter?.linkedLessonIds).toContain(lesson.id);
    }

    for (const chapter of SCRIPTURE_CHAPTERS) {
      expect(chapter.sections.length).toBeGreaterThanOrEqual(2);
      for (const linkedId of chapter.linkedLessonIds) {
        expect(lessonIds.has(linkedId), `Unknown linkedLessonId ${linkedId}`).toBe(true);
      }
    }

    for (const entry of WEIQI_GLOSSARY) {
      if (entry.linkedLessonId) {
        expect(lessonIds.has(entry.linkedLessonId), `Unknown glossary lesson ${entry.linkedLessonId}`).toBe(true);
      }
    }

    expect(WEIQI_GLOSSARY.find((e) => e.id === 'xiaojian')?.linkedLessonId).toBe('kosumi-diagonal');
    expect(WEIQI_GLOSSARY.find((e) => e.id === 'bahua')?.linkedLessonId).toBe('ponnuki-diamond');
  });

  it('selects situational wisdom deterministically for every trigger', () => {
    const triggers: readonly WisdomTrigger[] = [
      'opening',
      'atari',
      'blunder',
      'brilliant',
      'ko',
      'ladder',
      'endgame',
      'general',
    ];

    for (const trigger of triggers) {
      const a = selectSituationalWisdom({ trigger, theme: 'xianxia', turnNumber: 5 });
      const b = selectSituationalWisdom({ trigger, theme: 'classic', turnNumber: 5 });
      expect(a.id).toBe(b.id);
      expect(a.trigger).toBe(trigger);
    }
  });

  it('contains zero spoilers anywhere and zero cultivation jargon in classic copy', () => {
    const allTexts = [
      ...collectAllStrings(SCRIPTURE_CHAPTERS),
      ...collectAllStrings(WEIQI_GLOSSARY),
      ...collectAllStrings(WEIQI_HISTORY),
      ...collectAllStrings(MASTER_WISDOM_POOL),
      ...collectAllStrings(CODEX_LESSONS),
    ];

    for (const text of allTexts) {
      for (const pattern of SPOILER_PATTERNS) {
        expect(text, `Spoiler match ${pattern} in "${text}"`).not.toMatch(pattern);
      }
    }

    const classicTexts = [
      ...collectClassicStrings(SCRIPTURE_CHAPTERS),
      ...collectClassicStrings(WEIQI_HISTORY),
      ...collectClassicStrings(MASTER_WISDOM_POOL),
      ...collectClassicStrings(CODEX_LESSONS),
      ...collectAllStrings(WEIQI_GLOSSARY),
    ];

    for (const text of classicTexts) {
      for (const pattern of XIANXIA_CLASSIC_FORBIDDEN) {
        expect(text, `Cultivation jargon ${pattern} in classic text: "${text}"`).not.toMatch(pattern);
      }
    }
  });
});
