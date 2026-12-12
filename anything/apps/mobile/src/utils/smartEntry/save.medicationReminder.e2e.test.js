// Quick add, end to end, for a medicine said with a frequency (Tats, 2026-12-12: "el veterinario le recetó un antibiótico,
// cada 12 horas" was saved with no reminder at all). From the server's proposal to the phone's scheduled alarms:
//   proposal → review drafts (the dose reminder is there and ticked) → save (medication record + Medical Care routine,
//   through the real routines store) → the routine's reminders → local notifications at 08:00 and 20:00 every day.

jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  scheduleNotificationAsync: jest.fn(async () => "notif-id"),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
}));

jest.mock("@/utils/notifications", () => {
  const actual = jest.requireActual("@/utils/notifications");
  return {
    __esModule: true,
    ...actual,
    scheduleReminderNotification: jest.fn(async () => "notif"),
    cancelNotification: jest.fn(async () => {}),
    getScheduledNotifications: jest.fn(async () => []),
  };
});

jest.mock("@/store/socialPetStore", () => ({
  __esModule: true,
  default: { getState: () => ({ notifications: [], markNotificationRead: jest.fn() }) },
}));

jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, key) => (key === "then" ? undefined : () => null) }));

import useRemindersStore from "@/store/remindersStore";
import useRoutinesStore from "@/store/routinesStore";
import { scheduleReminderNotification } from "@/utils/notifications";
import { itemsToSave, toDrafts } from "./review";
import { saveDrafts } from "./save";

const TODAY = "2026-12-12";
const NOW = new Date(2026, 11, 12, 16, 28, 0); // when Tats saved it
const t = (key) => key;
const QUOTE = "El veterinario le recetó a Phoebe, ¿cómo se dice?, un antibiótico. Cada 12 horas.";

const medication = (fields, extra = {}) => ({
  id: "i1",
  type: "medication",
  fields,
  source_quote: QUOTE,
  confidence: "high",
  missing: [],
  pet_id: 57,
  ...extra,
});
// The reminder the server now proposes with it (web normalize.js fillSchedule + suggestionFor).
const serverReminder = (fields) => ({
  id: "i1-s",
  type: "reminder",
  fields: { title: "Ibu", care_type: "medication", next_due: TODAY, repeat: "daily", times: ["08:00", "20:00"], ...fields },
  source_quote: QUOTE,
  confidence: "high",
  missing: [],
  suggested: true,
  basis: "owner_said",
  linked_to: "i1",
  pet_id: 57,
});

const respond = (status, body) => ({ ok: status >= 200 && status < 300, status, statusText: "", json: async () => body, text: async () => "" });

// The API: the medication route stores the record; the routines route stores the routine and echoes the row.
function fakeApi() {
  let nextId = 100;
  const calls = [];
  global.fetch = jest.fn(async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method: init.method || "GET", body });
    if (url === "/api/health/medications") return respond(201, { medication: { id: 9 } });
    if (url === "/api/routines" && init.method === "POST") {
      return respond(201, {
        routine: {
          id: nextId++,
          pet_id: body.petId,
          routine_type: body.type,
          is_active: body.isActive,
          title: body.title,
          description: body.description,
          medical_care_details: body.medicalCareDetails,
          frequency: body.frequency ?? null,
          times: body.times ?? null,
          days: body.days ?? null,
          notification_enabled: body.notificationEnabled,
          time_sensitive: body.timeSensitive,
          notes: body.notes ?? null,
          created_at: NOW.toISOString(),
          updated_at: NOW.toISOString(),
          deleted_at: null,
        },
      });
    }
    return respond(200, {});
  });
  return calls;
}

async function saveAll(items) {
  const drafts = toDrafts(items, TODAY, { petIds: [57] });
  const outcome = await saveDrafts(itemsToSave(drafts, new Set()), {
    petId: 57,
    today: TODAY,
    t,
    drafts,
    addRoutine: (routine) => useRoutinesStore.getState().addRoutine(routine),
  });
  return { drafts, outcome };
}

