// What a confirmed Quick add item turns into: the exact body each existing add route gets, and routines/reminders that the
// SAME generator as the manual screens turns into the right alarms on the right days.

import { buildSave, saveDrafts } from "./save";
import { toDrafts, datedTodayInstead, itemsToSave, missingFields, reminderDateProblem, shiftDay } from "./review";
import { generateRemindersFromRoutine } from "@/utils/reminderGenerator";

jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, key) => (key === "then" ? undefined : () => null) }));

const TODAY = "2026-11-28";
const t = (key, vars) => (key === "smartEntry.saidDate" ? `Date you said: ${vars.date}` : key);
const item = (type, fields, extra = {}) => ({ id: "i1", type, fields, source_quote: "q", confidence: "high", missing: [], ...extra });
const one = (type, fields, extra) => toDrafts([item(type, fields, extra)], TODAY)[0];
const plan = (type, fields, extra) => buildSave(one(type, fields, extra), { petId: 7, today: TODAY, t });

describe("records go to the existing add routes", () => {
  it.each([
    ["vaccination", { name: "Rabies", date_given: "2026-09-28" }, "/api/pet-vaccinations", { name: "Rabies", dateGiven: "2026-09-28", expiresOn: null }],
    ["medication", { name: "Apoquel", dose: "5 mg" }, "/api/health/medications", { name: "Apoquel", dose: "5 mg", startDate: null }],
    ["preventive_treatment", { product_name: "Nexgard", last_given: "2026-11-20" }, "/api/health/preventive-treatments", { productName: "Nexgard", lastGiven: "2026-11-20", treatmentType: "other" }],
    ["allergy", { allergen: "chicken", severity: "Mild" }, "/api/vet-record/allergies", { allergen: "chicken", severity: "Mild" }],
    ["condition", { condition: "otitis" }, "/api/vet-record/conditions", { condition: "otitis", status: "active" }],
    ["vet_note", { note: "watch weight", note_date: "2026-11-27" }, "/api/vet-record/notes", { note: "watch weight", noteDate: "2026-11-27" }],
    ["reproductive_cycle", { start_date: "2026-11-27", notes: "small drops" }, "/api/health/reproductive-cycles", { startDate: "2026-11-27", note: "small drops" }],
  ])("%s", (type, fields, url, body) => {
    const p = plan(type, fields);
    expect(p.url).toBe(url);
    expect(p.body).toMatchObject({ petId: 7, ...body });
  });

  it("'update the one on file' sends only what was said to the vaccination on file, as a PATCH", async () => {
    const draft = { ...one("vaccination", { name: "Rabies", date_given: "2026-11-27" }), updateOf: 41 };
    const p = buildSave(draft, { petId: 7, today: TODAY, t });
    expect(p).toMatchObject({ url: "/api/pet-vaccinations", method: "PATCH" });
    expect(p.body).toEqual({ id: 41, name: "Rabies", dateGiven: "2026-11-27" });
    global.fetch = jest.fn(async () => ({ ok: true }));
    await saveDrafts([draft], { petId: 7, today: TODAY, t, drafts: [draft], addRoutine: jest.fn() });
    expect(global.fetch.mock.calls[0][1].method).toBe("PATCH");
  });

  it("a visit that already happened is saved as completed with no reminder; a coming one is not touched", () => {
    const past = plan("vet_appointment", { title: "Checkup", appointment_date: "2026-11-20", appointment_time: "17:00" });
    expect(past.body).toMatchObject({ appointmentDate: "2026-11-20", appointmentTime: "17:00", status: "completed", reminderEnabled: false });
    const coming = plan("vet_appointment", { title: "Checkup", appointment_date: "2026-12-03", appointment_time: "17:00" });
    expect(coming.body.status).toBeUndefined();
    expect(coming.body.reminderEnabled).toBeUndefined();
  });

  it("a weight from another day is not ticked, says so, and keeps that day in the note", () => {
    const draft = one("weight", { weight: 12.4, weight_unit: "kg", date: "2026-11-27" });
    expect(datedTodayInstead(draft, TODAY)).toBe(true);
    expect(draft.selected).toBe(false);
    const p = buildSave(draft, { petId: 7, today: TODAY, t });
    expect(p.url).toBe("/api/health/weight-logs");
    expect(p.body).toMatchObject({ petId: 7, weight: 12.4, weightUnit: "kg" });
    expect(p.body.notes).toContain("Date you said:");
    expect(p.queryKeys).toContainEqual(["health", "weight-logs"]);
  });

  it("walks and general checks keep the day the owner said", () => {
    const walk = plan("health_log", { log_kind: "walk", date: "2026-11-27", duration_minutes: 40, distance_km: 3.5 });
    expect(walk.url).toBe("/api/health/walk-logs");
    expect(walk.body).toMatchObject({ durationMinutes: 40, distance: 3.5, distanceUnit: "km" });
    expect(new Date(walk.body.startTime).getDate()).toBe(27);
    const well = plan("health_log", { log_kind: "wellness", date: "2026-11-27", notes: "tired" });
    expect(well.body).toMatchObject({ checkType: "general", notes: "tired" });
    expect(new Date(well.body.loggedAt).getDate()).toBe(27);
    expect(plan("health_log", { log_kind: "walk" }).body.startTime).toBeUndefined();
    expect(plan("health_log", { log_kind: "vomit", episodes: 2 }).body).toMatchObject({ numberOfEpisodes: 2 });
  });

  it("an unreadable typed number blocks saving", () => {
    const draft = one("weight", { weight: 12, weight_unit: "kg" });
    expect(missingFields({ ...draft, fields: { ...draft.fields, weight: "12..4" } })).toEqual(["weight"]);
    expect(itemsToSave([{ ...draft, fields: { ...draft.fields, weight: "" } }], new Set())).toEqual([]);
  });
});

