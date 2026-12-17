import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Storing a forwarded attachment (0221). These bytes came from a STRANGER — anyone who learns the address can send
// something — so the type has to be one we accept and the bytes have to really be it.

import { storeInboundAttachment, storedTypeFor } from "./inboundStore";

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]); // "%PDF-1.4\n"
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://db.example");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("storedTypeFor", () => {
  it("believes a type we accept, and otherwise goes by the file's name", () => {
    expect(storedTypeFor({ contentType: "application/pdf; charset=binary" })).toBe("application/pdf");
    expect(storedTypeFor({ contentType: "application/octet-stream", filename: "card.PDF" })).toBe("application/pdf");
    expect(storedTypeFor({ contentType: "", filename: "photo.jpeg" })).toBe("image/jpeg");
    expect(storedTypeFor({ contentType: "application/zip", filename: "records.zip" })).toBeNull();
  });
});

describe("storeInboundAttachment", () => {
  it("puts it in the private bucket under that pet's own prefix, and answers with the KEY", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true }));
    const result = await storeInboundAttachment(
      { petId: 3, bytes: PDF, contentType: "application/pdf", filename: "card.pdf" },
      fetchImpl,
    );
    expect(result.mimeType).toBe("application/pdf");
    expect(result.key).toMatch(/^pets\/3\/[a-z0-9-]+\.pdf$/);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`https://db.example/storage/v1/object/media-private/${result.key}`);
    expect(init.headers.Authorization).toBe("Bearer service-key");
    expect(init.headers["Content-Type"]).toBe("application/pdf");
    // A private medical file is never given a public cache header.
    expect(init.headers["cache-control"]).toBeUndefined();
  });

  it("refuses a file that is not the type it claims, before storing anything", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true }));
    const result = await storeInboundAttachment(
      { petId: 3, bytes: JPEG, contentType: "application/pdf", filename: "card.pdf" },
      fetchImpl,
    );
    expect(result.error).toBeTruthy();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a type we do not take at all", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true }));
    const result = await storeInboundAttachment(
      { petId: 3, bytes: PDF, contentType: "application/zip", filename: "records.zip" },
      fetchImpl,
    );
    expect(result).toEqual({ error: "type_not_supported" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("says so when storage refuses it, instead of pretending it was stored", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 507 }));
    const result = await storeInboundAttachment(
      { petId: 3, bytes: JPEG, contentType: "image/jpeg", filename: "photo.jpg" },
      fetchImpl,
    );
    expect(result).toEqual({ error: "storage_failed" });
  });

  it("stores nothing while storage is not configured", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const fetchImpl = vi.fn();
    expect(await storeInboundAttachment({ petId: 3, bytes: PDF, contentType: "application/pdf" }, fetchImpl)).toEqual({
      error: "storage_not_configured",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
