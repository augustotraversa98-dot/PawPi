// Onboarding quick-setup: what each choice writes (and that skipping writes nothing), the Argentina checklist rules,
// the recap read-back, and the opt-in "due now" reminder flag.
jest.mock("@/components/Health/Reminders/MedicalCareRoutineModal", () => ({
  defaultItemFor: (type) => ({
    id: `mc_${Math.random().toString(36).slice(2)}`,
    type,
    name: "",
    frequency: "daily",
    times: ["09:00"],
    startDate: "",
    nextDue: "",
    lastGiven: "",
    repeatInterval: "monthly",
    reminderTiming: "1w",
    reminderEnabled: true,
    timeSensitive: true,
  }),
}));

import {
  setupStepsFor,
  nextDueFor,
  medicalItemFor,
  doneLogBody,
  runTrackingSetup,
  runHealthChecklist,
  runClinicHistory,
  loadRecap,
  emptyCreated,
  isPuppy,
  splitTags,
} from "./onboardingQuickSetup";
import { HEALTH_CHECKLIST } from "@/data/onboardingHealthChecklist";
import { generateOverdueInstances } from "./reminderGenerator";

const t = (key) => key;
const NOW = new Date(2026, 11, 6, 15, 0); // 6 Dec 2026, 15:00 local — after the 09:00 ring time
const TODAY = "2026-12-06";
const def = (id) => HEALTH_CHECKLIST.find((d) => d.id === id);

function fakeAddRoutine() {
  let next = 100;
  const fn = jest.fn(async (routine) => ({ ...routine, id: String(next++) }));
  return fn;
}

function fakeFetch(responses = {}) {
  let next = 500;
  return jest.fn(async (url, init) => {
    const key = `${init?.method || "GET"} ${url.split("?")[0]}`;
    const body = responses[key] ? responses[key](url, init) : { id: next++, log: { id: next++ }, appointment: { id: next++ } };
    return { ok: true, status: 200, json: async () => body };
  });
}

describe("focus routing", () => {
  it("Tracking then Health; Social / Training add no step", () => {
    expect(setupStepsFor(["health"])).toEqual(["health"]);
    expect(setupStepsFor(["tracking"])).toEqual(["tracking"]);
    expect(setupStepsFor(["health", "tracking"])).toEqual(["tracking", "health"]);
    expect(setupStepsFor(["social", "training"])).toEqual([]);
    expect(setupStepsFor([])).toEqual([]);
  });
});

describe("checklist config", () => {
  it("only rabies is legally required", () => {
    expect(HEALTH_CHECKLIST.filter((d) => d.legal).map((d) => d.id)).toEqual(["rabies"]);
    expect(def("rabies").subtype).toBe("vaccine");
    expect(def("core_combo").subtype).toBe("vaccine");
    expect(def("deworming").subtype).toBe("deworming");
    expect(def("flea_tick").subtype).toBe("flea_tick");
    expect(def("checkup").kind).toBe("wellness");
  });

  it("puppy = under ~6 months by the dog's known age", () => {
    expect(isPuppy({ birthday: "2026-09-01" }, NOW)).toBe(true);
    expect(isPuppy({ birthday: "2024-01-01" }, NOW)).toBe(false);
    expect(isPuppy({}, NOW)).toBe(false);
  });
});

