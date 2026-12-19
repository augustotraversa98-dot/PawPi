// Private accounts (0192) on the Dog Social Profile: a private dog the viewer may not see shows only its name, handle
// and photo, a lock card instead of moments, no counts, and none of the breed / age the route params may carry. The
// follow button reads Follow / Requested, and a tap on Requested withdraws it. English and Spanish copy come from the
// real catalogs. Same mocked hooks as pet-profile.test.jsx.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

// Per-test fixtures the mocked hooks read from (must be `mock*`-prefixed to be
// referenceable inside the hoisted jest.mock factories).
let mockProfile;
let mockViewer;
let mockParams;
const mockPush = jest.fn();
const mockNavigate = jest.fn();

// Resolve t() against the real English catalog so the assertions below can pin
// the actual copy (the labels moved from hardcoded strings to i18n keys).
let mockLang = "en";
jest.mock("react-i18next", () => {
  const en = require("@/i18n/testMock").makeReactI18nextMock("en");
  const es = require("@/i18n/testMock").makeReactI18nextMock("es");
  return { ...en, useTranslation: () => (mockLang === "es" ? es : en).useTranslation() };
});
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
  const { Text } = require("react-native");
  return {
    PostDetailModal: ({ visible, canDelete, canEdit }) =>
      visible ? <Text testID="detail-flags">{`del=${canDelete}|edit=${canEdit}`}</Text> : null,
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
  useTogglePaw: () => ({ mutate: jest.fn() }),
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

const LOCKED = {
  pet: { id: 7, name: "Rex", handle: "rexthedog", avatar_url: "" },
  owner: { id: 9, full_name: "Olivia", avatar_url: null },
  stats: null,
  isFollowing: false,
  followRequested: false,
  posts: [],
  momentsLocked: false,
  isPrivate: true,
  privateLocked: true,
};

beforeEach(() => {
  mockLang = "en";
  mockFollowMutate.mockReset();
  mockParams = { petId: "7", dogName: "Rex", breed: "Beagle", age: "2 years" };
  mockViewer = { id: 3, name: "Luna" };
  mockProfile = { ...LOCKED };
});

test("a private dog shows the lock card, no details, no counts, and Follow +", () => {
  const { getByTestId, getByText, queryByText, queryByTestId } = render(<PetProfileScreen />);
  expect(getByText("Rex")).toBeTruthy();
  expect(getByTestId("pet-profile-private")).toBeTruthy();
  expect(getByText("This account is private")).toBeTruthy();
  expect(getByText("Follow Rex to see their moments and details.")).toBeTruthy();
  // Route params can carry a breed and age from a card: never shown for a locked dog.
  expect(queryByText(/Beagle/)).toBeNull();
  expect(queryByText(/2 years/)).toBeNull();
  expect(queryByText("Followers")).toBeNull();
  expect(queryByTestId("pet-profile-moment-tile")).toBeNull();
  fireEvent.press(getByTestId("pet-profile-follow"));
  expect(mockFollowMutate).toHaveBeenCalledWith(
    { isFollowing: false, requested: false, viewerPetId: 3 },
    expect.any(Object),
  );
});

test("after asking: Requested, and a tap withdraws the request", () => {
  mockProfile = { ...LOCKED, followRequested: true };
  const { getByTestId, getByText } = render(<PetProfileScreen />);
  expect(getByText("Requested")).toBeTruthy();
  expect(getByText("Request sent. You'll see Rex's moments once it's accepted.")).toBeTruthy();
  fireEvent.press(getByTestId("pet-profile-follow"));
  expect(mockFollowMutate).toHaveBeenCalledWith(
    { isFollowing: false, requested: true, viewerPetId: 3 },
    expect.any(Object),
  );
});

test("in Spanish", () => {
  mockLang = "es";
  mockProfile = { ...LOCKED, followRequested: true };
  const { getByText } = render(<PetProfileScreen />);
  expect(getByText("Esta cuenta es privada")).toBeTruthy();
  expect(getByText("Solicitado")).toBeTruthy();
  expect(getByText("Solicitud enviada. Vas a ver los momentos de Rex cuando la acepten.")).toBeTruthy();
});
