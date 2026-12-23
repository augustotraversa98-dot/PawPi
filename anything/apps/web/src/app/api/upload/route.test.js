import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// POST /api/upload — type/size gate (#3). The route stores the VALIDATED mime (never the raw client
// one) and rejects unsupported types up front, so active-markup content can't be served from the
// public bucket. Storage write is mocked (global fetch).

import { POST } from "./route";
import { auth } from "@/auth";
import { requireProviderRole } from "@/app/api/utils/providerAuth";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// Mocked sql → withRequestContext passes through and the rate limiter is a no-op (no real tx),
// so these tests exercise the upload handler exactly as before the #6 wrapper was added.
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn(async () => 7) }));
vi.mock("@/app/api/utils/petLogAccess", () => ({
  resolvePetLogOwner: vi.fn(async () => ({ ownerUserId: 7, isOwner: true })),
}));
vi.mock("@/app/api/utils/providerAuth", () => ({
  requireProviderRole: vi.fn(async () => ({ role: "staff" })),
  ALL_PROVIDER_ROLES: ["owner", "admin", "staff"],
}));

const OLD_ENV = { ...process.env };

// A minimal file-like with exactly the props the route reads (type/name/size/arrayBuffer). Avoids
// depending on the test environment's File/FormData impl (the env File has no arrayBuffer()).
const pdfBytes = (body = "") => new Uint8Array(Buffer.from(`%PDF-1.7\n${body}\n%%EOF`, "latin1"));

function fileLike({ type, name, bytes = new Uint8Array([1, 2, 3]) }) {
  return {
    type,
    name,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer,
  };
}

// A minimal ISO media file: ftyp, mdat, and a moov whose movie header says `seconds`; with `tableSeconds` it also holds a
// track whose sample table (stts) really runs that long, whatever the header claims.
const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const box = (type, content) => Buffer.concat([u32(content.length + 8), Buffer.from(type), content]);
const full = (type, content) => box(type, Buffer.concat([Buffer.alloc(4), content]));
function video(seconds, { tableSeconds = null, brand = "isom" } = {}) {
  const mvhd = full("mvhd", Buffer.concat([Buffer.alloc(8), u32(1000), u32(Math.round(seconds * 1000)), Buffer.alloc(80)]));
  const parts = [mvhd];
  if (tableSeconds !== null) {
    const mdhd = full("mdhd", Buffer.concat([Buffer.alloc(8), u32(30), u32(Math.round(seconds * 30)), Buffer.alloc(4)]));
    const stts = full("stts", Buffer.concat([u32(1), u32(Math.round(tableSeconds * 30)), u32(1)]));
    parts.push(box("trak", box("mdia", Buffer.concat([mdhd, box("minf", box("stbl", stts))]))));
  }
  const bytes = Buffer.concat([box("ftyp", Buffer.from(`${brand}\0\0\0\0`)), box("mdat", Buffer.alloc(64)), box("moov", Buffer.concat(parts))]);
  return new Uint8Array(bytes); // a copy with its own ArrayBuffer (fileLike hands out .buffer)
}

// Fake request: the route only calls request.formData().get("file").
function upload(file) {
  return {
    async formData() {
      return { get: (key) => (key === "file" ? file : null) };
    },
  };
}

beforeEach(() => {
  process.env.SUPABASE_URL = "https://proj123.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key-test";
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...OLD_ENV };
});