describe("next due date", () => {
  it("already done → date + interval (rabies a year on)", () => {
    expect(nextDueFor({ state: "done", date: "2026-11-01" }, 12, TODAY)).toEqual({ nextDue: "2027-11-01", dueImmediately: false });
  });
  it("already done but the next date has passed → due now", () => {
    expect(nextDueFor({ state: "done", date: "2026-08-01" }, 1, TODAY)).toEqual({ nextDue: TODAY, dueImmediately: true });
  });
  it("still needs doing → due now", () => {
    expect(nextDueFor({ state: "todo" }, 12, TODAY)).toEqual({ nextDue: TODAY, dueImmediately: true });
  });

  it("a done vaccine becomes a yearly Medical Care vaccine item with the date it was given", () => {
    const item = medicalItemFor(def("rabies"), { state: "done", date: "2026-11-01" }, { label: "Rabies vaccine", today: TODAY, now: NOW });
    expect(item).toMatchObject({
      type: "vaccine",
      name: "Rabies vaccine",
      frequency: "yearly",
      repeatInterval: "yearly",
      nextDue: "2027-11-01",
      lastGiven: "2026-11-01",
      reminderEnabled: true,
      reminderTiming: "1w",
    });
    expect(item.dueImmediately).toBeUndefined();
    expect(doneLogBody(7, "100", item, "2026-11-01")).toMatchObject({
      petId: 7,
      routineId: "100",
      medicalCareItemId: item.id,
      careType: "vaccine",
      status: "completed",
    });
    expect(new Date(doneLogBody(7, "100", item, "2026-11-01").givenAt).getDate()).toBe(1);
  });

  it("a preventive is logged as given and repeats on its interval", () => {
    const item = medicalItemFor(def("deworming"), { state: "done", date: "2026-11-20" }, { label: "x", today: TODAY, now: NOW });
    expect(item).toMatchObject({ type: "deworming", repeatInterval: "every_3_months", nextDue: "2027-02-20", reminderTiming: "on_due" });
    expect(doneLogBody(7, "1", item, "2026-11-20").status).toBe("given");
  });
});

describe("Tracking quick-setup", () => {
  const off = { on: false };
  it("only the categories switched on are created (2 of 5)", async () => {
    const addRoutine = fakeAddRoutine();
    const fetchImpl = fakeFetch();
    const created = await runTrackingSetup(
      {
        vet: off,
        checks: off,
        vaccines: off,
        walks: { on: true, frequency: "daily", walks: [{ name: "Morning walk", time: "07:30" }] },
        food: { on: true, meals: [{ name: "Breakfast", time: "08:00" }, { name: "Dinner", time: "19:00" }] },
      },
      { petId: 7, t, addRoutine, fetchImpl, now: NOW },
    );
    expect(addRoutine.mock.calls.map(([r]) => r.type)).toEqual(["feeding", "walk"]);
    expect(addRoutine.mock.calls[0][0]).toMatchObject({ petId: 7, meals: [{ name: "Breakfast", time: "08:00" }, { name: "Dinner", time: "19:00" }] });
    expect(addRoutine.mock.calls[1][0].walks[0]).toMatchObject({ name: "Morning walk", time: "07:30", frequency: "daily", reminderEnabled: true });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(created.routineIds).toEqual(["100", "101"]);
  });

  it("everything skipped writes nothing", async () => {
    const addRoutine = fakeAddRoutine();
    const fetchImpl = fakeFetch();
    const created = await runTrackingSetup({ vet: off, checks: off, vaccines: off, walks: off, food: off }, { petId: 7, t, addRoutine, fetchImpl });
    expect(addRoutine).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(created).toEqual(emptyCreated());
  });

  it("a vet appointment goes through the vet-appointments route with a reminder the day before", async () => {
    const fetchImpl = fakeFetch();
    await runTrackingSetup(
      { vet: { on: true, date: "2026-12-20", time: "11:00", clinic: " Vet SM ", reason: "" }, checks: off, vaccines: off, walks: off, food: off },
      { petId: 7, t, addRoutine: fakeAddRoutine(), fetchImpl },
    );
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("/api/vet-appointments");
    expect(JSON.parse(init.body)).toMatchObject({
      petId: 7,
      title: "onboardingSetup.tracking.vet.defaultTitle",
      appointmentDate: "2026-12-20",
      appointmentTime: "11:00",
      clinic: "Vet SM",
      reminderEnabled: true,
      reminderTiming: "1_day_before",
    });
  });
});

