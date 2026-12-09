// R3-4: ReviewCard called t() without declaring it (a ReferenceError as soon as a review had no reviewer
// name), and "with {pet}" was English for Spanish users.
import React from "react";
import { render } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/moderation/ModerationMenu", () => ({ ModerationMenu: () => null }));

import ReviewsPanel from "./ReviewsPanel";

const t = require("@/i18n/testMock").makeReactI18nextMock("es").useTranslation().t;

test("a review without a reviewer name renders the Spanish fallback and the pet in Spanish", () => {
  const review = { id: 1, rating: 5, reviewer_name: null, pet_name: "Luna", body: "¡Excelente!", created_at: "2026-11-02T12:00:00Z" };
  const { getByText, queryByText } = render(<ReviewsPanel reviews={[review]} t={t} />);
  expect(getByText("Dueño de mascota")).toBeTruthy();
  expect(getByText("con Luna")).toBeTruthy();
  expect(queryByText(/with Luna/)).toBeNull();
});
