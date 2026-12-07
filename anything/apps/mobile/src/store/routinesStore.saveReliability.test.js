// Saving a routine must be reliable (reminders & health audit, Dec 2026):
//  • a field the form clears is cleared on the server (medicine end date → ongoing again, dose, instructions, notes);
//  • a field the form does not send keeps its stored value;
//  • once the server stored the routine, a reminder that cannot be built never turns the save into an error
//    (the person would retry and get the routine twice);
//  • an edit of a routine deleted meanwhile (another phone) drops it and its reminders here;
//  • pause / resume re-generates the reminders once, from the saved row.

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

jest.mock("./socialPetStore", () => ({
  __esModule: true,
  default: { getState: () => ({ notifications: [], markNotificationRead: jest.fn() }) },
}));

jest.mock("@/utils/reminderGenerator", () => {
  const actual = jest.requireActual("@/utils/reminderGenerator");
  return { __esModule: true, ...actual, generateRemindersFromRoutine: jest.fn(actual.generateRemindersFromRoutine) };
});

import useRemindersStore from "./remindersStore";
import useRoutinesStore from "./routinesStore";
import { generateRemindersFromRoutine } from "@/utils/reminderGenerator";

const NOW = new Date(2026, 5, 10, 12, 0, 0);

const medRow = (over = {}) => ({
  id: 7,
  pet_id: 2,
  routine_type: "medication",
  is_active: true,
  title: "Apoquel",
  description: "16 mg",
  medication_details: {
    medicationName: "Apoquel",
    dose: "16 mg",
    instructions: "with food",
    prescribedBy: "Dr. Vet",
    startDate: "2026-06-01",
    endDate: "2026-06-20",
  },
  frequency: "daily",
  preferred_day: null,
  times: ["21:00"],
  days: [],
  notification_enabled: true,
  time_sensitive: true,
  notes: "after dinner",
  created_at: null,
  updated_at: null,
  deleted_at: null,
  ...over,
});

const appMed = () => ({
  id: "7",
  petId: "2",
  type: "medication",
  isActive: true,
  title: "Apoquel",
  description: "16 mg",
  medicationName: "Apoquel",
  dose: "16 mg",
  instructions: "with food",
  prescribedBy: "Dr. Vet",
  startDate: "2026-06-01",
  endDate: "2026-06-20",
  frequency: "daily",
  times: ["21:00"],
  days: [],
  notificationEnabled: true,
  timeSensitive: true,
  notes: "after dinner",
});

const respond = (status, body) => ({ ok: status >= 200 && status < 300, status, statusText: "", json: async () => body, text: async () => "" });
const sentBody = (call = 0) => JSON.parse(global.fetch.mock.calls[call][1].body);

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(NOW);
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  useRemindersStore.setState({ reminders: [], snoozes: {}, resolvedByPet: {} });
  useRoutinesStore.setState({ routines: [appMed()], initialized: true, loading: false, error: null });
  generateRemindersFromRoutine.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe("updateRoutine sends what the form says", () => {
  it("clears end date, dose, instructions, prescriber and notes the form emptied", async () => {
    global.fetch = jest.fn(async () => respond(200, { routine: medRow() }));
    await useRoutinesStore.getState().updateRoutine("7", {
      ...appMed(),
      endDate: "",
      dose: "",
      instructions: "",
      prescribedBy: "",
      notes: "",
    });
    const body = sentBody();
    expect(body.medicationDetails).toMatchObject({ endDate: "", dose: "", instructions: "", prescribedBy: "" });
    expect(body.notes).toBe("");
  });

  it("keeps stored medicine details a partial update does not mention (pause)", async () => {
    global.fetch = jest.fn(async () => respond(200, { routine: medRow({ is_active: false }) }));
    await useRoutinesStore.getState().updateRoutine("7", { isActive: false });
    const body = sentBody();
    expect(body.isActive).toBe(false);
    expect(body.medicationDetails).toMatchObject({ dose: "16 mg", endDate: "2026-06-20", instructions: "with food" });
    expect(body.notes).toBe("after dinner");
  });
});

