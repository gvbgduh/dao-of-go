import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  filterQualityRecommendedMoves,
  getCoreOpponents,
  getDefaultMentor,
  parseRosterCatalog,
  projectPublicRosterSummary,
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROSTER_PATH = path.resolve(__dirname, '../../../fellow-daoists/roster.v1.json');

describe('@dao-of-go/shared', () => {
  it('validates fellow-daoists roster and preserves spoiler-free default projection', async () => {
    const raw = JSON.parse(await fs.readFile(ROSTER_PATH, 'utf8')) as unknown;
    const catalog = parseRosterCatalog(raw);
    expect(catalog.mentors.length).toBe(5);
    expect(getCoreOpponents(catalog).length).toBe(12);
    expect(getDefaultMentor(catalog).id).toBe('mentor-seventh-peak-master');

    const safeSummary = projectPublicRosterSummary(catalog);
    assert.equal(
      safeSummary.mentors.every((m) => m.hasReminiscenceAvailable === false),
      true,
    );
  });

  it('filters out low-visit or mistake-level recommended move alternatives', () => {
    // Single forcing move: 1-visit fallbacks with big score drop should be excluded.
    const forcing = filterQualityRecommendedMoves([
      { gtpCoord: 'F5', winrate: 0.72, scoreLead: 7.7, visits: 55, pv: ['F5', 'F6'] },
      { gtpCoord: 'E7', winrate: 0.12, scoreLead: -24.1, visits: 1, pv: ['E7'] },
      { gtpCoord: 'C5', winrate: 0.14, scoreLead: -23.6, visits: 1, pv: ['C5'] },
    ]);
    expect(forcing.map((m) => m.gtpCoord)).toEqual(['F5']);

    // Turn 27 case: #3 H1 is 2.3 pts behind #1 B8 and must be dropped while keeping #1 and #2.
    const twoGood = filterQualityRecommendedMoves([
      { gtpCoord: 'B8', winrate: 0.99, scoreLead: 72.8, visits: 15, pv: ['B8'] },
      { gtpCoord: 'B7', winrate: 0.99, scoreLead: 72.3, visits: 14, pv: ['B7'] },
      { gtpCoord: 'H1', winrate: 0.98, scoreLead: 70.5, visits: 8, pv: ['H1'] },
    ]);
    expect(twoGood.map((m) => m.gtpCoord)).toEqual(['B8', 'B7']);

    // Three genuinely close, well-searched alternatives are preserved (deduplicating PASS/dups).
    const threeClose = filterQualityRecommendedMoves([
      { gtpCoord: 'PASS', winrate: 0.9, scoreLead: 50, visits: 10, pv: [] },
      { gtpCoord: 'c4', winrate: 0.95, scoreLead: 44.0, visits: 27, pv: ['C4'] },
      { gtpCoord: 'C4', winrate: 0.95, scoreLead: 44.0, visits: 27, pv: ['C4'] },
      { gtpCoord: 'B6', winrate: 0.94, scoreLead: 43.1, visits: 11, pv: ['B6'] },
      { gtpCoord: 'G2', winrate: 0.94, scoreLead: 43.2, visits: 11, pv: ['G2'] },
    ]);
    expect(threeClose.map((m) => m.gtpCoord)).toEqual(['C4', 'B6', 'G2']);
  });
});
