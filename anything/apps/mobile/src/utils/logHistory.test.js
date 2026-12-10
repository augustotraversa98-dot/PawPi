import {
  groupHistory,
  historyTitle,
  historyDetail,
  historyNote,
  historyIcon,
  historyAsCareEntry,
} from "./logHistory";

const t = (key, opts) => (opts?.defaultValue && key.startsWith("x") ? opts.defaultValue : key);
const at = (d, h) => new Date(2026, 5, d, h, 0).toISOString();

const ENTRIES = [
  { type: "food", id: 1, at: at(10, 21), notes: "Dejó la mitad", data: { meal_type: "Cena" } },
  { type: "walk", id: 2, at: at(10, 8), notes: null, data: { duration_minutes: 30, distance: 2.5 } },
  { type: "poo", id: 3, at: at(9, 9), notes: "Con moco", data: { shape: "soft" } },
  { type: "food", id: 4, at: at(9, 8), notes: "Logged as usual", data: { meal_type: "breakfast" } },
  { type: "weight", id: 5, at: at(8, 10), notes: null, data: { weight: 12.5, weight_unit: "kg" } },
];

describe("groupHistory", () => {
  test("by local day, newest day first, newest entry first", () => {
    const g = groupHistory(ENTRIES);
    expect(g.map((x) => x.day)).toEqual(["2026-06-10", "2026-06-09", "2026-06-08"]);
    expect(g[0].entries.map((e) => e.id)).toEqual([1, 2]);
  });

  test("filters by group", () => {
    expect(groupHistory(ENTRIES, "walk").flatMap((g) => g.entries.map((e) => e.id))).toEqual([2]);
    expect(groupHistory(ENTRIES, "bathroom").flatMap((g) => g.entries.map((e) => e.id))).toEqual([3]);
    expect(groupHistory(ENTRIES, "other").flatMap((g) => g.entries.map((e) => e.id))).toEqual([5]);
    expect(groupHistory([], "food")).toEqual([]);
  });
});

describe("labels", () => {
  test("a meal shows its meal: a routine's name as is, a Track key in words, water as water", () => {
    expect(historyTitle(ENTRIES[0], t)).toBe("Cena");
    expect(historyTitle(ENTRIES[3], t)).toBe("trackers.foodWater.mealTypes.breakfast");
    expect(historyTitle({ type: "food", data: { meal_type: "water" } }, t)).toBe("health.logHistory.types.water");
    expect(historyIcon({ type: "food", data: { meal_type: "water" } })).toBe("💧");
    expect(historyTitle(ENTRIES[1], t)).toBe("health.logHistory.types.walk");
  });

  test("details are numbers and names only", () => {
    expect(historyDetail(ENTRIES[1])).toBe("30 min · 2.5 km");
    expect(historyDetail(ENTRIES[4])).toBe("12.5 kg");
    expect(historyDetail(ENTRIES[2])).toBe("");
    expect(historyDetail({ type: "vomit", data: { number_of_episodes: 3 } })).toBe("×3");
  });

  test("the old auto text is not a note", () => {
    expect(historyNote(ENTRIES[3])).toBeNull();
    expect(historyNote(ENTRIES[2])).toBe("Con moco");
  });

  test("as a note-sheet entry", () => {
    expect(historyAsCareEntry(ENTRIES[2])).toEqual({ key: "poo:3", kind: "poo", id: 3, at: ENTRIES[2].at, note: "Con moco" });
    expect(historyAsCareEntry(null)).toBeNull();
  });
});
