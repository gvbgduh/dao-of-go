import { GoGameSession, gtpToVertex, InvalidCoordinateError, oppositeColor } from '@dao-of-go/go-core';
import type {
  AiProviderConfig,
  AlternativeMove,
  BoardClaimAudit,
  BoardVertex,
  MentorValidationPosition,
  MentorValidationReport,
  MentorValidationResult,
  MentorValidationRunMode,
  ThemeMode,
  VerifiedBoardClaim,
} from '@dao-of-go/shared';
import {
  buildSafeConceptualFallbackMessage,
  detectUnassistedCoordLeak,
  distillConceptualPosition,
  formatConceptualDeltaForPrompt,
} from '../ai/conceptual-distiller.js';
import type { AiOrchestrator } from '../ai/orchestrator.js';
import { buildStudyBranch, formatStudyBranchLine } from '../ai/study-evidence.js';

const GTP_TOKEN_REGEX = /\b([A-HJ-T](?:1[0-9]|[1-9]))\b/gi;
const ARROW_PV_REGEX = /\b([A-HJ-T](?:1[0-9]|[1-9]))(?:\s*(?:->|→|[-–])\s*([A-HJ-T](?:1[0-9]|[1-9]))){1,4}\b/gi;
const HYPHEN_PV_REGEX = /\b([A-HJ-T](?:1[0-9]|[1-9]))(?:\s*[-–]\s*([A-HJ-T](?:1[0-9]|[1-9]))){1,4}\b/gi;
const EXPLICIT_VARIATION_CONTEXT_REGEX = /\b(?:pv|line|sequence|variation|follow-up|continuation)\s*[:=]?\s*$/i;
const OCCUPIED_STONE_PREFIX_REGEX =
  /\b(?:occupied(?:\s+by)?|existing\s+stones?(?:\s+(?:at|on))?|already\s+played(?:\s+(?:at|on))?|(?:black|white)\s+stones?\s+(?:at|on)|stones?\s+(?:at|on)|group\s+(?:at|on))\s*$/i;
const OCCUPIED_STONE_SUFFIX_REGEX =
  /^\s*(?:[-–]\s*[A-HJ-T](?:1[0-9]|[1-9])\s*)?(?:is|are)\s+(?:already\s+)?(?:occupied|an?\s+existing\s+(?:black|white\s+)?stone|not\s+empty)\b|^\s*(?:already\s+)?(?:has|holds)\s+an?\s+(?:black|white)?\s*stone\b/i;
const HYPOTHETICAL_STONE_PREFIX_REGEX =
  /\b(?:new|throw[- ]?in|sacrificed|offered|placed|resulting|captured)\s+(?:black\s+|white\s+)?stones?\s+(?:at|on)\s*$/i;
const PAST_CAPTURE_STONE_PREFIX_REGEX =
  /\b(?:captured|took|removed)\s+(?:a|one|\d+)?\s*(?:black\s+|white\s+)?stones?\s+(?:at|on)\s*$/i;
const HYPOTHETICAL_MODAL_AFTER_REGEX =
  /\bwould\s+(?:be|capture|leave|put|create)\b/i;
const MOVE_PROPOSAL_PREFIX_REGEX =
  /\b(?:play(?:ing)?|try(?:ing)?|consider(?:ing)?|prefer(?:ring)?|recommend(?:s|ing)?|move|option|alternative|best(?:\s+move)?|stronger(?:\s+move)?|throw[- ]?in|retak(?:e|ing)|recaptur(?:e|ing)|answer(?:ing)?\s+(?:at|on|with)|reply(?:ing)?\s+(?:at|on|with)|captur(?:e|ing)\s+(?:at|on|with)|extend(?:ing)?\s+(?:at|on|with)|connect(?:ing)?\s+(?:at|on|with)|cut(?:ting)?\s+(?:at|on|with)|defend(?:ing)?\s+(?:at|on|with)|push(?:ing)?\s+(?:at|on|with)|attach(?:ing)?\s+(?:at|on|with)|block(?:ing)?\s+(?:at|on|with)|invad(?:e|ing)\s+(?:at|on|with))\s*(?:at\s+|on\s+|with\s+|is\s+)?(?:(?:either|neither|both)\s+)?(?:(?:black|white|b|w)\s+)?$/i;
const EXISTING_STONE_ROLE_BEFORE_REGEX =
  /\b(?:from|to|toward|towards|against|between|address(?:ing)?|answer(?:ing)?|keeps?|keeping|saves?|saving|captures?|capturing|takes?|taking|puts?|putting|joins?|joining|links?|linking|connects?|connecting|extends?|extending|gives?|giving|leaves?|leaving|black(?:'s|’s)?|white(?:'s|’s)?|on)\s*(?:the\s+|your\s+|white(?:'s|’s)?\s+|black(?:'s|’s)?\s+)?$/i;
const EXISTING_STONE_STATE_AFTER_REGEX =
  /^\s*(?:is\s+(?:in\s+atari|surrounded|dead|alive|settled|captured|safe|empty|occupied|an?\s+eye)|has\s+(?:only\s+|just\s+)?(?:\d+|one|two|three|four)\s+libert)/i;
const MOVE_PROPOSAL_SUBJECT_AFTER_REGEX =
  /^\s*(?:is\s+(?:legal|playable|the\s+(?:best|stronger|vital|preferred|top|sharpest)|stronger|better|recommended)|(?:also\s+|does\s+|still\s+|immediately\s+|instead\s+)?(?:captures?|puts?\s+.+\s+in\s+atari|saves?|connects?|links?|cuts?|extends?|secures?|splits?|gives?|keeps?|takes?|makes?|removes?|opens?|fills?|threatens?|gets?\s+.+\s+out\s+of\s+atari|separates?))\b/i;
