import { HUMAN_SL_PROFILES, type ProceduralPersona } from './types.js';

const realms = [
  ['Qi Condensation', 0, 8],
  ['Foundation Establishment', 9, 15],
  ['Core Formation', 16, 20],
  ['Nascent Soul', 21, 25],
  ['Dao Ancestor', 26, 28],
] as const;

const sects = [
  'Pill Pavilion', 'Sword Valley', 'Ghost Market', 'Forgotten Peak',
  'Azure Cloud Cloister', 'Bamboo Rain Courtyard', 'Tide-Watching Hall', 'Star-Chart Observatory',
] as const;

const quirks = [
  ['Tea Snob', 'Compare the pace of a game to brewing tea.', 'This corner needs another steep.'],
  ['Overly Suspicious', 'Check every apparent gift for a tactical catch.', 'A free corner? I will read the receipt.'],
  ['Compulsive Storyteller', 'Offer brief, original anecdotes about everyday mishaps.', 'This reminds me of the kettle incident.'],
  ['Deadpan Minimalist', 'Use short, literal observations and dry understatement.', 'Two liberties. Manageable.'],
  ['Spirit-Stone Accountant', 'Talk about risks like entries in a ledger.', 'I have audited the corner.'],
  ['Sleepy Genius', 'Sound unhurried and mildly surprised to be awake.', 'Wake me when the group connects.'],
] as const;

const styles = [
  ['territorial', 'Local Club Regular', 'Likes solid corners and clear borders.'],
  ['influence', 'League Strategist', 'Builds useful outside strength and plays across the board.'],
  ['tactical', 'Regional Tactician', 'Reads close fights carefully and likes a good ladder.'],
  ['balanced', 'Club Captain', 'Looks for flexible moves that do more than one job.'],
  ['trickster', 'Weekend Tournament Regular', 'Likes tricky probes that test an opponent’s reading.'],
  ['aggressive', 'Open Tournament Challenger', 'Looks for forcing moves and presses weak groups.'],
] as const;

const names = [
  ['Ren Qiao', 'Alex Park'], ['Lin Shuyu', 'Jamie Chen'], ['Wei An', 'Sam Brooks'],
  ['Mo Yanli', 'Taylor Kim'], ['Ji Lan', 'Jordan Lee'], ['Su He', 'Morgan Reed'],
] as const;

export function rollProceduralCultivator(seed = Math.floor(Math.random() * 0x100000000)): ProceduralPersona {
  if (!Number.isSafeInteger(seed)) throw new RangeError('Persona seed must be a safe integer');
  let state = seed >>> 0;
  function choose<T>(options: readonly T[]): T {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return options[((mixed ^ (mixed >>> 14)) >>> 0) % options.length]!;
  }

  const [realm, firstRank, lastRank] = choose(realms);
  const sect = choose(sects);
  const [quirk, voiceDirective, signatureLine] = choose(quirks);
  const [playstyleBias, classicTitle, classicBio] = choose(styles);
  const [name, classicCounterpartName] = choose(names);
  return {
    id: `procedural-${seed}`,
    name,
    title: `${realm} · ${sect}`,
    bio: `${name} studies Go at ${sect} and has a reputation as a ${quirk.toLowerCase()}.`,
    classicCounterpartName,
    classicCounterpartBio: `${classicTitle}. ${classicBio}`,
    realm,
    sect,
    quirk,
    playstyleBias,
    humanSLProfile: choose(HUMAN_SL_PROFILES.slice(firstRank, lastRank + 1)),
    voiceDirective,
    signatureLine,
    seed,
  };
}
