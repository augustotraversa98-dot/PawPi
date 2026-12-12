// Long press on "patitas" opens who pawed (Tats, 2026-12-12).
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

let mockState = { data: [], isLoading: false, isError: false };
const mockPush = jest.fn();
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("@/hooks/useFeedPosts", () => ({
  usePostPawers: () => ({ ...mockState, refetch: jest.fn() }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));

import { PawersModal } from "./PawersModal";

beforeEach(() => {
  mockPush.mockReset();
  mockState = { data: [], isLoading: false, isError: false };
});

describe("PawersModal", () => {
  it("lists each pawer's pet and opens its profile, closing the sheet(s) first", () => {
    mockState.data = [
      { user_id: 7, pet_id: 1, pet_name: "Rex", pet_handle: "rex", username: "Ana" },
      { user_id: 8, pet_id: null, pet_name: null, pet_handle: null, username: "Leo" },
    ];
    const onClose = jest.fn();
    const onBeforeNavigate = jest.fn();
    const { getByText, getByTestId } = render(
      <PawersModal visible postId={5} onClose={onClose} onBeforeNavigate={onBeforeNavigate} />,
    );
    expect(getByText("Patitas")).toBeTruthy();
    expect(getByText("Rex")).toBeTruthy();
    expect(getByText("@rex")).toBeTruthy();
    expect(getByText("Leo")).toBeTruthy();
    fireEvent.press(getByTestId("pawer-row-7"));
    expect(onClose).toHaveBeenCalled();
    expect(onBeforeNavigate).toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/pet-profile", params: { petId: "1" } });
  });

  it("shows the Spanish empty state", () => {
    const { getByText } = render(<PawersModal visible postId={5} onClose={jest.fn()} />);
    expect(getByText("Todavía no hay patitas")).toBeTruthy();
  });

  it("offers a retry when the list fails to load", () => {
    mockState.isError = true;
    const { getByText } = render(<PawersModal visible postId={5} onClose={jest.fn()} />);
    expect(getByText("No pudimos cargar quién dio patita.")).toBeTruthy();
    expect(getByText("Reintentar")).toBeTruthy();
  });
});
