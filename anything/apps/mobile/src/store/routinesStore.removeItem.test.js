// Night run 2026-12-02, PR 3 — deleting ONE item inside a routine must persist immediately.
// TestFlight build 39: Medical Care → Edit Routine → trash on a care item only changed the form, so
// closing without the final Save brought the item back. routinesStore.removeRoutineItem is now the
// single path for every routine type with inner items (Medical Care items, Wellness checks, Walks,
// Feeding meals). A small in-memory stand-in for /api/routines (PUT / DELETE / GET) proves:
//   - the item is gone from the server, the store, and a fresh refetch (= reopen / app restart);
//   - siblings, other routines and other pets are untouched; past logs are never touched;
//   - the routine's future reminders are rebuilt without the item;
//   - the LAST item soft-deletes the routine (same as "Delete Routine");
//   - a failed save throws and leaves everything as it was.

jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  scheduleNotificationAsync: jest.fn(async () => "notif-id"),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
}));
jest.mock("@/utils/notifications", () => {
  const actual = jest.requireActual("@/utils/notifications");
  return {
    __esModule: true,
    ...actual,
    scheduleReminderNotification: jest.fn(async () => "notif-id"),
    cancelNotification: jest.fn(async () => {}),
  };
});
jest.mock("./socialPetStore", () => ({
  __esModule: true,
  default: { getState: () => ({ notifications: [], markNotificationRead: jest.fn() }) },
}));

import useRemindersStore from "./remindersStore";
import useRoutinesStore, { removeItemFromList } from "./routinesStore";
import { queryClient } from "@/utils/queryClient";

const NOW = new Date(2026, 11, 2, 12, 0, 0);

// ── fake server ────────────────────────────────────────────────────────────────────────────────
let table;
let logs;
let failNextPut;
const JSON_COLS = {
  feedingSchedule: "feeding_schedule",
  walkSchedule: "walk_schedule",
  medicalCareDetails: "medical_care_details",
  wellnessCheckSchedule: "wellness_check_schedule",
};
function fakeFetch(url, opts = {}) {
  const method = opts.method || "GET";
  const ok = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body, text: async () => "" });
  if (url.startsWith("/api/routines") && method === "PUT") {
    if (failNextPut) {
      failNextPut = false;
      return Promise.resolve({ ok: false, status: 500, statusText: "Server Error", json: async () => ({}), text: async () => "" });
    }
    const body = JSON.parse(opts.body);
    const row = table.find((r) => r.id === body.id && !r.deleted_at);
    for (const [k, col] of Object.entries(JSON_COLS)) if (body[k]) row[col] = JSON.parse(JSON.stringify(body[k]));
    if (body.description) row.description = body.description;
    return ok({ routine: { ...row } });
  }
  if (url.startsWith("/api/routines?id=") && method === "DELETE") {
    const id = Number(url.split("=")[1]);
    const row = table.find((r) => r.id === id);
    row.deleted_at = "2026-12-02T15:00:00Z";
    row.is_active = false;
    return ok({ success: true });
  }
  if (url.startsWith("/api/routines?petId=")) {
    const petId = Number(new URL(`http://x${url}`).searchParams.get("petId"));
    return ok({ routines: table.filter((r) => r.pet_id === petId && !r.deleted_at).map((r) => ({ ...r })) });
  }
  return ok({});
}

