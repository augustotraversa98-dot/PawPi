// R3-5-05 — the stock meal names the feeding forms store in English ("Breakfast", "Dinner", …) are shown
// in the app language: on the feeding form, on the generated reminder (Today) and so in the notification.
// A name the owner typed is kept as typed. Ids, times and stored values are untouched by the language.
import React from "react";
import { render, act } from "@testing-library/react-native";

let mockLang = "es";
jest.mock("react-i18next", () => {
  const catalogs = { en: require("@/i18n/locales/en.json"), es: require("@/i18n/locales/es.json") };
  const resolve = (cat, key) => key.split(".").reduce((o, part) => (o == null ? o : o[part]), cat);
  const t = (key, vars) => {
    let s = resolve(catalogs[mockLang], key);
    if (typeof s !== "string" && vars && typeof vars.count === "number") {
      s = resolve(catalogs[mockLang], key + (vars.count === 1 ? "_one" : "_other"));
    }
    if (typeof s !== "string") return vars?.defaultValue ?? key;
    if (vars) for (const [n, v] of Object.entries(vars)) s = s.replace(new RegExp(`{{\\s*${n}\\s*}}`, "g"), String(v));
    return s;
  };
  return { useTranslation: () => ({ t }), getI18n: () => ({ t }) };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/TimeField", () => () => null);
jest.mock("@/components/KeyboardSafeSheet", () => {
  const { View } = require("react-native");
  return ({ visible, header, footer, children }) =>
    visible ? (
      <View>
        {header}
        {children}
        {footer}
      </View>
    ) : null;
});

import { displayMealName, stockMealKey } from "./mealNames";
import { generateRemindersFromRoutine } from "./reminderGenerator";
import { ROUTINE_TYPES, ROUTINE_FREQUENCY } from "@/data/routinesData";
import FeedingRoutineModal from "@/components/Health/Reminders/FeedingRoutineModal";

const es = require("@/i18n/locales/es.json").generatedUi.meal.stock;
const en = require("@/i18n/locales/en.json").generatedUi.meal.stock;

afterEach(() => {
  mockLang = "es";
  jest.useRealTimers();
});

test("both catalogs name every stock meal, in English exactly as stored", () => {
  expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  for (const key of Object.keys(en)) {
    expect(stockMealKey(en[key])).toBe(key);
    expect(es[key]).not.toBe(en[key]);
  }
});

test("stock names follow the app language; typed names stay as typed", () => {
  expect(displayMealName("Breakfast")).toBe("Desayuno");
  expect(displayMealName(" dinner ")).toBe("Cena");
  expect(displayMealName("Comida de Rex 🍖")).toBe("Comida de Rex 🍖");
  expect(displayMealName("")).toBe("");
  expect(displayMealName(undefined)).toBeUndefined();
  mockLang = "en";
  expect(displayMealName("Breakfast")).toBe("Breakfast");
});

test("a feeding reminder for a stored 'Breakfast' reads Desayuno in Spanish (Today + notification)", () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 5, 10, 6, 0, 0));
  const reminders = generateRemindersFromRoutine({
    id: "100",
    petId: "42",
    isActive: true,
    notificationEnabled: true,
    type: ROUTINE_TYPES.FEEDING,
    createdAt: "2026-01-01T00:00:00.000Z",
    meals: [{ id: "m1", name: "Breakfast", time: "08:00", frequency: ROUTINE_FREQUENCY.DAILY, reminderEnabled: true }],
  });
  expect(reminders.length).toBeGreaterThan(0);
  expect(reminders[0].title).toBe("Desayuno");
  expect(reminders[0].description).toContain("desayuno");
  expect(reminders[0].description).not.toMatch(/breakfast/i);
  expect(reminders[0].mealId).toBe("m1");
});

test("the feeding form shows stock names in Spanish when editing a saved routine", async () => {
  const routine = {
    id: "r1",
    type: ROUTINE_TYPES.FEEDING,
    meals: [
      { name: "Breakfast", time: "08:00", frequency: ROUTINE_FREQUENCY.DAILY },
      { name: "Cena de Rex", time: "20:00", frequency: ROUTINE_FREQUENCY.DAILY },
    ],
  };
  const screen = render(
    <FeedingRoutineModal visible editingRoutine={routine} onClose={jest.fn()} onSave={jest.fn()} />,
  );
  await act(async () => {});
  expect(screen.getAllByText("Desayuno").length).toBeGreaterThan(0);
  expect(screen.getByText("Cena de Rex")).toBeTruthy();
  expect(screen.queryByText("Breakfast")).toBeNull();
});

test("a new 2-meal routine starts with Desayuno / Cena in Spanish", async () => {
  const screen = render(<FeedingRoutineModal visible onClose={jest.fn()} onSave={jest.fn()} />);
  await act(async () => {});
  const { fireEvent } = require("@testing-library/react-native");
  const twoMeals = screen.getAllByRole("button").find((b) => {
    try {
      return !!require("@testing-library/react-native").within(b).queryByText(/2/);
    } catch {
      return false;
    }
  });
  fireEvent.press(twoMeals);
  expect(screen.getAllByText("Desayuno").length).toBeGreaterThan(0);
  expect(screen.getByText("Cena")).toBeTruthy();
  expect(screen.queryByText("Breakfast")).toBeNull();
  expect(screen.queryByText("Dinner")).toBeNull();
});
