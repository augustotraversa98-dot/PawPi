// Night run 2026-12-02, PR 3 — TestFlight build 39: Medical Care → Edit Routine → trash on a care
// item, then close WITHOUT Save → the item came back. End to end with the REAL RoutinesTab, the REAL
// Medical Care / Wellness / Walk / Feeding forms and the REAL routines store over an in-memory
// /api/routines: the delete persists immediately, survives closing / remounting / refetching, the last
// item removes the routine and refreshes Home + Today, and a failure keeps the item with a friendly
// message. Runs on iOS and Android.

import React from "react";
import { Alert, Platform } from "react-native";
import { render, fireEvent, act, within } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
  SafeAreaView: ({ children }) => children,
}));
jest.mock("expo-router", () => ({
  useSegments: () => ["(tabs)", "more", "reminders"],
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 2, name: "Mango", access_role: "owner" }, isLoading: false }),
}));
jest.mock("@/hooks/useSingleFlight", () => () => (fn) => fn());
jest.mock("@/components/RefreshableScrollView", () => {
  const { ScrollView } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <ScrollView>{children}</ScrollView> };
});
jest.mock("@/telemetry/track", () => ({ trackFunnel: jest.fn(), trackFeature: jest.fn(), trackTap: jest.fn() }));
jest.mock("@/telemetry/useFormTelemetry", () => ({
  useFormTelemetry: () => ({ complete: jest.fn(), error: jest.fn(), view: jest.fn(), abandon: jest.fn() }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, k) => (k === "then" ? undefined : () => null) }));
jest.mock("@/components/DateField", () => ({ __esModule: true, default: () => null }));
jest.mock("@/components/TimeField", () => ({ __esModule: true, default: () => null }));
jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  scheduleNotificationAsync: jest.fn(async () => "notif-id"),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
}));
jest.mock("@/utils/notifications", () => {
  const actual = jest.requireActual("@/utils/notifications");
  return { __esModule: true, ...actual, scheduleReminderNotification: jest.fn(async () => "n"), cancelNotification: jest.fn(async () => {}) };
});

import RoutinesTab from "./RoutinesTab";
import useRoutinesStore from "@/store/routinesStore";
import useRemindersStore from "@/store/remindersStore";
import { queryClient as sharedQueryClient } from "@/utils/queryClient";

// ── in-memory /api/routines ──────────────────────────────────────────────────────────────────────
let table;
let failPut;
function fakeFetch(url, opts = {}) {
  const method = opts.method || "GET";
  const ok = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body, text: async () => "" });
  if (url.startsWith("/api/routines") && method === "PUT") {
    if (failPut) return Promise.resolve({ ok: false, status: 500, statusText: "x", json: async () => ({}), text: async () => "" });
    const b = JSON.parse(opts.body);
    const r = table.find((x) => x.id === b.id);
    if (b.medicalCareDetails) r.medical_care_details = b.medicalCareDetails;
    if (b.wellnessCheckSchedule) r.wellness_check_schedule = b.wellnessCheckSchedule;
    if (b.walkSchedule) r.walk_schedule = b.walkSchedule;
    if (b.feedingSchedule) r.feeding_schedule = b.feedingSchedule;
    return ok({ routine: { ...r } });
  }
  if (url.startsWith("/api/routines?id=") && method === "DELETE") {
    table.find((x) => x.id === Number(url.split("=")[1])).deleted_at = "now";
    return ok({ success: true });
  }
  if (url.startsWith("/api/routines?petId=")) return ok({ routines: table.filter((r) => !r.deleted_at).map((r) => ({ ...r })) });
  return ok({});
}
const row = (over) => ({
  pet_id: 2, is_active: true, title: "", description: "", frequency: "daily", preferred_day: null, times: ["09:00"],
  days: [], notification_enabled: true, time_sensitive: false, notes: null, created_at: null, updated_at: null,
  deleted_at: null, feeding_schedule: null, walk_schedule: null, medication_details: null, photo_check_details: null,
  medical_care_details: null, wellness_check_schedule: null, ...over,
});
const item = (id, name, type = "vaccine") => ({
  id, type, name, nextDue: "2026-12-20", frequency: "daily", times: ["09:00"], reminderTiming: "on_due", reminderEnabled: true,
});

