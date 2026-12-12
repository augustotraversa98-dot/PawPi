import * as FileSystem from "expo-file-system/legacy";

// Direct-to-storage upload (native only): the file goes from the phone straight to Supabase Storage instead of through
// our server (server side: anything/apps/web/src/app/api/utils/directUpload.js).
//   1. POST /api/upload/direct       → a one-object signed URL + the exact headers to send
//   2. PUT the file to that URL      (streamed from disk by the OS, never loaded into JS memory)
//   3. POST /api/upload/direct/complete → the server checks what was stored and answers like POST /api/upload
//
// Returns the `complete` Response (the caller handles it exactly like a POST /api/upload response), or null when the
// direct path is not available or failed BEFORE the server judged the file (switched off, signing failed, the PUT
// failed, a server error): the caller then uses the classic POST /api/upload, so an upload never fails only because
// this path did.

export const DIRECT_PUT_TIMEOUT_MS = 120_000;

async function fileSize(uri, known) {
  const n = Number(known);
  if (Number.isFinite(n) && n > 0) return n;
  try {
    const info = await FileSystem.getInfoAsync(uri, { size: true });
    return info?.exists && Number(info.size) > 0 ? Number(info.size) : null;
  } catch {
    return null;
  }
}

async function putFile(uploadUrl, uri, headers) {
  const task = FileSystem.createUploadTask(uploadUrl, uri, {
    httpMethod: "PUT",
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers,
  });
  const timer = setTimeout(() => {
    task.cancelAsync().catch(() => {});
  }, DIRECT_PUT_TIMEOUT_MS);
  try {
    const result = await task.uploadAsync();
    return Boolean(result && result.status >= 200 && result.status < 300);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const postJson = (path, body) =>
  fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export async function tryDirectUpload({ uri, fileName, mimeType, size, isPrivate = false, petId = null }) {
  try {
    if (typeof uri !== "string" || !uri.startsWith("file://")) return null;
    const bytes = await fileSize(uri, size);
    if (!bytes) return null;
    const target = isPrivate ? { visibility: "private", petId } : {};

    const start = await postJson("/api/upload/direct", { mimeType, filename: fileName, size: bytes, ...target });
    if (!start.ok) return null;
    const { key, uploadUrl, headers } = (await start.json().catch(() => null)) ?? {};
    if (!key || !uploadUrl) return null;

    if (!(await putFile(uploadUrl, uri, headers ?? {}))) return null;

    const complete = await postJson("/api/upload/direct/complete", { key, ...target });
    // A server error, "switched off meanwhile" or "nothing stored" (404) is not a verdict on the file: let the classic
    // route try (a 404 for a pet the person cannot reach gets the same answer there).
    if (complete.status >= 500 || complete.status === 404) return null;
    return complete;
  } catch {
    return null;
  }
}
