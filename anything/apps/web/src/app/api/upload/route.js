import { randomUUID } from "node:crypto";
import { auth } from "@/auth";
import { validateUpload, maxBytesFor } from "@/app/api/utils/uploadValidation";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { isoMediaSeconds } from "@/app/api/utils/isoMediaLength";
import {
  PRIVATE_BUCKET,
  buildPrivateMediaKey,
} from "@/app/api/utils/mediaAccess";

const BUCKET = "media";

// A daily video moment is at most 30 s, all clips together (mobile utils/segmentedRecording MAX_VIDEO_MS). The app's
// recorder stops there, but a browser's camera or a direct call to this route does not, so the server checks the file
// itself: its length is read from its own boxes (utils/isoMediaLength: the longest of every claim it makes, so a lying
// header cannot pass minutes as seconds). Recorders round up, hence the slack.
export const MAX_VIDEO_SECONDS = 30;
const VIDEO_SLACK_SECONDS = 2;

// Uploads an image to Supabase Storage (public `media` bucket) server-side,
// using the service_role key so the key never reaches the device. Accepts
// multipart/form-data with a `file` field and returns { url, mimeType } where
// `url` is the public URL — the same shape the mobile useUpload hook expects.
//
// NO DATABASE TRANSACTION IS HELD WHILE BYTES MOVE. This route used to run entirely inside withRequestContext, so a
// request transaction (and one of the instance's few pooled connections) stayed open while the phone sent up to 45 MB
// and while the server forwarded it to Storage. A handful of uploads on slow mobile data then held the whole pool and
// every other request waited behind them, and an upload slower than the role's 30 s idle-in-transaction timeout lost its
// session, so the app got a 500 for a file that had already been stored. Now the database is touched only in two short
// transactions: the rate limit (before the body is read) and, for a private upload, the pet access check.
const countUpload = withRequestContext((request) => enforceRateLimit("upload_create", request));

const privateAccess = withRequestContext(async (_request, { authUserId, petId }) => {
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

async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, "");
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey) {
      console.error("[api/upload] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
      return Response.json({ error: "Storage not configured" }, { status: 500 });
    }

    // Counted before the body is read, so a flood is refused without receiving its bytes.
    const limited = await countUpload(request);
    if (limited) return limited;

    const formData = await request.formData();
    const file = formData.get("file");
    if (!file || typeof file === "string") {
      return Response.json({ error: "file is required" }, { status: 400 });
    }

    // Type + size gate (S3): only the content types the app actually uploads (images, PDF, CSV/XLSX)
    // and a size cap. We store the VALIDATED mime below, never the raw client-declared one, so an
    // active-markup type (text/html, image/svg+xml, …) can neither pass nor be served as active
    // content from the public bucket.
    // (AUDIT A-04) Private mode: medical/chat callers pass visibility=private +
    // petId. The file goes to the PRIVATE bucket under an owner-scoped prefix
    // (pets/<petId>/<uuid>.<ext>) and the response returns the object KEY (served
    // later, auth-gated, via GET /api/media). The caller must own/have family
    // access to that pet. Public mode (the default) is unchanged.
    const visibility = formData.get("visibility");
    const isPrivate = visibility === "private";

    // Video (daily video moments) is a public-feed type only: the private bucket never takes it.
    const validation = validateUpload({
      mimeType: file.type,
      filename: file.name,
      size: file.size,
      allowVideo: !isPrivate,
    });
    if (!validation.ok) {
      return Response.json({ error: validation.error }, { status: validation.status });
    }
    const mimeType = validation.mime;
    const ext = validation.ext;
    let bucket = BUCKET;
    let objectPath = `uploads/${randomUUID()}.${ext}`;
    if (isPrivate) {
      const petId = Number(formData.get("petId"));
      if (!Number.isInteger(petId) || petId <= 0) {
        return Response.json(
          { error: "petId is required for a private upload" },
          { status: 400 },
        );
      }
      const refused = await privateAccess(request, { authUserId: session.user.id, petId });
      if (refused) return refused;
      bucket = PRIVATE_BUCKET;
      objectPath = buildPrivateMediaKey(petId, randomUUID(), ext);
    }

    const bytes = await file.arrayBuffer();
    // Belt-and-suspenders: file.size can be absent on some Blob shapes — enforce the cap on the
    // bytes we actually read too.
    if (bytes.byteLength > maxBytesFor(validation)) {
      return Response.json({ error: "File too large" }, { status: 413 });
    }

    if (validation.isVideo) {
      const seconds = isoMediaSeconds(Buffer.from(bytes));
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
    }

    const uploadResponse = await fetch(
      `${supabaseUrl}/storage/v1/object/${bucket}/${objectPath}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${serviceKey}`,
          apikey: serviceKey,
          "Content-Type": mimeType,
          "x-upsert": "true",
          // PERF (docs/perf-audit-2026-10-23.md, finding 6): public media was served `cache-control: no-cache`,
          // so every view revalidated. Object names are random UUIDs and never rewritten, so a year is safe.
          // Private (medical/chat) objects keep the storage default: they are only reached via short-lived
          // signed URLs.
          ...(isPrivate ? {} : { "cache-control": "max-age=31536000" }),
        },
        body: bytes,
      },
    );

    if (!uploadResponse.ok) {
      const detail = await uploadResponse.text();
      console.error(
        "[api/upload] Supabase upload failed:",
        uploadResponse.status,
        detail,
      );
      return Response.json({ error: "Upload failed" }, { status: 502 });
    }

    if (isPrivate) {
      // Store the KEY, not a URL. The client persists this and later fetches the
      // file through GET /api/media?key=… (auth-gated + short-lived signed URL).
      return Response.json({ key: objectPath, mimeType });
    }

    const url = `${supabaseUrl}/storage/v1/object/public/${BUCKET}/${objectPath}`;
    return Response.json({ url, mimeType });
  } catch (error) {
    console.error("[api/upload] Error:", error);
    return Response.json({ error: "Upload failed" }, { status: 500 });
  }
}

// #6: uploads are rate limited (upload_create) to cap storage/cost flooding; see countUpload above.
export { POST };
