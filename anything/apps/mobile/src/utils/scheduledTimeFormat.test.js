import { formatScheduledTime } from "./scheduledTimeFormat";

// The time-of-day part is always 24-hour HH:MM (no AM/PM). Fixture dates are built
// with local-time constructors, so this is deterministic on any CI locale/timezone.

const timePart = (d) =>
  `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

// Tue Jun 9 2026, 14:00 local.
const NOW = new Date(2026, 5, 9, 14, 0, 0);

describe("formatScheduledTime", () => {
  it("same local day → time only", () => {
    const t = new Date(2026, 5, 9, 20, 0, 0);
    expect(formatScheduledTime(t.toISOString(), NOW)).toBe(timePart(t));
  });

  it("same day boundary: 00:00 today is today, 23:59 yesterday is Yesterday", () => {
    const midnight = new Date(2026, 5, 9, 0, 0, 0);
    const lateYesterday = new Date(2026, 5, 8, 23, 59, 0);
    expect(formatScheduledTime(midnight.toISOString(), NOW)).toBe(
      timePart(midnight),
    );
    expect(formatScheduledTime(lateYesterday.toISOString(), NOW)).toBe(
      `Yesterday ${timePart(lateYesterday)}`,
    );
  });

  it("previous local day → Yesterday + time", () => {
    const t = new Date(2026, 5, 8, 20, 0, 0);
    expect(formatScheduledTime(t.toISOString(), NOW)).toBe(
      `Yesterday ${timePart(t)}`,
    );
  });

  it("next local day → Tomorrow + time", () => {
    const t = new Date(2026, 5, 10, 8, 0, 0);
    expect(formatScheduledTime(t.toISOString(), NOW)).toBe(
      `Tomorrow ${timePart(t)}`,
    );
  });

  it("2–6 days back → short weekday + time", () => {
    const t = new Date(2026, 5, 6, 20, 0, 0); // Saturday, 3 days before NOW
    // The app language (i18n not initialised here → Spanish), never the phone/CI locale.
    const weekday = t.toLocaleDateString("es-AR", { weekday: "short" });
    expect(formatScheduledTime(t.toISOString(), NOW)).toBe(
      `${weekday} ${timePart(t)}`,
    );
  });

  it("more than 6 days away → short date + time", () => {
    const t = new Date(2026, 5, 1, 9, 30, 0); // 8 days before NOW
    const date = t.toLocaleDateString("es-AR", { month: "short", day: "numeric" });
    expect(formatScheduledTime(t.toISOString(), NOW)).toBe(
      `${date}, ${timePart(t)}`,
    );
  });

  it("accepts an epoch-ms now (the hook's reactive clock)", () => {
    const t = new Date(2026, 5, 8, 20, 0, 0);
    expect(formatScheduledTime(t.toISOString(), NOW.getTime())).toBe(
      `Yesterday ${timePart(t)}`,
    );
  });

  it("returns '' for missing/invalid input instead of throwing", () => {
    expect(formatScheduledTime(null, NOW)).toBe("");
    expect(formatScheduledTime(undefined, NOW)).toBe("");
    expect(formatScheduledTime("not-a-date", NOW)).toBe("");
  });

  // QA night 2026-12-05 (N-04): a Spanish app on an English phone showed "Mon 10:00" / "Nov 28, 10:00" in Overdue.
  it("names days and months in the app's language, not the phone's", () => {
    const sat = new Date(2026, 5, 6, 10, 0, 0);
    const old = new Date(2026, 4, 28, 10, 0, 0);
    expect(formatScheduledTime(sat.toISOString(), NOW)).toMatch(/^sáb\.? 10:00$/);
    expect(formatScheduledTime(old.toISOString(), NOW)).toMatch(/^28 (de )?may\.?, 10:00$/);
    expect(formatScheduledTime(sat.toISOString(), NOW)).not.toMatch(/Sat|Mon/);
  });
});
