import i18n from "@/i18n";
import { summaryToText } from "./vetSummaryText";

const summary = {
  pet: { name: "Rex", breed: "Lab" },
  range: { from: "2026-06-01", to: "2026-06-18" },
  food: { count: 6, lowAppetiteCount: 2 },
  poo: { count: 5, abnormalCount: 1 },
  pee: { count: 4, concernCount: 0 },
  vomit: { episodes: 2 },
  weight: { series: [{ weight: 50, unit: "lbs" }, { weight: 46, unit: "lbs" }] },
  walks: { count: 3, totalMinutes: 90 },
  photoChecks: { count: 4 },
  meds: [{ name: "Apoquel", dose: "16mg", given: 6, total: 7 }],
  generalChecks: { count: 2, areasChanged: ["ears", "paws"] },
  conditions: [{ condition: "Arthritis" }],
  allergies: [{ allergen: "Chicken" }],
};

it("renders a clean, non-diagnostic text block with the disclaimer", () => {
  const flags = [{ title: "Weight is trending down", detail: "about 8%" }];
  const text = summaryToText(summary, flags, ["Is the weight loss a concern?", ""]);
  expect(text).toContain("PawPi Vet Summary — Rex");
  expect(text).toContain("Period: 2026-06-01 → 2026-06-18");
  expect(text).toContain("Worth discussing with your vet:");
  expect(text).toContain("Weight is trending down — about 8%");
  expect(text).toContain("Weight: 50lbs → 46lbs");
  expect(text).toContain("Quick checks: 2 (changed: Ears, Paws)");
  expect(text).toContain("Apoquel (16mg): 6/7 doses given");
  expect(text).toContain("Arthritis");
  expect(text).toContain("Allergy: Chicken");
  expect(text).toContain("Is the weight loss a concern?");
  expect(text).toMatch(/does not diagnose/);
});

it("is empty-safe", () => {
  expect(summaryToText(null)).toBe("");
  const text = summaryToText({ pet: { name: "X" }, range: { from: "a", to: "b" } }, [], []);
  expect(text).toContain("PawPi Vet Summary — X");
});

it("shows a legacy \"lb\" weigh-in as lbs", () => {
  const legacy = { ...summary, weight: { series: [{ weight: 50, unit: "lb" }, { weight: 46, unit: "lbs" }] } };
  expect(summaryToText(legacy)).toContain("Weight: 50lbs → 46lbs");
});

it("names the breed in the app's language, and keeps an unlisted one as stored", async () => {
  await i18n.changeLanguage("es");
  const lines = (breed) => summaryToText({ ...summary, pet: { name: "Rex", breed } }).split("\n");
  expect(lines("Poodle")).toContain("Caniche");
  expect(lines("Mixed Breed")).toContain("Mestizo");
  expect(lines("Beagle")).toContain("Beagle");
  expect(lines("Perro de la cuadra")).toContain("Perro de la cuadra");
  await i18n.changeLanguage("en");
  expect(lines("Poodle")).toContain("Poodle");
});

it("lists routine meds with skips, issues and dose notes, and meds with no doses in the period", () => {
  const text = summaryToText({
    ...summary,
    meds: [
      { name: "Ibuprofeno", dose: "1 comp", given: 4, missed: 1, issues: 1, total: 5, notes: [{ date: "2026-06-12", text: "Vomitó", issue: true }] },
      { name: "Pipeta antipulgas", dose: null, given: 0, missed: 0, issues: 0, total: 0, notes: [] },
    ],
  });
  expect(text).toContain("• Ibuprofeno (1 comp): 4/5 doses given, 1 skipped, 1 with issues");
  expect(text).toContain("   - Note, 2026-06-12: Vomitó");
  expect(text).toContain("• Pipeta antipulgas: no doses logged in this period");
});

// The owner's notes on meals, walks and other logs reach the text the owner shares with the vet (Tats, Dec 2026).
it("lists the owner's notes with the kind of log and its day", () => {
  const at = new Date(2026, 5, 11, 10, 0).toISOString();
  const text = summaryToText({ ...summary, ownerNotes: [{ type: "walk", at, text: "Tiró mucho" }] });
  expect(text).toContain("Owner's notes:");
  expect(text).toContain("• Walk, 2026-06-11: Tiró mucho");
});

it("no owner notes: no section", () => {
  expect(summaryToText(summary)).not.toContain("Owner's notes:");
});
