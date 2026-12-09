// Nutrition + food-recall alerts (ticket 2.75):
//   - the non-diagnostic disclaimer is always present;
//   - saving a plan posts the right body (brand/product/form);
//   - a recall alert for the pet renders + dismisses.
// Hooks are mocked.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

let mockPlans;
let mockRecalls;
let mockSave;
let mockDismiss;

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k) => k }) }));
let mockPet = { id: 5, name: "Rex" };
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: mockPet }),
}));
jest.mock("@/hooks/useNutrition", () => ({
  useNutritionPlans: () => mockPlans,
  useSaveNutritionPlan: () => mockSave,
  useRecallMatches: () => mockRecalls,
  useDismissRecall: () => mockDismiss,
}));

import NutritionScreen from "./nutrition";

beforeEach(() => {
  mockPet = { id: 5, name: "Rex" };
  mockPlans = { data: [] };
  mockRecalls = { data: [] };
  mockSave = { mutateAsync: jest.fn().mockResolvedValue({}), isPending: false };
  mockDismiss = { mutate: jest.fn() };
});

it("always shows the non-diagnostic disclaimer", () => {
  const { getByTestId } = render(<NutritionScreen />);
  expect(getByTestId("nutrition-disclaimer")).toBeTruthy();
});

it("saves a plan with the right body", async () => {
  const { getByTestId } = render(<NutritionScreen />);
  fireEvent.changeText(getByTestId("nutrition-brand"), "Acme");
  fireEvent.changeText(getByTestId("nutrition-product"), "Chicken");
  fireEvent.press(getByTestId("nutrition-form-dry"));
  fireEvent.press(getByTestId("nutrition-submit"));
  await waitFor(() =>
    expect(mockSave.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        pet_id: 5,
        food_brand: "Acme",
        food_product: "Chicken",
        food_form: "dry",
      }),
    ),
  );
});

it("renders a recall alert for the pet and dismisses it", () => {
  mockRecalls = {
    data: [
      { id: 3, pet_id: 5, pet_name: "Rex", brand: "Acme", reason: "salmonella", url: "https://r" },
    ],
  };
  const { getByTestId } = render(<NutritionScreen />);
  expect(getByTestId("recall-3")).toBeTruthy();
  fireEvent.press(getByTestId("recall-dismiss-3"));
  expect(mockDismiss.mutate).toHaveBeenCalledWith(3, expect.objectContaining({ onError: expect.any(Function) }));
});

it("Back opened from a deep link (no history) goes to Health instead of dead-ending", () => {
  mockRouter.canGoBack.mockReturnValueOnce(false);
  const { getByLabelText } = render(<NutritionScreen />);
  fireEvent.press(getByLabelText("common.back"));
  expect(mockRouter.replace).toHaveBeenCalledWith("/(tabs)/health");
  expect(mockRouter.back).not.toHaveBeenCalled();
});

// R2-C-15: switching to a pet without a plan must not keep (and later save) the previous pet's values.
it("clears the previous pet's values when switching to a pet without a plan", () => {
  mockPlans = { data: [{ id: 1, pet_id: 5, food_brand: "Acme", food_product: "Pollo", daily_portion: "2 tazas", target_calories: 900, notes: "sin granos" }] };
  const view = render(<NutritionScreen />);
  expect(view.getByTestId("nutrition-brand").props.value).toBe("Acme");
  mockPet = { id: 6, name: "Luna" };
  mockPlans = { data: [] };
  view.rerender(<NutritionScreen />);
  expect(view.getByTestId("nutrition-brand").props.value).toBe("");
  expect(view.getByTestId("nutrition-product").props.value).toBe("");
});

it("keeps typed values for an unsaved plan while the pet stays the same", () => {
  const view = render(<NutritionScreen />);
  fireEvent.changeText(view.getByTestId("nutrition-brand"), "Ñandú Foods");
  view.rerender(<NutritionScreen />);
  expect(view.getByTestId("nutrition-brand").props.value).toBe("Ñandú Foods");
});

// R4-4-17: the plan form never shows (empty) before the saved plan is read — saving it created a
// second plan, and a failed read looked like the plan was lost.
it("while the plan loads: spinner, no empty form to save", () => {
  mockPlans = { data: undefined, isLoading: true };
  const { getByTestId, queryByTestId } = render(<NutritionScreen />);
  expect(getByTestId("nutrition-loading")).toBeTruthy();
  expect(queryByTestId("nutrition-submit")).toBeNull();
});

it("failed plan read: error with Retry, no empty form to save", () => {
  const refetch = jest.fn();
  mockPlans = { data: undefined, isLoading: false, isError: true, refetch };
  const { getByTestId, queryByTestId } = render(<NutritionScreen />);
  expect(queryByTestId("nutrition-submit")).toBeNull();
  fireEvent.press(getByTestId("nutrition-error-retry"));
  expect(refetch).toHaveBeenCalled();
});


// R6-1-02: recall links come from an ingested feed. A non-web scheme must never reach Linking, and a web link
// with no scheme still opens (as https).
it("recall link: refuses javascript:/intent: links and opens plain web links as https", async () => {
  const { Linking, Alert } = require("react-native");
  const openSpy = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockRecalls = {
    data: [
      { id: 7, pet_id: 5, pet_name: "Rex", reason: "x", url: "javascript:alert(1)" },
      { id: 8, pet_id: 5, pet_name: "Rex", reason: "x", url: "intent://evil#Intent;end" },
      { id: 9, pet_id: 5, pet_name: "Rex", reason: "x", url: "www.fda.gov/recall" },
    ],
  };
  const { getByTestId } = render(<NutritionScreen />);
  fireEvent.press(getByTestId("recall-link-7"));
  fireEvent.press(getByTestId("recall-link-8"));
  fireEvent.press(getByTestId("recall-link-9"));
  await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1));
  expect(openSpy).toHaveBeenCalledWith("https://www.fda.gov/recall");
  expect(alertSpy).toHaveBeenCalledTimes(2);
  openSpy.mockRestore();
  alertSpy.mockRestore();
});
