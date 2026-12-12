// Sweep round 2 (dupes): these Health sheets disabled Save only through `isPending`, which turns true a render after
// the first tap. Two quick taps on a busy phone both ran and saved the same medication / vaccine / preventive / vet
// appointment (+ calendar event) / feeding note / caregiver walk twice. Each save now goes through useSingleFlight.
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("en"));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }) => children,
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const React = require("react");
  const { View } = require("react-native");
  return React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({ scrollTo: () => {}, scrollToEnd: () => {} }));
    return <View {...props} />;
  });
});
jest.mock("@/components/DateField", () => {
  const { Text } = require("react-native");
  return ({ onChange }) => <Text onPress={() => onChange?.("2030-03-01")}>pick-date</Text>;
});
jest.mock("@/components/TimeField", () => {
  const { Text } = require("react-native");
  return ({ onChange }) => <Text onPress={() => onChange?.("10:30")}>pick-time</Text>;
});
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Luna", species: "dog" } }) }));
jest.mock("@/hooks/usePetPermissions", () => ({
  usePetPermissions: () => ({ can: () => true, pet: { id: 7, name: "Luna" }, role: "owner" }),
}));

// Every save stays in flight until the test settles it, so the second tap lands mid-save. isPending stays false,
// exactly as in the frame before React re-renders. `mutate` and `mutateAsync` count as the same save.
let release;
const mockSave = jest.fn(
  () =>
    new Promise((resolve, reject) => {
      release = (error) => (error ? reject(error) : resolve({}));
    }),
);
const mockMutation = () => ({
  mutate: (...args) => {
    mockSave(...args).catch(() => {});
  },
  mutateAsync: mockSave,
  isPending: false,
});
const mockQueryResult = { data: { appointments: [] }, isLoading: false };
jest.mock("@tanstack/react-query", () => ({
  useQuery: () => mockQueryResult,
  useMutation: () => mockMutation(),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
// MedicationModal saves a new medication's dose reminders through the routines store (not exercised here).
jest.mock("@/store/routinesStore", () => ({ __esModule: true, default: { getState: () => ({ addRoutine: jest.fn() }) } }));
jest.mock("@/hooks/usePetMedications", () => ({
  usePetMedications: () => ({ data: [], isLoading: false }),
  useCreateMedication: () => mockMutation(),
  useUpdateMedication: () => mockMutation(),
  useDeleteMedication: () => mockMutation(),
}));
jest.mock("@/hooks/usePetVaccinations", () => ({
  usePetVaccinations: () => ({ data: [], isLoading: false }),
  useCreateVaccination: () => mockMutation(),
  useUpdateVaccination: () => mockMutation(),
  useDeleteVaccination: () => mockMutation(),
}));
jest.mock("@/hooks/usePetPreventiveTreatments", () => ({
  usePetPreventiveTreatments: () => ({ data: [], isLoading: false }),
  useCreatePreventiveTreatment: () => mockMutation(),
  useUpdatePreventiveTreatment: () => mockMutation(),
  useDeletePreventiveTreatment: () => mockMutation(),
}));
jest.mock("@/hooks/useRoutineMeds", () => ({
  useRoutineMeds: () => ({ data: [], isLoading: false }),
  useRoutineMedLogs: () => ({ data: [], isLoading: false }),
  usePetDismissals: () => ({ data: [], isLoading: false }),
}));

import MedicationModal from "./Medication/MedicationModal";
import VetAppointmentRoutineModal from "./Reminders/VetAppointmentRoutineModal";
import FeedingIssueModal from "./FeedingIssueModal";
import CaregiverLogWalkModal from "../Pets/CaregiverLogWalkModal";

const en = require("@/i18n/locales/en.json");
const med = en.health.medications;

beforeEach(() => {
  mockSave.mockClear();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const doubleTap = (button) => {
  fireEvent.press(button);
  fireEvent.press(button);
};

describe("Medications & care: two quick taps on Save create ONE entry", () => {
  test.each([
    ["medication", null, med.addMedication, med.phMedName],
    ["vaccine", med.tabVaccines, med.addVaccine, med.phVaxName],
    ["preventive", med.tabPreventives, med.addPreventive, med.phProductName],
  ])("%s", async (_kind, tab, addLabel, placeholder) => {
    const api = render(<MedicationModal visible onClose={jest.fn()} petId={7} />);
    if (tab) fireEvent.press(api.getByText(tab));
    fireEvent.press(api.getByText(addLabel));
    fireEvent.changeText(api.getByPlaceholderText(placeholder), "Something");
    doubleTap(api.getByText(med.save));
    expect(mockSave).toHaveBeenCalledTimes(1);
    // A failed save releases the lock: the person can tap again.
    await act(async () => release(new Error("offline")));
    fireEvent.press(api.getByText(med.save));
    expect(mockSave).toHaveBeenCalledTimes(2);
    await act(async () => release());
  });
});

test("Vet appointment: two quick taps on Create save ONE appointment (and one calendar event)", async () => {
  const api = render(<VetAppointmentRoutineModal visible onClose={jest.fn()} onSave={jest.fn()} />);
  fireEvent.press(api.getByText(en.routinesUi.vetAppointment.addAppointment));
  fireEvent.changeText(api.getAllByPlaceholderText(en.routinesUi.vetAppointment.exampleAnnualCheckup)[0], "Checkup");
  fireEvent.press(api.getByText("pick-date"));
  fireEvent.press(api.getByText("pick-time"));
  doubleTap(api.getByText(en.routinesUi.vetAppointment.create));
  expect(mockSave).toHaveBeenCalledTimes(1);
  await act(async () => release());
});

test("Feeding note: two quick taps on Save log ONE meal", async () => {
  const api = render(
    <FeedingIssueModal visible onClose={jest.fn()} onSaved={jest.fn()} reminder={{ title: "Breakfast" }} petName="Luna" />,
  );
  doubleTap(api.getByText(en.health.feeding.save));
  expect(mockSave).toHaveBeenCalledTimes(1);
  await act(async () => release());
});

test("Caregiver walk: two quick taps on Save log ONE walk", async () => {
  const api = render(<CaregiverLogWalkModal visible petId={5} petName="Rex" onClose={jest.fn()} />);
  fireEvent.changeText(api.getByTestId("caregiver-log-walk-duration"), "25");
  doubleTap(api.getByTestId("caregiver-log-walk-save"));
  expect(mockSave).toHaveBeenCalledTimes(1);
  await act(async () => release());
});
