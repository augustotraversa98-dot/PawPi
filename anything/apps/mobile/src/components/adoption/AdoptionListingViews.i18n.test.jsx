// Night run 2 R2-G-14: adoption cards/detail showed stored enum values ("male", "xlarge",
// "up to date", "high energy") and English "2y 3m" with the app in Spanish.
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("expo-av", () => ({ Video: () => null, ResizeMode: {} }));
jest.mock("@/components/Map/MapLocationView", () => () => null);
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));

import React from "react";
import { render } from "@testing-library/react-native";
import { DogProfileCard, ageLabel, enumLabel } from "./AdoptionListingViews";

const { useTranslation } = require("react-i18next");
const { t } = useTranslation();

test("age reads in Spanish with plurals", () => {
  expect(ageLabel(2, 3, t)).toBe("2 años 3 meses");
  expect(ageLabel(1, 1, t)).toBe("1 año 1 mes");
  expect(ageLabel(0, 0, t)).toBe("Edad desconocida");
});

test("enum values are translated; unknown ones are shown readable, never as an i18n key", () => {
  expect(enumLabel(t, "gender", "male")).toBe("Macho");
  expect(enumLabel(t, "size", "xlarge")).toBe("Extra grande");
  expect(enumLabel(t, "vaccination", "up_to_date")).toBe("Al día");
  expect(enumLabel(t, "energy", "high")).toBe("Mucha energía");
  expect(enumLabel(t, "size", "giant_breed")).toBe("giant breed");
  expect(enumLabel(t, "size", null)).toBeNull();
});

// The card in the store shows only the main photo + main details + "Ver más" (Tats 2026-12-13); energy and the rest
// live inside the pet page.
test("the browse card's info row and See more are Spanish, with no extra chips", () => {
  const listing = {
    id: 1,
    name: "Mango",
    age_years: 2,
    age_months: 0,
    size: "large",
    gender: "female",
    energy_level: "low",
    adoption_fee_cents: 0,
    photo_urls: [],
  };
  const { getByText, queryByText } = render(<DogProfileCard listing={listing} onPress={() => {}} />);
  expect(getByText("2 años · Grande · Hembra")).toBeTruthy();
  expect(getByText("Ver más")).toBeTruthy();
  expect(queryByText("Poca energía")).toBeNull();
  expect(queryByText(/female|large|\blow\b/)).toBeNull();
});
