// Night run 2 (area I): X / Android Back on a filled "Add a dog" form asks before discarding; an empty form closes at once;
// closing is ignored while the dog is being saved. Spanish copy.
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";

let mockPets;
const mockMutateAsync = jest.fn();
const mockSetCurrentPet = jest.fn();
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("expo-image", () => ({ Image: () => null }));
jest.mock("expo-image-picker", () => ({}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("@/hooks/usePetProfile", () => ({
  usePetProfile: () => ({ data: mockPets }),
  useCurrentPet: () => ({ setCurrentPet: mockSetCurrentPet }),
  useCreatePet: () => ({ mutateAsync: mockMutateAsync }),
}));
jest.mock("@/utils/useUpload", () => () => [jest.fn(), { loading: false }]);
jest.mock("@/components/DateField", () => () => null);
jest.mock("@/components/BreedPicker", () => () => null);
jest.mock("@/components/KeyboardSafeSheet", () => {
  const { View } = require("react-native");
  return ({ visible, header, footer, children }) => (visible ? <View>{header}{children}{footer}</View> : null);
});
jest.mock("@/telemetry/track", () => ({ trackFeature: jest.fn() }));
jest.mock("@/telemetry/useFormTelemetry", () => ({ useFormTelemetry: () => ({ complete: jest.fn(), error: jest.fn() }) }));

import { AddDogModal } from "./AddDogModal";

const own = { id: 1, name: "Mango", is_shared: false, access_role: "owner" };
const shared = { id: 7, name: "Luna", is_shared: true, access_role: "family", owner_display: { full_name: "Sam" } };

let alertSpy;
beforeEach(() => {
  jest.clearAllMocks();
  global.__lang = "en";
  mockPets = [own, shared];
  mockMutateAsync.mockResolvedValue({ pet: { id: 55 } });
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());
afterAll(() => {
  delete global.__lang;
});

const typeName = (utils, name) => {
  const input = utils.UNSAFE_getAllByType(require("react-native").TextInput)[0];
  fireEvent.changeText(input, name);
};
const openWith = (onClose) => render(<AddDogModal visible onClose={onClose} />);

test("an untouched form closes at once (no question)", () => {
  const onClose = jest.fn();
  const u = openWith(onClose);
  fireEvent.press(u.getByTestId("add-dog-close"));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(alertSpy).not.toHaveBeenCalled();
});

test("a filled form asks first (in Spanish); Seguir editando keeps it, Descartar closes", () => {
  global.__lang = "es";
  const es = require("@/i18n/locales/es.json");
  const onClose = jest.fn();
  const u = openWith(onClose);
  typeName(u, "Rex");
  fireEvent.press(u.getByTestId("add-dog-close"));
  expect(onClose).not.toHaveBeenCalled();
  const [title, body, buttons] = alertSpy.mock.calls[0];
  expect(title).toBe(es.common.discardTitle);
  expect(body).toBe(es.common.discardBody);
  expect(buttons.map((b) => b.text)).toEqual([es.common.keepEditing, es.common.discardConfirm]);
  buttons[1].onPress();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("closing while the dog is being saved is ignored (the save is not thrown away)", async () => {
  let resolveSave;
  mockMutateAsync.mockImplementation(() => new Promise((r) => { resolveSave = r; }));
  const onClose = jest.fn();
  const u = openWith(onClose);
  typeName(u, "Rex");
  fireEvent.press(u.getByTestId("add-dog-save"));
  await waitFor(() => expect(mockMutateAsync).toHaveBeenCalled());
  fireEvent.press(u.getByTestId("add-dog-close"));
  expect(alertSpy).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => resolveSave({ pet: { id: 9 } }));
  expect(onClose).toHaveBeenCalledTimes(1); // closed by the save itself
});
