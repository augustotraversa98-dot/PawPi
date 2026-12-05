// Emergency card with no pet in scope (night run 2, round-1 D-10): the screen keeps its header with
// a Back button (it used to render only a text line, so on-screen there was no way out). EN + ES.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

const mockLangRef = { current: "en" };
const mockGoBackOr = jest.fn();

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLangRef.current).useTranslation(),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("@/utils/navigationBack", () => ({ goBackOr: (...a) => mockGoBackOr(...a) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-native-qrcode-svg", () => () => null);
jest.mock("react-native-view-shot", () => ({ captureRef: jest.fn() }));
jest.mock("expo-sharing", () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));
jest.mock("@/components/Pets/PetAvatar", () => ({ PetAvatar: () => null }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: null }) }));
jest.mock("@/hooks/useEmergencyCard", () => ({
  useEmergencyCard: () => ({ data: undefined, isLoading: false, isError: false, refetch: jest.fn() }),
  useUpdateEmergencyCard: () => ({ mutate: jest.fn() }),
  useCreateEmergencyLink: () => ({ mutate: jest.fn() }),
  useRevokeEmergencyLink: () => ({ mutate: jest.fn() }),
  tagUrl: (t) => `https://web/p/tag/${t}`,
  cardUrl: (t) => `https://web/p/card/${t}`,
}));

import EmergencyCardScreen from "./emergency-card";

beforeEach(() => mockGoBackOr.mockClear());

test.each([
  ["en", "Back", "No pet selected"],
  ["es", "Atrás", "Ninguna mascota seleccionada"],
])("no pet (%s): header with a working Back button", (lang, backLabel, msg) => {
  mockLangRef.current = lang;
  const s = render(<EmergencyCardScreen />);
  const back = s.getByTestId("emergency-back");
  expect(back.props.accessibilityRole ?? back.props.role).toBeTruthy();
  expect(s.getByLabelText(backLabel)).toBeTruthy();
  expect(s.getByText(msg)).toBeTruthy();
  fireEvent.press(back);
  expect(mockGoBackOr).toHaveBeenCalledWith(expect.anything(), "/(tabs)/health");
});
