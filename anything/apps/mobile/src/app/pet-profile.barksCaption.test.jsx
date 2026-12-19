// QA night 2026-12-05 (Android): after editing a moment's caption from the dog-profile grid, Barks (opened from the
// same moment) still showed the old caption: it opened from a snapshot taken before the edit.
import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";

// Per-test fixtures the mocked hooks read from (must be `mock*`-prefixed to be
// referenceable inside the hoisted jest.mock factories).
let mockProfile;
let mockViewer;
let mockParams;
const mockPush = jest.fn();
const mockNavigate = jest.fn();

// Resolve t() against the real English catalog so the assertions below can pin
// the actual copy (the labels moved from hardcoded strings to i18n keys).
jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: mockPush, navigate: mockNavigate }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/Pets/PetAvatar", () => ({ PetAvatar: () => null }));
jest.mock("@/components/SmartEntry/SmartEntryButton", () => () => null); // covered by its own test
jest.mock("@/components/Health/CareRing", () => ({ CareRing: () => null }));
jest.mock("@/hooks/useCareRing", () => ({ useCareRing: () => ({ data: undefined }) }));
jest.mock("@/hooks/useReproductiveCycle", () => ({
  useCycleEligibilityFor: () => false,
  useReproductiveCycles: () => ({ data: [] }),
}));
jest.mock("@/components/Feed/ShareCardDeck", () => ({ ShareCardDeck: () => null }));
jest.mock("@/components/More/OwnerMenu", () => {
  const { Text } = require("react-native");
  return { OwnerMenu: () => <Text>OWNER_MENU</Text> };
});
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
// The detail modal reports what the screen lets the viewer do with the open post.
jest.mock("@/components/Feed/PostDetailModal", () => {
  const { View, Pressable, Text } = require("react-native");
  return {
    PostDetailModal: ({ visible, post, onSaveCaption }) =>
      visible ? (
        <View>
          <Text testID="detail-caption">{post?.caption}</Text>
          <Pressable testID="detail-save-caption" onPress={() => onSaveCaption("New caption")} />
        </View>
      ) : null,
  };
});
let mockMyProfileId;
let mockAuthors;
jest.mock("@/hooks/useUserProfile", () => ({
  useMyProfileId: () => ({ data: mockMyProfileId }),
}));
jest.mock("@/hooks/useMomentAuthors", () => ({
  useMomentAuthors: () => ({ data: mockAuthors }),
}));
jest.mock("@/components/Feed/BarkModal", () => {
  const { Text } = require("react-native");
  return { BarkModal: ({ visible, post }) => (visible ? <Text testID="barks-caption">{post?.caption}</Text> : null) };
});
// Friends' streaks (the server decides who qualifies): records which dogs the screen asks about.
let mockFriendStreaks = {};
const mockFriendStreakAsks = jest.fn();
jest.mock("@/hooks/useFriendStreaks", () => ({
  useFriendStreaks: (ids) => {
    mockFriendStreakAsks(ids);
    return { streaks: mockFriendStreaks, refetch: jest.fn() };
  },
}));
jest.mock("@/hooks/useFeedPosts", () => ({
  useTogglePaw: () => ({ mutate: jest.fn() }),
  useUpdatePostCaption: () => ({ mutateAsync: mockUpdateCaption }),
  useDeletePost: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: mockViewer }),
  usePetProfile: () => ({ data: mockViewer ? [mockViewer] : [] }),
}));
let mockProfileError = false;
const mockFollowMutate = jest.fn();
const mockProfileRefetch = jest.fn();
jest.mock("@/hooks/usePetSocialProfile", () => ({
  usePetSocialProfile: () => ({
    data: mockProfile,
    isLoading: false,
    isError: mockProfileError,
    refetch: mockProfileRefetch,
  }),
  useToggleFollow: () => ({ mutate: mockFollowMutate }),
}));
jest.mock("@/hooks/useDMs", () => ({
  useStartDM: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));
// The daily-post unlock comes from the SAME hook the Feed uses (useFeedData): its
// owner-level `feedUnlocked` + `handlePost`. Stubbed so the test drives both.
let mockFeedUnlocked = false;
let mockCanPostMoment; // undefined = the hook does not say (older shape): the screen falls back to the active dog's role
const mockHandlePost = jest.fn();
jest.mock("@/hooks/useFeedData", () => ({
  useFeedData: () => ({
    feedUnlocked: mockFeedUnlocked,
    handlePost: mockHandlePost,
    canPostMoment: mockCanPostMoment,
    petName: "Mango",
  }),
}));
jest.mock("@/components/Feed/PostComposerModal", () => {
  const { View, Pressable } = require("react-native");
  return {
    PostComposerModal: ({ visible, onPost }) =>
      visible ? (
        <View testID="composer-open">
          <Pressable testID="composer-submit" onPress={() => onPost({ uri: "file://x.jpg" })} />
        </View>
      ) : null,
  };
});

import PetProfileScreen from "./pet-profile";

const mockUpdateCaption = jest.fn(() => Promise.resolve({}));

test("Barks opened after a caption edit shows the new caption", async () => {
  mockParams = { petId: "7" };
  mockViewer = { id: 7 };
  mockMyProfileId = 1;
  mockAuthors = {};
  mockProfile = {
    pet: { id: 7, name: "Rex", handle: "rex", avatar_url: "", breed: "Beagle" },
    owner: { full_name: "Bob", username: "bob" },
    stats: { totalPosts: 1, totalPaws: 0, totalBarks: 0, followers: 0, following: 0 },
    isFollowing: false,
    momentsLocked: false,
    posts: [{ id: 31, image_url: "http://img/31.jpg", caption: "Old caption", paw_count: 0, bark_count: 0, user_id: 1 }],
  };
  const { getAllByTestId, getByTestId } = render(<PetProfileScreen />);
  fireEvent.press(getAllByTestId("pet-profile-moment-tile")[0]);
  expect(getByTestId("detail-caption").props.children).toBe("Old caption");

  await act(async () => {
    fireEvent.press(getByTestId("detail-save-caption"));
  });
  expect(mockUpdateCaption).toHaveBeenCalledWith({ postId: 31, caption: "New caption" });
  // Barks open over the post from this same `post` (QA 2026-12-12 R2-03), so they show it too.
  expect(getByTestId("detail-caption").props.children).toBe("New caption");
});
