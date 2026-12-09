// Night run 2 (area B): post detail caption editor vs Android Back, Save double tap, and the comments sheet's
// double send / draft kept across a fresh copy of the same post. EN copy from the real catalog.
import React from "react";
import { Alert, Modal } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
const mockCreateBark = jest.fn();
const mockRefetchBarks = jest.fn();
jest.mock("@/hooks/useFeedPosts", () => ({
  usePostBarks: () => ({ data: [], isLoading: false, refetch: mockRefetchBarks }),
  useCreateBark: () => ({ mutateAsync: mockCreateBark, isPending: false }),
  useDeleteBark: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock("@/hooks/useUserProfile", () => ({ useMyProfileId: () => ({ data: 42 }) }));
jest.mock("@/components/Pets/PetAvatar", () => ({ PetAvatar: () => null }));
jest.mock("@/components/moderation/ModerationMenu", () => ({ ModerationMenu: () => null }));
jest.mock("./DailyShareButton", () => ({ DailyShareButton: () => null }));
jest.mock("./PawablePhoto", () => ({ PawablePhoto: () => null }));
jest.mock("./FeedVideo", () => ({ FeedVideo: () => null }));

import { PostDetailModal } from "./PostDetailModal";
import { BarkModal } from "./BarkModal";

let alertSpy;
beforeEach(() => {
  mockCreateBark.mockReset();
  mockRefetchBarks.mockReset();
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

const post = { id: 5, pet_name: "Rex", caption: "Old caption", paw_count: 2, bark_count: 0 };

describe("PostDetailModal caption editor", () => {
  const renderOwn = (props = {}) =>
    render(
      <PostDetailModal visible post={post} liked={false} canEdit canDelete onClose={jest.fn()} onSaveCaption={jest.fn()} {...props} />,
    );

  it("Android Back with an unchanged caption leaves the editor, not the moment", () => {
    const onClose = jest.fn();
    const { getByTestId, queryByTestId, UNSAFE_getByType } = renderOwn({ onClose });
    fireEvent.press(getByTestId("edit-caption"));
    act(() => UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).not.toHaveBeenCalled();
    expect(queryByTestId("edit-caption-input")).toBeNull();
    // Next Back closes the moment.
    act(() => UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Android Back with a changed caption asks before dropping it", () => {
    const onClose = jest.fn();
    const { getByTestId, UNSAFE_getByType } = renderOwn({ onClose });
    fireEvent.press(getByTestId("edit-caption"));
    fireEvent.changeText(getByTestId("edit-caption-input"), "New caption 🐶 ñandú");
    act(() => UNSAFE_getByType(Modal).props.onRequestClose());
    expect(onClose).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith("Discard this moment?", expect.any(String), expect.any(Array));
    expect(getByTestId("edit-caption-input")).toBeTruthy();
  });

  it("a double tap on Save sends the caption once", async () => {
    let resolve;
    const onSaveCaption = jest.fn(() => new Promise((r) => (resolve = r)));
    const { getByTestId } = renderOwn({ onSaveCaption });
    fireEvent.press(getByTestId("edit-caption"));
    fireEvent.changeText(getByTestId("edit-caption-input"), "New");
    fireEvent.press(getByTestId("save-caption"));
    fireEvent.press(getByTestId("save-caption"));
    expect(onSaveCaption).toHaveBeenCalledTimes(1);
    await act(async () => resolve());
  });

  it("the paw button says its count and whether it is pawed", () => {
    const { getByTestId } = renderOwn({ liked: true });
    const paw = getByTestId("detail-paw");
    expect(paw.props.accessibilityLabel).toBe("2 paws");
    expect(paw.props.accessibilityState).toMatchObject({ selected: true });
  });
});

describe("BarkModal", () => {
  it("a double tap on Send posts the comment once", async () => {
    let resolve;
    mockCreateBark.mockImplementation(() => new Promise((r) => (resolve = r)));
    const { getByTestId } = render(<BarkModal visible post={post} onClose={jest.fn()} />);
    fireEvent.changeText(getByTestId("bark-input"), "Woof!");
    fireEvent.press(getByTestId("bark-send"));
    fireEvent(getByTestId("bark-input"), "submitEditing");
    expect(mockCreateBark).toHaveBeenCalledTimes(1);
    await act(async () => resolve({}));
  });

  it("a fresh copy of the same post (feed refetch) keeps the comment being typed", () => {
    const { getByTestId, rerender } = render(<BarkModal visible post={post} onClose={jest.fn()} />);
    fireEvent.changeText(getByTestId("bark-input"), "half a comment");
    rerender(<BarkModal visible post={{ ...post, bark_count: 3 }} onClose={jest.fn()} />);
    expect(getByTestId("bark-input").props.value).toBe("half a comment");
    expect(getByTestId("bark-input").props.maxLength).toBe(1000);
  });
});
