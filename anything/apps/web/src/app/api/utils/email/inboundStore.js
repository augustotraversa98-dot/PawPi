import { randomUUID } from "node:crypto";
import { PRIVATE_BUCKET, buildPrivateMediaKey } from "@/app/api/utils/mediaAccess";
import { checkFileBytes } from "@/app/api/utils/fileSafety";

// Putting a forwarded attachment in the same place an uploaded one goes (0221): the private bucket, under that pet's
// own prefix, so it is reached exactly like every other medical file — through GET /api/media, auth-gated, by
// short-lived signed URL. The DB keeps the KEY, never a URL.
//
// This is the one write in the whole feature whose bytes came from a STRANGER: anyone who learns the address can send
// something. So the bytes are checked (utils/fileSafety: it must really be the type it claims, and a PDF may carry no
// scripts or other active content) before they are stored, the same check /api/upload makes for a private upload.

const EXTENSIONS = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};

/** The type to store it as, from what the message said and what the file is called. */
export function storedTypeFor({ contentType, filename }) {
  const declared = String(contentType || "").toLowerCase().split(";")[0].trim();
  if (EXTENSIONS[declared]) return declared;
  const name = String(filename || "").toLowerCase();
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".heic") || name.endsWith(".heif")) return "image/heic";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  return null;
}

/**
 * Store one attachment for a pet.
 * @returns {Promise<{ key: string, mimeType: string } | { error: string }>}
 */
export async function storeInboundAttachment({ petId, bytes, contentType, filename }, fetchImpl = fetch) {
  const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) return { error: "storage_not_configured" };

  const mimeType = storedTypeFor({ contentType, filename });
  if (!mimeType) return { error: "type_not_supported" };

  const unsafe = checkFileBytes(bytes, mimeType);
  if (unsafe) return { error: unsafe.code || "file_refused" };

  const key = buildPrivateMediaKey(petId, randomUUID(), EXTENSIONS[mimeType]);
  const response = await fetchImpl(`${supabaseUrl}/storage/v1/object/${PRIVATE_BUCKET}/${key}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
      "Content-Type": mimeType,
      "x-upsert": "true",
    },
    body: bytes,
  });
  if (!response?.ok) {
    console.error("[inboundStore] storage refused the attachment:", response?.status);
    return { error: "storage_failed" };
  }
  return { key, mimeType };
}
