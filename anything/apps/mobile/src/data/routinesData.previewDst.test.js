// R4-3-10: the card preview's "tomorrow" is the next CALENDAR day. The main suite runs in Europe/Rome, where
// Sun 29 Mar 2026 has 23 hours: at 23:30 on Sat 28 Mar, now + 24 h is already Mon 30 Mar 00:30.
import { getNextReminderPreview, ROUTINE_TYPES } from "./routinesData";
import { defaultItemFor } from "@/components/Health/Reminders/MedicalCareRoutineModal";

const NOW = new Date(2026, 2, 28, 23, 30, 0);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());

test("a reminder at 09:00 the next morning reads 'tomorrow' late on the evening before a 23-hour day", () => {
  const text = getNextReminderPreview({
    id: "100",
    petId: "42",
    type: ROUTINE_TYPES.MEDICAL_CARE,
    isActive: true,
    notificationEnabled: true,
    createdAt: NOW.toISOString(),
    medicalCareItems: [
      { ...defaultItemFor("vaccine"), id: `mc_${NOW.getTime()}_abc`, name: "Rabies", nextDue: "2026-03-29" },
    ],
  });
  expect(text).toMatch(/^Rabies vaccine due tomorrow at /);
});
