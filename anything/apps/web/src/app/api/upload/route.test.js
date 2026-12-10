import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// POST /api/upload — type/size gate (#3). The route stores the VALIDATED mime (never the raw client
// one) and rejects unsupported types up front, so active-markup content can't be served from the
// public bucket. Storage write is mocked (global fetch).

import { POST } from "./route";
import { auth } from "@/auth";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
// Mocked sql → withRequestContext passes through and the rate limiter is a no-op (no real tx),
// so these tests exercise the upload handler exactly as before the #6 wrapper was added.
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn(async () => 7) }));
vi.mock("@/app/api/utils/petLogAccess", () => ({
  resolvePetLogOwner: vi.fn(async () => ({ ownerUserId: 7, isOwner: true })),
}));

const OLD_ENV = { ...process.env };

// A minimal file-like with exactly the props the route reads (type/name/size/arrayBuffer). Avoids
// depending on the test environment's File/FormData impl (the env File has no arrayBuffer()).
function fileLike({ type, name, bytes = new Uint8Array([1, 2, 3]) }) {
  return {
    type,
    name,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer,
  };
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
    const res = await POST(upload(fileLike({ type: "image/png", name: "photo.png" })));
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
              ? fileLike({ type: "application/pdf", name: "vet.pdf" })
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

  it("PDF (vet document / provider price-list) → 200", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(upload(fileLike({ type: "application/pdf", name: "bloodwork.pdf" })));
    expect(res.status).toBe(200);
    expect((await res.json()).mimeType).toBe("application/pdf");
  });

  // TestFlight build 43 (2026-12-10): a daily video moment came back 400 "Unsupported file type" and the app said
  // "Couldn't save your post". Video belongs on the public feed bucket.
  it("daily video (.mov from the iPhone camera) → 200 on the public bucket as video/quicktime", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(upload(fileLike({ type: "video/quicktime", name: "daily-1.mov" })));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.mimeType).toBe("video/quicktime");
    expect(body.url).toMatch(/\/storage\/v1\/object\/public\/media\/uploads\/[a-f0-9-]+\.mov$/);
    expect(fetchMock.mock.calls[0][1].headers["Content-Type"]).toBe("video/quicktime");
  });

  it("daily video (.mp4) → 200", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(upload(fileLike({ type: "video/mp4", name: "daily-1.mp4" })));
    expect(res.status).toBe(200);
    expect((await res.json()).mimeType).toBe("video/mp4");
  });

  it("video sent as octet-stream is recovered from its .mov name", async () => {
    auth.mockResolvedValue({ user: { id: "a" } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, text: async () => "" });
    const res = await POST(upload(fileLike({ type: "application/octet-stream", name: "clip.mov" })));
    expect(res.status).toBe(200);
    expect((await res.json()).mimeType).toBe("video/quicktime");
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
