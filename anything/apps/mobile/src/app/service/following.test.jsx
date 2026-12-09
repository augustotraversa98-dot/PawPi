import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

// Ticket 2.92 — "Businesses you follow" list: renders real followed providers, and an empty state
// when there are none. Hooks/router mocked so this isolates the screen.

let mockFollowedData = [];
let mockFollowedExtra = {};
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/hooks/useProviders", () => ({
  useFollowedProviders: () => ({ data: mockFollowedData, isLoading: false, refetch: jest.fn(), ...mockFollowedExtra }),
}));

import FollowingBusinessesScreen from "./following";

describe("FollowingBusinessesScreen (2.92)", () => {
  it("renders the businesses the user follows", () => {
    mockFollowedData = [
      { id: 1, name: "Happy Paws", slug: "happy-paws", provider_type: "vet" },
      { id: 2, name: "Corner Pet Shop", slug: "corner", provider_type: "shop" },
    ];
    const { getByText, getAllByTestId, queryByTestId } = render(<FollowingBusinessesScreen />);
    expect(getByText("Happy Paws")).toBeTruthy();
    expect(getByText("Corner Pet Shop")).toBeTruthy();
    expect(getAllByTestId("following-row")).toHaveLength(2);
    expect(getByText("Veterinaria")).toBeTruthy();
    expect(getByText("Tienda")).toBeTruthy();
    expect(queryByTestId("following-empty")).toBeNull();
  });

  it("shows the empty state when following nobody", () => {
    mockFollowedData = [];
    const { getByTestId } = render(<FollowingBusinessesScreen />);
    expect(getByTestId("following-empty")).toBeTruthy();
  });

  // R4-4-02: a failed read is an error with Retry (Spanish), never "you follow nobody".
  it("shows a translated error with Retry when the list fails to load", () => {
    const refetch = jest.fn();
    mockFollowedData = undefined;
    mockFollowedExtra = { isError: true, refetch };
    const { getByTestId, getByText, queryByTestId } = render(<FollowingBusinessesScreen />);
    expect(queryByTestId("following-empty")).toBeNull();
    expect(getByText("Algo salió mal. Intentá de nuevo.")).toBeTruthy();
    fireEvent.press(getByTestId("following-error-retry"));
    expect(refetch).toHaveBeenCalled();
    mockFollowedExtra = {};
  });
});
