import type { AiMood, CandidateMove, RemarkStyle } from '@dao-of-go/shared';
import type { AiValidatedOutput } from './types.js';

export const ALLOWED_AI_MOODS: readonly AiMood[] = [
  'calm',
  'amused',
  'impressed',
  'stern',
  'teasing',
  'focused',
];

/**
 * Generates an OpenAI/Codex-strict JSON Schema where every key in `properties`
 * appears in `required` (using nullable types for optional fields).
 */
export function buildTurnOutputSchema(options: {
  readonly allowedCandidateIds: readonly string[];
  readonly mode: 'turn' | 'comment' | 'ask';
  readonly remarkStyle?: RemarkStyle;
}): Record<string, unknown> {
  if (options.mode === 'turn' && options.allowedCandidateIds.length === 0) {
    throw new RangeError('Turn output schema requires a non-empty candidateShortlist');
  }

  const candidateProp =
    options.mode === 'turn'
      ? {
          type: 'string',
          enum: options.allowedCandidateIds.slice(),
        }
      : {
          type: 'null',
        };

  const isShortTurn =
    (options.mode === 'turn' || options.mode === 'comment') &&
    options.remarkStyle === 'short_subtext';
  const messageMaxLength = isShortTurn ? 360 : options.mode === 'ask' ? 6000 : 1500;
  const coachingMaxLength = options.mode === 'ask' ? 2500 : 1500;
  const coachingProp = isShortTurn
    ? { type: 'null' }
    : {
        type: ['string', 'null'],
        maxLength: coachingMaxLength,
      };

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    additionalProperties: false,
    required: ['selectedCandidateId', 'mood', 'message', 'coaching'],
    properties: {
      selectedCandidateId: candidateProp,
      mood: {
        type: 'string',
        enum: ALLOWED_AI_MOODS.slice(),
      },
      message: {
        type: 'string',
        minLength: 1,
        maxLength: messageMaxLength,
      },
      coaching: coachingProp,
    },
  };
}

class DuplicateJsonKeyError extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`duplicate_key:${key}`);
    this.key = key;
  }
}

/**
 * Detects duplicate keys anywhere in a JSON payload before JSON.parse collapses them.
 */
export function findDuplicateJsonKey(raw: string): string | null {
  let i = 0;
  const n = raw.length;
  const skipWs = () => {
    while (i < n && (raw[i] === ' ' || raw[i] === '\t' || raw[i] === '\n' || raw[i] === '\r')) i++;
  };
  const readString = (): string => {
    i++;
    let out = '';
    while (i < n) {
      const ch = raw[i]!;
      if (ch === '\\') {
        out += raw.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '"') {
        i++;
        return JSON.parse(`"${out}"`) as string;
      }
      out += ch;
      i++;
    }
    throw new Error('unterminated string');
  };
  const scanValue = (): void => {
    skipWs();
    if (i >= n) throw new Error('unexpected end');
    const ch = raw[i]!;
    if (ch === '"') {
      readString();
      return;
    }
    if (ch === '{') {
      i++;
      skipWs();
      const seen = new Set<string>();
      if (raw[i] === '}') {
        i++;
        return;
      }
      while (i < n) {
        skipWs();
        if (raw[i] !== '"') throw new Error('expected key');
        const key = readString();
        if (seen.has(key)) throw new DuplicateJsonKeyError(key);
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
    while (i < n && !',]} \t\n\r'.includes(raw[i]!)) i++;
  };

  try {
    scanValue();
    return null;
  } catch (err) {
    if (err instanceof DuplicateJsonKeyError) return err.key;
    return null;
  }
}

export type OutputValidationResult =
  | { readonly ok: true; readonly value: AiValidatedOutput }
  | { readonly ok: false; readonly reason: string };

/**
 * Validates structured AI JSON strictly against candidateShortlist bound to expectedGameRevision.
 * Never accepts raw board coordinates or unverified candidate IDs.
 */
export function validateAiOutput(
  rawText: string,
  options: {
    readonly mode: 'turn' | 'comment' | 'ask';
    readonly expectedGameRevision: number;
    readonly candidateShortlist: readonly CandidateMove[];
    readonly remarkStyle?: RemarkStyle;
  },
): OutputValidationResult {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, reason: 'empty_output' };
  }

  if (options.mode === 'turn' && options.candidateShortlist.length === 0) {
    return { ok: false, reason: 'empty_candidate_shortlist' };
  }

  for (const cand of options.candidateShortlist) {
    if (cand.gameRevision !== options.expectedGameRevision) {
      return { ok: false, reason: 'stale_candidate_revision' };
    }
  }

  const trimmed = rawText.trim();
  const dupKey = findDuplicateJsonKey(trimmed);
  if (dupKey !== null) {
    return { ok: false, reason: 'duplicate_key' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'not_an_object' };
  }

  const obj = parsed as Record<string, unknown>;
  const requiredKeys = ['selectedCandidateId', 'mood', 'message', 'coaching'] as const;
  const allowedKeys = new Set<string>(requiredKeys);
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      return { ok: false, reason: 'unexpected_key' };
    }
  }
  for (const reqKey of requiredKeys) {
    if (!Object.hasOwn(obj, reqKey)) {
      return { ok: false, reason: 'missing_required_key' };
    }
  }

  const allowedIds = options.candidateShortlist.map((c) => c.candidateId);
  if (options.mode === 'turn') {
    if (
      typeof obj.selectedCandidateId !== 'string' ||
      !allowedIds.includes(obj.selectedCandidateId)
    ) {
      return { ok: false, reason: 'invalid_candidate_id' };
    }
  } else if (obj.selectedCandidateId !== null) {
    return {
      ok: false,
      reason: options.mode === 'ask' ? 'unexpected_candidate_on_ask' : 'unexpected_candidate_on_comment',
    };
  }

  if (typeof obj.mood !== 'string' || !ALLOWED_AI_MOODS.includes(obj.mood as AiMood)) {
    return { ok: false, reason: 'invalid_mood' };
  }

  const isShortTurn =
    (options.mode === 'turn' || options.mode === 'comment') &&
    options.remarkStyle === 'short_subtext';
  const messageMaxLength = isShortTurn ? 360 : options.mode === 'ask' ? 6000 : 1500;
  const coachingMaxLength = options.mode === 'ask' ? 2500 : 1500;

  if (typeof obj.message !== 'string' || !obj.message.trim() || obj.message.length > messageMaxLength) {
    return { ok: false, reason: 'invalid_message' };
  }

  if (isShortTurn && obj.coaching !== null) {
    return { ok: false, reason: 'unexpected_coaching_on_short_remark' };
  }

  if (
    obj.coaching !== null &&
    (typeof obj.coaching !== 'string' || obj.coaching.length > coachingMaxLength)
  ) {
    return { ok: false, reason: 'invalid_coaching' };
  }

  const trimmedCoaching =
    typeof obj.coaching === 'string' && obj.coaching.trim() ? obj.coaching.trim() : null;

  return {
    ok: true,
    value: {
      selectedCandidateId:
        typeof obj.selectedCandidateId === 'string' ? obj.selectedCandidateId : null,
      mood: obj.mood as AiMood,
      message: obj.message.trim(),
      coaching: trimmedCoaching,
    },
  };
}
