// MedicationModal (NR4) — the Medications & Care sheet is now REAL: per-pet data via
// react-query hooks, no mock seed. This suite pins: empty states when a pet has nothing,
// that Add → Save calls the real create mutation with the typed values (persist path),
// and that the sheet is fully localized (EN + ES).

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

import MedicationModal from "./MedicationModal";

beforeEach(() => {
  mockLocaleState.locale = "en";
  mockCreateMed.mockClear();
});

test("shows the empty state when the pet has no medications (no seed)", () => {
  const { getByText } = render(<MedicationModal visible onClose={jest.fn()} petId={7} />);
  expect(getByText("No medications added yet")).toBeTruthy();
  // The old mock seed names must be gone.
  expect(() => getByText("Carprofen")).toThrow();
  expect(() => getByText("Enalapril")).toThrow();
});

test("Add → Save persists via the real create mutation with the typed values", async () => {
  const { getByText, getByPlaceholderText } = render(
    <MedicationModal visible onClose={jest.fn()} petId={7} />,
  );

  fireEvent.press(getByText("Add medication"));
  fireEvent.changeText(getByPlaceholderText("e.g., Carprofen"), "Meloxicam");
  fireEvent.changeText(getByPlaceholderText("e.g., 25 mg"), "1.5 mg");
  fireEvent.press(getByText("Save"));

  await waitFor(() =>
    expect(mockCreateMed).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Meloxicam", dose: "1.5 mg" }),
    ),
  );
});

test("empty states localize across all three tabs (ES)", () => {
  mockLocaleState.locale = "es";
  const { getByText } = render(<MedicationModal visible onClose={jest.fn()} petId={7} />);
  expect(getByText("Medicamentos y cuidados")).toBeTruthy();
  expect(getByText("Agregar medicamento")).toBeTruthy();
  expect(getByText("Todavía no agregaste medicamentos")).toBeTruthy();

  // Vaccines tab
  fireEvent.press(getByText("Vacunas"));
  expect(getByText("Todavía no agregaste vacunas")).toBeTruthy();

  // Preventives tab
  fireEvent.press(getByText("Preventivos"));
  expect(getByText("Todavía no agregaste cuidados preventivos")).toBeTruthy();
});

test("a failed save (offline, ES) says Error + couldn't save, not 'Requerido'", async () => {
  mockLocaleState.locale = "es";
  const { Alert } = require("react-native");
  const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockCreateMed.mockRejectedValueOnce(new Error("Network request failed"));
  const es = require("@/i18n/locales/es.json");
  const { getByText, getByPlaceholderText } = render(
    <MedicationModal visible onClose={jest.fn()} petId={7} />,
  );
  fireEvent.press(getByText(es.health.medications.addMedication));
  fireEvent.changeText(getByPlaceholderText(es.health.medications.phMedName), "Meloxicam");
  fireEvent.press(getByText(es.health.medications.save));
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  expect(alertSpy.mock.calls[0][0]).toBe(es.common.error);
  alertSpy.mockRestore();
});

// Night run 3 (R2-C-16): Android Back / the X with an open, edited add form asks before throwing it away;
// an open but untouched form (or no form) closes at once. EN + ES.
describe.each(["en", "es"])("discard guard (%s)", (locale) => {
  const { Alert, Modal } = require("react-native");
  const { act } = require("@testing-library/react-native");
  const dict = require(`@/i18n/locales/${locale}.json`);
  beforeEach(() => {
    mockLocaleState.locale = locale;
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    mockLocaleState.locale = "en";
  });
  const back = (api) => act(() => api.UNSAFE_getByType(Modal).props.onRequestClose());
  const addLabel = locale === "es" ? "Agregar medicamento" : "Add medication";

  test("untouched add form: Back closes with no prompt", () => {
    const onClose = jest.fn();
    const api = render(<MedicationModal visible onClose={onClose} petId={7} />);
    fireEvent.press(api.getByText(addLabel));
    back(api);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("typed medication name: Back / X ask first; Keep editing keeps it, Discard closes", () => {
    const onClose = jest.fn();
    const api = render(<MedicationModal visible onClose={onClose} petId={7} />);
    fireEvent.press(api.getByText(addLabel));
    const { TextInput } = require("react-native");
    fireEvent.changeText(api.UNSAFE_getAllByType(TextInput)[0], "Meloxicam");
    back(api);
    expect(onClose).not.toHaveBeenCalled();
    expect(Alert.alert.mock.calls[0][0]).toBe(dict.leftoverUi.discardTitle);
    act(() => Alert.alert.mock.calls[0][2][0].onPress());
    expect(api.getByDisplayValue("Meloxicam")).toBeTruthy();
    fireEvent.press(api.getAllByRole("button")[0]); // header X
    expect(Alert.alert).toHaveBeenCalledTimes(2);
    act(() => Alert.alert.mock.calls[1][2][1].onPress());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// A new medication with a clear daily frequency gets its dose reminders, as Quick add and the vet-document review do
// (Tats, 2026-12-12: a medication "cada 12 horas" had no reminder anywhere).
describe("a new medication with a frequency", () => {
  const routines = require("@/store/routinesStore").default;
  let addRoutine;
  beforeEach(() => {
    addRoutine = jest.spyOn(routines.getState(), "addRoutine").mockResolvedValue({ id: "1" });
  });
  afterEach(() => addRoutine.mockRestore());

  const addMed = async (frequency) => {
    const en = require("@/i18n/locales/en.json");
    const { getByText, getByPlaceholderText } = render(<MedicationModal visible onClose={jest.fn()} petId={7} />);
    fireEvent.press(getByText("Add medication"));
    fireEvent.changeText(getByPlaceholderText("e.g., Carprofen"), "Amoxicilina");
    fireEvent.changeText(getByPlaceholderText(en.health.medications.phFrequency), frequency);
    fireEvent.press(getByText("Save"));
    await waitFor(() => expect(mockCreateMed).toHaveBeenCalled());
  };

  test("'cada 12 horas' → a daily Medical Care routine at 08:00 and 20:00", async () => {
    await addMed("cada 12 horas");
    await waitFor(() => expect(addRoutine).toHaveBeenCalledTimes(1));
    const routine = addRoutine.mock.calls[0][0];
    expect(routine).toMatchObject({ type: "medical_care", petId: 7, isActive: true, notificationEnabled: true });
    expect(routine.medicalCareItems[0]).toMatchObject({ type: "medication", name: "Amoxicilina", frequency: "daily", times: ["08:00", "20:00"] });
  });

  test("'as needed' → the record only", async () => {
    await addMed("as needed");
    expect(addRoutine).not.toHaveBeenCalled();
  });
});
