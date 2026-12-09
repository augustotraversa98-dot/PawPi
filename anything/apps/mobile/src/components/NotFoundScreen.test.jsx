// The friendly "not found" screen that release builds show instead of the template's developer route list
// (which was English-only and listed every internal screen). Spanish is the default app language.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

const mockReplace = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: mockReplace }) }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));

const { NotFoundScreen } = require("./NotFoundScreen");

beforeEach(() => mockReplace.mockClear());

test("shows the Spanish copy and no internal route names", () => {
  const { getByText, queryByText } = render(<NotFoundScreen />);
  getByText("No encontramos esta pantalla");
  getByText("Puede que el enlace esté roto o que esta página ya no exista.");
  expect(queryByText(/doesn't exist/)).toBeNull();
});

test("'Ir al inicio' goes to the app entry point, which routes signed-in and signed-out people", () => {
  const { getByText } = render(<NotFoundScreen />);
  fireEvent.press(getByText("Ir al inicio"));
  expect(mockReplace).toHaveBeenCalledWith("/");
});
