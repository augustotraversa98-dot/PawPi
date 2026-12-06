// TestFlight 1.0.7 (reminders & routines), with the REAL RoutinesTab and the REAL Medical Care form:
//   1. "Edit Routine" on a legacy Medication routine (Mango's "Apoquel") opened the Medical Care editor as
//      "No medical care items yet". It now opens the Medication editor with the medicine filled in.
//   2. "+" → Medical Care went to an empty list whose only action was "Add care item". It now opens straight on
//      "What type of care?"; closing it closes the flow. Editing a saved routine still opens on its list.
//   3. The list is grouped by category, each section collapsible (closed by default when there are several).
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
// The type picker is its own component; a stand-in that picks Medical Care on demand.
jest.mock("./RoutineTypeSelector", () => {
  const { TouchableOpacity } = require("react-native");
  return function MockSelector({ visible, onSelectType, onClose }) {
    if (!visible) return null;
    return (
      <TouchableOpacity
        testID="pick-medical-care"
        onPress={() => {
          onClose();
          onSelectType("medical_care");
        }}
      />
    );
  };
});

import RoutinesTab from "./RoutinesTab";
import { ROUTINE_TYPE_CONFIG } from "@/data/routinesData";

const en = require("@/i18n/locales/en.json");
const es = require("@/i18n/locales/es.json");

// A legacy Medication routine as the store hands it over (medication_details → medicationName; no care items).
const apoquel = {
  id: "11", type: "medication", petId: "2", isActive: true, notificationEnabled: true, title: "Apoquel",
  medicationName: "Apoquel", dose: "1 comprimido", frequency: "daily", times: ["09:00"], medicalCareItems: [],
  meals: [], walks: [], wellnessCheckItems: [],
};
const careRoutine = {
  id: "12", type: "medical_care", petId: "2", isActive: true, notificationEnabled: true, title: "Medical Care",
  medicalCareItems: [{ id: "mc_1", type: "vaccine", name: "Rabies", nextDue: "", reminderEnabled: true }],
  meals: [], walks: [], wellnessCheckItems: [],
};
const feeding = {
  id: "13", type: "feeding", petId: "2", isActive: true, notificationEnabled: true, title: "Feeding",
  meals: [{ name: "Breakfast", time: "08:00", reminderEnabled: true }], walks: [], medicalCareItems: [],
  wellnessCheckItems: [],
};

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RoutinesTab />
    </QueryClientProvider>,
  );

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

    test("Edit Routine on a legacy medication opens the Medication editor with its name", () => {
      mockRoutines = [apoquel];
      const screen = mount();
      fireEvent.press(screen.getByText(dict.routineCard.editRoutine));
      expect(screen.queryByText(dict.routinesUi.medicalCare.noMedicalCareItemsYet)).toBeNull();
      expect(screen.getByDisplayValue("Apoquel")).toBeTruthy();
    });

    test("+ → Medical Care opens straight on the care-type picker; closing it closes the flow", () => {
      mockRoutines = [careRoutine];
      const screen = mount();
      fireEvent.press(screen.getByTestId("routines-add-fab"));
      fireEvent.press(screen.getByTestId("pick-medical-care"));
      expect(screen.getByText(dict.routinesUi.medicalCare.whatTypeOfCareDo)).toBeTruthy();
      expect(screen.queryByText(dict.routinesUi.medicalCare.noMedicalCareItemsYet)).toBeNull();
      expect(screen.getByText(dict.routinesUi.medicalCare.type.medication)).toBeTruthy();
    });

    test("editing a saved Medical Care routine still opens on its list", () => {
      mockRoutines = [careRoutine];
      const screen = mount();
      fireEvent.press(screen.getByText(dict.routineCard.editRoutine));
      // The card behind still names it too; the form's list adds a second "Rabies".
      expect(screen.getAllByText("Rabies").length).toBeGreaterThanOrEqual(2);
      expect(screen.queryByText(dict.routinesUi.medicalCare.whatTypeOfCareDo)).toBeNull();
    });

    test("routines are grouped by category; sections start closed and expand on tap", () => {
      mockRoutines = [feeding, apoquel, careRoutine];
      const screen = mount();
      // Legacy Medication joins Medical Care: two sections, Feeding first (picker order).
      const feedingToggle = screen.getByTestId("routine-group-toggle-feeding");
      const careToggle = screen.getByTestId("routine-group-toggle-medical_care");
      expect(screen.queryByTestId("routine-group-toggle-medication")).toBeNull();
      // Section titles are the type picker's labels (localized through the app's i18n, not this test's mock).
      expect(screen.getByText(ROUTINE_TYPE_CONFIG.medical_care.label)).toBeTruthy();
      expect(screen.getByText(dict.routinesUi.routinesTab.groupCount_other.replace("{{count}}", "2"))).toBeTruthy();
      expect(careToggle.props.accessibilityState).toEqual({ expanded: false });
      expect(screen.queryByText(dict.routineCard.editRoutine)).toBeNull();

      fireEvent.press(careToggle);
      expect(screen.getAllByText(dict.routineCard.editRoutine)).toHaveLength(2);
      fireEvent.press(feedingToggle);
      expect(screen.getAllByText(dict.routineCard.editRoutine)).toHaveLength(3);
      fireEvent.press(careToggle);
      expect(screen.getAllByText(dict.routineCard.editRoutine)).toHaveLength(1);
    });
  });
});
