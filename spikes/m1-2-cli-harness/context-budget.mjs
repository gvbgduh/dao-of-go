/**
 * M1-2 (CLI harnesses & context strategy) — Deterministic Max-Context-First
 * window budgeting, overflow compaction, and strict selectedCandidateId validation.
 */

export class ContextBudgetExceededError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'ContextBudgetExceededError';
    this.details = details;
  }
}

export const ALLOWED_MOODS = Object.freeze([
  'calm',
  'amused',
  'impressed',
  'stern',
  'teasing',
  'focused',
]);

/**
 * Conservative upper-bound token estimator using UTF-8 byte length (~2.8 bytes/token + slack)
 * so multilingual/CJK and punctuation-heavy prompts stay below provider context limits.
 */
export function estimateTokens(text) {
  if (!text) return 0;
  const bytes = Buffer.byteLength(text, 'utf8');
  return Math.max(Math.ceil(bytes / 2.8), Math.ceil(text.length / 2.8)) + 8;
}

/**
 * Detects duplicate object keys at any nesting level in raw JSON text.
 */
function hasDuplicateJsonKeys(raw) {
  let i = 0;
  const n = raw.length;
  const skipWs = () => {
    while (i < n && (raw[i] === ' ' || raw[i] === '\t' || raw[i] === '\n' || raw[i] === '\r')) i++;
  };
  const readString = () => {
    i++; // skip opening quote
    let out = '';
    while (i < n) {
      const ch = raw[i];
      if (ch === '\\') {
        out += raw.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '"') {
        i++;
        return JSON.parse(`"${out}"`);
      }
      out += ch;
      i++;
    }
    throw new Error('unterminated string');
  };
  const scanValue = () => {
    skipWs();
    if (i >= n) throw new Error('unexpected end');
    const ch = raw[i];
    if (ch === '"') {
      readString();
      return;
    }
    if (ch === '{') {
      i++;
      skipWs();
      const seen = new Set();
      if (raw[i] === '}') {
        i++;
        return;
      }
      while (i < n) {
        skipWs();
        if (raw[i] !== '"') throw new Error('expected key');
        const key = readString();
        if (seen.has(key)) {
          throw new DuplicateJsonKeyError(key);
        }
        seen.add(key);
        skipWs();
        if (raw[i] !== ':') throw new Error('expected colon');
        i++;
        scanValue();
        skipWs();
        if (raw[i] === ',') {
          i++;
          continue;
        }
        if (raw[i] === '}') {
          i++;
          return;
        }
        throw new Error('expected comma or }');
      }
    }
    if (ch === '[') {
      i++;
      skipWs();
      if (raw[i] === ']') {
        i++;
        return;
      }
      while (i < n) {
        scanValue();
        skipWs();
        if (raw[i] === ',') {
          i++;
          continue;
        }
        if (raw[i] === ']') {
          i++;
          return;
        }
        throw new Error('expected comma or ]');
      }
    }
    while (i < n && !',]} \t\n\r'.includes(raw[i])) i++;
  };

  class DuplicateJsonKeyError extends Error {
    constructor(key) {
      super(`duplicate_key:${key}`);
      this.key = key;
    }
  }

  try {
    scanValue();
    return null;
  } catch (err) {
    if (err instanceof DuplicateJsonKeyError) {
      return err.key;
    }
    return null;
  }
}

/**
 * Validates strict selectedCandidateId-only JSON responses from AI harnesses.
 * Rejects duplicate JSON keys, raw Go coordinates, unknown IDs, extra keys, and prose wrappers.
 * Supports both shortlist move turns (`mode: 'move'`) and narration-only Ask turns (`mode: 'ask'`).
 */