describe("routines and reminders behave like manual ones (the same generator feeds Health → Today)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 10, 28, 6, 0, 0));
  });
  afterEach(() => jest.useRealTimers());

  // The shape routinesStore.addRoutine hands to the generator once the server answers.
  const generated = (routine, days = 14) =>
    generateRemindersFromRoutine({ id: "5", petId: "7", notificationEnabled: true, createdAt: new Date().toISOString(), ...routine }, days);
  const local = (r) => {
    const d = new Date(r.scheduledAt);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()];
  };

  it("'he eats at 8 and 8' → a feeding routine due at 08:00 and 20:00 today", () => {
    const { routine } = plan("routine", { routine_kind: "feeding", times: ["08:00", "20:00"] });
    expect(routine).toMatchObject({ type: "feeding", petId: 7, title: "Feeding", times: ["08:00", "20:00"] });
    expect(routine.meals.map((m) => m.name)).toEqual(["Breakfast", "Dinner"]);
    expect(generated(routine, 0).map(local)).toEqual([[2026, 11, 28, 8], [2026, 11, 28, 20]]);
  });

  it("a walk routine", () => {
    const { routine } = plan("routine", { routine_kind: "walk", times: ["19:00"] });
    expect(generated(routine, 0).map(local)).toEqual([[2026, 11, 28, 19]]);
  });

  it("a medication routine is a daily Medical Care dose", () => {
    const { routine } = plan("routine", { routine_kind: "medication", name: "Apoquel", times: ["09:00"] });
    expect(routine.type).toBe("medical_care");
    expect(generated(routine, 1).map(local)).toEqual([[2026, 11, 28, 9], [2026, 11, 29, 9]]);
  });

  it("a yearly vaccine reminder fires once, a week before its date, and not every day", () => {
    const { routine } = plan("reminder", { title: "Rabies", care_type: "vaccine", next_due: "2026-12-10", repeat: "yearly" });
    expect(routine.medicalCareItems[0]).toMatchObject({ type: "vaccine", name: "Rabies", frequency: "yearly", nextDue: "2026-12-10", reminderTiming: "1w" });
    expect(generated(routine, 30).map(local)).toEqual([[2026, 12, 3, 9]]);
  });

  it("ten months out there is nothing yet, and it appears when its week comes", () => {
    const { routine } = plan("reminder", { title: "Rabies", care_type: "vaccine", next_due: "2027-09-28", repeat: "yearly" });
    expect(generated(routine)).toEqual([]);
    const created = new Date().toISOString();
    jest.setSystemTime(new Date(2027, 8, 21, 6, 0, 0));
    const later = generateRemindersFromRoutine({ id: "5", petId: "7", notificationEnabled: true, createdAt: created, ...routine }, 14);
    expect(later.map(local)).toEqual([[2027, 9, 21, 9]]);
  });

  it("a monthly flea reminder starts on its date", () => {
    const { routine } = plan("reminder", { title: "Nexgard", care_type: "flea_tick", next_due: "2026-12-01", repeat: "monthly" });
    expect(generated(routine, 40).map(local)).toEqual([[2026, 12, 1, 9], [2027, 1, 1, 9]]);
  });

  it("a weekly reminder repeats weekly, a daily medication reminder daily", () => {
    const weekly = plan("reminder", { title: "Brush", care_type: "other", next_due: "2026-11-30", repeat: "weekly" }).routine;
    expect(generated(weekly, 14).map(local)).toEqual([[2026, 11, 30, 9], [2026, 12, 7, 9]]);
    const meds = plan("reminder", { title: "Apoquel", care_type: "medication", next_due: TODAY, repeat: "daily", times: ["21:00"] }).routine;
    expect(generated(meds, 0).map(local)).toEqual([[2026, 11, 28, 21]]);
  });

  it("'Única vez' (rabies in 6 months): ONE reminder, a week before its day, and nothing after", () => {
    const { routine } = plan("reminder", { title: "Rabies", care_type: "vaccine", next_due: "2026-12-20", repeat: "once" });
    expect(routine.medicalCareItems[0]).toMatchObject({ frequency: "one_time", nextDue: "2026-12-20", reminderTiming: "1w" });
    expect(generated(routine, 400).map(local)).toEqual([[2026, 12, 13, 9]]);
  });

  it("'Única vez' for a flea/tick, deworming or other reminder rings once, on its day", () => {
    for (const care of ["flea_tick", "deworming", "heartworm", "other"]) {
      const { routine } = plan("reminder", { title: "One", care_type: care, next_due: "2026-12-05", repeat: "once" });
      expect(generated(routine, 120).map(local)).toEqual([[2026, 12, 5, 9]]);
    }
  });
});

