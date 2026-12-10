// A cold start in airplane mode (a reminder tapped with no internet): the pets and routines last read on this phone
// are used, so the app opens on the dog and Health > Today can show and log its doses (TestFlight build 43).

import { __setSnapshotDepsForTests, saveSnapshot } from "./offlineSnapshot";
import { fetchPets } from "./launchQueries";
import { fetchRoutinesRaw } from "./routinesQuery";

let store;
beforeEach(() => {
  store = new Map();
  __setSnapshotDepsForTests({
    storage: {
      getItem: async (k) => (store.has(k) ? store.get(k) : null),
      setItem: async (k, v) => {
        store.set(k, v);
      },
    },
    currentUserId: () => "11",
  });
});
afterAll(() => __setSnapshotDepsForTests(null));

const offline = () => Promise.reject(Object.assign(new TypeError("Network request failed"), { name: "TypeError" }));
const flush = () => new Promise((r) => setTimeout(r, 0));

test("pets: online read is kept; offline returns it", async () => {
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ pets: [{ id: 6, name: "Mango" }] }) }));
  expect(await fetchPets()).toEqual([{ id: 6, name: "Mango" }]);
  await flush();
  global.fetch = jest.fn(offline);
  expect(await fetchPets()).toEqual([{ id: 6, name: "Mango" }]);
});

test("pets: a 401 is still a 401 even with pets stored", async () => {
  await saveSnapshot("pets", [{ id: 6 }]);
  global.fetch = jest.fn(async () => ({ ok: false, status: 401, headers: { get: () => null }, clone: () => ({ json: async () => ({}) }) }));
  await expect(fetchPets()).rejects.toMatchObject({ status: 401 });
});

test("routines: offline returns the last routines read for that dog", async () => {
  const body = { routines: [{ id: 47, pet_id: 6, routine_type: "medical_care" }] };
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => body }));
  await fetchRoutinesRaw(6);
  await flush();
  global.fetch = jest.fn(offline);
  expect(await fetchRoutinesRaw(6)).toEqual(body);
  await expect(fetchRoutinesRaw(7)).rejects.toThrow("Network request failed");
});
