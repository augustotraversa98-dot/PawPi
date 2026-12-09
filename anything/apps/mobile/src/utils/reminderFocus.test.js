import {
  findFocusReminder,
  opensOnFocus,
  vetAppointmentOpenTarget,
  TELEHEALTH_LIVE_WINDOW_MS,
} from "./reminderFocus";
import { LOG_FLOWS } from "./reminderLogFlow";

describe("findFocusReminder", () => {
  test("finds the id in the first list that has it", () => {
    const a = { id: "r1", from: "overdue" };
    const b = { id: "r1", from: "today" };
    expect(findFocusReminder("r1", [a], [b])).toBe(a);
    expect(findFocusReminder("r1", [], [b])).toBe(b);
  });
  test("null for a missing id, an empty id or missing lists", () => {
    expect(findFocusReminder("nope", [{ id: "r1" }])).toBeNull();
    expect(findFocusReminder("", [{ id: "" }])).toBeNull();
    expect(findFocusReminder("r1", undefined, null)).toBeNull();
  });
});

describe("opensOnFocus", () => {
  test("only flows that ask before saving open by themselves", () => {
    // A dose / meal answers on its own card (no pop-up, TestFlight 1.0.7 item 2.8): nothing opens by itself.
    expect(opensOnFocus(LOG_FLOWS.MEDICAL_CHOICE)).toBe(false);
    expect(opensOnFocus(LOG_FLOWS.FEEDING_CHOICE)).toBe(false);
    expect(opensOnFocus(LOG_FLOWS.WELLNESS_MODAL)).toBe(true);
    expect(opensOnFocus(LOG_FLOWS.PHOTO_CAPTURE)).toBe(true);
    expect(opensOnFocus(LOG_FLOWS.COMPLETE)).toBe(false);
    expect(opensOnFocus(LOG_FLOWS.MEDICAL_SAVE)).toBe(false);
  });
});

describe("vetAppointmentOpenTarget", () => {
  const start = Date.parse("2026-07-22T10:00:00.000Z");
  const reminder = (capability) => ({
    appointmentDateTime: new Date(start).toISOString(),
    appointmentData: { capability },
  });
  test("an in-person appointment always opens its summary", () => {
    expect(vetAppointmentOpenTarget(reminder("vet"), start - 1000)).toBe("details");
    expect(vetAppointmentOpenTarget({}, start)).toBe("details");
  });
  test("a video consult opens Telehealth until it is over, then its summary", () => {
    expect(vetAppointmentOpenTarget(reminder("telehealth"), start - 60 * 1000)).toBe("telehealth");
    expect(vetAppointmentOpenTarget(reminder("telehealth"), start + TELEHEALTH_LIVE_WINDOW_MS)).toBe("telehealth");
    expect(vetAppointmentOpenTarget(reminder("telehealth"), start + TELEHEALTH_LIVE_WINDOW_MS + 1)).toBe("details");
  });
});
