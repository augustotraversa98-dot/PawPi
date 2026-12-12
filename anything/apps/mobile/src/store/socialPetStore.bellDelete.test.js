// Swipe-to-delete in the bell (Tats, 2026-12-12): what the phone keeps when a row is swiped away.
jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);

import useSocialPetStore from "./socialPetStore";

const row = (id, read) => ({ id, reminderId: `r-${id}`, read, timestamp: new Date().toISOString() });

beforeEach(() => {
  useSocialPetStore.setState({ notifications: [], unreadNotificationCount: 0, dismissedBellIds: [] });
});

test("removing an unread reminder row drops it and lowers the badge by one", () => {
  useSocialPetStore.setState({ notifications: [row("a", false), row("b", true)], unreadNotificationCount: 1 });
  useSocialPetStore.getState().removeNotification("a");
  const s = useSocialPetStore.getState();
  expect(s.notifications.map((n) => n.id)).toEqual(["b"]);
  expect(s.unreadNotificationCount).toBe(0);
});

test("removing a read row leaves the badge alone; an unknown id changes nothing", () => {
  useSocialPetStore.setState({ notifications: [row("a", false), row("b", true)], unreadNotificationCount: 1 });
  useSocialPetStore.getState().removeNotification("b");
  useSocialPetStore.getState().removeNotification("zzz");
  const s = useSocialPetStore.getState();
  expect(s.notifications.map((n) => n.id)).toEqual(["a"]);
  expect(s.unreadNotificationCount).toBe(1);
});

test("a dismissed bell row is remembered once, newest first", () => {
  const { dismissBellRow } = useSocialPetStore.getState();
  dismissBellRow("vetnote-1");
  dismissBellRow("access-2");
  dismissBellRow("vetnote-1");
  expect(useSocialPetStore.getState().dismissedBellIds).toEqual(["access-2", "vetnote-1"]);
});
