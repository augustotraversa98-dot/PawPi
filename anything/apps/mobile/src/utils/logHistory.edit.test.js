// Editing a Historial entry: the fields offered, the date/time round trip and the "last edited" line.
import { historyEditFields, historyEditedLine, whenParts, whenPartsToIso } from "./logHistory";

const t = (key, v) => `${key}|${v?.date}|${v?.time}`;
const fmt = { date: () => "13 dic 2026", time: () => "19:40" };

describe("historyEditFields", () => {
  test("each kind offers what its logging form asks; water and quick checks only their time", () => {
    expect(historyEditFields({ type: "food", data: { meal_type: "dinner" } })).toEqual(["meal_type", "food_name", "amount"]);
    expect(historyEditFields({ type: "food", data: { meal_type: "water" } })).toEqual([]);
    expect(historyEditFields({ type: "walk" })).toEqual(["duration_minutes", "distance"]);
    expect(historyEditFields({ type: "general_check" })).toEqual([]);
  });
});

describe("historyEditedLine", () => {
  test("only for an edited entry", () => {
    expect(historyEditedLine({ editedAt: "2026-12-13T19:40:00Z" }, t, fmt)).toBe("health.logEdit.lastEdited|13 dic 2026|19:40");
    expect(historyEditedLine({}, t, fmt)).toBeNull();
    expect(historyEditedLine({ editedAt: "nope" }, t, fmt)).toBeNull();
  });
});

describe("whenParts / whenPartsToIso", () => {
  test("round trip in local time", () => {
    const d = new Date(2026, 11, 9, 21, 5);
    expect(whenParts(d.toISOString())).toEqual({ date: "2026-12-09", time: "21:05" });
    expect(whenPartsToIso({ date: "2026-12-09", time: "21:05" })).toBe(d.toISOString());
    expect(whenPartsToIso({ date: "", time: "21:05" })).toBeNull();
  });
});
