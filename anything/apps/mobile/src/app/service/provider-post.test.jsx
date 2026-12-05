// Provider-post DETAIL (ticket 2.93): tapping a Posts-grid tile opens this screen, which shows
// the post's full-size images + the comment flow, and now carries the Report/Block menu (moved
// off the grid tiles). The menu shows on another author's post and hides on your own.
import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

let mockParams;
let mockAuth;
let moderationProps;
let mockComments;
let mockPawData;
let mockTogglePaw;
const mockAddComment = jest.fn();

jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
// FeedVideo (imported for video moments) pulls in expo-av's native module — mock it.
jest.mock("expo-av", () => {
  const React = require("react");
  const { View } = require("react-native");
  return {
    __esModule: true,
    ResizeMode: { COVER: "cover", CONTAIN: "contain" },
    Video: React.forwardRef((props, ref) => {
      React.useImperativeHandle(ref, () => ({
        playAsync: jest.fn(() => Promise.resolve()),
        pauseAsync: jest.fn(() => Promise.resolve()),
      }));
      return React.createElement(View, { testID: props.testID });
    }),
  };
});
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/utils/auth/useAuth", () => ({
  useAuth: () => mockAuth,
}));
jest.mock("@/hooks/useUserProfile", () => ({
  useMyProfileId: () => ({ data: 7 }),
}));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 3, name: "Mango" } }),
}));
jest.mock("@/hooks/useProviderPostComments", () => ({
  useProviderPostComments: () => ({ data: mockComments, isLoading: false }),
  useAddProviderPostComment: () => ({ mutateAsync: mockAddComment, isPending: false }),
  useDeleteProviderPostComment: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock("@/hooks/useProviderPostPaw", () => ({
  useProviderPostPaw: () => ({ data: mockPawData }),
  useToggleProviderPostPaw: () => ({ mutate: mockTogglePaw, isPending: false }),
}));
jest.mock("@/components/moderation/ModerationMenu", () => {
  const { Text } = require("react-native");
  return {
    ModerationMenu: (props) => {
      moderationProps = props;
      return props.isOwn ? null : <Text>MOD_MENU</Text>;
    },
  };
});

import ProviderPostScreen from "./provider-post";
import {
  stashProviderPost,
  __clearProviderPostHandoff,
} from "@/utils/providerPostHandoff";

const IMAGES = ["https://x/1.jpg", "https://x/2.jpg"];

beforeEach(() => {
  __clearProviderPostHandoff();
  moderationProps = undefined;
  mockComments = [];
  mockPawData = { paw_count: 0, is_pawed: false };
  mockTogglePaw = jest.fn();
  mockAuth = { isAuthenticated: true, signIn: jest.fn() };
  mockParams = { providerId: "42", postId: "9" };
});

test("renders the post images and a Report/Block menu on another author's post", () => {
  stashProviderPost("42", "9", {
    id: 9,
    body: "Grand opening!",
    image_urls: IMAGES,
    author_user_id: 99,
    is_own: false,
  });
  const { getByText, getAllByTestId } = render(<ProviderPostScreen />);
  expect(getByText("Grand opening!")).toBeTruthy();
  // One PawablePhoto tile per image (now double-tap-to-paw, ticket 2.94).
  expect(getAllByTestId("provider-post-image")).toHaveLength(IMAGES.length);
  // Moderation moved here from the grid; present for a non-own post, wired to provider_post.
  expect(getByText("MOD_MENU")).toBeTruthy();
  expect(moderationProps).toMatchObject({
    targetType: "provider_post",
    targetId: 9,
    isOwn: false,
  });
});

test("hides the moderation menu on the author's own post", () => {
  stashProviderPost("42", "9", {
    id: 9,
    body: "Mine",
    image_urls: [],
    author_user_id: 7,
    is_own: true,
  });
  const { queryByText } = render(<ProviderPostScreen />);
  expect(queryByText("MOD_MENU")).toBeNull();
});

test("mirrors the pet post detail: business author row (@handle) + full-width image that enlarges on tap", async () => {
  stashProviderPost("42", "9", {
    id: 9,
    body: "Grand opening!",
    image_urls: ["https://x/1.jpg"],
    created_at: "2026-08-11T00:00:00Z",
    author_user_id: 99,
    is_own: false,
    business: { name: "Happy Paws", slug: "happy-paws", logo_url: null },
  });
  const { getByText, getAllByText, getByTestId, queryByTestId } = render(<ProviderPostScreen />);

  // Author row shows the business @handle (unique to the author row); the name appears there too.
  expect(getByText("@happy-paws")).toBeTruthy();
  expect(getAllByText("Happy Paws").length).toBeGreaterThanOrEqual(1);
  // Engagement row: comment count (paws stays 0 pre-2.94). The i18n mock resolves the real
  // English catalog, so the plural key renders as "0 comments".
  expect(getByText("0 comments")).toBeTruthy();

  // The image is a tappable full-width tile that opens the enlarger; closed initially. A SINGLE
  // tap now opens after the double-tap window (PawablePhoto defers single-tap), so await it.
  expect(queryByTestId("provider-post-image-viewer")).toBeNull();
  fireEvent.press(getByTestId("provider-post-image"));
  await waitFor(() =>
    expect(getByTestId("provider-post-image-viewer")).toBeTruthy(),
  );
});

test("a video business post plays inline (FeedVideo) instead of an image", () => {
  stashProviderPost("42", "9", {
    id: 9,
    body: "New groomer joined us",
    image_urls: [],
    media_type: "video",
    video_url: "https://cdn/moment.mp4",
    video_thumbnail_url: "https://cdn/moment.jpg",
    created_at: "2026-08-12T00:00:00Z",
    business: { name: "Happy Paws", slug: "happy-paws", logo_url: null },
  });
  const { getByTestId, queryByTestId } = render(<ProviderPostScreen />);

  expect(getByTestId("provider-post-video")).toBeTruthy();
  expect(getByTestId("provider-post-video-player")).toBeTruthy(); // the mocked expo-av Video
  expect(queryByTestId("provider-post-image")).toBeNull();
});

// Ticket 2.94 — Paws on business posts: tap toggles, double-tap always paws, guest → sign-in.
test("tapping the paw control paws a not-yet-pawed post", () => {
  mockPawData = { paw_count: 2, is_pawed: false };
  stashProviderPost("42", "9", { id: 9, body: "Hi", image_urls: [] });
  const { getByTestId } = render(<ProviderPostScreen />);
  fireEvent.press(getByTestId("provider-post-paw"));
  expect(mockTogglePaw).toHaveBeenCalledWith({ isPawed: false });
});

test("tapping the paw control un-paws an already-pawed post", () => {
  mockPawData = { paw_count: 3, is_pawed: true };
  stashProviderPost("42", "9", { id: 9, body: "Hi", image_urls: [] });
  const { getByTestId } = render(<ProviderPostScreen />);
  fireEvent.press(getByTestId("provider-post-paw"));
  expect(mockTogglePaw).toHaveBeenCalledWith({ isPawed: true });
});

test("a guest tapping the paw is prompted to sign in (no network paw)", () => {
  mockAuth = { isAuthenticated: false, signIn: jest.fn() };
  stashProviderPost("42", "9", { id: 9, body: "Hi", image_urls: [] });
  const { getByTestId } = render(<ProviderPostScreen />);
  fireEvent.press(getByTestId("provider-post-paw"));
  expect(mockAuth.signIn).toHaveBeenCalled();
  expect(mockTogglePaw).not.toHaveBeenCalled();
});

test("double-tapping the image paws it (never un-paws)", () => {
  mockPawData = { paw_count: 0, is_pawed: false };
  stashProviderPost("42", "9", { id: 9, body: "Hi", image_urls: ["https://x/1.jpg"] });
  const { getByTestId } = render(<ProviderPostScreen />);
  const img = getByTestId("provider-post-image");
  fireEvent.press(img);
  fireEvent.press(img); // second tap within the double-tap window
  expect(mockTogglePaw).toHaveBeenCalledWith({ isPawed: false });
});

test("attributes comments to the commenting PET (@handle), falling back to the account for legacy rows", () => {
  mockComments = [
    // Pet-attributed comment (post-migration) → shows the pet @handle, not the account.
    {
      id: 1,
      author_user_id: 50,
      body: "So cute!",
      created_at: "2026-08-11T00:00:00Z",
      author_username: "demo",
      author_name: "Demo Account",
      pet_name: "Mango",
      pet_handle: "mango",
      pet_avatar_url: "https://x/mango.jpg",
    },
    // Legacy / pet-less comment (pet_* null) → falls back to the account's display name. The comments
    // route sends author_username = NULLIF(BTRIM(full_name), '') (a NAME, not a handle) — R4-1-02.
    {
      id: 2,
      author_user_id: 51,
      body: "Nice",
      created_at: "2026-08-11T00:00:00Z",
      author_username: "Old User",
      author_name: "Old User",
    },
    // Pet-less commenter with a blank name: the API sends author_username null and author_name "  ".
    {
      id: 3,
      author_user_id: 52,
      body: "Hi",
      created_at: "2026-08-11T00:00:00Z",
      author_username: null,
      author_name: "  ",
    },
  ];
  stashProviderPost("42", "9", { id: 9, body: "Post", image_urls: [] });
  const { getByText, getAllByTestId, queryByText } = render(<ProviderPostScreen />);
  expect(getByText("@mango")).toBeTruthy(); // pet, not @demo
  expect(queryByText("@demo")).toBeNull();
  expect(getByText("Old User")).toBeTruthy(); // legacy row → account display name…
  expect(queryByText("@Old User")).toBeNull(); // …never dressed up as an @handle
  expect(getByText("Pet parent")).toBeTruthy(); // blank name → the neutral localized word
  expect(getAllByTestId("provider-post-comment")).toHaveLength(3);
});

test("a guest can read but is prompted to sign in to comment", () => {
  mockAuth = { isAuthenticated: false, signIn: jest.fn() };
  stashProviderPost("42", "9", { id: 9, body: "Public read", image_urls: [] });
  const { getByText, getByTestId } = render(<ProviderPostScreen />);
  expect(getByText("Public read")).toBeTruthy(); // reads fine
  expect(getByTestId("comment-signin")).toBeTruthy(); // gated composer
});

// Night run 2 (area B).
describe("comment composer", () => {
  it("a double tap on Send posts once, and Send has a spoken name", async () => {
    const { act, render: r, fireEvent: fe } = require("@testing-library/react-native");
    let resolve;
    mockAddComment.mockReset().mockImplementation(() => new Promise((res) => (resolve = res)));
    const ui = r(<ProviderPostScreen />);
    fe.changeText(ui.getByTestId("comment-input"), "¡Qué lindo! 🐶");
    expect(ui.getByTestId("comment-send").props.accessibilityLabel).toBe("Send bark");
    fe.press(ui.getByTestId("comment-send"));
    fe(ui.getByTestId("comment-input"), "submitEditing");
    expect(mockAddComment).toHaveBeenCalledTimes(1);
    expect(mockAddComment).toHaveBeenCalledWith("¡Qué lindo! 🐶");
    await act(async () => resolve({}));
  });
});
