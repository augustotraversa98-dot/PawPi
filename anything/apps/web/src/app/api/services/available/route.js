import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { num } from "@/app/api/utils/placesQuery";
import { PROVIDER_CATEGORIES } from "@/app/api/utils/discoveryCategories";
import { DEFAULT_TIME_ZONE } from "@/app/api/utils/availability";
import {
  addDays,
  openSlotsForProvider,
  resolveDates,
  resolvePart,
  weekdaysOf,
} from "@/app/api/utils/openSlotSearch";

// GET /api/services/available — "which businesses have a FREE appointment on <day> near me?"
//
//   ?date=YYYY-MM-DD        required. The day to search (the client resolves "next Saturday" in the
//   &to=YYYY-MM-DD          user's own zone). Optional end of an inclusive range (≤ 14 days).
//   &part=morning|afternoon|evening   optional. By the PROVIDER's local hour of the slot start.
//   &category=vet,grooming  optional. Provider category keys (utils/discoveryCategories); place keys
//                           are ignored (places take no bookings). Given but none valid → empty list.
//   &lat=&lng=&radius=      optional geo, same contract as /api/services/discover (radius in km).
//   &q=                     optional name search.
//   &sort=soonest|nearest   default: nearest with geo, soonest without.
//   &limit=                 default 40, max 80.
//   &area=&platform=        optional, only for the anonymous demand signal (see recordDemand).
//
// Returns { items, page } where each item is the /api/services/discover provider shape plus:
//   time_zone, open_slot_count, next_slots (first 4 open slots as {start,end} UTC ISO).
// Only providers with at least one open slot are returned. Empty → empty list (no fake data).
//
// HOW. Open slots = the provider_availability weekly windows (the same generator the booking screen
// uses) MINUS every taken/busy range: imported calendars, the business's own calendar entries and
// live PawPi bookings. Live bookings of OTHER owners are hidden from the caller by vet_appointments
// RLS, so the busy ranges come from the DEFINER app_providers_busy_windows (0183), which returns
// time ranges only. Before 0183 is applied the route falls back to the per-provider
// app_provider_busy_windows + the bookings the caller can see (the slot picker's current behaviour).
//
// Public business info only: no owner, pet or consent data is read or returned.

const UNDEFINED_FUNCTION = "42883";
const UNDEFINED_TABLE = "42P01";
const PLATFORMS = new Set(["ios", "android", "web"]);
const DEFAULT_LIMIT = 40;
const MAX_LIMIT = 80;
const NEXT_SLOTS = 4;

function parseLimit(v) {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_LIMIT) : DEFAULT_LIMIT;
}

/** ?category (comma list of category keys) → capability list, or null for "any capability". */
function resolveCapabilities(raw) {
  if (!raw || raw === "all") return null;
  const caps = new Set();
  for (const key of String(raw).split(",")) {
    const c = PROVIDER_CATEGORIES[key.trim()]?.capability;
    if (c) caps.add(c);
  }
  return [...caps];
}

async function loadBusy(ids, from, to) {
  try {
    return await withSavepoint(
      () => sql`
        SELECT provider_id, starts_at AS start, ends_at AS end
        FROM app_providers_busy_windows(${ids}::int[], ${from}, ${to})
      `,
    );
  } catch (e) {
    if (e?.code !== UNDEFINED_FUNCTION) throw e;
  }
  // Pre-0183 fallback: imported calendars + the business's own entries (DEFINER, per provider) and
  // the PawPi bookings the caller's RLS lets it see.
  const [calendar, bookings] = await Promise.all([
    sql`
      SELECT pid AS provider_id, w.starts_at AS start, w.ends_at AS end
      FROM unnest(${ids}::int[]) AS pid
      CROSS JOIN LATERAL app_provider_busy_windows(pid, ${from}, ${to}) w
    `,
    sql`
      SELECT provider_id, start_at AS start, COALESCE(end_at, start_at + interval '1 minute') AS end
      FROM vet_appointments
      WHERE provider_id = ANY(${ids}::int[])
        AND deleted_at IS NULL
        AND booking_status = ANY (ARRAY['requested','confirmed'])
        AND start_at IS NOT NULL
        AND start_at < ${to}
        AND COALESCE(end_at, start_at + interval '1 minute') > ${from}
    `,
  ]);
  return [...calendar, ...bookings];
}

