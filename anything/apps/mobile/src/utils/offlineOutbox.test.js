// Offline outbox (utils/offlineOutbox.js): health saves made with no connection are kept on the phone, survive a
// restart, are sent in order once online, and are never sent twice. TestFlight 2026-12-08 item 2.5.

import {
  __resetOutboxForTests,
  isQueueableWrite,
  isConnectionFailure,
  sendOrQueue,
  flushOutbox,
  pendingCount,
  OUTBOX_STORAGE_KEY,
  REPLAY_KEY_HEADER,
  MAX_ATTEMPTS,
  MAX_AGE_MS,
} from "./offlineOutbox";

function makeDeps(over = {}) {
  const store = new Map();
  let n = 0;
  let online = true;
  const deps = {
    storage: {
      getItem: jest.fn(async (k) => (store.has(k) ? store.get(k) : null)),
      setItem: jest.fn(async (k, v) => {
        store.set(k, v);
      }),
    },
    now: jest.fn(() => 1_000_000),
    newKey: () => `key-0000-${++n}`,
    currentUserId: jest.fn(() => "42"),
    isOnline: () => online,
    send: jest.fn(async () => ({ status: 201 })),
    onSynced: jest.fn(async () => {}),
    ...over,
  };
  return { deps, store, setOnline: (v) => (online = v) };
}

const POST = (body = { petId: 1, status: "given" }) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const networkError = () => Object.assign(new TypeError("Network request failed"), { name: "TypeError" });

beforeEach(() => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
});

describe("isQueueableWrite", () => {
  test("health saves with a JSON body are queueable", () => {
    expect(isQueueableWrite("/api/health/medical-care-logs", POST())).toBe(true);
    expect(isQueueableWrite("/api/health/food-logs", POST())).toBe(true);
    expect(isQueueableWrite("/api/health/reminder-dismissals", POST())).toBe(true);
    expect(isQueueableWrite("/api/health/medications", { ...POST(), method: "PATCH" })).toBe(true);
    expect(isQueueableWrite("/api/health/medications?id=3", { method: "DELETE" })).toBe(true);
    expect(isQueueableWrite("/api/pet-vaccinations", { ...POST(), method: "PATCH" })).toBe(true);
    expect(isQueueableWrite("/api/vet-record/notes", POST())).toBe(true);
  });
  test("reads, other routes and uploads are not", () => {
    expect(isQueueableWrite("/api/health/food-logs", { method: "GET" })).toBe(false);
    expect(isQueueableWrite("/api/health/food-logs", undefined)).toBe(false);
    expect(isQueueableWrite("/api/routines", POST())).toBe(false);
    expect(isQueueableWrite("/api/health/photo-checks", POST())).toBe(false);
    expect(isQueueableWrite("/api/payments/checkout", POST())).toBe(false);
    expect(isQueueableWrite("https://example.com/api/health/food-logs", POST())).toBe(false);
    const form = new FormData();
    expect(isQueueableWrite("/api/health/food-logs", { method: "POST", body: form })).toBe(false);
  });
});

describe("isConnectionFailure", () => {
  test("network errors and our own deadline count; a caller's cancel does not", () => {
    expect(isConnectionFailure(networkError(), {})).toBe(true);
    expect(isConnectionFailure(Object.assign(new Error("aborted"), { name: "AbortError" }), {})).toBe(true);
    const ctl = new AbortController();
    ctl.abort();
    expect(isConnectionFailure(Object.assign(new Error("aborted"), { name: "AbortError" }), { signal: ctl.signal })).toBe(false);
    expect(isConnectionFailure(new Error("Unexpected HTML response from API route"), {})).toBe(false);
  });
});

describe("sendOrQueue", () => {
  test("online: sends once, with a replay key, and returns the server's answer", async () => {
    const { deps } = makeDeps();
    __resetOutboxForTests(deps);
    const send = jest.fn(async () => ({ status: 201, ok: true }));
    const res = await sendOrQueue("/api/health/food-logs", POST(), send);
    expect(res.status).toBe(201);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1].headers[REPLAY_KEY_HEADER]).toBe("key-0000-1");
    expect(pendingCount()).toBe(0);
  });

  test("known offline: stores the save without sending and answers 202 queued", async () => {
    const { deps, store, setOnline } = makeDeps();
    __resetOutboxForTests(deps);
    setOnline(false);
    const send = jest.fn();
    const res = await sendOrQueue("/api/health/medical-care-logs", POST(), send);
    expect(send).not.toHaveBeenCalled();
    expect(res.status).toBe(202);
    expect(res.ok).toBe(true);
    expect(await res.json()).toEqual({ ok: true, queued: true, offline: true });
    expect(pendingCount()).toBe(1);
    const saved = JSON.parse(store.get(OUTBOX_STORAGE_KEY));
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      id: "key-0000-1",
      userId: "42",
      url: "/api/health/medical-care-logs",
      method: "POST",
      body: JSON.stringify({ petId: 1, status: "given" }),
    });
  });

  test("a connection failure mid-request is stored under the SAME key the first attempt carried", async () => {
    const { deps } = makeDeps();
    __resetOutboxForTests(deps);
    const send = jest.fn(async () => {
      throw networkError();
    });
    const res = await sendOrQueue("/api/health/food-logs", POST(), send);
    expect(res.status).toBe(202);
    const firstKey = send.mock.calls[0][1].headers[REPLAY_KEY_HEADER];

    await flushOutbox();
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect(deps.send.mock.calls[0][1].headers[REPLAY_KEY_HEADER]).toBe(firstKey);
  });

  test("other errors still reach the caller (nothing is stored)", async () => {
    const { deps } = makeDeps();
    __resetOutboxForTests(deps);
    const send = jest.fn(async () => {
      throw new Error("Unexpected HTML response from API route");
    });
    await expect(sendOrQueue("/api/health/food-logs", POST(), send)).rejects.toThrow("Unexpected HTML");
    expect(pendingCount()).toBe(0);
  });

  test("signed out: nothing is stored, the request goes as is", async () => {
    const { deps, setOnline } = makeDeps({ currentUserId: () => null });
    __resetOutboxForTests(deps);
    setOnline(false);
    const send = jest.fn(async () => {
      throw networkError();
    });
    await expect(sendOrQueue("/api/health/food-logs", POST(), send)).rejects.toThrow("Network");
  });
});

