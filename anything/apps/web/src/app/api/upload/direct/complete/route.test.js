import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// POST /api/upload/direct/complete — step 3: read what Storage REALLY holds (type, size, a video's length), then move it
// to its final place. Anything wrong deletes the staged file. Storage is mocked (global fetch).

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn(async () => 7) }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn(async () => ({ ownerUserId: 7 })) }));
vi.mock("@/app/api/utils/providerAuth", () => ({
  requireProviderRole: vi.fn(async () => ({ role: "staff" })),
  ALL_PROVIDER_ROLES: ["owner", "admin", "staff"],
}));

import { POST } from "./route";
import { auth } from "@/auth";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { requireProviderRole } from "@/app/api/utils/providerAuth";

const OLD_ENV = { ...process.env };
const UUID = "0b0e5a3c-6d1f-4c1e-9a7b-2f4d5e6a7b8c";
const KEY = `incoming/42/${UUID}.jpg`;
const VKEY = `incoming/42/${UUID}.mp4`;
const done = (body) =>
  new Request("http://localhost/api/upload/direct/complete", { method: "POST", body: JSON.stringify(body) });

// Tiny ISO media builder (same shape as upload/route.test.js).
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const box = (type, content) => Buffer.concat([u32(content.length + 8), Buffer.from(type), content]);
const full = (type, content) => box(type, Buffer.concat([Buffer.alloc(4), content]));
const video = (seconds) =>
  Buffer.concat([
    box("ftyp", Buffer.from("isom\0\0\0\0")),
    box("mdat", Buffer.alloc(64)),
    box("moov", full("mvhd", Buffer.concat([Buffer.alloc(8), u32(1000), u32(seconds * 1000), Buffer.alloc(80)]))),
  ]);

let stored;
let calls;
function storage() {
  calls = [];
  global.fetch = vi.fn(async (url, init = {}) => {
    const method = init.method || "GET";
    calls.push({ url: String(url), method, body: init.body });
    if (method === "HEAD") {
      if (!stored) return { ok: false, status: 404, headers: new Headers() };
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-length": String(stored.size), "content-type": stored.type }),
      };
    }
    if (method === "GET") {
      const bytes = stored.bytes;
      return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) };
    }
    return { ok: true, status: 200, text: async () => "", json: async () => ({}) };
  });
}
const did = (method, part) => calls.some((c) => c.method === method && c.url.includes(part));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  process.env.DIRECT_UPLOADS_ENABLED = "1";
  process.env.SUPABASE_URL = "https://sb.example.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  auth.mockResolvedValue({ user: { id: 42 } });
  // (AUDIT_2026-12 CTO-pass) checkFileBytes now runs for every image, not just private/PDF — real
  // JPEG magic bytes by default, so tests that don't care about byte-checking still pass.
  stored = { size: 5000, type: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]) };
  storage();
});
afterEach(() => {
  process.env = { ...OLD_ENV };
});

