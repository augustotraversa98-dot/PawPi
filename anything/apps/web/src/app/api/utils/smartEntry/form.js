// Read a multipart upload with a hard byte cap: the body past the cap is never read, and every chunk is wiped afterwards
// (audio is personal data and is never kept). Shared by the Quick add and business-onboarding transcription routes.

// The multipart form, read up to the cap: null when it is longer (the rest is never read), undefined when unreadable.
export async function readCappedForm(request, maxFileBytes) {
  const BODY_BYTES = maxFileBytes + 64 * 1024; // the file plus the small fields and the multipart wrapping
  if (Number(request.headers.get("content-length")) > BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > BODY_BYTES) {
        reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    const headers = { "content-type": request.headers.get("content-type") ?? "" };
    return await new Response(Buffer.concat(chunks), { headers }).formData();
  } catch {
    return undefined;
  } finally {
    chunks.forEach((chunk) => chunk.fill(0));
  }
}