export function validateCandidateOutput(
  rawText,
  allowedCandidateIds,
  options = {},
) {
  const mode = options.mode ?? (allowedCandidateIds.length > 0 ? 'move' : 'ask');
  const expectedGameRevision = options.expectedGameRevision ?? null;
  const candidateGameRevision = options.candidateGameRevision ?? null;

  if (
    expectedGameRevision !== null &&
    candidateGameRevision !== null &&
    expectedGameRevision !== candidateGameRevision
  ) {
    return { ok: false, reason: 'stale_game_revision' };
  }

  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, reason: 'empty_output' };
  }

  const trimmed = rawText.trim();
  const dupKey = hasDuplicateJsonKeys(trimmed);
  if (dupKey !== null) {
    return { ok: false, reason: `duplicate_key:${dupKey}` };
  }

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'not_an_object' };
  }

  const keys = Object.keys(parsed);
  const allowedKeys = new Set(['selectedCandidateId', 'mood', 'message', 'coaching']);
  for (const key of keys) {
    if (!allowedKeys.has(key)) {
      return { ok: false, reason: `unexpected_key:${key}` };
    }
  }

  if (mode === 'move') {
    if (
      typeof parsed.selectedCandidateId !== 'string' ||
      !allowedCandidateIds.includes(parsed.selectedCandidateId)
    ) {
      return {
        ok: false,
        reason: 'invalid_candidate_id',
      };
    }
  } else {
    if (
      parsed.selectedCandidateId !== undefined &&
      parsed.selectedCandidateId !== null
    ) {
      return {
        ok: false,
        reason: 'unexpected_candidate_on_ask',
      };
    }
  }

  if (typeof parsed.mood !== 'string' || !ALLOWED_MOODS.includes(parsed.mood)) {
    return { ok: false, reason: 'invalid_mood' };
  }

  if (typeof parsed.message !== 'string' || !parsed.message.trim() || parsed.message.length > 400) {
    return { ok: false, reason: 'invalid_message' };
  }

  if (
    parsed.coaching !== undefined &&
    parsed.coaching !== null &&
    (typeof parsed.coaching !== 'string' || parsed.coaching.length > 600)
  ) {
    return { ok: false, reason: 'invalid_coaching' };
  }

  const trimmedCoaching =
    typeof parsed.coaching === 'string' && parsed.coaching.trim()
      ? parsed.coaching.trim()
      : undefined;

  return {
    ok: true,
    value: {
      selectedCandidateId: parsed.selectedCandidateId ?? null,
      mood: parsed.mood,
      message: parsed.message.trim(),
      ...(trimmedCoaching !== undefined ? { coaching: trimmedCoaching } : {}),
    },
  };
}

function formatAssessmentLine(turn) {
  const a = turn.assessment;
  if (!a) {
    return `T${turn.turnNumber}(${turn.turnId}) ${turn.mover} ${turn.moveCoord}: [assessment unavailable]`;
  }
  const quality = a.moveQuality ?? `unknown(${a.unknownReason ?? 'n/a'})`;
  const loss = typeof a.scoreLoss === 'number' ? `loss=${a.scoreLoss.toFixed(1)}` : 'loss=n/a';
  const wr = typeof a.winrateAfter === 'number' ? `wr=${(a.winrateAfter * 100).toFixed(1)}%` : 'wr=n/a';
  const hp = typeof a.humanPolicy === 'number' ? `hp=${(a.humanPolicy * 100).toFixed(1)}%` : 'hp=null';
  const facts = a.tacticalFacts ? ` | ${a.tacticalFacts}` : '';
  return `T${turn.turnNumber}(${turn.turnId}) ${turn.mover} ${turn.moveCoord}: ${quality} (${loss}, ${wr}, ${hp})${facts}`;
}

function formatBanterLine(turn) {
  if (!turn.banterMessage) return null;
  return `T${turn.turnNumber}(${turn.turnId}) [${turn.speaker}]: ${turn.banterMessage}`;
}

