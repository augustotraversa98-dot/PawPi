// Offline dose marked "given" (TestFlight build 43, Mango's Ibuprofeno): the save waits on the phone, Health > Today
// must count it as done meanwhile, and it must be sent as soon as the phone can reach the server again (after a
// sign-in, after any answered request, a few seconds after a failed attempt), not only on the 60 s tick.

import {
  __resetOutboxForTests,
  sendOrQueue,
  flushOutbox,
  kickOutbox,
  pendingCount,
  pendingMedicalLogs,
  QUICK_RETRY_MS,
} from "./offlineOutbox";

function makeDeps(over = {}) {
  const store = new Map();
  let n = 0;
  let online = false;
  let uid = "11";
  const deps = {
    storage: {
      getItem: jest.fn(async (k) => (store.has(k) ? store.get(k) : null)),
      setItem: jest.fn(async (k, v) => {
        store.set(k, v);
      }),
    },
    now: jest.fn(() => Date.parse("2026-12-10T04:12:30Z")),
    newKey: () => `key-0000-${++n}`,
    currentUserId: jest.fn(() => uid),
    isOnline: () => online,
    send: jest.fn(async () => ({ status: 201 })),
    onSynced: jest.fn(async () => {}),
    ...over,
  };
  return {
    deps,
    setOnline: (v) => (online = v),
    setUser: (v) => (uid = v),
  };
}

const DOSE = {
  petId: 6,
  routineId: "47",
  medicalCareItemId: "mc_1796770175044_4l5649",
  careType: "medication",
  name: "Ibuprofeno",
  dose: null,
  givenAt: "2026-12-10T04:12:00.000Z",
  status: "given",
  notes: null,
  reactionOrIssue: null,
};
const NOTE = { ...DOSE, status: "follow_up", notes: "Lo tomó bien", reactionOrIssue: { reaction: "no", followUp: true } };

const post = (url, body) =>
  [url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }];

beforeEach(() => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  __resetOutboxForTests();
});

test("a dose and its note marked offline are listed as pending server-shaped logs", async () => {
  const { deps } = makeDeps();
  __resetOutboxForTests(deps);
  const send = jest.fn();
  const r1 = await sendOrQueue(...post("/api/health/medical-care-logs", DOSE), send);
  const r2 = await sendOrQueue(...post("/api/health/medical-care-logs", NOTE), send);
  // A meal saved offline is not a dose.
  await sendOrQueue(...post("/api/health/food-logs", { petId: 6 }), send);
  expect(r1.status).toBe(202);
  expect(r2.status).toBe(202);
  expect(send).not.toHaveBeenCalled();

  const rows = pendingMedicalLogs();
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    id: null,
    pending: true,
    pet_id: 6,
    routine_id: "47",
    medical_care_item_id: "mc_1796770175044_4l5649",
    given_at: "2026-12-10T04:12:00.000Z",
    status: "given",
    name: "Ibuprofeno",
  });
  expect(rows[1]).toMatchObject({ status: "follow_up", notes: "Lo tomó bien", reaction_or_issue: { reaction: "no", followUp: true } });
});

test("another signed-in account sees none of them", async () => {
  const { deps, setUser } = makeDeps();
  __resetOutboxForTests(deps);
  await sendOrQueue(...post("/api/health/medical-care-logs", DOSE), jest.fn());
  setUser("99");
  expect(pendingMedicalLogs()).toEqual([]);
  setUser(null);
  expect(pendingMedicalLogs()).toEqual([]);
});

test("signed out while offline: nothing is sent; signing back in sends the dose at once (kickOutbox)", async () => {
  const { deps, setOnline, setUser } = makeDeps();
  __resetOutboxForTests(deps);
  await sendOrQueue(...post("/api/health/medical-care-logs", DOSE), jest.fn());

  setUser(null);
  setOnline(true);
  await flushOutbox(); // the reconnect flush while signed out
  expect(deps.send).not.toHaveBeenCalled();
  expect(pendingCount()).toBe(0); // nobody signed in
  kickOutbox(); // no one signed in: still nothing
  expect(deps.send).not.toHaveBeenCalled();

  setUser("11");
  expect(pendingCount()).toBe(1);
  kickOutbox();
  await flushOutbox(); // joins the kicked flush
  expect(deps.send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(deps.send.mock.calls[0][1].body)).toMatchObject({ givenAt: DOSE.givenAt, status: "given" });
  expect(pendingCount()).toBe(0);
  expect(pendingMedicalLogs()).toEqual([]);
});

