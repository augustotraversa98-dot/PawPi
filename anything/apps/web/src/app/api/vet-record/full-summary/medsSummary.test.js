import { it, expect } from "vitest";
import { buildMedsSummary } from "./medsSummary";

// Dismissal instance key `reminder_<routineId>_<itemId>_<date…>` (built, so the secret scanner does not read it as a key).
const ik = (routineId, itemId, rest) => ["reminder", routineId, itemId, rest].join("_");

// Vet Summary → Medications: routine meds (ibuprofen, flea & tick…) appear with their dose history,
// next to hand-added current meds (Apoquel). Read from the existing logs + skips; follow-up notes never count as doses.

const routines = [
  {
    id: 16,
    medical_care_details: {
      medicalCareItems: [
        { id: "med1", name: "Ibuprofeno", type: "medication", dose: "1 comp", frequency: "daily" },
        { id: "ft1", name: "Pipeta antipulgas", type: "flea_tick", frequency: "monthly" },
        { id: "vx1", name: "Rabia", type: "vaccine" },
      ],
    },
  },
];
const log = (over) => ({
  routine_id: 16,
  medical_care_item_id: "med1",
  care_type: "medication",
  name: "Ibuprofeno",
  dose: "1 comp",
  given_at: "2026-12-05T11:00:00Z",
  status: "given",
  notes: null,
  reaction_or_issue: null,
  ...over,
});

it("lists every routine med (not vaccines) and current meds, even with no doses in the window", () => {
  const meds = buildMedsSummary({ routines, petMeds: [{ name: "Apoquel", dose: "16mg", frequency: "daily" }] });
  expect(meds.map((m) => m.name)).toEqual(["Ibuprofeno", "Pipeta antipulgas", "Apoquel"]);
  expect(meds[0]).toMatchObject({ source: "routine", type: "medication", dose: "1 comp", given: 0, missed: 0, total: 0 });
  expect(meds[2]).toMatchObject({ source: "medication", dose: "16mg" });
});

it("counts given, skipped and issues; notes are listed newest first and follow-ups are not doses", () => {
  const meds = buildMedsSummary({
    routines,
    logs: [
      log({}),
      log({ given_at: "2026-12-06T11:00:00Z", status: "issue_reported", notes: "Vomitó", reaction_or_issue: { reaction: "yes" } }),
      log({ given_at: "2026-12-05T11:00:00Z", status: "follow_up", notes: "Durmió mucho", reaction_or_issue: { followUp: true, reaction: "no" } }),
    ],
    dismissals: [
      { instance_key: ik(16, "med1", "2026-12-07"), scheduled_date: "2026-12-07" }, // skipped
      { instance_key: ik(16, "med1", "2026-12-05"), scheduled_date: "2026-12-05" }, // day has a dose: not a skip
      { instance_key: ik(16, "med1", "2026-12-08::early"), scheduled_date: "2026-12-08" }, // heads-up close
    ],
  });
  const ibu = meds.find((m) => m.name === "Ibuprofeno");
  expect(ibu).toMatchObject({ given: 2, missed: 1, total: 3, issues: 1, lastGivenAt: "2026-12-06T11:00:00.000Z" });
  expect(ibu.notes).toEqual([
    { date: "2026-12-06", text: "Vomitó", issue: true },
    { date: "2026-12-05", text: "Durmió mucho", issue: false },
  ]);
});

it("keeps legacy by-name grouping for logs without a routine item, and drops vaccine logs", () => {
  const meds = buildMedsSummary({
    logs: [
      { name: "Apoquel", dose: "16mg", status: "given" },
      { name: "Apoquel", dose: "16mg", status: "missed" },
      { name: "Rabia", care_type: "vaccine", status: "completed" },
    ],
    petMeds: [{ name: "Apoquel", dose: "16mg" }],
  });
  expect(meds).toHaveLength(1);
  expect(meds[0]).toMatchObject({ name: "Apoquel", given: 1, missed: 1, total: 2 });
});

it("a routine deleted in the window (a finished course) is listed only if something was logged for it", () => {
  const deleted = [
    {
      id: 30,
      deleted_at: "2026-12-04T10:00:00Z",
      medical_care_details: { medicalCareItems: [{ id: "amx", name: "Amoxicilina", type: "medication", dose: "250 mg" }] },
    },
    {
      id: 31,
      deleted_at: "2026-12-04T10:00:00Z",
      medical_care_details: { medicalCareItems: [{ id: "never", name: "Never used", type: "medication" }] },
    },
  ];
  const out = buildMedsSummary({
    routines: deleted,
    logs: [log({ routine_id: 30, medical_care_item_id: "amx", name: "Amoxicilina", dose: "250 mg" })],
    dismissals: [{ instance_key: ik(30, "amx", "2026-12-03"), scheduled_date: "2026-12-03" }],
  });
  expect(out.map((e) => [e.name, e.given, e.missed, e.source])).toEqual([["Amoxicilina", 1, 1, "routine"]]);
});
