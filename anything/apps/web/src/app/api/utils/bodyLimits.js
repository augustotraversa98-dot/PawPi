// bodyLimits — how many bytes a write request may send, by what it is sending.
//
// WHY. The server caps every POST/PUT/PATCH body at 50 MB (web/__create/index.ts). That number exists for ONE kind of
// request: a real camera photo or a 30-second video moment, sent as multipart/form-data through /api/upload. Every
// other write is a small JSON document — a health log, a booking, a commit of an import whose rows are already on the
// server — and the largest one the app can produce is a few kilobytes.
//
// A single 50 MB cap means any caller may hand a JSON route 50 MB of JSON. The body is read and parsed BEFORE the route
// reaches `auth()`, because `await request.json()` is the first thing a handler does, so no sign-in is needed to spend
// it: JSON.parse of a 50 MB document blocks the ONE event loop that serves every request (the digest reports a single
// process, max lag ~50 ms) and expands to several times its own size in heap while it runs. A handful of such requests
// is a cheap way to stall or OOM the server, and nothing in the product needs them.
//
// So the cap now follows the content-type: uploads keep their 50 MB, JSON keeps 1 MB. Nothing else changes — the limit
// is still Hono's own bodyLimit, with the same 413 answer, and form posts (sign-in, page actions) are untouched.

/** Multipart and other binary uploads: a 30 s 720p video plus its multipart envelope (see uploadValidation.js). */
export const UPLOAD_BODY_LIMIT_BYTES = 50 * 1024 * 1024;

/**
 * JSON documents. ~1000x the largest body the app actually sends, so it can only ever stop abuse: the widest JSON write
 * in the product is a clinic-import commit, whose rows live on the server and are named by id, not sent again.
 */
export const JSON_BODY_LIMIT_BYTES = 1 * 1024 * 1024;

/**
 * Is this write sending JSON? Matches `application/json` and the `+json` structured suffix (RFC 6839), ignoring any
 * parameters (`; charset=utf-8`) and case. Anything else — multipart, urlencoded, octet-stream, or no header at all —
 * is NOT treated as JSON and keeps the upload cap, so a mislabelled or missing content-type can never tighten a real
 * upload by accident.
 *
 * @param {string | null | undefined} contentType the request's Content-Type header
 * @returns {boolean}
 */
export function isJsonBodyRequest(contentType) {
  if (typeof contentType !== "string") return false;
  const essence = contentType.split(";")[0].trim().toLowerCase();
  return essence === "application/json" || /^application\/[\w.+-]+\+json$/.test(essence);
}

/**
 * The cap for a request, in bytes.
 *
 * @param {string | null | undefined} contentType
 * @returns {number}
 */
export function bodyLimitBytesFor(contentType) {
  return isJsonBodyRequest(contentType) ? JSON_BODY_LIMIT_BYTES : UPLOAD_BODY_LIMIT_BYTES;
}
