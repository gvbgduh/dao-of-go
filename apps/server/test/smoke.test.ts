import { describe, expect, it } from 'vitest';
import { SERVER_PACKAGE } from '../src/index.js';

describe('@dao-of-go/server smoke', () => {
  it('exports server package constant', () => {
    expect(SERVER_PACKAGE).toBe('@dao-of-go/server');
  });
});
