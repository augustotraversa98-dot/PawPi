// Care leagues card copy: title, tabs, a short empty line and one short XP note. EN + ES.
import React from "react";
import { render } from "@testing-library/react-native";

let mockLang = "en";
jest.mock("react-i18next", () => ({
  useTranslation: () =>
    require("@/i18n/testMock").makeReactI18nextMock(mockLang).useTranslation(),
}));
let mockBoard;
jest.mock("@/hooks/useLeaderboard", () => ({
  useLeaderboard: (_petId, flavor) => mockBoard(flavor),
  useSetLeaderboardArea: () => ({ mutate: jest.fn() }),
}));

import { fireEvent } from "@testing-library/react-native";
import { LeaderboardCard } from "./LeaderboardCard";

beforeEach(() => {
  mockLang = "en";
  mockBoard = () => ({ data: { board: [] }, isFetching: false });
});

test.each([
  ["en", "Care leagues 🏆", "No XP yet this week.", "Weekly XP: walks, ring closes, care actions and paws you give."],
  ["es", "Ligas de cuidado 🏆", "Todavía no hay XP esta semana.", "XP semanal: paseos, anillos cerrados, acciones de cuidado y patitas que das."],
])("shows only the title, the empty line and the XP note (%s)", (lang, title, empty, note) => {
  mockLang = lang;
  const { getByText, queryByText } = render(<LeaderboardCard petId={1} />);
  expect(getByText(title)).toBeTruthy();
  expect(getByText(empty)).toBeTruthy();
  expect(getByText(note)).toBeTruthy();
  expect(queryByText(/not likes|no por likes|never popularity|nunca popularidad|leaderboard\./)).toBeNull();
});

// Cold start / tab switch: before the first answer the board is unknown, not empty.
test("while the board loads: a spinner, never the 'No XP yet' line", () => {
  mockBoard = () => ({ data: undefined, isFetching: true });
  const { getByTestId, queryByText } = render(<LeaderboardCard petId={1} />);
  expect(getByTestId("leaderboard-loading")).toBeTruthy();
  expect(queryByText("No XP yet this week.")).toBeNull();
});

test("Nearby never asks for an area before (or without) the server's answer", () => {
  // Friends answered; Nearby is still loading (or failed offline: no data, not fetching).
  mockBoard = (flavor) =>
    flavor === "friends" ? { data: { board: [] }, isFetching: false } : { data: undefined, isFetching: false };
  const { getByText, queryByText, queryByPlaceholderText } = render(<LeaderboardCard petId={1} />);
  fireEvent.press(getByText("Nearby"));
  expect(queryByPlaceholderText("e.g. Palermo")).toBeNull();
  expect(queryByText("Opt in")).toBeNull();
  expect(queryByText("No XP yet this week.")).toBeNull();
});

test("Nearby with a real empty, ungated answer still offers the opt-in", () => {
  mockBoard = () => ({ data: { board: [], gated: false, flavor: "neighborhood" }, isFetching: false });
  const { getByText } = render(<LeaderboardCard petId={1} />);
  fireEvent.press(getByText("Nearby"));
  expect(getByText("Opt in")).toBeTruthy();
});
