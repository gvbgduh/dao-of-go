import { describe, expect, it } from 'vitest';
import {
  BOARD_SIZES,
  type BoardVertex,
} from '@dao-of-go/shared';
import {
  gtpToSgf,
  gtpToVertex,
  InvalidCoordinateError,
  ownershipIndexToVertex,
  policyIndexToVertex,
  sgfToGtp,
  sgfToVertex,
  vertexToGtp,
  vertexToOwnershipIndex,
  vertexToPolicyIndex,
  vertexToSgf,
} from '../src/index.js';

describe('Branded 4-way Go coordinate conversions', () => {
  it('round-trips every intersection and pass across 9x9, 13x13, and 19x19', () => {
    for (const size of BOARD_SIZES) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const v: BoardVertex = [x, y];
          const sgf = vertexToSgf(v, size);
          const gtp = vertexToGtp(v, size);
          const ownIdx = vertexToOwnershipIndex(v, size);
          const polIdx = vertexToPolicyIndex(v, size);

          expect(sgfToVertex(sgf, size)).toEqual(v);
          expect(gtpToVertex(gtp, size)).toEqual(v);
          expect(ownershipIndexToVertex(ownIdx, size)).toEqual(v);
          expect(policyIndexToVertex(polIdx, size)).toEqual(v);
          expect(sgfToGtp(sgf, size)).toBe(gtp);
          expect(gtpToSgf(gtp, size)).toBe(sgf);
        }
      }

      // Pass slot & canonical SGF empty pass + legacy tt support
      expect(vertexToSgf(null, size)).toBe('');
      expect(vertexToGtp(null, size)).toBe('pass');
      expect(sgfToVertex('', size)).toBeNull();
      expect(sgfToVertex('tt', size)).toBeNull();
      expect(gtpToVertex('PASS', size)).toBeNull();
      expect(gtpToVertex('pass', size)).toBeNull();
      expect(vertexToPolicyIndex(null, size)).toBe(size * size);
      expect(policyIndexToVertex(size * size, size)).toBeNull();
    }
  });

  it('validates integer bounds and rejects GTP letter I and malformed GTP syntax', () => {
    expect(() => vertexToGtp([-1, 0], 9)).toThrow(InvalidCoordinateError);
    expect(() => vertexToGtp([9, 0], 9)).toThrow(InvalidCoordinateError);
    expect(() => vertexToGtp([1.5, 2], 19)).toThrow(InvalidCoordinateError);
    expect(() => gtpToVertex('I4', 9)).toThrow(InvalidCoordinateError);
    expect(() => gtpToVertex('J10', 9)).toThrow(InvalidCoordinateError);
    expect(() => gtpToVertex('A+1', 9)).toThrow(InvalidCoordinateError);
    expect(() => gtpToVertex('A01', 9)).toThrow(InvalidCoordinateError);
    expect(() => gtpToVertex('A 1', 9)).toThrow(InvalidCoordinateError);
    expect(() => sgfToVertex('jj', 9)).toThrow(InvalidCoordinateError);
    expect(() => sgfToVertex('ti', 19)).toThrow(InvalidCoordinateError);
    expect(() => ownershipIndexToVertex(81, 9)).toThrow(InvalidCoordinateError);
    expect(() => policyIndexToVertex(82, 9)).toThrow(InvalidCoordinateError);
  });
});
