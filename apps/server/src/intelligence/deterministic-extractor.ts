import crypto from 'node:crypto';
import { GoGameSession } from '@dao-of-go/go-core';
import {
  DEFAULT_SPOILER_SETTINGS,
  GO_CONCEPT_RUBRIC,
  getPersonaById,
  type AlternativeMove,
  type BanterEntry,
  type BoardSize,
  type CuratedRosterCatalog,
  type GameCoachingDigest,
  type GameConceptObservation,
  type GamePatternHighlight,
  type GamePhaseSummary,
  type GameRecommendationMetrics,
  type GameStrongMoment,
  type GameTurningPoint,
  type GoConceptId,
  type GoShapePatternId,
  type HumanSLProfile,
  type JournalCandidateItem,
  type MoveQuality,
  type PersonaMemoryItem,
  type PostGameDiscussionSummary,
  type PostGameReflectionExchange,
  type RulesetPreset,
  type StoneColor,
  type StoredGame,
  type ThemeMode,
  type TurnRecord,
} from '@dao-of-go/shared';
import {
  containsSpoilerOrLoreTerms,
  filterEligibleHistory,
  textContainsXianxiaTerms,
} from '../ai/fellow-daoists-bridge.js';

export interface ExtractedTurnEvidence {
  readonly turnId: string;
  readonly turnNumber: number;
  readonly moveNumber: number;
  readonly color: StoneColor;
  readonly coord: string;
  readonly capturedCount: number;
  readonly isPass: boolean;
  readonly moveQuality: MoveQuality | null;
  readonly scoreLoss: number | null;
  readonly winrateAfter: number | null;
  readonly tacticalSummary: string;
  readonly concepts: readonly GoConceptId[];
  readonly detectedPatterns?: readonly GoShapePatternId[];
  readonly assisted: boolean | null;
  readonly explicitAccepted: boolean;
  readonly independentSound: boolean;
  readonly isEvaluated?: boolean;
  readonly humanSLProfile?: HumanSLProfile;
  readonly topAlternatives: readonly AlternativeMove[];
  readonly boardSnapshotJson: string;
}

export interface ExplicitJournalRequest {
  readonly sourceArtifactId: string;
  readonly targetEntryId: string;
  readonly moveNumber: number | null;
  readonly conceptTags: readonly GoConceptId[];
  readonly boardSnapshot: string | null;
  readonly playerNote: string;
  readonly relevantDialogue: string;
  readonly mentorReflection: string | null;
  readonly theme: ThemeMode;
  readonly spoilerEligible: boolean;
}

export interface ExtractedGameEvidence {
  readonly gameId: string;
  readonly gameRevision: number;
  readonly gameplayFingerprint: string;
  readonly boardSize: BoardSize;
  readonly rulesetPreset: RulesetPreset;
  readonly personaId: string;
  readonly humanSLProfile: HumanSLProfile;
  readonly theme: ThemeMode;
  readonly spoilerEligible: boolean;
  readonly terminalReason: string;
  readonly finalResultLabel: string | null;
  readonly recommendationMetrics: GameRecommendationMetrics;
  readonly turnEvidences: readonly ExtractedTurnEvidence[];
  readonly turningPoints: readonly GameTurningPoint[];
  readonly strongMoments: readonly GameStrongMoment[];
  readonly conceptObservations: readonly GameConceptObservation[];
  readonly notablePatterns: readonly GamePatternHighlight[];
  readonly explicitJournalRequests: readonly ExplicitJournalRequest[];
  readonly inGameDiscoveryHighlights: readonly string[];
  readonly undoStats?: {
    readonly undoCount: number;
    readonly undoneTurnCount: number;
    readonly nonDefaultAiPickCount: number;
  };
  readonly postGameDiscussion?: PostGameDiscussionSummary;
  readonly coachingDigest: GameCoachingDigest;
  readonly journalCandidates: readonly JournalCandidateItem[];
  readonly personaMoments: readonly PersonaMemoryItem[];
  readonly deterministicSummary: string;
}

const GTP_COORD_EXTRACT_RE = /\b([A-HJ-T](?:1[0-9]|[1-9]))\b/gi;

const BOILERPLATE_REVIEW_PATTERNS: readonly RegExp[] = [
  /^please give me a structured review of this game\b/i,
  /^(?:senior sister|master|coach|teacher|elder)?[,:\s]*(?:please\s+)?(?:give me a |can you give (?:me )?a )?(?:brief |short |structured )?(?:review|recap|summary)(?: of)?(?: this| the)? game(?:\s+without\s+move\s+details)?[.!?]*$/i,
  /^please explain the tactical reason behind the assessment for turn \d+/i,
];

export function isBoilerplateReviewPrompt(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return BOILERPLATE_REVIEW_PATTERNS.some((re) => re.test(trimmed));
}

function parseGtpCoordsXY(gtpCoord: string | null | undefined, boardSize: BoardSize): readonly [number, number] | null {
  if (!gtpCoord) return null;
  const upper = gtpCoord.trim().toUpperCase();
  if (!upper || upper === 'PASS') return null;
  const cols = 'ABCDEFGHJKLMNOPQRST';
  const colIdx = cols.indexOf(upper[0] ?? '');
  const rowNum = Number(upper.slice(1));
  if (colIdx < 0 || colIdx >= boardSize || !Number.isInteger(rowNum) || rowNum < 1 || rowNum > boardSize) {
    return null;
  }
  return [colIdx, rowNum - 1];
}

function manhattanDistance(a: readonly [number, number], b: readonly [number, number]): number {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
}

function extractInBoundsCoords(text: string, boardSize: BoardSize): readonly string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(GTP_COORD_EXTRACT_RE)) {
    const raw = match[1]?.toUpperCase();
    if (!raw || seen.has(raw)) continue;
    if (!parseGtpCoordsXY(raw, boardSize)) continue;
    seen.add(raw);
    found.push(raw);
  }
  return found;
}

export const EXTRACTOR_CLASSIFIER_VERSION = 'm9-extractor-v5';
const LEGACY_CLASSIFIER_VERSIONS: readonly string[] = [
  'm9-extractor-v1',
  'm9-extractor-v2',
  'm9-extractor-v3',
  'm9-extractor-v4',
];

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Replaces curated Xianxia persona names/titles with their Classic counterparts
 * case-insensitively (preferring `preferredPersonaId` when two personas share a
 * display name such as mentor vs. opponent variants).
 */
export function projectClassicPersonaNames(
  text: string,
  catalog: CuratedRosterCatalog,
  preferredPersonaId?: string | null,
): string {
  if (!text) return text;
  const allPersonas = [...catalog.mentors, ...catalog.opponents];
  const preferred = preferredPersonaId
    ? allPersonas.find((p) => p.id === preferredPersonaId)
    : undefined;
  const ordered = preferred
    ? [preferred, ...allPersonas.filter((p) => p.id !== preferred.id)]
    : allPersonas;
  const replacements = new Map<string, string>();
  for (const persona of ordered) {
    const target = persona.classicCounterpartName;
    if (persona.name && persona.name !== target) {
      const k = persona.name.toLowerCase();
      if (!replacements.has(k)) replacements.set(k, target);
    }
    if (persona.title && persona.title !== target && persona.title !== persona.name) {
      const k = persona.title.toLowerCase();
      if (!replacements.has(k)) replacements.set(k, target);
    }
  }
  const sorted = Array.from(replacements.entries()).sort((a, b) => b[0].length - a[0].length);
  let out = text;
  for (const [fromLower, to] of sorted) {
    const re = new RegExp(escapeRegExpLiteral(fromLower), 'gi');
    if (re.test(out)) {
      out = out.replace(re, to);
    }
  }
  return out;
}

/**
 * Returns true only when private player reflections/history may safely be sent
 * to the configured provider. `ollama_local` is treated as private ONLY when
 * `OLLAMA_BASE_URL` resolves to a loopback host.
 */