function compactTurnBlock(turns, denseMode = false) {
  const first = turns[0];
  const last = turns[turns.length - 1];
  const sourceTurnIds = turns.map((t) => t.turnId);
  const notable = turns
    .filter((t) => {
      const q = t.assessment?.moveQuality;
      return q === 'brilliant' || q === 'blunder' || q === 'mistake' || t.assessment?.hugeCaptureOrKo;
    })
    .map((t) => `T${t.turnNumber}:${t.moveCoord}(${t.assessment?.moveQuality ?? 'event'})`);

  if (denseMode) {
    return {
      turnRange: [first.turnNumber, last.turnNumber],
      sourceTurnIds,
      summary: `[COMPACTED TURNS ${first.turnNumber}-${last.turnNumber} | count=${turns.length} | rangeIds=${first.turnId}..${last.turnId} | key=${notable.slice(0, 6).join(', ') || 'steady'}]`,
    };
  }

  const banterSnippets = turns
    .filter((t) => Boolean(t.banterMessage))
    .slice(-4)
    .map((t) => `T${t.turnNumber} ${t.speaker}: "${t.banterMessage.slice(0, 72)}"`);

  const summary = [
    `[COMPACTED TURNS ${first.turnNumber}-${last.turnNumber} | sourceTurnIds=${sourceTurnIds.join(',')}]`,
    `Moves: ${turns.map((t) => `${t.turnNumber}.${t.mover}:${t.moveCoord}`).join(' ')}`,
    notable.length > 0 ? `Key moments: ${notable.join(', ')}` : 'Key moments: steady development',
    banterSnippets.length > 0 ? `Recent banter echoes: ${banterSnippets.join(' ; ')}` : 'Recent banter echoes: none',
  ].join('\n');

  return {
    turnRange: [first.turnNumber, last.turnNumber],
    sourceTurnIds,
    summary,
  };
}

/**
 * Matches fellow-daoists/types.ts filterEligibleHistory semantics:
 * drops reminiscence-tagged entries completely when spoilers are OFF or Classic theme is active.
 */
export function filterTurnsBySpoilers(turns, spoilerSettings, theme) {
  const allowLore = spoilerSettings?.spoilersEnabled === true && theme === 'xianxia';
  if (allowLore) return turns.slice();
  return turns.filter((turn) => !turn.containsReminiscenceLore);
}

function renderFullPrompt({
  staticPrefix,
  compactedBlocks,
  verbatimTurns,
  dynamicSuffix,
}) {
  const lines = [
    '=== SYSTEM & PERSONA CONTRACT ===',
    staticPrefix,
    '',
    '=== COMPACTED EARLIER HISTORY ===',
    compactedBlocks.length > 0
      ? compactedBlocks.map((b) => b.summary).join('\n\n')
      : '(none — full verbatim match history follows)',
    '',
    '=== VERBATIM BANTER HISTORY ===',
    ...verbatimTurns.map(formatBanterLine).filter(Boolean),
    '',
    '=== ENGINE TURN ASSESSMENTS ===',
    ...verbatimTurns.map(formatAssessmentLine),
    '',
    '=== CURRENT BOARD, TRANSITIONS & TURN CONTRACT ===',
    dynamicSuffix,
  ];
  return lines.join('\n');
}