describe("a reminder date that would not behave as shown cannot be saved", () => {
  afterEach(() => jest.useRealTimers());
  const at = (hour) => jest.useFakeTimers({ now: new Date(2026, 10, 28, hour, 0, 0) });
  const reminder = (fields) => one("reminder", { title: "X", care_type: "flea_tick", repeat: "monthly", ...fields });
  const ringDays = (draft, days) => {
    const { routine } = buildSave(draft, { petId: 7, today: TODAY, t });
    const full = { id: "5", petId: "7", notificationEnabled: true, createdAt: new Date().toISOString(), ...routine };
    return generateRemindersFromRoutine(full, days).map((r) => new Date(r.scheduledAt).toDateString());
  };

  it("today after 9:00 would be skipped until next month: too soon; before 9:00 it rings today", () => {
    at(15);
    const late = reminder({ next_due: TODAY });
    expect(reminderDateProblem(late)).toBe("too_soon");
    expect(missingFields(late)).toEqual(["next_due"]);
    expect(itemsToSave([late], new Set())).toEqual([]);
    at(8);
    const early = reminder({ next_due: TODAY });
    expect(missingFields(early)).toEqual([]);
    expect(ringDays(early, 1)).toEqual(["Sat Nov 28 2026"]);
  });

  it("further ahead than one repeat would also ring earlier: too far", () => {
    at(8);
    const far = reminder({ care_type: "vaccine", repeat: "yearly", next_due: "2029-11-28" });
    expect(reminderDateProblem(far)).toBe("too_far");
    expect(reminderDateProblem(reminder({ care_type: "other", repeat: "daily", next_due: "2026-12-05" }))).toBe("too_far");
    expect(reminderDateProblem(reminder({ care_type: "vaccine", repeat: "yearly", next_due: "2027-11-28" }))).toBeNull();
  });

  it("a vaccine due in a few days rings on the day, not a week before (which has passed)", () => {
    at(8);
    const soon = reminder({ care_type: "vaccine", repeat: "yearly", next_due: "2026-12-01" });
    const { routine } = buildSave(soon, { petId: 7, today: TODAY, t });
    expect(routine.medicalCareItems[0].reminderTiming).toBe("on_due");
    expect(ringDays(soon, 14)).toEqual(["Tue Dec 01 2026"]);
    const later = reminder({ care_type: "vaccine", repeat: "yearly", next_due: "2026-12-05" });
    expect(buildSave(later, { petId: 7, today: TODAY, t }).routine.medicalCareItems[0].reminderTiming).toBe("1w");
    expect(ringDays(later, 14)).toEqual(["Sat Nov 28 2026"]);
  });

  it("a medication course may start today at any hour; month arithmetic clamps", () => {
    at(22);
    expect(reminderDateProblem(reminder({ care_type: "medication", repeat: "daily", times: ["23:00"], next_due: TODAY }))).toBeNull();
    expect(shiftDay("2027-01-31", 1)).toBe("2027-02-28");
    expect(shiftDay("2026-12-05", 0, -7)).toBe("2026-11-28");
  });
});

