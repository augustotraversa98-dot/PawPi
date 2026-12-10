// R2-C-08 — the "Enable reminders" toggle on medications, vaccines and preventives saved
// reminder_enabled but nothing (app or server) ever scheduled a reminder from it. Hidden behind
// SHOW_UNWIRED_CARE_REMINDERS (same treatment as the dead Reminder Settings switches, #952/E-03).

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
// These tests are about the form / section routing, not roles: an owner can do everything (roles are tested in the *.roles.test.jsx files).
jest.mock("@/hooks/usePetPermissions", () => ({
  usePetPermissions: () => ({ can: () => true, pet: { id: 1, name: "Rex" }, role: "owner" }),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const React = require("react");
  const { View } = require("react-native");
  return React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({ scrollTo: () => {} }));
    return <View {...props} />;
  });
});
jest.mock("@/components/DateField", () => () => null);

const mockCreateMed = jest.fn().mockResolvedValue({ medication: { id: 1 } });
jest.mock("@/hooks/usePetMedications", () => ({
  usePetMedications: () => ({ data: [], isLoading: false }),
  useCreateMedication: () => ({ mutateAsync: mockCreateMed, isPending: false }),
  useUpdateMedication: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }),
  useDeleteMedication: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock("@/hooks/usePetVaccinations", () => ({
  usePetVaccinations: () => ({ data: [], isLoading: false }),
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

const mockLocaleState = { locale: "en" };
jest.mock("react-i18next", () => {
  const dicts = {
    en: require("@/i18n/locales/en.json"),
    es: require("@/i18n/locales/es.json"),
  };
  const resolve = (dict, k) => k.split(".").reduce((o, part) => (o == null ? o : o[part]), dict);
  return {
    useTranslation: () => ({
      t: (key, vars) => {
        let s = resolve(dicts[mockLocaleState.locale], key);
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

import MedicationModal, { SHOW_UNWIRED_CARE_REMINDERS } from "./MedicationModal";

const en = require("@/i18n/locales/en.json").health.medications;
const es = require("@/i18n/locales/es.json").health.medications;

beforeEach(() => {
  mockCreateMed.mockClear();
});

test("the flag is off until a scheduler reads reminder_enabled", () => {
  expect(SHOW_UNWIRED_CARE_REMINDERS).toBe(false);
});

describe.each([
  ["en", en],
  ["es", es],
])("no dead 'Enable reminders' toggle (%s)", (lang, L) => {
  beforeEach(() => {
    mockLocaleState.locale = lang;
  });

  test.each([
    ["medications", L.addMedication],
    ["vaccines", L.addVaccine],
    ["preventives", L.addPreventive],
  ])("%s add form has no reminder toggle", (tab, addLabel) => {
    const { getByText, queryByText, queryAllByRole } = render(
      <MedicationModal visible onClose={jest.fn()} petId={7} initialTab={tab} />,
    );
    fireEvent.press(getByText(addLabel));
    expect(getByText(L.save)).toBeTruthy(); // the form is open
    expect(queryByText(L.fieldEnableReminders)).toBeNull();
    expect(queryAllByRole("switch")).toHaveLength(0);
  });
});

test("saving a new medication does not claim reminders are on", async () => {
  mockLocaleState.locale = "en";
  const { getByText, getByPlaceholderText } = render(
    <MedicationModal visible onClose={jest.fn()} petId={7} />,
  );
  fireEvent.press(getByText(en.addMedication));
  fireEvent.changeText(getByPlaceholderText(en.phMedName), "Meloxicam");
  fireEvent.press(getByText(en.save));
  await waitFor(() =>
    expect(mockCreateMed).toHaveBeenCalledWith(expect.objectContaining({ reminderEnabled: false })),
  );
});