let invalidateSpy;
let alertSpy;
// Every confirmation dialog answers with its destructive button.
const confirmDestructive = (title, body, buttons) => {
  const destructive = (buttons || []).find((b) => b.style === "destructive");
  if (destructive?.onPress) destructive.onPress();
};

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  invalidateSpy = jest.spyOn(qc, "invalidateQueries");
  const screen = render(
    <QueryClientProvider client={qc}>
      <RoutinesTab />
    </QueryClientProvider>,
  );
  return screen;
}
const flush = () => act(async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
});

const originalOS = Platform.OS;
beforeEach(() => {
  table = [];
  failPut = false;
  global.fetch = jest.fn(fakeFetch);
  sharedQueryClient.clear();
  useRemindersStore.setState({ reminders: [], snoozes: {} });
  useRoutinesStore.setState({ routines: [], initialized: false });
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(confirmDestructive);
});
afterEach(() => {
  Platform.OS = originalOS;
  jest.restoreAllMocks();
});

const deleteButtons = (screen) => screen.getAllByRole("button", { name: "Delete" });
// The inner item delete buttons, by their own label. (Since R3-4 every touchable has a role, so a role+name query
// also matched the routine card's "Delete Routine" and item rows that contain a Delete button.)
const innerDeleteButtons = (screen) =>
  screen.getAllByLabelText(/delete|remove/i).filter((el) => el.props.accessibilityRole === "button");

describe.each(["ios", "android"])("Medical Care item delete on %s", (os) => {
  beforeEach(() => {
    Platform.OS = os;
    table = [
      row({ id: 1, routine_type: "medical_care", title: "Medical Care", description: "2 care items",
        medical_care_details: { medicalCareItems: [item("a", "Rabies"), item("b", "Nexgard", "flea_tick")] } }),
      row({ id: 2, pet_id: 2, routine_type: "medical_care", title: "Medical Care", description: "1 care item",
        medical_care_details: { medicalCareItems: [item("z", "Lepto")] } }),
    ];
  });

  it("persists without Save, survives closing + reopening + a remount, and leaves the sibling", async () => {
    let screen = mount();
    await flush();
    fireEvent.press(screen.getAllByText("Edit Routine")[0]);
    await flush();
    expect(screen.getByText("Rabies")).toBeTruthy();
    expect(screen.getByText("Nexgard")).toBeTruthy();

    // Trash on Nexgard (second item row), confirm.
    const rowDeletes = deleteButtons(screen);
    await act(async () => {
      fireEvent.press(rowDeletes[1]);
    });
    await flush();

    expect(table[0].medical_care_details.medicalCareItems.map((i) => i.id)).toEqual(["a"]); // server
    expect(screen.queryByText("Nexgard")).toBeNull(); // form
    expect(alertSpy).toHaveBeenCalledWith("Care item removed");
    expect(table[1].medical_care_details.medicalCareItems.map((i) => i.id)).toEqual(["z"]); // other routine

    // Close WITHOUT Save, reopen: still gone, no duplicate.
    fireEvent.press(screen.getAllByRole("button", { name: "Close" })[0]);
    await flush();
    fireEvent.press(screen.getAllByText("Edit Routine")[0]);
    await flush();
    expect(screen.queryByText("Nexgard")).toBeNull();
    expect(screen.getAllByText("Rabies").length).toBeGreaterThan(0);
    // No duplicate: the stored routine holds exactly one item, and there is one Medical Care routine 1.
    const stored = useRoutinesStore.getState().routines.filter((r) => r.id === "1");
    expect(stored).toHaveLength(1);
    expect(stored[0].medicalCareItems.map((i) => i.id)).toEqual(["a"]);

    // Restart the app: fresh store + fresh query cache + remount.
    screen.unmount();
    sharedQueryClient.clear();
    useRoutinesStore.setState({ routines: [], initialized: false });
    screen = mount();
    await flush();
    fireEvent.press(screen.getAllByText("Edit Routine")[0]);
    await flush();
    expect(screen.queryByText("Nexgard")).toBeNull();
    expect(screen.getAllByText("Rabies").length).toBeGreaterThan(0);
  });

  it("deleting the LAST item removes the routine and refreshes Home + Today", async () => {
    table = [table[0]];
    table[0].medical_care_details.medicalCareItems = [item("a", "Rabies")];
    const screen = mount();
    await flush();
    fireEvent.press(screen.getAllByText("Edit Routine")[0]);
    await flush();
    await act(async () => {
      fireEvent.press(deleteButtons(screen)[0]);
    });
    await flush();
    expect(table[0].deleted_at).not.toBeNull(); // soft delete (history kept)
    expect(useRoutinesStore.getState().routines).toHaveLength(0);
    expect(screen.queryByText("Rabies")).toBeNull(); // form closed, no empty card
    const keys = invalidateSpy.mock.calls.map(([arg]) => JSON.stringify(arg.queryKey));
    expect(keys).toContain(JSON.stringify(["reminder-dismissals", 2]));
    expect(keys.some((k) => k.startsWith('["routines"'))).toBe(true);
    expect(screen.getByTestId("routines-notice")).toBeTruthy(); // a short on-screen "Routine deleted", no pop-up to dismiss
    expect(screen.getByText("Routine deleted")).toBeTruthy();
    expect(alertSpy).not.toHaveBeenCalledWith("Routine deleted");
  });

  it("a failed save keeps the item visible and says so", async () => {
    const screen = mount();
    await flush();
    fireEvent.press(screen.getAllByText("Edit Routine")[0]);
    await flush();
    failPut = true;
    jest.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => {
      fireEvent.press(deleteButtons(screen)[1]);
    });
    await flush();
    expect(screen.getByText("Nexgard")).toBeTruthy();
    expect(table[0].medical_care_details.medicalCareItems).toHaveLength(2);
    expect(alertSpy).toHaveBeenCalledWith("Could not save. Please try again.");
  });
});

