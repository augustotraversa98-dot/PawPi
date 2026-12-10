// The buttons on a reminder alert (TestFlight 1.0.7, item 2.6). Plain constants with no side effects, shared by
// utils/notifications (registers them with the OS) and utils/notificationDeepLink (handles a press).
export const REMINDER_ACTIONS = {
  GIVEN: "pawpi.given",
  LOG_AS_USUAL: "pawpi.logAsUsual",
  SNOOZE: "pawpi.snooze15",
};
export const ACTION_SNOOZE_MINUTES = 15;
