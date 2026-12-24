// Direct-to-storage uploads: the phone sends the file bytes straight to Supabase Storage instead of through our server.
//
// Why: a photo or a 30 s video used to travel phone → Railway → Supabase. Railway held every byte in memory and paid
// the bandwidth twice, and a burst of uploads (an influencer post, a park meet-up) competed with every other request.
// Now the server only signs and checks; the bytes go phone → Storage.
//
// Flow (POST /api/upload/direct, then POST /api/upload/direct/complete):
//   1. start: rate limit + type/size check (+ pet access for a private upload) exactly like POST /api/upload, then a
//      one-object signed upload URL into the PRIVATE staging bucket `media-incoming` under incoming/<auth id>/<uuid>.<ext>.
//      Nothing is public yet, and the token only allows that one path.
//   2. the app PUTs the file to that URL with the content type the server named.
//   3. complete: the server reads what was really stored (HEAD: size and type; for a video the bytes, for its length),
//      and only then MOVES it to its final place (public `media` uploads/<uuid>.<ext>, or `media-private`
//      pets/<petId>/<uuid>.<ext>). Anything wrong: the staged object is deleted and the app gets the same errors as
//      POST /api/upload.
//
// OFF until DIRECT_UPLOADS_ENABLED=1 and the `media-incoming` bucket exists (migration 0198). While off, start answers
// 404 { code: "direct_off" } and the app uses POST /api/upload, which is unchanged (old app versions keep using it).

import { randomUUID } from "node:crypto";
import { resolveUploadType, maxBytesFor } from "@/app/api/utils/uploadValidation";

export const INCOMING_BUCKET = "media-incoming";
export const PUBLIC_BUCKET = "media";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const INCOMING_RE = new RegExp(`^incoming/(\\d+)/(${UUID})\\.([a-z0-9]{2,5})$`);

export const directUploadsEnabled = (env = process.env) => env.DIRECT_UPLOADS_ENABLED === "1";

export function storageConfig(env = process.env) {
  const supabaseUrl = env.SUPABASE_URL?.replace(/\/+$/, "");
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  return supabaseUrl && serviceKey ? { supabaseUrl, serviceKey } : null;
}

const authHeaders = (serviceKey) => ({ Authorization: `Bearer ${serviceKey}`, apikey: serviceKey });

export function buildIncomingKey(authUserId, ext, uuid = randomUUID()) {
  return `incoming/${authUserId}/${uuid}.${ext}`;
}

/** { authUserId, uuid, ext } for a well-formed staging key, else null. */
export function parseIncomingKey(key) {
  if (typeof key !== "string" || key.length > 120) return null;
  const m = INCOMING_RE.exec(key);
  return m ? { authUserId: m[1], uuid: m[2], ext: m[3] } : null;
}

/** The validated type for a staged key, from its extension only (the server chose that extension at start). */
export function typeForIncomingKey(key, { allowVideo }) {
  const parsed = parseIncomingKey(key);
  if (!parsed) return null;
  const resolved = resolveUploadType({ filename: `x.${parsed.ext}`, allowVideo });
  return resolved && resolved.ext === parsed.ext ? resolved : null;
}

/** A one-object signed upload URL (valid 2 h, Supabase's fixed lifetime). Returns the absolute URL or null. */
export async function signIncomingUpload({ supabaseUrl, serviceKey }, key) {
  const res = await fetch(`${supabaseUrl}/storage/v1/object/upload/sign/${INCOMING_BUCKET}/${key}`, {
    method: "POST",
    headers: { ...authHeaders(serviceKey), "Content-Type": "application/json" },
    body: "{}",
  });
  if (!res.ok) {
    console.error("[directUpload] sign failed:", res.status, await res.text().catch(() => ""));
    return null;
  }
  const data = await res.json().catch(() => null);
  return typeof data?.url === "string" && data.url.includes("token=") ? `${supabaseUrl}/storage/v1${data.url}` : null;
}

/** What Storage really holds for a staged key: { size, mimeType } or null when it is not there. */
export async function headIncoming({ supabaseUrl, serviceKey }, key) {
  const res = await fetch(`${supabaseUrl}/storage/v1/object/authenticated/${INCOMING_BUCKET}/${key}`, {
    method: "HEAD",
    headers: authHeaders(serviceKey),
  });
  if (!res.ok) return null;
  const size = Number(res.headers.get("content-length"));
  const mimeType = String(res.headers.get("content-type") || "").toLowerCase().split(";")[0].trim();
  return Number.isFinite(size) ? { size, mimeType } : null;
}

export async function downloadIncoming({ supabaseUrl, serviceKey }, key) {
  const res = await fetch(`${supabaseUrl}/storage/v1/object/authenticated/${INCOMING_BUCKET}/${key}`, {
    headers: authHeaders(serviceKey),
  });
  return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
}

/** Uploads bytes straight to their final bucket/path (used instead of moveIncoming when the bytes were
 * modified server-side, e.g. EXIF-stripped, so a storage-side copy of the original object won't do). */
export async function uploadBytes({ supabaseUrl, serviceKey }, { bucket, path, bytes, mimeType, cacheControl }) {
  const res = await fetch(`${supabaseUrl}/storage/v1/object/${bucket}/${path}`, {
    method: "POST",
    headers: {
      ...authHeaders(serviceKey),
      "Content-Type": mimeType,
      "x-upsert": "true",
      ...(cacheControl ? { "cache-control": cacheControl } : {}),
    },
    body: bytes,
  });
  if (!res.ok) console.error("[directUpload] upload failed:", res.status, await res.text().catch(() => ""));
  return res.ok;
}

export async function moveIncoming({ supabaseUrl, serviceKey }, key, { bucket, path }) {
  const res = await fetch(`${supabaseUrl}/storage/v1/object/move`, {
    method: "POST",
    headers: { ...authHeaders(serviceKey), "Content-Type": "application/json" },
    body: JSON.stringify({ bucketId: INCOMING_BUCKET, sourceKey: key, destinationBucket: bucket, destinationKey: path }),
  });
  if (!res.ok) console.error("[directUpload] move failed:", res.status, await res.text().catch(() => ""));
  return res.ok;
}

/** Best effort: a refused or abandoned staged file is removed (never throws). */
export async function deleteIncoming({ supabaseUrl, serviceKey }, key) {
  try {
    await fetch(`${supabaseUrl}/storage/v1/object/${INCOMING_BUCKET}`, {
      method: "DELETE",
      headers: { ...authHeaders(serviceKey), "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: [key] }),
    });
  } catch (error) {
    console.error("[directUpload] delete failed:", error?.message || error);
  }
}

export { maxBytesFor };
