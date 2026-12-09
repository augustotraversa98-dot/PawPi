// A routine created by accepting a vet's treatment (0177) says who prescribed it on the card, and tapping the vet
// offers Chat / View profile. The owner's own medication routines show nothing extra.
import React from "react";
import { fireEvent, render } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("@/utils/calendarIntegration", () => ({ addWalkToCalendar: jest.fn(), addWalksToCalendar: jest.fn() }));
const mockContactVet = jest.fn();
jest.mock("@/components/Health/CarePlans/useVetContact", () => ({ useVetContact: () => mockContactVet }));

import RoutineCard from "./RoutineCard";

const vetRoutine = {
  id: "8",
  type: "medication",
  petId: "9",
  petName: "Mango",
  isActive: true,
  title: "Amoxicilina",
  medicationName: "Amoxicilina",
  times: ["08:00", "20:00"],
  frequency: "twice_daily",
  prescribedBy: "Vet Krauss",
  carePlanId: 4,
  prescribedByProviderId: 3,
};
const card = (routine) => <RoutineCard routine={routine} onEdit={jest.fn()} onToggle={jest.fn()} onDelete={jest.fn()} />;

afterEach(() => {
  delete global.__lang;
  mockContactVet.mockReset();
});

test("shows the vet and offers to contact them", () => {
  const s = render(card(vetRoutine));
  expect(s.getByText("Prescribed by Vet Krauss")).toBeTruthy();
  fireEvent.press(s.getByTestId("routine-prescribed-by"));
  expect(mockContactVet).toHaveBeenCalledWith({
    providerId: 3,
    providerName: "Vet Krauss",
    medicine: "Amoxicilina",
    petName: "Mango",
    petId: "9",
    carePlanId: 4,
  });
});

test("Spanish", () => {
  global.__lang = "es";
  expect(render(card(vetRoutine)).getByText("Recetado por Vet Krauss")).toBeTruthy();
});

test("the owner's own medication routine shows no vet link", () => {
  const s = render(card({ ...vetRoutine, carePlanId: null, prescribedByProviderId: null, prescribedBy: "Dr. Reyes" }));
  expect(s.queryByTestId("routine-prescribed-by")).toBeNull();
});
