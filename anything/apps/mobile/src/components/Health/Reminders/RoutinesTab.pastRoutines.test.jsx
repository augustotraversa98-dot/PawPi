// Past routines + active-first order (Tats, 2026-12-10), with the REAL RoutinesTab and RoutineCard:
//   1. A routine that is over (end date / appointment date before today) leaves the active list and sits at the
//      bottom under "Past routines", closed by default; nothing is deleted and it can still be edited.
//   2. Inside each category the active routines come first, then the paused ones.
// EN + ES, iOS + Android.
import React from "react";
import { Platform } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let mockRoutines;
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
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
jest.mock("@/store/routinesStore", () => ({
  __esModule: true,
  default: () => ({
    routines: mockRoutines,
    addRoutine: jest.fn(),
    updateRoutine: jest.fn(),
    deleteRoutine: jest.fn(),
    removeRoutineItem: jest.fn(),
    toggleRoutineActive: jest.fn(),
    loadRoutines: jest.fn(),
    loading: false,
  }),
}));
import RoutinesTab from "./RoutinesTab";
import { isRoutineFinished, splitPastRoutines, groupRoutinesByCategory } from "./routineGroups";

const en = require("@/i18n/locales/en.json");
const es = require("@/i18n/locales/es.json");

const base = { petId: "2", notificationEnabled: true, meals: [], walks: [], wellnessCheckItems: [], medicalCareItems: [] };
const med = (id, name, extra = {}) => ({
  ...base, id, type: "medication", isActive: true, title: name, medicationName: name, dose: "1",
  frequency: "daily", times: ["09:00"], ...extra,
});
// A finished antibiotic course (legacy Medication with an end date long gone).
const antibiotic = med("21", "Amoxicilina", { startDate: "2020-01-01", endDate: "2020-01-10" });
const apoquel = med("22", "Apoquel");
const pausedBravecto = med("23", "Bravecto", { isActive: false });
const careCourseOver = {
  ...base, id: "24", type: "medical_care", isActive: true, title: "Medical Care",
  medicalCareItems: [
    { id: "mc_1", type: "medication", name: "Metronidazol", times: ["08:00"], startDate: "2020-02-01", endDate: "2020-02-07" },
  ],
};
const pastVisit = {
  ...base, id: "25", type: "vet_appointment", isActive: true, title: "Vet", appointmentTitle: "Control",
  date: "2020-03-01", times: ["10:00"],
};

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RoutinesTab />
    </QueryClientProvider>,
  );

// Each card's on/off switch is labelled "<name> · <type>": the order of the switches is the order of the cards.
const cardNames = (screen) =>
  screen
    .UNSAFE_root.findAll((n) => typeof n.type === "string" && n.props.accessibilityRole === "switch")
    .map((sw) => String(sw.props.accessibilityLabel).split(" · ")[0]);

