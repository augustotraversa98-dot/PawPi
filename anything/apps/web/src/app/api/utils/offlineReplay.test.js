import { describe, it, expect, vi, beforeEach } from "vitest";

// Unit contract of the offline-save replay guard (utils/offlineReplay.js): a save the app queued offline and replays
// runs at most once, a failed save can be replayed, and anything unusual fails OPEN (the request runs as before).

const sqlCalls = [];
let nextResult = [];
let nextError = null;
vi.mock("@/app/api/utils/sql", () => ({
  default: vi.fn(async (strings, ...values) => {
    sqlCalls.push({ text: strings.join("?"), values });
    if (nextError) {
      const e = nextError;
      nextError = null;
      throw e;
    }
    return nextResult;
  }),
  getActiveTx: () => null,
  runWithTx: (tx, fn) => fn(),
}));

import { readReplayKey, runWithReplayGuard, REPLAY_KEY_HEADER } from "./offlineReplay";

const REPLAY_ID = "replay-test-0000-0001";
const req = (method, key = REPLAY_ID) =>
  new Request("https://x.test/api/health/medical-care-logs", {
    method,
    headers: key ? { [REPLAY_KEY_HEADER]: key } : {},
    body: method === "GET" ? undefined : "{}",
  });

beforeEach(() => {
  sqlCalls.length = 0;
  nextResult = [];
  nextError = null;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("readReplayKey", () => {
  it("reads a valid key on writes only", () => {
    expect(readReplayKey(req("POST"))).toBe(REPLAY_ID);
    expect(readReplayKey(req("PATCH"))).toBe(REPLAY_ID);
    expect(readReplayKey(req("DELETE"))).toBe(REPLAY_ID);
    expect(readReplayKey(req("GET"))).toBeNull();
  });
  it("ignores an absent or invalid key", () => {
    expect(readReplayKey(req("POST", null))).toBeNull();
    expect(readReplayKey(req("POST", "bad key!"))).toBeNull();
  });
});

describe("runWithReplayGuard", () => {
  it("no key: runs the handler and touches no table", async () => {
    const handler = vi.fn(async () => Response.json({ ok: true }, { status: 201 }));
    const res = await runWithReplayGuard(req("POST", null), handler);
    expect(res.status).toBe(201);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(sqlCalls).toHaveLength(0);
  });

  it("first delivery: claims the key for the caller, then runs the handler", async () => {
    nextResult = [{ me: 7, inserted: 1 }];
    const handler = vi.fn(async () => Response.json({ ok: true }, { status: 201 }));
    const res = await runWithReplayGuard(req("POST"), handler, { random: () => 1 });
    expect(res.status).toBe(201);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(sqlCalls).toHaveLength(1);
    expect(sqlCalls[0].text).toMatch(/INSERT INTO request_idempotency_keys/);
    expect(sqlCalls[0].text).toMatch(/current_app_user_id\(\)/);
    expect(sqlCalls[0].values).toEqual(["offline_replay", REPLAY_ID]);
  });

  it("repeat delivery of a saved request: answers 200 duplicate and does NOT run the handler", async () => {
    nextResult = [{ me: 7, inserted: 0 }];
    const handler = vi.fn();
    const res = await runWithReplayGuard(req("POST"), handler);
    expect(handler).not.toHaveBeenCalled();
    expect(res.status).toBe(200);
    expect(res.headers.get("x-pawpi-replay")).toBe("duplicate");
    expect(await res.json()).toEqual({ ok: true, duplicate: true });
  });

  it("a failed save releases the claim so a later replay can run", async () => {
    nextResult = [{ me: 7, inserted: 1 }];
    const handler = vi.fn(async () => Response.json({ error: "nope" }, { status: 500 }));
    const res = await runWithReplayGuard(req("POST"), handler);
    expect(res.status).toBe(500);
    expect(sqlCalls).toHaveLength(2);
    expect(sqlCalls[1].text).toMatch(/DELETE FROM request_idempotency_keys/);
    expect(sqlCalls[1].values).toEqual(["offline_replay", REPLAY_ID]);
  });

  it("no identity in scope: runs the handler without dedupe", async () => {
    nextResult = [{ me: null, inserted: 0 }];
    const handler = vi.fn(async () => Response.json({ ok: true }, { status: 401 }));
    const res = await runWithReplayGuard(req("POST"), handler);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(401);
    expect(sqlCalls).toHaveLength(1); // nothing to release
  });

  it("table not deployed (42P01): fails open", async () => {
    nextError = Object.assign(new Error("relation does not exist"), { code: "42P01" });
    const handler = vi.fn(async () => Response.json({ ok: true }, { status: 201 }));
    const res = await runWithReplayGuard(req("POST"), handler);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(201);
  });

  it("sweeps this caller's old keys now and then after a successful save", async () => {
    nextResult = [{ me: 7, inserted: 1 }];
    await runWithReplayGuard(req("POST"), async () => Response.json({}, { status: 200 }), { random: () => 0 });
    expect(sqlCalls).toHaveLength(2);
    expect(sqlCalls[1].text).toMatch(/created_at < now\(\)/);
  });
});
