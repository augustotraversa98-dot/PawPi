import { auth } from "@/auth";
import { validateUpload } from "@/app/api/utils/uploadValidation";
import { countUpload, privateUploadAccess, providerUploadAccess } from "@/app/api/utils/uploadGuards";
import {
  buildIncomingKey,
  directUploadsEnabled,
  signIncomingUpload,
  storageConfig,
} from "@/app/api/utils/directUpload";

// POST /api/upload/direct { mimeType, filename, size, visibility?, petId? } — step 1 of a direct-to-storage upload
// (see utils/directUpload.js). Same checks as POST /api/upload, before any byte moves.
//   200 { key, uploadUrl, method: "PUT", headers }   PUT the file to uploadUrl with exactly these headers, then call
//                                                    POST /api/upload/direct/complete { key, visibility?, petId? }
//   404 { code: "direct_off" }                       not switched on: use POST /api/upload
//   400 · 401 · 403 · 404 · 413 · 429 · 502          as POST /api/upload

async function POST(request) {
  try {
    if (!directUploadsEnabled()) {
      return Response.json({ error: "Direct uploads are off", code: "direct_off" }, { status: 404 });
    }
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const config = storageConfig();
    if (!config) {
      console.error("[api/upload/direct] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
      return Response.json({ error: "Storage not configured", code: "direct_off" }, { status: 404 });
    }

    const limited = await countUpload(request);
    if (limited) return limited;

    const body = (await request.json().catch(() => null)) ?? {};
    const isPrivate = body.visibility === "private";
    // Scoped to a BUSINESS (its own export file) rather than to a pet; see POST /api/upload.
    const providerId = isPrivate ? Number(body.providerId) : NaN;
    const isProviderScoped = Number.isInteger(providerId) && providerId > 0;
    const size = Number(body.size);
    if (!Number.isFinite(size) || size <= 0) {
      return Response.json({ error: "size is required" }, { status: 400 });
    }
    const validation = validateUpload({
      mimeType: typeof body.mimeType === "string" ? body.mimeType : "",
      filename: typeof body.filename === "string" ? body.filename : "",
      size,
      allowVideo: !isPrivate,
      isPrivate,
      scope: isProviderScoped ? "provider" : "pet",
    });
    if (!validation.ok) {
      return Response.json({ error: validation.error }, { status: validation.status });
    }
    if (isProviderScoped) {
      const refused = await providerUploadAccess(request, {
        authUserId: session.user.id,
        providerId: String(providerId),
      });
      if (refused) return refused;
    } else if (isPrivate) {
      const petId = Number(body.petId);
      if (!Number.isInteger(petId) || petId <= 0) {
        return Response.json({ error: "petId is required for a private upload" }, { status: 400 });
      }
      const refused = await privateUploadAccess(request, { authUserId: session.user.id, petId });
      if (refused) return refused;
    }

    const key = buildIncomingKey(session.user.id, validation.ext);
    const uploadUrl = await signIncomingUpload(config, key);
    if (!uploadUrl) return Response.json({ error: "Upload failed" }, { status: 502 });

    return Response.json({
      key,
      uploadUrl,
      method: "PUT",
      headers: {
        "content-type": validation.mime,
        "x-upsert": "false",
        // Public media never changes under its random name (same as POST /api/upload); the move keeps this.
        ...(isPrivate ? {} : { "cache-control": "max-age=31536000" }),
      },
    });
  } catch (error) {
    console.error("[api/upload/direct] Error:", error);
    return Response.json({ error: "Upload failed" }, { status: 500 });
  }
}

export { POST };
