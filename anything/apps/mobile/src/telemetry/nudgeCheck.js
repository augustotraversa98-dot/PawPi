// nudge_check: how many daily nudges and identical repeating notifications this phone has, before and after the app
// removed extra copies. Numbers and one result word, nothing else (no ids, no text, no pet); at most once an hour; it goes
// through track(), so the Settings opt-out and the server kill switch stop it like every other event.

import { track } from './track';

export const NUDGE_CHECK_MIN_GAP_MS = 60 * 60 * 1000;
const RESULTS = ['ok', 'list_failed', 'shown_failed'];

let lastReportAt = null;

export function resetNudgeCheckMemory() {
  lastReportAt = null;
}

const count = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? String(Math.min(Math.floor(n), 999)) : '0';
};

/** Report one check (see cleanUpDuplicateNudges). Resolves to true when an event was handed to the telemetry queue. Never throws. */
export function reportNudgeCheck(report, now = Date.now()) {
  try {
    if (!report || typeof report !== 'object') return false;
    if (lastReportAt != null && now - lastReportAt < NUDGE_CHECK_MIN_GAP_MS) return false;
    lastReportAt = now;
    track('nudge_check', {
      daily_before: count(report.daily_before),
      daily_after: count(report.daily_after),
      same_pending: count(report.same_pending),
      same_shown: count(report.same_shown),
      result: RESULTS.includes(report.result) ? report.result : 'list_failed',
    });
    return true;
  } catch {
    return false;
  }
}
