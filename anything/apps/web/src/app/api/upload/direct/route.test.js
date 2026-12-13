import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// POST /api/upload/direct — step 1 of a direct-to-storage upload: the same gates as POST /api/upload, then a one-object
// signed URL into the private staging bucket. Storage is mocked (global fetch).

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
const start = (body) => new Request("http://localhost/api/upload/direct", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  process.env.DIRECT_UPLOADS_ENABLED = "1";
  process.env.SUPABASE_URL = "https://sb.example.co/";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  auth.mockResolvedValue({ user: { id: 42 } });
  global.fetch = vi.fn(async (url) => ({
    ok: true,
    status: 200,
    json: async () => ({ url: `/object/upload/sign/media-incoming/${String(url).split("media-incoming/")[1]}?token=t0k` }),
    text: async () => "",
  }));
});
afterEach(() => {
  process.env = { ...OLD_ENV };
});

describe("POST /api/upload/direct", () => {
  it("off unless DIRECT_UPLOADS_ENABLED=1: 404 direct_off, nothing signed", async () => {
    delete process.env.DIRECT_UPLOADS_ENABLED;
    const res = await POST(start({ mimeType: "image/jpeg", filename: "a.jpg", size: 1000 }));
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe("direct_off");
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("401 when signed out", async () => {
    auth.mockResolvedValue(null);
    expect((await POST(start({ mimeType: "image/jpeg", filename: "a.jpg", size: 1000 }))).status).toBe(401);
  });

  it("signs a staging key owned by the caller, with the server-chosen type and cache header", async () => {
    const res = await POST(start({ mimeType: "image/jpeg", filename: "IMG_1.JPG", size: 1000 }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.key).toMatch(/^incoming\/42\/[0-9a-f-]{36}\.jpg$/);
    expect(body.uploadUrl).toBe(`https://sb.example.co/storage/v1/object/upload/sign/media-incoming/${body.key}?token=t0k`);
    expect(body.method).toBe("PUT");
    expect(body.headers).toEqual({
      "content-type": "image/jpeg",
      "x-upsert": "false",
      "cache-control": "max-age=31536000",
    });
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe(`https://sb.example.co/storage/v1/object/upload/sign/media-incoming/${body.key}`);
    expect(init.headers.Authorization).toBe("Bearer service");
  });

  it("an active-markup type is refused before anything is signed", async () => {
    const res = await POST(start({ mimeType: "text/html", filename: "x.html", size: 10 }));
    expect(res.status).toBe(400);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("too big for its type is 413; a missing size is 400", async () => {
    expect((await POST(start({ mimeType: "image/jpeg", filename: "a.jpg", size: 26 * 1024 * 1024 }))).status).toBe(413);
    expect((await POST(start({ mimeType: "image/jpeg", filename: "a.jpg" }))).status).toBe(400);
  });

  it("videos only go public; a private upload checks the pet and gets no cache header", async () => {
    expect((await POST(start({ mimeType: "video/mp4", filename: "v.mp4", size: 10, visibility: "private", petId: 3 }))).status).toBe(400);
    const res = await POST(start({ mimeType: "application/pdf", filename: "lab.pdf", size: 10, visibility: "private", petId: 3 }));
    expect(res.status).toBe(200);
    expect((await res.json()).headers).toEqual({ "content-type": "application/pdf", "x-upsert": "false" });
    expect(resolvePetLogOwner).toHaveBeenCalledWith(7, 3);
  });

  it("someone else's pet: the access answer is returned and nothing is signed", async () => {
    resolvePetLogOwner.mockResolvedValueOnce({ error: "Pet not found", status: 404 });
    const res = await POST(start({ mimeType: "image/png", filename: "a.png", size: 10, visibility: "private", petId: 9 }));
    expect(res.status).toBe(404);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("a signing failure is 502", async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 400, text: async () => "Bucket not found" }));
    expect((await POST(start({ mimeType: "image/jpeg", filename: "a.jpg", size: 10 }))).status).toBe(502);
  });
});

// The vet import's source export: private, but scoped to the BUSINESS rather than to a pet.
describe("a private upload scoped to a business", () => {
  const body = (over = {}) => ({
    mimeType: "text/csv",
    filename: "clientes.csv",
    size: 2_000_000,
    visibility: "private",
    providerId: 12,
    ...over,
  });

  it("signs the staging URL for active staff, with no petId and no pet lookup", async () => {
    const res = await POST(start(body()));
    expect(res.status).toBe(200);
    expect(requireProviderRole).toHaveBeenCalledWith("12", 7, ["owner", "admin", "staff"]);
    expect(resolvePetLogOwner).not.toHaveBeenCalled();
  });

  it("refuses someone who is not staff of that business", async () => {
    requireProviderRole.mockRejectedValueOnce(Object.assign(new Error("Not staff"), { status: 403 }));
    expect((await POST(start(body()))).status).toBe(403);
  });

  it("allows the 25 MB business cap where a pet file stops at 10 MB", async () => {
    expect((await POST(start(body({ size: 20 * 1024 * 1024 })))).status).toBe(200);
    expect((await POST(start(body({ size: 26 * 1024 * 1024 })))).status).toBe(413);
  });
});
