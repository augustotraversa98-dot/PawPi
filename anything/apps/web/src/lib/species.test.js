import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SPECIES_KEYS,
  normalizeSpecies,
  readSpecies,
  speciesLabel,
  speciesMetricLabel,
} from './species.js';

const REPO = path.resolve(__dirname, '../../../../..');
const MOBILE = path.join(REPO, 'anything/apps/mobile/src/constants/species.js');
const MIGRATION = path.join(REPO, 'supabase/migrations/0178_pet_species.sql');

function keysFromArrayLiteral(source, name) {
  const m = source.match(new RegExp(`${name}\\s*=\\s*Object\\.freeze\\(\\[([^\\]]*)\\]`));
  if (!m) throw new Error(`${name} not found`);
  return [...m[1].matchAll(/["']([a-z_]+)["']/g)].map((x) => x[1]);
}

describe('species keys', () => {
  it('match the mobile config exactly (same keys, same order)', () => {
    const mobile = keysFromArrayLiteral(fs.readFileSync(MOBILE, 'utf8'), 'SPECIES_KEYS');
    expect(mobile).toEqual([...SPECIES_KEYS]);
  });

  it('match the 0178 CHECK constraint', () => {
    const sql = fs.readFileSync(MIGRATION, 'utf8');
    const m = sql.match(/check \(species in \(([^)]*)\)\)/);
    expect(m).not.toBeNull();
    const keys = [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
    expect(keys).toEqual([...SPECIES_KEYS]);
  });

  it('normalizes values, synonyms and blanks', () => {
    expect(normalizeSpecies('Dog')).toBe('dog');
    expect(normalizeSpecies(' gato ')).toBe('cat');
    expect(normalizeSpecies('Gata')).toBe('cat');
    expect(normalizeSpecies('')).toBe('dog');
    expect(normalizeSpecies(null)).toBe('dog');
    expect(normalizeSpecies('Conejo')).toBe('small_mammal');
    expect(normalizeSpecies('dragon')).toBe('other');
  });

  it('reads a request field', () => {
    expect(readSpecies(undefined)).toEqual({});
    expect(readSpecies(null)).toEqual({ value: 'dog' });
    expect(readSpecies('cat')).toEqual({ value: 'cat' });
    expect(readSpecies(3)).toEqual({ invalid: true });
    expect(readSpecies('x'.repeat(41))).toEqual({ invalid: true });
  });

  it('labels in English and Spanish', () => {
    expect(speciesLabel('cat')).toBe('Cat');
    expect(speciesLabel('cat', 'es')).toBe('Gato');
    expect(speciesLabel('weird', 'es')).toBe('Mascota');
  });

  it('metric labels stay in a closed set', () => {
    expect(speciesMetricLabel(undefined)).toBe('none');
    expect(speciesMetricLabel('Cat')).toBe('cat');
    expect(speciesMetricLabel('<script>')).toBe('other');
  });
});

describe('telemetry registry', () => {
  it('SPECIES matches the species keys', async () => {
    const { SPECIES } = await import('./telemetry/registry.js');
    expect(SPECIES).toEqual([...SPECIES_KEYS]);
  });
});
