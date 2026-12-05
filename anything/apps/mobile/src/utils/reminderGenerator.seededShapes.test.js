// Stored routine rows that today's forms do not write (QA on the Alex Rivera account, 2026-12-05):
//   • a medical-care item of type "preventive" (flea & tick, heartworm) said "Medical care due";
//   • a medication routine whose details hold the medicine as `name` read "Medication", not "Apoquel".
import { generateRemindersFromRoutine } from "./reminderGenerator";
import { medicationNameOf } from "@/store/routinesStore";

const NOW = new Date(2026, 11, 5, 6, 0, 0);
beforeEach(() => jest.useFakeTimers().setSystemTime(NOW));
afterEach(() => jest.useRealTimers());

const preventive = {
  id: "35",
  petId: "6",
  type: "medical_care",
  isActive: true,
  notificationEnabled: true,
  frequency: "monthly",
  medicalCareItems: [
    { id: "flea-tick", name: "Flea & Tick Prevention", type: "preventive", nextDue: "2026-08-05", frequency: "monthly", reminderEnabled: true },
  ],
};

it("a monthly preventive item rings once a month, on its due day, as preventive care", () => {
  const reminders = generateRemindersFromRoutine(preventive, 40);
  const days = reminders.map((r) => new Date(r.scheduledAt).getDate());
  expect(days).toEqual([5, 5]); // Dec 5 and Jan 5 — never daily
  expect(reminders[0].title).toBe("Flea & Tick Prevention");
  expect(reminders[0].description).toBe("Preventive care due");
});

it("reads the medicine's name from either stored key", () => {
  expect(medicationNameOf({ medicationName: "Apoquel" })).toBe("Apoquel");
  expect(medicationNameOf({ name: "Apoquel", dose: "16mg" })).toBe("Apoquel");
  expect(medicationNameOf({ medicationName: "A", name: "B" })).toBe("A");
  expect(medicationNameOf(null)).toBeUndefined();
});

it("a medication routine with the name shows it in its reminder", () => {
  const reminders = generateRemindersFromRoutine(
    { id: "36", petId: "6", type: "medication", isActive: true, notificationEnabled: true, frequency: "daily", times: ["09:00"], dose: "16mg", medicationName: medicationNameOf({ name: "Apoquel" }) },
    2,
  );
  expect(reminders[0].title).toBe("Apoquel");
  expect(reminders[0].description).toBe("16mg - Take medication");
});
