// Correcting an entry in place: the form starts from the entry, saves with PATCH by id, and a vet's entry is refused
// with a sentence that says why. EN + ES.
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { AddVetRecordModal } from "./AddVetRecordModal";

const mockLangRef = { current: "en" };
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLangRef.current).useTranslation(),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/DateField", () => () => null);
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { ScrollView } = require("react-native");
  return ({ inPageSheet, ...props }) => <ScrollView {...props} />;
});

const allergy = { id: 11, allergen: "Chicken", severity: "Mild", reaction: null, diagnosed_date: "2026-01-02T00:00:00.000Z", notes: "" };

beforeEach(() => {
  mockLangRef.current = "en";
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  global.fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }));
});
afterEach(() => jest.restoreAllMocks());

test.each([
  ["en", "Edit allergy", "Save changes", "Allergen"],
  ["es", "Editar alergia", "Guardar cambios", "Alérgeno"],
])("(%s) starts from the entry and saves with PATCH", async (lang, title, save, placeholder) => {
  mockLangRef.current = lang;
  const onSaved = jest.fn();
  const s = render(
    <AddVetRecordModal visible recordType="allergy" record={allergy} petId={7} onClose={() => {}} onSaved={onSaved} />,
  );
  expect(s.getByText(title)).toBeTruthy();
  expect(s.getByText(save)).toBeTruthy();
  expect(s.getByPlaceholderText(placeholder).props.value).toBe("Chicken");
  fireEvent.changeText(s.getByPlaceholderText(placeholder), "Chicken and turkey");
  fireEvent.press(s.getByTestId("vet-record-save"));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const [url, init] = global.fetch.mock.calls[0];
  expect(url).toBe("/api/vet-record/allergies");
  expect(init.method).toBe("PATCH");
  expect(JSON.parse(init.body)).toEqual({
    id: 11, allergen: "Chicken and turkey", severity: "Mild", reaction: null, diagnosedDate: "2026-01-02", notes: null,
  });
});

test("an entry a vet added: the refusal says why", async () => {
  global.fetch = jest.fn(() =>
    Promise.resolve({ ok: false, json: () => Promise.resolve({ code: "vet_entry", error: "x" }) }),
  );
  const s = render(<AddVetRecordModal visible recordType="allergy" record={allergy} petId={7} onClose={() => {}} />);
  fireEvent.press(s.getByTestId("vet-record-save"));
  await waitFor(() =>
    expect(Alert.alert).toHaveBeenCalledWith(expect.any(String), "A vet added this entry, so only they can correct it."),
  );
});

// Vaccines are corrected in place from Historia clínica too (the vaccine route's PATCH).
test.each([
  ["en", "Edit vaccine", "Vaccine", "Lot"],
  ["es", "Editar vacuna", "Vacuna", "Lote"],
])("(%s) a vaccine starts from the entry and saves with PATCH to the vaccine route", async (lang, title, name, lot) => {
  mockLangRef.current = lang;
  const vaccine = { id: 31, name: "Rabia", date_given: "2026-01-10", expires_on: "2027-01-10", lot: null, clinic_name: "Norte", notes: null };
  const onSaved = jest.fn();
  const s = render(
    <AddVetRecordModal visible recordType="vaccine" record={vaccine} petId={7} onClose={() => {}} onSaved={onSaved} />,
  );
  expect(s.getByText(title)).toBeTruthy();
  expect(s.getByPlaceholderText(name).props.value).toBe("Rabia");
  fireEvent.changeText(s.getByPlaceholderText(lot), "L-42");
  fireEvent.press(s.getByTestId("vet-record-save"));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const [url, init] = global.fetch.mock.calls[0];
  expect(url).toBe("/api/pet-vaccinations");
  expect(init.method).toBe("PATCH");
  expect(JSON.parse(init.body)).toEqual({
    id: 31, name: "Rabia", dateGiven: "2026-01-10", expiresOn: "2027-01-10", lot: "L-42", clinicName: "Norte", notes: null,
  });
});
