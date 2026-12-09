// Android pass (area B): deleting your own comment failed silently (the mutation had no error handler, so the
// comment just stayed with no message), and the icon-only Send button had no accessible name.
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";

let mockBarks = [];
const mockDeleteMutate = jest.fn();
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/hooks/useFeedPosts", () => ({
  usePostBarks: () => ({ data: mockBarks, isLoading: false, refetch: jest.fn() }),
  useCreateBark: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useDeleteBark: () => ({ mutate: mockDeleteMutate, isPending: false }),
}));
jest.mock("@/hooks/useUserProfile", () => ({ useMyProfileId: () => ({ data: 42 }) }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
// appAlert translates through the i18next singleton; resolve it against the Spanish catalog too.
jest.mock("@/utils/appAlert", () => {
  const { useTranslation } = require("@/i18n/testMock").makeReactI18nextMock("es");
  const { t } = useTranslation();
  return { friendlyErrorMessage: (_e, key) => t(key) };
});

import { BarkModal } from "./BarkModal";

const post = { id: 7, pet_name: "Phoebe", caption: "hola" };
const myBark = { id: 1, text: "mío", created_at: "2026-06-12T00:00:00.000Z", user_id: 42, username: "yo" };

beforeEach(() => {
  mockDeleteMutate.mockReset();
  mockBarks = [myBark];
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe("BarkModal — Android pass", () => {
  it("tells the user when deleting their comment fails", () => {
    const { getByLabelText } = render(<BarkModal visible post={post} onClose={jest.fn()} />);
    fireEvent.press(getByLabelText("Eliminar tu comentario"));
    // Confirm dialog → press the destructive button.
    const buttons = Alert.alert.mock.calls[0][2];
    buttons.find((b) => b.style === "destructive").onPress();
    expect(mockDeleteMutate).toHaveBeenCalledWith(1, expect.objectContaining({ onError: expect.any(Function) }));
    // Simulate the server failing.
    mockDeleteMutate.mock.calls[0][1].onError(new Error("Failed to delete comment"));
    expect(Alert.alert).toHaveBeenLastCalledWith("Error", "No pudimos eliminar el comentario. Probá de nuevo.");
  });

  it("gives the icon-only Send button a Spanish accessible name and disabled state", () => {
    mockBarks = [];
    const { getByTestId } = render(<BarkModal visible post={post} onClose={jest.fn()} />);
    const send = getByTestId("bark-send");
    expect(send.props.accessibilityLabel).toBe("Enviar ladrido");
    expect(send.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
  });

  it("renders with no barks loaded yet (undefined data) without throwing", () => {
    mockBarks = undefined;
    const { getByText } = render(<BarkModal visible post={post} onClose={jest.fn()} />);
    expect(getByText("¡Sé el primero en ladrar!")).toBeTruthy();
  });
});
