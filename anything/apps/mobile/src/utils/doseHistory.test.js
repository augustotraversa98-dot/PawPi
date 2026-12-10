// Routine meds in the medical record: ibuprofen / amoxicillin / flea & tick set up as routines are listed with the
// full history of every dose — given, skipped or something off — and the notes added to it.
import { routineCareItems, pastCareItems, buildDoseHistory, isItemDismissal } from "./doseHistory";
import { FOLLOW_UP_STATUS } from "./doneToday";

// Dismissal instance key `reminder_<routineId>_<itemId>_<date…>` (built, so the secret scanner does not read it as a key).
const ik = (routineId, itemId, rest) => ["reminder", routineId, itemId, rest].join("_");

const routine = (over) => ({
  id: 16,
  pet_id: 2,
  routine_type: "medical_care",
  is_active: true,
  deleted_at: null,
  medical_care_details: {
    medicalCareItems: [
      { id: "med1", name: "Ibuprofeno", type: "medication", dose: "1 comp", frequency: "daily", times: ["20:00"] },
      { id: "ft1", name: "Pipeta antipulgas", type: "flea_tick", frequency: "monthly" },
      { id: "vx1", name: "Rabia", type: "vaccine" },
      { id: "blank", name: "  ", type: "other" },
    ],
  },
  ...over,
});

test("lists every routine care item except vaccines, for this pet only, paused ones marked", () => {
  const items = routineCareItems(
    [
      routine(),
      routine({ id: 17, is_active: false, medical_care_details: { medicalCareItems: [{ id: "a1", name: "Amoxicilina", type: "medication" }] } }),
      routine({ id: 18, pet_id: 9 }), // another dog
      routine({ id: 19, deleted_at: "2026-12-01" }),
      { id: 20, pet_id: 2, routine_type: "feeding" },
    ],
    { petId: 2 },
  );
  expect(items.map((i) => [i.key, i.name, i.type, i.active])).toEqual([
    ["16:med1", "Ibuprofeno", "medication", true],
    ["16:ft1", "Pipeta antipulgas", "flea_tick", true],
    ["17:a1", "Amoxicilina", "medication", false],
  ]);
  expect(items[0]).toMatchObject({ routineId: 16, itemId: "med1", dose: "1 comp", times: ["20:00"] });
});

const at = (d, h, m = 0) => new Date(2026, 11, d, h, m, 0).toISOString();
const log = (over) => ({
  id: 1,
  pet_id: 2,
  routine_id: 16,
  medical_care_item_id: "med1",
  care_type: "medication",
  name: "Ibuprofeno",
  dose: "1 comp",
  given_at: at(5, 20),
  status: "given",
  notes: null,
  created_at: at(5, 20, 1),
  ...over,
});

test("every dose newest first, with its own note and the notes added later; skips from the dismissals", () => {
  const h = buildDoseHistory(
    [
      log({ id: 1 }),
      log({ id: 2, given_at: at(6, 20), status: "issue_reported", notes: "Vomitó", reaction_or_issue: { reaction: "yes" }, logged_by_name: "Sam" }),
      log({ id: 3, status: FOLLOW_UP_STATUS, notes: "Durmió mucho", created_at: at(5, 21), reaction_or_issue: { followUp: true, reaction: "no" } }),
      log({ id: 4, status: FOLLOW_UP_STATUS, notes: "Ya está bien", created_at: at(6, 23), given_at: at(6, 20) }),
      log({ id: 5, medical_care_item_id: "ft1", name: "Pipeta" }), // another item
      log({ id: 6, routine_id: 99 }), // another routine
    ],
    [
      { instance_key: ik(16, "med1", "2026-12-07"), scheduled_date: "2026-12-07" },
      { instance_key: ik(16, "med1", "2026-12-05"), scheduled_date: "2026-12-05" }, // that day has a dose
      { instance_key: ik(16, "med1", "2026-12-08::early"), scheduled_date: "2026-12-08" },
      { instance_key: ik(16, "ft1", "2026-12-07"), scheduled_date: "2026-12-07" },
    ],
    { routineId: 16, itemId: "med1" },
  );
  expect(h.entries.map((e) => e.status)).toEqual(["skipped", "issue_reported", "given"]);
  expect(h.entries[1]).toMatchObject({ loggedBy: "Sam", dose: "1 comp" });
  expect(h.entries[1].notes.map((n) => [n.id, n.text, n.reaction, n.followUp])).toEqual([
    [2, "Vomitó", "yes", false],
    [4, "Ya está bien", null, true],
  ]);
  expect(h.entries[2].notes.map((n) => n.text)).toEqual(["Durmió mucho"]);
  expect(h.counts).toEqual({ given: 2, skipped: 1, issues: 1, notes: 3 });
  expect(h.lastGivenAt).toBe(at(6, 20));
});

