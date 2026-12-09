// R4-4-11: Dog Profile when the pets read fails — a translated error with Retry (EN + ES), never a blank
// "My dog" profile with empty fields.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

let mockPetQuery;
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("expo-image", () => ({ Image: () => null }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("@/hooks/useBottomClearance", () => () => 0);
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => mockPetQuery }));
jest.mock("@/hooks/useGroomSessions", () => ({ useGroomSessions: () => ({ data: [] }) }));
jest.mock("@/utils/auth/useUser", () => () => ({ data: { id: "u1" } }));

import ProfileScreen from "./profile";

describe.each([
  ["en", "Something went wrong. Please try again.", "Try again", "My Dog"],
  ["es", "Algo salió mal. Intentá de nuevo.", "Reintentar", "Mi perro"],
])("Dog Profile load error (%s)", (lang, message, retry, myDog) => {
  beforeEach(() => {
    global.__lang = lang;
  });
  afterAll(() => {
    delete global.__lang;
  });

  test("shows the error with Retry instead of an empty profile", () => {
    const refetch = jest.fn();
    mockPetQuery = { data: undefined, isLoading: false, isError: true, refetch };
    const { getByText, getByTestId, queryByText } = render(<ProfileScreen />);
    expect(getByText(message)).toBeTruthy();
    expect(queryByText(myDog)).toBeNull();
    expect(getByText(retry)).toBeTruthy();
    fireEvent.press(getByTestId("dog-profile-error-retry"));
    expect(refetch).toHaveBeenCalled();
  });
});
