// Android pass (area B): other screens (the weekly digest "post a moment" button) open the Feed's composer with a
// `compose` param. The param stays on the route after the composer is closed, and the effect re-ran whenever
// openComposer changed identity (pet / permission / language loaded or changed) — so a dismissed composer popped
// open again. Each compose value must open the composer exactly once.

import React from "react";
import { render, waitFor, fireEvent, act } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let mockPets;
let mockParams = {};
let mockPosts;
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("expo-av", () => {
  const { View } = require("react-native");
  return { __esModule: true, Video: (props) => <View testID={props.testID} />, ResizeMode: { COVER: "cover" } };
});
jest.mock("expo-video-thumbnails", () => ({}));
jest.mock("@/utils/useUpload", () => ({ useUpload: () => [jest.fn(), { loading: false }] }));
jest.mock("@/utils/auth/useUser", () => () => ({ data: null }));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: mockPets[0], isLoading: false, hasPet: mockPets.length > 0 }),
  usePetProfile: () => ({ data: mockPets }),
}));
jest.mock("@/hooks/useFeedPosts", () => ({
  useFeedPosts: () => ({ data: mockPosts, isLoading: false, isError: false, refetch: jest.fn() }),
  useCreatePost: () => ({ mutateAsync: jest.fn() }),
  useDeletePost: () => ({ mutateAsync: jest.fn() }),
  useTogglePaw: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }),
  usePostingStreak: () => ({ streak: 0 }),
  useUpdatePostCaption: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock("@/hooks/useUserProfile", () => ({ useMyProfileId: () => ({ data: 1 }) }));
jest.mock("@/hooks/useFeedSuggestions", () => ({ useFeedSuggestions: () => ({ data: null }) }));
jest.mock("@/components/Home/GettingStartedCard", () => ({ GettingStartedCard: () => null }));
jest.mock("@/components/Feed/FeedHeader", () => ({ FeedHeader: () => null }));
jest.mock("@/components/Feed/MilestoneEventCard", () => ({ FollowedMilestones: () => null }));
// Shows WHICH dog the composer posts for, so the tests can see it.
jest.mock("@/components/Feed/PostComposerModal", () => {
  const { Text } = require("react-native");
  return {
    PostComposerModal: ({ visible, petName, onClose }) =>
      visible ? (
        <Text testID="composer-open" onPress={onClose}>
          {petName}
        </Text>
      ) : null,
  };
});
jest.mock("@/components/Feed/BarkModal", () => ({ BarkModal: () => null }));
jest.mock("@/components/Feed/PostDetailModal", () => ({ PostDetailModal: () => null }));
jest.mock("@/hooks/useBottomClearance", () => () => 0);

import FeedScreen from "./index";


const OWN = { id: 1, name: "Rex", is_shared: false, access_role: "owner" };
const OTHER = { id: 2, name: "Luna", is_shared: false, access_role: "owner" };

let qc;
beforeEach(() => {
  mockParams = {};
  mockPets = [OWN];
  mockPosts = [];
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  global.fetch = jest.fn(async (url) =>
    String(url).startsWith("/api/posts/owner-posted-today")
      ? { ok: true, status: 200, json: async () => ({ hasPostedToday: false }) }
      : { ok: true, status: 200, json: async () => ({ post: null }) },
  );
});
afterEach(() => {
  qc.clear();
  jest.restoreAllMocks();
});

const ui = () => (
  <QueryClientProvider client={qc}>
    <FeedScreen />
  </QueryClientProvider>
);

describe("Feed — compose param", () => {
  it("opens the composer once; closing it sticks even when the active dog changes", async () => {
    mockParams = { compose: "111" };
    const screen = render(ui());
    await waitFor(() => expect(screen.getByTestId("composer-open")).toBeTruthy());
    fireEvent.press(screen.getByTestId("composer-open")); // close
    expect(screen.queryByTestId("composer-open")).toBeNull();

    // The active dog switches (petName → openComposer gets a new identity) while the same param is still on the route.
    mockPets = [OTHER];
    screen.rerender(ui());
    await act(async () => {});
    expect(screen.queryByTestId("composer-open")).toBeNull();
  });

  it("a NEW compose value opens it again", async () => {
    mockParams = { compose: "111" };
    const screen = render(ui());
    await waitFor(() => expect(screen.getByTestId("composer-open")).toBeTruthy());
    fireEvent.press(screen.getByTestId("composer-open"));
    mockParams = { compose: "222" };
    screen.rerender(ui());
    await waitFor(() => expect(screen.getByTestId("composer-open")).toBeTruthy());
  });

  it("no compose param: the composer stays closed", async () => {
    const screen = render(ui());
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByTestId("composer-open")).toBeNull();
  });
});
