import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { adminOnly } from "@/app/api/utils/adminOnly";
import { readCockpit } from "@/app/api/utils/cockpit";

// GET /api/admin/cockpit — the Cockpit's outside-tool numbers (PostHog app usage + Claude cost, Grafana alerts,
// Cloudflare edge traffic) and this server's own health. Admin-only (overview.read), counts only. The tool reads are
// read-only and optional (utils/cockpit.js, docs/admin-cockpit.md); each one fails on its own, never the whole answer.
//
// The outside answers are cached in memory for CACHE_MS so a busy console cannot exhaust a tool's API limit; ?fresh=1
// skips the cache when it is older than MIN_FRESH_MS. Server health is read on every call.

const CACHE_MS = 5 * 60 * 1000;
const MIN_FRESH_MS = 30 * 1000;
// A tool that answered with an error (a key just fixed on Railway or in the tool) is read again after this, not 5 min.
const ERROR_CACHE_MS = 30 * 1000;
const hasError = (data) => ["posthog", "grafana", "cloudflare"].some((k) => data?.[k]?.error);
let cache = null; // { at: number, data: object }

export function __resetCockpitCache() {
  cache = null;
}

async function dbPing() {
  const started = Date.now();
  try {
    await sql`SELECT 1`;
    return { ok: true, ms: Date.now() - started };
  } catch {
    return { ok: false, ms: null };
  }
}

async function GET(request) {
  try {
    const denied = await adminOnly("overview.read");
    if (denied) return denied;

    const fresh = new URL(request.url).searchParams.get("fresh") === "1";
    const age = cache ? Date.now() - cache.at : Infinity;
    if (!cache || age > CACHE_MS || (fresh && age > MIN_FRESH_MS) || (hasError(cache.data) && age > ERROR_CACHE_MS)) {
      cache = { at: Date.now(), data: await readCockpit() };
    }

    const sha = String(process.env.RAILWAY_GIT_COMMIT_SHA ?? "").trim();
    const server = {
      version: /^[a-f0-9]{7,40}$/i.test(sha) ? sha.slice(0, 7) : null,
      environment: String(process.env.RAILWAY_ENVIRONMENT_NAME ?? "").trim().slice(0, 40) || null,
      startedAt: new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString(),
      db: await dbPing(),
    };

    return Response.json({ server, ...cache.data, tools_read_at: new Date(cache.at).toISOString() });
  } catch (error) {
    console.error("[GET /api/admin/cockpit] Error:", error.message);
    return Response.json({ error: "Failed to load the cockpit" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
