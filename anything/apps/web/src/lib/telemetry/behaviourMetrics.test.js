import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AI_FEATURES,
  BEHAVIOUR_ACTIONS,
  BEHAVIOUR_SURFACES,
  emitAiCall,
  emitBehaviour,
  emitVoiceTake,
  refusalOutcome,
} from './behaviourMetrics.js';

// The SQL vocabulary (0194) and the metric's closed lists must agree, or Grafana and the console would bucket differently.
const MIGRATION = readFileSync(join(__dirname, '../../../../../../supabase/migrations/0194_behaviour_patterns.sql'), 'utf8');

describe('behaviour metrics', () => {
  it('surfaces and actions are exactly the ones the database accepts', () => {
    for (const s of BEHAVIOUR_SURFACES) expect(MIGRATION).toContain(`'${s}'`);
    for (const a of BEHAVIOUR_ACTIONS) expect(MIGRATION).toContain(`'${a}'`);
  });

  it('drops unknown surfaces / features and never throws (no SDK = no-op)', () => {
    expect(emitBehaviour({ surface: 'diary', action: 'read' })).toBe(false);
    expect(emitBehaviour({ surface: 'search', action: 'searched', category: 'Mango 123', input: 'keyboard' })).toBe(true);
    expect(emitAiCall('poetry', 'ok')).toBe(false);
    for (const f of AI_FEATURES) expect(emitAiCall(f, 'weird')).toBe(true);
    expect(emitVoiceTake({ provider: 'assemblyai', ok: true, seconds: 12 })).toBe(true);
    expect(emitVoiceTake({})).toBe(true);
  });

  it('a cost-cap refusal reads as rate_limited', () => {
    expect(refusalOutcome(429)).toBe('rate_limited');
    expect(refusalOutcome(403)).toBe('refused');
  });
});