describe("POST /api/upload", () => {
  it("anonymous → 401", async () => {
    auth.mockResolvedValue(undefined);
    expect((await POST(upload(fileLike({ type: "image/png", name: "x.png" })))).status).toBe(401);
  });

  it("valid image → 200, stores the validated content-type", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    // (AUDIT_2026-12 CTO-pass) checkFileBytes now runs for every image, not just private/PDF — real
    // PNG magic bytes, not the generic [1,2,3] placeholder.
    const res = await POST(
      upload(
        fileLike({
          type: "image/png",
          name: "photo.png",
          bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        }),
      ),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mimeType).toBe("image/png");
    expect(body.url).toContain("/storage/v1/object/public/media/uploads/");
    // Supabase object write used the validated Content-Type.
    expect(fetchMock.mock.calls[0][1].headers["Content-Type"]).toBe("image/png");
    // Public media is immutable (UUID names): a year of caching instead of `no-cache` (perf audit 2026-10-23).
    expect(fetchMock.mock.calls[0][1].headers["cache-control"]).toBe("max-age=31536000");
  });

  // (AUDIT A-04) Private mode: medical/chat uploads go to the private bucket under
  // an owner-scoped prefix and return the KEY (not a public URL).
  it("private upload → media-private, owner-scoped key, no public URL", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue({ ok: true, text: async () => "" });
    const req = {
      async formData() {
        return {
          get: (k) =>
            k === "file"
              ? fileLike({ type: "application/pdf", name: "vet.pdf", bytes: pdfBytes() })
              : k === "visibility"
                ? "private"
                : k === "petId"
                  ? "5"
                  : null,
        };
      },
    };
    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBeUndefined();
    expect(body.key).toMatch(/^pets\/5\/[a-f0-9-]+\.pdf$/);
    // The object write targeted the PRIVATE bucket.
    expect(fetchMock.mock.calls[0][0]).toContain("/object/media-private/pets/5/");
    // Private objects keep the storage default (signed URLs only).
    expect(fetchMock.mock.calls[0][1].headers["cache-control"]).toBeUndefined();
  });

  it("active-markup type (text/html) → 400, no storage write", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true });
    const res = await POST(upload(fileLike({ type: "text/html", name: "x.html" })));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("PDF with a script → 422 pdf_active_content, no storage write", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const bytes = pdfBytes("1 0 obj << /OpenAction << /S /JavaScript /JS (x) >> >> endobj");
    const res = await POST(upload(fileLike({ type: "application/pdf", name: "lab.pdf", bytes })));
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("pdf_active_content");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("PDF (vet document / provider price-list) → 200", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(upload(fileLike({ type: "application/pdf", name: "bloodwork.pdf", bytes: pdfBytes() })));
    expect(res.status).toBe(200);
    expect((await res.json()).mimeType).toBe("application/pdf");
  });

  // TestFlight build 43 (2026-12-10): a daily video moment came back 400 "Unsupported file type" and the app said
  // "Couldn't save your post". Video belongs on the public feed bucket.
  it("daily video (.mov from the iPhone camera) → 200 on the public bucket as video/quicktime", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(upload(fileLike({ type: "video/quicktime", name: "daily-1.mov", bytes: video(29, { brand: "qt  " }) })));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mimeType).toBe("video/quicktime");
    expect(body.url).toMatch(/\/storage\/v1\/object\/public\/media\/uploads\/[a-f0-9-]+\.mov$/);
    expect(fetchMock.mock.calls[0][1].headers["Content-Type"]).toBe("video/quicktime");
  });

  it("daily video (.mp4) → 200", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(upload(fileLike({ type: "video/mp4", name: "daily-1.mp4", bytes: video(12, { tableSeconds: 12 }) })));
    expect(res.status).toBe(200);
    expect((await res.json()).mimeType).toBe("video/mp4");
  });

  it("video sent as octet-stream is recovered from its .mov name", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(upload(fileLike({ type: "application/octet-stream", name: "clip.mov", bytes: video(5) })));
    expect(res.status).toBe(200);
    expect((await res.json()).mimeType).toBe("video/quicktime");
  });

  // The app's recorder stops at 30 s, but a browser camera or a direct call does not: the server reads the file itself.
  it.each([
    ["a 2-minute video", () => video(120), 413, "video_too_long"],
    ["a header claiming 10 s over a 3-minute sample table", () => video(10, { tableSeconds: 180 }), 413, "video_too_long"],
    ["bytes that are not a video", () => new Uint8Array([1, 2, 3]), 415, "video_unreadable"],
  ])("%s → %i, nothing stored", async (_label, bytes, status, code) => {
    auth.mockResolvedValue({ user: { id: "a" } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(upload(fileLike({ type: "video/mp4", name: "long.mp4", bytes: bytes() })));
    expect(res.status).toBe(status);
    expect((await res.json()).code).toBe(code);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a 31.5 s recording (recorders round up) still passes", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(upload(fileLike({ type: "video/mp4", name: "d.mp4", bytes: video(31.5, { tableSeconds: 31.5 }) })));
    expect(res.status).toBe(200);
  });

  it("video is refused on the private (medical/chat) bucket", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const req = {
      async formData() {
        return {
          get: (k) =>
            k === "file"
              ? fileLike({ type: "video/mp4", name: "x.mp4" })
              : k === "visibility"
                ? "private"
                : k === "petId"
                  ? "5"
                  : null,
        };
      },
    };
    const res = await POST(req);
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// A BUSINESS's own private file: the vet import's source export, which carries the clinic's whole client list and so
// must never land in the public bucket.
describe("a private upload scoped to a business", () => {
  const providerUpload = (file, providerId = "12") => ({
    async formData() {
      return {
        get: (k) =>
          k === "file" ? file : k === "visibility" ? "private" : k === "providerId" ? providerId : null,
      };
    },
  });

  it("goes to the private bucket under the provider's prefix and returns the key, not a URL", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(providerUpload(fileLike({ type: "text/csv", name: "clientes.csv" })));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBeUndefined();
    expect(body.key).toMatch(/^providers\/12\/imports\/[a-f0-9-]+\.csv$/);
    expect(fetchMock.mock.calls[0][0]).toContain("/object/media-private/providers/12/imports/");
    expect(requireProviderRole).toHaveBeenCalledWith("12", 7, ["owner", "admin", "staff"]);
  });

  it("refuses someone who is not staff of that business", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    requireProviderRole.mockRejectedValueOnce(Object.assign(new Error("Not staff"), { status: 403 }));
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(providerUpload(fileLike({ type: "text/csv", name: "clientes.csv" })));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never asks a pet gate: a business file belongs to no pet", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    await POST(providerUpload(fileLike({ type: "text/csv", name: "clientes.csv" })));
    expect(resolvePetLogOwner).not.toHaveBeenCalled();
  });

  it("takes a 20 MB export, which the 10 MB medical cap would refuse", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const big = fileLike({ type: "text/csv", name: "historias.csv", bytes: new Uint8Array(20 * 1024 * 1024) });
    expect((await POST(providerUpload(big))).status).toBe(200);
  });

  it("still refuses a file over 25 MB", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    const big = fileLike({ type: "text/csv", name: "historias.csv", bytes: new Uint8Array(26 * 1024 * 1024) });
    expect((await POST(providerUpload(big))).status).toBe(413);
  });

  it("still refuses a type the app does not accept", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    expect((await POST(providerUpload(fileLike({ type: "text/html", name: "x.html" })))).status).toBe(400);
  });
});
