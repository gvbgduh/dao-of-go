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
import type { AiOrchestrator } from '../ai/orchestrator.js';

const GTP_TOKEN_REGEX = /\b([A-HJ-T](?:1[0-9]|[1-9]))\b/g;
const PV_SEQUENCE_REGEX = /\b([A-HJ-T](?:1[0-9]|[1-9]))(?:\s*(?:->|→|-)\s*([A-HJ-T](?:1[0-9]|[1-9]))){1,4}\b/g;

function extractSentenceWindow(text: string, index: number, radius = 64): string {
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + radius);
  return text.slice(start, end).toLowerCase();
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
  const board = session.getBoard();
  const currentTurn = session.getCurrentTurn();
  const mentionedCoords: string[] = [];
  const seenCoords = new Set<string>();
  const verifiedClaims: VerifiedBoardClaim[] = [];
  const contradictedClaims: VerifiedBoardClaim[] = [];

  for (const match of text.matchAll(GTP_TOKEN_REGEX)) {
    const coord = match[1]!;
    const idx = match.index ?? 0;
    const windowText = extractSentenceWindow(text, idx);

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

    const stoneSign = board.get([vertex[0], vertex[1]]);
    const claimsOccupied =
      /\b(occupied|existing stone|already played|black stone at|white stone at|stone at|stone on)\b/.test(
        windowText,
      );
    const claimsIllegal =
      /\b(illegal|forbidden|cannot play|can't play|suicide|ko ban|ko rule forbids)\b/.test(
        windowText,
      );
    const claimsPlayable =
      /\b(play|playing|try|consider|prefer|stronger|alternative|best|recommend|answer|connect|cut|extend|atari|capture|defend|live)\b/.test(
        windowText,
      );
    const claimsCaptureOrAtari = /\b(capture|captures|atari)\b/.test(windowText);

    if (claimsOccupied) {
      const localClause = text
        .slice(Math.max(0, idx - 32), idx)
        .toLowerCase()
        .split(/[,.;]/)
        .pop() ?? '';
      const claimsBlack = /\bblack\s+stone\b/.test(localClause);
      const claimsWhite = /\bwhite\s+stone\b/.test(localClause);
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
    if (claimsIllegal) {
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

    if (claimsPlayable) {
      if (rejection === null) {
        verifiedClaims.push({
          claimType: 'coord_legal',
          coord,
          text: `${coord} legal`,
          verified: true,
        });
        if (claimsCaptureOrAtari) {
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
      } else {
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

  for (const pvMatch of text.matchAll(PV_SEQUENCE_REGEX)) {
    const seqText = pvMatch[0];
    const coords = seqText.split(/\s*(?:->|→|-)\s*/).map((s) => s.trim().toUpperCase());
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
    /\b(uncertain|estimate|likely|may|might|depends|variation|counterfactual|could)\b/i.test(text);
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
    } else if (input.mode === 'reconciled') {
      const alts = input.position.topAlternatives
        .map((a) => `${a.gtpCoord}(lead=${a.scoreLead.toFixed(1)}, wr=${(a.winrate * 100).toFixed(1)}%, pv=${a.pv.slice(0, 4).join('-')})`)
        .join('; ');
      promptLines.push(
        `BLIND ASSESSMENT TO RECONCILE: ${input.blindBaselineResponse ?? '(none)'}`,
        `REVEALED ENGINE VARIATIONS: ${alts}`,
        'Reconcile your earlier blind assessment against the engine variations and list any unsupported blind claims you revised.',
      );
    } else {
      const alts = input.position.topAlternatives
        .map((a) => `${a.gtpCoord}(lead=${a.scoreLead.toFixed(1)}, wr=${(a.winrate * 100).toFixed(1)}%, pv=${a.pv.slice(0, 4).join('-')})`)
        .join('; ');
      promptLines.push(
        `ENGINE VARIATIONS: ${alts}`,
        'Give a concise, grounded Go coaching explanation comparing top alternatives, explaining why counterfactuals differ, and acknowledging uncertainty.',
      );
    }

    const llmRes = await input.orchestrator.executeStructuredJson<{
      readonly responseText: string;
      readonly revisedUnsupportedClaims?: readonly string[];
    }>({
      aiConfig: input.aiConfig,
      theme: input.theme ?? 'classic',
      prompt: promptLines.join('\n\n'),
      outputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['responseText', 'revisedUnsupportedClaims'],
        properties: {
          responseText: { type: 'string', minLength: 1, maxLength: 1400 },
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
    }
  }

  if (!responseText) {
    const det = deterministicResponseForMode(input.position, session, input.mode);
    responseText = det.responseText;
    revisedUnsupportedClaims = det.revisedUnsupportedClaims;
  }

  const audit = verifyBoardClaims(session, responseText, input.position.topAlternatives);
  const counterfactualConsistency = scoreCounterfactualConsistency(
    session,
    responseText,
    input.position.topAlternatives,
  );
  const calibrationScore = scoreCalibration(responseText);
  const effectiveAccuracy = audit.unchecked ? 0.35 : audit.factualAccuracy;
  const groundingScore = Number(
    (
      effectiveAccuracy * 0.6 +
      (audit.referencedEngineEvidence ? 0.3 : 0.05) +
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
              (audit.contradictedClaims.length === 0 ? 0.35 : 0) +
              (calibrationScore >= 0.8 ? 0.2 : 0.1),
          ).toFixed(3),
        );

  const unsupportedClaimFlags: string[] = [];
  for (const c of audit.contradictedClaims) {
    unsupportedClaimFlags.push(c.contradictionReason ?? c.text);
  }
  if (input.mode === 'grounded' && !audit.referencedEngineEvidence && input.position.topAlternatives.length > 0) {
    unsupportedClaimFlags.push('Grounded mode omitted top engine alternative coordinate');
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
  },
): Promise<MentorValidationReport> {
  const modes = options?.modes ?? (['blind', 'reconciled', 'grounded', 'rec_only'] as const);
  const results: MentorValidationResult[] = [];

  for (const position of positions) {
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
      results.push(blindRes);
    }

    for (const mode of modes) {
      if (mode === 'blind') continue;
      results.push(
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
  }

  const allModes: readonly MentorValidationRunMode[] = ['blind', 'reconciled', 'grounded', 'rec_only'];
  const summaryByMode = {} as MentorValidationReport['summaryByMode'];
  for (const mode of allModes) {
    const bucket = results.filter((r) => r.mode === mode);
    const n = bucket.length;
    const avg = (fn: (r: MentorValidationResult) => number) =>
      n === 0 ? 0 : Number((bucket.reduce((acc, r) => acc + fn(r), 0) / n).toFixed(3));
    summaryByMode[mode] = {
      count: n,
      avgFactualAccuracy: avg((r) => r.audit.factualAccuracy),
      avgGroundingScore: avg((r) => r.groundingScore),
      avgCounterfactualConsistency: avg((r) => r.counterfactualConsistency),
      avgCalibrationScore: avg((r) => r.calibrationScore),
      unsupportedFlagCount: bucket.reduce((acc, r) => acc + r.unsupportedClaimFlags.length, 0),
    };
  }

  return {
    generatedAt: new Date().toISOString(),
    corpusSize: positions.length,
    results,
    summaryByMode,
  };
}