export function isPrivateHistorySharingAllowed(providerId: string | undefined): boolean {
  if (!providerId) return false;
  if (providerId === 'offline_demo') return true;
  if (process.env.DAO_OF_GO_SHARE_PRIVATE_HISTORY_WITH_EXTERNAL_LLM === 'true') return true;
  if (providerId === 'ollama_local') {
    const rawUrl = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Detects KataGo terminal/endgame pass scoring anomalies where the root score
 * lead barely changed (< 0.8 pts) yet move-level scoreLoss reports a large
 * blunder (>= 2.0 pts). Midgame passes are never treated as scoring anomalies.
 */
export function isPassScoringAnomaly(
  turn: Pick<TurnRecord, 'playerMoveGtp' | 'playerMoveNumber' | 'turnNumber' | 'aiMoveGtp' | 'playerAssessment'>,
  options?: {
    readonly endgamePhaseStart?: number;
    readonly isLastTurn?: boolean;
    readonly enteredScoring?: boolean;
  },
): boolean {
  const isPass = turn.playerMoveGtp.trim().toLowerCase() === 'pass';
  const pa = turn.playerAssessment;
  if (!isPass || !pa) return false;
  const inEndgame =
    options === undefined
      ? true
      : options.enteredScoring === true ||
        options.isLastTurn === true ||
        (options.endgamePhaseStart !== undefined &&
          turn.playerMoveNumber >= options.endgamePhaseStart);
  if (!inEndgame) return false;
  const scoreLoss = pa.scoreLoss ?? 0;
  if (scoreLoss < 2.0 || pa.rootScoreSwing === null) return false;
  if (Math.abs(pa.rootScoreSwing) < 0.8) return true;
  if (options?.enteredScoring !== true) return false;

  const decidedSameSide =
    typeof pa.winrateBefore === 'number' &&
    typeof pa.winrateAfter === 'number' &&
    ((pa.winrateBefore >= 0.98 && pa.winrateAfter >= 0.98) ||
      (pa.winrateBefore <= 0.02 && pa.winrateAfter <= 0.02));
  return decidedSameSide && Math.abs(pa.rootScoreSwing) <= Math.max(3.5, scoreLoss * 0.15);
}

function summarizePhase(
  turns: ReadonlyArray<{ readonly isEvaluated: boolean; readonly sound: boolean }>,
): GamePhaseSummary {
  const evaluated = turns.filter((t) => t.isEvaluated);
  const soundCount = evaluated.filter((t) => t.sound).length;
  return {
    turns: evaluated.length,
    soundCount,
    soundRate: evaluated.length > 0 ? Number((soundCount / evaluated.length).toFixed(2)) : null,
  };
}

/**
 * Computes a stable hash of canonical gameplay & extractor inputs (rules, moves,
 * scoring, full assessments/tactical facts/top alternatives, recommendation
 * telemetry, undo summary, and classifier version), explicitly excluding
 * post-game banter and revision bookkeeping so post-game Ask chats do not
 * invalidate the core game analysis.
 */
export function computeGameplayFingerprint(
  game: StoredGame,
  classifierVersion: string = EXTRACTOR_CLASSIFIER_VERSION,
): string {
  const undoCount = game.undoneBranches?.length ?? 0;
  const undoneTurns = (game.undoneBranches ?? []).reduce(
    (sum, b) => sum + b.undoneTurns.length,
    0,
  );
  const canonical = {
    classifierVersion,
    rules: {
      boardSize: game.rules.boardSize,
      rulesetPreset: game.rules.rulesetPreset ?? 'chinese',
      komi: game.rules.komi,
      handicap: game.rules.handicap,
      initialPlayer: game.rules.initialPlayer,
      initialStones: game.rules.initialStones,
    },
    phase: game.phase,
    terminalReason: game.terminalReason ?? null,
    finalScore: game.finalScore,
    deadStoneVertices: game.deadStoneVertices,
    settings: {
      personaId: game.settings.personaId,
      humanSLProfile: game.settings.humanSLProfile,
      theme: game.settings.theme,
      spoilersEnabled: (game.settings.spoilerSettings ?? DEFAULT_SPOILER_SETTINGS).spoilersEnabled === true,
    },
    moves: game.moves.map((m) => [m.moveNumber, m.color, m.gtpCoord, m.capturedCount]),
    turns: game.turns.map((t) => [
      t.turnId,
      t.turnNumber,
      t.playerMoveNumber,
      t.playerMoveGtp,
      t.playerCapturedCount,
      t.playerAssessment
        ? {
            moveQuality: t.playerAssessment.moveQuality,
            scoreLoss: t.playerAssessment.scoreLoss,
            winrateAfter: t.playerAssessment.winrateAfter,
            rootScoreSwing: t.playerAssessment.rootScoreSwing,
            unknownReason: t.playerAssessment.unknownReason,
            tacticalFacts: t.playerAssessment.tacticalFacts,
            topAlts: t.playerAssessment.topPlayerAlternatives
              .slice(0, 3)
              .map((a) => [a.gtpCoord, a.scoreLead, a.winrate]),
          }
        : null,
      t.recommendationTelemetry
        ? {
            available: t.recommendationTelemetry.available,
            shownAtCommit: t.recommendationTelemetry.shownAtCommit,
            revealedDuringTurn: t.recommendationTelemetry.revealedDuringTurn,
            countShown: t.recommendationTelemetry.countShown,
            matchedShownCoord: t.recommendationTelemetry.matchedShownCoord ?? null,
            moveSource: t.recommendationTelemetry.moveSource,
            source: t.recommendationTelemetry.source,
          }
        : null,
      t.candidateSelectionTelemetry?.pickedNonDefault ?? null,
    ]),
    undoSummary: { count: undoCount, undoneTurns },
  };
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 24);
}

/**
 * Matches an exercise's saved gameplay fingerprint against the current extractor
 * version or known legacy classifier versions of the exact unchanged board,
 * moves, assessments, telemetry, and undo summary.
 */
export function matchesExerciseGameplayFingerprint(
  game: StoredGame,
  storedFingerprint: string,
): boolean {
  if (computeGameplayFingerprint(game, EXTRACTOR_CLASSIFIER_VERSION) === storedFingerprint) {
    return true;
  }
  return LEGACY_CLASSIFIER_VERSIONS.some(
    (ver) => computeGameplayFingerprint(game, ver) === storedFingerprint,
  );
}

export function extractPostGameDiscussion(input: {
  readonly game: StoredGame;
  readonly eligibleBanter: readonly BanterEntry[];
}): PostGameDiscussionSummary | undefined {
  const { game, eligibleBanter } = input;
  const lastTurnRev = Math.max(0, ...game.turns.map((t) => t.gameRevision));
  const lastTurnNum = Math.max(0, ...game.turns.map((t) => t.turnNumber));

  // Prefer the latest transition into `finished` from revisionCheckpoints so Asks
  // made during play or scoring are never misclassified as post-game reflections.
  let finalizedAtRev: number | null = null;
  for (let i = game.revisionCheckpoints.length - 1; i >= 0; i--) {
    const cp = game.revisionCheckpoints[i]!;
    const prev = i > 0 ? game.revisionCheckpoints[i - 1] : undefined;
    if (cp.phase === 'finished' && (!prev || prev.phase !== 'finished')) {
      finalizedAtRev = cp.gameRevision;
      break;
    }
  }

  const seenTurnIds = new Set<string>();
  const postAsks = eligibleBanter
    .filter((b) => {
      if (b.speakerRole !== 'player' || !b.turnId.startsWith('ask_')) return false;
      if (finalizedAtRev !== null) {
        return b.gameRevision > finalizedAtRev;
      }
      return b.gameRevision > lastTurnRev && b.turnNumber >= lastTurnNum;
    })
    .sort((a, b) => a.gameRevision - b.gameRevision || a.createdAt.localeCompare(b.createdAt))
    .filter((b) => {
      if (seenTurnIds.has(b.turnId)) return false;
      seenTurnIds.add(b.turnId);
      return true;
    });

  if (postAsks.length === 0) return undefined;

  let hasStructuredReviewAsk = false;
  const playerReflections: PostGameReflectionExchange[] = [];
  for (const ask of postAsks) {
    if (isBoilerplateReviewPrompt(ask.message)) {
      hasStructuredReviewAsk = true;
      continue;
    }
    const trimmed = ask.message.trim();
    if (trimmed.length < 12) continue;
    const reply = eligibleBanter.find(
      (b) => b.turnId === ask.turnId && b.speakerRole === 'ai',
    );
    const mentionedCoords = extractInBoundsCoords(trimmed, game.rules.boardSize);
    playerReflections.push({
      askTurnId: ask.turnId,
      gameRevision: ask.gameRevision,
      playerMessage: trimmed,
      aiReplyExcerpt: reply ? reply.message.trim().slice(0, 280) : null,
      ...(mentionedCoords.length > 0 ? { mentionedCoords } : {}),
      createdAt: ask.createdAt,
    });
  }

  return {
    exchangeCount: postAsks.length,
    latestAskRevision: postAsks[postAsks.length - 1]!.gameRevision,
    hasStructuredReviewAsk,
    playerReflections: playerReflections.slice(-8),
  };
}

const SOUND_QUALITIES = new Set<MoveQuality>(['brilliant', 'good']);

export function isMoveSound(turn: Pick<TurnRecord, 'playerAssessment'>): boolean {
  const pa = turn.playerAssessment;
  if (!pa) return false;
  if (pa.moveQuality && SOUND_QUALITIES.has(pa.moveQuality)) return true;
  if (pa.scoreLoss !== null && pa.scoreLoss <= 0.8 && pa.moveQuality !== 'mistake' && pa.moveQuality !== 'blunder') {
    return true;
  }
  return false;
}

function parseEdgeDistance(gtpCoord: string, boardSize: BoardSize): number | null {
  const upper = gtpCoord.trim().toUpperCase();
  if (!upper || upper === 'PASS') return null;
  const cols = 'ABCDEFGHJKLMNOPQRST';
  const colIdx = cols.indexOf(upper[0] ?? '');
  const rowNum = Number(upper.slice(1));
  if (colIdx < 0 || colIdx >= boardSize || !Number.isInteger(rowNum) || rowNum < 1 || rowNum > boardSize) {
    return null;
  }
  const xDist = Math.min(colIdx, boardSize - 1 - colIdx);
  const yDist = Math.min(rowNum - 1, boardSize - rowNum);
  return Math.min(xDist, yDist);
}

const SHAPE_PATTERN_LABELS: Record<GoShapePatternId, string> = {
  ponnuki: 'Ponnuki',
  kosumi: 'Kosumi',
  tigers_mouth: "Tiger's Mouth",
  bamboo_joint: 'Bamboo Joint',
  empty_triangle: 'Empty Triangle',
  contact_hane: 'Contact Hane',
  snapback: 'Snapback',
};

const SHAPE_PATTERN_CODEX_LINKS: Partial<Record<GoShapePatternId, string>> = {
  ponnuki: 'ponnuki-diamond',
  kosumi: 'kosumi-diagonal',
  snapback: 'snapback-tesuji',
  tigers_mouth: 'good-vs-bad-shapes',
  bamboo_joint: 'good-vs-bad-shapes',
  empty_triangle: 'good-vs-bad-shapes',
};

const SHAPE_PATTERN_SUMMARIES: Record<GoShapePatternId, string> = {
  ponnuki: 'Four-stone diamond formed by capturing a single interior stone, radiating outward thickness in all directions.',
  kosumi: 'Flexible diagonal step keeping mutual support while preserving room to expand.',
  tigers_mouth: 'Three stones cradling an empty point where an enemy move steps straight into atari.',
  bamboo_joint: 'Two parallel pairs separated by a single line, strongly connected through miai.',
  empty_triangle: 'Three stones bent around an empty point; typically heavy unless forced tactically.',
  contact_hane: 'Direct diagonal turn against an opposing stone during active midgame fighting.',
  snapback: 'Snapback recapture sequence (throw-in self-atari immediately recaptured in a multi-stone swing).',
};

const SHAPE_PATTERN_PRIORITY: readonly GoShapePatternId[] = [
  'ponnuki',
  'snapback',
  'kosumi',
  'bamboo_joint',
  'tigers_mouth',
  'empty_triangle',
];

export function inferConceptTagsFromText(text: string): readonly GoConceptId[] {
  const lower = text.toLowerCase();
  const tags: GoConceptId[] = [];
  const add = (id: GoConceptId) => {
    if (!tags.includes(id)) tags.push(id);
  };
  if (/\b(?:ponnuki|kosumi|diamond|bamboo|tiger'?s?\s*mouth|empty\s+triangle|shape|hane)\b/.test(lower)) {
    add('shape_efficiency');
  }
  if (/\b(?:two\s+eyes?|double\s+eyes?|false\s+eye|eyes?|alive|dead|immortal|suicide)\b/.test(lower)) {
    add('life_death_eyes');
  }
  if (/\b(?:ko|superko|recapture|repeat(?:ing)?\s+(?:a\s+)?(?:board\s+)?position)\b/.test(lower)) {
    add('ko_tactics');
  }
  if (/\b(?:snapback|throw[- ]?in|sacrific|trade[- ]?off)\b/.test(lower)) {
    add('sacrifice_trade');
  }
  if (/\b(?:atari|libert(?:y|ies)|captur)\b/.test(lower)) {
    add('liberties_atari');
  }
  if (/\b(?:cut|cutting|connect|seam|ladder|net|geta)\b/.test(lower)) {
    add('connection_cut');
  }
  if (/\b(?:sente|gote|tenuki|initiative|urgent|elsewhere)\b/.test(lower)) {
    add('initiative_sente');
  }
  if (/\b(?:endgame|pass(?:ing)?|scor(?:e|ing)|count(?:ing)?|dame|border)\b/.test(lower)) {
    add('endgame_counting');
  }
  if (/\b(?:territory|influence|moyo|framework|thickness)\b/.test(lower)) {
    add('territory_influence');
  }
  return tags.slice(0, 5);
}

export function detectJournalSaveIntent(message: string): {
  readonly matched: boolean;
  readonly target: 'previous_ai' | 'current_exchange';
} {
  const clean = message.trim();
  if (!clean || !/\bjournal\b/i.test(clean)) {
    return { matched: false, target: 'current_exchange' };
  }
  const negated = /\b(?:don'?t|do\s+not|never|shouldn'?t|should\s+not|no\s+need\s+to)\b[\s\S]{0,28}\b(?:go|save|add|put|log|record|journal)\b/i.test(clean);
  if (negated) {
    return { matched: false, target: 'current_exchange' };
  }
  const matched =
    /\b(?:should\s+(?:go|be\s+saved|be\s+added|make\s+it)\s+(?:in|into|to)|go(?:es)?\s+into|(?:save|add|put|record|log|bookmark)\b[\s\S]{0,60}\b(?:in|into|to))\s+(?:the\s+|my\s+)?journal\b/i.test(clean) ||
    /\bjournal\s+(?:this|that)\b/i.test(clean);
  if (!matched) {
    return { matched: false, target: 'current_exchange' };
  }
  const isPrevious =
    /\b(?:prev(?:ious)?|prior|last|earlier|above|that\s+(?:response|reply|message|explanation))\b/i.test(clean);
  return { matched: true, target: isPrevious ? 'previous_ai' : 'current_exchange' };
}

export function detectBoardShapePatterns(input: {
  readonly boardSize: BoardSize;
  readonly signMapBefore?: readonly (readonly (-1 | 0 | 1)[])[] | null;
  readonly signMapAfter: readonly (readonly (-1 | 0 | 1)[])[];
  readonly gtpCoord: string;
  readonly color: StoneColor;
  readonly capturedCount: number;
  readonly inMidgame: boolean;
}): readonly GoShapePatternId[] {
  const { boardSize, signMapBefore, signMapAfter, gtpCoord, color, capturedCount, inMidgame } = input;
  if (signMapAfter.length !== boardSize) return [];
  const parsedXY = parseGtpCoordsXY(gtpCoord, boardSize);
  if (!parsedXY) return [];
  const x = parsedXY[0];
  const y = boardSize - 1 - parsedXY[1];
  const c: -1 | 1 = color === 'B' ? 1 : -1;
  const opp: -1 | 1 = c === 1 ? -1 : 1;
  const at = (cx: number, cy: number): -1 | 0 | 1 | null => {
    if (cx < 0 || cx >= boardSize || cy < 0 || cy >= boardSize) return null;
    const val = signMapAfter[cy]?.[cx];
    return val === -1 || val === 0 || val === 1 ? val : null;
  };
  const atBefore = (cx: number, cy: number): -1 | 0 | 1 | null => {
    if (!signMapBefore || signMapBefore.length !== boardSize) return null;
    if (cx < 0 || cx >= boardSize || cy < 0 || cy >= boardSize) return null;
    const val = signMapBefore[cy]?.[cx];
    return val === -1 || val === 0 || val === 1 ? val : null;
  };
  if (at(x, y) !== c) return [];

  const patterns: GoShapePatternId[] = [];
  const add = (p: GoShapePatternId) => {
    if (!patterns.includes(p)) patterns.push(p);
  };

  const dirs: ReadonlyArray<readonly [number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  // Ponnuki: capture of 1 strictly interior enemy stone leaving a 4-stone friendly diamond.
  if (capturedCount === 1) {
    for (const [dx, dy] of dirs) {
      const ex = x + dx;
      const ey = y + dy;
      if (ex <= 0 || ex >= boardSize - 1 || ey <= 0 || ey >= boardSize - 1) continue;
      if (at(ex, ey) !== 0) continue;
      if (signMapBefore && atBefore(ex, ey) !== opp) continue;
      if (dirs.every(([ndx, ndy]) => at(ex + ndx, ey + ndy) === c)) {
        add('ponnuki');
        break;
      }
    }
  }

  // Empty triangle: any in-bounds 2x2 block containing (x, y) with 3 friendly + 1 empty (non-capture).
  if (capturedCount === 0) {
    outerEmptyTri:
    for (let bx = x - 1; bx <= x; bx += 1) {
      for (let by = y - 1; by <= y; by += 1) {
        if (bx < 0 || by < 0 || bx + 1 >= boardSize || by + 1 >= boardSize) continue;
        let friendly = 0;
        let empty = 0;
        for (let dx = 0; dx <= 1; dx += 1) {
          for (let dy = 0; dy <= 1; dy += 1) {
            const v = at(bx + dx, by + dy);
            if (v === c) friendly += 1;
            else if (v === 0) empty += 1;
          }
        }
        if (friendly === 3 && empty === 1) {
          add('empty_triangle');
          break outerEmptyTri;
        }
      }
    }
  }

  // Tiger's mouth: strictly interior empty orthogonal neighbor surrounded by 3 friendly + 1 non-friendly.
  for (const [dx, dy] of dirs) {
    const ex = x + dx;
    const ey = y + dy;
    if (ex <= 0 || ex >= boardSize - 1 || ey <= 0 || ey >= boardSize - 1) continue;
    if (at(ex, ey) !== 0) continue;
    let friendly = 0;
    let nonFriendly = 0;
    for (const [ndx, ndy] of dirs) {
      const v = at(ex + ndx, ey + ndy);
      if (v === c) friendly += 1;
      else if (v === 0 || v === opp) nonFriendly += 1;
    }
    if (friendly === 3 && nonFriendly === 1) {
      const diagA = at(x - dy, y - dx);
      const diagB = at(x + dy, y + dx);
      if (diagA !== c || diagB !== c) {
        add('tigers_mouth');
        break;
      }
    }
  }

  // Bamboo joint: horizontal 3x2 ([c, 0, c] x 2 rows) or vertical 2x3 ([c, c] / [0, 0] / [c, c]).
  let foundBamboo = false;
  for (let bx = x - 2; bx <= x && !foundBamboo; bx += 1) {
    for (let by = y - 1; by <= y && !foundBamboo; by += 1) {
      if (bx < 0 || by < 0 || bx + 2 >= boardSize || by + 1 >= boardSize) continue;
      if (
        at(bx, by) === c &&
        at(bx + 1, by) === 0 &&
        at(bx + 2, by) === c &&
        at(bx, by + 1) === c &&
        at(bx + 1, by + 1) === 0 &&
        at(bx + 2, by + 1) === c
      ) {
        add('bamboo_joint');
        foundBamboo = true;
      }
    }
  }
  for (let bx = x - 1; bx <= x && !foundBamboo; bx += 1) {
    for (let by = y - 2; by <= y && !foundBamboo; by += 1) {
      if (bx < 0 || by < 0 || bx + 1 >= boardSize || by + 2 >= boardSize) continue;
      if (
        at(bx, by) === c &&
        at(bx + 1, by) === c &&
        at(bx, by + 1) === 0 &&
        at(bx + 1, by + 1) === 0 &&
        at(bx, by + 2) === c &&
        at(bx + 1, by + 2) === c
      ) {
        add('bamboo_joint');
        foundBamboo = true;
      }
    }
  }

  // Kosumi (diagonal move): 0 orthogonal friendly, >= 1 diagonal friendly with >= 1 shared empty intersection,
  // and either an opponent stone within Chebyshev distance <= 2 OR >= 2 diagonal friendly stones (diagonal mesh).
  let orthoFriendly = 0;
  const orthoOpponents: Array<readonly [number, number, number, number]> = [];
  for (const [dx, dy] of dirs) {
    const v = at(x + dx, y + dy);
    if (v === c) orthoFriendly += 1;
    else if (v === opp) orthoOpponents.push([x + dx, y + dy, dx, dy]);
  }
  if (orthoFriendly === 0 && orthoOpponents.length === 0) {
    const diagOffsets: ReadonlyArray<readonly [number, number]> = [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ];
    let diagFriendlyWithOpenShared = 0;
    let totalDiagFriendly = 0;
    for (const [dx, dy] of diagOffsets) {
      if (at(x + dx, y + dy) === c) {
        totalDiagFriendly += 1;
        if (at(x + dx, y) === 0 || at(x, y + dy) === 0) {
          diagFriendlyWithOpenShared += 1;
        }
      }
    }
    if (diagFriendlyWithOpenShared >= 1) {
      let hasNearbyOpp = false;
      for (let ox = x - 2; ox <= x + 2 && !hasNearbyOpp; ox += 1) {
        for (let oy = y - 2; oy <= y + 2 && !hasNearbyOpp; oy += 1) {
          if (ox === x && oy === y) continue;
          if (at(ox, oy) === opp) hasNearbyOpp = true;
        }
      }
      if (hasNearbyOpp || totalDiagFriendly >= 2) {
        add('kosumi');
      }
    }
  }

  // Contact hane (midgame): 0 orthogonal friendly, >= 1 orthogonal opponent, >= 1 diagonal friendly adjacent to that opponent.
  if (inMidgame && orthoFriendly === 0 && orthoOpponents.length > 0) {
    for (const [ox, oy, dx, dy] of orthoOpponents) {
      if (at(ox + dy, oy + dx) === c || at(ox - dy, oy - dx) === c) {
        add('contact_hane');
        break;
      }
    }
  }

  return patterns;
}

export function detectBoardShapeSignal(input: {
  readonly boardSize: BoardSize;
  readonly signMapBefore?: readonly (readonly (-1 | 0 | 1)[])[] | null;
  readonly signMapAfter: readonly (readonly (-1 | 0 | 1)[])[];
  readonly gtpCoord: string;
  readonly color: StoneColor;
  readonly capturedCount: number;
  readonly inMidgame: boolean;
}): boolean {
  return detectBoardShapePatterns(input).length > 0;
}

export function classifyMoveConcepts(input: {
  readonly boardSize: BoardSize;
  readonly moveNumber: number;
  readonly turn: TurnRecord;
  readonly prevOpponentGtp?: string | null;
  readonly signMapBefore?: readonly (readonly (-1 | 0 | 1)[])[] | null;
  readonly signMapAfter?: readonly (readonly (-1 | 0 | 1)[])[] | null;
}): readonly GoConceptId[] {
  const { boardSize, moveNumber, turn, prevOpponentGtp, signMapBefore, signMapAfter } = input;
  const pa = turn.playerAssessment;
  const summary = (pa?.tacticalFacts.summary ?? '').toLowerCase();
  const isPass = turn.playerMoveGtp.trim().toLowerCase() === 'pass';
  const concepts = new Set<GoConceptId>();

  if (pa?.tacticalFacts.isKoCapture || summary.includes('ko')) {
    concepts.add('ko_tactics');
  }
  if (
    !isPass &&
    (pa?.tacticalFacts.isSelfAtari ||
      (pa?.tacticalFacts.adjacentAtariCount ?? 0) > 0 ||
      (pa !== null && pa.tacticalFacts.placedGroupLiberties <= 2) ||
      turn.playerCapturedCount > 0 ||
      summary.includes('atari'))
  ) {
    concepts.add('liberties_atari');
  }

  const openingCutoff = boardSize === 9 ? 10 : boardSize === 13 ? 16 : 24;
  const endgameStart = boardSize === 9 ? 46 : boardSize === 13 ? 90 : 160;
  if (!isPass && moveNumber <= openingCutoff) {
    concepts.add('opening_direction');
  }
  if (isPass || moveNumber >= endgameStart) {
    concepts.add('endgame_counting');
  }

  if (
    summary.includes('cut') ||
    summary.includes('connect') ||
    summary.includes('split') ||
    (pa?.tacticalFacts.adjacentAtariCount ?? 0) >= 1
  ) {
    concepts.add('connection_cut');
  }

  if (
    summary.includes('eye') ||
    summary.includes('vital') ||
    summary.includes('alive') ||
    (!isPass &&
      pa !== null &&
      moveNumber > openingCutoff &&
      pa.tacticalFacts.placedGroupLiberties <= 2 &&
      turn.playerCapturedCount === 0)
  ) {
    concepts.add('life_death_eyes');
  }

  if (
    (pa?.tacticalFacts.isSelfAtari && turn.playerCapturedCount > 0) ||
    summary.includes('snapback') ||
    summary.includes('sacrific')
  ) {
    concepts.add('sacrifice_trade');
  }

  const edgeDist = parseEdgeDistance(turn.playerMoveGtp, boardSize);
  if (
    !isPass &&
    ((edgeDist !== null && edgeDist >= 2 && edgeDist <= 3 && moveNumber <= openingCutoff + 8) ||
      summary.includes('territory') ||
      summary.includes('influence') ||
      summary.includes('moyo') ||
      summary.includes('thickness') ||
      summary.includes('framework'))
  ) {
    concepts.add('territory_influence');
  }

  const hasExplicitInitiativeText =
    summary.includes('sente') ||
    summary.includes('tenuki') ||
    summary.includes('initiative') ||
    summary.includes('urgent') ||
    summary.includes('elsewhere');
  let hasGeometricTenuki = false;
  if (!isPass && moveNumber > openingCutoff && moveNumber < endgameStart) {
    const prevXY = parseGtpCoordsXY(prevOpponentGtp, boardSize);
    const playedXY = parseGtpCoordsXY(turn.playerMoveGtp, boardSize);
    if (prevXY && playedXY) {
      const tenukiDist = boardSize === 9 ? 4 : boardSize === 13 ? 5 : 6;
      const playedDist = manhattanDistance(playedXY, prevXY);
      const topAltXY = parseGtpCoordsXY(pa?.topPlayerAlternatives[0]?.gtpCoord, boardSize);
      const topAltDist = topAltXY ? manhattanDistance(topAltXY, prevXY) : -1;
      if (playedDist >= tenukiDist || (playedDist <= 2 && topAltDist >= tenukiDist)) {
        hasGeometricTenuki = true;
      }
    }
  }
  if (
    hasExplicitInitiativeText ||
    hasGeometricTenuki ||
    (pa?.moveQuality === 'brilliant' && (pa.tacticalFacts.adjacentAtariCount ?? 0) > 0)
  ) {
    concepts.add('initiative_sente');
  }

  const hasShapeKeyword =
    summary.includes('shape') ||
    summary.includes('triangle') ||
    summary.includes('tiger') ||
    summary.includes('bamboo') ||
    summary.includes('kosumi') ||
    summary.includes('ponnuki') ||
    summary.includes('hane') ||
    summary.includes('stretch') ||
    summary.includes('base') ||
    summary.includes('heavy');
  const hasGeometricShape =
    !isPass &&
    signMapAfter != null &&
    detectBoardShapeSignal({
      boardSize,
      signMapBefore,
      signMapAfter,
      gtpCoord: turn.playerMoveGtp,
      color: turn.playerColor,
      capturedCount: turn.playerCapturedCount,
      inMidgame: moveNumber > openingCutoff && moveNumber < endgameStart,
    });
  if (!isPass && (hasShapeKeyword || hasGeometricShape)) {
    concepts.add('shape_efficiency');
  }

  return Array.from(concepts);
}

function buildCompactBoardSnapshot(session: GoGameSession, lastCoord: string | null): string {
  const size = session.rules.boardSize;
  const signMap = session.getSignMap();
  const black: string[] = [];
  const white: string[] = [];
  const cols = 'ABCDEFGHJKLMNOPQRST';

  for (let y = 0; y < size; y++) {
    const row = signMap[y];
    if (!row) continue;
    for (let x = 0; x < size; x++) {
      const sign = row[x];
      if (sign !== 1 && sign !== -1) continue;
      const gtp = `${cols[x]}${size - y}`;
      if (sign === 1) black.push(gtp);
      else white.push(gtp);
    }
  }

  return JSON.stringify({
    boardSize: size,
    moveNumber: session.getMoves().length,
    nextTurn: session.getCurrentTurn(),
    lastCoord,
    B: black,
    W: white,
  });
}

function formatFinalResultLabel(game: StoredGame): string | null {
  if (!game.finalScore) {
    return game.terminalReason ? game.terminalReason : null;
  }
  if (game.finalScore.winner === 'Draw') return 'Draw';
  return `${game.finalScore.winner}+${game.finalScore.margin}`;
}

function formatConceptName(conceptId: GoConceptId | undefined, theme: ThemeMode): string {
  if (!conceptId) return theme === 'classic' ? 'Shape & Balance' : 'Stone Shape';
  const entry = GO_CONCEPT_RUBRIC.find((r) => r.id === conceptId);
  if (!entry) return conceptId.replace(/_/g, ' ');
  return theme === 'classic' ? entry.classicLabel : entry.label;
}

function classifyGameOutcome(game: StoredGame): {
  readonly outcome: 'win' | 'loss' | 'draw' | 'neutral';
  readonly resultLabel: string | null;
} {
  const resultLabel = formatFinalResultLabel(game);
  if (game.settings.opponentMode === 'human_local') {
    return { outcome: 'neutral', resultLabel };
  }
  const playerColor = game.settings.playerColor ?? 'B';
  if (game.finalScore) {
    if (game.finalScore.winner === 'Draw') {
      return { outcome: 'draw', resultLabel };
    }
    return {
      outcome: game.finalScore.winner === playerColor ? 'win' : 'loss',
      resultLabel,
    };
  }
  return { outcome: 'neutral', resultLabel };
}

function isBanterEligibleForExtraction(
  text: string,
  theme: ThemeMode,
  spoilersEnabled: boolean,
  catalog?: CuratedRosterCatalog,
): boolean {
  if (!text.trim()) return false;
  if (theme === 'classic' && textContainsXianxiaTerms(text)) return false;
  if (catalog && (!spoilersEnabled || theme === 'classic') && containsSpoilerOrLoreTerms(text, catalog)) {
    return false;
  }
  return true;
}

export function extractGameEvidence(
  game: StoredGame,
  catalog?: CuratedRosterCatalog,
): ExtractedGameEvidence {
  const theme = game.settings.theme;
  const spoilerSettings = game.settings.spoilerSettings ?? DEFAULT_SPOILER_SETTINGS;
  const spoilersAllowed = theme === 'xianxia' && spoilerSettings.spoilersEnabled === true;

  // Replay moves incrementally so turning points and journal candidates carry exact board snapshots.
  const snapshotsByMoveNumber = new Map<number, string>();
  const signMapsByMoveNumber = new Map<number, readonly (readonly (-1 | 0 | 1)[])[]>();
  const replayedSnapbacks: Array<{ readonly moveNumber: number; readonly coord: string }> = [];
  const replayedSnapbackMoveNums = new Set<number>();
  const replaySession = GoGameSession.create(game.rules);
  snapshotsByMoveNumber.set(0, buildCompactBoardSnapshot(replaySession, null));
  signMapsByMoveNumber.set(0, replaySession.getSignMap().map((row) => [...row]));
  for (const move of game.moves) {
    const res = replaySession.playVertex(move.color, move.vertex);
    if (!res.ok) {
      throw new Error(
        `Failed replaying move #${move.moveNumber} during extraction for "${game.gameId}": ${res.message}`,
      );
    }
    if (res.tacticalFacts.summary.toLowerCase().includes('snapback')) {
      replayedSnapbacks.push({ moveNumber: move.moveNumber, coord: move.gtpCoord });
      replayedSnapbackMoveNums.add(move.moveNumber);
    }
    if (replaySession.getPhase() === 'scoring' && move.moveNumber < game.moves.length) {
      replaySession.disputeScoring();
    }
    snapshotsByMoveNumber.set(move.moveNumber, buildCompactBoardSnapshot(replaySession, move.gtpCoord));
    signMapsByMoveNumber.set(move.moveNumber, replaySession.getSignMap().map((row) => [...row]));
  }

  let evaluatedTurns = 0;
  let assistedTurns = 0;
  let unassistedTurns = 0;
  let unknownTurns = 0;
  let explicitAcceptedTurns = 0;
  let independentSoundTurns = 0;
  let assistedLossSum = 0;
  let assistedLossCount = 0;
  let unassistedLossSum = 0;
  let unassistedLossCount = 0;
  let passAnomalyCount = 0;
  let urgencyClusterCount = 0;
  let peakLead: { readonly moveNumber: number; readonly scoreLead: number } | null = null;
  const totalMovesForPhase = game.moves.length;
  const openingPhaseEnd =
    totalMovesForPhase > 0 ? Math.max(6, Math.round(totalMovesForPhase * 0.3)) : 16;
  const endgamePhaseStart =
    totalMovesForPhase > 0 ? Math.max(openingPhaseEnd + 1, Math.round(totalMovesForPhase * 0.72)) : 40;
  const phaseBuckets: Record<
    'opening' | 'middle' | 'endgame',
    Array<{ readonly isEvaluated: boolean; readonly sound: boolean }>
  > = { opening: [], middle: [], endgame: [] };

  const conceptStats = new Map<
    GoConceptId,
    {
      observations: number;
      soundCount: number;
      slipCount: number;
      unassistedObservations: number;
      unassistedSoundCount: number;
      assistedObservations: number;
      assistedSoundCount: number;
      evaluatedObservations: number;
      unassistedEvaluatedObservations: number;
      assistedEvaluatedObservations: number;
      exampleMoveNumbers: number[];
    }
  >();

  const turnEvidences: ExtractedTurnEvidence[] = [];

  for (const turn of game.turns) {
    const pa = turn.playerAssessment;
    const isEvaluated = Boolean(
      pa && pa.unknownReason !== 'offline_demo' && pa.unknownReason !== 'no_katago',
    );
    const rt = turn.recommendationTelemetry;
    const assisted: boolean | null =
      rt === undefined || rt.source === 'unknown'
        ? null
        : rt.shownAtCommit || rt.revealedDuringTurn;

    const isPass = turn.playerMoveGtp.trim().toLowerCase() === 'pass';
    const isLastTurn = turn.turnNumber === game.turns[game.turns.length - 1]?.turnNumber;
    const enteredScoring =
      isPass &&
      isLastTurn &&
      turn.aiMoveGtp === null &&
      (game.phase === 'scoring' || game.phase === 'finished') &&
      game.moves.length === turn.playerMoveNumber;
    const passAnomaly =
      isEvaluated &&
      isPassScoringAnomaly(turn, {
        endgamePhaseStart,
        isLastTurn,
        enteredScoring,
      });
    if (passAnomaly) passAnomalyCount += 1;

    const effectiveScoreLoss: number | null =
      pa && passAnomaly && pa.rootScoreSwing !== null
        ? Math.max(0, Number((-pa.rootScoreSwing).toFixed(3)))
        : (pa?.scoreLoss ?? null);
    const effectiveMoveQuality: MoveQuality | null = passAnomaly ? 'good' : (pa?.moveQuality ?? null);

    const explicitAccepted =
      assisted === true &&
      (rt?.moveSource === 'recommendation_chip' || rt?.matchedShownCoord === true);
    const sound = isEvaluated && (passAnomaly || isMoveSound(turn));
    const independentSound = assisted === false && sound;

    if (assisted === true) {
      assistedTurns += 1;
      if (explicitAccepted) explicitAcceptedTurns += 1;
    } else if (assisted === false) {
      unassistedTurns += 1;
      if (independentSound) independentSoundTurns += 1;
    } else {
      unknownTurns += 1;
    }

    if (isEvaluated && pa) {
      evaluatedTurns += 1;
      if (effectiveScoreLoss !== null) {
        if (assisted === true) {
          assistedLossSum += effectiveScoreLoss;
          assistedLossCount += 1;
        } else if (assisted === false) {
          unassistedLossSum += effectiveScoreLoss;
          unassistedLossCount += 1;
        }
      }
      if (
        !isPass &&
        pa.scoreLeadAfter !== null &&
        (peakLead === null || pa.scoreLeadAfter > peakLead.scoreLead)
      ) {
        peakLead = {
          moveNumber: turn.playerMoveNumber,
          scoreLead: Number(pa.scoreLeadAfter.toFixed(1)),
        };
      }
      if (!isPass && (effectiveScoreLoss ?? 0) >= 2.5) {
        const playedXY = parseGtpCoordsXY(turn.playerMoveGtp, game.rules.boardSize);
        const topAltXY = parseGtpCoordsXY(pa.topPlayerAlternatives[0]?.gtpCoord, game.rules.boardSize);
        const urgencyDist = game.rules.boardSize === 9 ? 3 : game.rules.boardSize === 13 ? 4 : 5;
        if (playedXY && topAltXY && manhattanDistance(playedXY, topAltXY) >= urgencyDist) {
          urgencyClusterCount += 1;
        }
      }
    }

    const phaseBucket =
      turn.playerMoveNumber <= openingPhaseEnd
        ? phaseBuckets.opening
        : turn.playerMoveNumber >= endgamePhaseStart
          ? phaseBuckets.endgame
          : phaseBuckets.middle;
    phaseBucket.push({ isEvaluated, sound });

    const prevMove =
      turn.playerMoveNumber >= 2 ? game.moves[turn.playerMoveNumber - 2] : undefined;
    const signMapBefore = signMapsByMoveNumber.get(turn.playerMoveNumber - 1) ?? null;
    const signMapAfter = signMapsByMoveNumber.get(turn.playerMoveNumber) ?? null;
    const openingCutoffForPatterns = game.rules.boardSize === 9 ? 10 : game.rules.boardSize === 13 ? 16 : 24;
    const endgameStartForPatterns = game.rules.boardSize === 9 ? 46 : game.rules.boardSize === 13 ? 90 : 160;
    const rawPatterns =
      !isPass && signMapAfter
        ? detectBoardShapePatterns({
            boardSize: game.rules.boardSize,
            signMapBefore,
            signMapAfter,
            gtpCoord: turn.playerMoveGtp,
            color: turn.playerColor,
            capturedCount: turn.playerCapturedCount,
            inMidgame: turn.playerMoveNumber > openingCutoffForPatterns && turn.playerMoveNumber < endgameStartForPatterns,
          })
        : [];
    const paSummaryLower = (pa?.tacticalFacts.summary ?? '').toLowerCase();
    const isSnapback =
      replayedSnapbackMoveNums.has(turn.playerMoveNumber) ||
      paSummaryLower.includes('snapback');
    const detectedPatterns: readonly GoShapePatternId[] =
      isSnapback && !rawPatterns.includes('snapback')
        ? [...rawPatterns, 'snapback']
        : rawPatterns;
    const concepts = classifyMoveConcepts({
      boardSize: game.rules.boardSize,
      moveNumber: turn.playerMoveNumber,
      turn,
      prevOpponentGtp: prevMove && prevMove.color !== turn.playerColor ? prevMove.gtpCoord : null,
      signMapBefore,
      signMapAfter,
    });
    const baseTacticalSummary = pa?.tacticalFacts.summary ?? 'Standard board progression';
    const baseLower = baseTacticalSummary.toLowerCase();
    const patternTagAdditions = detectedPatterns
      .filter((p) => p !== 'contact_hane')
      .map((p) => SHAPE_PATTERN_LABELS[p].toLowerCase())
      .filter((lbl) => !baseLower.includes(lbl));
    const tacticalSummary =
      patternTagAdditions.length > 0
        ? `${baseTacticalSummary}, ${patternTagAdditions.join(', ')}`
        : baseTacticalSummary;
    const isSlip =
      isEvaluated &&
      !passAnomaly &&
      (effectiveMoveQuality === 'mistake' ||
        effectiveMoveQuality === 'blunder' ||
        effectiveMoveQuality === 'inaccuracy' ||
        (effectiveScoreLoss ?? 0) >= 1.5);

    for (const conceptId of concepts) {
      const bucket = conceptStats.get(conceptId) ?? {
        observations: 0,
        soundCount: 0,
        slipCount: 0,
        unassistedObservations: 0,
        unassistedSoundCount: 0,
        assistedObservations: 0,
        assistedSoundCount: 0,
        evaluatedObservations: 0,
        unassistedEvaluatedObservations: 0,
        assistedEvaluatedObservations: 0,
        exampleMoveNumbers: [],
      };
      bucket.observations += 1;
      if (isEvaluated) bucket.evaluatedObservations += 1;
      if (sound) bucket.soundCount += 1;
      if (isSlip) bucket.slipCount += 1;
      if (assisted === false) {
        bucket.unassistedObservations += 1;
        if (isEvaluated) bucket.unassistedEvaluatedObservations += 1;
        if (sound) bucket.unassistedSoundCount += 1;
      } else if (assisted === true) {
        bucket.assistedObservations += 1;
        if (isEvaluated) bucket.assistedEvaluatedObservations += 1;
        if (sound) bucket.assistedSoundCount += 1;
      }
      if (bucket.exampleMoveNumbers.length < 4) {
        bucket.exampleMoveNumbers.push(turn.playerMoveNumber);
      }
      conceptStats.set(conceptId, bucket);
    }

    turnEvidences.push({
      turnId: turn.turnId,
      turnNumber: turn.turnNumber,
      moveNumber: turn.playerMoveNumber,
      color: turn.playerColor,
      coord: turn.playerMoveGtp,
      capturedCount: turn.playerCapturedCount,
      isPass,
      moveQuality: effectiveMoveQuality,
      scoreLoss: effectiveScoreLoss,
      winrateAfter: pa?.winrateAfter ?? null,
      tacticalSummary,
      concepts,
      ...(detectedPatterns.length > 0 ? { detectedPatterns } : {}),
      assisted,
      explicitAccepted,
      independentSound,
      isEvaluated,
      humanSLProfile: pa?.humanSLProfile ?? game.settings.humanSLProfile,
      topAlternatives: pa?.topPlayerAlternatives.slice(0, 3) ?? [],
      boardSnapshotJson:
        snapshotsByMoveNumber.get(turn.playerMoveNumber) ??
        buildCompactBoardSnapshot(replaySession, turn.playerMoveGtp),
    });
  }

  const turningPoints: GameTurningPoint[] = [...turnEvidences]
    .filter(
      (t) =>
        !(t.isPass && (t.scoreLoss ?? 0) < 1.0) &&
        ((t.scoreLoss ?? 0) >= 1.0 || t.moveQuality === 'mistake' || t.moveQuality === 'blunder'),
    )
    .sort((a, b) => (b.scoreLoss ?? 0) - (a.scoreLoss ?? 0) || a.moveNumber - b.moveNumber)
    .slice(0, 3)
    .map((t) => ({
      turnId: t.turnId,
      turnNumber: t.turnNumber,
      moveNumber: t.moveNumber,
      color: t.color,
      coord: t.coord,
      moveQuality: t.moveQuality,
      scoreLoss: t.scoreLoss,
      winrateAfter: t.winrateAfter,
      tacticalSummary: t.tacticalSummary,
      topAlternatives: t.topAlternatives,
      concepts: t.concepts,
      ...(t.detectedPatterns && t.detectedPatterns.length > 0 ? { detectedPatterns: t.detectedPatterns } : {}),
      assisted: t.assisted,
    }));

  const strongMoments: GameStrongMoment[] = [...turnEvidences]
    .filter((t) => !t.isPass && (t.moveQuality === 'brilliant' || (t.moveQuality === 'good' && (t.scoreLoss ?? 99) <= 0.4)))
    .sort((a, b) => {
      const aBrilliant = a.moveQuality === 'brilliant' ? 0 : 1;
      const bBrilliant = b.moveQuality === 'brilliant' ? 0 : 1;
      if (aBrilliant !== bBrilliant) return aBrilliant - bBrilliant;
      const aTactical = a.capturedCount > 0 ? 0 : a.moveNumber >= 5 ? 1 : 2;
      const bTactical = b.capturedCount > 0 ? 0 : b.moveNumber >= 5 ? 1 : 2;
      if (aTactical !== bTactical) return aTactical - bTactical;
      return (a.scoreLoss ?? 99) - (b.scoreLoss ?? 99) || a.moveNumber - b.moveNumber;
    })
    .slice(0, 3)
    .map((t) => ({
      turnId: t.turnId,
      turnNumber: t.turnNumber,
      moveNumber: t.moveNumber,
      color: t.color,
      coord: t.coord,
      moveQuality: t.moveQuality,
      scoreLoss: t.scoreLoss,
      tacticalSummary: t.tacticalSummary,
      concepts: t.concepts,
      ...(t.detectedPatterns && t.detectedPatterns.length > 0 ? { detectedPatterns: t.detectedPatterns } : {}),
      assisted: t.assisted,
    }));

  const curatedPersona = catalog ? getPersonaById(catalog, game.settings.personaId) : null;
  const personaDisplayName =
    theme === 'classic'
      ? (game.settings.proceduralPersona?.classicCounterpartName ??
          curatedPersona?.classicCounterpartName ??
          game.settings.personaId)
      : (game.settings.proceduralPersona?.name ?? curatedPersona?.name ?? game.settings.personaId);

  const eligibleBanter = filterEligibleHistory(
    game.banterHistory.map((b) => ({ ...b, id: b.entryId })),
    spoilerSettings,
    theme,
  ).filter(
    (b) =>
      (theme !== 'classic' || b.theme !== 'xianxia') &&
      b.message.trim().length > 0 &&
      [b.speakerName, b.message, b.coaching ?? ''].every(
        (fragment) =>
          !fragment.trim() ||
          isBanterEligibleForExtraction(fragment, theme, spoilersAllowed, catalog),
      ),
  );

  const postGameDiscussion = extractPostGameDiscussion({ game, eligibleBanter });
  const gameplayFingerprint = computeGameplayFingerprint(game);

  // Build notable shape/pattern highlights prioritized for Game Reviews & Your Path discovery cards.
  const patternBuckets = new Map<GoShapePatternId, { moveNumbers: number[]; coords: string[] }>();
  if (replayedSnapbacks.length > 0) {
    patternBuckets.set('snapback', {
      moveNumbers: replayedSnapbacks.map((s) => s.moveNumber),
      coords: replayedSnapbacks.map((s) => s.coord),
    });
  }
  for (const t of turnEvidences) {
    if (!t.detectedPatterns || t.detectedPatterns.length === 0) continue;
    for (const p of t.detectedPatterns) {
      if (!SHAPE_PATTERN_PRIORITY.includes(p)) continue;
      const entry = patternBuckets.get(p) ?? { moveNumbers: [], coords: [] };
      if (!entry.moveNumbers.includes(t.moveNumber)) {
        entry.moveNumbers.push(t.moveNumber);
        entry.coords.push(t.coord);
      }
      patternBuckets.set(p, entry);
    }
  }
  const notablePatterns: GamePatternHighlight[] = [];
  for (const patternId of SHAPE_PATTERN_PRIORITY) {
    const bucket = patternBuckets.get(patternId);
    if (!bucket || bucket.moveNumbers.length === 0) continue;
    const lessonId = SHAPE_PATTERN_CODEX_LINKS[patternId];
    notablePatterns.push({
      patternId,
      label: SHAPE_PATTERN_LABELS[patternId],
      moveNumbers: bucket.moveNumbers.slice(0, 6),
      coords: bucket.coords.slice(0, 6),
      count: bucket.moveNumbers.length,
      summary: SHAPE_PATTERN_SUMMARIES[patternId],
      ...(lessonId ? { relatedCodexLessonId: lessonId } : {}),
    });
  }

  // Detect explicit chat requests asking to save the previous AI message or current exchange into the journal.
  const safeSpeakerLabel = (entry: { readonly speakerRole: string; readonly speakerName: string }) => {
    if (entry.speakerRole === 'ai') return personaDisplayName;
    return theme === 'classic' ? 'Player' : entry.speakerName;
  };
  const eligibleBanterIds = new Set(eligibleBanter.map((b) => b.entryId));
  const rawBanter = game.banterHistory;
  const explicitJournalRequests: ExplicitJournalRequest[] = [];
  const capturedBanterIds = new Set<string>();
  const rankShort = game.settings.humanSLProfile.replace('rank_', '');
  for (let i = 0; i < rawBanter.length; i += 1) {
    const entry = rawBanter[i]!;
    if (entry.speakerRole !== 'player') continue;
    const intent = detectJournalSaveIntent(entry.message);
    if (!intent.matched) continue;
    let targetEntry: BanterEntry | undefined;
    if (intent.target === 'previous_ai') {
      for (let j = i - 1; j >= 0; j -= 1) {
        if (rawBanter[j]!.speakerRole === 'ai') {
          targetEntry = rawBanter[j];
          break;
        }
      }
    } else {
      targetEntry = rawBanter.find(
        (b, idx) => idx > i && b.turnId === entry.turnId && b.speakerRole === 'ai',
      );
    }
    if (!targetEntry) continue;
    if (!eligibleBanterIds.has(entry.entryId) || !eligibleBanterIds.has(targetEntry.entryId)) continue;
    capturedBanterIds.add(entry.entryId);
    capturedBanterIds.add(targetEntry.entryId);
    const matchingTurn = turnEvidences.find((t) => t.turnNumber === targetEntry!.turnNumber);
    const moveNumber = matchingTurn?.moveNumber ?? (targetEntry.turnNumber > 0 ? targetEntry.turnNumber : null);
    const inferredTags = inferConceptTagsFromText(`${entry.message}\n${targetEntry.message}`);
    const conceptTags: readonly GoConceptId[] =
      inferredTags.length > 0
        ? inferredTags
        : matchingTurn?.concepts.slice(0, 3) ?? [];
    const boardSnapshot = moveNumber !== null
      ? `${game.rules.boardSize}×${game.rules.boardSize} vs ${personaDisplayName} (${rankShort}) · Move #${moveNumber}${matchingTurn ? ` (${matchingTurn.coord})` : ''}`
      : `${game.rules.boardSize}×${game.rules.boardSize} vs ${personaDisplayName} (${rankShort})`;
    const isLore =
      targetEntry.containsReminiscenceLore === true ||
      (catalog
        ? containsSpoilerOrLoreTerms(targetEntry.message, catalog) ||
          containsSpoilerOrLoreTerms(entry.message, catalog)
        : false);
    explicitJournalRequests.push({
      sourceArtifactId: `chat_save:${game.gameId}:${targetEntry.entryId}`,
      targetEntryId: targetEntry.entryId,
      moveNumber,
      conceptTags,
      boardSnapshot,
      playerNote: targetEntry.message.trim(),
      relevantDialogue: `${safeSpeakerLabel(targetEntry)}: ${targetEntry.message.trim()}`,
      mentorReflection: `Saved from your request during the match: "${entry.message.trim().slice(0, 220)}"`,
      theme,
      spoilerEligible: spoilersAllowed && isLore,
    });
  }

  // Capture top substantive in-game discovery Q&A highlights for Game Review LLM synthesis.
  const DISCOVERY_TERM_RE = /\b(?:ponnuki|kosumi|snapback|two\s+eyes?|double\s+eyes?|false\s+eye|ko|superko|bamboo|tiger'?s?\s*mouth|empty\s+triangle|mesh|diamond|tenuki|sente|sacrifice)\b/i;
  const discoveryCandidates = eligibleBanter
    .filter(
      (b) =>
        b.speakerRole === 'player' &&
        b.turnNumber > 0 &&
        b.message.trim().length >= 16 &&
        !isBoilerplateReviewPrompt(b.message),
    )
    .map((askEntry) => {
      const reply = eligibleBanter.find(
        (b) => b.turnId === askEntry.turnId && b.speakerRole === 'ai',
      );
      let score = 0;
      if (askEntry.message.includes('?')) score += 2;
      if (DISCOVERY_TERM_RE.test(askEntry.message)) score += 4;
      if (reply && DISCOVERY_TERM_RE.test(reply.message)) score += 5;
      if (reply && reply.message.length >= 200) score += 2;
      if (capturedBanterIds.has(askEntry.entryId)) score += 6;
      return { askEntry, reply, score };
    })
    .filter((item) => item.score >= 4)
    .sort((a, b) => b.score - a.score || b.askEntry.turnNumber - a.askEntry.turnNumber);
  const inGameDiscoveryHighlights = discoveryCandidates
    .slice(0, 2)
    .map(({ askEntry, reply }) => {
      const q = askEntry.message.replace(/\s+/g, ' ').trim().slice(0, 180);
      const a = reply ? reply.message.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
      return `Turn ${askEntry.turnNumber}: Player asked "${q}"${a ? ` -> ${personaDisplayName}: "${a}"` : ''}`;
    });

  const { outcome, resultLabel } = classifyGameOutcome(game);
  const resultNote = resultLabel ? ` (${resultLabel})` : '';
  const journalCandidates: JournalCandidateItem[] = [];
  const usedMoves = new Set<number>();

  const appendCandidate = (
    turn: {
      readonly turnNumber: number;
      readonly moveNumber: number;
      readonly coord: string;
      readonly concepts: readonly GoConceptId[];
      readonly moveQuality: MoveQuality | null;
      readonly scoreLoss: number | null;
      readonly assisted: boolean | null;
      readonly topAlternatives: readonly AlternativeMove[];
    },
    options: {
      readonly candidateIdOverride?: string;
      readonly suggestedReflection: string;
      readonly dialogueOverride?: string;
      readonly engineEvidenceOverride?: string;
      readonly extraEvidenceTag?: string;
    },
  ) => {
    if (!options.candidateIdOverride) {
      usedMoves.add(turn.moveNumber);
    }
    const banterLine = eligibleBanter.find(
      (b) => b.turnNumber === turn.turnNumber && b.speakerRole === 'ai',
    );
    const bestAlt = turn.topAlternatives[0]?.gtpCoord;
    const assistPart =
      turn.assisted === false ? ' · unassisted' : turn.assisted === true ? ' · assisted' : '';
    const extraPart = options.extraEvidenceTag ? ` · ${options.extraEvidenceTag}` : '';
    const altPart = bestAlt && bestAlt !== turn.coord ? ` · best ${bestAlt}` : '';
    const qualityWord = turn.moveQuality ? turn.moveQuality.replace(/_/g, ' ') : 'steady';
    journalCandidates.push({
      candidateId: options.candidateIdOverride ?? `cand_${game.gameId}_m${turn.moveNumber}`,
      gameId: game.gameId,
      moveNumber: turn.moveNumber,
      coord: turn.coord,
      conceptTags: turn.concepts.slice(0, 3),
      boardSnapshot: snapshotsByMoveNumber.get(turn.moveNumber) ?? '{}',
      relevantDialogue:
        options.dialogueOverride ??
        (banterLine ? `${safeSpeakerLabel(banterLine)}: ${banterLine.message}` : ''),
      suggestedReflection: options.suggestedReflection,
      engineEvidence:
        options.engineEvidenceOverride ??
        `${qualityWord} · loss ${turn.scoreLoss !== null ? turn.scoreLoss.toFixed(1) : 'n/a'}${assistPart}${altPart}${extraPart}`,
      promotedEntryId: null,
    });
  };

  // Pass 0: Post-game player reflection candidate (reserves 1 slot when substantive post-game thoughts exist).
  const hasPostGameReflection = Boolean(
    postGameDiscussion && postGameDiscussion.playerReflections.length > 0,
  );
  if (postGameDiscussion && postGameDiscussion.playerReflections.length > 0) {
    const reflections = postGameDiscussion.playerReflections;
    const latestReflection = reflections[reflections.length - 1]!;
    const allMentioned = reflections.flatMap((r) => r.mentionedCoords ?? []);
    const matchedTurn = allMentioned.length > 0
      ? turnEvidences.find((t) => allMentioned.includes(t.coord.toUpperCase()))
      : undefined;
    const fallbackTurn =
      matchedTurn ??
      turningPoints[0] ??
      strongMoments[0] ??
      turnEvidences.findLast((t) => !t.isPass) ??
      turnEvidences[turnEvidences.length - 1];
    const anchorMoveNumber = fallbackTurn?.moveNumber ?? 1;
    const anchorCoord = fallbackTurn?.coord ?? 'pass';
    const anchorConcepts: readonly GoConceptId[] =
      fallbackTurn && fallbackTurn.concepts.length > 0
        ? fallbackTurn.concepts
        : Array.from(conceptStats.keys()).slice(0, 3);
    const recentTwo = reflections.slice(-2);
    const dialogueParts = recentTwo.map((r) => `Player: "${r.playerMessage.slice(0, 220)}"`);
    if (latestReflection.aiReplyExcerpt) {
      dialogueParts.push(`${personaDisplayName}: ${latestReflection.aiReplyExcerpt.slice(0, 180)}`);
    }
    const assistPart =
      unassistedTurns > 0 && assistedTurns === 0
        ? ' · unassisted'
        : assistedTurns > 0 && unassistedTurns === 0
          ? ' · assisted'
          : '';
    appendCandidate(
      {
        turnNumber: fallbackTurn?.turnNumber ?? 0,
        moveNumber: anchorMoveNumber,
        coord: anchorCoord,
        concepts: anchorConcepts,
        moveQuality: fallbackTurn?.moveQuality ?? null,
        scoreLoss: fallbackTurn?.scoreLoss ?? null,
        assisted: fallbackTurn?.assisted ?? null,
        topAlternatives: [],
      },
      {
        candidateIdOverride: `cand_${game.gameId}_postgame`,
        dialogueOverride: dialogueParts.join(' | '),
        suggestedReflection: `Post-game reflection${resultNote}: "${latestReflection.playerMessage.slice(0, 180)}" — Edit into your own takeaway to remember next game.`,
        engineEvidenceOverride: `Post-game reflection · ${reflections.length} exchange${reflections.length === 1 ? '' : 's'}${assistPart}`,
      },
    );
  }

  // Pass 1: Key turning points (plus minor inaccuracies on losses if < 2 turning points).
  const turningPointCap = hasPostGameReflection ? 1 : 2;
  const turningPointPool: GameTurningPoint[] = [...turningPoints.slice(0, turningPointCap)];
  if (turningPointPool.length < turningPointCap && outcome === 'loss') {
    const minorSlips = [...turnEvidences]
      .filter(
        (t) =>
          !t.isPass &&
          !turningPointPool.some((tp) => tp.moveNumber === t.moveNumber) &&
          ((t.scoreLoss ?? 0) >= 0.6 || t.moveQuality === 'inaccuracy'),
      )
      .sort((a, b) => (b.scoreLoss ?? 0) - (a.scoreLoss ?? 0) || a.moveNumber - b.moveNumber);
    for (const ms of minorSlips) {
      if (turningPointPool.length >= 2) break;
      turningPointPool.push({
        turnId: ms.turnId,
        turnNumber: ms.turnNumber,
        moveNumber: ms.moveNumber,
        color: ms.color,
        coord: ms.coord,
        moveQuality: ms.moveQuality,
        scoreLoss: ms.scoreLoss,
        winrateAfter: ms.winrateAfter,
        tacticalSummary: ms.tacticalSummary,
        topAlternatives: ms.topAlternatives,
        concepts: ms.concepts,
        assisted: ms.assisted,
      });
    }
  }

  for (const tp of turningPointPool.slice(0, 2)) {
    const bestAlt = tp.topAlternatives[0]?.gtpCoord;
    const altNote =
      bestAlt && bestAlt !== tp.coord ? ` Alternative ${bestAlt} kept stronger balance.` : '';
    const conceptName = formatConceptName(tp.concepts[0], theme);
    const question =
      bestAlt && bestAlt !== tp.coord
        ? ` What did you read after ${tp.coord}, and how would ${bestAlt} change the exchange?`
        : ' What shape or liberty priority would you re-check here next time?';
    const prefix =
      outcome === 'loss'
        ? `Key turning point in loss${resultNote} at move ${tp.moveNumber} (${tp.color} ${tp.coord}, ${conceptName})`
        : `At move ${tp.moveNumber} (${tp.color} ${tp.coord}, ${conceptName})`;
    appendCandidate(tp, {
      suggestedReflection: `${prefix}: ${tp.tacticalSummary}.${altNote}${question}`,
    });
  }

  // Pass 2: Always surface a bright-spot / strong decision alongside turning points (wins OR losses).
  const brightSpot =
    strongMoments.find((sm) => !usedMoves.has(sm.moveNumber)) ??
    (turningPointPool.length > 0
      ? [...turnEvidences]
          .filter((t) => !t.isPass && !usedMoves.has(t.moveNumber) && t.scoreLoss !== null && t.scoreLoss <= 0.8)
          .sort((a, b) => a.scoreLoss! - b.scoreLoss! || a.moveNumber - b.moveNumber)[0]
      : undefined);

  if (brightSpot && journalCandidates.length < 4) {
    const conceptName = formatConceptName(brightSpot.concepts[0], theme);
    const assistTag = brightSpot.assisted === false ? ' · Unassisted' : '';
    const reflection =
      outcome === 'loss'
        ? `Bright spot despite the${resultLabel ? ` ${resultLabel}` : ''} loss at move ${brightSpot.moveNumber} (${brightSpot.color} ${brightSpot.coord}, ${conceptName}${assistTag}): ${brightSpot.tacticalSummary}. What reading here can you carry forward?`
        : `Good intuition at move ${brightSpot.moveNumber} (${brightSpot.color} ${brightSpot.coord}, ${conceptName}${assistTag}): ${brightSpot.tacticalSummary}. What pattern made this choice stand out?`;
    const brightTopAlts: readonly AlternativeMove[] =
      turnEvidences.find((t) => t.moveNumber === brightSpot.moveNumber)?.topAlternatives ?? [];
    appendCandidate(
      {
        turnNumber: brightSpot.turnNumber,
        moveNumber: brightSpot.moveNumber,
        coord: brightSpot.coord,
        concepts: brightSpot.concepts,
        moveQuality: brightSpot.moveQuality,
        scoreLoss: brightSpot.scoreLoss,
        assisted: brightSpot.assisted,
        topAlternatives: brightTopAlts,
      },
      { suggestedReflection: reflection },
    );
  }

  // Pass 3: Highlight the most substantive interactive player Q&A moment when available.
  const qaPlayers = eligibleBanter
    .filter(
      (b) =>
        b.speakerRole === 'player' &&
        b.message.trim().length >= 8 &&
        b.turnNumber > 0 &&
        !isBoilerplateReviewPrompt(b.message) &&
        !capturedBanterIds.has(b.entryId) &&
        !(postGameDiscussion?.playerReflections.some((r) => r.askTurnId === b.turnId) ?? false),
    )
    .map((qaAsk) => {
      const reply = eligibleBanter.find(
        (b) => b.turnId === qaAsk.turnId && b.speakerRole === 'ai',
      );
      let score = 0;
      if (qaAsk.message.includes('?')) score += 2;
      if (DISCOVERY_TERM_RE.test(qaAsk.message)) score += 4;
      if (reply && DISCOVERY_TERM_RE.test(reply.message)) score += 5;
      if (qaAsk.message.trim().length >= 40) score += 1;
      if (reply && reply.message.trim().length >= 200) score += 2;
      return { qaAsk, reply, score };
    })
    .sort((a, b) => b.score - a.score || b.qaAsk.turnNumber - a.qaAsk.turnNumber);
  if (journalCandidates.length < 4) {
    for (const { qaAsk, reply } of qaPlayers) {
      const askTurn = turnEvidences.find(
        (t) => t.turnNumber === qaAsk.turnNumber && !t.isPass && !usedMoves.has(t.moveNumber),
      );
      if (!askTurn) continue;
      const conceptName = formatConceptName(askTurn.concepts[0], theme);
      const qAndA = [
        `${safeSpeakerLabel(qaAsk)}: ${qaAsk.message}`,
        reply ? `${safeSpeakerLabel(reply)}: ${reply.message}` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      appendCandidate(askTurn, {
        dialogueOverride: qAndA,
        suggestedReflection: `Question moment at move ${askTurn.moveNumber} (${askTurn.color} ${askTurn.coord}, ${conceptName}): summarize in one note what clicked or what still feels open here.`,
        extraEvidenceTag: 'Q&A highlight',
      });
      break;
    }
  }

  // Pass 4: Outcome-aware fallback so smooth wins AND smooth/unassessed losses yield fruitful drafts.
  const targetMinCandidates = Math.min(2, turnEvidences.length);
  while (journalCandidates.length < targetMinCandidates) {
    const unusedAll = turnEvidences.filter((t) => !usedMoves.has(t.moveNumber));
    const unusedNonPass = unusedAll.filter((t) => !t.isPass);
    const pool = unusedNonPass.length > 0 ? unusedNonPass : unusedAll;
    if (pool.length === 0) break;

    let pick: ExtractedTurnEvidence | undefined;
    if (outcome === 'loss') {
      const sorted = [...pool].sort((a, b) => {
        if (a.scoreLoss !== null && b.scoreLoss !== null && a.scoreLoss !== b.scoreLoss) {
          return b.scoreLoss - a.scoreLoss;
        }
        if (a.scoreLoss !== null && b.scoreLoss === null) return -1;
        if (a.scoreLoss === null && b.scoreLoss !== null) return 1;
        return a.moveNumber - b.moveNumber;
      });
      pick = sorted[0] ?? pool[Math.floor((pool.length - 1) / 2)];
    } else {
      const evaluated = pool
        .filter((t) => t.scoreLoss !== null)
        .sort((a, b) => a.scoreLoss! - b.scoreLoss! || a.moveNumber - b.moveNumber);
      pick =
        evaluated[0] ??
        pool[Math.floor((pool.length - 1) / 2)] ??
        pool[pool.length - 1];
    }
    if (!pick) break;

    const bestAlt = pick.topAlternatives[0]?.gtpCoord;
    const altNote = bestAlt && bestAlt !== pick.coord ? ` Compare with ${bestAlt}.` : '';
    const conceptName = formatConceptName(pick.concepts[0], theme);
    const fallbackTag = outcome === 'loss' ? 'Loss review highlight' : 'Clean game highlight';
    const suggestedReflection =
      outcome === 'loss'
        ? `Loss takeaway${resultNote} at move ${pick.moveNumber} (${pick.color} ${pick.coord}, ${conceptName}): ${pick.tacticalSummary}.${altNote} Where did momentum shift, and what whole-board alternative would you test next game?`
        : `Steady game takeaway${resultNote} at move ${pick.moveNumber} (${pick.color} ${pick.coord}, ${conceptName}): ${pick.tacticalSummary}.${altNote} What habit or reading kept the board balanced?`;

    appendCandidate(pick, {
      suggestedReflection,
      extraEvidenceTag: fallbackTag,
    });
  }

  const personaMoments: PersonaMemoryItem[] = [];
  const finalLabel = formatFinalResultLabel(game);
  const createdAt = game.updatedAt || new Date().toISOString();

  if (turningPoints[0] && game.settings.opponentMode !== 'human_local') {
    const tp = turningPoints[0];
    const aiBanter = eligibleBanter.find(
      (b) =>
        b.turnNumber === tp.turnNumber &&
        b.speakerRole === 'ai' &&
        (!b.personaId || b.personaId === game.settings.personaId),
    );
    personaMoments.push({
      memoryId: `mem_${game.gameId}_tp_${tp.moveNumber}`,
      sourceGameId: game.gameId,
      moveNumber: tp.moveNumber,
      kind: 'turning_point',
      factVsFiction: 'grounded_event',
      summary: `In the ${game.rules.boardSize}x${game.rules.boardSize} match with ${personaDisplayName}${finalLabel ? ` (${finalLabel})` : ''}, move ${tp.moveNumber} (${tp.coord}) became a pivotal moment (${tp.tacticalSummary}).`,
      ...(aiBanter ? { personaQuote: aiBanter.message.slice(0, 220) } : {}),
      createdAt,
    });
  }

  const latestPostReflection =
    postGameDiscussion?.playerReflections[postGameDiscussion.playerReflections.length - 1];
  if (latestPostReflection && game.settings.opponentMode !== 'human_local') {
    personaMoments.push({
      memoryId: `mem_${game.gameId}_postgame_reflection`,
      sourceGameId: game.gameId,
      moveNumber: turningPoints[0]?.moveNumber ?? null,
      kind: 'banter_callback',
      factVsFiction: 'grounded_event',
      summary: `After the ${game.rules.boardSize}x${game.rules.boardSize} match with ${personaDisplayName}${finalLabel ? ` (${finalLabel})` : ''}, player reflected: "${latestPostReflection.playerMessage.slice(0, 140)}"`,
      playerQuote: latestPostReflection.playerMessage.slice(0, 200),
      ...(latestPostReflection.aiReplyExcerpt
        ? { personaQuote: latestPostReflection.aiReplyExcerpt.slice(0, 200) }
        : {}),
      createdAt,
    });
  } else if (game.settings.opponentMode !== 'human_local') {
    const inGameQuestions = eligibleBanter.filter(
      (b) =>
        b.speakerRole === 'player' &&
        b.message.trim().length >= 8 &&
        !isBoilerplateReviewPrompt(b.message),
    );
    const playerAsk =
      inGameQuestions.find((b) => b.message.includes('?')) ??
      inGameQuestions.find((b) => b.message.trim().length >= 20) ??
      inGameQuestions[0];
    if (playerAsk) {
      const reply = eligibleBanter.find(
        (b) =>
          b.turnId === playerAsk.turnId &&
          b.speakerRole === 'ai' &&
          (!b.personaId || b.personaId === game.settings.personaId),
      );
      personaMoments.push({
        memoryId: `mem_${game.gameId}_q_${playerAsk.turnNumber}`,
        sourceGameId: game.gameId,
        moveNumber: playerAsk.turnNumber > 0 ? playerAsk.turnNumber : null,
        kind: 'question',
        factVsFiction: 'grounded_event',
        summary: `Player asked ${personaDisplayName}: "${playerAsk.message.slice(0, 120)}"`,
        playerQuote: playerAsk.message.slice(0, 180),
        ...(reply ? { personaQuote: reply.message.slice(0, 200) } : {}),
        createdAt,
      });
    }
  }

  if (strongMoments[0] && personaMoments.length < 3 && game.settings.opponentMode !== 'human_local') {
    const sm = strongMoments[0];
    personaMoments.push({
      memoryId: `mem_${game.gameId}_good_${sm.moveNumber}`,
      sourceGameId: game.gameId,
      moveNumber: sm.moveNumber,
      kind: 'milestone',
      factVsFiction: 'grounded_event',
      summary: `${personaDisplayName} noted a sharp ${sm.moveQuality ?? 'good'} decision at move ${sm.moveNumber} (${sm.coord}).`,
      createdAt,
    });
  }

  const conceptObservations: GameConceptObservation[] = Array.from(conceptStats.entries()).map(
    ([conceptId, stats]) => ({
      conceptId,
      observations: stats.observations,
      soundCount: stats.soundCount,
      slipCount: stats.slipCount,
      unassistedObservations: stats.unassistedObservations,
      unassistedSoundCount: stats.unassistedSoundCount,
      assistedObservations: stats.assistedObservations,
      assistedSoundCount: stats.assistedSoundCount,
      evaluatedObservations: stats.evaluatedObservations,
      unassistedEvaluatedObservations: stats.unassistedEvaluatedObservations,
      assistedEvaluatedObservations: stats.assistedEvaluatedObservations,
      exampleMoveNumbers: stats.exampleMoveNumbers,
    }),
  );

  const avgLossAssisted = assistedLossCount > 0 ? Number((assistedLossSum / assistedLossCount).toFixed(2)) : null;
  const avgLossUnassisted = unassistedLossCount > 0 ? Number((unassistedLossSum / unassistedLossCount).toFixed(2)) : null;

  const recommendationMetrics: GameRecommendationMetrics = {
    totalTurns: game.turns.length,
    evaluatedTurns,
    assistedTurns,
    unassistedTurns,
    unknownTurns,
    explicitAcceptedTurns,
    independentSoundTurns,
    assistedMeasuredTurns: assistedLossCount,
    unassistedMeasuredTurns: unassistedLossCount,
    avgScoreLossAssisted: avgLossAssisted,
    avgScoreLossUnassisted: avgLossUnassisted,
  };

  const undoCount = game.undoneBranches?.length ?? 0;
  const undoneTurnCount = (game.undoneBranches ?? []).reduce((sum, b) => sum + b.undoneTurns.length, 0);
  const nonDefaultAiPickCount = game.turns.filter(
    (t) => t.candidateSelectionTelemetry?.pickedNonDefault === true,
  ).length;
  const undoStats =
    undoCount > 0 || nonDefaultAiPickCount > 0
      ? { undoCount, undoneTurnCount, nonDefaultAiPickCount }
      : undefined;

  const summaryParts = [
    `${game.rules.boardSize}x${game.rules.boardSize} ${game.rules.rulesetPreset ?? 'chinese'} match (${game.moves.length} moves${finalLabel ? `, ${finalLabel}` : ''}).`,
    `Turns: ${unassistedTurns} unassisted, ${assistedTurns} assisted, ${unknownTurns} unknown telemetry.`,
  ];
  if (undoStats) {
    summaryParts.push(
      `Undo/steering: ${undoStats.undoCount} takeback(s) (${undoStats.undoneTurnCount} undone turn(s)), ${undoStats.nonDefaultAiPickCount} non-default AI pick(s).`,
    );
  }
  if (turningPoints[0]) {
    summaryParts.push(
      `Primary turning point: Move ${turningPoints[0].moveNumber} (${turningPoints[0].coord}, loss ${turningPoints[0].scoreLoss?.toFixed(1) ?? 'n/a'}).`,
    );
  }
  if (strongMoments[0]) {
    summaryParts.push(
      `Strongest decision: Move ${strongMoments[0].moveNumber} (${strongMoments[0].coord}).`,
    );
  }

  // Build compact coaching digest for zero-raw-game longitudinal synthesis & Chronicles landing.
  const undoCountsByMove = new Map<number, number>();
  for (const branch of game.undoneBranches ?? []) {
    const moveNum =
      branch.toMoveCount >= 0 ? branch.toMoveCount + 1 : Math.max(1, branch.fromMoveCount);
    undoCountsByMove.set(moveNum, (undoCountsByMove.get(moveNum) ?? 0) + 1);
  }
  const undoHotspots = Array.from(undoCountsByMove.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, 3)
    .map(([moveNumber, count]) => ({ moveNumber, undoCount: count }));

  const breakthrough = strongMoments[0] ?? null;
  const breakthroughSummary = breakthrough
    ? `Move ${breakthrough.moveNumber} (${breakthrough.coord}): ${breakthrough.tacticalSummary}${breakthrough.scoreLoss !== null ? ` — ${breakthrough.scoreLoss.toFixed(1)} pt loss` : ''}`
    : null;

  const primaryTp = turningPoints[0] ?? null;
  const primaryTpAlt = primaryTp?.topAlternatives[0]?.gtpCoord ?? null;
  const isPrimaryTpUrgent = Boolean(
    primaryTp &&
      (primaryTp.concepts.includes('initiative_sente') ||
        (() => {
          const pXY = parseGtpCoordsXY(primaryTp.coord, game.rules.boardSize);
          const aXY = parseGtpCoordsXY(primaryTpAlt, game.rules.boardSize);
          const urgencyDist = game.rules.boardSize === 9 ? 3 : game.rules.boardSize === 13 ? 4 : 5;
          return pXY !== null && aXY !== null && manhattanDistance(pXY, aXY) >= urgencyDist;
        })()),
  );
  const keyDecisionSummary = primaryTp
    ? `Move ${primaryTp.moveNumber} (${primaryTp.coord}, -${primaryTp.scoreLoss?.toFixed(1) ?? '?'} pts)${primaryTpAlt && primaryTpAlt !== primaryTp.coord ? ` vs ${primaryTpAlt}` : ''}${isPrimaryTpUrgent ? ' — urgent move elsewhere' : ' — local trade-off'}`
    : null;

  const voiceSeen = new Set<string>();
  const playerVoiceHighlights: string[] = [];
  const pushVoice = (raw: string) => {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (clean.length < 20 || isBoilerplateReviewPrompt(clean)) return;
    if (!isBanterEligibleForExtraction(clean, theme, spoilersAllowed, catalog)) return;
    const clipped = clean.length > 180 ? `${clean.slice(0, 177).trimEnd()}…` : clean;
    const key = clipped.toLowerCase();
    if (voiceSeen.has(key) || playerVoiceHighlights.length >= 3) return;
    voiceSeen.add(key);
    playerVoiceHighlights.push(clipped);
  };
  for (const r of [...(postGameDiscussion?.playerReflections ?? [])].reverse()) {
    pushVoice(r.playerMessage);
  }
  for (const b of eligibleBanter) {
    if (b.speakerRole === 'player') pushVoice(b.message);
  }
  for (const t of game.turns) {
    if (t.playerMessage) pushVoice(t.playerMessage);
  }

  let nextGameCue: string;
  if (urgencyClusterCount >= 2 || primaryTp?.concepts.includes('initiative_sente')) {
    nextGameCue =
      'Before answering locally, pause and check if another area on the board is more urgent.';
  } else if ((undoStats?.undoCount ?? 0) >= 5) {
    nextGameCue =
      'Try capping takebacks to a few key moments—before undoing, name what you expected versus what happened.';
  } else if (
    primaryTp?.concepts.includes('life_death_eyes') ||
    primaryTp?.concepts.includes('liberties_atari')
  ) {
    nextGameCue =
      'Before committing in a tight fight, count liberties on both sides one move ahead.';
  } else if (recommendationMetrics.unassistedTurns === 0 && recommendationMetrics.assistedTurns > 0) {
    nextGameCue =
      'Try playing a stretch of moves—or a full 9×9 game—with board recommendations off to test your own read first.';
  } else {
    nextGameCue =
      'Keep trusting your opening read and pause once in the middle game to scan the whole board before replying locally.';
  }

  const modeNote =
    unassistedTurns > 0 && assistedTurns === 0
      ? 'fully unassisted'
      : unassistedTurns > 0
        ? `${unassistedTurns} unassisted / ${assistedTurns} assisted turns`
        : assistedTurns > 0
          ? `${assistedTurns} assisted turns`
          : 'completed match';
  const headline = `${game.rules.boardSize}×${game.rules.boardSize}${finalLabel ? ` (${finalLabel})` : ''} · ${modeNote}${undoStats?.undoCount ? ` · ${undoStats.undoCount} takeback${undoStats.undoCount === 1 ? '' : 's'}` : ''}`;

  const coachingDigest: GameCoachingDigest = {
    headline,
    peakLead,
    phaseArc: {
      opening: summarizePhase(phaseBuckets.opening),
      middle: summarizePhase(phaseBuckets.middle),
      endgame: summarizePhase(phaseBuckets.endgame),
    },
    breakthroughSummary,
    keyDecisionSummary,
    urgencyClusterCount,
    undoHotspots,
    passAnomalyCount,
    playerVoiceHighlights,
    nextGameCue,
  };

  return {
    gameId: game.gameId,
    gameRevision: game.gameRevision,
    gameplayFingerprint,
    boardSize: game.rules.boardSize,
    rulesetPreset: game.rules.rulesetPreset ?? 'chinese',
    personaId: game.settings.personaId,
    humanSLProfile: game.settings.humanSLProfile,
    theme,
    spoilerEligible: spoilersAllowed,
    terminalReason: game.terminalReason ?? (game.phase === 'finished' ? 'scored' : game.phase),
    finalResultLabel: finalLabel,
    recommendationMetrics,
    turnEvidences,
    turningPoints,
    strongMoments,
    conceptObservations,
    notablePatterns,
    explicitJournalRequests,
    inGameDiscoveryHighlights,
    ...(undoStats ? { undoStats } : {}),
    ...(postGameDiscussion ? { postGameDiscussion } : {}),
    coachingDigest,
    journalCandidates,
    personaMoments,
    deterministicSummary: summaryParts.join(' '),
  };
}
