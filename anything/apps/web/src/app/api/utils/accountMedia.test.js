import { describe, it, expect, vi, beforeEach } from "vitest";

// Account deletion → erase files. Pure parts + the erase step with a FAKE storage client and a fake reference check.
// The real database side (collection query, app_media_refs_in_use, 0142's kept rows) is proven in
// test/integration/account-media-erase.integration.test.ts.

vi.mock("./sql", () => ({ default: vi.fn() }));

import { extractStorageRefs, eraseAccountMedia, pathsStillInUse, PUBLIC_BUCKET } from "./accountMedia";
import { PRIVATE_BUCKET } from "./mediaAccess";

const BASE = "https://proj.supabase.co";
const ENV = { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: "test-service-key" };
const pub = (name) => `${BASE}/storage/v1/object/public/media/uploads/${name}`;
const noSleep = async () => {};

// A tiny fake Storage API: lists per prefix, records deletes, can fail on demand.
function fakeStorage({ lists = {}, failDeletes = 0, deleteStatus = 500 } = {}) {
  const calls = { deletes: [], lists: [] };
  let failuresLeft = failDeletes;
  const fetchImpl = vi.fn(async (url, init) => {
    const u = String(url);
    if (u.includes("/storage/v1/object/list/")) {
      const body = JSON.parse(init.body);
      calls.lists.push(body.prefix);
      const items = (lists[body.prefix] || []).map((name) => ({ id: `id-${name}`, name }));
      return new Response(JSON.stringify(items), { status: 200 });
    }
    if (init?.method === "DELETE") {
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        return new Response("nope", { status: deleteStatus });
      }
      const bucket = u.split("/storage/v1/object/")[1];
      calls.deletes.push({ bucket, prefixes: JSON.parse(init.body).prefixes });
      return new Response("[]", { status: 200 });
    }
    throw new Error(`unexpected fetch ${u}`);
  });
  return { fetchImpl, calls };
}

// The reference check (app_media_refs_in_use) as a tagged-template fake.
const refCheck = (inUse) => vi.fn(async () => [{ in_use: inUse }]);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("extractStorageRefs", () => {
  it("reads a public URL on this project's host", () => {
    expect(extractStorageRefs(pub("a.jpg"), BASE)).toEqual([{ bucket: PUBLIC_BUCKET, path: "uploads/a.jpg" }]);
  });
  it("ignores another host, an odd path and traversal", () => {
    expect(extractStorageRefs("https://other.supabase.co/storage/v1/object/public/media/uploads/a.jpg", BASE)).toEqual([]);
    expect(extractStorageRefs(`${BASE}/storage/v1/object/public/media/demo/a.jpg`, BASE)).toEqual([]);
    expect(extractStorageRefs(`${BASE}/storage/v1/object/public/media/uploads/../x`, BASE)).toEqual([]);
    expect(extractStorageRefs("https://ucarecdn.com/abc/", BASE)).toEqual([]);
  });
  it("reads a bare private key and keys inside a jsonb blob", () => {
    expect(extractStorageRefs("pets/12/doc.pdf", BASE)).toEqual([{ bucket: PRIVATE_BUCKET, path: "pets/12/doc.pdf" }]);
    const blob = JSON.stringify({ coat: { photos: ["pets/12/a.jpg", pub("b.jpg")] } });
    expect(extractStorageRefs(blob, BASE)).toEqual(
      expect.arrayContaining([
        { bucket: PRIVATE_BUCKET, path: "pets/12/a.jpg" },
        { bucket: PUBLIC_BUCKET, path: "uploads/b.jpg" },
      ]),
    );
  });
  it("never accepts a private key that is not pets/<id>/<name>", () => {
    expect(extractStorageRefs("pets/x/doc.pdf", BASE)).toEqual([]);
    expect(extractStorageRefs("/pets/1/doc.pdf", BASE)).toEqual([]);
  });
});

describe("pathsStillInUse (fail-safe)", () => {
  it("function missing (migration 0165 not applied) → null, so nothing is erased", async () => {
    const sqlImpl = vi.fn(async () => {
      throw Object.assign(new Error("function app_media_refs_in_use(text[]) does not exist"), { code: "42883" });
    });
    expect(await pathsStillInUse(["uploads/a.jpg"], { sqlImpl })).toBeNull();
  });
  it("any other error or a non-list answer → null", async () => {
    expect(await pathsStillInUse(["uploads/a.jpg"], { sqlImpl: vi.fn(async () => { throw new Error("x"); }) })).toBeNull();
    expect(await pathsStillInUse(["uploads/a.jpg"], { sqlImpl: vi.fn(async () => [{ in_use: null }]) })).toBeNull();
    expect(await pathsStillInUse(["uploads/a.jpg"], { sqlImpl: vi.fn(async () => []) })).toBeNull();
  });
});

