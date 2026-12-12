import { describe, it, expect } from 'vitest';
import { dbPoolMax } from './sql.js';

describe('dbPoolMax', () => {
  it('defaults to 10 (porsager default) and reads DB_POOL_MAX within 1..50', () => {
    expect(dbPoolMax({})).toBe(10);
    expect(dbPoolMax({ DB_POOL_MAX: '30' })).toBe(30);
  });
  it('ignores values that could exhaust the pooler or are not whole numbers', () => {
    for (const bad of ['0', '-3', '51', '500', '12.5', 'lots', '']) expect(dbPoolMax({ DB_POOL_MAX: bad })).toBe(10);
  });
});
