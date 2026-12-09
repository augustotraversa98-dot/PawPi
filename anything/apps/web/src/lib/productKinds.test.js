import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRODUCT_KINDS, PRODUCT_KIND_KEYS, foldText, kindPatterns, searchWords } from './productKinds.js';

const REPO = path.resolve(__dirname, '../../../../..');
const MOBILE = path.join(REPO, 'anything/apps/mobile/src/utils/productQuery.js');

describe('product kinds', () => {
  it('match the mobile parser keys exactly (same keys, same order)', () => {
    const source = fs.readFileSync(MOBILE, 'utf8');
    const block = source.slice(source.indexOf('PRODUCT_KIND_WORDS = ['), source.indexOf('PRODUCT_KIND_KEYS'));
    const mobile = [...block.matchAll(/^\s*\["([a-z_]+)",/gm)].map((m) => m[1]);
    expect(mobile).toEqual([...PRODUCT_KIND_KEYS]);
  });

  it('every fragment is already folded (the SQL compares folded text)', () => {
    for (const fragments of Object.values(PRODUCT_KINDS)) {
      for (const f of fragments) expect(foldText(f)).toBe(f);
    }
  });

  it('kindPatterns wraps fragments for LIKE and refuses unknown kinds', () => {
    expect(kindPatterns('litter')).toContain('%arena%');
    expect(kindPatterns('nope')).toBeNull();
  });
});

describe('foldText / searchWords', () => {
  it('strips accents but keeps ñ', () => {
    expect(foldText('Champú PIÑA, ¡ya!')).toBe('champu piña ya');
  });

  it('drops filler words and caps at 5', () => {
    expect(searchWords('¿Dónde puedo comprar Royal Canin cerca?')).toEqual(['royal', 'canin']);
    expect(searchWords('where can I buy')).toEqual([]);
    expect(searchWords('a b c d e f g h i j k l m n')).toHaveLength(0);
    expect(searchWords('one two three four five six')).toEqual(['one', 'two', 'three', 'four', 'five']);
  });
});
