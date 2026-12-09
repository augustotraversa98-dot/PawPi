// QA night 2026-12-05 (Android) N-48: Medicamentos y cuidados opens the edit form at the TOP of the sheet. Tapping
// Editar on a card further down the list (e.g. a vaccine after scrolling) changed nothing on screen: the form
// appeared off-screen above. Editing now scrolls the sheet to the form, like switching tabs already did.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/hooks/usePetPermissions", () => ({
  usePetPermissions: () => ({ can: () => true, pet: { id: 1, name: "Rex" }, role: "owner" }),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
const mockScrollTo = jest.fn();
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const React = require("react");
  const { View } = require("react-native");
  return React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }));
    return <View {...props} />;
  });
});
jest.mock("@/components/DateField", () => () => null);

jest.mock("@/hooks/usePetMedications", () => ({
  usePetMedications: () => ({
    data: [{ id: 11, name: "Apoquel", dose: "16mg", status: "active" }],
    isLoading: false,
  }),
  useCreateMedication: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateMedication: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }),
  useDeleteMedication: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock("@/hooks/usePetVaccinations", () => ({
  usePetVaccinations: () => ({
    data: [
      { id: 21, name: "Séxtuple", date_given: "2026-08-02" },
      { id: 22, name: "Bordetella", date_given: "2026-04-27", expires_on: "2027-04-27" },
    ],
    isLoading: false,
  }),
  useCreateVaccination: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdateVaccination: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDeleteVaccination: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock("@/hooks/usePetPreventiveTreatments", () => ({
  usePetPreventiveTreatments: () => ({ data: [], isLoading: false }),
  useCreatePreventiveTreatment: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useUpdatePreventiveTreatment: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDeletePreventiveTreatment: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock("react-i18next", () => {
  const en = require("@/i18n/locales/en.json");
  const resolve = (k) => k.split(".").reduce((o, part) => (o == null ? o : o[part]), en);
  return {
    useTranslation: () => ({
      t: (key, vars) => {
        let s = resolve(key);
        if (typeof s !== "string") return key;
        if (vars) for (const [n, v] of Object.entries(vars)) s = s.replace(new RegExp(`{{${n}}}`, "g"), String(v));
        return s;
      },
    }),
  };
});

// Routine meds (RoutineMedsSection) are covered by RoutineMedsSection.test.jsx; none here.
jest.mock("@/hooks/useRoutineMeds", () => ({
  useRoutineMeds: () => ({ data: [], isLoading: false }),
  useRoutineMedLogs: () => ({ data: [], isLoading: false }),
  usePetDismissals: () => ({ data: [], isLoading: false }),
}));

import MedicationModal from "./MedicationModal";

beforeEach(() => mockScrollTo.mockClear());

const scrolledToTop = () =>
  mockScrollTo.mock.calls.some(([arg]) => arg && arg.y === 0);

test("Edit on a medication brings the form into view", () => {
  const { getAllByText } = render(<MedicationModal visible onClose={jest.fn()} petId={7} />);
  mockScrollTo.mockClear();
  fireEvent.press(getAllByText("Edit")[0]);
  expect(scrolledToTop()).toBe(true);
});

test("Edit on a vaccine lower in the list brings the form into view", () => {
  const { getByText, getAllByText } = render(<MedicationModal visible onClose={jest.fn()} petId={7} />);
  fireEvent.press(getByText("Vaccines"));
  mockScrollTo.mockClear(); // the tab change itself scrolls to the top
  fireEvent.press(getAllByText("Edit")[1]);
  expect(scrolledToTop()).toBe(true);
  // And the form is the vaccine's, pre-filled.
  expect(getByText("Edit vaccine")).toBeTruthy();
});
