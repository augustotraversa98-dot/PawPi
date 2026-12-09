// Free appointment slots of PawPi Sites businesses, for AI agents ("vets with a free appointment on Monday at 9").
//
// Same maths as the app's "Free on…" search (GET /api/services/available, PR #1074): the provider_availability weekly
// windows (published providers are readable with no identity in scope, 0030) minus every taken range from
// utils/providerBusy (app_providers_busy_windows, 0183: TIME ONLY, never who booked). So a slot an agent quotes is a
// slot the booking screen offers. Past slots are dropped.
import sql from "@/app/api/utils/sql";
import { DEFAULT_TIME_ZONE } from "@/app/api/utils/availability";
import { loadProviderBusy } from "@/app/api/utils/providerBusy";
import { addDays, openSlotsForProvider, weekdaysOf } from "@/app/api/utils/openSlotSearch";

const UNDEFINED_TABLE = "42P01";
export const RECORD_DAYS = 7;
export const RECORD_SLOTS = 12;

// Today's calendar date in a time zone, 'YYYY-MM-DD'.
export function localToday(timeZone = DEFAULT_TIME_ZONE, now = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function nextDays(from, n) {
  return Array.from({ length: n }, (_, i) => addDays(from, i));
}

/**
 * @param {Array<{id:number, time_zone?:string|null}>} providers
 * @param {{ dates?: string[], part?: string, atMinute?: number|null, now?: Date }} [opts]
 *   dates: provider-local days; default the next RECORD_DAYS days from today in each provider's zone.
 * @returns {Promise<Map<number, {time_zone:string, slots:Array<{start:string,end:string}>}>>}
 */
export async function loadOpenSlots(providers, { dates = null, part = "any", atMinute = null, now = new Date() } = {}) {
  const out = new Map();
  if (providers.length === 0) return out;
  const plan = providers.map((p) => {
    const timeZone = p.time_zone || DEFAULT_TIME_ZONE;
    return { id: Number(p.id), timeZone, dates: dates ?? nextDays(localToday(timeZone, now), RECORD_DAYS) };
  });
  const allDates = [...new Set(plan.flatMap((p) => p.dates))].sort();
  const ids = plan.map((p) => p.id);
  let windows;
  try {
    windows = await sql`
      SELECT provider_id, weekday, start_time, end_time, slot_minutes
      FROM provider_availability
      WHERE provider_id = ANY(${ids}::int[]) AND active = true AND weekday = ANY(${weekdaysOf(allDates)}::int[])
    `;
  } catch (e) {
    if (e?.code === UNDEFINED_TABLE) return out;
    throw e;
  }
  const withWindows = new Set(windows.map((w) => w.provider_id));
  const busy = withWindows.size
    ? await loadProviderBusy([...withWindows], addDays(allDates[0], -1), addDays(allDates[allDates.length - 1], 2))
    : [];
  for (const p of plan) {
    out.set(p.id, {
      time_zone: p.timeZone,
      slots: withWindows.has(p.id)
        ? openSlotsForProvider({
            windows: windows.filter((w) => w.provider_id === p.id),
            busy: busy.filter((b) => b.provider_id === p.id),
            dates: p.dates,
            timeZone: p.timeZone,
            part,
            atMinute,
            now,
          })
        : [],
    });
  }
  return out;
}
