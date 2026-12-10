// Offline snapshots (utils/offlineSnapshot.js): Today's reads keep their last good answer on the phone, per user, so a
// cold start with no internet still shows the dog, its reminders and what was already logged (TestFlight build 43).

import {
  __setSnapshotDepsForTests,
  saveSnapshot,
  readSnapshot,
  withSnapshot,
  SNAPSHOT_PREFIX,
  MAX_SNAPSHOT_CHARS,
} from "./offlineSnapshot";

let store;
let uid;
beforeEach(() => {
  store = new Map();
  uid = "11";
  __setSnapshotDepsForTests({
    storage: {
      getItem: jest.fn(async (k) => (store.has(k) ? store.get(k) : null)),
      setItem: jest.fn(async (k, v) => {
        store.set(k, v);
      }),
    },
    currentUserId: () => uid,
  });
});
afterAll(() => __setSnapshotDepsForTests(null));

const offline = () => Object.assign(new TypeError("Network request failed"), { name: "TypeError" });
const flush = () => new Promise((r) => setTimeout(r, 0));

test("a good answer is stored per user and given back when the network is gone", async () => {
  const routines = { routines: [{ id: 47, title: "Medical Care" }] };
  await expect(withSnapshot("routines.6", async () => routines)).resolves.toEqual(routines);
  await flush();
  expect([...store.keys()]).toEqual([`${SNAPSHOT_PREFIX}11.routines.6`]);

  await expect(withSnapshot("routines.6", async () => { throw offline(); })).resolves.toEqual(routines);
});

test("a server answer is never hidden by the snapshot (only a connection failure falls back)", async () => {
  await saveSnapshot("pets", [{ id: 6 }]);
  const serverError = Object.assign(new Error("Failed to fetch pets"), { status: 500 });
  await expect(withSnapshot("pets", async () => { throw serverError; })).rejects.toBe(serverError);
});

test("offline with nothing stored: the original error", async () => {
  const err = offline();
  await expect(withSnapshot("pets", async () => { throw err; })).rejects.toBe(err);
});

test("another account on the same phone never reads it; signed out stores nothing", async () => {
  await saveSnapshot("pets", [{ id: 6 }]);
  uid = "99";
  expect(await readSnapshot("pets")).toBeUndefined();
  uid = null;
  expect(await saveSnapshot("pets", [{ id: 1 }])).toBe(false);
  expect(await readSnapshot("pets")).toBeUndefined();
});

test("an oversized answer is not stored (Android AsyncStorage entry limit)", async () => {
  expect(await saveSnapshot("big", "x".repeat(MAX_SNAPSHOT_CHARS))).toBe(false);
  expect(store.size).toBe(0);
});

test("the keys are account data: removed on sign-out by clearAccountStorage", () => {
  const { isAccountKey } = require("./accountStorage");
  expect(isAccountKey(`${SNAPSHOT_PREFIX}11.pets`)).toBe(true);
});