describe("Wellness Check / Walks / Feeding persist one inner delete without Save", () => {
  it("Wellness Check: one check leaves the server; the other stays", async () => {
    table = [row({ id: 3, routine_type: "wellness_check", title: "Wellness Check",
      wellness_check_schedule: [
        { id: "w1", checkType: "general", frequency: "weekly", preferredDay: 6, preferredTime: "10:00", reminderEnabled: true },
        { id: "w2", checkType: "weight", frequency: "weekly", preferredDay: 6, preferredTime: "10:00", reminderEnabled: true },
      ] })];
    const screen = mount();
    await flush();
    fireEvent.press(screen.getAllByText("Edit Routine")[0]);
    await flush();
    const trash = innerDeleteButtons(screen);
    await act(async () => {
      fireEvent.press(trash[0]);
    });
    await flush();
    expect(table[0].wellness_check_schedule.map((c) => c.id)).toEqual(["w2"]);
    expect(table[0].deleted_at).toBeNull();
  });

  it("Walks: one walk leaves the server; the routine stays", async () => {
    table = [row({ id: 4, routine_type: "walk", title: "Walks",
      walk_schedule: [{ name: "Morning", time: "08:00", duration: 30 }, { name: "Evening", time: "19:00", duration: 30 }] })];
    const screen = mount();
    await flush();
    fireEvent.press(screen.getAllByText("Edit Routine")[0]);
    await flush();
    const trash = innerDeleteButtons(screen);
    await act(async () => {
      fireEvent.press(trash[0]);
    });
    await flush();
    expect(table[0].walk_schedule).toHaveLength(1);
    expect(table[0].deleted_at).toBeNull();
    expect(useRoutinesStore.getState().routines[0].walks).toHaveLength(1);
  });

  it("Feeding: one meal leaves the server after a confirmation; the routine stays", async () => {
    table = [row({ id: 5, routine_type: "feeding", title: "Feeding",
      feeding_schedule: [
        { name: "Breakfast", time: "08:00", days: [0, 1, 2, 3, 4, 5, 6], reminderEnabled: true },
        { name: "Dinner", time: "20:00", days: [0, 1, 2, 3, 4, 5, 6], reminderEnabled: true },
      ] })];
    const screen = mount();
    await flush();
    fireEvent.press(screen.getAllByText("Edit Routine")[0]);
    await flush();
    const trash = innerDeleteButtons(screen);
    await act(async () => {
      fireEvent.press(trash[trash.length - 1]);
    });
    await flush();
    expect(alertSpy.mock.calls.some(([title]) => title === "Remove this meal?")).toBe(true);
    expect(table[0].feeding_schedule).toHaveLength(1);
    expect(table[0].deleted_at).toBeNull();
  });
});
