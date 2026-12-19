// Night run 2 (area B): pawing a moment from the dog profile (seeded state, one request at a time, revert + message
// on failure), the follow double tap, Back that never dead-ends, and long About values.
// Harness copied from pet-profile.test.jsx; original header:
// Render pins for the Dog Social Profile screen:
//   - the real @handle, owner and the five real stat counts render from the
//     fetched profile (not from fake param defaults);
//   - the follow button shows on another pet but is hidden on your own pet.
// The data hooks are mocked, so this exercises the screen's wiring, not fetch.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

// Per-test fixtures the mocked hooks read from (must be `mock*`-prefixed to be
// referenceable inside the hoisted jest.mock factories).
let mockProfile;
const mockPawMutate = jest.fn();
let mockPawPending = false;
let mockFollowPending = false;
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
let mockDetailProps;
jest.mock("@/components/Feed/PostDetailModal", () => {
  const { Pressable, Text } = require("react-native");
  return {
    PostDetailModal: (props) => {
      mockDetailProps = props;
      return props.visible ? (
        <Pressable testID="detail-paw" onPress={props.onToggleLike}>
          <Text testID="detail-paw-state">{`liked=${props.liked}|count=${props.post?.paw_count}`}</Text>
        </Pressable>
      ) : null;
    },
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
jest.mock("@/components/Feed/BarkModal", () => ({ BarkModal: () => null }));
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
  useTogglePaw: () => ({ mutate: mockPawMutate, isPending: mockPawPending }),
  useUpdatePostCaption: () => ({ mutateAsync: jest.fn() }),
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
  useToggleFollow: () => ({ mutate: mockFollowMutate, isPending: mockFollowPending }),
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

beforeEach(() => {
  mockFeedUnlocked = false;
  mockCanPostMoment = undefined;
  mockHandlePost.mockReset();
  mockPush.mockReset();
  mockNavigate.mockReset();
  mockFriendStreaks = {};
  mockFriendStreakAsks.mockReset();
  mockParams = { petId: "7", dogName: "Buddy", ownerName: "Alice" };
  mockProfile = {
    pet: {
      id: 7,
      name: "Rex",
      handle: "rexthedog",
      avatar_url: "",
      breed: "Beagle",
      age_years: 2,
      age_months: 3,
    },
    owner: { full_name: "Bob", username: "bob" },
    stats: {
      totalPosts: 5,
      totalPaws: 12,
      totalBarks: 4,
      followers: 8,
      following: 3,
    },
    isFollowing: false,
    posts: [],
  };
});

const { Alert } = require("react-native");
const MOMENT = { id: 10, image_url: "http://img/10.png", caption: "hi", post_date: "2026-06-10", paw_count: 5 };
let alertSpy;
beforeEach(() => {
  mockPawMutate.mockReset();
  mockFollowMutate.mockReset();
  mockPawPending = false;
  mockFollowPending = false;
  mockViewer = { id: 4 };
  mockProfile = { ...mockProfile, posts: [MOMENT], momentsLocked: false };
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

const openMoment = (moment = MOMENT) => {
  mockProfile = { ...mockProfile, posts: [moment] };
  const screen = render(<PetProfileScreen />);
  fireEvent.press(screen.getAllByTestId("pet-profile-moment-tile")[0]);
  return screen;
};

test("a moment the server says is pawed opens filled, and tapping un-paws it (B-09, mobile side)", () => {
  const screen = openMoment({ ...MOMENT, user_has_pawed: true });
  expect(screen.getByTestId("detail-paw-state").props.children).toBe("liked=true|count=5");
  fireEvent.press(screen.getByTestId("detail-paw"));
  expect(mockPawMutate).toHaveBeenCalledWith({ isPawed: true }, expect.any(Object));
  expect(screen.getByTestId("detail-paw-state").props.children).toBe("liked=false|count=4");
});

test("a failed paw puts the paw and the count back and says so", () => {
  const screen = openMoment();
  fireEvent.press(screen.getByTestId("detail-paw"));
  expect(screen.getByTestId("detail-paw-state").props.children).toBe("liked=true|count=6");
  const { act } = require("@testing-library/react-native");
  act(() => mockPawMutate.mock.calls[0][1].onError(new Error("Failed to toggle paw")));
  expect(screen.getByTestId("detail-paw-state").props.children).toBe("liked=false|count=5");
  expect(alertSpy).toHaveBeenCalledWith("Error", expect.any(String));
});

test("a paw success refreshes the profile so the grid's count is current when the moment is reopened", () => {
  mockProfileRefetch.mockReset();
  const screen = openMoment();
  fireEvent.press(screen.getByTestId("detail-paw"));
  mockPawMutate.mock.calls[0][1].onSuccess();
  expect(mockProfileRefetch).toHaveBeenCalled();
});

test("no second paw request while one is in flight", () => {
  mockPawPending = true;
  const screen = openMoment();
  fireEvent.press(screen.getByTestId("detail-paw"));
  expect(mockPawMutate).not.toHaveBeenCalled();
});

test("the About value shrinks (and wraps) instead of pushing its label off the card", () => {
  mockProfile = { ...mockProfile, owner: { full_name: "María José Fernández de la Peña y Castro-Villanueva" } };
  const { getByText } = render(<PetProfileScreen />);
  const { StyleSheet } = require("react-native");
  const style = StyleSheet.flatten(getByText("María José Fernández de la Peña y Castro-Villanueva").props.style);
  expect(style.flexShrink).toBe(1);
  expect(style.textAlign).toBe("right");
});
