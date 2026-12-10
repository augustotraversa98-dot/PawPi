import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { adminOnly, functionExists } from "@/app/api/utils/adminOnly";
import { sttConfig } from "@/app/api/utils/smartEntry/stt";

// GET /api/admin/voice-usage — the console's "Voice & privacy" section. Admin-only, counts only.
//   voice     takes, failed takes and audio minutes (today, 7 d, 30 d, this month, per provider, per day) from the
//             anonymous meter (0190 app_admin_voice_usage). Nobody's id: the meter has none.
//   credits   the AssemblyAI credit this month: estimated spend = AssemblyAI audio hours × price per hour, against the
//             monthly credit. Settings (Railway, no build): ASSEMBLYAI_MONTHLY_CREDIT_USD (default 1500),
//             ASSEMBLYAI_USD_PER_HOUR (default 0.30, Sync API price read 2026-12-10), ASSEMBLYAI_CREDITS_UNTIL (YYYY-MM-DD,
//             optional). An ESTIMATE from PawPi's own count; AssemblyAI's dashboard is the bill.
//   insights  real accounts, how many turned "Help build anonymous pet insights" off, how many changed it in 30 days
//             (0190 app_admin_insights_consent). Who chose what is never returned.
// Each part is null with its own `unavailable` flag until 0190 is applied, never a 500.

const DAY_MS = 86400000;
const utcDay = (d) => d.toISOString().slice(0, 10);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round = (v, places = 2) => Math.round(v * 10 ** places) / 10 ** places;

function envNumber(name, fallback) {
  const v = Number(String(process.env[name] ?? "").trim());
  return String(process.env[name] ?? "").trim() !== "" && Number.isFinite(v) && v >= 0 ? v : fallback;
}

function envDate(name) {
  const v = String(process.env[name] ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

/** Totals of the meter rows whose day is on or after `from` (YYYY-MM-DD). */
function totals(rows, from) {
  const t = { takes: 0, failed: 0, minutes: 0 };
  for (const r of rows) {
    if (r.day < from) continue;
    t.takes += r.takes;
    t.failed += r.failed;
    t.minutes += r.seconds / 60;
  }
  return { ...t, minutes: round(t.minutes, 1) };
}

export function summarize(rawRows, now = new Date(), provider = null) {
  const rows = rawRows.map((r) => ({
    day: typeof r.day === "string" ? r.day.slice(0, 10) : utcDay(new Date(r.day)),
    provider: String(r.provider),
    takes: num(r.takes),
    failed: num(r.failed),
    seconds: num(r.audio_seconds),
  }));
  const today = utcDay(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const since = (days) => utcDay(new Date(now.getTime() - (days - 1) * DAY_MS));

  const byProvider = {};
  for (const r of rows) {
    if (r.day < monthStart) continue;
    const p = (byProvider[r.provider] ??= { provider: r.provider, takes: 0, failed: 0, minutes: 0 });
    p.takes += r.takes;
    p.failed += r.failed;
    p.minutes += r.seconds / 60;
  }
  const daily = {};
  for (const r of rows) {
    if (r.day < since(30)) continue;
    const d = (daily[r.day] ??= { day: r.day, takes: 0, minutes: 0 });
    d.takes += r.takes;
    d.minutes += r.seconds / 60;
  }

  const monthlyUsd = envNumber("ASSEMBLYAI_MONTHLY_CREDIT_USD", 1500);
  const usdPerHour = envNumber("ASSEMBLYAI_USD_PER_HOUR", 0.3);
  const aaiHours = (byProvider.assemblyai?.minutes ?? 0) / 60;
  const usedUsd = aaiHours * usdPerHour;

  return {
    voice: {
      provider,
      today: totals(rows, today),
      d7: totals(rows, since(7)),
      d30: totals(rows, since(30)),
      month: totals(rows, monthStart),
      byProvider: Object.values(byProvider).map((p) => ({ ...p, minutes: round(p.minutes, 1) })),
      daily: Object.values(daily)
        .sort((a, b) => (a.day < b.day ? -1 : 1))
        .map((d) => ({ ...d, minutes: round(d.minutes, 1) })),
    },
    credits: {
      provider: "assemblyai",
      monthlyUsd,
      usdPerHour,
      usedUsd: round(usedUsd),
      percent: monthlyUsd > 0 ? round((usedUsd / monthlyUsd) * 100, 1) : 0,
      hoursLeft: usdPerHour > 0 ? round(Math.max(0, monthlyUsd - usedUsd) / usdPerHour, 0) : null,
      until: envDate("ASSEMBLYAI_CREDITS_UNTIL"),
    },
  };
}

async function GET() {
  try {
    const denied = await adminOnly("overview.read");
    if (denied) return denied;
    const provider = sttConfig()?.provider ?? null;
    const body = { generated_at: new Date().toISOString() };

    if (await functionExists("public.app_admin_voice_usage(integer)")) {
      const rows = await sql`SELECT * FROM app_admin_voice_usage(${62})`;
      Object.assign(body, summarize(rows, new Date(), provider));
    } else {
      Object.assign(body, { voice: null, credits: null, voiceUnavailable: true, provider });
    }

    if (await functionExists("public.app_admin_insights_consent()")) {
      const [row] = await sql`SELECT * FROM app_admin_insights_consent()`;
      const accounts = num(row?.accounts);
      const sharingOff = num(row?.sharing_off);
      body.insights = { accounts, sharingOff, sharingOn: Math.max(0, accounts - sharingOff), changed30d: num(row?.changed_30d) };
    } else {
      body.insights = null;
      body.insightsUnavailable = true;
    }
    return Response.json(body);
  } catch (error) {
    console.error("[GET /api/admin/voice-usage] Error:", error.message);
    return Response.json({ error: "Failed to load voice usage" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
