// providerBusy — every TAKEN time range of one or more providers, for open-slot maths.
//
// A slot is taken by: a live PawPi booking (vet_appointments requested|confirmed, ANY owner), a block or
// appointment the business added by hand (0174), or an imported calendar busy block (0064).
//
// Pet owners must never see each other's bookings, and vet_appointments RLS (0023) hides them, so a
// plain SELECT from an owner's request sees only their OWN bookings and another owner's slot would look
// free. The DEFINER app_providers_busy_windows (0183) returns the ranges for everyone's bookings as TIME
// ONLY (no owner, pet or note): the slot shows as taken, never who took it.
//
// Before 0183 is applied (undefined_function) this falls back to the per-provider
// app_provider_busy_windows + the bookings the caller can see (the previous behaviour).
//
// staffUserId (optional): a per-staff picker. Bookings then only block that staff member's time;
// calendar blocks stay provider-wide (same rule the routes always used).

import sql from "@/app/api/utils/sql";
import { withSavepoint } from "@/app/api/utils/requestContext";

const UNDEFINED_FUNCTION = "42883";

const iso = (v) => new Date(v).toISOString();

/**
 * @param {number[]} providerIds
 * @param {string|Date} from  inclusive lower bound (timestamptz-compatible)
 * @param {string|Date} to    exclusive upper bound
 * @param {{ staffUserId?: number|null, bookingsOnly?: boolean }} [opts]  bookingsOnly: PawPi bookings only
 * @returns {Promise<Array<{ provider_id:number, start:string, end:string }>>}
 */
export async function loadProviderBusy(providerIds, from, to, { staffUserId = null, bookingsOnly = false } = {}) {
  const ids = providerIds.map((id) => Number(id)).filter(Number.isFinite);
  if (ids.length === 0) return [];
  const staff = staffUserId != null ? Number(staffUserId) : null;

  let rows;
  try {
    rows = await withSavepoint(
      () => sql`
        SELECT provider_id, starts_at AS start, ends_at AS end, staff_user_id, source
        FROM app_providers_busy_windows(${ids}::int[], ${from}, ${to})
      `,
    );
  } catch (e) {
    if (e?.code !== UNDEFINED_FUNCTION) throw e;
    rows = await legacyBusy(ids, from, to);
  }

  return rows
    .filter((r) => !bookingsOnly || r.source === "booking")
    .filter((r) => staff == null || r.source !== "booking" || Number(r.staff_user_id) === staff)
    .map((r) => ({ provider_id: Number(r.provider_id), start: iso(r.start), end: iso(r.end) }));
}

// Pre-0183: imported calendars + the business's own entries (DEFINER, per provider) and the PawPi
// bookings the caller's RLS lets it see.
async function legacyBusy(ids, from, to) {
  // Calendar blocks were always non-fatal here (a broken feed must not take booking down).
  const calendar = await withSavepoint(
    () => sql`
      SELECT pid AS provider_id, w.starts_at AS start, w.ends_at AS end,
             NULL::int AS staff_user_id, 'calendar' AS source
      FROM unnest(${ids}::int[]) AS pid
      CROSS JOIN LATERAL app_provider_busy_windows(pid, ${from}, ${to}) w
    `,
  ).catch((e) => {
    console.error("[providerBusy] calendar busy (non-fatal):", e.message);
    return [];
  });
  const bookings = await sql`
      SELECT provider_id, start_at AS start,
             COALESCE(end_at, start_at + interval '1 minute') AS end,
             staff_user_id, 'booking' AS source
      FROM vet_appointments
      WHERE provider_id = ANY(${ids}::int[])
        AND deleted_at IS NULL
        AND booking_status = ANY (ARRAY['requested','confirmed'])
        AND start_at IS NOT NULL
        AND start_at < ${to}
        AND COALESCE(end_at, start_at + interval '1 minute') > ${from}
    `;
  return [...calendar, ...bookings];
}