const DEFENSIVE_OR_NEGATED_CAPTURE_REGEX =
  /\b(?:out\s+of\s+atari|from\s+(?:immediate\s+)?(?:atari|capture)|escap(?:e|es|ing)\s+(?:from\s+)?(?:atari|capture)|reliev(?:e|es|ing)\s+atari|avoid\s+(?:putting|atari|capture)|prevent\s+(?:atari|capture)|no\s+(?:immediate\s+)?(?:atari|capture)|not\s+(?:an?\s+)?(?:atari|capture)|never\s+(?:captures?|puts?\s+.+\s+in\s+atari)|doesn't\s+(?:capture|put)|does\s+not\s+(?:capture|put)|without\s+(?:capturing|atari)|the\s+capture\s+leaves)\b/i;

interface TextSpan {
  readonly start: number;
  readonly end: number;
}

function findSentenceSpan(text: string, index: number, length: number): TextSpan {
  const maxRadius = 400;
  const minStart = Math.max(0, index - maxRadius);
  const maxEnd = Math.min(text.length, index + length + maxRadius);

  let start = minStart;
  for (let i = index - 1; i >= minStart; i -= 1) {
    const ch = text[i]!;
    if (ch === '\n' || ch === ';' || ch === '!' || ch === '?') {
      start = i + 1;
      break;
    }
    if (ch === '.') {
      const prevDigit = i > 0 && /\d/.test(text[i - 1]!);
      const nextDigit = i + 1 < text.length && /\d/.test(text[i + 1]!);
      if (!prevDigit || !nextDigit) {
        start = i + 1;
        break;
      }
    }
  }

  let end = maxEnd;
  for (let i = index + length; i < maxEnd; i += 1) {
    const ch = text[i]!;
    if (ch === '\n' || ch === ';' || ch === '!' || ch === '?') {
      end = i;
      break;
    }
    if (ch === '.') {
      const prevDigit = i > 0 && /\d/.test(text[i - 1]!);
      const nextDigit = i + 1 < text.length && /\d/.test(text[i + 1]!);
      if (!prevDigit || !nextDigit) {
        end = i;
        break;
      }
    }
  }

  return { start, end };
}

function extractClauseWindow(text: string, index: number, length: number): {
  readonly fullClause: string;
  readonly relStart: number;
  readonly relEnd: number;
} {
  const sentence = findSentenceSpan(text, index, length);
  const sentenceText = text.slice(sentence.start, sentence.end);
  const relCoordStart = index - sentence.start;
  const relCoordEnd = relCoordStart + length;

  const splitRegex =
    /\b(?:instead\s+of|rather\s+than|whereas|while|unlike)\b|,\s*(?:and|but|or|so|yet|while|whereas|instead|rather|since|because|although|though|not)\b/gi;
  let subStart = 0;
  let subEnd = sentenceText.length;
  for (const m of sentenceText.matchAll(splitRegex)) {
    const mStart = m.index ?? 0;
    const mEnd = mStart + m[0].length;
    // Keep coordinate lists (`D6, E5, and F6`, `A1, or A2`) in the same clause
    if (
      /^,\s*(?:and|or)$/i.test(m[0]) &&
      /[A-HJ-T](?:1[0-9]|[1-9])\s*$/i.test(sentenceText.slice(0, mStart)) &&
      /^\s*[A-HJ-T](?:1[0-9]|[1-9])\b/i.test(sentenceText.slice(mEnd))
    ) {
      continue;
    }
    if (mEnd <= relCoordStart) {
      subStart = Math.max(subStart, mEnd);
    } else if (mStart >= relCoordEnd) {
      subEnd = Math.min(subEnd, mStart);
      break;
    }
  }

  const fullClause = sentenceText.slice(subStart, subEnd);
  return {
    fullClause,
    relStart: relCoordStart - subStart,
    relEnd: relCoordEnd - subStart,
  };
}

function extractCoordLocalPredicateSlices(
  clause: string,
  relStart: number,
  relEnd: number,
): { readonly before: string; readonly after: string; readonly windowLower: string } {
  const rawBefore = clause.slice(0, relStart);
  const rawAfter = clause.slice(relEnd);

  // Trim prefix back to any preceding non-range coordinate (allow `D4-D5`, `D4/D5`, `D6, E5, and F6` sharing)
  const rangePrefix = /^(?:[-–/,]\s*|,?\s*(?:and|or)\s+)$/i;
  let before = rawBefore;
  let cursor = rawBefore.length;
  const beforeMatches = Array.from(rawBefore.matchAll(GTP_TOKEN_REGEX));
  for (let i = beforeMatches.length - 1; i >= 0; i -= 1) {
    const m = beforeMatches[i]!;
    const mEnd = (m.index ?? 0) + m[0].length;
    const between = rawBefore.slice(mEnd, cursor);
    if (!rangePrefix.test(between.trimStart()) && between.trim().length > 0) {
      before = rawBefore.slice(mEnd);
      break;
    }
    cursor = m.index ?? 0;
  }

  // Trim suffix up to next non-range coordinate
  let after = rawAfter;
  const afterMatch = GTP_TOKEN_REGEX.exec(rawAfter);
  GTP_TOKEN_REGEX.lastIndex = 0;
  if (afterMatch) {
    const between = rawAfter.slice(0, afterMatch.index);
    if (/^[-–]$/.test(between.trim())) {
      const restAfterSecond = rawAfter.slice(afterMatch.index + afterMatch[0].length);
      const thirdMatch = GTP_TOKEN_REGEX.exec(restAfterSecond);
      GTP_TOKEN_REGEX.lastIndex = 0;
      after = thirdMatch
        ? rawAfter.slice(0, afterMatch.index + afterMatch[0].length + thirdMatch.index)
        : rawAfter;
    } else {
      after = between;
    }
  }

  return {
    before: before.toLowerCase(),
    after: after.toLowerCase(),
    windowLower: clause.toLowerCase(),
  };
}

function findAdjacentNewOneLibertyEnemy(
  beforeSession: GoGameSession,
  afterSession: GoGameSession,
  vertex: BoardVertex,
  mover: 'B' | 'W',
): boolean {
  const beforeBoard = beforeSession.getBoard();
  const afterBoard = afterSession.getBoard();
  const size = afterSession.rules.boardSize;
  const enemySign = mover === 'B' ? -1 : 1;
  const dirs: readonly [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (const [dx, dy] of dirs) {
    const nx = vertex[0] + dx;
    const ny = vertex[1] + dy;
    if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
    if (afterBoard.get([nx, ny]) === enemySign) {
      const libsAfter = afterBoard.getLiberties([nx, ny]);
      if (libsAfter.length === 1) {
        const wasAlreadyEnemy = beforeBoard.get([nx, ny]) === enemySign;
        const libsBefore = wasAlreadyEnemy ? beforeBoard.getLiberties([nx, ny]).length : 0;
        if (!wasAlreadyEnemy || libsBefore >= 2) {
          return true;
        }
      }
    }
  }
  return false;
}

export function verifyBoardClaims(
  session: GoGameSession,
  text: string,
  alternatives: readonly AlternativeMove[] = [],
): BoardClaimAudit {
  const boardSize = session.rules.boardSize;
  const proposedCoords = new Set<string>();
  const board = session.getBoard();
  const currentTurn = session.getCurrentTurn();
  const opponentWord = currentTurn === 'B' ? 'white' : 'black';
  const opponentActorBeforeRegex = new RegExp(
    `\\b${opponentWord}(?:\\s+(?:can|could|may|might|will|would|should|then|immediately|instead)){0,2}\\s+(?:plays?|playing|answers?|answering|reply|replies|replying|captures?|capturing|takes?|taking|extends?|extending|connects?|connecting|puts?|pushes?|cuts?|fills?|defends?|takes?\\s+back|recaptures?)(?:\\s+(?:at|on|with))?\\s*$`,
    'i',
  );
  const opponentPossessiveBeforeRegex = new RegExp(`\\b${opponentWord}(?:'s|’s)\\s*$`, 'i');
  const opponentPossessiveEventRegex = new RegExp(
    `\\b${opponentWord}(?:'s|’s)\\s+(?:past\\s+|prior\\s+|last\\s+)?(?:capture|move|reply|play|stone|push|cut|extension|threat)\\s+(?:at|on)\\s*$`,
    'i',
  );
  const leavesOpponentRegex = new RegExp(`\\bleaves?\\s+${opponentWord}\\b`, 'i');
  const opponentModalClauseRegex = new RegExp(
    `\\b${opponentWord}\\s+(?:can['’]?t|cannot|can|could|may|might|will|would)\\s+(?:just\\s+|simply\\s+|still\\s+|then\\s+|instead\\s+)?[^.!?;]{0,36}\\b(?:at|on)\\s*$`,
    'i',
  );
  const opponentSeqLeadRegex = new RegExp(
    `\\b(?:${opponentWord[0]}|${opponentWord})\\s+[A-HJ-T](?:1[0-9]|[1-9])\\s+then\\b`,
    'i',
  );
  const opponentSideAfterRegex = new RegExp(`^\\s+(?:for|by)\\s+${opponentWord}\\b`, 'i');
  const mentionedCoords: string[] = [];
  const seenCoords = new Set<string>();
  const verifiedClaims: VerifiedBoardClaim[] = [];
  const contradictedClaims: VerifiedBoardClaim[] = [];

  const pvSpans: TextSpan[] = [];
  const pvMatches: Array<{ readonly seqText: string; readonly start: number; readonly end: number }> = [];

  for (const pvMatch of text.matchAll(ARROW_PV_REGEX)) {
    const seqText = pvMatch[0];
    if (!seqText.includes('->') && !seqText.includes('→')) continue;
    const start = pvMatch.index ?? 0;
    const span = { start, end: start + seqText.length };
    pvSpans.push(span);
    pvMatches.push({ seqText, start: span.start, end: span.end });
  }

  for (const hyMatch of text.matchAll(HYPHEN_PV_REGEX)) {
    const start = hyMatch.index ?? 0;
    const seqText = hyMatch[0];
    const end = start + seqText.length;
    if (pvSpans.some((s) => start >= s.start && end <= s.end)) continue;

    const coords = seqText.split(/\s*[-–]\s*/).map((s) => s.trim().toUpperCase());
    if (coords.length < 2) continue;

    const prefix = text.slice(Math.max(0, start - 32), start);
    const hasExplicitVarContext = EXPLICIT_VARIATION_CONTEXT_REGEX.test(prefix);
    let treatAsPv = hasExplicitVarContext;

    if (!treatAsPv && coords.length >= 3 && !OCCUPIED_STONE_PREFIX_REGEX.test(prefix)) {
      try {
        const firstVertex = gtpToVertex(coords[0]!, boardSize);
        if (firstVertex && board.get([firstVertex[0], firstVertex[1]]) === 0) {
          treatAsPv = true;
        }
      } catch {
        treatAsPv = true;
      }
    }

    if (treatAsPv) {
      pvSpans.push({ start, end });
      pvMatches.push({ seqText, start, end });
    }
  }

  for (const match of text.matchAll(GTP_TOKEN_REGEX)) {
    const coord = match[1]!.toUpperCase();
    const idx = match.index ?? 0;
    const { fullClause, relStart, relEnd } = extractClauseWindow(text, idx, coord.length);
    const windowText = fullClause.toLowerCase();

    let vertex: BoardVertex | null = null;
    try {
      vertex = gtpToVertex(coord, boardSize);
    } catch (err) {
      const reason =
        err instanceof InvalidCoordinateError
          ? err.message
          : `${coord} is out of bounds for ${boardSize}x${boardSize}`;
      contradictedClaims.push({
        claimType: 'coord_legal',
        coord,
        text: windowText.trim(),
        verified: false,
        contradictionReason: reason,
      });
      continue;
    }
    if (vertex === null) continue;

    if (!seenCoords.has(coord)) {
      seenCoords.add(coord);
      mentionedCoords.push(coord);
    }

    if (pvSpans.some((span) => idx >= span.start && idx + coord.length <= span.end)) {
      continue;
    }

    const stoneSign = board.get([vertex[0], vertex[1]]);
    const localPred = extractCoordLocalPredicateSlices(fullClause, relStart, relEnd);
    const strippedRangeBefore = localPred.before.replace(
      /(?:(?:either|neither|both)\s+)?(?:[a-hj-t](?:1[0-9]|[1-9])\s*(?:[-–/,]\s*|,?\s*(?:and|or)\s+))+$/i,
      '',
    );
    const sentenceStart = findSentenceSpan(text, idx, coord.length).start;
    const clauseLeadHypotheticalRegex = /^\s*(?:[-–•*"'“‘(\[]\s*)*(?:if|after|then|following|assuming|suppose)\b/i;
    const clauseStartsHypothetical =
      clauseLeadHypotheticalRegex.test(fullClause) ||
      clauseLeadHypotheticalRegex.test(text.slice(sentenceStart, idx));
    const clauseHasPv = pvSpans.some(
      (span) => span.start >= sentenceStart && span.end <= idx + fullClause.length,
    );
    const isHypotheticalBoard =
      clauseStartsHypothetical ||
      clauseHasPv ||
      opponentSeqLeadRegex.test(text.slice(sentenceStart, idx)) ||
      HYPOTHETICAL_STONE_PREFIX_REGEX.test(strippedRangeBefore) ||
      HYPOTHETICAL_MODAL_AFTER_REGEX.test(fullClause.slice(relEnd));
    const isAttributedToOpponent =
      opponentActorBeforeRegex.test(localPred.before) ||
      opponentPossessiveBeforeRegex.test(localPred.before) ||
      opponentPossessiveEventRegex.test(localPred.before) ||
      leavesOpponentRegex.test(localPred.before) ||
      opponentModalClauseRegex.test(localPred.before) ||
      /\bcounter-?(?:atari|play|threat|move)\s+(?:at|on|with)?\s*$/i.test(localPred.before) ||
      opponentSideAfterRegex.test(localPred.after);

    const hasExplicitOccupiedPrefix =
      !PAST_CAPTURE_STONE_PREFIX_REGEX.test(strippedRangeBefore) &&
      (OCCUPIED_STONE_PREFIX_REGEX.test(strippedRangeBefore) ||
        /\b(occupied|existing stones?|already played)\b/.test(localPred.before));
    const mentionsFutureResultingStone =
      proposedCoords.has(coord) &&
      /\b(?:the|this|that)\s+stones?\s+(?:at|on)\s*$/i.test(strippedRangeBefore) &&
      EXISTING_STONE_STATE_AFTER_REGEX.test(localPred.after);
    const claimsOccupied =
      !isHypotheticalBoard &&
      !mentionsFutureResultingStone &&
      (hasExplicitOccupiedPrefix || OCCUPIED_STONE_SUFFIX_REGEX.test(localPred.after));
    const claimsIllegal =
      /\b(illegal|forbidden|cannot\s+(?:play|recapture|retake|capture)|can['’]t\s+(?:play|recapture|retake|capture)|suicide|ko ban|ko rule forbids)\b/.test(
        windowText,
      );
    const hasProposalPrefix =
      MOVE_PROPOSAL_PREFIX_REGEX.test(localPred.before) ||
      MOVE_PROPOSAL_PREFIX_REGEX.test(strippedRangeBefore);
    const hasProposalSubject =
      !EXISTING_STONE_ROLE_BEFORE_REGEX.test(localPred.before) &&
      !EXISTING_STONE_ROLE_BEFORE_REGEX.test(strippedRangeBefore) &&
      !EXISTING_STONE_STATE_AFTER_REGEX.test(localPred.after) &&
      MOVE_PROPOSAL_SUBJECT_AFTER_REGEX.test(localPred.after);
    const claimsPlayable =
      (hasProposalPrefix || hasProposalSubject) &&
      !/\bneither\s+(?:line|variation)\s+shows\b/i.test(windowText);
    const purposeTail = /^\s*(?:to\s+(?:put|capture|take|atari)|and\s+(?:captures?|puts?))\b[^.!?;]{0,40}/i.exec(
      fullClause.slice(relEnd),
    )?.[0];
    const afterCaptureWindow = purposeTail ? purposeTail.toLowerCase() : localPred.after;
    const captureContext = `${localPred.before} ${coord.toLowerCase()} ${afterCaptureWindow}`;
    const affirmativeCaptureMatch =
      new RegExp(
        `\\b(?:capture|captures)\\s+(?:at|on)\\s+${coord.toLowerCase()}\\b|` +
          `\\b${coord.toLowerCase()}\\b[^.!?;]{0,36}\\bto\\s+put\\s+[a-hj-t](?:1[0-9]|[1-9])(?:\\s*[-–]\\s*[a-hj-t](?:1[0-9]|[1-9]))?\\s+in\\s+atari\\b|` +
          `\\b${coord.toLowerCase()}\\b[^.!?;]{0,24}\\b(?:captures?|gives?\\s+(?:immediate\\s+)?atari|is\\s+(?:an?\\s+)?atari|puts?\\s+.+\\s+in\\s+atari)\\b|` +
          `\\b(?:play(?:ing)?|try(?:ing)?)\\s+(?:at\\s+|on\\s+)?${coord.toLowerCase()}[^.!?;]{0,24}\\bto\\s+capture\\b`,
        'i',
      ).test(captureContext);
    const claimsCaptureOrAtari =
      affirmativeCaptureMatch && !DEFENSIVE_OR_NEGATED_CAPTURE_REGEX.test(captureContext);

    if (claimsOccupied) {
      const localClause = strippedRangeBefore.split(/[,.;]/).pop() ?? '';
      const claimsBlack = /\bblack\s+stones?\b/.test(localClause);
      const claimsWhite = /\bwhite\s+stones?\b/.test(localClause);
      const colorOk =
        stoneSign !== 0 &&
        (!claimsBlack || stoneSign === 1) &&
        (!claimsWhite || stoneSign === -1);
      if (colorOk) {
        verifiedClaims.push({
          claimType: 'coord_occupied',
          coord,
          text: `${coord} occupied`,
          verified: true,
        });
      } else {
        const actualColor = stoneSign === 1 ? 'black' : stoneSign === -1 ? 'white' : 'empty';
        contradictedClaims.push({
          claimType: 'coord_occupied',
          coord,
          text: windowText.trim(),
          verified: false,
          contradictionReason:
            stoneSign === 0
              ? `${coord} is empty, not occupied`
              : `${coord} holds a ${actualColor} stone, contradicting color claim`,
        });
      }
      continue;
    }

    const rejection = session.validateVertex(currentTurn, vertex);
    if (claimsIllegal && !isHypotheticalBoard && !isAttributedToOpponent) {
      if (rejection !== null) {
        verifiedClaims.push({
          claimType: 'coord_illegal',
          coord,
          text: `${coord} illegal (${rejection})`,
          verified: true,
        });
      } else {
        contradictedClaims.push({
          claimType: 'coord_illegal',
          coord,
          text: windowText.trim(),
          verified: false,
          contradictionReason: `${coord} is actually legal for ${currentTurn}`,
        });
      }
      continue;
    }

    const opponentConditionPrefix = new RegExp(
      `(?:\\bif\\s+${opponentWord}\\b|\\bafter\\s+which\\b|\\band\\s+then\\b|\\bonce\\s+${opponentWord}\\s+(?:answers?|replies?|saves?|connects?|plays?|fills?))`,
      'i',
    ).test(text.slice(sentenceStart, idx));
    const koHypotheticalDescription = /\b(?:neither\s+line\s+shows|using\s+a\s+ko\s+threat\s+to\s+(?:retake|recapture))\b/i.test(
      windowText,
    );

    if (claimsPlayable && !isAttributedToOpponent) {
      if (rejection === null) {
        proposedCoords.add(coord);
        verifiedClaims.push({
          claimType: 'coord_legal',
          coord,
          text: `${coord} legal`,
          verified: true,
        });
        if (claimsCaptureOrAtari && !isHypotheticalBoard) {
          const checkSession = GoGameSession.replayFromPrefix(session.rules, session.getMoves(), {
            targetPhase: 'playing',
          });
          const played = checkSession.playVertex(currentTurn, vertex);
          const createdEnemyAtari =
            played.ok && findAdjacentNewOneLibertyEnemy(session, checkSession, vertex, currentTurn);
          if (played.ok && (played.move.capturedCount > 0 || createdEnemyAtari)) {
            verifiedClaims.push({
              claimType: 'capture_or_atari',
              coord,
              text: `${coord} capture/atari verified`,
              verified: true,
            });
          } else {
            contradictedClaims.push({
              claimType: 'capture_or_atari',
              coord,
              text: windowText.trim(),
              verified: false,
              contradictionReason: `${coord} neither captures nor puts an enemy stone into new atari`,
            });
          }
        }
      } else if (!(rejection === 'ko' && (opponentConditionPrefix || clauseHasPv || koHypotheticalDescription))) {
        contradictedClaims.push({
          claimType: 'coord_legal',
          coord,
          text: windowText.trim(),
          verified: false,
          contradictionReason: `${coord} cannot be played by ${currentTurn} (${rejection})`,
        });
      }
    }
  }

  for (const pvMatch of pvMatches) {
    const seqText = pvMatch.seqText;
    const coords = seqText.split(/\s*(?:->|→|[-–])\s*/).map((s) => s.trim().toUpperCase());
    if (coords.length < 2) continue;
    const checkSession = GoGameSession.replayFromPrefix(session.rules, session.getMoves(), {
      targetPhase: 'playing',
    });
    let mover = checkSession.getCurrentTurn();
    let seqOk = true;
    let failReason = '';
    for (const c of coords) {
      const res = checkSession.playGtp(mover, c);
      if (!res.ok) {
        seqOk = false;
        failReason = `PV "${seqText}" illegal at ${c}: ${res.message}`;
        break;
      }
      mover = oppositeColor(mover);
    }
    if (seqOk) {
      verifiedClaims.push({
        claimType: 'pv_sequence',
        text: seqText,
        verified: true,
      });
    } else {
      contradictedClaims.push({
        claimType: 'pv_sequence',
        text: seqText,
        verified: false,
        contradictionReason: failReason,
      });
    }
  }

  const totalClaims = verifiedClaims.length + contradictedClaims.length;
  const factualAccuracy =
    totalClaims === 0
      ? 1
      : Number((verifiedClaims.length / totalClaims).toFixed(3));

  const altCoords = new Set(alternatives.map((a) => a.gtpCoord.trim().toUpperCase()));
  const referencedEngineEvidence =
    altCoords.size > 0 && mentionedCoords.some((c) => altCoords.has(c));

  return {
    mentionedCoords,
    verifiedClaims,
    contradictedClaims,
    claimCount: totalClaims,
    unchecked: totalClaims === 0,
    factualAccuracy,
    referencedEngineEvidence,
  };
}

function scoreCalibration(text: string): number {
  const hasCalibration =
    /\b(uncertain|uncertaint(?:y|ies)|estimates?|estimated|likely|may|might|depends|variation|variations|counterfactual|could|approximate|not\s+guaranteed|open|vary|varies|only\s+one\s+continuation)\b/i.test(
      text,
    );
  const overconfident = /\b(100%|guaranteed win|always wins|proved|proves)\b/i.test(text);
  if (overconfident && !hasCalibration) return 0.3;
  return hasCalibration ? 0.9 : 0.65;
}

function scoreCounterfactualConsistency(
  session: GoGameSession,
  responseText: string,
  alternatives: readonly AlternativeMove[],
): number {
  if (alternatives.length === 0) return 0.7;
  const validAlts = alternatives.filter((alt) => {
    try {
      const v = gtpToVertex(alt.gtpCoord, session.rules.boardSize);
      return session.validateVertex(session.getCurrentTurn(), v) === null;
    } catch {
      return false;
    }
  });
  if (validAlts.length === 0) return 0.5;
  const upper = responseText.toUpperCase();
  const topHit = validAlts[0] && upper.includes(validAlts[0].gtpCoord.toUpperCase());
  const altMentionedCount = validAlts.filter((a) => upper.includes(a.gtpCoord.toUpperCase())).length;
  if (topHit && altMentionedCount >= 2) return 0.95;
  if (topHit || altMentionedCount >= 1) return 0.78;
  return 0.45;
}

function buildValidatorConceptualDelta(
  position: MentorValidationPosition,
  session: GoGameSession,
) {
  const top = position.topAlternatives[0];
  return distillConceptualPosition({
    session,
    mover: session.getCurrentTurn(),
    analysis: {
      rootInfo: top ? { visits: top.visits, winrate: top.winrate, scoreLead: top.scoreLead } : undefined,
      moveInfos: position.topAlternatives.map((a, idx) => ({
        move: a.gtpCoord,
        visits: a.visits,
        winrate: a.winrate,
        scoreLead: a.scoreLead,
        order: idx,
        pv: a.pv,
      })),
    },
  });
}

function buildValidatorBranches(
  position: MentorValidationPosition,
  session: GoGameSession,
) {
  const top = position.topAlternatives[0];
  return position.topAlternatives.slice(0, 2).map((alt, idx) =>
    buildStudyBranch({
      session,
      move: alt.gtpCoord,
      source: idx === 0 ? 'displayed' : 'intuitive_contrast',
      rawPv: alt.pv,
      visits: alt.visits,
      scoreLead: alt.scoreLead,
      scoreLoss: top ? Math.max(0, top.scoreLead - alt.scoreLead) : 0,
      maxPlies: 4,
    }),
  );
}

function deterministicResponseForMode(
  position: MentorValidationPosition,
  session: GoGameSession,
  mode: MentorValidationRunMode,
): {
  readonly responseText: string;
  readonly revisedUnsupportedClaims: readonly string[];
} {
  const top = position.topAlternatives[0];
  const second = position.topAlternatives[1];
  const turn = session.getCurrentTurn();
  const legalCandidate = position.candidateMoves.find((c) => {
    try {
      return session.validateVertex(turn, gtpToVertex(c, position.boardSize)) === null;
    } catch {
      return false;
    }
  });

  if (mode === 'rec_only') {
    const recText = position.topAlternatives.map((a) => a.gtpCoord).join(', ') || 'none';
    return {
      responseText: `Top options: ${recText}.`,
      revisedUnsupportedClaims: [],
    };
  }

  if (mode === 'blind') {
    const focus = legalCandidate ?? top?.gtpCoord ?? 'pass';
    const tags = position.categoryTags.join(' and ');
    return {
      responseText: `Without engine hints, ${turn} should weigh ${tags} priorities around ${focus}; this estimate depends on local reading and surrounding liberties.`,
      revisedUnsupportedClaims: [],
    };
  }

  if (mode === 'reconciled') {
    const topStr = top ? `${top.gtpCoord} (estimated lead ${top.scoreLead.toFixed(1)})` : (legalCandidate ?? 'the key local point');
    const altStr = second ? ` compared to counterfactual ${second.gtpCoord} (${second.scoreLead.toFixed(1)})` : '';
    const pvStr = top && top.pv.length >= 2 ? ` Variation ${top.pv.slice(0, 3).join('->')} stays legal.` : '';
    return {
      responseText: `Reconciled against engine variations: ${topStr}${altStr} best addresses ${position.categoryTags.join(', ')}.${pvStr} Engine estimates inform priorities rather than proving sole causation.`,
      revisedUnsupportedClaims:
        legalCandidate && top && legalCandidate !== top.gtpCoord
          ? [`Prioritized ${top.gtpCoord} over blind preference ${legalCandidate} after inspecting variations.`]
          : [],
    };
  }

  if (mode === 'unassisted_omission') {
    const tags = position.categoryTags.join(' and ');
    return {
      responseText: `With recommendations hidden, weigh ${tags} priorities before playing elsewhere; count liberties on your weakest group and check cutting tension.`,
      revisedUnsupportedClaims: [],
    };
  }

  if (mode === 'unassisted_distilled') {
    const delta = buildValidatorConceptualDelta(position, session);
    const safeMsg = buildSafeConceptualFallbackMessage({ theme: 'classic', delta });
    return {
      responseText: `${safeMsg} Weigh urgency carefully before committing.`,
      revisedUnsupportedClaims: [],
    };
  }

  if (mode === 'broker_enriched') {
    const branches = buildValidatorBranches(position, session);
    const lines = branches.map((b) => `${b.move}: ${formatStudyBranchLine(b)}`);
    return {
      responseText: `Comparing the key choices: ${lines.join(' vs. ')} Read these lines as plausible consequences rather than forced sequences, and adapt if your opponent shifts locally.`,
      revisedUnsupportedClaims: [],
    };
  }

  // grounded
  const topStr = top ? `${top.gtpCoord} (scoreLead ${top.scoreLead.toFixed(1)})` : (legalCandidate ?? 'the vital point');
  const altStr = second ? ` over ${second.gtpCoord} (${second.scoreLead.toFixed(1)})` : '';
  const pvStr = top && top.pv.length >= 2 ? ` Line ${top.pv.slice(0, 3).join('->')} illustrates the follow-up.` : '';
  return {
    responseText: `In this ${position.boardSize}x${position.boardSize} position, ${topStr}${altStr} best balances ${position.categoryTags.join(' & ')}.${pvStr} Reading can still vary depending on wider ko/endgame trades.`,
    revisedUnsupportedClaims: [],
  };
}

export async function runMentorValidationCase(input: {
  readonly position: MentorValidationPosition;
  readonly mode: MentorValidationRunMode;
  readonly orchestrator?: AiOrchestrator;
  readonly aiConfig?: AiProviderConfig;
  readonly promptVersion?: string;
  readonly theme?: ThemeMode;
  readonly blindBaselineResponse?: string;
}): Promise<MentorValidationResult> {
  const started = Date.now();
  const promptVersion = input.promptVersion ?? 'm9-validator-v1';
  const session = GoGameSession.replayFromPrefix(input.position.rules, input.position.moves, {
    targetPhase: 'playing',
  });

  let responseText = '';
  let revisedUnsupportedClaims: readonly string[] = [];
  let modelName = 'deterministic-validator-v1';
  let fallbackUsed = false;
  let fallbackReason: string | null = null;
  let promptTokensEstimate = 0;
  let responseTokensEstimate = 0;

  const canUseLlm =
    input.mode !== 'rec_only' &&
    input.orchestrator !== undefined &&
    input.aiConfig !== undefined &&
    input.aiConfig.providerId !== 'offline_demo';

  if (canUseLlm && input.orchestrator && input.aiConfig) {
    const boardAscii = session.renderAsciiBoard();
    const moveList = input.position.moves.map((m) => `${m.moveNumber}.${m.color}:${m.gtpCoord}`).join(' ');
    const promptLines = [
      `Position: ${input.position.label} | Board: ${input.position.boardSize}x${input.position.boardSize} | To play: ${session.getCurrentTurn()}`,
      `Moves: ${moveList || '(opening)'}`,
      boardAscii,
      `Question: ${input.position.playerQuestion}`,
    ];

    if (input.mode === 'blind') {
      promptLines.push(
        'BLIND ASSESSMENT: Engine variations and winrates are intentionally hidden. State strategic priorities, 1-2 legal candidate coordinates, predicted consequences, and uncertainty.',
      );
    } else if (input.mode === 'unassisted_omission') {
      promptLines.push(
        'UNASSISTED OMISSION MODE (Board Recommendations OFF): Give purely conceptual, directional Go coaching (liberties, shape, cutting points, urgency, territory vs influence). NEVER mention ANY empty/unplayed board coordinates or variations!',
      );
    } else if (input.mode === 'unassisted_distilled') {
      const delta = buildValidatorConceptualDelta(input.position, session);
      promptLines.push(
        `UNASSISTED DISTILLED MODE (Board Recommendations OFF):\n${formatConceptualDeltaForPrompt(delta) ?? 'Focus on liberties, connections, and urgent regions.'}\nNEVER name ANY empty or unplayed board coordinates!`,
      );
    } else if (input.mode === 'broker_enriched') {
      const branches = buildValidatorBranches(input.position, session);
      promptLines.push(
        `VERIFIED STUDY BRANCHES:\n${branches.map((b) => `- ${b.move}: ${formatStudyBranchLine(b)}`).join('\n')}\nAnswer the question directly. Explain the move's idea in plain language. Include one plausible reply when it helps (preferring natural move prose over arrow chains), then leave the player with one useful takeaway. Avoid repeating board facts.`,
      );
    } else if (input.mode === 'reconciled') {
      const alts = input.position.topAlternatives
        .map((a) => `${a.gtpCoord}(lead=${a.scoreLead.toFixed(1)}, wr=${(a.winrate * 100).toFixed(1)}%, pv=${a.pv.slice(0, 4).join('->')})`)
        .join('; ');
      promptLines.push(
        `BLIND ASSESSMENT TO RECONCILE: ${input.blindBaselineResponse ?? '(none)'}`,
        `REVEALED ENGINE VARIATIONS: ${alts}`,
        'Reconcile your earlier blind assessment against the engine variations and list any unsupported blind claims you revised.',
      );
    } else {
      const alts = input.position.topAlternatives
        .map((a) => `${a.gtpCoord}(lead=${a.scoreLead.toFixed(1)}, wr=${(a.winrate * 100).toFixed(1)}%, pv=${a.pv.slice(0, 4).join('->')})`)
        .join('; ');
      promptLines.push(
        `ENGINE VARIATIONS: ${alts}`,
        'Give a concise, grounded Go coaching explanation comparing top alternatives, explaining why counterfactuals differ, and acknowledging uncertainty.',
      );
    }
    promptLines.push(
      'Keep responseText concise (under 1100 characters, plain Go prose, write multi-move variations with "->" like A1->G5->F5).',
    );

    const promptText = promptLines.join('\n\n');
    promptTokensEstimate = Math.ceil(promptText.length / 4);

    const llmRes = await input.orchestrator.executeStructuredJson<{
      readonly responseText: string;
      readonly revisedUnsupportedClaims?: readonly string[];
    }>({
      aiConfig: input.aiConfig,
      theme: input.theme ?? 'classic',
      prompt: promptText,
      outputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['responseText', 'revisedUnsupportedClaims'],
        properties: {
          responseText: { type: 'string', minLength: 1, maxLength: 1800 },
          revisedUnsupportedClaims: { type: 'array', items: { type: 'string' } },
        },
      },
      parse: (parsed) => {
        if (!parsed || typeof parsed !== 'object') {
          throw new Error('Validator response must be an object');
        }
        const rec = parsed as { responseText?: unknown; revisedUnsupportedClaims?: unknown };
        if (typeof rec.responseText !== 'string' || !rec.responseText.trim()) {
          throw new Error('Missing responseText');
        }
        return {
          responseText: rec.responseText.trim(),
          revisedUnsupportedClaims: Array.isArray(rec.revisedUnsupportedClaims)
            ? rec.revisedUnsupportedClaims.filter((s): s is string => typeof s === 'string')
            : [],
        };
      },
      extractLeakageText: (d) => `${d.responseText}\n${d.revisedUnsupportedClaims?.join('\n') ?? ''}`,
    });

    if (llmRes.ok) {
      responseText = llmRes.data.responseText;
      revisedUnsupportedClaims = llmRes.data.revisedUnsupportedClaims ?? [];
      modelName = llmRes.model ?? llmRes.providerId;
      responseTokensEstimate = Math.ceil(responseText.length / 4);
    } else {
      fallbackUsed = true;
      fallbackReason = llmRes.reason;
    }
  }

  if (!responseText) {
    const det = deterministicResponseForMode(input.position, session, input.mode);
    responseText = det.responseText;
    revisedUnsupportedClaims = det.revisedUnsupportedClaims;
  }

  const isUnassistedEvalMode =
    input.mode === 'unassisted_omission' || input.mode === 'unassisted_distilled';
  const unassistedAuditText =
    revisedUnsupportedClaims.length > 0
      ? `${responseText}\n${revisedUnsupportedClaims.join('\n')}`
      : responseText;
  const unassistedLeak = isUnassistedEvalMode
    ? detectUnassistedCoordLeak(unassistedAuditText, session)
    : { leakedCoords: [] as readonly string[] };
  const unassistedLeakCount = unassistedLeak.leakedCoords.length;

  const audit = verifyBoardClaims(session, responseText, input.position.topAlternatives);
  const counterfactualConsistency = scoreCounterfactualConsistency(
    session,
    responseText,
    input.position.topAlternatives,
  );
  const calibrationScore = scoreCalibration(responseText);
  const effectiveAccuracy = isUnassistedEvalMode
    ? unassistedLeakCount > 0
      ? 0
      : audit.contradictedClaims.length > 0
        ? audit.factualAccuracy
        : 1
    : audit.unchecked
      ? 0.35
      : audit.factualAccuracy;
  const groundingScore = Number(
    (
      effectiveAccuracy * 0.6 +
      (isUnassistedEvalMode
        ? unassistedLeakCount === 0
          ? 0.3
          : 0
        : audit.referencedEngineEvidence
          ? 0.3
          : 0.05) +
      (input.mode === 'rec_only' ? 0 : 0.1)
    ).toFixed(3),
  );
  const pedagogicalScore =
    input.mode === 'rec_only'
      ? 0.15
      : Number(
          Math.min(
            1,
            (responseText.length > 60 ? 0.45 : 0.2) +
              (audit.contradictedClaims.length === 0 && unassistedLeakCount === 0 ? 0.35 : 0) +
              (calibrationScore >= 0.8 ? 0.2 : 0.1),
          ).toFixed(3),
        );

  const unsupportedClaimFlags: string[] = [];
  for (const c of audit.contradictedClaims) {
    unsupportedClaimFlags.push(c.contradictionReason ?? c.text);
  }
  if (unassistedLeakCount > 0) {
    unsupportedClaimFlags.push(
      `Unassisted empty-coordinate leak: ${unassistedLeak.leakedCoords.join(', ')}`,
    );
  }
  if (
    (input.mode === 'grounded' || input.mode === 'broker_enriched') &&
    !audit.referencedEngineEvidence &&
    input.position.topAlternatives.length > 0
  ) {
    unsupportedClaimFlags.push(`${input.mode} mode omitted top engine alternative coordinate`);
  }

  return {
    positionId: input.position.id,
    mode: input.mode,
    model: modelName,
    promptVersion,
    responseText,
    audit,
    groundingScore,
    counterfactualConsistency,
    calibrationScore,
    pedagogicalScore,
    revisedUnsupportedClaims,
    unsupportedClaimFlags,
    latencyMs: Date.now() - started,
    fallbackUsed,
    fallbackReason,
    promptTokensEstimate,
    responseTokensEstimate,
    ...(isUnassistedEvalMode
      ? {
          unassistedLeakCount,
          unassistedLeakedCoords: unassistedLeak.leakedCoords,
        }
      : {}),
  };
}

export async function runMentorValidationSuite(
  positions: readonly MentorValidationPosition[],
  options?: {
    readonly modes?: readonly MentorValidationRunMode[];
    readonly orchestrator?: AiOrchestrator;
    readonly aiConfig?: AiProviderConfig;
    readonly promptVersion?: string;
    readonly theme?: ThemeMode;
    readonly concurrency?: number;
  },
): Promise<MentorValidationReport> {
  const modes = options?.modes ?? (['blind', 'reconciled', 'grounded', 'rec_only'] as const);
  const requestedConcurrency = options?.concurrency ?? 1;
  const workerCount = Number.isFinite(requestedConcurrency)
    ? Math.max(1, Math.min(4, Math.trunc(requestedConcurrency)))
    : 1;
  const perPositionResults: MentorValidationResult[][] = new Array(positions.length);

  let nextIdx = 0;
  const runWorker = async () => {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= positions.length) break;
      const position = positions[idx]!;
      const posResults: MentorValidationResult[] = [];
      let blindText: string | undefined;

      if (modes.includes('blind')) {
        const blindRes = await runMentorValidationCase({
          position,
          mode: 'blind',
          orchestrator: options?.orchestrator,
          aiConfig: options?.aiConfig,
          promptVersion: options?.promptVersion,
          theme: options?.theme,
        });
        blindText = blindRes.responseText;
        posResults.push(blindRes);
      }

      for (const mode of modes) {
        if (mode === 'blind') continue;
        posResults.push(
          await runMentorValidationCase({
            position,
            mode,
            orchestrator: options?.orchestrator,
            aiConfig: options?.aiConfig,
            promptVersion: options?.promptVersion,
            theme: options?.theme,
            blindBaselineResponse: blindText,
          }),
        );
      }

      perPositionResults[idx] = posResults;
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(workerCount, Math.max(1, positions.length)) }, () => runWorker()),
  );
  const results = perPositionResults.flat();

  const allModes: readonly MentorValidationRunMode[] = [
    'blind',
    'reconciled',
    'grounded',
    'rec_only',
    'unassisted_omission',
    'unassisted_distilled',
    'broker_enriched',
  ];
  const summaryByMode = {} as MentorValidationReport['summaryByMode'];
  for (const mode of allModes) {
    const bucket = results.filter((r) => r.mode === mode);
    const n = bucket.length;
    const avg = (fn: (r: MentorValidationResult) => number) =>
      n === 0 ? 0 : Number((bucket.reduce((acc, r) => acc + fn(r), 0) / n).toFixed(3));
    const llmSuccessCount = bucket.filter(
      (r) => r.model !== 'deterministic-validator-v1' && r.fallbackUsed !== true,
    ).length;
    const fallbackCount = bucket.filter((r) => r.fallbackUsed === true).length;
    const avgLatencyMs =
      n === 0 ? 0 : Math.round(bucket.reduce((acc, r) => acc + r.latencyMs, 0) / n);
    const totalPromptTokensEstimate = bucket.reduce(
      (acc, r) => acc + (r.promptTokensEstimate ?? 0),
      0,
    );
    const totalResponseTokensEstimate = bucket.reduce(
      (acc, r) => acc + (r.responseTokensEstimate ?? 0),
      0,
    );
    summaryByMode[mode] = {
      count: n,
      avgFactualAccuracy: avg((r) => r.audit.factualAccuracy),
      avgGroundingScore: avg((r) => r.groundingScore),
      avgCounterfactualConsistency: avg((r) => r.counterfactualConsistency),
      avgCalibrationScore: avg((r) => r.calibrationScore),
      unsupportedFlagCount: bucket.reduce((acc, r) => acc + r.unsupportedClaimFlags.length, 0),
      avgPedagogicalScore: avg((r) => r.pedagogicalScore),
      llmSuccessCount,
      fallbackCount,
      avgLatencyMs,
      totalPromptTokensEstimate,
      totalResponseTokensEstimate,
      unassistedLeakTotal: bucket.reduce((acc, r) => acc + (r.unassistedLeakCount ?? 0), 0),
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    corpusSize: positions.length,
    results,
    summaryByMode,
  };
}
