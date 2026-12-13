import { handlePageview } from "@/lib/telemetry/webPageview";

// POST /api/telemetry/pageview — cookieless page views of the PUBLIC website pages, forwarded server-side to PostHog as
// $pageview (lib/telemetry/webPageview.js). PUBLIC, NO AUTH, NO DATABASE: the browser beacons {sid, path, ref, utm}
// here from root.tsx; the visitor's IP never reaches PostHog. Kill switch: POSTHOG_WEB_ENABLED=false.
//
// DELIBERATELY not wrapped in withRequestContext (allowlisted in rls-rollout-completeness.test.js): it touches no
// database, like /api/telemetry/events.
export async function POST(request) {
  return handlePageview(request);
}
