// The two short database steps every upload takes (POST /api/upload and the direct-to-storage pair under
// /api/upload/direct). Each is its own short transaction, so no transaction is ever open while file bytes move.
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { isoMediaSeconds } from "@/app/api/utils/isoMediaLength";

// A daily video moment is at most 30 s, all clips together (mobile utils/segmentedRecording MAX_VIDEO_MS). Recorders
// round up, hence the slack.
export const MAX_VIDEO_SECONDS = 30;
const VIDEO_SLACK_SECONDS = 2;

/** null, or the 429 to return. Counted before any bytes are received. */
export const countUpload = withRequestContext((request) => enforceRateLimit("upload_create", request));

/** null when the caller may store files for this pet (owner or family), else the Response to return. */
export const privateUploadAccess = withRequestContext(async (_request, { authUserId, petId }) => {
  const userId = await resolveUserId(authUserId);
  if (userId === null) {
    return Response.json({ error: "User profile not found" }, { status: 404 });
  }
  const access = await resolvePetLogOwner(userId, petId);
  if (access.error) {
    return Response.json({ error: access.error }, { status: access.status });
  }
  return null;
});

/** null when the caller is active staff of this business, else the Response to return. A business's own private file
 *  (its client-and-patient export for the vet import) is scoped to the provider, not to any pet, so any active staff
 *  member may store one — the same gate the clinic-file routes use. */
export const providerUploadAccess = withRequestContext(async (_request, { authUserId, providerId }) => {
  const userId = await resolveUserId(authUserId);
  if (userId === null) {
    return Response.json({ error: "User profile not found" }, { status: 404 });
  }
  try {
    await requireProviderRole(providerId, userId, ALL_PROVIDER_ROLES);
  } catch (e) {
    const status = e?.status === 404 ? 404 : 403;
    return Response.json({ error: e?.message ?? "Not allowed" }, { status });
  }
  return null;
});

/** null when a daily video's real length (read from its own boxes) is within the cap, else the Response to return. */
export function refuseVideoBytes(buffer) {
  const seconds = isoMediaSeconds(buffer);
  if (seconds === null) {
    return Response.json(
      { error: "That video could not be read. Please record it again.", code: "video_unreadable" },
      { status: 415 },
    );
  }
  if (seconds > MAX_VIDEO_SECONDS + VIDEO_SLACK_SECONDS) {
    return Response.json(
      { error: `Videos can be up to ${MAX_VIDEO_SECONDS} seconds`, code: "video_too_long" },
      { status: 413 },
    );
  }
  return null;
}