describe("saving one by one", () => {
  const drafts = toDrafts(
    [
      item("vaccination", { name: "Rabies", date_given: "2026-11-01" }),
      { ...item("reminder", { title: "Rabies", care_type: "vaccine", next_due: "2027-11-01", repeat: "yearly" }), id: "i1-s", suggested: true, basis: "typical", linked_to: "i1" },
      { ...item("allergy", { allergen: "chicken" }), id: "i2" },
    ],
    TODAY,
  );

  it("a suggestion waits for its record: if the record fails, the reminder is not created; the rest still is", async () => {
    global.fetch = jest.fn(async (url) => ({ ok: url !== "/api/pet-vaccinations", status: 500 }));
    const addRoutine = jest.fn();
    const onSaved = jest.fn();
    const out = await saveDrafts(drafts, { petId: 7, today: TODAY, t, drafts, addRoutine, onSaved });
    expect(out.saved).toEqual(["i2"]);
    expect(out.failed).toEqual(["i1", "i1-s"]);
    expect(addRoutine).not.toHaveBeenCalled();
    expect(onSaved.mock.calls).toEqual([["i2"]]);
  });

  it("creates in order, passes the reminder the date it followed, and reports a routine failure", async () => {
    global.fetch = jest.fn(async () => ({ ok: true }));
    const addRoutine = jest.fn(async () => {});
    const ok = await saveDrafts(drafts, { petId: 7, today: TODAY, t, drafts, addRoutine });
    expect(ok.saved).toEqual(["i1", "i1-s", "i2"]);
    expect(addRoutine.mock.calls[0][0].medicalCareItems[0].lastGiven).toBe("2026-11-01");
    addRoutine.mockRejectedValueOnce(new Error("no"));
    const bad = await saveDrafts([drafts[1]], { petId: 7, today: TODAY, t, drafts, addRoutine });
    expect(bad).toMatchObject({ saved: [], failed: ["i1-s"] });
  });
});
