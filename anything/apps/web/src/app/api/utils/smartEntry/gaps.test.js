// Which gap PawPi raises first. The rules are written down here so an opening is the same for two owners with the same
// pet, and so a late dose is never second to a missing walk routine.

import { describe, it, expect } from "vitest";
import { rankGaps, leadGapLine, monthsOld, GAP_ORDER, YOUNG_MONTHS } from "./gaps";
import { LABEL } from "./converse";

const TODAY = "2026-12-14";
const ADULT = { name: "Mango", species: "dog", birthday: "2020-03-01" };
const PUPPY = { name: "Mango", species: "dog", birthday: "2026-08-01" };

/** A file with every topic absent, then whatever the test puts on it. */
const file = (over = {}) => {
  const out = {};
  for (const key of GAP_ORDER) out[key] = { known: false };
  return { ...out, ...over };
};
const full = (over = {}) => {
  const out = {};
  for (const key of GAP_ORDER) out[key] = { known: true };
  return { ...out, ...over };
};
const topicsOf = (gaps) => gaps.map((g) => g.topic);

describe("rankGaps", () => {
  it("an empty file is ranked by what a vet asks for first", () => {
    expect(topicsOf(rankGaps({ pet: ADULT, topics: file(), today: TODAY }))).toEqual([...GAP_ORDER]);
  });

  it("a pet still on its first course leads with the core series, not rabies", () => {
    const young = topicsOf(rankGaps({ pet: PUPPY, topics: file(), today: TODAY }));
    expect(young[0]).toBe("core_vaccine");
    expect(young[1]).toBe("rabies");
    expect(monthsOld(PUPPY, TODAY)).toBeLessThan(YOUNG_MONTHS);
  });

  it("a dose that is already late beats anything absent, longest overdue first", () => {
    const gaps = rankGaps({
      pet: ADULT,
      today: TODAY,
      topics: file({
        rabies: { known: true, due: "2026-12-01" }, // 13 days late
        flea_tick: { known: true, due: "2026-06-01" }, // ~6 months late
      }),
    });
    expect(topicsOf(gaps).slice(0, 2)).toEqual(["flea_tick", "rabies"]);
    expect(gaps[0]).toEqual({ topic: "flea_tick", why: "overdue", due: "2026-06-01" });
    // Then what is absent, in the usual order.
    expect(topicsOf(gaps).slice(2)).toEqual(["core_vaccine", "weight", "deworming", "food", "walks"]);
  });

  it("a due date still ahead is not a gap", () => {
    expect(rankGaps({ pet: ADULT, topics: full({ rabies: { known: true, due: "2027-03-01" } }), today: TODAY })).toEqual([]);
  });

  it("a due date today is not late", () => {
    expect(rankGaps({ pet: ADULT, topics: full({ rabies: { known: true, due: TODAY } }), today: TODAY })).toEqual([]);
  });

  it("allergies, conditions and medications are never a gap (nothing on file is the normal answer)", () => {
    const gaps = rankGaps({
      pet: ADULT,
      today: TODAY,
      topics: full({ allergies: { known: false }, conditions: { known: false }, medications: { known: false } }),
    });
    expect(gaps).toEqual([]);
  });

  it("a topic the file does not carry at all is skipped, not guessed", () => {
    expect(topicsOf(rankGaps({ pet: ADULT, topics: { rabies: { known: false } }, today: TODAY }))).toEqual(["rabies"]);
    expect(rankGaps({ pet: ADULT, topics: null, today: TODAY })).toEqual([]);
    expect(rankGaps({ pet: null, topics: undefined, today: TODAY })).toEqual([]);
  });

  it("a pet whose age the file does not say is ranked as an adult", () => {
    expect(topicsOf(rankGaps({ pet: { name: "Mango" }, topics: file(), today: TODAY }))).toEqual([...GAP_ORDER]);
  });
});

describe("monthsOld", () => {
  it("reads a birthday, an estimate in months, or an age in years", () => {
    expect(monthsOld({ birthday: "2026-06-14" }, TODAY)).toBe(6);
    expect(monthsOld({ age_estimate_months: 7 }, TODAY)).toBe(7);
    expect(monthsOld({ age_years: 3 }, TODAY)).toBe(36);
    expect(monthsOld({ birthday: "not a date" }, TODAY)).toBe(null);
    expect(monthsOld(null, TODAY)).toBe(null);
  });
});

describe("leadGapLine", () => {
  it("names the overdue dose, its due date and the reminder", () => {
    const line = leadGapLine([{ topic: "rabies", why: "overdue", due: "2026-12-01" }], LABEL);
    expect(line).toContain("Rabies vaccine");
    expect(line).toContain("OVERDUE");
    expect(line).toContain("2026-12-01");
    expect(line).toContain("reminder");
  });

  it("names the missing topic and where to start", () => {
    const line = leadGapLine([{ topic: "weight", why: "missing" }], LABEL);
    expect(line).toContain("Weight");
    expect(line).toContain("nothing on file");
    expect(line).not.toContain("OVERDUE");
  });

  it("is nothing at all when the file has no gap", () => {
    expect(leadGapLine([], LABEL)).toBe(null);
    expect(leadGapLine(null, LABEL)).toBe(null);
    expect(leadGapLine([{ topic: "not_a_topic", why: "missing" }], LABEL)).toBe(null);
  });
});