test("kickOutbox does nothing when nothing is waiting", async () => {
  const { deps } = makeDeps();
  __resetOutboxForTests(deps);
  kickOutbox();
  await flushOutbox();
  expect(deps.send).not.toHaveBeenCalled();
});

test("a flush that still finds no connection tries again within seconds", async () => {
  jest.useFakeTimers();
  let fail = true;
  const { deps } = makeDeps({
    send: jest.fn(async () => {
      if (fail) throw Object.assign(new TypeError("Network request failed"), { name: "TypeError" });
      return { status: 201 };
    }),
  });
  __resetOutboxForTests(deps);
  await sendOrQueue(...post("/api/health/medical-care-logs", DOSE), jest.fn());

  await flushOutbox(); // network flipped "online" but requests do not go through yet
  expect(deps.send).toHaveBeenCalledTimes(1);
  expect(pendingCount()).toBe(1);

  fail = false;
  await jest.advanceTimersByTimeAsync(QUICK_RETRY_MS[0]);
  expect(deps.send).toHaveBeenCalledTimes(2);
  expect(pendingCount()).toBe(0);
});

describe("one dose tapped several times offline is kept once (TestFlight build 43: stored 3 times)", () => {
  test("the same 'given' twice -> one save, same replay key; a different status or a note stays separate", async () => {
    const { deps, setOnline } = makeDeps();
    __resetOutboxForTests(deps);
    const send = jest.fn();
    const a = await sendOrQueue(...post("/api/health/medical-care-logs", DOSE), send);
    const b = await sendOrQueue(...post("/api/health/medical-care-logs", DOSE), send);
    expect(a.headers.get("x-pawpi-replay-key")).toBe(b.headers.get("x-pawpi-replay-key"));
    expect(pendingCount()).toBe(1);

    // Same dose, reported with an issue: a different record, kept.
    await sendOrQueue(...post("/api/health/medical-care-logs", { ...DOSE, status: "issue_reported", notes: "Sin wifi" }), send);
    // The issue again with a corrected note: replaces the previous one (newest wins).
    await sendOrQueue(...post("/api/health/medical-care-logs", { ...DOSE, status: "issue_reported", notes: "Sin wifi, todo ok" }), send);
    // Two follow-up notes are two notes.
    await sendOrQueue(...post("/api/health/medical-care-logs", NOTE), send);
    await sendOrQueue(...post("/api/health/medical-care-logs", { ...NOTE, notes: "Durmió bien" }), send);
    expect(pendingCount()).toBe(4);
    expect(pendingMedicalLogs().map((r) => r.status)).toEqual(["given", "issue_reported", "follow_up", "follow_up"]);
    expect(pendingMedicalLogs()[1].notes).toBe("Sin wifi, todo ok");

    setOnline(true);
    await flushOutbox();
    expect(deps.send).toHaveBeenCalledTimes(4);
  });

  test("another dose time of the same med is not merged", async () => {
    const { deps } = makeDeps();
    __resetOutboxForTests(deps);
    await sendOrQueue(...post("/api/health/medical-care-logs", DOSE), jest.fn());
    await sendOrQueue(...post("/api/health/medical-care-logs", { ...DOSE, givenAt: "2026-12-10T16:12:00.000Z" }), jest.fn());
    expect(pendingCount()).toBe(2);
  });

  test("an identical repeated save on another route is kept once too", async () => {
    const { deps } = makeDeps();
    __resetOutboxForTests(deps);
    const meal = { petId: 6, mealType: "breakfast", appetite: "normal" };
    await sendOrQueue(...post("/api/health/food-logs", meal), jest.fn());
    await sendOrQueue(...post("/api/health/food-logs", meal), jest.fn());
    expect(pendingCount()).toBe(1);
  });
});
