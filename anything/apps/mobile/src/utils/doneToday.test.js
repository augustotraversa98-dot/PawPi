// TestFlight 1.0.7, item 2.2: after "all good", where does the owner add "he threw up 10 minutes later"?
import { buildDoneToday, doseAsReminder, buildFollowUpPayload, withLiveNotes, FOLLOW_UP_STATUS } from "./doneToday";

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
  expect(list[0].notes).toEqual([{ id: 3, followUp: true, text: "Vomitó", reaction: "yes", at: at(20, 10) }]);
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

test("the dose handed to Add a note carries the notes already saved, so the sheet can show them", () => {
  const [entry] = buildDoneToday(
    [log({ notes: "Todo ok", reaction_or_issue: { reaction: "no" } })],
    { petId: 2, now: NOW },
  );
  expect(doseAsReminder(entry).savedNotes).toEqual([{ id: 1, followUp: false, text: "Todo ok", reaction: "no", at: at(20, 1) }]);
});

test("the note sheet follows the logs after an edit or delete (withLiveNotes)", () => {
  const before = buildDoneToday(
    [log({ id: 1, notes: "Todo ok" }), log({ id: 3, status: FOLLOW_UP_STATUS, notes: "Vomitó", created_at: at(20, 10) })],
    { petId: "2", now: NOW },
  );
  const dose = doseAsReminder(before[0]);
  expect(dose.savedNotes.map((n) => n.id)).toEqual([1, 3]);
  // The follow-up (id 3) was deleted: the open sheet must drop it.
  const after = buildDoneToday([log({ id: 1, notes: "Todo ok" })], { petId: "2", now: NOW });
  expect(withLiveNotes(after, dose).savedNotes.map((n) => n.id)).toEqual([1]);
  // Opened from a bell row (routine + item + time).
  expect(
    withLiveNotes(after, { id: "reminder_x", routineId: 16, medicalCareItemId: "med1", scheduledAt: at(20, 0) }).savedNotes,
  ).toHaveLength(1);
  expect(withLiveNotes(after, null)).toBeNull();
});
