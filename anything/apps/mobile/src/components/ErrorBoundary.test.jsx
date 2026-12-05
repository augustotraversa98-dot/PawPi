import React from "react";
import { StyleSheet, Text } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: mockReplace }) }));
const mockReloadApp = jest.fn(() => Promise.resolve(true));
jest.mock("@/utils/reloadApp", () => ({ reloadApp: (...a) => mockReloadApp(...a) }));
jest.mock("@/telemetry/track", () => ({ trackRenderError: jest.fn() }));

import { ErrorBoundary, RouteErrorBoundary } from "./ErrorBoundary";

// Module-scoped so the same component identity can throw on the boundary's first
// mount, then render cleanly after "Try again" re-mounts it (a caught error tears
// down the whole subtree, so this is the hook a test has into "the underlying
// problem went away").
let shouldThrow = true;
function Bomb() {
  if (shouldThrow) {
    throw new Error("boom");
  }
  return <Text>Recovered</Text>;
}

describe("ErrorBoundary", () => {
  let consoleErrorSpy;

  beforeEach(() => {
    shouldThrow = true;
    consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it("renders its children when nothing throws", () => {
    const { getByText } = render(
      <ErrorBoundary>
        <Text>All good</Text>
      </ErrorBoundary>,
    );
    expect(getByText("All good")).toBeTruthy();
  });

  it("shows the fallback and logs the error when a child throws", () => {
    const { getByText, queryByText } = render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(queryByText("Recovered")).toBeNull();
    expect(getByText("Something went wrong")).toBeTruthy();
    expect(getByText(/We hit a snag/)).toBeTruthy();
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it("resets and re-renders the children when Try again is pressed", () => {
    const { getByText, queryByText } = render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(getByText("Something went wrong")).toBeTruthy();

    shouldThrow = false;
    fireEvent.press(getByText("Try again"));

    expect(getByText("Recovered")).toBeTruthy();
    expect(queryByText("Something went wrong")).toBeNull();
  });

  // F-12 (Android QA 2026-12-04): the button sat at the left edge under centred text.
  it("centres the Try again button", () => {
    const { getByRole } = render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    const button = getByRole("button", { name: "Try again" });
    expect(StyleSheet.flatten(button.props.style).alignSelf).toBe("center");
  });
});

// Round-2 A-03: the root boundary can't navigate (its navigator is unmounted), so Retry re-mounts the
// same screen. When that throws again, offer a restart instead of an endless Retry loop.
describe("ErrorBoundary crash loop", () => {
  let consoleErrorSpy;
  beforeEach(() => {
    shouldThrow = true;
    mockReloadApp.mockClear();
    consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => consoleErrorSpy.mockRestore());

  it("offers only Try again on the first failure", () => {
    const { queryByTestId } = render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    expect(queryByTestId("error-boundary-restart")).toBeNull();
  });

  it("offers Restart PawPi after Try again fails, and it reloads the app", () => {
    const { getByText, getByTestId } = render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
    fireEvent.press(getByText("Try again")); // still throwing
    expect(getByText("Restart PawPi")).toBeTruthy();
    fireEvent.press(getByTestId("error-boundary-restart"));
    expect(mockReloadApp).toHaveBeenCalledTimes(1);
  });
});

describe("RouteErrorBoundary (expo-router route-level export)", () => {
  beforeEach(() => mockReplace.mockClear());

  it("offers Try again (calls expo-router retry) and Go home (back through the launch gate)", () => {
    const retry = jest.fn();
    const { getByText, getByRole } = render(
      <RouteErrorBoundary error={new Error("x")} retry={retry} />,
    );
    expect(getByText("Something went wrong")).toBeTruthy();
    fireEvent.press(getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    fireEvent.press(getByRole("button", { name: "Go home" }));
    expect(mockReplace).toHaveBeenCalledWith("/");
  });

  it("never shows the raw error message", () => {
    const { queryByText } = render(
      <RouteErrorBoundary error={new Error("secret stack detail")} retry={jest.fn()} />,
    );
    expect(queryByText(/secret stack detail/)).toBeNull();
  });

  it("survives a navigation failure on Go home", () => {
    mockReplace.mockImplementationOnce(() => {
      throw new Error("no navigator");
    });
    const { getByRole } = render(<RouteErrorBoundary error={new Error("x")} retry={jest.fn()} />);
    expect(() => fireEvent.press(getByRole("button", { name: "Go home" }))).not.toThrow();
  });

  it("is exported as the ErrorBoundary of the tab shell, the More stack and Search", () => {
    // Static check: requiring the route files pulls the whole screen graph into this test.
    const fs = require("fs");
    const path = require("path");
    for (const rel of ["app/(tabs)/_layout.jsx", "app/(tabs)/more/_layout.jsx", "app/search.jsx"]) {
      const src = fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
      expect(src).toMatch(
        /export \{ RouteErrorBoundary as ErrorBoundary \} from "@\/components\/ErrorBoundary";/,
      );
    }
  });
});
