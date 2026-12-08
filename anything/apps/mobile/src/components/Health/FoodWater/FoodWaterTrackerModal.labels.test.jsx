import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

// QA night 2026-12-05 (N-05): the appetite, water-intake and meal-type chips printed their stored keys
// ("low", "normal", "high", "breakfast"…) instead of words in the app's language.
jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key, i18n: { language: "es" } }) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 1, species: "dog" } }) }));
jest.mock("@/hooks/useHealthTracking", () => ({ useLogFood: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }) }));

import FoodWaterTrackerModal from "./FoodWaterTrackerModal";

const RAW = ["low", "normal", "high", "breakfast", "lunch", "dinner", "snack", "treat"];
const expectNoRawKeys = (screen) => {
  for (const raw of RAW) expect(screen.queryByText(raw)).toBeNull();
};

describe("FoodWaterTrackerModal chips use translated labels", () => {
  it("water form: intake level chips", () => {
    const screen = render(<FoodWaterTrackerModal visible onClose={jest.fn()} />);
    fireEvent.press(screen.getByText("trackers.foodWater.optionWater"));
    expect(screen.getByText("health.feeding.appetiteLow")).toBeTruthy();
    expect(screen.getByText("health.feeding.appetiteNormal")).toBeTruthy();
    expect(screen.getByText("health.feeding.appetiteHigh")).toBeTruthy();
    expectNoRawKeys(screen);
  });

  it("food form: meal type and appetite chips", () => {
    const screen = render(<FoodWaterTrackerModal visible onClose={jest.fn()} />);
    fireEvent.press(screen.getByText("trackers.foodWater.optionFood"));
    fireEvent.press(screen.getByText("trackers.foodWater.somethingChanged"));
    for (const type of ["breakfast", "lunch", "dinner", "snack", "treat"]) {
      expect(screen.getByText(`trackers.foodWater.mealTypes.${type}`)).toBeTruthy();
    }
    expect(screen.getByText("health.feeding.appetiteLow")).toBeTruthy();
    expectNoRawKeys(screen);
  });
});