const scheduledTimes = () =>
  scheduleReminderNotification.mock.calls.map(([reminder]) => {
    const at = new Date(reminder.scheduledAt);
    return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")} ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  });

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(NOW);
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  useRemindersStore.setState({ reminders: [], snoozes: {}, resolvedByPet: {} });
  useRoutinesStore.setState({ routines: [], initialized: true, loading: false, error: null });
  scheduleReminderNotification.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("a medication said with a frequency is saved WITH its dose reminders", () => {
  it.each([
    ["the server's own suggestion", [medication({ name: "Ibu", frequency: "cada 12 horas" }), serverReminder({})]],
    // Tats's exact proposal: no reminder from the server (before the fix). The app adds it itself.
    ["only the medication (the app's guard)", [medication({ name: "Ibu", frequency: "cada 12 horas" })]],
  ])("%s → record + routine + alarms at 08:00 and 20:00", async (_, items) => {
    const calls = fakeApi();
    const { drafts, outcome } = await saveAll(items);

    // The review shows the reminder next to the medication, ticked.
    const reminder = drafts.find((d) => d.type === "reminder");
    expect(reminder).toMatchObject({ linkedTo: "i1", selected: true, fields: { care_type: "medication", repeat: "daily", times: ["08:00", "20:00"] } });
    expect(outcome.failed).toEqual([]);
    expect(outcome.saved).toHaveLength(2);

    // The medication record, as before.
    expect(calls.find((c) => c.url === "/api/health/medications").body).toMatchObject({ petId: 57, name: "Ibu", frequency: "cada 12 horas" });

    // The routine row: an active Medical Care medication, two daily doses from today.
    const routine = calls.find((c) => c.url === "/api/routines").body;
    expect(routine).toMatchObject({ petId: 57, type: "medical_care", isActive: true, notificationEnabled: true });
    expect(routine.medicalCareDetails.medicalCareItems[0]).toMatchObject({
      type: "medication",
      name: "Ibu",
      frequency: "daily",
      times: ["08:00", "20:00"],
      startDate: TODAY,
      reminderEnabled: true,
    });
    expect(useRoutinesStore.getState().routines).toHaveLength(1);

    // The phone's alarms: tonight 20:00 first (08:00 today is already over), then 08:00 and 20:00 every day.
    const times = scheduledTimes();
    expect(times[0]).toBe("2026-12-12 20:00");
    expect(times).toEqual(expect.arrayContaining(["2026-12-13 08:00", "2026-12-13 20:00", "2026-12-14 08:00", "2026-12-14 20:00"]));
    expect(times).not.toContain("2026-12-12 08:00");
    expect(times.every((at) => at.endsWith("08:00") || at.endsWith("20:00"))).toBe(true);
  });

  it("'cada 12 horas por 7 días' stops after the 7th day", async () => {
    fakeApi();
    await saveAll([
      medication({ name: "Amoxicilina", frequency: "cada 12 horas", end_date: "2026-12-18" }),
      serverReminder({ title: "Amoxicilina", end_date: "2026-12-18" }),
    ]);
    const times = scheduledTimes();
    expect(times).toContain("2026-12-18 20:00");
    expect(times.some((at) => at >= "2026-12-19")).toBe(false);
  });

  it("an unticked reminder is the owner's choice: the record is saved, no routine", async () => {
    const calls = fakeApi();
    const drafts = toDrafts([medication({ name: "Ibu", frequency: "cada 12 horas" })], TODAY, { petIds: [57] }).map((d) =>
      d.type === "reminder" ? { ...d, selected: false } : d,
    );
    await saveDrafts(itemsToSave(drafts, new Set()), { petId: 57, today: TODAY, t, drafts, addRoutine: (r) => useRoutinesStore.getState().addRoutine(r) });
    expect(calls.some((c) => c.url === "/api/health/medications")).toBe(true);
    expect(calls.some((c) => c.url === "/api/routines")).toBe(false);
  });

  it("no second reminder when the owner already asked for one ('recordame dársela cada 12 horas')", () => {
    const drafts = toDrafts(
      [medication({ name: "Ibu", frequency: "cada 12 horas" }), { ...serverReminder({}), id: "i2", suggested: false, linked_to: undefined }],
      TODAY,
      { petIds: [57] },
    );
    expect(drafts.filter((d) => d.type === "reminder")).toHaveLength(1);
  });

  it.each(["", "cuando le duela", "dos veces por semana"])("no daily reminder is invented for %p", (frequency) => {
    const drafts = toDrafts([medication({ name: "Ibu", ...(frequency ? { frequency } : {}) })], TODAY, { petIds: [57] });
    expect(drafts.filter((d) => d.type === "reminder")).toHaveLength(0);
  });
});
