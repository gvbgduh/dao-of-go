import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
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
});