function assertFinitePositiveInt(value, name) {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`);
  }
}

function assertFiniteNonNegativeInt(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
}

/**
 * Deterministic Max-Context-First prompt builder.
 * Feeds 100% verbatim eligible banter + assessments unless approaching the model's context ceiling,
 * then compacts oldest turns first while keeping sourceTurnIds, latest turns, and board state.
 */
export function buildBudgetedPrompt(input) {
  const {
    staticPrefix,
    turns,
    boardAscii,
    recentTransitions,
    candidates,
    playerQuestion = null,
    spoilerSettings = { spoilersEnabled: false },
    theme = 'xianxia',
    contextWindowTokens = 128_000,
    reservedOutputTokens = 2_048,
    harnessOverheadTokens = 1_500,
    minRecentVerbatimTurns = 12,
    compactionBatchSize = 20,
  } = input;

  assertFinitePositiveInt(contextWindowTokens, 'contextWindowTokens');
  assertFiniteNonNegativeInt(reservedOutputTokens, 'reservedOutputTokens');
  assertFiniteNonNegativeInt(harnessOverheadTokens, 'harnessOverheadTokens');
  assertFinitePositiveInt(minRecentVerbatimTurns, 'minRecentVerbatimTurns');
  assertFinitePositiveInt(compactionBatchSize, 'compactionBatchSize');

  const usableBudget = contextWindowTokens - reservedOutputTokens - harnessOverheadTokens;
  if (usableBudget <= 0) {
    throw new ContextBudgetExceededError('Usable token budget is non-positive', {
      contextWindowTokens,
      reservedOutputTokens,
      harnessOverheadTokens,
    });
  }

  const eligibleTurns = filterTurnsBySpoilers(turns, spoilerSettings, theme);

  const suffixParts = [
    'Current Labeled Board:',
    boardAscii,
    '',
    'Recent Grid Transitions:',
    recentTransitions.length > 0 ? recentTransitions.join('\n') : '(opening position)',
  ];
  if (candidates && candidates.length > 0) {
    suffixParts.push('', 'Immutable Shortlist (select ONLY by id):');
    for (const c of candidates) {
      suffixParts.push(`- ${c.id}: ${c.moveCoord} (${c.hint ?? 'candidate'})`);
    }
  }
  if (playerQuestion) {
    suffixParts.push('', `Player Question: ${playerQuestion}`);
  }
  const dynamicSuffix = suffixParts.join('\n');

  // Verify protected prefix + suffix + newest turn fit before attempting history fitting.
  const newestTurnSlice = eligibleTurns.length > 0 ? [eligibleTurns[eligibleTurns.length - 1]] : [];
  const floorPrompt = renderFullPrompt({
    staticPrefix,
    compactedBlocks: [],
    verbatimTurns: newestTurnSlice,
    dynamicSuffix,
  });
  const floorTokens = estimateTokens(floorPrompt);
  if (floorTokens > usableBudget) {
    throw new ContextBudgetExceededError(
      'Protected prefix, newest turn, and board suffix exceed usable budget',
      { floorTokens, usableBudget },
    );
  }

  const fullPrompt = renderFullPrompt({
    staticPrefix,
    compactedBlocks: [],
    verbatimTurns: eligibleTurns,
    dynamicSuffix,
  });
  const fullTokens = estimateTokens(fullPrompt);
  if (fullTokens <= usableBudget) {
    return {
      prompt: fullPrompt,
      estimatedTokens: fullTokens,
      usableBudget,
      compacted: false,
      compactedBlocks: [],
      verbatimTurnCount: eligibleTurns.length,
    };
  }

  // Stage 1: Compact oldest turns in batches into rich summaries while preserving minRecentVerbatimTurns.
  const compactedBlocks = [];
  let cursor = 0;
  const protectedRecentStart = Math.max(0, eligibleTurns.length - Math.max(1, minRecentVerbatimTurns));

  const tryFinish = (blocks, verbatimStart) => {
    const candidatePrompt = renderFullPrompt({
      staticPrefix,
      compactedBlocks: blocks,
      verbatimTurns: eligibleTurns.slice(verbatimStart),
      dynamicSuffix,
    });
    const tokens = estimateTokens(candidatePrompt);
    if (tokens <= usableBudget) {
      return {
        prompt: candidatePrompt,
        estimatedTokens: tokens,
        usableBudget,
        compacted: true,
        compactedBlocks: blocks,
        verbatimTurnCount: eligibleTurns.length - verbatimStart,
      };
    }
    return null;
  };

  while (cursor < protectedRecentStart) {
    const batchEnd = Math.min(cursor + compactionBatchSize, protectedRecentStart);
    compactedBlocks.push(compactTurnBlock(eligibleTurns.slice(cursor, batchEnd), false));
    cursor = batchEnd;
    const ok = tryFinish(compactedBlocks, cursor);
    if (ok) return ok;
  }

  // Stage 2: Trim recent verbatim window down to at least the newest turn (index length - 1).
  while (cursor < eligibleTurns.length - 1) {
    const step = Math.max(1, Math.floor(compactionBatchSize / 2));
    const batchEnd = Math.min(cursor + step, eligibleTurns.length - 1);
    compactedBlocks.push(compactTurnBlock(eligibleTurns.slice(cursor, batchEnd), false));
    cursor = batchEnd;
    const ok = tryFinish(compactedBlocks, cursor);
    if (ok) return ok;
  }

  // Stage 3: Fold compacted blocks into compact-digest single summary preserving all sourceTurnIds in metadata.
  if (compactedBlocks.length > 0) {
    const compactedTurns = eligibleTurns.slice(0, cursor);
    const denseBlock = compactTurnBlock(compactedTurns, true);
    const ok = tryFinish([denseBlock], cursor);
    if (ok) return ok;
  }

  throw new ContextBudgetExceededError('Compacted history still exceeds usable token budget', {
    usableBudget,
    compactedBlocksCount: compactedBlocks.length,
  });
}
