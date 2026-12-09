// Opening ONE reminder from a push or a bell row (TestFlight 1.0.7 feedback: a med push opened Health > Today, but the
// dose sat collapsed under "Vencidos" and nothing was ready to log).
//
// Health > Today receives `?reminderId=…&petId=…` (utils/notificationDeepLink reminderTapRoute) and uses these pure
// helpers to find that instance and decide whether its log flow may open on its own.

import { LOG_FLOWS } from "./reminderLogFlow";

/** The first reminder with this id across the given lists (Overdue first, then today's, then heads-ups), or null. */
export function findFocusReminder(reminderId, ...lists) {
  if (reminderId == null || reminderId === "") return null;
  const id = String(reminderId);
  for (const list of lists) {
    const hit = (list || []).find((r) => r != null && String(r.id) === id);
    if (hit) return hit;
  }
  return null;
}

// Flows that only ASK something (a choice, a sheet, a capture screen): safe to open by themselves when the person
// tapped the push. A flow that saves straight away (LOG_FLOWS.COMPLETE, a save with an explicit action) is never
// started without a tap on the card itself.
// A dose or a meal asks how it went on its own card (Mark given / Something was off), not in a pop-up (TestFlight
// 1.0.7, item 2.8): opening it from a push expands and shows that card, the person answers there.
const ASKING_FLOWS = new Set([
  LOG_FLOWS.PHOTO_CAPTURE,
  LOG_FLOWS.WELLNESS_MODAL,
  LOG_FLOWS.VET_APPOINTMENT,
]);

/** True when the reminder's log flow (routeReminderLog's `flow`) only asks, so a push tap may open it directly. */
export function opensOnFocus(flow) {
  return ASKING_FLOWS.has(flow);
}

// A video consult stays "live" this long after its start time: until then "Ver turno" opens Telehealth (Join);
// after it, the consult is over and the appointment's own summary is the useful place.
export const TELEHEALTH_LIVE_WINDOW_MS = 2 * 60 * 60 * 1000;

/**
 * Where "Ver turno" on a vet-appointment reminder goes: "telehealth" for a video consult that is upcoming or still
 * running (the consult and its Join button live on /service/telehealth), otherwise "details" (the appointment's
 * summary sheet, VetAppointmentDetailModal). Before this, the button only showed a "marked as completed" alert and
 * changed nothing.
 */
export function vetAppointmentOpenTarget(reminder, nowMs = Date.now()) {
  const apt = reminder?.appointmentData;
  if (apt?.capability !== "telehealth") return "details";
  const startMs = new Date(reminder?.appointmentDateTime).getTime();
  if (Number.isNaN(startMs)) return "telehealth";
  return nowMs <= startMs + TELEHEALTH_LIVE_WINDOW_MS ? "telehealth" : "details";
}
