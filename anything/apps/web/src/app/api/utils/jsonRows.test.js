import { describe, it, expect } from 'vitest';
import { reviveDates, jsonRows } from './jsonRows';

describe('jsonRows', () => {
  it('null / not an array → []', () => {
    expect(jsonRows(null)).toEqual([]);
    expect(jsonRows(undefined)).toEqual([]);
    expect(jsonRows({ a: 1 })).toEqual([]);
  });

  it('revives only the named date fields, leaves the rest', () => {
    const [r] = jsonRows([{ id: 1, created_at: '2026-12-01T10:00:00+00:00', note: '2026-12-01' }], ['created_at']);
    expect(r.created_at).toBeInstanceOf(Date);
    expect(r.created_at.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    expect(r.note).toBe('2026-12-01');
    expect(r.id).toBe(1);
  });

  it('keeps null and unparseable values as they are, and does not mutate the input', () => {
    const input = { a: null, b: 'not a date' };
    const out = reviveDates(input, ['a', 'b']);
    expect(out).toEqual({ a: null, b: 'not a date' });
    expect(out).not.toBe(input);
    expect(reviveDates(null, ['a'])).toBe(null);
  });
});
