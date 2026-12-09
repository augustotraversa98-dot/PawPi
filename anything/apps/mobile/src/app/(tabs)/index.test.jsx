// Feed screen — scroll behavior.
// Product rule (feed polish #4): the feed scrolls whether locked or unlocked. A
// frozen locked feed read as buggy; now it's a scrollable, blurred FOMO tease.
// These tests pin that on the real RefreshableScrollView (the feed children are
// stubbed so the test isolates the scroll wiring).

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

let mockFeed;
let mockParams = {};
const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("@/hooks/useUserProfile", () => ({
  useMyProfileId: () => ({ data: undefined }),
}));
jest.mock("@/hooks/useFeedData", () => ({ useFeedData: () => mockFeed }));
jest.mock("@/hooks/useFeedSuggestions", () => ({
  useFeedSuggestions: () => ({ data: [] }),
}));
jest.mock("@/hooks/useFriendStreaks", () => ({
  useFriendStreaks: () => ({ streaks: {}, refetch: jest.fn() }),
}));
jest.mock("@/hooks/useFeedPosts", () => ({
  usePostingStreak: () => ({ streak: 0 }),
  useUpdatePostCaption: () => ({ mutateAsync: jest.fn() }),
  useTogglePaw: () => ({ mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false }),
}));

// Stub the feed children so the test focuses purely on the scroll view wiring.
jest.mock("@/components/Home/GettingStartedCard", () => ({
  GettingStartedCard: () => null,
}));
jest.mock("@/components/Feed/FeedHeader", () => ({ FeedHeader: () => null }));
jest.mock("@/components/Feed/DailyPromptCard", () => ({
  DailyPromptCard: () => null,
}));
// The locked overlay is stubbed to two tap targets that forward to the props the
// screen wires: a pet name/avatar tap (onOpenProfile) and the post CTA (onPostPress).
jest.mock("@/components/Feed/LockedFeedOverlay", () => {
  const { Pressable, Text } = require("react-native");
  return {
    LockedFeedOverlay: ({ posts, onOpenProfile, onPostPress, waitingFor }) => (
      <>
        <Text testID="locked-waiting">{String(waitingFor)}</Text>
        <Pressable testID="locked-name" onPress={() => onOpenProfile(posts[0])} />
        <Pressable testID="locked-post-cta" onPress={onPostPress} />
      </>
    ),
  };
});
jest.mock("@/components/Feed/UnlockedFeed", () => ({ UnlockedFeed: () => null }));
jest.mock("@/components/Feed/MilestoneEventCard", () => ({ FollowedMilestones: () => null }));
jest.mock("@/components/Feed/PostComposerModal", () => {
  const { View } = require("react-native");
  return {
    PostComposerModal: ({ visible }) =>
      visible ? <View testID="composer-open" /> : null,
  };
});
jest.mock("@/components/Feed/BarkModal", () => ({ BarkModal: () => null }));
jest.mock("@/components/Feed/PostDetailModal", () => ({
  PostDetailModal: () => null,
}));

import FeedScreen from "./index";

const feedData = (overrides) => ({
  petProfile: { id: 1 },
  petName: "Rex",
  hasPostedToday: false,
  feedUnlocked: false,
  todayPostId: null,
  todayDailyUpdatePost: null,
  posts: [{ id: 1 }, { id: 2 }],
  likedPosts: {},
  handlePost: jest.fn(),
  handleToggleLike: jest.fn(),
  handleBarkAdded: jest.fn(),
  handleDeletePost: jest.fn(),
  refetchPosts: jest.fn(),
  refetchTodayDailyUpdate: jest.fn(),
  loadingPosts: false,
  postsError: false,
  uploading: false,
  ...overrides,
});

test("locked feed still scrolls (FOMO tease, not a frozen wall)", () => {
  mockFeed = feedData({ feedUnlocked: false });
  const { getByTestId } = render(<FeedScreen />);
  expect(getByTestId("feed-scroll").props.scrollEnabled).toBe(true);
});

beforeEach(() => {
  mockPush.mockClear();
  mockParams = {};
});

test("locked feed: tapping a pet name/avatar opens THAT pet's profile, not the composer", () => {
  mockFeed = feedData({
    feedUnlocked: false,
    posts: [{ id: 9, pet_id: 42, pet_handle: "phoebe", pet_name: "Phoebe" }],
  });
  const { getByTestId, queryByTestId } = render(<FeedScreen />);
  fireEvent.press(getByTestId("locked-name"));
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockPush.mock.calls[0][0]).toMatchObject({
    pathname: "/pet-profile",
    params: { petId: "42", petHandle: "phoebe", dogName: "Phoebe" },
  });
  expect(queryByTestId("composer-open")).toBeNull();
});

test("locked feed: the explicit post CTA opens the composer, not a profile", () => {
  mockFeed = feedData({ feedUnlocked: false, posts: [{ id: 9, pet_id: 42 }] });
  const { getByTestId, queryByTestId } = render(<FeedScreen />);
  expect(queryByTestId("composer-open")).toBeNull();
  fireEvent.press(getByTestId("locked-post-cta"));
  expect(getByTestId("composer-open")).toBeTruthy();
  expect(mockPush).not.toHaveBeenCalled();
});

test("arriving with a compose param (weekly-digest 'post a daily moment') opens the composer", () => {
  mockParams = { compose: "1760000000000" };
  mockFeed = feedData({ feedUnlocked: false, posts: [{ id: 9, pet_id: 42 }] });
  const { getByTestId } = render(<FeedScreen />);
  expect(getByTestId("composer-open")).toBeTruthy();
});

