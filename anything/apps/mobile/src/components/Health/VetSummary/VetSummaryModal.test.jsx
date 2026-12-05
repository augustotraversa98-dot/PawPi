// Render pins for the REAL Vet Summary modal (ticket 2.50): no mock data; renders the
// fetched summary + insight flags + disclaimer; range switch refetches; Share builds text.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Share } from "react-native";

let mockSummary;

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/utils/dateUtils", () => ({ getLocalPostDateString: () => "2026-06-18" }));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 1, name: "Rex" } }),
}));
const mockUseVetSummary = jest.fn();
jest.mock("@/hooks/useVetSummary", () => ({ useVetSummary: (...a) => mockUseVetSummary(...a) }));

import VetSummaryModal from "./VetSummaryModal";

beforeEach(() => {
  mockSummary = {
    pet: { name: "Rex" },
    range: { from: "2026-06-11", to: "2026-06-18" },
    food: { count: 6, lowAppetiteCount: 0, recent: [] },
    poo: { count: 5, abnormalCount: 0 },
    pee: { count: 4, concernCount: 0 },
    vomit: { episodes: 3, events: [{}, {}, {}] },
    weight: { series: [{ weight: 50, unit: "lbs" }, { weight: 46, unit: "lbs" }] },
    meds: [{ name: "Apoquel", dose: "16mg", given: 6, missed: 1, total: 7 }],
    photoChecks: { count: 4, byArea: {} },
    walks: {
      count: 3,
      totalMinutes: 82,
      perWeek: 2,
      items: [
        { start_time: "2026-06-17T08:00:00Z", duration_minutes: 30, distance: 1.4 },
        { start_time: "2026-06-14T08:00:00Z", duration_minutes: 25, distance: 1.2 },
        { start_time: "2026-06-11T08:00:00Z", duration_minutes: 27, distance: 1.3 },
      ],
    },
    wellness: { count: 1 },
    conditions: [{ condition: "Arthritis", status: "active" }],
    allergies: [],
  };
  mockUseVetSummary.mockReturnValue({ data: mockSummary, isLoading: false, error: null });
});

test("renders real data with insight flags + disclaimer (no mock)", () => {
  const { getByText, getByTestId } = render(<VetSummaryModal visible onClose={jest.fn()} />);
  expect(getByTestId("vetsummary-recap")).toBeTruthy();
  // a weight-loss + vomiting + missed-med flag should surface
  expect(getByTestId("flag-weight-loss")).toBeTruthy();
  expect(getByTestId("flag-vomiting")).toBeTruthy();
  expect(getByText(/does not diagnose/)).toBeTruthy();
});

test("shows the walk pattern (frequency + recent per-walk durations)", () => {
  const { getByTestId, getByText } = render(<VetSummaryModal visible onClose={jest.fn()} />);
  expect(getByTestId("walk-pattern")).toBeTruthy();
  expect(getByText("≈2 walks/week · recent: 30, 25, 27 min")).toBeTruthy();
});

test("switching the range re-invokes the summary query with new dates", () => {
  const { getByTestId } = render(<VetSummaryModal visible onClose={jest.fn()} />);
  mockUseVetSummary.mockClear();
  fireEvent.press(getByTestId("range-30days"));
  // from = 2026-05-19 (30 days before 2026-06-18)
  expect(mockUseVetSummary).toHaveBeenCalledWith(1, "2026-05-19", "2026-06-18", true);
});

test("Share builds a text summary via the system share sheet", () => {
  const spy = jest.spyOn(Share, "share").mockResolvedValue({});
  const { getByTestId } = render(<VetSummaryModal visible onClose={jest.fn()} />);
  fireEvent.press(getByTestId("vetsummary-share"));
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0][0].message).toContain("PawPi Vet Summary — Rex");
  spy.mockRestore();
});

// R6-3-02: a share sheet that cannot open used to be a silent no-op.
test("a share sheet that cannot open shows a message instead of nothing", async () => {
  const { Alert } = require("react-native");
  const spy = jest.spyOn(Share, "share").mockRejectedValue(new Error("unavailable"));
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId } = render(<VetSummaryModal visible onClose={jest.fn()} />);
  fireEvent.press(getByTestId("vetsummary-share"));
  await waitFor(() => expect(alert).toHaveBeenCalledWith("Couldn't share. Please try again."));
  spy.mockRestore();
  alert.mockRestore();
});

test("loading state shows a spinner, not fabricated data", () => {
  mockUseVetSummary.mockReturnValue({ data: null, isLoading: true, error: null });
  const { queryByTestId } = render(<VetSummaryModal visible onClose={jest.fn()} />);
  expect(queryByTestId("vetsummary-recap")).toBeNull();
});

test("is built on the shared keyboard-safe shell, so questions stay above the keyboard", () => {
  const { getByTestId } = render(<VetSummaryModal visible onClose={jest.fn()} />);
  expect(getByTestId("keyboard-sheet-scroll")).toBeTruthy();
  expect(getByTestId("keyboard-sheet-header")).toBeTruthy();
});

test("typing never remounts a question field; Return moves on without closing the keyboard", () => {
  const { getByTestId } = render(<VetSummaryModal visible onClose={jest.fn()} />);
  [0, 1, 2].forEach((i) => {
    const before = getByTestId(`question-${i}`);
    fireEvent.changeText(before, "Why?");
    expect(getByTestId(`question-${i}`)).toBe(before);
    expect(before.props.value).toBe("Why?");
  });
  expect(getByTestId("question-0").props.returnKeyType).toBe("next");
  expect(getByTestId("question-0").props.blurOnSubmit).toBe(false);
  expect(getByTestId("question-2").props.returnKeyType).toBe("done");
  expect(getByTestId("question-2").props.blurOnSubmit).toBe(true);
  expect(() => fireEvent(getByTestId("question-0"), "submitEditing")).not.toThrow();
});

// Night run 2 (R2-E): the range chips announce which one is selected.
test("range chips expose a button role and the selected state", () => {
  const { getByTestId } = render(<VetSummaryModal visible onClose={jest.fn()} />);
  expect(getByTestId("range-7days").props.accessibilityState).toMatchObject({ selected: true });
  fireEvent.press(getByTestId("range-30days"));
  expect(getByTestId("range-30days").props.accessibilityState).toMatchObject({ selected: true });
  expect(getByTestId("range-7days").props.accessibilityState).toMatchObject({ selected: false });
  expect(getByTestId("range-30days").props.accessibilityRole).toBe("button");
});

// R4-4-15: a failed read shows the translated message with a Retry that refetches.
test("load error shows the message with Retry", () => {
  const refetch = jest.fn();
  mockUseVetSummary.mockReturnValue({ data: undefined, isLoading: false, error: new Error("x"), refetch });
  const { getByText, getByTestId } = render(<VetSummaryModal visible onClose={jest.fn()} />);
  expect(getByText("Couldn't load the summary. Pull the latest logs and try again.")).toBeTruthy();
  fireEvent.press(getByTestId("vetsummary-error-retry"));
  expect(refetch).toHaveBeenCalled();
});