describe("eraseAccountMedia", () => {
  const plan = {
    refs: [
      { bucket: PUBLIC_BUCKET, path: "uploads/own-dog.jpg" },
      { bucket: PUBLIC_BUCKET, path: "uploads/post-on-shared-dog.jpg" }, // a surviving row still uses it
      { bucket: PRIVATE_BUCKET, path: "pets/1/vet.pdf" },
    ],
    petIds: [1],
  };

  it("erases only what no surviving row uses, adds the dog's private folder, and touches nothing else", async () => {
    const { fetchImpl, calls } = fakeStorage({ lists: { "pets/1/": ["vet.pdf", "left-behind.jpg"] } });
    const sqlImpl = refCheck(["uploads/post-on-shared-dog.jpg"]);
    const s = await eraseAccountMedia(plan, { fetchImpl, sqlImpl, env: ENV, sleep: noSleep });

    expect(calls.lists).toEqual(["pets/1/"]);
    // The reference check saw every candidate exactly once.
    expect([...sqlImpl.mock.calls[0][1]].sort()).toEqual(
      ["pets/1/left-behind.jpg", "pets/1/vet.pdf", "uploads/own-dog.jpg", "uploads/post-on-shared-dog.jpg"],
    );
    expect(calls.deletes).toEqual([
      { bucket: PUBLIC_BUCKET, prefixes: ["uploads/own-dog.jpg"] },
      { bucket: PRIVATE_BUCKET, prefixes: ["pets/1/vet.pdf", "pets/1/left-behind.jpg"] },
    ]);
    expect(s).toMatchObject({ candidates: 4, kept: 1, erased: 3, orphaned: [] });
  });

  it("before 0165 is applied: keeps every file and does not call the delete API", async () => {
    const { fetchImpl, calls } = fakeStorage({ lists: { "pets/1/": ["vet.pdf"] } });
    const sqlImpl = vi.fn(async () => {
      throw Object.assign(new Error("does not exist"), { code: "42883" });
    });
    const s = await eraseAccountMedia(plan, { fetchImpl, sqlImpl, env: ENV, sleep: noSleep });
    expect(calls.deletes).toEqual([]);
    expect(s.erased).toBe(0);
    expect(s.skipped).toBe("reference check unavailable");
  });

  it("retries a failing delete, then succeeds", async () => {
    const { fetchImpl, calls } = fakeStorage({ failDeletes: 2 });
    const s = await eraseAccountMedia(
      { refs: [{ bucket: PUBLIC_BUCKET, path: "uploads/a.jpg" }], petIds: [] },
      { fetchImpl, sqlImpl: refCheck([]), env: ENV, sleep: noSleep },
    );
    expect(calls.deletes).toEqual([{ bucket: PUBLIC_BUCKET, prefixes: ["uploads/a.jpg"] }]);
    expect(s.erased).toBe(1);
  });

  it("storage keeps failing: never throws, logs the leftover paths for clean-up", async () => {
    const { fetchImpl } = fakeStorage({ failDeletes: 99 });
    const s = await eraseAccountMedia(
      { refs: [{ bucket: PUBLIC_BUCKET, path: "uploads/a.jpg" }], petIds: [] },
      { fetchImpl, sqlImpl: refCheck([]), env: ENV, sleep: noSleep },
    );
    expect(s.erased).toBe(0);
    expect(s.orphaned).toEqual(["media/uploads/a.jpg"]);
    const logged = console.error.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("media/uploads/a.jpg");
    expect(logged).not.toMatch(/@|test-service-key/); // no email, no key
  });

  it("a 4xx (other than 429) is not retried", async () => {
    const { fetchImpl } = fakeStorage({ failDeletes: 99, deleteStatus: 400 });
    await eraseAccountMedia(
      { refs: [{ bucket: PUBLIC_BUCKET, path: "uploads/a.jpg" }], petIds: [] },
      { fetchImpl, sqlImpl: refCheck([]), env: ENV, sleep: noSleep },
    );
    expect(fetchImpl.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
  });

  it("deletes in batches of 100", async () => {
    const refs = Array.from({ length: 150 }, (_, i) => ({ bucket: PUBLIC_BUCKET, path: `uploads/f${i}.jpg` }));
    const { fetchImpl, calls } = fakeStorage();
    const s = await eraseAccountMedia({ refs, petIds: [] }, { fetchImpl, sqlImpl: refCheck([]), env: ENV, sleep: noSleep });
    expect(calls.deletes.map((d) => d.prefixes.length)).toEqual([100, 50]);
    expect(s.erased).toBe(150);
  });

  it("a dog folder that cannot be listed: the rest is still erased", async () => {
    const { fetchImpl: base, calls } = fakeStorage();
    const fetchImpl = vi.fn(async (url, init) => {
      if (String(url).includes("/object/list/")) throw new Error("network down");
      return base(url, init);
    });
    const s = await eraseAccountMedia(
      { refs: [{ bucket: PUBLIC_BUCKET, path: "uploads/a.jpg" }], petIds: [1] },
      { fetchImpl, sqlImpl: refCheck([]), env: ENV, sleep: noSleep },
    );
    expect(calls.deletes).toEqual([{ bucket: PUBLIC_BUCKET, prefixes: ["uploads/a.jpg"] }]);
    expect(s.erased).toBe(1);
  });

  it("no plan, or storage not configured: does nothing", async () => {
    const { fetchImpl, calls } = fakeStorage();
    expect((await eraseAccountMedia(null, { fetchImpl, env: ENV })).skipped).toBe("no plan");
    expect((await eraseAccountMedia(plan, { fetchImpl, env: {} })).skipped).toBe("storage not configured");
    expect(calls.deletes).toEqual([]);
  });
});
