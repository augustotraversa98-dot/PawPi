import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";

// GET /api/smart-entry/status → { enabled } for the signed-in person. The app shows the Quick add entry points only when this
// says true. With SMART_ENTRY_ENABLED unset it answers 404 { disabled: true } before any other work.

const signedInStatus = withRequestContext(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = await resolveUserId(session.user.id);
  return Response.json({ enabled: await canUseSmartEntry(userId) });
});

async function GET(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  return signedInStatus(request);
}

export { GET };
