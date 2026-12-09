// The Today walk card in Spanish: the urgent badge and the pace were raw English ("TIME-SENSITIVE", "active").

import React from "react";
import { render } from "@testing-library/react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Mango" } }) }));
jest.mock("@/utils/calendarIntegration", () => ({ addWalkToCalendar: jest.fn() }));
jest.mock("./StartWalkModal", () => () => null);
jest.mock("./PostWalkFeedbackModal", () => () => null);

import WalkCountdownCard from "./WalkCountdownCard";

test("Spanish: urgent badge and pace are translated", () => {
  const reminder = {
    id: "r1",
    title: "Paseo de la mañana",
    timeSensitive: true,
    walkDuration: 40,
    walkPace: "active",
    nextTriggerAt: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
  };
  const { getByText, queryByText } = render(
    <WalkCountdownCard reminder={reminder} onComplete={jest.fn()} onSnooze={jest.fn()} />,
  );
  expect(getByText("URGENTE")).toBeTruthy();
  expect(queryByText("TIME-SENSITIVE")).toBeNull();
  expect(getByText("Mango · 40 min · Activo")).toBeTruthy();
});
