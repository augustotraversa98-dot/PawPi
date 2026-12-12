// Who may record and edit a vet visit summary (routes under /api/providers/[id]/visit-summaries).
//
// Any ACTIVE staff of a business that holds the 'vet' capability: the vet records, the front desk may send the email.
// The table's own RLS (0202) repeats the staff rule, and its WITH CHECK only lets a summary point at a pet this business
// has a booking for.

import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import {
  ALL_PROVIDER_ROLES,
  ProviderAuthError,
  requireProviderCapability,
  requireProviderRole,
} from "@/app/api/utils/providerAuth";
import { isRecordId } from "@/app/api/utils/sharedWrites";

/** { userId, providerId } or a Response (401 / 404 / 403). */
export async function visitStaffGate(params) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!isRecordId(params?.id)) return Response.json({ error: "Not found" }, { status: 404 });
  const userId = await resolveUserId(session.user.id);
  if (userId === null) return Response.json({ error: "User profile not found" }, { status: 404 });
  try {
    await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);
    await requireProviderCapability(params.id, "vet");
  } catch (e) {
    if (e instanceof ProviderAuthError || e?.status === 403) {
      return Response.json({ error: e.message, code: "not_allowed" }, { status: 403 });
    }
    throw e;
  }
  return { userId, providerId: Number(params.id) };
}

/** The summary id from the path, or null. */
export const summaryIdFrom = (params) => (isRecordId(params?.summaryId) ? Number(params.summaryId) : null);
