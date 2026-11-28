// Quick add (Smart Entry) → saved routine → reminders, in America/Argentina/Buenos_Aires, through the real path: review
// drafts → saveDrafts → routinesStore.addRoutine → the server's row shape → reminderGenerator. Only the network and the
// phone's notifications are faked.
//
// One-time reminders: today the server marks them unsupported (web utils/smartEntry/normalize.js) and the review screen
// offers no "once" repeat, so Quick add cannot create one yet. The "once" cases below hold the save path and the
// generator to the day shown, for when it is offered.

jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, key) => (key === "then" ? undefined : () => null) }));

jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  scheduleNotificationAsync: jest.fn(async () => "notif-id"),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
}));

jest.mock("@/utils/notifications", () => ({
  __esModule: true,
  ...jest.requireActual("@/utils/notifications"),
  scheduleReminderNotification: jest.fn(async () => "notif-id"),
  cancelNotification: jest.fn(async () => {}),
}));

jest.mock("@/store/socialPetStore", () => ({
  __esModule: true,
  default: { getState: () => ({ notifications: [], markNotificationRead: jest.fn() }) },
}));

import { saveDrafts } from "./save";
import { toDrafts, itemsToSave } from "./review";
import useRoutinesStore from "@/store/routinesStore";
import { generateRemindersFromRoutine, generateOverdueInstances } from "@/utils/reminderGenerator";

const TODAY = "2026-11-28";
// 22:30 in Buenos Aires is already the next day in UTC.
const EVENING = new Date(2026, 10, 28, 22, 30, 0);
const EARLY = new Date(2026, 10, 28, 8, 0, 0);

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
  jest.setSystemTime(EVENING);
  // POST /api/routines answers with the stored row; the care items are kept as sent (jsonb).
  global.fetch = jest.fn(async (url, options) => {
    const sent = JSON.parse(options?.body || "{}");
    const routine = {
      id: 5,
      pet_id: sent.petId,
      routine_type: sent.type,
      is_active: sent.isActive,
      title: sent.title,
      description: sent.description,
      medical_care_details: sent.medicalCareDetails,
      notification_enabled: sent.notificationEnabled,
      time_sensitive: sent.timeSensitive,
      created_at: new Date().toISOString(),
    };
    return { ok: true, json: async () => ({ routine }) };
  });
});

afterEach(() => jest.useRealTimers());

/** What tapping "Save" on the review screen does with one proposed reminder. Returns the routine the app now holds. */
async function saveFromQuickAdd(fields) {
  const drafts = toDrafts(
    [{ id: "r1", type: "reminder", fields: { title: "Rabies", ...fields }, source_quote: "q", confidence: "high" }],
    TODAY,
  );
  const toSave = itemsToSave(drafts, new Set());
  expect(toSave).toHaveLength(1);
  let routine;
  const result = await saveDrafts(toSave, {
    petId: 7,
    today: TODAY,
    t: (key) => key,
    drafts,
    addRoutine: async (r) => {
      routine = await useRoutinesStore.getState().addRoutine(r);
    },
  });
  expect(result.failed).toEqual([]);
  return routine;
}

const local = (r) => {
  const d = new Date(r.scheduledAt);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()];
};
const upcoming = (routine, days = 365) => generateRemindersFromRoutine(routine, days).map(local);

it("runs in the Argentina timezone", () => {
  expect(new Date(2026, 11, 4).getTimezoneOffset()).toBe(180);
});

describe("a yearly vaccine reminder from Quick add", () => {
  const yearly = (next_due) => saveFromQuickAdd({ care_type: "vaccine", repeat: "yearly", next_due });

  it("rings once in the year, a week before its date, then shows as one missed item", async () => {
    const routine = await yearly("2027-03-15");

    expect(upcoming(routine)).toEqual([[2027, 3, 8, 9]]);
    expect(generateOverdueInstances(routine)).toEqual([]);

    jest.setSystemTime(new Date(2027, 2, 20, 12, 0, 0));
    expect(upcoming(routine, 30)).toEqual([]);
    expect(generateOverdueInstances(routine).map(local)).toEqual([[2027, 3, 8, 9]]);
  });

  it.each([
    ["a week ahead is still to come", "2026-12-06", "1w", [2026, 11, 29, 9]],
    ["a week ahead was today, after 9:00: on the day", "2026-12-05", "on_due", [2026, 12, 5, 9]],
    ["due in three days: on the day", "2026-12-01", "on_due", [2026, 12, 1, 9]],
    ["due tomorrow: tomorrow, not today", "2026-11-29", "on_due", [2026, 11, 29, 9]],
  ])("%s", async (_case, nextDue, timing, ringsOn) => {
    const routine = await yearly(nextDue);

    expect(routine.medicalCareItems[0].reminderTiming).toBe(timing);
    expect(upcoming(routine, 300)).toEqual([ringsOn]);
  });
});

describe.each(["other", "vaccine", "flea_tick", "deworming", "heartworm"])("a one-time %s reminder", (care_type) => {
  const once = (next_due) => saveFromQuickAdd({ care_type, repeat: "once", next_due });

  it("rings one time, on the day shown and not the day before", async () => {
    const routine = await once("2026-12-04");

    expect(upcoming(routine)).toEqual([[2026, 12, 4, 9]]);

    // The evening before: nothing is overdue yet.
    jest.setSystemTime(new Date(2026, 11, 3, 22, 30, 0));
    expect(generateOverdueInstances(routine)).toEqual([]);
    expect(upcoming(routine)).toEqual([[2026, 12, 4, 9]]);

    jest.setSystemTime(new Date(2026, 11, 5, 12, 0, 0));
    expect(upcoming(routine)).toEqual([]);
    expect(generateOverdueInstances(routine).map(local)).toEqual([[2026, 12, 4, 9]]);
  });

  it("saved before 9:00 for today, rings today", async () => {
    jest.setSystemTime(EARLY);
    const routine = await once(TODAY);

    expect(upcoming(routine)).toEqual([[2026, 11, 28, 9]]);
    expect(generateOverdueInstances(routine)).toEqual([]);
  });
});