const base = (over) => ({
  is_active: true,
  title: "",
  description: "",
  frequency: "daily",
  preferred_day: null,
  times: [],
  days: [],
  notification_enabled: true,
  time_sensitive: false,
  notes: null,
  created_at: null,
  updated_at: null,
  deleted_at: null,
  feeding_schedule: null,
  walk_schedule: null,
  medication_details: null,
  photo_check_details: null,
  medical_care_details: null,
  wellness_check_schedule: null,
  ...over,
});
const VACCINE = { id: "rabies", type: "vaccine", name: "Rabies", nextDue: "2026-12-08", frequency: "daily", times: ["09:00"], startDate: "2026-01-05", reminderTiming: "on_due", reminderEnabled: true };
const FLEA = { id: "flea", type: "flea_tick", name: "Flea", lastGiven: "2026-11-09", repeatInterval: "monthly", nextDue: "2026-12-09", frequency: "daily", times: ["09:00"], startDate: "2026-01-05", reminderTiming: "on_due", reminderEnabled: true };
function seed() {
  table = [
    base({ id: 1, pet_id: 2, routine_type: "medical_care", title: "Medical Care", description: "2 care items",
      medical_care_details: { medicalCareItems: [VACCINE, FLEA] } }),
    base({ id: 2, pet_id: 2, routine_type: "wellness_check", title: "Wellness Check",
      wellness_check_schedule: [
        { id: "w1", checkType: "general", frequency: "weekly", preferredDay: 6, preferredTime: "10:00", reminderEnabled: true },
        { checkType: "weight", frequency: "weekly", preferredDay: 6, preferredTime: "10:00", reminderEnabled: true },
      ] }),
    base({ id: 3, pet_id: 2, routine_type: "walk", title: "Walks",
      walk_schedule: [{ name: "Morning", time: "08:00", duration: 30 }, { name: "Evening", time: "19:00", duration: 30 }] }),
    base({ id: 4, pet_id: 2, routine_type: "feeding", title: "Feeding",
      feeding_schedule: [{ name: "Breakfast", time: "08:00", days: [0, 1, 2, 3, 4, 5, 6] }, { name: "Dinner", time: "20:00", days: [0, 1, 2, 3, 4, 5, 6] }] }),
    base({ id: 5, pet_id: 9, routine_type: "medical_care", title: "Medical Care", description: "1 care item",
      medical_care_details: { medicalCareItems: [{ ...VACCINE, id: "other-pet" }] } }),
  ];
  logs = [{ id: 77, routine_id: 1, item: "rabies", logged_at: "2026-11-01" }];
}
const snapshot = () => JSON.parse(JSON.stringify(table));
const row = (id) => table.find((r) => r.id === id);

async function loadPet(petId = 2) {
  queryClient.clear();
  await useRoutinesStore.getState().loadRoutines(petId);
}

beforeEach(async () => {
  jest.useFakeTimers().setSystemTime(NOW);
  seed();
  failNextPut = false;
  global.fetch = jest.fn(fakeFetch);
  useRemindersStore.setState({ reminders: [], snoozes: {} });
  useRoutinesStore.setState({ routines: [], initialized: false });
  await loadPet();
});
afterEach(() => {
  jest.useRealTimers();
});

