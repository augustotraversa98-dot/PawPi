import React from "react";
import { render } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: jest.fn() }) }));
jest.mock("@/utils/reloadApp", () => ({ reloadApp: jest.fn() }));
jest.mock("@/telemetry/track", () => ({ trackRenderError: jest.fn() }));

import { RouteErrorBoundary } from "./ErrorBoundary";

describe("RouteErrorBoundary (Spanish)", () => {
  it("renders the fallback copy in Spanish", () => {
    const { getByText } = render(<RouteErrorBoundary error={new Error("x")} retry={jest.fn()} />);
    expect(getByText("Algo salió mal")).toBeTruthy();
    expect(getByText("Reintentar")).toBeTruthy();
    expect(getByText("Ir al inicio")).toBeTruthy();
  });
});
