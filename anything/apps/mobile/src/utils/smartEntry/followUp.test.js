// The follow-up reader on the phone: the easy spoken answers are read here, for free; anything else returns null (→ /answer).

import { applyAnswer, chipsFor, openQuestions, readAnswerLocally } from "./followUp";
import { toDrafts } from "./review";

const TODAY = "2026-12-10"; // Thursday
const vaccine = { id: "i1", type: "vaccination", fields: { name: "antirrábica" } };
const reminder = { id: "i1-s", type: "reminder", fields: { title: "antirrábica", care_type: "vaccine", next_due: "2027-06-10", repeat: "yearly" }, confirmRepeat: true, linkedTo: "i1" };
const walk = { id: "i2", type: "health_log", fields: { log_kind: "walk", date: "2026-12-07", end_date: TODAY }, askDays: true };
const read = (text, q, draft) => readAnswerLocally(text, q, draft, { today: TODAY, chips: chipsFor(q, draft, { today: TODAY }) });

describe("past dates", () => {
  const q = { item_id: "i1", field: "date_given" };
  it.each([
    ["hoy", TODAY],
    ["ayer", "2026-12-09"],
    ["anteayer", "2026-12-08"],
    ["hace 3 días", "2026-12-07"],
    ["hace dos semanas", "2026-11-26"],
    ["el lunes", "2026-12-07"],
    ["el jueves pasado", "2026-12-03"],
    ["yesterday", "2026-12-09"],
    ["two days ago", "2026-12-08"],
  ])("%s → %s", (text, day) => expect(read(text, q, vaccine)).toBe(day));
  it("something else → null (the server reads it)", () => expect(read("el día del cumple de mi mamá", q, vaccine)).toBeNull());
});

describe("future dates", () => {
  const q = { item_id: "i3", field: "next_due" };
  const due = { id: "i3", type: "reminder", fields: { title: "x", care_type: "vaccine" } };
  it.each([
    ["dentro de 6 meses", "2027-06-10"],
    ["en un año", "2027-12-10"],
    ["in 3 months", "2027-03-10"],
    ["mañana", "2026-12-11"],
  ])("%s → %s", (text, day) => expect(read(text, q, due)).toBe(day));
});