describe("POST /api/upload/direct/complete", () => {
  it("a good photo moves to the public bucket and answers like POST /api/upload", async () => {
    const res = await POST(done({ key: KEY }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mimeType).toBe("image/jpeg");
    expect(body.url).toMatch(/^https:\/\/sb\.example\.co\/storage\/v1\/object\/public\/media\/uploads\/[0-9a-f-]{36}\.jpg$/);
    // A public JPEG is EXIF-stripped, so it's uploaded straight to its destination (never a storage-side "move"
    // of the original bytes) and the staged object is deleted afterwards.
    expect(did("POST", "/object/media/uploads/")).toBe(true);
    expect(did("DELETE", "/object/media-incoming")).toBe(true);
    expect(calls.some((c) => c.url.endsWith("/object/move"))).toBe(false);
  });

  it("a private photo still moves storage-side (no EXIF stripping outside the public bucket)", async () => {
    const res = await POST(done({ key: KEY, visibility: "private", petId: 9 }));
    expect(res.status).toBe(200);
    const move = calls.find((c) => c.url.endsWith("/object/move"));
    expect(move).toBeTruthy();
    const moved = JSON.parse(move.body);
    expect(moved).toMatchObject({ bucketId: "media-incoming", sourceKey: KEY });
  });

  it("another account's key is unknown, and nothing is touched", async () => {
    const res = await POST(done({ key: `incoming/43/${UUID}.jpg` }));
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("malformed or traversal keys are unknown", async () => {
    for (const key of ["../media/uploads/x.jpg", `incoming/42/${UUID}.jpg/../../x`, `incoming/42/nope.jpg`, 7]) {
      expect((await POST(done({ key }))).status).toBe(404);
    }
    expect(calls).toHaveLength(0);
  });

  it("nothing stored yet: 404 upload_missing", async () => {
    stored = null;
    const res = await POST(done({ key: KEY }));
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe("upload_missing");
    expect(did("POST", "/object/move")).toBe(false);
  });

  it("a different stored type (e.g. text/html on the PUT) is refused and deleted", async () => {
    stored = { size: 100, type: "text/html" };
    expect((await POST(done({ key: KEY }))).status).toBe(415);
    expect(did("DELETE", "/object/media-incoming")).toBe(true);
    expect(did("POST", "/object/move")).toBe(false);
  });

  it("over the cap for its type is 413 and deleted", async () => {
    stored = { size: 26 * 1024 * 1024, type: "image/jpeg" };
    expect((await POST(done({ key: KEY }))).status).toBe(413);
    expect(did("DELETE", "/object/media-incoming")).toBe(true);
  });

  it("a video is read from storage: 29 s passes, 3 minutes is video_too_long and deleted", async () => {
    stored = { size: 2000, type: "video/mp4", bytes: video(29) };
    expect((await POST(done({ key: VKEY }))).status).toBe(200);
    storage();
    stored = { size: 2000, type: "video/mp4", bytes: video(180) };
    const res = await POST(done({ key: VKEY }));
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("video_too_long");
    expect(did("DELETE", "/object/media-incoming")).toBe(true);
    expect(did("POST", "/object/move")).toBe(false);
  });

  it("a private upload checks the pet and answers a key", async () => {
    stored = { size: 900, type: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]) };
    const res = await POST(done({ key: KEY, visibility: "private", petId: 3 }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.key).toMatch(/^pets\/3\/[0-9a-f-]{36}\.jpg$/);
    expect(resolvePetLogOwner).toHaveBeenCalledWith(7, 3);
    expect(JSON.parse(calls.find((c) => c.url.endsWith("/object/move")).body).destinationBucket).toBe("media-private");
  });

  it("a private file that is not what it claims is refused and deleted", async () => {
    stored = { size: 900, type: "image/jpeg", bytes: new Uint8Array(Buffer.from("MZ program")) };
    const res = await POST(done({ key: KEY, visibility: "private", petId: 3 }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("file_type");
    expect(did("DELETE", "media-incoming")).toBe(true);
    expect(did("POST", "/object/move")).toBe(false);
  });

  it("a private upload over 10 MB is refused", async () => {
    stored = { size: 11 * 1024 * 1024, type: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff]) };
    expect((await POST(done({ key: KEY, visibility: "private", petId: 3 }))).status).toBe(413);
    expect(did("POST", "/object/move")).toBe(false);
  });

  it("a video can never go private", async () => {
    stored = { size: 2000, type: "video/mp4", bytes: video(10) };
    expect((await POST(done({ key: VKEY, visibility: "private", petId: 3 }))).status).toBe(400);
    expect(did("POST", "/object/move")).toBe(false);
  });

  it("off: 404 direct_off", async () => {
    delete process.env.DIRECT_UPLOADS_ENABLED;
    expect((await (await POST(done({ key: KEY }))).json()).code).toBe("direct_off");
  });
});

// The vet import's source export: it lands in the private bucket under the business's own prefix.
describe("a private upload scoped to a business", () => {
  const CSV_KEY = `incoming/42/${UUID}.csv`;
  const finish = (over = {}) => done({ key: CSV_KEY, visibility: "private", providerId: 12, ...over });

  beforeEach(() => {
    stored = { size: 5000, type: "text/csv", bytes: new Uint8Array(Buffer.from("nombre,mascota\nAna,Mango\n")) };
    storage();
  });

  it("moves to media-private under providers/<id>/imports and returns the key", async () => {
    const res = await POST(finish());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBeUndefined();
    expect(body.key).toMatch(/^providers\/12\/imports\/[0-9a-f-]{36}\.csv$/);
    const moved = JSON.parse(calls.find((c) => c.url.endsWith("/object/move")).body);
    expect(moved.destinationBucket).toBe("media-private");
    expect(moved.destinationKey).toBe(body.key);
    expect(resolvePetLogOwner).not.toHaveBeenCalled();
  });

  it("refuses someone who is not staff of that business and deletes the staged file", async () => {
    requireProviderRole.mockRejectedValueOnce(Object.assign(new Error("Not staff"), { status: 403 }));
    const res = await POST(finish());
    expect(res.status).toBe(403);
    expect(did("POST", "/object/move")).toBe(false);
    expect(did("DELETE", "media-incoming")).toBe(true);
  });

  it("takes a 20 MB export, which a pet's 10 MB cap would refuse", async () => {
    stored = { size: 20 * 1024 * 1024, type: "text/csv", bytes: new Uint8Array(Buffer.from("a,b\n1,2\n")) };
    storage();
    expect((await POST(finish())).status).toBe(200);
  });
});