describe("Health checklist", () => {
  it("2 of 5 items: one Medical Care routine with exactly those, one history log for the done one", async () => {
    const addRoutine = fakeAddRoutine();
    const fetchImpl = fakeFetch();
    const created = await runHealthChecklist(
      { rabies: { state: "done", date: "2026-11-01" }, flea_tick: { state: "todo" }, core_combo: { state: "skip" } },
      { petId: 7, t, addRoutine, fetchImpl, now: NOW },
    );
    expect(addRoutine).toHaveBeenCalledTimes(1);
    const routine = addRoutine.mock.calls[0][0];
    expect(routine.type).toBe("medical_care");
    expect(routine.medicalCareItems.map((i) => i.type)).toEqual(["vaccine", "flea_tick"]);
    const flea = routine.medicalCareItems[1];
    expect(flea).toMatchObject({ nextDue: TODAY, dueImmediately: true, reminderEnabled: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe("/api/health/medical-care-logs");
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({ careType: "vaccine", status: "completed", routineId: "100" });
    expect(created.routineIds).toEqual(["100"]);
    expect(created.medicalLogIds).toHaveLength(1);
  });

  it("skipping every item writes nothing", async () => {
    const addRoutine = fakeAddRoutine();
    const fetchImpl = fakeFetch();
    await runHealthChecklist({ rabies: { state: "skip" } }, { petId: 7, t, addRoutine, fetchImpl, now: NOW });
    expect(addRoutine).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("the checkup is a yearly Wellness Check; done = a completed vet visit on that date", async () => {
    const addRoutine = fakeAddRoutine();
    const fetchImpl = fakeFetch();
    await runHealthChecklist({ checkup: { state: "done", date: "2026-06-10" } }, { petId: 7, t, addRoutine, fetchImpl, now: NOW });
    const routine = addRoutine.mock.calls[0][0];
    expect(routine.type).toBe("wellness_check");
    expect(routine.wellnessCheckSchedule[0]).toMatchObject({ checkType: "general", frequency: "yearly", startDate: "2027-06-10" });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({ appointmentDate: "2026-06-10", status: "completed", reminderEnabled: false });
  });

  it("a failing item does not stop the others", async () => {
    const addRoutine = fakeAddRoutine();
    const fetchImpl = jest.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    const created = await runHealthChecklist(
      { rabies: { state: "done", date: "2026-11-01" }, deworming: { state: "todo" } },
      { petId: 7, t, addRoutine, fetchImpl, now: NOW },
    );
    expect(created.routineIds).toEqual(["100"]);
    expect(created.failed).toBe(1);
  });
});

describe("clinic history", () => {
  it("one Vet Record row per tag; blank writes nothing", async () => {
    expect(splitTags(" a, b;\nc ,, ")).toEqual(["a", "b", "c"]);
    const fetchImpl = fakeFetch({
      "POST /api/vet-record/conditions": () => ({ condition: { id: 1 } }),
      "POST /api/vet-record/allergies": () => ({ allergy: { id: 2 } }),
    });
    const created = await runClinicHistory({ conditions: "Hip dysplasia", allergies: "Chicken", medications: "  " }, { petId: 7, fetchImpl });
    expect(fetchImpl.mock.calls.map(([u]) => u)).toEqual(["/api/vet-record/conditions", "/api/vet-record/allergies"]);
    expect(created.conditionIds).toEqual(["1"]);
    expect(created.allergyIds).toEqual(["2"]);
    expect(created.medicationIds).toEqual([]);
  });
});

describe("recap read-back", () => {
  it("counts only rows created this session, read from the server", async () => {
    const created = { ...emptyCreated(), routineIds: ["100", "101"], medicalLogIds: ["9"] };
    const fetchImpl = fakeFetch({
      "GET /api/routines": () => ({
        routines: [
          { id: 100, routine_type: "walk", walk_schedule: [{ name: "Morning walk" }, { name: "Evening walk" }] },
          {
            id: 101,
            routine_type: "medical_care",
            medical_care_details: {
              medicalCareItems: [
                { type: "vaccine", name: "Rabies vaccine", nextDue: "2027-11-01" },
                { type: "flea_tick", name: "Flea & tick", nextDue: TODAY },
              ],
            },
          },
          { id: 55, routine_type: "feeding", feeding_schedule: [{ name: "Old" }] }, // not from this session
        ],
      }),
      "GET /api/health/medical-care-logs": () => ({ logs: [{ id: 9 }, { id: 3 }] }),
    });
    const recap = await loadRecap(created, { petId: 7, fetchImpl, now: NOW });
    expect(recap.groups).toEqual([
      { category: "walks", names: ["Morning walk", "Evening walk"] },
      { category: "vaccines", names: ["Rabies vaccine"] },
      { category: "preventives", names: ["Flea & tick"] },
    ]);
    expect(recap.doneCount).toBe(1);
    expect(recap.awaitingCount).toBe(1);
    expect(recap.historyCount).toBe(0);
  });

  it("nothing created → no recap; a failed read → null (no guessed numbers)", async () => {
    expect(await loadRecap(emptyCreated(), { petId: 7, fetchImpl: jest.fn() })).toBeNull();
    const failing = jest.fn(async () => ({ ok: false, status: 500 }));
    expect(await loadRecap({ ...emptyCreated(), routineIds: ["1"] }, { petId: 7, fetchImpl: failing })).toBeNull();
  });
});

describe("dueImmediately reminders show in Today right away", () => {
  const createdAt = new Date(2026, 11, 6, 14, 0).toISOString(); // saved at 14:00, after the 09:00 ring
  const medical = (extra) => ({
    id: "100",
    petId: "7",
    type: "medical_care",
    isActive: true,
    notificationEnabled: true,
    createdAt,
    medicalCareItems: [
      { id: "mc_1", type: "vaccine", name: "Rabies vaccine", frequency: "yearly", repeatInterval: "yearly", nextDue: TODAY, startDate: TODAY, reminderTiming: "on_due", reminderEnabled: true, ...extra },
    ],
  });

  it("flagged item: today's instance is overdue now", () => {
    const out = generateOverdueInstances(medical({ dueImmediately: true }), { now: NOW });
    expect(out).toHaveLength(1);
    expect(new Date(out[0].scheduledAt).getDate()).toBe(6);
  });

  it("unflagged item keeps today's behaviour (nothing before it was saved)", () => {
    expect(generateOverdueInstances(medical({}), { now: NOW })).toHaveLength(0);
  });

  it("a flagged yearly wellness check is overdue today too", () => {
    const routine = {
      id: "200",
      petId: "7",
      type: "wellness_check",
      isActive: true,
      notificationEnabled: true,
      createdAt,
      wellnessCheckItems: [
        { id: "w1", checkType: "general", frequency: "yearly", preferredTime: "09:00", startDate: TODAY, days: [], reminderEnabled: true, dueImmediately: true },
      ],
    };
    expect(generateOverdueInstances(routine, { now: NOW })).toHaveLength(1);
    const { dueImmediately, ...plain } = routine.wellnessCheckItems[0];
    expect(generateOverdueInstances({ ...routine, wellnessCheckItems: [plain] }, { now: NOW })).toHaveLength(0);
  });
});

describe("saving the focus picks", () => {
  const { saveOnboardingFocus } = require("./onboardingQuickSetup");
  it("sends exactly the picked keys, in a fixed order", async () => {
    const fetchImpl = jest.fn(async () => ({ ok: true }));
    expect(await saveOnboardingFocus(["training", "health"], fetchImpl)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith("/api/user-profile/onboarding-focus", expect.objectContaining({ method: "PUT" }));
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ focus: ["health", "training"] });
  });
  it("no pick sends nothing; a failure never throws", async () => {
    const fetchImpl = jest.fn(async () => {
      throw new Error("offline");
    });
    expect(await saveOnboardingFocus([], fetchImpl)).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await saveOnboardingFocus(["health"], fetchImpl)).toBe(false);
  });
});