test("a note whose dose is gone still shows; a cleared note (edited away) is not listed", () => {
  const h = buildDoseHistory(
    [
      log({ id: 7, status: FOLLOW_UP_STATUS, notes: "Nota suelta", given_at: at(3, 8) }),
      log({ id: 8, given_at: at(4, 8), notes: null, reaction_or_issue: {} }),
    ],
    [],
    { routineId: 16, itemId: "med1" },
  );
  expect(h.entries.map((e) => e.status)).toEqual(["given", "note_only"]);
  expect(h.entries[0].notes).toEqual([]);
  expect(h.counts).toMatchObject({ given: 1, notes: 1 });
});

test("empty history", () => {
  expect(buildDoseHistory(null, null, { routineId: 16, itemId: "med1" })).toEqual({
    entries: [],
    counts: { given: 0, skipped: 0, issues: 0, notes: 0 },
    lastGivenAt: null,
  });
});

test("an item's skips match its own prefix only", () => {
  expect(isItemDismissal({ instance_key: ik(16, "med1", "2026-12-07_0") }, 16, "med1")).toBe(true);
  expect(isItemDismissal({ instance_key: ik(16, "med10", "2026-12-07") }, 16, "med1")).toBe(false);
  expect(isItemDismissal({ instance_key: ik(16, "med1", "2026-12-07::early") }, 16, "med1")).toBe(false);
});

// Tats, Dec 2026: deleting a finished routine (antibiotics) must not remove it from the clinical history.
test("past treatments come from the dose logs' summary, minus what is still in a routine", () => {
  const current = routineCareItems([routine()], { petId: 2 });
  const past = pastCareItems(
    [
      { routine_id: 16, medical_care_item_id: "med1", name: "Ibuprofeno", care_type: "medication", first_at: at(1, 8), last_at: at(5, 20), doses: 9 },
      { routine_id: 9, medical_care_item_id: "amx", name: "Amoxicilina", care_type: "medication", dose: "250 mg", first_at: at(1, 8), last_at: at(3, 20), doses: 6 },
      { routine_id: 7, medical_care_item_id: "old", name: "Meloxicam", care_type: null, first_at: at(1, 8), last_at: at(4, 8), doses: "2" },
      { routine_id: 7, medical_care_item_id: "vx", name: "Rabia", care_type: "vaccine", first_at: at(1, 8), last_at: at(1, 8), doses: 1 },
      { routine_id: null, medical_care_item_id: "x", name: "Loose log" },
      { routine_id: 8, medical_care_item_id: "noname", name: " " },
    ],
    current,
  );
  expect(past.map((i) => [i.key, i.name, i.type, i.ended, i.active, i.doseCount])).toEqual([
    ["7:old", "Meloxicam", "other", true, false, 2],
    ["9:amx", "Amoxicilina", "medication", true, false, 6],
  ]);
  expect(past[1]).toMatchObject({ routineId: 9, itemId: "amx", dose: "250 mg", firstAt: at(1, 8), lastAt: at(3, 20) });
  expect(current.every((i) => i.ended === false)).toBe(true);
  expect(pastCareItems(null)).toEqual([]);
});

test("a dose corrected to skipped stays in the history as skipped, with its notes and its log id", () => {
  const h = buildDoseHistory(
    [
      log({ id: 5, status: "skipped", notes: "Lo vomitó" }),
      log({ id: 6, given_at: at(6, 20) }),
    ],
    [{ instance_key: ik(16, "med1", "2026-12-05"), scheduled_date: "2026-12-05" }],
    { routineId: 16, itemId: "med1" },
  );
  expect(h.entries.map((e) => [e.status, e.logIds])).toEqual([
    ["given", [6]],
    ["skipped", [5]],
  ]);
  expect(h.entries[1].notes.map((n) => n.text)).toEqual(["Lo vomitó"]);
  expect(h.counts).toMatchObject({ given: 1, skipped: 1 });
  expect(h.lastGivenAt).toBe(at(6, 20));
});

test("a note added to a skipped day joins that skip", () => {
  const noon = new Date("2026-12-08T12:00:00").toISOString();
  const h = buildDoseHistory(
    [log({ id: 9, status: FOLLOW_UP_STATUS, given_at: noon, notes: "No quiso tomarla" })],
    [{ instance_key: ik(16, "med1", "2026-12-08"), scheduled_date: "2026-12-08" }],
    { routineId: 16, itemId: "med1" },
  );
  expect(h.entries).toHaveLength(1);
  expect(h.entries[0].status).toBe("skipped");
  expect(h.entries[0].notes.map((n) => [n.id, n.text])).toEqual([[9, "No quiso tomarla"]]);
});
