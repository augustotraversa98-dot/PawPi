// TestFlight 1.0.7, item 2.2: after "all good", where does the owner add "he threw up 10 minutes later"?
import { buildDoneToday, doseAsReminder, buildFollowUpPayload, FOLLOW_UP_STATUS } from "./doneToday";

const NOW = new Date(2026, 11, 8, 21, 0, 0);
const at = (h, m) => new Date(2026, 11, 8, h, m, 0).toISOString();
const log = (over) => ({
  id: 1,
  pet_id: 2,
  routine_id: 16,
  medical_care_item_id: "med1",
  care_type: "medication",
  name: "Ibuprofeno",
  dose: "1",
  given_at: at(20, 0),
  status: "given",
  notes: null,
  created_at: at(20, 1),
  ...over,
});

test("today's doses, newest first, with every note added after them", () => {
  const list = buildDoneToday(
    [
      log({ id: 1 }),
      log({ id: 2, routine_id: 17, name: "Apoquel", given_at: at(8, 0) }),
      log({ id: 3, status: FOLLOW_UP_STATUS, notes: "Vomitó", created_at: at(20, 10), reaction_or_issue: { reaction: "yes" } }),
      log({ id: 4, given_at: new Date(2026, 11, 7, 20, 0).toISOString() }), // yesterday
      log({ id: 5, pet_id: 9 }), // another dog
    ],
    { petId: "2", now: NOW },
  );
  expect(list.map((d) => d.title)).toEqual(["Ibuprofeno", "Apoquel"]);
  expect(list[0].notes).toEqual([{ text: "Vomitó", reaction: "yes", at: at(20, 10) }]);
  expect(list[1].notes).toEqual([]);
});

test("a follow-up is a NEW log on the same dose (same routine, item and time), never an edit", () => {
  const [entry] = buildDoneToday([log({})], { petId: 2, now: NOW });
  const dose = doseAsReminder(entry);
  expect(buildFollowUpPayload(dose, { notes: "  Vomitó 10 min después ", reaction: "yes" })).toEqual({
    petId: 2,
    routineId: 16,
    medicalCareItemId: "med1",
    careType: "medication",
    name: "Ibuprofeno",
    dose: "1",
    givenAt: at(20, 0),
    status: "follow_up",
    notes: "Vomitó 10 min después",
    reactionOrIssue: { followUp: true, reaction: "yes" },
  });
});

// TestFlight 1.0.7 (12-09): "Add a note" opened an empty sheet, so "Todo ok" written earlier looked lost and was typed
// again. The sheet now gets the dose's saved notes.
describe("notesForDose", () => {
  const { notesForDose, doseAsReminder } = require("./doneToday");
  const entry = {
    key: "k",
    log: { pet_id: 1, routine_id: 7, medical_care_item_id: 3, name: "Heartworm", given_at: "2026-12-09T12:00:00.000Z" },
    givenAt: "2026-12-09T12:00:00.000Z",
    notes: [{ text: "Todo ok", reaction: "no", at: "2026-12-09T12:05:00.000Z" }],
  };

  test("a dose from Today carries its notes", () => {
    expect(notesForDose(doseAsReminder(entry), [])).toEqual(entry.notes);
  });

  test("a dose from a bell row is matched to its Done-today entry", () => {
    const fromBell = { routineId: 7, medicalCareItemId: 3, scheduledAt: "2026-12-09T12:00:00.000Z" };
    expect(notesForDose(fromBell, [entry])).toEqual(entry.notes);
    expect(notesForDose({ ...fromBell, routineId: 8 }, [entry])).toEqual([]);
    expect(notesForDose(null, [entry])).toEqual([]);
  });
});
