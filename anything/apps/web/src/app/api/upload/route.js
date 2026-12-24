import { randomUUID } from "node:crypto";
import { auth } from "@/auth";
import { validateUpload, maxBytesFor } from "@/app/api/utils/uploadValidation";
import { checkFileBytes } from "@/app/api/utils/fileSafety";
import { canStripExif, stripExif } from "@/app/api/utils/stripExif";
import {
  countUpload,
  privateUploadAccess,
  providerUploadAccess,
  refuseVideoBytes,
} from "@/app/api/utils/uploadGuards";
import {
  PRIVATE_BUCKET,
  buildPrivateMediaKey,
  buildProviderMediaKey,
} from "@/app/api/utils/mediaAccess";

const BUCKET = "media";

// A daily video moment is at most 30 s; the server reads the file's real length (utils/uploadGuards refuseVideoBytes, via
// utils/isoMediaLength: the longest of every claim it makes, so a lying header cannot pass minutes as seconds).
export { MAX_VIDEO_SECONDS } from "@/app/api/utils/uploadGuards";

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
// (countUpload / privateUploadAccess live in utils/uploadGuards, shared with the direct-to-storage routes.)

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
    // A private upload is scoped either to a pet (petId: the medical/chat case above) or to a BUSINESS (providerId:
    // its own export file for the vet import, which carries a whole client list and so must stay out of the public
    // bucket). providerId wins when both are sent, and each is authorised by its own gate.
    const providerId = isPrivate ? Number(formData.get("providerId")) : NaN;
    const isProviderScoped = Number.isInteger(providerId) && providerId > 0;

    // Video (daily video moments) is a public-feed type only: the private bucket never takes it.
    const validation = validateUpload({
      mimeType: file.type,
      filename: file.name,
      size: file.size,
      allowVideo: !isPrivate,
      isPrivate,
      scope: isProviderScoped ? "provider" : "pet",
    });
    if (!validation.ok) {
      return Response.json({ error: validation.error }, { status: validation.status });
    }
    const mimeType = validation.mime;
    const ext = validation.ext;
    let bucket = BUCKET;
    let objectPath = `uploads/${randomUUID()}.${ext}`;
    if (isProviderScoped) {
      const refused = await providerUploadAccess(request, {
        authUserId: session.user.id,
        providerId: String(providerId),
      });
      if (refused) return refused;
      bucket = PRIVATE_BUCKET;
      objectPath = buildProviderMediaKey(providerId, randomUUID(), ext);
    } else if (isPrivate) {
      const petId = Number(formData.get("petId"));
      if (!Number.isInteger(petId) || petId <= 0) {
        return Response.json(
          { error: "petId is required for a private upload" },
          { status: 400 },
        );
      }
      const refused = await privateUploadAccess(request, { authUserId: session.user.id, petId });
      if (refused) return refused;
      bucket = PRIVATE_BUCKET;
      objectPath = buildPrivateMediaKey(petId, randomUUID(), ext);
    }

    const bytes = await file.arrayBuffer();
    // Belt-and-suspenders: file.size can be absent on some Blob shapes — enforce the cap on the
    // bytes we actually read too.
    if (bytes.byteLength > maxBytesFor(validation, { isPrivate, scope: isProviderScoped ? "provider" : "pet" })) {
      return Response.json({ error: "File too large" }, { status: 413 });
    }

    // What was really received: the file must be the type it claims (checkFileBytes no-ops for a
    // mime with no signature, e.g. video/csv), and no PDF may carry scripts or other active content
    // (utils/fileSafety). (AUDIT_2026-12 CTO-pass) This used to only run for private uploads + PDFs,
    // so a public image's declared MIME was never checked against its actual bytes.
    const unsafe = checkFileBytes(new Uint8Array(bytes), mimeType);
    if (unsafe) return Response.json({ error: unsafe.error, code: unsafe.code }, { status: unsafe.status });

    if (validation.isVideo) {
      const refusedVideo = refuseVideoBytes(Buffer.from(bytes));
      if (refusedVideo) return refusedVideo;
    }

    // Public photos (feed, avatar, pet) are visible to anyone; a camera's embedded GPS would otherwise leak.
    const uploadBody = !isPrivate && canStripExif(mimeType) ? await stripExif(bytes) : bytes;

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
        body: uploadBody,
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