describe("which days", () => {
  const q = { item_id: "i2", field: "days" };
  it("one chip per day of the period", () => expect(chipsFor(q, walk, { today: TODAY }).map((c) => c.value)).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", TODAY]));
  it.each([
    ["el lunes y el miércoles", ["2026-12-07", "2026-12-09"]],
    ["martes, jueves", ["2026-12-08", TODAY]],
    ["todos los días", ["2026-12-07", "2026-12-08", "2026-12-09", TODAY]],
    ["ayer y hoy", ["2026-12-09", TODAY]],
    ["monday and today", ["2026-12-07", TODAY]],
  ])("%s", (text, days) => expect(read(text, q, walk)).toEqual(days));
  it("two days → a period of those days; one day → a plain dated log", () => {
    expect(applyAnswer(walk, "days", ["2026-12-09", "2026-12-07"]).fields).toEqual({ log_kind: "walk", date: "2026-12-07", end_date: "2026-12-09", days: ["2026-12-07", "2026-12-09"] });
    expect(applyAnswer(walk, "days", ["2026-12-08"]).fields).toEqual({ log_kind: "walk", date: "2026-12-08" });
  });
});

describe("repeats or a single dose", () => {
  const q = { item_id: "i1-s", field: "repeat" };
  it("chips: the guess first, the usual repeats, and only once", () =>
    expect(chipsFor(q, reminder, { today: TODAY }).map((c) => c.value)).toEqual(["yearly", "every_6_months", "every_3_months", "once"]));
  it.each([
    ["una sola vez", "once"],
    ["es una sola dosis", "once"],
    ["cada 6 meses", "every_6_months"],
    ["una vez por año", "yearly"],
    ["every year", "yearly"],
  ])("%s → %s", (text, value) => expect(read(text, q, reminder)).toBe(value));
  it("once ('Única vez') or a repeat: confirmed and ticked", () => {
    expect(applyAnswer(reminder, "repeat", "once")).toMatchObject({ repeatConfirmed: true, selected: true, fields: { repeat: "once" } });
    expect(applyAnswer(reminder, "repeat", "every_6_months")).toMatchObject({ repeatConfirmed: true, selected: true, fields: { repeat: "every_6_months" } });
  });
});

describe("open questions", () => {
  const questions = [{ item_id: "i1", field: "date_given" }, { item_id: "i1-s", field: "repeat" }, { item_id: "i2", field: "days" }];
  it("only what is still unanswered and not skipped", () => {
    expect(openQuestions(questions, [vaccine, reminder, walk]).map((q) => q.item_id)).toEqual(["i1", "i1-s", "i2"]);
    const answered = [{ ...vaccine, fields: { ...vaccine.fields, date_given: TODAY } }, { ...reminder, repeatConfirmed: true }, walk];
    expect(openQuestions(questions, answered, { skipped: new Set(["i2:days"]) })).toEqual([]);
  });
});

it("times and names", () => {
  const visit = { id: "v", type: "vet_appointment", fields: { title: "Vet", appointment_date: "2026-12-12" } };
  expect(read("a las 8 y media de la noche", { item_id: "v", field: "appointment_time" }, visit)).toBe("20:30");
  expect(read("5pm", { item_id: "v", field: "appointment_time" }, visit)).toBe("17:00");
  expect(read("La séxtuple.", { item_id: "x", field: "name" }, { id: "x", type: "vaccination", fields: {} })).toBe("La séxtuple");
});

describe("something changed is saved where every log shows it", () => {
  const { buildSave } = require("./save");
  const t = (key) => ({ "trackers.shared.somethingChanged": "Algo cambió" })[key] || key;
  it("'tampoco come mucho': food with appetite low and the note starting with 'Algo cambió'", () => {
    const draft = { id: "i1", type: "health_log", petId: 9, fields: { log_kind: "food", appetite: "low", usual: "changed", notes: "Copete tampoco come mucho", date: TODAY } };
    const plan = buildSave(draft, { petId: 9, today: TODAY, t });
    expect(plan.url).toBe("/api/health/food-logs");
    expect(plan.body).toMatchObject({ appetite: "low", notes: "Algo cambió · Copete tampoco come mucho" });
  });
  it("'no está saliendo a correr': a walk log with the same marker", () => {
    const draft = { id: "i2", type: "health_log", petId: 9, fields: { log_kind: "walk", usual: "changed", notes: "no está saliendo a correr", date: TODAY } };
    const plan = buildSave(draft, { petId: 9, today: TODAY, t });
    expect(plan.url).toBe("/api/health/walk-logs");
    expect(plan.body.notes).toBe("Algo cambió · no está saliendo a correr");
  });
});

describe("a time frame instead of days: 'no sé qué días'", () => {
  const q = { item_id: "i2", field: "days" };
  it("read from 'no sé, varios días'; one entry dated the last day, the period kept for the note", () => {
    expect(read("no sé, varios días", q, walk)).toBe("unsure");
    const next = applyAnswer(walk, "days", "unsure");
    expect(next.fields).toEqual({ log_kind: "walk", date: TODAY, timeframe: { from: "2026-12-07", to: TODAY } });
    expect(next.selected).toBe(true);
    const { buildSave } = require("./save");
    const t = (key, p) => (key === "smartEntry.followUp.timeframeNote" ? `entre ${p.from} y ${p.to}` : key);
    const plan = buildSave({ ...next, petId: 9 }, { petId: 9, today: TODAY, t });
    expect(plan.url).toBe("/api/health/walk-logs");
    expect(plan.body.notes).toMatch(/^entre .+ y .+$/);
  });
});

describe("already on file (duplicate)", () => {
  const item = {
    id: "i1",
    type: "vaccination",
    confidence: "high",
    fields: { name: "antirrábica", date_given: "2026-12-09" },
    duplicate: { record_id: 41, name: "Antirrábica", date: "2026-12-09", by: "Ana", by_you: false, can_update: true },
  };
  const [draft] = toDrafts([item], TODAY, { petIds: [3] });
  const q = { item_id: "i1", field: "duplicate" };

  it("starts unticked and asks first; offers update only when the record can be updated", () => {
    expect(draft.selected).toBe(false);
    expect(draft.duplicate).toEqual({ recordId: 41, name: "Antirrábica", date: "2026-12-09", by: "Ana", byYou: false, canUpdate: true });
    expect(openQuestions([q], [draft])).toEqual([q]);
    expect(chipsFor(q, draft, { today: TODAY }).map((c) => c.value)).toEqual(["skip", "save", "update"]);
    const locked = { ...draft, duplicate: { ...draft.duplicate, canUpdate: false } };
    expect(chipsFor(q, locked, { today: TODAY }).map((c) => c.value)).toEqual(["skip", "save"]);
  });

  it("skip leaves it unticked and closes every question about it", () => {
    const next = applyAnswer(draft, "duplicate", "skip");
    expect(next.selected).toBe(false);
    expect(openQuestions([q, { item_id: "i1", field: "expires_on" }], [next])).toEqual([]);
  });

  it("save ticks it as a new record; update points the save at the record on file", () => {
    expect(applyAnswer(draft, "duplicate", "save")).toMatchObject({ duplicateChoice: "save", selected: true });
    expect(applyAnswer(draft, "duplicate", "save").updateOf).toBeUndefined();
    expect(applyAnswer(draft, "duplicate", "update")).toMatchObject({ duplicateChoice: "update", updateOf: 41, selected: true });
    const locked = { ...draft, duplicate: { ...draft.duplicate, canUpdate: false } };
    expect(applyAnswer(locked, "duplicate", "update")).toMatchObject({ duplicateChoice: "save" });
  });

  it.each([
    ["no, dejalo", "skip"],
    ["ya está, saltealo", "skip"],
    ["guardá otro igual", "save"],
    ["save another one", "save"],
    ["actualizalo", "update"],
    ["update it", "update"],
    ["mmm", null],
  ])("reads %s as %s", (said, expected) => {
    expect(read(said, q, draft)).toBe(expected);
  });
});