test("unlocked feed scrolls", () => {
  mockFeed = feedData({ feedUnlocked: true });
  const { getByTestId } = render(<FeedScreen />);
  expect(getByTestId("feed-scroll").props.scrollEnabled).toBe(true);
});

test("a fetch failure with no cached posts shows an error + Retry, not the feed", () => {
  const refetchPosts = jest.fn();
  mockFeed = feedData({ postsError: true, posts: [], refetchPosts });
  const { getByText, queryByTestId } = render(<FeedScreen />);
  expect(queryByTestId("feed-scroll")).toBeNull(); // not the silent-empty feed
  expect(getByText("Something went wrong. Please try again.")).toBeTruthy();
  fireEvent.press(getByText("Try again"));
  expect(refetchPosts).toHaveBeenCalled();
});

test("an error while cached posts exist still shows the feed (transient refetch)", () => {
  mockFeed = feedData({ postsError: true, posts: [{ id: 1 }], feedUnlocked: true });
  const { getByTestId } = render(<FeedScreen />);
  expect(getByTestId("feed-scroll")).toBeTruthy();
});

// Perf audit 2026-10-23 (finding 3): the Feed no longer sits on a full-screen spinner until the lock queries
// answer. Posts are on screen; while the lock state is unknown a neutral skeleton stands in for the cards.
test("lock state unknown: skeleton cards, not the locked CTA cards and not the loading spinner", () => {
  mockFeed = feedData({
    feedUnlocked: false,
    lockResolving: true,
    loadingPosts: false,
    posts: [{ id: 9, pet_id: 42, pet_handle: "phoebe", pet_name: "Phoebe" }],
  });
  const { getByTestId, queryByTestId } = render(<FeedScreen />);
  expect(getByTestId("feed-skeleton")).toBeTruthy();
  expect(getByTestId("feed-scroll")).toBeTruthy();
  expect(queryByTestId("locked-name")).toBeNull();
});

test("lock resolved: no skeleton", () => {
  mockFeed = feedData({ feedUnlocked: false, lockResolving: false });
  const { queryByTestId } = render(<FeedScreen />);
  expect(queryByTestId("feed-skeleton")).toBeNull();
});

// Family sharing: who may post a moment for a SHARED dog. Owner + family can; a caregiver gets a friendly explanation (the server answers 403).
describe("post entry points by role on the active dog", () => {
  const { Alert } = require("react-native");
  let alertSpy;
  beforeEach(() => {
    alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  });
  afterEach(() => alertSpy.mockRestore());

  const withRole = (petProfile) => {
    mockFeed = feedData({ feedUnlocked: false, posts: [{ id: 9, pet_id: 42 }], petProfile, petName: petProfile.name });
  };

  test("owner (own dog, no role field from an old server): the CTA opens the composer", () => {
    withRole({ id: 1, name: "Mango" });
    const { getByTestId } = render(<FeedScreen />);
    fireEvent.press(getByTestId("locked-post-cta"));
    expect(getByTestId("composer-open")).toBeTruthy();
    expect(alertSpy).not.toHaveBeenCalled();
  });

  test("family on a shared dog: the CTA opens the composer", () => {
    withRole({ id: 7, name: "Luna", is_shared: true, access_role: "family" });
    const { getByTestId } = render(<FeedScreen />);
    fireEvent.press(getByTestId("locked-post-cta"));
    expect(getByTestId("composer-open")).toBeTruthy();
  });

  test("caregiver on a shared dog: NO composer, a friendly alert naming the dog instead", () => {
    withRole({ id: 8, name: "Rocky", is_shared: true, access_role: "caregiver" });
    const { getByTestId, queryByTestId } = render(<FeedScreen />);
    fireEvent.press(getByTestId("locked-post-cta"));
    expect(queryByTestId("composer-open")).toBeNull();
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0][1]).toContain("Rocky");
  });

  test("the locked feed is told to explain (not to ask) only for a caregiver", () => {
    withRole({ id: 8, name: "Rocky", is_shared: true, access_role: "caregiver" });
    expect(render(<FeedScreen />).getByTestId("locked-waiting").props.children).toBe("Rocky");
    withRole({ id: 7, name: "Luna", is_shared: true, access_role: "family" });
    expect(render(<FeedScreen />).getByTestId("locked-waiting").props.children).toBe("null");
  });

  test("caregiver arriving with the ?compose= deep link also gets the explanation, not the composer", () => {
    mockParams = { compose: "1" };
    withRole({ id: 8, name: "Rocky", is_shared: true, access_role: "caregiver" });
    const { queryByTestId } = render(<FeedScreen />);
    expect(queryByTestId("composer-open")).toBeNull();
    expect(alertSpy).toHaveBeenCalled();
  });
});

// R2-B-23 (night 7): the upload banner named a video upload "Uploading photo…".
test("upload banner says photo or video by what is uploading", () => {
  mockFeed = feedData({ feedUnlocked: true, uploading: true, uploadingVideo: false });
  const photo = render(<FeedScreen />);
  expect(photo.getByText("Uploading photo…")).toBeTruthy();
  photo.unmount();
  mockFeed = feedData({ feedUnlocked: true, uploading: true, uploadingVideo: true });
  const video = render(<FeedScreen />);
  expect(video.getByText("Uploading video…")).toBeTruthy();
  expect(video.queryByText("Uploading photo…")).toBeNull();
});
