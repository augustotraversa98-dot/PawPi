// Night run 2 (area B): the "Adopt me" feed card never shows stored enums raw ("male · large"); in Spanish they read
// "Macho/Hembra", "Grande", and a known breed is localized too.
import React from "react";
import { render } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props) => <View {...props} /> };
});

import { AdoptionFeedCard } from "./AdoptionFeedCard";

test("gender and size are shown in Spanish, never raw", () => {
  const { getByText, queryByText } = render(
    <AdoptionFeedCard listing={{ id: 1, name: "Luna", gender: "female", size: "large", photo_urls: [] }} onPress={jest.fn()} />,
  );
  expect(getByText(/Hembra · Grande/)).toBeTruthy();
  expect(queryByText(/female|large/)).toBeNull();
});

test("an unknown stored value falls back to itself instead of a raw key", () => {
  const { getByText } = render(
    <AdoptionFeedCard listing={{ id: 2, name: "Toby", size: "giant", photo_urls: [] }} onPress={jest.fn()} />,
  );
  expect(getByText(/giant/)).toBeTruthy();
});

// R2-G-25 (night 7): age read "2y 3m" (English shorthand) in Spanish too.
test("age reads in Spanish with plurals", () => {
  const { getByText, queryByText } = render(
    <AdoptionFeedCard listing={{ id: 3, name: "Rex", age_years: 2, age_months: 1, photo_urls: [] }} onPress={jest.fn()} />,
  );
  expect(getByText(/2 años 1 mes/)).toBeTruthy();
  expect(queryByText(/2y|1m\b/)).toBeNull();
});
