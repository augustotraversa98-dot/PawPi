// Business hours (Horario de atención = the provider-wide availability windows bookings use) as minute
// ranges per weekday, for the calendar: grey out what is outside them, and flag anything placed there.
// The business can still add or move things outside its hours; the calendar only says so.

const toMin = (t) => {
  const m = String(t ?? "").match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

// windows → [Mon..Sun] arrays of { start, end } minutes, sorted. null when no hours are set at all
// (then nothing is greyed: we don't know the hours, so we don't guess).
export function openRangesByWeekday(windows) {
  const active = (windows ?? []).filter((w) => w && w.active !== false);
  if (active.length === 0) return null;
  const days = Array.from({ length: 7 }, () => []);
  for (const w of active) {
    const wd = Number(w.weekday);
    const start = toMin(w.start_time);
    const end = toMin(w.end_time);
    if (!(wd >= 0 && wd <= 6) || start == null || end == null || end <= start) continue;
    days[wd].push({ start, end });
  }
  for (const d of days) d.sort((a, b) => a.start - b.start);
  return days;
}

// A calendar Date → weekday index with 0 = Monday (the windows' convention).
export const weekdayIndex = (date) => (date.getDay() + 6) % 7;

// The [from, to) parts of the visible band that are outside the day's open ranges.
export function closedBands(dayRanges, bandStart, bandEnd) {
  const bands = [];
  let cursor = bandStart;
  for (const r of dayRanges ?? []) {
    const s = Math.max(r.start, bandStart);
    const e = Math.min(r.end, bandEnd);
    if (e <= s) continue;
    if (s > cursor) bands.push({ start: cursor, end: s });
    cursor = Math.max(cursor, e);
  }
  if (cursor < bandEnd) bands.push({ start: cursor, end: bandEnd });
  return bands;
}

// True when [startMin, endMin) is not wholly inside one open range of that day. false when hours unknown.
export function isOutsideHours(ranges, date, startMin, endMin) {
  if (!ranges || !date) return false;
  const day = ranges[weekdayIndex(date)] ?? [];
  return !day.some((r) => startMin >= r.start && endMin <= r.end);
}

// "YYYY-MM-DD" → a local Date at noon (safe weekday for any zone offset).
export const dateFromYmd = (s) => {
  const m = String(s ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : null;
};