describe("routineGroups: what counts as over", () => {
  const today = "2026-12-10";
  test("an end date before today is over; the end date itself (last dose day) is not", () => {
    expect(isRoutineFinished(med("1", "A", { endDate: "2026-12-09" }), today)).toBe(true);
    expect(isRoutineFinished(med("1", "A", { endDate: "2026-12-10" }), today)).toBe(false);
    expect(isRoutineFinished(med("1", "A", { endDate: "" }), today)).toBe(false);
    expect(isRoutineFinished(med("1", "A"), today)).toBe(false);
  });
  test("a Medical Care routine is over only when EVERY item has ended", () => {
    const item = (endDate) => ({ id: endDate || "x", type: "medication", endDate });
    const care = (items) => ({ ...base, id: "9", type: "medical_care", medicalCareItems: items });
    expect(isRoutineFinished(care([item("2026-11-01"), item("2026-12-01")]), today)).toBe(true);
    expect(isRoutineFinished(care([item("2026-11-01"), item("2026-12-20")]), today)).toBe(false);
    expect(isRoutineFinished(care([item("2026-11-01"), item("")]), today)).toBe(false);
    expect(isRoutineFinished(care([]), today)).toBe(false);
  });
  test("a vet appointment is over the day after its date; an ISO timestamp reads as its calendar day", () => {
    const visit = (date) => ({ ...base, id: "8", type: "vet_appointment", date });
    expect(isRoutineFinished(visit("2026-12-09"), today)).toBe(true);
    expect(isRoutineFinished(visit("2026-12-10T00:00:00.000Z"), today)).toBe(false);
    expect(isRoutineFinished(visit(null), today)).toBe(false);
  });
  test("walks, meals and wellness checks never become past", () => {
    expect(isRoutineFinished({ ...base, id: "7", type: "walk", walks: [{ time: "08:00" }] }, today)).toBe(false);
  });
  test("split keeps running routines and lists the most recently finished first", () => {
    const { current, past } = splitPastRoutines([antibiotic, apoquel, careCourseOver, pastVisit], today);
    expect(current.map((r) => r.id)).toEqual(["22"]);
    expect(past.map((r) => r.id)).toEqual(["25", "24", "21"]);
  });
  test("inside a category active routines come first, then paused, each in its original order", () => {
    const zeta = med("30", "Zeta");
    const groups = groupRoutinesByCategory([pausedBravecto, apoquel, zeta]);
    expect(groups[0].routines.map((r) => r.id)).toEqual(["22", "30", "23"]);
  });
});

const originalOS = Platform.OS;
afterEach(() => {
  Platform.OS = originalOS;
  global.__lang = "en";
});

describe.each(["ios", "android"])("on %s", (os) => {
  describe.each([
    ["en", en],
    ["es", es],
  ])("%s", (lang, dict) => {
    beforeEach(() => {
      Platform.OS = os;
      global.__lang = lang;
    });

    test("finished routines leave the active list and wait, closed, under Past routines", () => {
      mockRoutines = [antibiotic, apoquel, careCourseOver, pastVisit];
      const screen = mount();
      // Only the running routine is in its category (a single category starts open).
      expect(cardNames(screen)).toEqual(["Apoquel"]);
      const toggle = screen.getByTestId("routine-group-toggle-past");
      expect(screen.getByText(dict.routinesUi.routinesTab.pastTitle)).toBeTruthy();
      expect(screen.getByText(dict.routinesUi.routinesTab.groupCount_other.replace("{{count}}", "3"))).toBeTruthy();
      expect(toggle.props.accessibilityState).toEqual({ expanded: false });

      fireEvent.press(toggle);
      expect(screen.getByText(dict.routinesUi.routinesTab.pastHint)).toBeTruthy();
      // Running card on top, then the past ones, most recently finished first (the visit, the course, the antibiotic).
      const names = cardNames(screen);
      expect(names).toHaveLength(4);
      expect(names[0]).toBe("Apoquel");
      expect(names[3]).toBe("Amoxicilina");
      // Nothing deleted, still editable: one Edit per card (1 running + 3 past).
      expect(screen.getAllByText(dict.routineCard.editRoutine)).toHaveLength(4);
      fireEvent.press(toggle);
      expect(cardNames(screen)).toEqual(["Apoquel"]);
    });

    test("with only past routines, the empty state says there are no ACTIVE routines and Past stays below", () => {
      mockRoutines = [antibiotic];
      const screen = mount();
      expect(screen.getByText(dict.routinesUi.routinesTab.noActiveRoutines)).toBeTruthy();
      expect(screen.queryByText(dict.routinesUi.routinesTab.noRoutinesYet)).toBeNull();
      expect(screen.getByTestId("routine-group-toggle-past")).toBeTruthy();
    });

    test("no past routines → no Past section", () => {
      mockRoutines = [apoquel];
      const screen = mount();
      expect(screen.queryByTestId("routine-group-past")).toBeNull();
    });

    test("inside a category the active routine shows above the paused one", () => {
      mockRoutines = [pausedBravecto, apoquel];
      const screen = mount();
      expect(cardNames(screen)).toEqual(["Apoquel", "Bravecto"]);
    });
  });
});
