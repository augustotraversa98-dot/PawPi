// Reminders & health audit (Dec 2026): saving a routine is quick and never loses what was typed.
//  • A successful save closes the sheet and shows a short on-screen "Changes saved" — no pop-up to tap OK on.
//  • A FAILED save keeps the sheet open with everything as typed, and says it could not save.
// End to end with the REAL RoutinesTab, the REAL (legacy) Medication form and the REAL routines store over an
// in-memory /api/routines. Runs on iOS and Android.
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

const medRow = () =>
  row({
    id: 5, routine_type: "medication", title: "Apoquel", description: "16 mg", times: ["21:00"],
    medication_details: { medicationName: "Apoquel", dose: "16 mg", startDate: "2026-12-01", endDate: "" },
  });

describe.each(["ios", "android"])("routine save on %s", (os) => {
  beforeEach(() => {
    Platform.OS = os;
    table = [medRow()];
  });

  it("success: the sheet closes and a short notice confirms it, with no pop-up to dismiss", async () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"] });
    try {
      const screen = mount();
      await flush();
      fireEvent.press(screen.getAllByText("Edit Routine")[0]);
      await flush();
      await act(async () => {
        fireEvent.press(screen.getByText("Save Changes"));
      });
      await flush();

      expect(screen.queryByText("Save Changes")).toBeNull(); // sheet closed
      expect(screen.getByTestId("routines-notice")).toBeTruthy();
      expect(alertSpy).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      expect(screen.queryByTestId("routines-notice")).toBeNull(); // goes away on its own
    } finally {
      jest.useRealTimers();
    }
  });

  it("failure: the sheet stays open with what was typed, and says it could not save", async () => {
    failPut = true;
    const screen = mount();
    await flush();
    fireEvent.press(screen.getAllByText("Edit Routine")[0]);
    await flush();
    fireEvent.changeText(screen.getByDisplayValue("16 mg"), "20 mg");
    await act(async () => {
      fireEvent.press(screen.getByText("Save Changes"));
    });
    await flush();

    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Save Changes")).toBeTruthy(); // still open
    expect(screen.getByDisplayValue("20 mg")).toBeTruthy(); // nothing lost
    expect(screen.queryByTestId("routines-notice")).toBeNull();
  });
});
