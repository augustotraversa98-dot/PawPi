// Behaviour, voice and AI metrics for Grafana (contract: docs/observability/night-run/01-TELEMETRY-CONTRACT.md).
//
// ONE SOURCE with the admin console: each counter here is added only AFTER the database counted the same thing
// (app_record_behaviour / app_record_voice_usage returned true), so Grafana, the console and the insights store agree,
// and an owner who turned anonymous insights off is left out of Grafana exactly as of the console. AI calls are
// operational (cost and failures), not about a person, so they are counted for everyone, like the voice bill meter.
//
// ANONYMOUS: labels come from CLOSED lists; anything else becomes "other". No ids, text or places. No-op without the OTel SDK.

import { metrics } from '@opentelemetry/api';

export const BEHAVIOUR_SURFACES = Object.freeze(['quick_add', 'history_edit', 'search', 'booking', 'reminder']);
export const BEHAVIOUR_ACTIONS = Object.freeze(['proposed', 'saved', 'nothing', 'failed', 'edited', 'searched', 'booked', 'refused', 'created']);
export const BEHAVIOUR_CATEGORIES = Object.freeze([
  // Quick add item kinds
  'food', 'walk', 'poo', 'pee', 'vomit', 'wellness', 'weight', 'medication', 'vaccination', 'preventive_treatment',
  'vet_appointment', 'reminder', 'routine', 'allergy', 'condition', 'vet_note', 'unsupported', 'feeding',
  'flea_tick', 'deworming', 'heartworm', 'vaccine', 'medical_care',
  // routine kinds
  'photo_check', 'wellness_check',
  // service capabilities (utils/providerAuth ALLOWED_CAPABILITIES)
  'vet', 'groomer', 'walker', 'daycare', 'sitter', 'trainer', 'shop', 'adoption', 'transport', 'pharmacy', 'telehealth',
  'insurance',
  'all', 'none', 'other',
]);
export const BEHAVIOUR_INPUTS = Object.freeze(['voice', 'text', 'tap', 'unknown']);
export const BEHAVIOUR_OUTCOMES = Object.freeze(['ok', 'empty', 'failed', 'refused', 'r0', 'r1_2', 'r3_9', 'r10_plus', 'unknown']);
export const PLATFORMS = Object.freeze(['ios', 'android', 'web', 'unknown']);
export const VOICE_PROVIDERS = Object.freeze(['assemblyai', 'deepgram', 'elevenlabs', 'other']);
export const AI_FEATURES = Object.freeze(['quick_add', 'history_edit', 'transcribe']);
export const AI_OUTCOMES = Object.freeze(['ok', 'degraded', 'rate_limited', 'refused', 'error']);

const pick = (list, v, fallback) => (typeof v === 'string' && list.includes(v) ? v : fallback);

const meter = metrics.getMeter('pawpi-behaviour', '1.0.0');
const behaviourCounter = meter.createCounter('pawpi_behaviour_events_total', {
  description: 'Anonymous feature use (Quick add, voice history edit, service search, booking, reminders), only owners who share anonymous insights',
});
const voiceTakes = meter.createCounter('pawpi_voice_takes_total', {
  description: 'Speech-to-text takes by provider and outcome (the bill meter, everyone)',
});
const voiceSeconds = meter.createCounter('pawpi_voice_audio_seconds_total', {
  description: 'Seconds of audio sent to the speech-to-text provider (the bill meter, everyone)',
});
const aiCalls = meter.createCounter('pawpi_ai_calls_total', {
  description: 'AI feature calls (Claude parse / history edit, speech-to-text) by outcome, incl. refusals by the cost caps',
});

/** Mirror of one counted behaviour event (call only when the database said it counted). Never throws. */
export function emitBehaviour({ surface, action, category, input, outcome, platform, count = 1 } = {}) {
  try {
    if (!BEHAVIOUR_SURFACES.includes(surface) || !BEHAVIOUR_ACTIONS.includes(action)) return false;
    const n = Number.isInteger(count) && count > 0 ? Math.min(count, 50) : 1;
    behaviourCounter.add(n, {
      surface,
      action,
      category: pick(BEHAVIOUR_CATEGORIES, category, category ? 'other' : 'none'),
      input: pick(BEHAVIOUR_INPUTS, input, 'unknown'),
      outcome: pick(BEHAVIOUR_OUTCOMES, outcome, 'ok'),
      platform: pick(PLATFORMS, platform, 'unknown'),
    });
    return true;
  } catch {
    return false;
  }
}

/** Mirror of one take on the voice bill meter. Never throws. */
export function emitVoiceTake({ provider, ok, seconds } = {}) {
  try {
    const p = pick(VOICE_PROVIDERS, provider, 'other');
    voiceTakes.add(1, { provider: p, outcome: ok === true ? 'ok' : 'fail' });
    if (Number.isFinite(seconds) && seconds > 0) voiceSeconds.add(Math.min(seconds, 3600), { provider: p });
    return true;
  } catch {
    return false;
  }
}

/** One AI feature call. Never throws. */
export function emitAiCall(feature, outcome) {
  try {
    if (!AI_FEATURES.includes(feature)) return false;
    aiCalls.add(1, { feature, outcome: pick(AI_OUTCOMES, outcome, 'error') });
    return true;
  } catch {
    return false;
  }
}

/** HTTP status of a refused request -> AI outcome. */
export const refusalOutcome = (status) => (status === 429 ? 'rate_limited' : 'refused');
