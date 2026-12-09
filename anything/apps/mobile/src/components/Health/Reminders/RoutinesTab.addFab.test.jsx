// TestFlight build 39 (1.0.6): after adding ONE routine, no second one could be added. With routines on
// screen the only way to add is the round "+" button, and it sat at a fixed `bottom: 20` — behind the iOS
// native tab bar, which floats over the screen. It now sits at useBottomClearance() + 16 (the real hook
// runs here, fed a 34pt home-indicator inset), and the add flow can run twice in a row without remounting.
import React from "react";
import { Platform, StyleSheet } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let mockRoutines;
const mockAddRoutine = jest.fn(async () => {});
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
jest.mock("expo-router", () => ({
  useSegments: () => ["(tabs)", "more", "reminders"],
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
}));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 7, name: "Luna", access_role: "owner" }, isLoading: false }),
}));
jest.mock("@/hooks/useSingleFlight", () => () => (fn) => fn());
jest.mock("@/components/RefreshableScrollView", () => {
  const { ScrollView } = require("react-native");
  return {
    RefreshableScrollView: ({ children, contentContainerStyle }) => (
      <ScrollView testID="routines-scroll" contentContainerStyle={contentContainerStyle}>{children}</ScrollView>
    ),
  };
});
jest.mock("@/telemetry/track", () => ({ trackFunnel: jest.fn(), trackFeature: jest.fn(), trackTap: jest.fn() }));
jest.mock("@/telemetry/useFormTelemetry", () => ({
  useFormTelemetry: () => ({ complete: jest.fn(), error: jest.fn() }),
}));
jest.mock("@/store/routinesStore", () => ({
  __esModule: true,
  default: () => ({
    routines: mockRoutines,
    addRoutine: mockAddRoutine,
    updateRoutine: jest.fn(),
    deleteRoutine: jest.fn(),
    toggleRoutineActive: jest.fn(),
    loadRoutines: jest.fn(),
    loading: false,
  }),
}));
// The real Medical Care modal has its own suites; here a stand-in saves the way it does
// (onSave(routine) then onClose()) with whatever item the test hands it.
let mockNextItem;
jest.mock("./MedicalCareRoutineModal", () => {
  const { View, TouchableOpacity, Text } = require("react-native");
  return function MockMedicalCareModal({ visible, onSave, onClose, editingRoutine }) {
    if (!visible) return null;
    return (
      <View testID="medical-care-modal">
        <Text testID="medical-care-editing">{editingRoutine ? "edit" : "new"}</Text>
        <TouchableOpacity
          testID="medical-care-save"
          onPress={() => {
            onSave({ type: "medical_care", medicalCareItems: [mockNextItem], isActive: true });
            onClose();
          }}
        />
      </View>
    );
  };
});

import RoutinesTab from "./RoutinesTab";

const rabies = {
  id: "r1", type: "medical_care", petId: 7, isActive: true, notificationEnabled: true, title: "Medical Care",
  medicalCareItems: [{ id: "mc_1_a", type: "vaccine", name: "Rabies", nextDue: "", reminderEnabled: true }],
};

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RoutinesTab />
    </QueryClientProvider>,
  );

const originalOS = Platform.OS;

beforeEach(() => {
  global.__lang = "en";
  mockRoutines = [rabies];
  mockAddRoutine.mockClear();
  jest.spyOn(require("react-native").Alert, "alert").mockImplementation(() => {});
});
afterEach(() => {
  Platform.OS = originalOS;
  jest.restoreAllMocks();
});
afterAll(() => {
  delete global.__lang;
});

describe("Routines '+' button clears the tab bar", () => {
  test("iOS inside the tabs: bottom = inset (34) + tab bar (56) + 16", () => {
    Platform.OS = "ios";
    const { getByTestId } = mount();
    expect(StyleSheet.flatten(getByTestId("routines-add-fab").props.style).bottom).toBe(34 + 56 + 16);
  });

  test("Android (in-flow tab bar): bottom = plain inset (34) + 16", () => {
    Platform.OS = "android";
    const { getByTestId } = mount();
    expect(StyleSheet.flatten(getByTestId("routines-add-fab").props.style).bottom).toBe(34 + 16);
  });

  test("the list keeps room below the last card for the button", () => {
    Platform.OS = "ios";
    const { getByTestId } = mount();
    const pad = StyleSheet.flatten(getByTestId("routines-scroll").props.contentContainerStyle).paddingBottom;
    expect(pad).toBe(34 + 56 + 16 + 56 + 16);
  });

  test.each([
    ["en", "Create Routine"],
    ["es", "Crear rutina"],
  ])("has a spoken label (%s)", (lang, label) => {
    global.__lang = lang;
    const { getByLabelText } = mount();
    expect(getByLabelText(label)).toBeTruthy();
  });

  test("no button with zero routines (the empty state has its own create button)", () => {
    mockRoutines = [];
    const { queryByTestId, getByText } = mount();
    expect(queryByTestId("routines-add-fab")).toBeNull();
    expect(getByText("Create First Routine")).toBeTruthy();
  });
});

describe("adding a second routine right after the first", () => {
  const addMedicalCare = async (utils, item) => {
    mockNextItem = item;
    fireEvent.press(utils.getByTestId("routines-add-fab"));
    fireEvent.press(utils.getByTestId("routine-type-medical_care"));
    expect(utils.getByTestId("medical-care-editing").props.children).toBe("new");
    await act(async () => {
      fireEvent.press(utils.getByTestId("medical-care-save"));
    });
  };

  test("with one routine on screen: + → type picker → Medical Care, twice, no remount", async () => {
    Platform.OS = "ios";
    const utils = mount();

    await addMedicalCare(utils, { id: "mc_2", type: "vaccine", name: "Rabies booster" });
    // After the save every add-flow state is reset: no modal, no picker, not editing.
    expect(utils.queryByTestId("medical-care-modal")).toBeNull();
    expect(utils.queryByTestId("routine-type-medical_care")).toBeNull();

    await addMedicalCare(utils, { id: "mc_3", type: "flea_tick", name: "Flea/tick" });
    expect(utils.queryByTestId("medical-care-modal")).toBeNull();

    // Then a different type opens straight away too.
    fireEvent.press(utils.getByTestId("routines-add-fab"));
    expect(utils.getByTestId("routine-type-photo_check")).toBeTruthy();

    expect(mockAddRoutine).toHaveBeenCalledTimes(2);
    expect(mockAddRoutine.mock.calls.map(([r]) => r.medicalCareItems[0].name)).toEqual([
      "Rabies booster",
      "Flea/tick",
    ]);
    expect(mockAddRoutine.mock.calls.every(([r]) => r.petId === 7 && r.id === undefined)).toBe(true);
  });
});