describe("flushOutbox", () => {
  async function queueTwo(deps, setOnline) {
    __resetOutboxForTests(deps);
    setOnline(false);
    await sendOrQueue("/api/health/food-logs", POST({ a: 1 }), jest.fn());
    await sendOrQueue("/api/health/pee-logs", POST({ b: 2 }), jest.fn());
    setOnline(true);
  }

  test("sends every waiting save in order, once, then refreshes the screens", async () => {
    const { deps, store, setOnline } = makeDeps();
    await queueTwo(deps, setOnline);

    const result = await flushOutbox();
    expect(result).toEqual({ sent: 2, dropped: 0, remaining: 0 });
    expect(deps.send.mock.calls.map((c) => c[0])).toEqual(["/api/health/food-logs", "/api/health/pee-logs"]);
    expect(deps.send.mock.calls[0][1]).toMatchObject({ method: "POST", body: JSON.stringify({ a: 1 }) });
    expect(deps.onSynced).toHaveBeenCalledTimes(1);
    expect(JSON.parse(store.get(OUTBOX_STORAGE_KEY))).toEqual([]);

    await flushOutbox();
    expect(deps.send).toHaveBeenCalledTimes(2); // never twice
  });

  test("two flushes at once share one pass (no double send)", async () => {
    const { deps, setOnline } = makeDeps();
    await queueTwo(deps, setOnline);
    await Promise.all([flushOutbox(), flushOutbox(), flushOutbox()]);
    expect(deps.send).toHaveBeenCalledTimes(2);
  });

  test("still offline: stops at the first failure and keeps the order", async () => {
    const { deps, setOnline } = makeDeps();
    await queueTwo(deps, setOnline);
    deps.send.mockImplementationOnce(async () => {
      throw networkError();
    });
    const r = await flushOutbox();
    expect(r).toMatchObject({ sent: 0, remaining: 2 });
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect(deps.onSynced).not.toHaveBeenCalled();
  });

  test("survives an app restart (read back from storage)", async () => {
    const { deps, store, setOnline } = makeDeps();
    await queueTwo(deps, setOnline);
    const persisted = store.get(OUTBOX_STORAGE_KEY);

    const fresh = makeDeps();
    fresh.store.set(OUTBOX_STORAGE_KEY, persisted);
    __resetOutboxForTests(fresh.deps);
    const r = await flushOutbox();
    expect(r.sent).toBe(2);
  });

  test("a server duplicate answer (200) counts as delivered", async () => {
    const { deps, setOnline } = makeDeps();
    await queueTwo(deps, setOnline);
    deps.send.mockResolvedValue({ status: 200 });
    expect((await flushOutbox()).remaining).toBe(0);
  });

  test("a refused save (4xx) is dropped; a 5xx is retried later, then given up after MAX_ATTEMPTS", async () => {
    const { deps, setOnline } = makeDeps();
    await queueTwo(deps, setOnline);
    deps.send.mockResolvedValueOnce({ status: 400 }).mockResolvedValue({ status: 503 });
    let r = await flushOutbox();
    expect(r).toMatchObject({ sent: 0, dropped: 1, remaining: 1 });
    for (let i = 1; i < MAX_ATTEMPTS; i++) r = await flushOutbox();
    expect(r.remaining).toBe(0);
  });

  test("only the signed-in user's saves are sent", async () => {
    const { deps, setOnline } = makeDeps();
    await queueTwo(deps, setOnline);
    deps.currentUserId.mockReturnValue("99");
    const r = await flushOutbox();
    expect(deps.send).not.toHaveBeenCalled();
    expect(r.remaining).toBe(2);
    expect(pendingCount()).toBe(0);
  });

  test("saves older than MAX_AGE_MS are dropped", async () => {
    const { deps, setOnline } = makeDeps();
    await queueTwo(deps, setOnline);
    deps.now.mockReturnValue(1_000_000 + MAX_AGE_MS + 1);
    const r = await flushOutbox();
    expect(r).toMatchObject({ sent: 0, dropped: 2, remaining: 0 });
  });
});
