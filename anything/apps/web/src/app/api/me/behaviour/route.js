import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { countBy, quickAddCategory, readHour, readInput, readPlatform, recordBehaviourCounts } from "@/app/api/utils/behaviour";

// POST /api/me/behaviour — the one behaviour count only the app can know: which Quick add items the owner KEPT (the server
// proposes, the app saves each accepted item through the existing add routes).
//   { surface: "quick_add", action: "saved", input?: "voice"|"text", hour?: 0-23, platform?: "ios"|"android"|"web",
//     items: [{ type, fields?: { log_kind?, routine_kind?, care_type? } }] (1-20) }
//   → 204, always (also when the owner is not counted). Anonymous daily counters only (0193): no id, no pet, no text.
// The database counts only an owner who contributes to anonymous insights (opt-out in Settings) and never a demo or testing
// account. Rate limited per person so the counters cannot be pumped.

const MAX_ITEMS = 20;
const NO_CONTENT = () => new Response(null, { status: 204 });

async function POST(request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (body?.surface !== "quick_add" || body?.action !== "saved") {
    return Response.json({ error: "Only quick_add / saved is reported by the app" }, { status: 400 });
  }
  const items = Array.isArray(body.items) ? body.items.slice(0, MAX_ITEMS) : [];
  if (items.length === 0) return Response.json({ error: "items is required" }, { status: 400 });

  const limited = await enforceRateLimit("behaviour_report", request, { userId: session.user.id });
  if (limited) return limited;

  // Only the item kind is read from each item: anything else it carries is ignored.
  const counts = countBy(items.map((i) => quickAddCategory({ type: i?.type, fields: i?.fields })));
  await recordBehaviourCounts(counts, {
    surface: "quick_add",
    action: "saved",
    input: readInput(body.input),
    hour: readHour(body.hour),
    platform: readPlatform(body.platform),
  });
  return NO_CONTENT();
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
