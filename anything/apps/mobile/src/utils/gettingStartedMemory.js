// Remembered progress for the "Getting started" card, per user + pet.
//
// Every item is still DERIVED from real data (utils/gettingStarted), but those reads land one by one
// after a cold start, so the card used to open at 0% and tick itself off item by item on every launch.
// Once an item has been seen done for a pet it is remembered here, so the card opens with it already
// ticked; once all items have been seen done the card is retired for that pet for good.
//
// Account data: the key is not on the keep-list, so it is removed on sign-out by
// clearAccountStorage (utils/accountStorage). The user id in the key also keeps two accounts on one
// device apart.
import { ACTIVATION_ITEMS } from "@/utils/gettingStarted";

const PREFIX = "pawpi.gettingStartedProgress.v1";

export function memoryKey(userId, petId) {
  if (petId == null) return null;
  return `${PREFIX}.${userId ?? "anon"}.${petId}`;
}

// Parse a stored value; anything unreadable is "nothing remembered".
export function parseMemory(raw) {
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object" || !Array.isArray(v.done)) return { done: [], retired: false };
    const done = v.done.filter((k) => ACTIVATION_ITEMS.includes(k));
    return { done, retired: v.retired === true };
  } catch {
    return { done: [], retired: false };
  }
}

export function serializeMemory(memory) {
  return JSON.stringify({ done: memory.done, retired: !!memory.retired });
}

// Union of the remembered done keys and the live derived ones. Returns the SAME object when nothing
// new was learned, so callers can skip a write.
export function mergeMemory(memory, liveItems) {
  const done = new Set(memory.done);
  for (const item of liveItems ?? []) if (item.done) done.add(item.key);
  const allDone = ACTIVATION_ITEMS.every((k) => done.has(k));
  if (done.size === memory.done.length && memory.retired === allDone) return memory;
  return { done: ACTIVATION_ITEMS.filter((k) => done.has(k)), retired: memory.retired || allDone };
}

// Apply remembered progress to a live activation object (same shape as computeActivation's).
export function applyMemory(activation, memory) {
  const remembered = new Set(memory?.done ?? []);
  const items = activation.items.map((i) => ({ key: i.key, done: i.done || remembered.has(i.key) }));
  const total = items.length;
  const completed = items.filter((i) => i.done).length;
  const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
  return { items, completed, total, percent, isComplete: completed === total };
}