/**
 * Anonymous demand signal (0182, insights foundation): one row per search with the category, a coarse
 * area LABEL (never coordinates), the wanted day / part of day, filter keys and a result count, which
 * the DB buckets. No user id, no search text. Skipped when the owner opted out of insights (latest
 * insights_consents row; no row = contributing). Best-effort: never fails or slows the search beyond
 * one statement, and is silently skipped until 0182 is applied.
 */
async function recordDemand({ capabilities, area, date, part, filters, resultCount, platform }) {
  const category = capabilities && capabilities.length === 1 ? capabilities[0] : "all";
  try {
    await withSavepoint(
      () => sql`
        SELECT app_record_demand_signal(
          ${category}, ${area}, ${date}::date, ${part}, ${filters}::text[], ${resultCount}, ${platform}
        )
        WHERE COALESCE((
          SELECT c.opted_in FROM insights_consents c
          WHERE c.owner_user_id = current_app_user_id()
          ORDER BY c.created_at DESC, c.id DESC
          LIMIT 1
        ), true)
      `,
    );
  } catch (e) {
    if (e?.code !== UNDEFINED_FUNCTION && e?.code !== UNDEFINED_TABLE) {
      console.error("[GET /api/services/available] demand signal (non-fatal):", e.message);
    }
  }
}

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const { dates, error } = resolveDates(searchParams.get("date"), searchParams.get("to"));
    if (error) return Response.json({ error }, { status: 400 });

    const part = resolvePart(searchParams.get("part"));
    const capabilities = resolveCapabilities(searchParams.get("category"));
    const limit = parseLimit(searchParams.get("limit"));
    const q = searchParams.get("q") || null;
    const qLike = q ? `%${q}%` : null;

    const lat = num(searchParams.get("lat"));
    const lng = num(searchParams.get("lng"));
    const radiusKm = num(searchParams.get("radius"));
    const hasGeo = lat != null && lng != null && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
    const applyRadius = hasGeo && radiusKm != null && radiusKm > 0;
    // Candidates arrive nearest-first; "soonest" re-sorts by first open slot. Without geo, nearest
    // means nothing, so it is always soonest.
    const sort = hasGeo && searchParams.get("sort") !== "soonest" ? "nearest" : "soonest";

    const platformParam = searchParams.get("platform");
    const demand = {
      capabilities,
      // A neighbourhood / city label the user searched (e.g. "Palermo"), never coordinates. The DB drops
      // anything that looks like an address.
      area: (searchParams.get("area") || "").slice(0, 60) || null,
      date: dates[0],
      part,
      filters: ["has_slots", hasGeo ? "near_me" : null, q ? "name_query" : null].filter(Boolean),
      platform: PLATFORMS.has(platformParam) ? platformParam : null,
    };

    const page = { limit, count: 0 };
    // Category given but none is a bookable provider category → nothing can match.
    if (capabilities && capabilities.length === 0) {
      return Response.json({ items: [], page, dates, part });
    }

    const latPad = applyRadius ? radiusKm / 111 : null;
    const lngPad = applyRadius
      ? radiusKm / (111 * Math.max(0.01, Math.cos((lat * Math.PI) / 180)))
      : null;
    const weekdays = weekdaysOf(dates);
    const caps = capabilities ?? null;

    // Candidates: published, non-demo providers holding a matching capability, inside the radius, with
    // at least one ACTIVE availability window on one of the requested weekdays. Nearest (or name)
    // first, bounded — open-slot maths then runs for these only.
    const candidates = await sql`
      SELECT
        p.id, p.slug, p.name, p.time_zone,
        (SELECT ROUND(AVG(r.rating)::numeric, 1) FROM provider_reviews r WHERE r.provider_id = p.id) AS avg_rating,
        (SELECT COUNT(*)::int FROM provider_reviews r WHERE r.provider_id = p.id) AS review_count,
        (SELECT COALESCE(array_agg(pc.capability ORDER BY pc.capability), ARRAY[]::text[])
           FROM provider_capabilities pc WHERE pc.provider_id = p.id) AS capabilities,
        loc.lat AS lat,
        loc.lng AS lng,
        loc.address AS address,
        loc.hours_json AS hours_json,
        (CASE
           WHEN ${hasGeo} AND loc.lat IS NOT NULL AND loc.lng IS NOT NULL THEN
             2 * 6371 * asin(sqrt(
               power(sin(radians((loc.lat - ${lat ?? 0}) / 2)), 2)
               + cos(radians(${lat ?? 0})) * cos(radians(loc.lat))
                 * power(sin(radians((loc.lng - ${lng ?? 0}) / 2)), 2)))
           ELSE NULL
         END) AS distance_km
      FROM providers p
      LEFT JOIN LATERAL (
        SELECT lat, lng, address, hours_json
        FROM provider_locations pl
        WHERE pl.provider_id = p.id
        ORDER BY pl.id ASC
        LIMIT 1
      ) loc ON true
      WHERE p.status = 'published'
        AND p.is_demo IS NOT TRUE
        AND EXISTS (
          SELECT 1 FROM provider_capabilities pc
          WHERE pc.provider_id = p.id
            AND (${caps}::text[] IS NULL OR pc.capability = ANY(${caps}::text[]))
        )
        AND EXISTS (
          SELECT 1 FROM provider_availability a
          WHERE a.provider_id = p.id
            AND a.active = true
            AND a.weekday = ANY(${weekdays}::int[])
            AND (${caps}::text[] IS NULL OR a.capability IS NULL OR a.capability = ANY(${caps}::text[]))
        )
        AND (${qLike}::text IS NULL OR p.name ILIKE ${qLike})
        AND (
          ${applyRadius ? false : true}
          OR (
            loc.lat IS NOT NULL AND loc.lng IS NOT NULL
            AND loc.lat BETWEEN ${applyRadius ? lat - latPad : null} AND ${applyRadius ? lat + latPad : null}
            AND loc.lng BETWEEN ${applyRadius ? lng - lngPad : null} AND ${applyRadius ? lng + lngPad : null}
          )
        )
      ORDER BY distance_km ASC NULLS LAST, p.name ASC
      LIMIT ${MAX_LIMIT}
    `;

    if (candidates.length === 0) {
      await recordDemand({ ...demand, resultCount: 0 });
      return Response.json({ items: [], page, dates, part });
    }
    const ids = candidates.map((c) => c.id);

    // Busy ranges: pad a day each side so any provider zone's local days are fully covered.
    const busyFrom = addDays(dates[0], -1);
    const busyTo = addDays(dates[dates.length - 1], 2);
    const [windows, busyRows] = await Promise.all([
      sql`
        SELECT provider_id, weekday, start_time, end_time, slot_minutes
        FROM provider_availability
        WHERE provider_id = ANY(${ids}::int[])
          AND active = true
          AND weekday = ANY(${weekdays}::int[])
          AND (${caps}::text[] IS NULL OR capability IS NULL OR capability = ANY(${caps}::text[]))
      `,
      loadBusy(ids, busyFrom, busyTo),
    ]);

    const windowsBy = new Map();
    for (const w of windows) {
      if (!windowsBy.has(w.provider_id)) windowsBy.set(w.provider_id, []);
      windowsBy.get(w.provider_id).push(w);
    }
    const busyBy = new Map();
    for (const b of busyRows) {
      if (!busyBy.has(b.provider_id)) busyBy.set(b.provider_id, []);
      busyBy.get(b.provider_id).push({
        start: new Date(b.start).toISOString(),
        end: new Date(b.end).toISOString(),
      });
    }

    const now = new Date();
    const items = [];
    for (const c of candidates) {
      const timeZone = c.time_zone || DEFAULT_TIME_ZONE;
      const open = openSlotsForProvider({
        windows: windowsBy.get(c.id) ?? [],
        busy: busyBy.get(c.id) ?? [],
        dates,
        timeZone,
        part,
        now,
      });
      if (open.length === 0) continue;
      items.push({
        type: "provider",
        id: c.id,
        slug: c.slug,
        name: c.name,
        capabilities: c.capabilities ?? [],
        category: null,
        lat: c.lat,
        lng: c.lng,
        address: c.address,
        neighborhood: null,
        hours_json: c.hours_json ?? null,
        avg_rating: c.avg_rating,
        review_count: c.review_count,
        distance_km: c.distance_km == null ? null : Number(c.distance_km),
        time_zone: timeZone,
        open_slot_count: open.length,
        next_slots: open.slice(0, NEXT_SLOTS),
      });
    }

    if (sort === "soonest") {
      items.sort(
        (a, b) =>
          a.next_slots[0].start.localeCompare(b.next_slots[0].start) ||
          (a.distance_km ?? Infinity) - (b.distance_km ?? Infinity),
      );
    }
    const shown = items.slice(0, limit);
    await recordDemand({ ...demand, resultCount: items.length });
    return Response.json({ items: shown, page: { limit, count: shown.length }, dates, part });
  } catch (error) {
    console.error("[GET /api/services/available] Error:", error.message);
    return Response.json({ error: "Failed to search availability" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrapper (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
