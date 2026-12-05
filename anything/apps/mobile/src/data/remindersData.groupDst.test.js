// R4-3-11: Upcoming's Today / Tomorrow / This week groups use calendar-day boundaries. The main suite runs in
// Europe/Rome, where Sun 25 Oct 2026 has 25 hours: today + 48 h was Mon 26 Oct 23:00, not midnight.
import { groupRemindersByTime } from "./remindersData";

afterEach(() => jest.useRealTimers());

const at = (...a) => ({ id: a.join("-"), status: "upcoming", nextTriggerAt: new Date(...a).toISOString() });

test("tomorrow ends at the next local midnight across a 25-hour day", () => {
  jest.useFakeTimers({ now: new Date(2026, 9, 24, 10, 0) }); // Sat 24 Oct
  const late = at(2026, 9, 25, 23, 30); // Sun 25 Oct 23:30 = tomorrow
  const monday = at(2026, 9, 26, 0, 30); // Mon 26 Oct 00:30 = this week
  const today = at(2026, 9, 24, 20, 0);
  const g = groupRemindersByTime([late, monday, today]);
  expect(g.today.map((r) => r.id)).toEqual([today.id]);
  expect(g.tomorrow.map((r) => r.id)).toEqual([late.id]);
  expect(g.thisWeek.map((r) => r.id)).toEqual([monday.id]);
});

test("across a 23-hour day too", () => {
  jest.useFakeTimers({ now: new Date(2026, 2, 28, 10, 0) }); // Sat 28 Mar
  const late = at(2026, 2, 29, 23, 30);
  const monday = at(2026, 2, 30, 0, 15);
  const g = groupRemindersByTime([late, monday]);
  expect(g.tomorrow.map((r) => r.id)).toEqual([late.id]);
  expect(g.thisWeek.map((r) => r.id)).toEqual([monday.id]);
});
