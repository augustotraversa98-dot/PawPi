import { randomUUID } from "node:crypto";
import { auth } from "@/auth";
import { maxBytesFor } from "@/app/api/utils/uploadValidation";
import { checkFileBytes, SIGNATURES } from "@/app/api/utils/fileSafety";
import { canStripExif, stripExif } from "@/app/api/utils/stripExif";
import { privateUploadAccess, providerUploadAccess, refuseVideoBytes } from "@/app/api/utils/uploadGuards";
import { PRIVATE_BUCKET, buildPrivateMediaKey, buildProviderMediaKey } from "@/app/api/utils/mediaAccess";
import {
  PUBLIC_BUCKET,
  deleteIncoming,
  directUploadsEnabled,
  downloadIncoming,
  headIncoming,
  moveIncoming,
  parseIncomingKey,
  storageConfig,
  typeForIncomingKey,
  uploadBytes,
} from "@/app/api/utils/directUpload";

// POST /api/upload/direct/complete { key, visibility?, petId? } — step 3 of a direct-to-storage upload
// (see utils/directUpload.js). Checks what Storage REALLY holds, then moves it to its final place.
//   200 { url, mimeType }           public upload (same answer as POST /api/upload)
//   200 { key, mimeType }           private upload (same answer as POST /api/upload)
//   404 { code: "upload_missing" }  nothing was stored under that key (the PUT failed or was never made)
//   413 · 415 (video_too_long / video_unreadable / wrong type) · 401 · 403 · 404 · 502   as POST /api/upload

async function POST(request) {
  try {
    if (!directUploadsEnabled()) {
      return Response.json({ error: "Direct uploads are off", code: "direct_off" }, { status: 404 });
    }
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const config = storageConfig();
    if (!config) return Response.json({ error: "Storage not configured", code: "direct_off" }, { status: 404 });

    const body = (await request.json().catch(() => null)) ?? {};
    const key = body.key;
    const parsed = parseIncomingKey(key);
    // Only the account that started an upload can finish it.
    if (!parsed || parsed.authUserId !== String(session.user.id)) {
      return Response.json({ error: "Unknown upload", code: "upload_missing" }, { status: 404 });
    }
    const isPrivate = body.visibility === "private";
    // Scoped to a BUSINESS (its own export file) rather than to a pet; see POST /api/upload.
    const providerId = isPrivate ? Number(body.providerId) : NaN;
    const isProviderScoped = Number.isInteger(providerId) && providerId > 0;
    const type = typeForIncomingKey(key, { allowVideo: !isPrivate });
    if (!type) {
      await deleteIncoming(config, key);
      return Response.json({ error: "Unsupported file type" }, { status: 400 });
    }

    let destination = { bucket: PUBLIC_BUCKET, path: `uploads/${randomUUID()}.${type.ext}` };
    if (isProviderScoped) {
      const refused = await providerUploadAccess(request, {
        authUserId: session.user.id,
        providerId: String(providerId),
      });
      if (refused) {
        await deleteIncoming(config, key);
        return refused;
      }
      destination = {
        bucket: PRIVATE_BUCKET,
        path: buildProviderMediaKey(providerId, randomUUID(), type.ext),
      };
    } else if (isPrivate) {
      const petId = Number(body.petId);
      if (!Number.isInteger(petId) || petId <= 0) {
        return Response.json({ error: "petId is required for a private upload" }, { status: 400 });
      }
      const refused = await privateUploadAccess(request, { authUserId: session.user.id, petId });
      if (refused) {
        await deleteIncoming(config, key);
        return refused;
      }
      destination = { bucket: PRIVATE_BUCKET, path: buildPrivateMediaKey(petId, randomUUID(), type.ext) };
    }

    const stored = await headIncoming(config, key);
    if (!stored) return Response.json({ error: "Upload not found", code: "upload_missing" }, { status: 404 });
    // The type it will be SERVED with must be exactly the one the server chose (a client can set any content type on
    // the PUT; the public bucket must never serve active markup).
    if (stored.mimeType !== type.mime) {
      await deleteIncoming(config, key);
      return Response.json({ error: "Unsupported file type" }, { status: 415 });
    }
    if (stored.size <= 0 || stored.size > maxBytesFor(type, { isPrivate, scope: isProviderScoped ? "provider" : "pet" })) {
      await deleteIncoming(config, key);
      return Response.json({ error: "File too large" }, { status: 413 });
    }
    // Same byte checks as POST /api/upload (utils/fileSafety): the file must be the type it claims,
    // and no PDF may carry scripts or other active content. (AUDIT_2026-12 CTO-pass) This used to
    // only run for private uploads + PDFs, so a public image's declared MIME was never checked
    // against its actual bytes. Gated on SIGNATURES having an entry (never video/csv — checkFileBytes
    // would no-op for those anyway, but this also skips downloading a large video twice).
    // Public photos (feed, avatar, pet) are visible to anyone; a camera's embedded GPS would otherwise leak.
    let strippedBytes = null;
    if (SIGNATURES[type.mime]) {
      const bytes = await downloadIncoming(config, key);
      if (!bytes) return Response.json({ error: "Upload failed" }, { status: 502 });
      const unsafe = checkFileBytes(new Uint8Array(bytes), type.mime);
      if (unsafe) {
        await deleteIncoming(config, key);
        return Response.json({ error: unsafe.error, code: unsafe.code }, { status: unsafe.status });
      }
      if (!isPrivate && canStripExif(type.mime)) {
        strippedBytes = await stripExif(bytes);
      }
    }
    if (type.isVideo) {
      const bytes = await downloadIncoming(config, key);
      const refusedVideo = bytes ? refuseVideoBytes(bytes) : null;
      if (!bytes || refusedVideo) {
        await deleteIncoming(config, key);
        return refusedVideo ?? Response.json({ error: "Upload failed" }, { status: 502 });
      }
    }

    let moved;
    if (strippedBytes) {
      moved = await uploadBytes(config, {
        bucket: destination.bucket,
        path: destination.path,
        bytes: strippedBytes,
        mimeType: type.mime,
        cacheControl: "max-age=31536000",
      });
      if (moved) await deleteIncoming(config, key);
    } else {
      moved = await moveIncoming(config, key, destination);
    }
    if (!moved) {
      return Response.json({ error: "Upload failed" }, { status: 502 });
    }
    if (isPrivate) return Response.json({ key: destination.path, mimeType: type.mime });
    const url = `${config.supabaseUrl}/storage/v1/object/public/${PUBLIC_BUCKET}/${destination.path}`;
    return Response.json({ url, mimeType: type.mime });
  } catch (error) {
    console.error("[api/upload/direct/complete] Error:", error);
    return Response.json({ error: "Upload failed" }, { status: 500 });
  }
}

export { POST };