describe("a stored routine is never reported as a failed save", () => {
  it("addRoutine resolves even if its reminders cannot be built", async () => {
    global.fetch = jest.fn(async () => respond(201, { routine: medRow({ id: 9 }) }));
    generateRemindersFromRoutine.mockImplementationOnce(() => {
      throw new Error("bad time");
    });
    const saved = await useRoutinesStore.getState().addRoutine({ ...appMed(), id: undefined });
    expect(saved.id).toBe("9");
    expect(useRoutinesStore.getState().routines.map((r) => r.id)).toContain("9");
    expect(useRoutinesStore.getState().error).toBeNull();
  });

  it("updateRoutine resolves even if its reminders cannot be built", async () => {
    global.fetch = jest.fn(async () => respond(200, { routine: medRow({ notes: "x" }) }));
    generateRemindersFromRoutine.mockImplementationOnce(() => {
      throw new Error("bad time");
    });
    const saved = await useRoutinesStore.getState().updateRoutine("7", { ...appMed(), notes: "x" });
    expect(saved.notes).toBe("x");
  });

  it("a created routine reads exactly like a loaded one (one shape for add, edit and load)", async () => {
    global.fetch = jest.fn(async () => respond(201, { routine: medRow({ id: 9 }) }));
    const added = await useRoutinesStore.getState().addRoutine({ ...appMed(), id: undefined });
    expect(added).toMatchObject({ id: "9", petId: "2", type: "medication", medicationName: "Apoquel", deletedAt: null });
  });
});

describe("routine deleted meanwhile", () => {
  it("an edit answered 404 drops the routine and its upcoming reminders, and reports the failure", async () => {
    useRemindersStore.setState({
      reminders: generateRemindersFromRoutine(appMed()).map((r) => ({ ...r })),
    });
    expect(useRemindersStore.getState().reminders.length).toBeGreaterThan(0);
    global.fetch = jest.fn(async () => respond(404, { error: "Routine not found" }));

    await expect(useRoutinesStore.getState().updateRoutine("7", { notes: "y" })).rejects.toThrow("Routine not found");

    expect(useRoutinesStore.getState().routines).toEqual([]);
    expect(useRemindersStore.getState().reminders.filter((r) => r.routineId === "7")).toEqual([]);
  });
});

describe("pause and resume", () => {
  it("pausing removes the upcoming reminders; resuming brings them back, generated once from the saved row", async () => {
    useRemindersStore.setState({ reminders: generateRemindersFromRoutine(appMed()) });
    generateRemindersFromRoutine.mockClear();

    global.fetch = jest.fn(async () => respond(200, { routine: medRow({ is_active: false }) }));
    await useRoutinesStore.getState().toggleRoutineActive("7");
    expect(useRoutinesStore.getState().routines[0].isActive).toBe(false);
    expect(useRemindersStore.getState().reminders.filter((r) => r.routineId === "7")).toEqual([]);

    generateRemindersFromRoutine.mockClear();
    global.fetch = jest.fn(async () => respond(200, { routine: medRow({ is_active: true }) }));
    await useRoutinesStore.getState().toggleRoutineActive("7");
    expect(useRoutinesStore.getState().routines[0].isActive).toBe(true);
    expect(generateRemindersFromRoutine).toHaveBeenCalledTimes(1);
    expect(useRemindersStore.getState().reminders.filter((r) => r.routineId === "7").length).toBeGreaterThan(0);
  });

  it("a failed pause puts the switch back", async () => {
    global.fetch = jest.fn(async () => respond(500, {}));
    await expect(useRoutinesStore.getState().toggleRoutineActive("7")).rejects.toThrow();
    expect(useRoutinesStore.getState().routines[0].isActive).toBe(true);
  });
});
