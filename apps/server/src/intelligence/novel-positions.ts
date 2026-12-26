import { createRulesConfig, GoGameSession, gtpToVertex } from '@dao-of-go/go-core';
import type {
  ComprehensionExerciseKind,
  GoConceptId,
  PlayedMove,
  RulesConfig,
  StoneColor,
} from '@dao-of-go/shared';

export interface NovelPositionEntry {
  readonly id: string;
  readonly conceptId: GoConceptId;
  readonly preferredKinds: readonly ComprehensionExerciseKind[];
  readonly boardSize: 9;
  readonly rules: RulesConfig;
  readonly moves: readonly PlayedMove[];
  readonly candidateOptions?: readonly string[];
  readonly expectedSoundCoords: readonly string[];
  readonly playableCoords: readonly string[];
  readonly prompt: string;
  readonly explanationPrompt: string;
  readonly revealSummary: string;
  readonly novelVariationNote: string;
}

interface RawMoveSpec {
  readonly color: StoneColor;
  readonly coord: string;
}

function buildValidatedNovelPosition(spec: {
  readonly id: string;
  readonly conceptId: GoConceptId;
  readonly preferredKinds: readonly ComprehensionExerciseKind[];
  readonly moveSpecs: readonly RawMoveSpec[];
  readonly candidateOptions?: readonly string[];
  readonly expectedSoundCoords: readonly string[];
  readonly playableCoords: readonly string[];
  readonly prompt: string;
  readonly explanationPrompt: string;
  readonly revealSummary: string;
  readonly novelVariationNote: string;
}): NovelPositionEntry {
  const rules = createRulesConfig({ boardSize: 9, rulesetPreset: 'chinese' });
  const session = GoGameSession.create(rules);
  for (const step of spec.moveSpecs) {
    const vertex = gtpToVertex(step.coord, 9);
    if (!vertex) {
      throw new Error(`Invalid coordinate "${step.coord}" in novel position "${spec.id}"`);
    }
    const res = session.playVertex(step.color, vertex);
    if (!res.ok) {
      throw new Error(
        `Illegal setup move ${step.color} ${step.coord} in novel position "${spec.id}": ${res.message}`,
      );
    }
  }

  const nextTurn = session.getCurrentTurn();
  for (const coord of [...spec.expectedSoundCoords, ...spec.playableCoords]) {
    const vertex = gtpToVertex(coord, 9);
    if (!vertex) {
      throw new Error(`Invalid target coordinate "${coord}" in novel position "${spec.id}"`);
    }
    const clone = GoGameSession.replayFromPrefix(rules, session.getMoves(), {
      targetPhase: 'playing',
    });
    const testMove = clone.playVertex(nextTurn, vertex);
    if (!testMove.ok) {
      throw new Error(
        `Target coordinate ${nextTurn} ${coord} is illegal in novel position "${spec.id}": ${testMove.message}`,
      );
    }
  }

  return {
    id: spec.id,
    conceptId: spec.conceptId,
    preferredKinds: spec.preferredKinds,
    boardSize: 9,
    rules,
    moves: session.getMoves(),
    candidateOptions: spec.candidateOptions,
    expectedSoundCoords: spec.expectedSoundCoords,
    playableCoords: spec.playableCoords,
    prompt: spec.prompt,
    explanationPrompt: spec.explanationPrompt,
    revealSummary: spec.revealSummary,
    novelVariationNote: spec.novelVariationNote,
  };
}

