import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { privacySchemaReady } from "@/app/api/utils/petPrivacy";

// /api/me/account-privacy — Settings → Privacy & data → "Private account" (migration 0191).
//   GET → { isPrivate, available }   available: false until 0191 is applied (the app then keeps the read-only row).
//   PUT { isPrivate: boolean } → { isPrivate, accepted }
// Private: people who do not follow the owner's dogs see only their name, handle and photo, and must send a follow
// request. Going back to public accepts every pending request (`accepted` = how many). Health data is never shared
// either way.
async function GET() {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    if (!(await privacySchemaReady())) return Response.json({ isPrivate: false, available: false });
    const userId = await resolveUserId(session.user.id);
    if (userId === null) return Response.json({ isPrivate: false, available: true });
    const rows = await sql`SELECT is_private FROM user_profiles WHERE id = ${userId} LIMIT 1`;
    return Response.json({ isPrivate: rows?.[0]?.is_private === true, available: true });
  } catch (e) {
    console.error("[GET /api/me/account-privacy] Error:", e?.code ?? e?.message);
    return Response.json({ error: "Failed to load the setting" }, { status: 500 });
  }
}

async function PUT(request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (typeof body?.isPrivate !== "boolean") {
    return Response.json({ error: "isPrivate must be true or false" }, { status: 400 });
  }
  try {
    if (!(await privacySchemaReady())) return Response.json({ error: "Not available yet" }, { status: 503 });
    const userId = await resolveUserId(session.user.id);
    if (userId === null) return Response.json({ error: "Profile not found" }, { status: 404 });
    const rows = await sql`SELECT app_set_account_private(${body.isPrivate}) AS accepted`;
    return Response.json({ isPrivate: body.isPrivate, accepted: rows?.[0]?.accepted ?? 0 });
  } catch (e) {
    console.error("[PUT /api/me/account-privacy] Error:", e?.code ?? e?.message);
    return Response.json({ error: "Failed to save the setting" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPUT = withRequestContext(PUT);
export { wrappedGET as GET, wrappedPUT as PUT };
