import { describe, it, expect, vi, afterEach } from "vitest";
import {
  parsePrivateMediaKey,
  buildPrivateMediaKey,
  buildProviderMediaKey,
  createSignedMediaUrl,
} from "./mediaAccess";

describe("parsePrivateMediaKey (AUDIT A-04)", () => {
  it("accepts a well-formed owner-scoped key", () => {
    expect(parsePrivateMediaKey("pets/42/abc-123.jpg")).toEqual({ petId: 42 });
  });
  it("rejects path traversal", () => {
    expect(parsePrivateMediaKey("pets/42/../../secret.jpg")).toBeNull();
    expect(parsePrivateMediaKey("../etc/passwd")).toBeNull();
  });
  it("rejects absolute paths and other buckets", () => {
    expect(parsePrivateMediaKey("/pets/42/a.jpg")).toBeNull();
    expect(parsePrivateMediaKey("uploads/a.jpg")).toBeNull();
    expect(parsePrivateMediaKey("pets/notanumber/a.jpg")).toBeNull();
  });
  it("rejects junk", () => {
    expect(parsePrivateMediaKey(null)).toBeNull();
    expect(parsePrivateMediaKey("")).toBeNull();
    expect(parsePrivateMediaKey("pets/42")).toBeNull();
  });
});

describe("a key scoped to a business", () => {
  it("reads the provider and the folder out of it", () => {
    expect(parsePrivateMediaKey("providers/12/imports/abc-123.csv")).toEqual({
      providerId: 12,
      folder: "imports",
    });
  });

  it("takes only the folders the app issues, so nothing else in the bucket can be signed", () => {
    expect(parsePrivateMediaKey("providers/12/secrets/a.csv")).toBeNull();
    expect(parsePrivateMediaKey("providers/12/a.csv")).toBeNull();
    expect(parsePrivateMediaKey("providers/notanumber/imports/a.csv")).toBeNull();
    expect(parsePrivateMediaKey("providers/12/imports/../../pets/5/a.jpg")).toBeNull();
  });

  it("never looks like a pet key, so a pet gate cannot be satisfied by one", () => {
    expect(parsePrivateMediaKey("providers/12/imports/a.csv").petId).toBeUndefined();
    expect(parsePrivateMediaKey("pets/42/a.jpg").providerId).toBeUndefined();
  });
});

describe("buildPrivateMediaKey", () => {
  it("builds the owner-scoped key", () => {
    expect(buildPrivateMediaKey(7, "uuid", "pdf")).toBe("pets/7/uuid.pdf");
  });

  it("builds the business-scoped key, and falls back to a folder it issues", () => {
    expect(buildProviderMediaKey(12, "uuid", "csv")).toBe("providers/12/imports/uuid.csv");
    expect(buildProviderMediaKey(12, "uuid", "csv", "imports")).toBe("providers/12/imports/uuid.csv");
    expect(buildProviderMediaKey(12, "uuid", "csv", "../../pets/5")).toBe("providers/12/imports/uuid.csv");
  });
});

describe("createSignedMediaUrl", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("gives the storage service five seconds to answer", async () => {
    vi.stubEnv("SUPABASE_URL", "https://storage.example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key");
    const waited = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(waited.signal);
    const fetchMock = vi.fn(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const pending = createSignedMediaUrl("pets/7/a.pdf", 60);
    expect(timeout).toHaveBeenCalledWith(5000);
    expect(fetchMock.mock.calls[0][1].signal).toBe(waited.signal);
    waited.abort();
    await expect(pending).rejects.toThrow("aborted");
  });
});

