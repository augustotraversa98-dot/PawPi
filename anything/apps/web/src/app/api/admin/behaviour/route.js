import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { adminOnly, functionExists } from "@/app/api/utils/adminOnly";

// GET /api/admin/behaviour?days=30 — the console's "Behaviour & patterns". Admin-only, counts only, from the anonymous
// daily counters (0194 app_admin_behaviour). Nobody's id: the counters have none, and owners who turned anonymous insights
// off are never counted. Before 0194 is applied: { unavailable: true }, never a 500.
//
// → { days, quickAdd, topLogged, tried, search, bookings, reminders, historyEdit, partOfDay, platforms, daily }
//   quickAdd     items proposed / kept, kept share, voice share, "nothing understood" and failed counts
//   topLogged    item kinds people KEEP (food, walk, medication…), with how many came by voice
//   tried        kinds Quick add could not save (category "unsupported"): what people ask for that PawPi can't do yet
//   search       searches, share that found nothing, voice share, per category (vet, walker…) with its zero share
//   bookings     booked / slot gone, per service kind
//   reminders    reminders created per kind (any way)
//   historyEdit  voice edits of the log history: changed / nothing found / failed
//   partOfDay    all counted actions by night / morning / afternoon / evening (local time of the person)
//   platforms    ios / android / web
//   daily        last N days, events per surface

const DAY_MS = 86400000;
const SURFACES = ["quick_add", "search", "booking", "reminder", "history_edit"];
const PARTS = ["night", "morning", "afternoon", "evening", "unknown"];
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
const utcDay = (d) => d.toISOString().slice(0, 10);

export function readDays(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 90 ? n : 30;
}

function bump(map, key, by) {
  map[key] = (map[key] ?? 0) + by;
}

const sorted = (obj, mapFn) =>
  Object.entries(obj)
    .map(mapFn)
    .sort((a, b) => b.count - a.count || (a.category < b.category ? -1 : 1));

export function summarizeBehaviour(rawRows, now = new Date(), days = 30) {
  const from = utcDay(new Date(now.getTime() - (days - 1) * DAY_MS));
  const rows = rawRows
    .map((r) => ({
      day: typeof r.day === "string" ? r.day.slice(0, 10) : utcDay(new Date(r.day)),
      surface: String(r.surface),
      action: String(r.action),
      category: String(r.category),
      input: String(r.input),
      outcome: String(r.outcome),
      part: String(r.part_of_day),
      platform: String(r.platform),
      n: num(r.events),
    }))
    .filter((r) => r.day >= from);

  const q = { proposed: 0, saved: 0, nothing: 0, failed: 0, proposedVoice: 0, proposedKnownInput: 0 };
  const kept = {};
  const keptVoice = {};
  const tried = {};
  const s = { total: 0, zero: 0, voice: 0, knownInput: 0 };
  const searchCats = {};
  const searchZero = {};
  const booked = {};
  const refused = {};
  const reminders = {};
  const he = { changed: 0, empty: 0, failed: 0 };
  const parts = Object.fromEntries(PARTS.map((p) => [p, 0]));
  const platforms = {};
  const daily = {};

  for (const r of rows) {
    bump(parts, PARTS.includes(r.part) ? r.part : "unknown", r.n);
    bump(platforms, r.platform, r.n);
    const d = (daily[r.day] ??= { day: r.day, ...Object.fromEntries(SURFACES.map((x) => [x, 0])) });
    if (r.surface in d) d[r.surface] += r.n;

    if (r.surface === "quick_add") {
      if (r.action === "proposed") {
        q.proposed += r.n;
        if (r.input === "voice" || r.input === "text") q.proposedKnownInput += r.n;
        if (r.input === "voice") q.proposedVoice += r.n;
        if (r.category === "unsupported") bump(tried, "unsupported", r.n);
      } else if (r.action === "saved") {
        q.saved += r.n;
        bump(kept, r.category, r.n);
        if (r.input === "voice") bump(keptVoice, r.category, r.n);
      } else if (r.action === "nothing") q.nothing += r.n;
      else if (r.action === "failed") q.failed += r.n;
    } else if (r.surface === "search" && r.action === "searched") {
      s.total += r.n;
      bump(searchCats, r.category, r.n);
      if (r.outcome === "r0") {
        s.zero += r.n;
        bump(searchZero, r.category, r.n);
      }
      if (r.input === "voice" || r.input === "text") s.knownInput += r.n;
      if (r.input === "voice") s.voice += r.n;
    } else if (r.surface === "booking") {
      bump(r.action === "booked" ? booked : refused, r.category, r.n);
    } else if (r.surface === "reminder" && r.action === "created") {
      bump(reminders, r.category, r.n);
    } else if (r.surface === "history_edit") {
      if (r.action === "failed") he.failed += r.n;
      else if (r.outcome === "empty") he.empty += r.n;
      else he.changed += r.n;
    }
  }

  const bookingCats = new Set([...Object.keys(booked), ...Object.keys(refused)]);
  const totalBooked = Object.values(booked).reduce((a, b) => a + b, 0);
  const totalRefused = Object.values(refused).reduce((a, b) => a + b, 0);

  return {
    days,
    quickAdd: {
      proposed: q.proposed,
      saved: q.saved,
      keptPercent: share(q.saved, q.proposed),
      voicePercent: share(q.proposedVoice, q.proposedKnownInput),
      nothing: q.nothing,
      failed: q.failed,
    },
    topLogged: sorted(kept, ([category, count]) => ({ category, count, voice: keptVoice[category] ?? 0 })).slice(0, 12),
    tried: tried.unsupported ?? 0,
    search: {
      total: s.total,
      zeroPercent: share(s.zero, s.total),
      voicePercent: share(s.voice, s.knownInput),
      byCategory: sorted(searchCats, ([category, count]) => ({
        category,
        count,
        zeroPercent: share(searchZero[category] ?? 0, count),
      })).slice(0, 12),
    },
    bookings: {
      booked: totalBooked,
      refused: totalRefused,
      byCategory: [...bookingCats]
        .map((category) => ({ category, count: booked[category] ?? 0, refused: refused[category] ?? 0 }))
        .sort((a, b) => b.count - a.count || b.refused - a.refused || (a.category < b.category ? -1 : 1)),
    },
    reminders: sorted(reminders, ([category, count]) => ({ category, count })),
    historyEdit: he,
    partOfDay: PARTS.map((part) => ({ part, count: parts[part] })),
    platforms: sorted(platforms, ([category, count]) => ({ category, count })).map(({ category, count }) => ({
      platform: category,
      count,
    })),
    daily: Object.values(daily).sort((a, b) => (a.day < b.day ? -1 : 1)),
  };
}

async function GET(request) {
  try {
    const denied = await adminOnly("overview.read");
    if (denied) return denied;
    if (!(await functionExists("public.app_admin_behaviour(integer)"))) {
      return Response.json({ unavailable: true });
    }
    const days = readDays(new URL(request.url).searchParams.get("days"));
    const rows = await sql`SELECT * FROM app_admin_behaviour(${days})`;
    return Response.json({ ...summarizeBehaviour(rows, new Date(), days), generated_at: new Date().toISOString() });
  } catch (error) {
    console.error("[GET /api/admin/behaviour] Error:", error.message);
    return Response.json({ error: "Failed to load behaviour patterns" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
