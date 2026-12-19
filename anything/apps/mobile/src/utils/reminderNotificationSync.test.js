// Flow audit F1-09/F1-10: the 60 s reminder→bell sync must not re-create a row the owner already
// read, and the unread badge must not drift below the truth.

jest.mock("@/data/remindersData", () => ({
  REMINDER_STATUS: { COMPLETED: "completed", DISABLED: "disabled", DUE_SOON: "due_soon", DUE_NOW: "due_now", OVERDUE: "overdue", UPCOMING: "upcoming", SNOOZED: "snoozed" },
  getReminderStatus: () => "overdue",
}));
jest.mock("expo-notifications", () => ({}));

import useRemindersStore from "@/store/remindersStore";
import useSocialPetStore from "@/store/socialPetStore";
import { syncRemindersToNotifications } from "./reminderNotificationSync";
import { queryClient } from "./queryClient";

jest.mock("@/store/remindersStore", () => {
  const state = { reminders: [], completeReminder: jest.fn() };
  const hook = { getState: () => state, setState: (p) => Object.assign(state, p) };
  return { __esModule: true, default: hook };
});

const reminder = { id: "reminder_1_a", type: "feeding", title: "Breakfast", status: "upcoming", nextTriggerAt: new Date().toISOString() };

beforeEach(() => {
  useRemindersStore.setState({ reminders: [reminder] });
  useSocialPetStore.setState({ notifications: [], unreadNotificationCount: 0 });
  useRemindersStore.getState().completeReminder.mockClear();
  queryClient.clear();
});

// Tats, 2026-12-19: the bell kept showing "Dinner starts in 1 hour" / "Registrar
// comida" after the meal was already logged, because the sync only knows a
// reminder is done when THIS device's completeReminder() is called — a food log
// made another way (quick-log on a stale instance, smart entry, another device)
// never reaches it. Food logs carry no reminder/meal id, so matching is by local
// day + meal name, same heuristic reminderResolution.js uses for weight/photo logs.
describe("feeding reminder already logged (stale notification)", () => {
  const petId = "pet_1";
  const fedReminder = {
    id: "reminder_feeding_1",
    type: "feeding",
    petId,
    title: "Dinner",
    status: "upcoming",
    scheduledAt: new Date().toISOString(),
    nextTriggerAt: new Date().toISOString(),
  };

  it("completes the reminder instead of creating a notification when a matching log already exists", () => {
    queryClient.setQueryData(["health", "food-logs", petId, "today"], [
      { meal_type: "Dinner", logged_at: new Date().toISOString() },
    ]);
    useRemindersStore.setState({ reminders: [fedReminder] });

    syncRemindersToNotifications();

    expect(useRemindersStore.getState().completeReminder).toHaveBeenCalledWith(fedReminder.id);
    expect(useSocialPetStore.getState().notifications).toHaveLength(0);
  });

  it("still creates the notification when no matching log exists", () => {
    queryClient.setQueryData(["health", "food-logs", petId, "today"], [
      { meal_type: "Breakfast", logged_at: new Date().toISOString() },
    ]);
    useRemindersStore.setState({ reminders: [fedReminder] });

    syncRemindersToNotifications();

    expect(useRemindersStore.getState().completeReminder).not.toHaveBeenCalled();
    expect(useSocialPetStore.getState().notifications).toHaveLength(1);
  });
});

describe("reminder → bell sync", () => {
  it("creates one row for an overdue reminder, and not another on the next tick", () => {
    syncRemindersToNotifications();
    syncRemindersToNotifications();
    expect(useSocialPetStore.getState().notifications).toHaveLength(1);
    expect(useSocialPetStore.getState().unreadNotificationCount).toBe(1);
  });

  it("does NOT bring the badge back after the owner read the row", () => {
    syncRemindersToNotifications();
    const [row] = useSocialPetStore.getState().notifications;
    useSocialPetStore.getState().markNotificationRead(row.id);
    expect(useSocialPetStore.getState().unreadNotificationCount).toBe(0);
    syncRemindersToNotifications(); // next 60 s tick
    expect(useSocialPetStore.getState().notifications).toHaveLength(1);
    expect(useSocialPetStore.getState().unreadNotificationCount).toBe(0);
  });
});

describe("unread counter (F1-10)", () => {
  it("marking an already-read row again does not decrement", () => {
    const s = useSocialPetStore.getState();
    s.addNotification({ id: "a", type: "x", message: "A" });
    s.addNotification({ id: "b", type: "x", message: "B" });
    expect(useSocialPetStore.getState().unreadNotificationCount).toBe(2);
    s.markNotificationRead("a");
    s.markNotificationRead("a"); // e.g. completing the reminder after opening its row
    expect(useSocialPetStore.getState().unreadNotificationCount).toBe(1);
  });
});

// QA 2026-12-12 R2-08: after switching to English the bell still read "Hora de la medicación · Marcar aplicada".
describe("languageRefreshPatch", () => {
  const { languageRefreshPatch } = require("./reminderNotificationSync");
  const regenerated = { title: "Medication time 💊", message: "Time for Amoxicillin.", actionLabel: "Mark as given" };

  it("rewrites a waiting row written in another language", () => {
    const row = { id: "n1", title: "Hora de la medicación 💊", lang: "es", status: null };
    expect(languageRefreshPatch(row, regenerated, "en")).toEqual({ ...regenerated, lang: "en" });
  });

  it("rewrites a row from before rows carried a language", () => {
    expect(languageRefreshPatch({ id: "n1", title: "x" }, regenerated, "en")).toEqual({ ...regenerated, lang: "en" });
  });

  it("leaves a row already in the current language, an answered row, and unknown states alone", () => {
    expect(languageRefreshPatch({ id: "n1", lang: "en" }, regenerated, "en")).toBeNull();
    expect(languageRefreshPatch({ id: "n1", lang: "es", status: "given" }, regenerated, "en")).toBeNull();
    expect(languageRefreshPatch({ id: "n1", lang: "es" }, null, "en")).toBeNull();
    expect(languageRefreshPatch({ id: "n1", lang: "es" }, regenerated, null)).toBeNull();
  });
});
