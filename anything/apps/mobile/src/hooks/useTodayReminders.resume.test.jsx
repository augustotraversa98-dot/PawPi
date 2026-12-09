// night3 R3-3-02: back from the background (hours later, e.g. the next morning) the Today
// clock must jump to the real time at once, not wait for the next per-minute tick.
import { AppState } from "react-native";
import { renderHook, act } from "@testing-library/react-native";

jest.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: [], isLoading: false }),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
jest.mock("./usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 2 } }) }));
jest.mock("./useVetAppointmentReminders", () => ({ useVetAppointmentReminders: () => ({ data: [] }) }));
jest.mock("@/store/routinesStore", () => ({ __esModule: true, default: (sel) => sel({ routines: [] }) }));
jest.mock("@/store/remindersStore", () => ({
  __esModule: true,
  default: (sel) => sel({ reminders: [], snoozes: {} }),
}));

import { useTodayReminders } from "./useTodayReminders";

let handlers;
let removed;
beforeEach(() => {
  handlers = [];
  removed = 0;
  jest.spyOn(AppState, "addEventListener").mockImplementation((type, cb) => {
    handlers.push(cb);
    return { remove: () => (removed += 1) };
  });
  jest.useFakeTimers();
  jest.setSystemTime(new Date("2026-12-04T22:00:00Z"));
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test("returning to the app re-reads the clock at once; the listener is removed on unmount", () => {
  const { result, unmount } = renderHook(() => useTodayReminders());
  const before = result.current.now;
  expect(before).toBe(new Date("2026-12-04T22:00:00Z").getTime());

  // Ten hours in the background: no interval tick has run (JS timers are suspended).
  jest.setSystemTime(new Date("2026-12-05T08:00:00Z"));
  act(() => handlers.forEach((h) => h("background")));
  expect(result.current.now).toBe(before);
  act(() => handlers.forEach((h) => h("active")));
  expect(result.current.now).toBe(new Date("2026-12-05T08:00:00Z").getTime());

  unmount();
  expect(removed).toBe(handlers.length);
});

test("a pinned clock (tests/callers) does not subscribe", () => {
  renderHook(() => useTodayReminders({ now: "2026-12-05T08:00:00Z" }));
  expect(handlers).toHaveLength(0);
});
