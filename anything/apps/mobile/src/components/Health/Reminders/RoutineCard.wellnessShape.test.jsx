// QA 2026-12-04: a wellness-check routine whose items are stored as a schedule OBJECT ({ day, time, frequency })
// instead of a list crashed "Reminders & routines" with "undefined is not a function" (`.map` on an object).
// One such row exists in production. The card must render, in EN and ES.
import React from "react";
import { render } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("@/utils/calendarIntegration", () => ({ addWalkToCalendar: jest.fn(), addWalksToCalendar: jest.fn() }));

import RoutineCard from "./RoutineCard";

const base = { id: "w1", type: "wellness_check", petId: 1, petName: "Mango", isActive: true, title: "Wellness" };

describe.each(["en", "es"])("RoutineCard wellness items shape (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });
  afterAll(() => {
    delete global.__lang;
  });

  test("a schedule object instead of a list does not crash the card", () => {
    const routine = { ...base, wellnessCheckItems: { day: "monday", time: "09:00", frequency: "weekly" } };
    expect(() => render(<RoutineCard routine={routine} onEdit={jest.fn()} onToggle={jest.fn()} onDelete={jest.fn()} />)).not.toThrow();
  });

  test("a JSON string instead of a list does not crash the card", () => {
    const routine = { ...base, wellnessCheckItems: '["general"]' };
    expect(() => render(<RoutineCard routine={routine} onEdit={jest.fn()} onToggle={jest.fn()} onDelete={jest.fn()} />)).not.toThrow();
  });

  test("a real list still renders", () => {
    const routine = {
      ...base,
      wellnessCheckItems: [{ checkType: "weight", reminderEnabled: true, time: "09:00", frequency: "weekly", days: [0] }],
    };
    expect(() => render(<RoutineCard routine={routine} onEdit={jest.fn()} onToggle={jest.fn()} onDelete={jest.fn()} />)).not.toThrow();
  });
});
