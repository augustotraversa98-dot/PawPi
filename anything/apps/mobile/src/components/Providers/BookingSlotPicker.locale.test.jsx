// Night run 2 (R2-H): the slot calendar's month title and weekday headers follow the APP
// language (es-AR / en-GB), not the phone's locale, and update when the language changes.
import React from "react";
import { render } from "@testing-library/react-native";

let mockLang = "es";
jest.mock("react-i18next", () => ({ getI18n: () => ({ language: mockLang }) }));
jest.mock("@/hooks/useProviders", () => ({
  useProviderAvailability: () => ({ data: { time_zone: "UTC", availability: [] }, isLoading: false }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));

import BookingSlotPicker from "./BookingSlotPicker";

const props = { providerId: 3, capability: "vet", selected: null, onSelect: jest.fn(), t: (k) => k };

function expectedTitle(locale) {
  const now = new Date();
  const s = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(
    new Date(now.getFullYear(), now.getMonth(), 1),
  );
  return s.charAt(0).toLocaleUpperCase(locale) + s.slice(1);
}

test("Spanish app: capitalised Spanish month title", () => {
  mockLang = "es";
  const { getByText } = render(<BookingSlotPicker {...props} />);
  const title = expectedTitle("es-AR");
  expect(title).toMatch(/^[A-ZÁÉÍÓÚ]/);
  expect(getByText(title)).toBeTruthy();
});

test("English app: English month title", () => {
  mockLang = "en";
  const { getByText } = render(<BookingSlotPicker {...props} />);
  expect(getByText(expectedTitle("en-GB"))).toBeTruthy();
});

test("a language switch re-renders the title in the new language", () => {
  mockLang = "en";
  const view = render(<BookingSlotPicker {...props} />);
  expect(view.getByText(expectedTitle("en-GB"))).toBeTruthy();
  mockLang = "es";
  view.rerender(<BookingSlotPicker {...props} />);
  expect(view.getByText(expectedTitle("es-AR"))).toBeTruthy();
});