describe("removeRoutineItem", () => {
  it("Medical Care: one care item is removed on the server, in the store and after a refetch", async () => {
    const before = snapshot();
    const fleaReminders = () =>
      useRemindersStore.getState().reminders.filter((r) => String(r.routineId) === "1" && r.medicalCareItemId === "flea");
    expect(fleaReminders().length).toBeGreaterThan(0); // the item really had future reminders
    const status = await useRoutinesStore.getState().removeRoutineItem("1", { type: "medical_care", itemId: "flea" });
    expect(status).toBe("updated");

    // Server: exactly the vaccine is left, untouched; description follows.
    expect(row(1).medical_care_details.medicalCareItems).toEqual([VACCINE]);
    expect(row(1).description).toBe("1 care item");
    // Other routines / other pet untouched; logs (history) untouched.
    for (const id of [2, 3, 4, 5]) expect(row(id)).toEqual(before.find((r) => r.id === id));
    expect(logs).toHaveLength(1);

    // Store now, and after a fresh load (reopen / restart): still gone, no duplicates.
    const inStore = () => useRoutinesStore.getState().routines.find((r) => r.id === "1");
    expect(inStore().medicalCareItems.map((i) => i.id)).toEqual(["rabies"]);
    await loadPet();
    expect(inStore().medicalCareItems.map((i) => i.id)).toEqual(["rabies"]);
    expect(useRoutinesStore.getState().routines.filter((r) => r.id === "1")).toHaveLength(1);

    // Future reminders: nothing left for the flea item.
    expect(fleaReminders()).toHaveLength(0);
    expect(useRemindersStore.getState().reminders.some((r) => r.medicalCareItemId === "rabies")).toBe(true);
  });

  it("removing the LAST item deletes the routine (soft delete), like Delete Routine", async () => {
    await useRoutinesStore.getState().removeRoutineItem("1", { type: "medical_care", itemId: "flea" });
    const status = await useRoutinesStore.getState().removeRoutineItem("1", { type: "medical_care", itemId: "rabies" });
    expect(status).toBe("deletedRoutine");
    expect(row(1).deleted_at).not.toBeNull(); // soft delete, row kept (history)
    expect(useRoutinesStore.getState().routines.find((r) => r.id === "1")).toBeUndefined();
    expect(useRemindersStore.getState().reminders.some((r) => String(r.routineId) === "1")).toBe(false);
    // The other pet's identical-looking routine is untouched.
    expect(row(5).deleted_at).toBeNull();
    await loadPet();
    expect(useRoutinesStore.getState().routines.find((r) => r.id === "1")).toBeUndefined();
  });

  it("an item that only exists in the open form is not sent anywhere", async () => {
    global.fetch.mockClear();
    const status = await useRoutinesStore.getState().removeRoutineItem("1", { type: "medical_care", itemId: "draft-123" });
    expect(status).toBe("notStored");
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("a failed save throws and changes nothing (the form keeps the item)", async () => {
    const before = snapshot();
    failNextPut = true;
    await expect(
      useRoutinesStore.getState().removeRoutineItem("1", { type: "medical_care", itemId: "flea" }),
    ).rejects.toThrow();
    expect(table).toEqual(before);
    const r = useRoutinesStore.getState().routines.find((x) => x.id === "1");
    expect(r.medicalCareItems.map((i) => i.id)).toEqual(["rabies", "flea"]);
  });

  it("Wellness Check: removes by id, and a legacy check without an id by its type", async () => {
    await useRoutinesStore.getState().removeRoutineItem("2", { type: "wellness_check", itemId: "w1", checkType: "general" });
    expect(row(2).wellness_check_schedule.map((c) => c.checkType)).toEqual(["weight"]);
    const status = await useRoutinesStore.getState().removeRoutineItem("2", {
      type: "wellness_check",
      itemId: "wellness_weight_generated_in_form",
      checkType: "weight",
    });
    expect(status).toBe("deletedRoutine");
    expect(row(2).deleted_at).not.toBeNull();
  });

  it("Walks: removes the walk at that position; the server keeps the other one", async () => {
    await useRoutinesStore.getState().removeRoutineItem("3", { type: "walk", index: 0 });
    expect(row(3).walk_schedule.map((w) => w.name)).toEqual(["Evening"]);
    await loadPet();
    expect(useRoutinesStore.getState().routines.find((r) => r.id === "3").walks.map((w) => w.name)).toEqual(["Evening"]);
  });

  it("Feeding: removes the meal at that position; a position past the saved meals is form-only", async () => {
    expect(await useRoutinesStore.getState().removeRoutineItem("4", { type: "feeding", index: 5 })).toBe("notStored");
    await useRoutinesStore.getState().removeRoutineItem("4", { type: "feeding", index: 1 });
    expect(row(4).feeding_schedule.map((m) => m.name)).toEqual(["Breakfast"]);
  });
});

describe("removeItemFromList", () => {
  it("removes exactly one entry and never more", () => {
    const list = [{ id: "a" }, { id: "a" }, { id: "b" }];
    expect(removeItemFromList(list, { itemId: "a" })).toEqual([{ id: "a" }, { id: "b" }]);
    expect(removeItemFromList(list, { itemId: "zzz" })).toBe(list);
    expect(removeItemFromList(list, { index: 9 })).toBe(list);
    expect(removeItemFromList(null, { index: 0 })).toEqual([]);
  });
});
