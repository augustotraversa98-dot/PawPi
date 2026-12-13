// uploadValidation — type + size gate for POST /api/upload (night-run S3 / #3).
//
// The upload route stores a client file into the PUBLIC `media` bucket and previously accepted ANY
// content-type and ANY size: `mimeType = file.type || "application/octet-stream"` was passed straight
// through as the stored object's Content-Type. A user could upload `text/html` / `image/svg+xml`
// and have it served AS ACTIVE CONTENT from the app's storage domain (stored-XSS / phishing), or
// flood storage with huge files. This validates the type against the set the app actually uploads
// and caps the size — and, crucially, the route stores the VALIDATED mime we return here, never the
// raw client-declared one.
//
// The route is deliberately mime-agnostic across the product: photos (checks/avatars/posts/vet-doc
// photos), PDFs (vet documents, provider price-lists) and CSV/XLSX (provider price-lists) all go
// through it. The allowlist therefore covers those and NOTHING that renders as active markup.

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB — covers multi-page scanned vet PDFs; abuse cap.

// Daily video moments (PR 1070) upload an .mp4/.mov through this same route. Video was never on the allowlist, so
// every video post was refused with 400 "Unsupported file type" and the app showed "Couldn't save your post"
// (TestFlight build 43, 2026-12-10). Video is accepted only into the PUBLIC `media` bucket (the private bucket keeps
// its image/document allowlist), with its own cap: up to 30 s of 720p. Kept under the server's 50 MB body limit
// (web/__create/index.ts bodyLimit) with room for the multipart envelope, so an over-cap file gets a clean 413.
// Private uploads (vet documents such as lab results and prescription photos, health-check photos, chat files) have a
// lower cap. The app shrinks photos to about 1 MB before they are sent, and a multi-page lab PDF is well under this.
export const MAX_PRIVATE_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export const MAX_VIDEO_UPLOAD_BYTES = 45 * 1024 * 1024;

// A BUSINESS's own private file (its export of clients and patients for the vet import, its scanned histories). Not a
// medical attachment on one pet, so the tighter private cap does not apply; it gets the same 25 MB as a public file.
export const MAX_PROVIDER_PRIVATE_UPLOAD_BYTES = MAX_UPLOAD_BYTES;

export const ALLOWED_VIDEO_MIME = new Set(["video/mp4", "video/quicktime"]);

export const ALLOWED_UPLOAD_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
  "application/pdf",
  "text/csv",
  "text/comma-separated-values",
  "application/vnd.ms-excel", // .xls
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
]);

// Canonical file extension for each allowed mime (the stored object's name uses this, derived from
// the VALIDATED type — never from the client filename, so a `.html` name can't ride along).
const MIME_TO_EXT = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
  "text/csv": "csv",
  "text/comma-separated-values": "csv",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};

// Extension → mime, used only to recover a valid type when the client sent no/garbage content-type
// (some upload paths send application/octet-stream). Keeps legitimate uploads working without
// trusting an arbitrary client-declared type.
const EXT_TO_MIME = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
  csv: "text/csv",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

const VIDEO_EXT_TO_MIME = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  qt: "video/quicktime",
};

// Resolve the effective mime: prefer a client-declared type that is on the allowlist, otherwise fall
// back to what the filename extension maps to. Returns { mime, ext } or null when neither is allowed.
// `allowVideo` adds mp4/mov (public uploads only); the result then carries isVideo so the caller applies the video cap.
export function resolveUploadType({ mimeType, filename, allowVideo = false } = {}) {
  const declared = String(mimeType || "")
    .toLowerCase()
    .split(";")[0]
    .trim();
  if (ALLOWED_UPLOAD_MIME.has(declared)) {
    return { mime: declared, ext: MIME_TO_EXT[declared] };
  }
  if (allowVideo && ALLOWED_VIDEO_MIME.has(declared)) {
    return { mime: declared, ext: MIME_TO_EXT[declared], isVideo: true };
  }
  const ext = String(filename || "").split(".").pop()?.toLowerCase();
  const fromExt = ext && EXT_TO_MIME[ext];
  if (fromExt) return { mime: fromExt, ext: MIME_TO_EXT[fromExt] };
  const fromVideoExt = allowVideo && ext && VIDEO_EXT_TO_MIME[ext];
  if (fromVideoExt) return { mime: fromVideoExt, ext: MIME_TO_EXT[fromVideoExt], isVideo: true };
  return null;
}

/**
 * The byte cap for a validated type: videos get MAX_VIDEO_UPLOAD_BYTES, a pet's private files
 * MAX_PRIVATE_UPLOAD_BYTES, a business's own private files MAX_PROVIDER_PRIVATE_UPLOAD_BYTES, everything else
 * MAX_UPLOAD_BYTES.
 */
export function maxBytesFor(validation, { isPrivate = false, scope = "pet" } = {}) {
  if (validation?.isVideo) return MAX_VIDEO_UPLOAD_BYTES;
  if (!isPrivate) return MAX_UPLOAD_BYTES;
  return scope === "provider" ? MAX_PROVIDER_PRIVATE_UPLOAD_BYTES : MAX_PRIVATE_UPLOAD_BYTES;
}

/**
 * Validate an upload's declared type/name and size.
 * @returns {{ok:true, mime:string, ext:string}} on success,
 *          or {{ok:false, status:number, error:string}} to return verbatim.
 */
export function validateUpload({ mimeType, filename, size, allowVideo = false, isPrivate = false, scope = "pet" } = {}) {
  const resolved = resolveUploadType({ mimeType, filename, allowVideo });
  const cap = maxBytesFor(resolved, { isPrivate, scope });
  if (typeof size === "number" && size > cap) {
    return { ok: false, status: 413, error: "File too large" };
  }
  if (!resolved) {
    return { ok: false, status: 400, error: "Unsupported file type" };
  }
  return resolved.isVideo
    ? { ok: true, mime: resolved.mime, ext: resolved.ext, isVideo: true }
    : { ok: true, mime: resolved.mime, ext: resolved.ext };
}
