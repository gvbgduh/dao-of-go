import { describe, expect, it } from 'vitest';
import { GO_CORE_PACKAGE } from '../src/index.js';

describe('@dao-of-go/go-core smoke', () => {
  it('exports package constant', () => {
    expect(GO_CORE_PACKAGE).toBe('@dao-of-go/go-core');
  });
});
