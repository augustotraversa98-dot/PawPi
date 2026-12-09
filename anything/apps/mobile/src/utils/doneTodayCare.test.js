import {
  buildDoneTodayCare,
  careNoteHistory,
  careNoteText,
  withLiveCareNote,
  buildQuickWalkLogPayload,
} from "./doneTodayCare";

const NOW = new Date(2026, 5, 10, 20, 0);
const at = (d, h) => new Date(2026, 5, d, h, 0).toISOString();

const FOOD = [
  { id: 1, pet_id: 2, meal_type: "Cena", logged_at: at(10, 19), notes: "Dejó la mitad" },
  { id: 2, pet_id: 2, meal_type: "water", logged_at: at(10, 12) },
  { id: 3, pet_id: 2, meal_type: "cena", logged_at: at(9, 19), notes: "Comió todo" },
  { id: 4, pet_id: 3, meal_type: "Cena", logged_at: at(10, 19), notes: "Otro perro" },
  { id: 5, pet_id: 2, meal_type: "Desayuno", logged_at: at(8, 8), notes: "Otra comida" },
  { id: 6, pet_id: 2, meal_type: "Cena", logged_at: at(8, 19), notes: "Logged as usual" },
];
const WALKS = [
  { id: 10, pet_id: 2, start_time: at(10, 7), duration_minutes: 30, notes: null },
  { id: 11, pet_id: 2, start_time: at(9, 7), duration_minutes: 0, notes: "Tiró mucho" },
];

describe("careNoteText", () => {
  test("a person's note, trimmed; nothing for empty or the old auto text", () => {
    expect(careNoteText({ notes: "  hola " })).toBe("hola");
    expect(careNoteText({ notes: "" })).toBeNull();
    expect(careNoteText({ notes: "Logged as usual" })).toBeNull();
    expect(careNoteText({})).toBeNull();
  });
});

describe("buildDoneTodayCare", () => {
  test("today's meals (not water) and walks for this dog, newest first", () => {
    const list = buildDoneTodayCare(FOOD, WALKS, { petId: 2, now: NOW });
    expect(list.map((e) => e.key)).toEqual(["food:1", "walk:10"]);
    expect(list[0]).toMatchObject({ kind: "food", mealType: "Cena", note: "Dejó la mitad" });
    expect(list[1]).toMatchObject({ kind: "walk", durationMinutes: 30, note: null });
  });

  test("nothing logged: empty", () => {
    expect(buildDoneTodayCare(null, undefined, { petId: 2, now: NOW })).toEqual([]);
  });
});

describe("careNoteHistory", () => {
  test("earlier notes on the same meal (any case), newest first, without the entry itself or auto text", () => {
    const [entry] = buildDoneTodayCare(FOOD, WALKS, { petId: 2, now: NOW });
    expect(careNoteHistory(entry, FOOD, WALKS, { petId: 2 }).map((e) => e.note)).toEqual(["Comió todo"]);
  });

  test("walks: every earlier walk with a note", () => {
    const walk = buildDoneTodayCare(FOOD, WALKS, { petId: 2, now: NOW })[1];
    const h = careNoteHistory(walk, FOOD, WALKS, { petId: 2 });
    expect(h.map((e) => e.note)).toEqual(["Tiró mucho"]);
    expect(h[0].durationMinutes).toBeNull();
  });

  test("respects the limit", () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ id: 100 + i, pet_id: 2, start_time: at(1, i), notes: `n${i}` }));
    expect(careNoteHistory({ kind: "walk", id: 0 }, [], many, { petId: 2, limit: 3 })).toHaveLength(3);
  });
});

describe("withLiveCareNote", () => {
  test("follows the logs after a save", () => {
    const list = buildDoneTodayCare(FOOD, WALKS, { petId: 2, now: NOW });
    const stale = { ...list[1], note: null };
    const fresh = buildDoneTodayCare(FOOD, [{ ...WALKS[0], notes: "Nuevo" }, WALKS[1]], { petId: 2, now: NOW });
    expect(withLiveCareNote(fresh, stale).note).toBe("Nuevo");
    expect(withLiveCareNote([], stale)).toBe(stale);
    expect(withLiveCareNote(list, null)).toBeNull();
  });
});

describe("buildQuickWalkLogPayload", () => {
  test("an overdue walk is logged at its time; one marked early, now; with the routine's duration and pace", () => {
    const past = buildQuickWalkLogPayload(
      { petId: "2", scheduledAt: at(10, 7), walkDuration: 25, walkPace: "brisk" },
      { now: NOW },
    );
    expect(past).toEqual({ petId: "2", startTime: at(10, 7), durationMinutes: 25, pace: "brisk", notes: null, source: "manual" });
    const early = buildQuickWalkLogPayload({ petId: "2", scheduledAt: at(10, 22) }, { now: NOW });
    expect(early.startTime).toBe(NOW.toISOString());
    expect(early.durationMinutes).toBeNull();
    expect(early.pace).toBeNull();
  });
});
