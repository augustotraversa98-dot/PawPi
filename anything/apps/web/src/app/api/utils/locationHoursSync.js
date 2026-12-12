import sql from "@/app/api/utils/sql";
import { withSavepoint } from "@/app/api/utils/requestContext";
import { jsonbWriteValue } from "@/app/api/utils/jsonb";

// One business, one set of hours. Bookings take their slots from the business hours ("Horario de
// atención" = the provider-wide provider_availability windows), while the location card, the business
// site, discovery's "open now" and the booking summary read provider_locations.hours_json. When a
// business has a SINGLE location, those two must never disagree, so its hours_json is rewritten from the
// business hours whenever either side changes (hours edited, location added/edited/removed).
// With several locations each keeps its own hours. With no business hours set yet, nothing is touched
// (an imported listing's hours stay until the business sets its own).

const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]; // weekday 0 = Monday (0030)

const hhmm = (t) => String(t ?? "").slice(0, 5);

// Active provider-wide windows → the hours_json shape lib/hours.js reads. null when there are none.
export function windowsToHours(windows) {
  const active = (windows ?? []).filter((w) => w && w.active !== false);
  if (active.length === 0) return null;
  const hours = {};
  DAY_KEYS.forEach((key, weekday) => {
    const ranges = active
      .filter((w) => Number(w.weekday) === weekday)
      .map((w) => ({ open: hhmm(w.start_time), close: hhmm(w.end_time) }))
      .sort((a, b) => a.open.localeCompare(b.open));
    hours[key] = ranges.length === 0 ? "closed" : ranges.length === 1 ? ranges[0] : ranges;
  });
  return hours;
}

// Returns the updated location row when it synced, else null. Never throws: a failure here must not
// undo the hours or location change that triggered it (it runs in a savepoint and is logged).
export async function syncSingleLocationHours(providerId) {
  try {
    return await withSavepoint(async () => {
      const locations = await sql`
        SELECT id FROM provider_locations WHERE provider_id = ${providerId} LIMIT 2
      `;
      if (locations.length !== 1) return null;
      const windows = await sql`
        SELECT weekday, start_time, end_time, active
        FROM provider_availability
        WHERE provider_id = ${providerId}
          AND staff_user_id IS NULL
          AND capability IS NULL
          AND location_id IS NULL
          AND active = true
      `;
      const hours = windowsToHours(windows);
      if (!hours) return null;
      const updated = await sql`
        UPDATE provider_locations
        SET hours_json = ${sql.json(jsonbWriteValue(hours))}
        WHERE id = ${locations[0].id} AND provider_id = ${providerId}
        RETURNING *
      `;
      return updated[0] ?? null;
    });
  } catch (err) {
    console.error("[locationHoursSync] failed:", err?.message);
    return null;
  }
}
