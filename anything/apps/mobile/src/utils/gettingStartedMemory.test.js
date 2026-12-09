import {
  memoryKey,
  parseMemory,
  serializeMemory,
  mergeMemory,
  applyMemory,
} from "./gettingStartedMemory";
import { computeActivation } from "./gettingStarted";
import { isAccountKey } from "./accountStorage";

const fullPet = { name: "Mango", breed: "Beagle", gender: "male", weight: 12, birthday: "2022-01-01" };
const empty = { done: [], retired: false };

test("key is per user + pet and is account data (cleared on sign-out)", () => {
  expect(memoryKey("u1", 7)).not.toBe(memoryKey("u2", 7));
  expect(memoryKey("u1", 7)).not.toBe(memoryKey("u1", 8));
  expect(memoryKey("u1", null)).toBeNull();
  expect(isAccountKey(memoryKey("u1", 7))).toBe(true);
});

test("parse tolerates garbage and drops unknown keys", () => {
  expect(parseMemory(null)).toEqual(empty);
  expect(parseMemory("1")).toEqual(empty);
  expect(parseMemory("{bad")).toEqual(empty);
  expect(parseMemory(JSON.stringify({ done: ["meal", "nope"], retired: true }))).toEqual({
    done: ["meal"],
    retired: true,
  });
  const m = { done: ["profile", "post"], retired: false };
  expect(parseMemory(serializeMemory(m))).toEqual(m);
});

test("merge learns new done items, returns the same object when nothing changed", () => {
  const live = computeActivation({ pet: fullPet, hasMeal: true }).items;
  const m1 = mergeMemory(empty, live);
  expect(m1).toEqual({ done: ["profile", "meal"], retired: false });
  expect(mergeMemory(m1, live)).toBe(m1);
  // An item not (yet) loaded live does not un-remember it.
  expect(mergeMemory(m1, computeActivation({}).items)).toBe(m1);
});

test("merge retires once every item has been seen done", () => {
  const all = computeActivation({
    pet: fullPet, hasReminder: true, hasMeal: true, hasPost: true, notificationsGranted: true,
  }).items;
  expect(mergeMemory(empty, all).retired).toBe(true);
});

test("applyMemory ticks remembered items before the live reads land", () => {
  const live = computeActivation({}); // cold start: nothing loaded yet → 0/5
  const a = applyMemory(live, { done: ["profile", "reminder", "notifications"], retired: false });
  expect(a.completed).toBe(3);
  expect(a.percent).toBe(60);
  expect(a.isComplete).toBe(false);
  expect(a.items.find((i) => i.key === "meal").done).toBe(false);
  expect(applyMemory(live, null)).toEqual(live);
});
