// The guided catch-up plan: ask only what is missing, re-ask what is overdue, offer a reminder for a due date with none.
import { firstNameOf, planCatchUp, reminderRoutine } from "./catchUp";

const topics = ["rabies", "deworming", "flea_tick", "food", "weight"];

test("first name: the first word; nothing for a blank name or an e-mail used as a name", () => {
  expect(firstNameOf("Augusto Traversa")).toBe("Augusto");
  expect(firstNameOf("  Tats ")).toBe("Tats");
  expect(firstNameOf("")).toBeNull();
  expect(firstNameOf(undefined)).toBeNull();
  expect(firstNameOf("a@b.com")).toBeNull();
});

test("nothing known (or the read failed): every question, nothing to say", () => {
  expect(planCatchUp(topics, null, "2026-12-11")).toEqual({ known: [], ask: topics, overdue: [], remind: [] });
});

test("known topics are said, not asked; overdue doses are asked again; a due date without a reminder is offered one", () => {
  const plan = planCatchUp(
    topics,
    {
      rabies: { known: true, last: "2025-01-01", due: "2026-01-01" },
      deworming: { known: true, last: "2026-11-01", due: "2027-02-01", reminder: false },
      flea_tick: { known: true, last: "2026-12-01", due: "2027-01-01", reminder: true },
      food: { known: true, count: 1 },
      weight: { known: false },
    },
    "2026-12-11",
  );
  expect(plan.known.map((k) => k.topic)).toEqual(["rabies", "deworming", "flea_tick", "food"]);
  expect(plan.ask).toEqual(["rabies", "weight"]);
  expect(plan.overdue).toEqual(["rabies"]);
  expect(plan.remind).toEqual([{ topic: "deworming", due: "2027-02-01" }]);
});

test("the one-tap reminder is a Medical Care routine of the right care type, repeating as usual", () => {
  const routine = reminderRoutine(7, "flea_tick", "2027-01-01", "Flea and tick");
  expect(routine).toMatchObject({ type: "medical_care", petId: 7, notificationEnabled: true });
  expect(routine.medicalCareItems[0]).toMatchObject({ type: "flea_tick", name: "Flea and tick", nextDue: "2027-01-01", frequency: "monthly", reminderTiming: "on_due" });
});
