// R5-1: a vet appointment's typed text is saved without surrounding spaces; a clinic or note of only spaces is none.
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";

const mockMutate = jest.fn(() => Promise.resolve({}));
const mockPetResult = { data: { id: "p1", name: "Luna" } };
// One stable result: a new object on every render re-runs the sheet's effects forever.
const mockQueryResult = { data: { appointments: [] }, isLoading: false };
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock("es").useTranslation(),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }) => children,
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => mockPetResult }));
jest.mock("@tanstack/react-query", () => ({
  useQuery: () => mockQueryResult,
  useMutation: () => ({ mutate: jest.fn(), mutateAsync: mockMutate, isPending: false }),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
// Pressing the date / time field picks a value.
jest.mock("@/components/DateField", () => {
  const { Text } = require("react-native");
  return ({ onChange }) => <Text onPress={() => onChange("2030-03-01")}>pick-date</Text>;
});
jest.mock("@/components/TimeField", () => {
  const { Text } = require("react-native");
  return ({ onChange }) => <Text onPress={() => onChange("10:30")}>pick-time</Text>;
});

import VetAppointmentRoutineModal from "./VetAppointmentRoutineModal";
import es from "@/i18n/locales/es.json";

test("title is trimmed and a clinic of only spaces is sent as none", () => {
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const api = render(<VetAppointmentRoutineModal visible onClose={jest.fn()} onSave={jest.fn()} />);
  fireEvent.press(api.getByText(es.routinesUi.vetAppointment.addAppointment));
  fireEvent.changeText(api.getAllByPlaceholderText(es.routinesUi.vetAppointment.exampleAnnualCheckup)[0], "  Control anual ");
  fireEvent.changeText(api.getAllByPlaceholderText(es.health.reminders.vetAppt.clinicPlaceholder)[0], "   ");
  fireEvent.press(api.getByText("pick-date"));
  fireEvent.press(api.getByText("pick-time"));
  fireEvent.press(api.getByText(es.routinesUi.vetAppointment.create));
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(mockMutate).toHaveBeenCalledWith(expect.objectContaining({ title: "Control anual", clinic: null }));
});
