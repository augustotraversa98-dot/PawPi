import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

// QA night 2026-12-05 (N-10): a new feeding routine was saved with English meal names ("Breakfast", "Dinner") in the
// Spanish app, and those names show in reminders and notifications. The presets now use the app language, like walks.
jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key, opts) => (opts?.count != null ? `${key}:${opts.count}` : key), i18n: { language: "es" } }),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import FeedingRoutineModal from "./FeedingRoutineModal";

const open = () => render(<FeedingRoutineModal visible onClose={jest.fn()} onSave={jest.fn()} petName="Mango" />);

describe("FeedingRoutineModal preset meal names", () => {
  it.each([
    [1, ["walkRoutine.mealName"]],
    [2, ["walkRoutine.breakfast", "walkRoutine.dinner"]],
    [3, ["walkRoutine.breakfast", "walkRoutine.lunch", "walkRoutine.dinner"]],
  ])("%i meal(s) a day are named in the app language", (count, keys) => {
    const screen = open();
    fireEvent.press(screen.getByText(`routinesUi.shared.mealsPerDay:${count}`));
    for (const key of keys) expect(screen.getAllByText(key).length).toBeGreaterThan(0);
    for (const english of ["Meal", "Breakfast", "Lunch", "Dinner"]) expect(screen.queryByText(english)).toBeNull();
  });
});
