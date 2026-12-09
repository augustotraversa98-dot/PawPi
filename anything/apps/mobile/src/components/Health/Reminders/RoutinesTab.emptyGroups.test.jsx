// TestFlight 1.0.7 (iOS build 43), Mango → Routines: a "Chequeo de bienestar · 1 rutina" section opened to nothing.
// Production routine 37 stores its wellness check as ONE schedule object ({ day, time, frequency }), which read as
// "no items", so RoutineCard rendered null while the section still counted it. Now the legacy object reads as the
// General check it describes (the card shows), and any routine without active items is neither counted nor sectioned.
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

const en = require("@/i18n/locales/en.json");
const es = require("@/i18n/locales/es.json");

const common = { petId: "2", isActive: true, notificationEnabled: true, meals: [], walks: [], medicalCareItems: [] };
// Mango's production wellness routine (id 37): its items are ONE schedule object, written by an early form.
const legacyWellness = {
  ...common, id: "37", type: "wellness_check", title: "Wellness", frequency: "weekly", days: [6],
  wellnessCheckItems: { day: "sun", time: "10:00", frequency: "weekly" },
};
// A wellness routine whose only check was switched off: no card, so no section and no count.
const offWellness = {
  ...common, id: "50", type: "wellness_check", title: "Wellness",
  wellnessCheckItems: [{ id: "w1", checkType: "weight", frequency: "weekly", preferredTime: "09:00", reminderEnabled: false }],
};
const emptyWalk = { ...common, id: "51", type: "walk", title: "Walks", wellnessCheckItems: [] };
const feeding = {
  ...common, id: "13", type: "feeding", title: "Feeding", wellnessCheckItems: [],
  meals: [{ name: "Breakfast", time: "08:00", reminderEnabled: true }],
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
    const one = () => dict.routinesUi.routinesTab.groupCount_one.replace("{{count}}", "1");

    test("Mango's legacy wellness routine shows its card when the section opens", () => {
      mockRoutines = [feeding, legacyWellness];
      const screen = mount();
      fireEvent.press(screen.getByTestId("routine-group-toggle-wellness_check"));
      // The card's title names the single General check it describes, and it can be edited.
      expect(screen.getByText(dict.routineCard.wellness.general)).toBeTruthy();
      fireEvent.press(screen.getByTestId("routine-group-toggle-feeding"));
      expect(screen.getAllByText(dict.routineCard.editRoutine)).toHaveLength(2);
    });

    test("a routine with no active items gets no section and is not counted", () => {
      mockRoutines = [feeding, offWellness, emptyWalk];
      const screen = mount();
      expect(screen.queryByTestId("routine-group-toggle-wellness_check")).toBeNull();
      expect(screen.queryByTestId("routine-group-toggle-walk")).toBeNull();
      // One real routine left → one section, open by default, its count matching the one card.
      expect(screen.getByText(one())).toBeTruthy();
      expect(screen.getAllByText(dict.routineCard.editRoutine)).toHaveLength(1);
    });

    test("only empty routines → the empty state, never a section that opens to nothing", () => {
      mockRoutines = [offWellness, emptyWalk];
      const screen = mount();
      expect(screen.queryByTestId("routine-group-toggle-wellness_check")).toBeNull();
      expect(screen.getByText(dict.routinesUi.routinesTab.noRoutinesYet)).toBeTruthy();
    });

    test("every section's count equals the cards it shows when open", () => {
      mockRoutines = [feeding, legacyWellness, offWellness, emptyWalk];
      const screen = mount();
      for (const category of ["feeding", "wellness_check"]) {
        const toggle = screen.getByTestId(`routine-group-toggle-${category}`);
        expect(toggle.props.accessibilityLabel).toContain(one());
      }
    });
  });
});
