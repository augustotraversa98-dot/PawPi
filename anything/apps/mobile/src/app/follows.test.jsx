// Followers / Following list (ticket 2.61): real rows with a paw follow/unfollow
// toggle, type-to-search filtering, row → profile, and empty/no-match states.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

let mockList;
let mockLoading = false;
let mockParams;
let mockFollowArgs; // [petId, rel, viewerPetId] captured from useFollowList
const mockPush = jest.fn();

const mockInvalidate = jest.fn();
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: mockPush }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("@/components/Pets/PetAvatar", () => ({ PetAvatar: () => null }));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 4, name: "Rocky" } }),
}));
jest.mock("@/hooks/usePetSocialProfile", () => ({
  useFollowList: (...args) => {
    mockFollowArgs = args;
    return { data: mockList, isLoading: mockLoading };
  },
}));

import FollowsScreen from "./follows";

beforeEach(() => {
  mockPush.mockReset();
  mockLoading = false;
  mockFollowArgs = undefined;
  mockParams = { petId: "7", rel: "followers", petName: "Rex" };
  mockList = [
    { id: 9, name: "Buddy", handle: "buddy", avatar_url: "", owner_name: "Al", is_following: false },
    { id: 10, name: "Coco", handle: "coco", avatar_url: "", owner_name: "Bo", is_following: true },
    { id: 4, name: "Mine", handle: "mine", avatar_url: "", owner_name: "Me", is_following: false },
  ];
  global.fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => ({}) }));
});

test("renders rows with name/@handle and the right follow state", () => {
  const { getByText, getByTestId } = render(<FollowsScreen />);
  expect(getByText("Buddy")).toBeTruthy();
  expect(getByText("@buddy")).toBeTruthy();
  // Not-followed → Follow; already-followed → Following.
  expect(getByTestId("follow-toggle-9")).toBeTruthy();
  expect(getByText("Follow")).toBeTruthy();
  expect(getByText("Following")).toBeTruthy();
});

test("you can't follow yourself — no toggle on your own pet row", () => {
  const { queryByTestId } = render(<FollowsScreen />);
  expect(queryByTestId("follow-toggle-4")).toBeNull(); // id 4 === viewer pet
});

test("the search field filters by name/@handle", () => {
  const { getByTestId, queryByText, getByText } = render(<FollowsScreen />);
  fireEvent.changeText(getByTestId("follows-search"), "coc");
  expect(getByText("Coco")).toBeTruthy();
  expect(queryByText("Buddy")).toBeNull();
});

test("tapping Follow calls the follow endpoint and flips to Following", async () => {
  const { getByTestId, getAllByText } = render(<FollowsScreen />);
  fireEvent.press(getByTestId("follow-toggle-9"));
  await waitFor(() =>
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/pets/9/follow",
      expect.objectContaining({ method: "POST" }),
    ),
  );
  // Both rows now read "Following" (9 flipped, 10 already).
  expect(getAllByText("Following").length).toBe(2);
});

describe("a refused follow", () => {
  const press = async (body) => {
    const alert = jest.spyOn(require("react-native").Alert, "alert").mockImplementation(() => {});
    global.fetch = jest.fn(() => Promise.resolve({ ok: false, status: 403, json: async () => body }));
    const screen = render(<FollowsScreen />);
    fireEvent.press(screen.getByTestId("follow-toggle-9"));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    const shown = alert.mock.calls[0];
    alert.mockRestore();
    return { screen, shown };
  };

  test("says that only the owner or family can follow, and switches the button back", async () => {
    const { screen, shown } = await press({ code: "follow_not_allowed" });
    expect(shown).toEqual(["Couldn't update follow", "Only Rocky's owner or family can follow pets for them."]);
    expect(screen.getByText("Follow")).toBeTruthy();
  });

  test("says to try again for any other failure", async () => {
    const { shown } = await press({ error: "Failed to follow pet" });
    expect(shown).toEqual(["Couldn't update follow", "Please try again in a moment."]);
  });
});

test("tapping a row opens that pet's profile", () => {
  const { getByTestId } = render(<FollowsScreen />);
  fireEvent.press(getByTestId("follow-row-9"));
  expect(mockPush).toHaveBeenCalledWith(
    expect.objectContaining({
      pathname: "/pet-profile",
      params: expect.objectContaining({ petId: "9" }),
    }),
  );
});

test("empty state when there are no followers (no fakes)", () => {
  mockList = [];
  const { getByText } = render(<FollowsScreen />);
  expect(getByText("No followers yet")).toBeTruthy();
});

test("no-match state when the search filters everything out", () => {
  const { getByTestId, getByText } = render(<FollowsScreen />);
  fireEvent.changeText(getByTestId("follows-search"), "zzzzz");
  expect(getByText("No matches")).toBeTruthy();
});

test("2.67: uses the route petId when present", () => {
  render(<FollowsScreen />);
  expect(mockFollowArgs[0]).toBe("7"); // param petId wins
});

test("2.67: falls back to the current pet when no petId param", () => {
  mockParams = { rel: "following" }; // paramless open (no petId)
  render(<FollowsScreen />);
  // Resolves to the viewer's active pet (mocked useCurrentPet → id 4).
  expect(mockFollowArgs[0]).toBe("4");
});

// Night run 2026-12-02 (smoke-render harness): with NO data yet (loading, error, or no pet) the old
// `data: pets = []` default was a new array every render, the follow-state effect re-ran and set state,
// and the screen re-rendered forever (frozen UI). It must settle after a handful of commits.
test.each([
  ["loading", { data: undefined, isLoading: true }],
  ["error", { data: undefined, isLoading: false, isError: true, refetch: jest.fn() }],
  ["null data", { data: null, isLoading: false }],
])("settles without a render loop while there is no list (%s)", (_, result) => {
  const hooks = require("@/hooks/usePetSocialProfile");
  const spy = jest.spyOn(hooks, "useFollowList").mockReturnValue(result);
  let commits = 0;
  const onRender = () => {
    commits += 1;
  };
  render(
    <React.Profiler id="follows" onRender={onRender}>
      <FollowsScreen />
    </React.Profiler>,
  );
  expect(commits).toBeLessThan(5);
  spy.mockRestore();
});

// Android pass B-10 / B-11.
test("loading shows a spinner, not a blank list or the empty copy", () => {
  mockLoading = true;
  mockList = undefined;
  const { getByTestId, queryByText } = render(<FollowsScreen />);
  expect(getByTestId("follows-loading")).toBeTruthy();
  expect(queryByText(/No followers/i)).toBeNull();
});

test("the follow toggle is a >=44dp button with its state", () => {
  const { getByTestId } = render(<FollowsScreen />);
  const toggle = getByTestId("follow-toggle-10");
  expect(toggle.props.accessibilityRole).toBe("button");
  expect(toggle.props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
  const flat = require("react-native").StyleSheet.flatten(toggle.props.style);
  expect(flat.minHeight).toBeGreaterThanOrEqual(44);
});

// Night run 2 (area B).
test("a double tap on Follow sends one request, and success refreshes profiles, feed and streaks", async () => {
  let resolve;
  global.fetch = jest.fn(() => new Promise((r) => (resolve = r)));
  mockInvalidate.mockReset();
  const { getByTestId } = render(<FollowsScreen />);
  fireEvent.press(getByTestId("follow-toggle-9"));
  fireEvent.press(getByTestId("follow-toggle-9"));
  expect(global.fetch).toHaveBeenCalledTimes(1);
  resolve({ ok: true, json: async () => ({}) });
  await waitFor(() => expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["petProfile"] }));
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["posts", "feed"] });
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["friend-streaks"] });
});