export const NOVEL_POSITIONS: readonly NovelPositionEntry[] = [
  buildValidatedNovelPosition({
    id: 'opening_direction_wide_side',
    conceptId: 'opening_direction',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'C4' },
      { color: 'W', coord: 'G6' },
      { color: 'B', coord: 'D6' },
      { color: 'W', coord: 'G3' },
    ],
    candidateOptions: ['E3', 'F3', 'E7', 'C5'],
    expectedSoundCoords: ['E3', 'F3'],
    playableCoords: ['E7', 'F7', 'E5'],
    prompt:
      'Black to play (move 5). Black already faces the board from C4 and D6 while White occupies G6 and G3. Which move chooses the strongest wide-side direction?',
    explanationPrompt:
      'Explain why expanding into the wide open side beats pushing on an already-settled flank.',
    revealSummary:
      'E3 or F3 expands from C4 toward the open bottom-right while contesting White G3; E7/F7 also opens the wide top side, whereas C5 overconcentrates on Black’s settled left flank.',
    novelVariationNote:
      'Novel 9x9 opening-direction board testing wide-side extension over narrow overconcentration.',
  }),
  buildValidatedNovelPosition({
    id: 'liberties_atari_snapback',
    conceptId: 'liberties_atari',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'D2' },
      { color: 'W', coord: 'C2' },
      { color: 'B', coord: 'C3' },
      { color: 'W', coord: 'B2' },
      { color: 'B', coord: 'B3' },
      { color: 'W', coord: 'A2' },
      { color: 'B', coord: 'A3' },
      { color: 'W', coord: 'C1' },
      { color: 'B', coord: 'D1' },
      { color: 'W', coord: 'G7' },
    ],
    candidateOptions: ['A1', 'B1', 'E1', 'D3'],
    expectedSoundCoords: ['A1', 'B1'],
    playableCoords: [],
    prompt:
      'Black to play (move 11). White surrounded the lower-left edge but left only two internal liberties inside the corner pocket. How does Black capture the four corner stones?',
    explanationPrompt:
      'Explain the liberty count and capture sequence if White captures a throw-in stone inside the pocket.',
    revealSummary:
      'Throwing in at A1 (or B1) forces a snapback: if White captures at the other point, all five White stones have only one liberty left and Black immediately recaptures the whole group.',
    novelVariationNote:
      'Novel 9x9 snapback throw-in testing self-atari reading vs immediate recapture.',
  }),
  buildValidatedNovelPosition({
    id: 'life_death_vital_eye',
    conceptId: 'life_death_eyes',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'C3' },
      { color: 'W', coord: 'C2' },
      { color: 'B', coord: 'D3' },
      { color: 'W', coord: 'D2' },
      { color: 'B', coord: 'B3' },
      { color: 'W', coord: 'B2' },
      { color: 'B', coord: 'A3' },
      { color: 'W', coord: 'A2' },
      { color: 'B', coord: 'E2' },
      { color: 'W', coord: 'D1' },
      { color: 'B', coord: 'E1' },
      { color: 'W', coord: 'G7' },
    ],
    candidateOptions: ['B1', 'A1', 'C1', 'F2'],
    expectedSoundCoords: ['B1'],
    playableCoords: [],
    prompt:
      'Black to play (move 13). White played elsewhere at G7 leaving a three-space straight eye along the bottom-left edge. Find the vital point to prevent two eyes.',
    explanationPrompt:
      'Explain why playing the center vital point prevents two separate eyes, unlike the end intersections.',
    revealSummary:
      'B1 occupies the vital center of the straight-three eye shape (nakade). Even if White captures B1 later, only one eye remains; playing A1 or C1 allows White to capture at B1 and make two eyes.',
    novelVariationNote:
      'Novel 9x9 life-and-death position centered on the vital point of a straight-three eye.',
  }),
  buildValidatedNovelPosition({
    id: 'connection_cut_wedge',
    conceptId: 'connection_cut',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'D4' },
      { color: 'W', coord: 'D6' },
      { color: 'B', coord: 'C6' },
      { color: 'W', coord: 'F6' },
      { color: 'B', coord: 'E5' },
      { color: 'W', coord: 'F4' },
    ],
    candidateOptions: ['E6', 'D5', 'C5', 'G5'],
    expectedSoundCoords: ['E6'],
    playableCoords: ['D5', 'C5'],
    prompt:
      'Black to play (move 7). White left an open one-space jump between D6 and F6 right above Black E5. Which move splits White cleanly while keeping your stones linked?',
    explanationPrompt:
      'Compare wedging directly between White’s separated stones versus making a quiet local connection.',
    revealSummary:
      'E6 wedges straight through the one-space jump from E5, leaving White D6 isolated against C6. D5 is a solid backup connection for D4-E5, though it lets White link across the top.',
    novelVariationNote:
      'Novel 9x9 cutting-and-connection study weighing a direct wedge cut against solid linkage.',
  }),
  buildValidatedNovelPosition({
    id: 'shape_efficiency_head_of_two',
    conceptId: 'shape_efficiency',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'D4' },
      { color: 'W', coord: 'D5' },
      { color: 'B', coord: 'E4' },
      { color: 'W', coord: 'E5' },
      { color: 'B', coord: 'C5' },
      { color: 'W', coord: 'D6' },
    ],
    candidateOptions: ['F5', 'C6', 'F4', 'C4'],
    expectedSoundCoords: ['F5', 'C6'],
    playableCoords: ['F4'],
    prompt:
      'Black to play (move 7). Both sides stand face-to-face around the center. Choose an efficient, energetic shape move without creating a cramped empty triangle.',
    explanationPrompt:
      'Explain why your chosen shape expands liberties cleanly and avoids forming a cramped empty triangle.',
    revealSummary:
      'F5 hanes strongly at the head of White’s two stones (or C6 presses from the left), keeping Black supple and forward-facing; C4 forms a heavy empty triangle that leaves White unbothered.',
    novelVariationNote:
      'Novel 9x9 local-shape board contrasting hane at the head of two stones with an empty triangle.',
  }),
  buildValidatedNovelPosition({
    id: 'initiative_sente_tenuki',
    conceptId: 'initiative_sente',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'D4' },
      { color: 'W', coord: 'G6' },
      { color: 'B', coord: 'C6' },
      { color: 'W', coord: 'F3' },
      { color: 'B', coord: 'C3' },
      { color: 'W', coord: 'B3' },
      { color: 'B', coord: 'B4' },
      { color: 'W', coord: 'B2' },
    ],
    candidateOptions: ['F7', 'E7', 'G4', 'C2'],
    expectedSoundCoords: ['F7', 'E7'],
    playableCoords: ['G4', 'F5'],
    prompt:
      'Black to play (move 9). White settled locally with a gote descent at B2 while Black’s left wall is already thick. Where should Black claim initiative elsewhere?',
    explanationPrompt:
      'Explain why keeping sente to strike an open zone elsewhere beats answering in the settled lower-left.',
    revealSummary:
      'Because White spent B2 defensively on the second line, Black takes sente to contest the wide top/right (F7, E7, or G4) rather than crawling locally at C2.',
    novelVariationNote:
      'Novel 9x9 sente transfer board testing when to leave a settled corner behind.',
  }),
  buildValidatedNovelPosition({
    id: 'sacrifice_trade_squeeze',
    conceptId: 'sacrifice_trade',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'D5' },
      { color: 'W', coord: 'D6' },
      { color: 'B', coord: 'G6' },
      { color: 'W', coord: 'C5' },
      { color: 'B', coord: 'G4' },
      { color: 'W', coord: 'E5' },
      { color: 'B', coord: 'C3' },
      { color: 'W', coord: 'C4' },
      { color: 'B', coord: 'E3' },
      { color: 'W', coord: 'F4' },
    ],
    candidateOptions: ['E6', 'C6', 'F6', 'D4'],
    expectedSoundCoords: ['E6', 'C6'],
    playableCoords: ['F6'],
    prompt:
      'Black to play (move 11). Black’s central stone at D5 has only one liberty at D4, while White’s surrounding D6 and E5 stones remain split. How can Black turn D5 into a useful sacrifice?',
    explanationPrompt:
      'Compare leveraging D5’s remaining aji from the outside versus pulling the single stone out at D4.',
    revealSummary:
      'Pressing from the outside at E6 or C6 uses D5’s remaining aji to split White’s wall or seal the top, happily trading D5 if White spends gote at D4; running out at D4 is heavy and surrounded.',
    novelVariationNote:
      'Novel 9x9 sacrifice-and-trade problem contrasting outer leverage against rescuing one heavy stone.',
  }),
  buildValidatedNovelPosition({
    id: 'ko_tactics_active_threat',
    conceptId: 'ko_tactics',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'G8' },
      { color: 'W', coord: 'F8' },
      { color: 'B', coord: 'F7' },
      { color: 'W', coord: 'F9' },
      { color: 'B', coord: 'E9' },
      { color: 'W', coord: 'H3' },
      { color: 'B', coord: 'A2' },
      { color: 'W', coord: 'C3' },
      { color: 'B', coord: 'B3' },
      { color: 'W', coord: 'D2' },
      { color: 'B', coord: 'B1' },
      { color: 'W', coord: 'C1' },
      { color: 'B', coord: 'C2' },
      { color: 'W', coord: 'B2' },
    ],
    candidateOptions: ['E8', 'G9', 'H9', 'C2'],
    expectedSoundCoords: ['E8', 'G9'],
    playableCoords: [],
    prompt:
      'Black to play (move 15). White just captured the ko at B2, so C2 is currently blocked by the ko rule. Find an immediate atari ko threat elsewhere on the board.',
    explanationPrompt:
      'Explain why C2 is illegal right now and which upper-board move puts White F8-F9 into immediate one-liberty atari.',
    revealSummary:
      'Immediate recapture at C2 violates the ko rule. E8 or G9 reduces White’s F8-F9 stones to a single remaining liberty (atari) as a forcing ko threat before Black can return to C2.',
    novelVariationNote:
      'Novel 9x9 active-ko study requiring a legal atari ko threat rather than illegal immediate recapture.',
  }),
  buildValidatedNovelPosition({
    id: 'territory_influence_balance',
    conceptId: 'territory_influence',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'D4' },
      { color: 'W', coord: 'F6' },
      { color: 'B', coord: 'D6' },
      { color: 'W', coord: 'F3' },
      { color: 'B', coord: 'C4' },
      { color: 'W', coord: 'G5' },
    ],
    candidateOptions: ['E5', 'F5', 'E7', 'B3'],
    expectedSoundCoords: ['E5', 'F5'],
    playableCoords: ['E7', 'D3'],
    prompt:
      'Black to play (move 7). Black faces the center with C4-D4-D6 while White anchors the right edge around F6-G5-F3. Which move best balances central influence and territory?',
    explanationPrompt:
      'Explain why active central framing harmonizes with C4-D4-D6 better than passive second-line edge defense.',
    revealSummary:
      'E5 or F5 checks White’s right-side expansion while turning Black’s C4-D4-D6 alignment into broad central scale; E7 also develops harmoniously, whereas B3 retreats inside already-controlled space.',
    novelVariationNote:
      'Novel 9x9 territory-vs-influence board contrasting active central capping with passive second-line defense.',
  }),
  buildValidatedNovelPosition({
    id: 'endgame_counting_boundary_size',
    conceptId: 'endgame_counting',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'D5' },
      { color: 'W', coord: 'E5' },
      { color: 'B', coord: 'D6' },
      { color: 'W', coord: 'E6' },
      { color: 'B', coord: 'D4' },
      { color: 'W', coord: 'E4' },
      { color: 'B', coord: 'D7' },
      { color: 'W', coord: 'E7' },
      { color: 'B', coord: 'D8' },
      { color: 'W', coord: 'E8' },
      { color: 'B', coord: 'C3' },
      { color: 'W', coord: 'F3' },
    ],
    candidateOptions: ['D3', 'E3', 'D9', 'E9'],
    expectedSoundCoords: ['D3', 'E3'],
    playableCoords: ['E9', 'D9'],
    prompt:
      'Black to play (move 13). The central boundary splits left vs right territory. Compare the wide open lower corridor against the narrow first-line edge at top—where is the biggest endgame point?',
    explanationPrompt:
      'Compare the point swing along the open multi-line lower corridor against the single first-line edge at top.',
    revealSummary:
      'D3 or E3 contests the open lower corridor affecting rows 1 through 3—worth markedly more than the single first-line edge point at D9/E9.',
    novelVariationNote:
      'Novel 9x9 endgame comparison weighing open multi-line boundary swings against a small edge point.',
  }),
  buildValidatedNovelPosition({
    id: 'contextual_tenuki_bigger_board',
    conceptId: 'initiative_sente',
    preferredKinds: ['contextual_mastery', 'transfer', 'discovery', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'C6' },
      { color: 'W', coord: 'F6' },
      { color: 'B', coord: 'D4' },
      { color: 'W', coord: 'F4' },
      { color: 'B', coord: 'G3' },
      { color: 'W', coord: 'G4' },
      { color: 'B', coord: 'C3' },
      { color: 'W', coord: 'F3' },
    ],
    candidateOptions: ['E6', 'E7', 'D7', 'H3'],
    expectedSoundCoords: ['E6', 'E7'],
    playableCoords: ['D7', 'E5'],
    prompt:
      'Black to play (move 9 — Contextual Exception). A textbook rule says "rescue stones in contact," yet G3 touches White’s solid F3-F4-G4-F6 wall. When should that local rule be broken here?',
    explanationPrompt:
      'Explain why leaving G3 light to seize the wide upper-center outweighs crawling locally along the lower-right edge.',
    revealSummary:
      'Principle exception: pulling G3 out at H3 crawls heavily along White’s steel wall for tiny 2nd/3rd-line points. Leaving G3 light and striking E6/E7 claims the decisive upper-center board.',
    novelVariationNote:
      'Contextual-mastery exception test: whole-board urgency overrides saving an isolated probe against thickness.',
  }),
  buildValidatedNovelPosition({
    id: 'contextual_sacrifice_over_connect',
    conceptId: 'sacrifice_trade',
    preferredKinds: ['contextual_mastery', 'transfer', 'discovery', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'D4' },
      { color: 'W', coord: 'D5' },
      { color: 'B', coord: 'E6' },
      { color: 'W', coord: 'E5' },
      { color: 'B', coord: 'C5' },
      { color: 'W', coord: 'F5' },
      { color: 'B', coord: 'C4' },
      { color: 'W', coord: 'E7' },
    ],
    candidateOptions: ['C6', 'G4', 'D3', 'F6'],
    expectedSoundCoords: ['C6', 'G4'],
    playableCoords: ['D3', 'F4'],
    prompt:
      'Black to play (move 9 — Contextual Exception). Standard habit says "save cut stones," yet E6 sits trapped between White D5-E5-F5 and E7. When should you let E6 stay light?',
    explanationPrompt:
      'Explain how sealing the outside or seizing the open side turns a threatened stone into a worthwhile trade instead of running at F6.',
    revealSummary:
      'Principle exception: running out with E6 at F6 gets chased into a White wall. Keeping E6 light while sealing with C6 or seizing the wide right at G4 gives Black clear compensation.',
    novelVariationNote:
      'Contextual-mastery exception test: outer shape or whole-board compensation overrides rescuing every cut stone.',
  }),
  buildValidatedNovelPosition({
    id: 'shape_efficiency_kosumi_diagonal',
    conceptId: 'shape_efficiency',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'D5' },
      { color: 'W', coord: 'C5' },
      { color: 'B', coord: 'D3' },
      { color: 'W', coord: 'F5' },
      { color: 'B', coord: 'E3' },
      { color: 'W', coord: 'C4' },
    ],
    candidateOptions: ['E6', 'D6', 'C3', 'G7'],
    expectedSoundCoords: ['E6'],
    playableCoords: ['D6'],
    prompt:
      'Black to play (move 7). White presses near Black’s central stone at D5 from C5 and F5. Which light, non-contact diagonal move expands upward with twin open shared intersections?',
    explanationPrompt:
      'Explain why a diagonal kosumi step preserves flexibility and reach compared with filling a cramped empty triangle or playing slowly elsewhere.',
    revealSummary:
      'E6 steps diagonally (kosumi) from D5 with both shared intersections (D6 and E5) open, preserving miai connection and light outward posture while facing C5 and F5.',
    novelVariationNote:
      'Novel 9x9 kosumi diagonal study contrasting light diagonal support against heavy or passive replies.',
  }),
  buildValidatedNovelPosition({
    id: 'shape_efficiency_ponnuki_capture',
    conceptId: 'shape_efficiency',
    preferredKinds: ['transfer', 'discovery', 'recognition', 'explanation'],
    moveSpecs: [
      { color: 'B', coord: 'E6' },
      { color: 'W', coord: 'E5' },
      { color: 'B', coord: 'D5' },
      { color: 'W', coord: 'C3' },
      { color: 'B', coord: 'F5' },
      { color: 'W', coord: 'G7' },
    ],
    candidateOptions: ['E4', 'C4', 'B2', 'G3'],
    expectedSoundCoords: ['E4'],
    playableCoords: ['C4', 'G3'],
    prompt:
      'Black to play (move 7). White’s central stone at E5 has just one liberty left inside Black’s surrounding trio. Which capture completes a powerful four-stone ponnuki diamond?',
    explanationPrompt:
      'Explain why completing this central ponnuki capture diamond radiates outward strength in every direction.',
    revealSummary:
      'Capturing at E4 completes a clean four-stone ponnuki diamond around E5, strengthening the whole center in all four directions.',
    novelVariationNote:
      'Novel 9x9 ponnuki capture diamond position illustrating central thickness from capturing a single stone.',
  }),
];

export function selectNovelPositionsForConcept(
  conceptId?: GoConceptId,
  kind?: ComprehensionExerciseKind,
): readonly NovelPositionEntry[] {
  if (conceptId) {
    const byConcept = NOVEL_POSITIONS.filter((entry) => entry.conceptId === conceptId);
    if (!kind) {
      return byConcept;
    }
    const preferred = byConcept.filter((entry) => entry.preferredKinds.includes(kind));
    return preferred.length > 0 ? preferred : byConcept;
  }

  const pool = [...NOVEL_POSITIONS];
  if (!kind) {
    return pool;
  }

  const preferred = pool.filter((entry) => entry.preferredKinds.includes(kind));
  return preferred.length > 0 ? preferred : pool;
}
