// Search & Discover on real data (ticket 2.25): the data hooks are mocked so this
// isolates the screen — Discover on first render, real Search results once typing,
// empty states, and tap-through routing. No mock discovery data is used.

import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";

let mockDiscover;
let mockSearch;
const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockCanGoBack;

jest.mock("expo-router", () => ({
  useRouter: () => ({
    back: mockBack,
    push: mockPush,
    replace: mockReplace,
    canGoBack: mockCanGoBack,
  }),
}));
jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props) => <View {...props} /> };
});
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
// Debounce is identity here so typing reflects immediately in the test.
jest.mock("@/hooks/useSearch", () => ({
  useDebouncedValue: (v) => v,
  useSearch: () => mockSearch,
}));
jest.mock("@/hooks/useDiscover", () => ({
  useDiscover: () => mockDiscover,
}));

import SearchScreen from "./search";

beforeEach(() => {
  mockPush.mockReset();
  mockBack.mockReset();
  mockDiscover = { data: { profiles: [], moments: [] }, isLoading: false };
  mockSearch = { data: { pets: [], owners: [], providers: [] }, isLoading: false };
});

test("first render shows real Discover profiles + moments (no mock)", () => {
  mockDiscover = {
    data: {
      profiles: [
        { id: 1, name: "Cooper", breed: "Golden", owner_name: "Mike", paws: 9, barks: 3 },
      ],
      moments: [{ id: 5, pet_id: 2, image_url: "x", caption: "Beach day", pet_name: "Bella" }],
    },
    isLoading: false,
  };
  const { getByText, getByTestId } = render(<SearchScreen />);
  expect(getByText("POPULAR PROFILES")).toBeTruthy();
  expect(getByText("Cooper")).toBeTruthy();
  expect(getByText("Bella")).toBeTruthy();
  expect(getByTestId("discover-moment")).toBeTruthy();
});

test("a locked tile still shows its real thumbnail (sneak peek), video falls back to its poster frame", () => {
  mockDiscover = {
    data: {
      profiles: [],
      moments: [
        { id: 5, pet_id: 2, image_url: "https://cdn/p.jpg", caption: "Beach", locked: true, pet_name: "Bella" },
        { id: 6, pet_id: 3, image_url: null, video_thumbnail_url: "https://cdn/poster.jpg", locked: true, pet_name: "Luna" },
      ],
    },
    isLoading: false,
  };
  const { getAllByTestId, queryByTestId, getByText } = render(<SearchScreen />);
  expect(getByText("Beach")).toBeTruthy();
  expect(queryByTestId("discover-moment-placeholder")).toBeNull();
  const uris = getAllByTestId("discover-moment").map(
    (tile) => tile.findAll((n) => n.props?.source?.uri).map((n) => n.props.source.uri)[0],
  );
  expect(uris).toEqual(["https://cdn/p.jpg", "https://cdn/poster.jpg"]);
});

test("a tile with no thumbnail at all renders a placeholder, not a broken image", () => {
  mockDiscover = {
    data: { profiles: [], moments: [{ id: 5, pet_id: 2, image_url: null, caption: null, pet_name: "Bella" }] },
    isLoading: false,
  };
  const { getByTestId } = render(<SearchScreen />);
  expect(getByTestId("discover-moment-placeholder")).toBeTruthy();
});

test("locked viewer: tapping a tile prompts instead of opening; dismiss closes it", () => {
  mockDiscover = {
    data: {
      profiles: [],
      moments: [{ id: 5, pet_id: 2, image_url: "x", locked: true, pet_name: "Bella" }],
    },
    isLoading: false,
  };
  const { getByTestId, getByText, queryByText } = render(<SearchScreen />);
  expect(queryByText("Post your daily moment to see this")).toBeNull();

  fireEvent.press(getByTestId("discover-moment"));
  expect(mockPush).not.toHaveBeenCalled();
  expect(getByText("Post your daily moment to see this")).toBeTruthy();

  fireEvent.press(getByTestId("discover-locked-prompt-dismiss"));
  expect(mockPush).not.toHaveBeenCalled();
  expect(queryByText("Post your daily moment to see this")).toBeNull();
});

test("locked viewer: the prompt's primary button opens the Feed composer via the compose param", () => {
  mockDiscover = {
    data: {
      profiles: [],
      moments: [{ id: 5, pet_id: 2, image_url: "x", locked: true, pet_name: "Bella" }],
    },
    isLoading: false,
  };
  const { getByTestId, queryByText } = render(<SearchScreen />);
  fireEvent.press(getByTestId("discover-moment"));
  fireEvent.press(getByTestId("discover-locked-prompt-cta"));

  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/(tabs)",
    params: { compose: expect.stringMatching(/^\d+$/) },
  });
  expect(queryByText("Post your daily moment to see this")).toBeNull();
});

test("unlocked viewer (no `locked` flag, e.g. own tile or already posted): tap opens the pet profile, no prompt", () => {
  mockDiscover = {
    data: { profiles: [], moments: [{ id: 5, pet_id: 2, image_url: "x", pet_name: "Bella" }] },
    isLoading: false,
  };
  const { getByTestId, queryByText } = render(<SearchScreen />);
  fireEvent.press(getByTestId("discover-moment"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/pet-profile", params: { petId: "2" } });
  expect(queryByText("Post your daily moment to see this")).toBeNull();
});

test("tapping a discover profile opens the real pet profile by id", () => {
  mockDiscover = {
    data: { profiles: [{ id: 42, name: "Rex" }], moments: [] },
    isLoading: false,
  };
  const { getByTestId } = render(<SearchScreen />);
  fireEvent.press(getByTestId("discover-profile"));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/pet-profile",
    params: { petId: "42" },
  });
});

test("typing a query shows real search results across pets + businesses", async () => {
  mockSearch = {
    data: {
      pets: [{ id: 1, name: "Rex", breed: "Lab", handle: "rex" }],
      owners: [],
      providers: [{ id: 9, slug: "happy-paws", name: "Happy Paws", provider_type: "vet" }],
    },
    isLoading: false,
  };
  const { getByPlaceholderText, getByText, getByTestId } = render(<SearchScreen />);

  await act(async () => {
    fireEvent.changeText(
      getByPlaceholderText("Search pets, breeds, owners, or businesses…"),
      "ha",
    );
  });

  await waitFor(() => expect(getByText("PETS")).toBeTruthy());
  expect(getByText("BUSINESSES")).toBeTruthy();
  expect(getByText("Happy Paws")).toBeTruthy();

  // Tapping a provider opens its storefront by slug.
  fireEvent.press(getByTestId("search-provider"));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/service/provider",
    params: { slug: "happy-paws" },
  });
});

test("no-results query shows a clean empty state", async () => {
  mockSearch = { data: { pets: [], owners: [], providers: [] }, isLoading: false };
  const { getByPlaceholderText, getByText } = render(<SearchScreen />);

  await act(async () => {
    fireEvent.changeText(
      getByPlaceholderText("Search pets, breeds, owners, or businesses…"),
      "zzz",
    );
  });

  await waitFor(() => expect(getByText("No results")).toBeTruthy());
});

test("empty discover shows 'Nothing here yet' (no fakes)", () => {
  mockDiscover = { data: { profiles: [], moments: [] }, isLoading: false };
  const { getByText } = render(<SearchScreen />);
  expect(getByText("Nothing here yet")).toBeTruthy();
});

// ── PP1: Search is a CARD PUSH, not a modal ────────────────────────────────
// The header affordance must read as "back" (it pops the stack) rather than a
// modal dismiss, and every tap-through has to PUSH so the chain
// search → pet-profile → photo shares one back stack.
test("header shows a labelled BACK affordance that pops the stack", () => {
  const { getByTestId, getByLabelText } = render(<SearchScreen />);
  const back = getByTestId("search-back");
  expect(getByLabelText("Back")).toBeTruthy();
  fireEvent.press(back);
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test("tap-throughs push (never replace/dismiss), keeping one back stack", () => {
  mockDiscover = {
    data: {
      profiles: [{ id: 7, name: "Cooper", breed: "Golden", paws: 1, barks: 0 }],
      moments: [{ id: 5, pet_id: 9, image_url: "x", pet_name: "Bella" }],
    },
    isLoading: false,
  };
  const { getByTestId } = render(<SearchScreen />);

  fireEvent.press(getByTestId("discover-profile"));
  fireEvent.press(getByTestId("discover-moment"));

  expect(mockPush).toHaveBeenNthCalledWith(1, {
    pathname: "/pet-profile",
    params: { petId: "7" },
  });
  expect(mockPush).toHaveBeenNthCalledWith(2, {
    pathname: "/pet-profile",
    params: { petId: "9" },
  });
  expect(mockBack).not.toHaveBeenCalled();
});

test("owner results never show an (e-mail-derived) username — real name or neutral fallback only", async () => {
  mockSearch = {
    data: {
      pets: [],
      owners: [
        { id: 1, full_name: "Jane Doe", username: "jane+demo2", avatar_url: null },
        { id: 2, full_name: null, username: "qa-core-1785273320", avatar_url: null },
      ],
      providers: [],
    },
    isLoading: false,
  };
  const { getByPlaceholderText, getByText, queryByText } = render(<SearchScreen />);
  await act(async () => {
    fireEvent.changeText(
      getByPlaceholderText("Search pets, breeds, owners, or businesses…"),
      "ja",
    );
  });
  await waitFor(() => expect(getByText("Jane Doe")).toBeTruthy());
  expect(getByText("Pet parent")).toBeTruthy();
  expect(queryByText(/jane\+demo2/)).toBeNull();
  expect(queryByText(/qa-core/)).toBeNull();
});

test("tapping a pet-parent result opens a 1:1 chat with them (the row used to do nothing)", async () => {
  mockSearch = {
    data: { pets: [], owners: [{ id: 5, full_name: "Jane Doe", avatar_url: "https://x/a.jpg" }], providers: [] },
    isLoading: false,
  };
  const { getByPlaceholderText, getByText, getByTestId } = render(<SearchScreen />);
  await act(async () => {
    fireEvent.changeText(getByPlaceholderText("Search pets, breeds, owners, or businesses…"), "ja");
  });
  await waitFor(() => expect(getByText("Jane Doe")).toBeTruthy());
  fireEvent.press(getByTestId("search-owner"));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/chat",
    params: { otherUserId: "5", otherName: "Jane Doe", otherAvatar: "https://x/a.jpg" },
  });
});

test("Discover profiles with no owner name show no 'by …' line (never a username)", () => {
  mockDiscover = {
    data: {
      profiles: [{ id: 1, name: "Cooper", breed: "Golden", owner_name: null, paws: 1, barks: 0 }],
      moments: [],
    },
    isLoading: false,
  };
  const { getByText, queryByText } = render(<SearchScreen />);
  expect(getByText("Cooper")).toBeTruthy();
  expect(queryByText(/^by /)).toBeNull();
});

// Round-2 A: a cold-start pawpi://search deep link has no history — Back must not dead-end.
test("Back with no history falls back to the Feed tab instead of a dead end", () => {
  mockBack.mockClear();
  mockReplace.mockClear();
  mockCanGoBack = () => false;
  try {
    const { getByTestId } = render(<SearchScreen />);
    fireEvent.press(getByTestId("search-back"));
    expect(mockBack).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
  } finally {
    mockCanGoBack = undefined;
  }
});

test("result rows and Discover moments are announced as buttons", () => {
  mockDiscover = {
    data: {
      profiles: [{ id: 7, name: "Cooper", breed: "Golden", paws: 1, barks: 0 }],
      moments: [{ id: 5, pet_id: 9, image_url: "x", pet_name: "Bella" }],
    },
    isLoading: false,
  };
  const { getByTestId } = render(<SearchScreen />);
  expect(getByTestId("discover-moment").props.accessibilityRole).toBe("button");
  expect(getByTestId("discover-profile").props.accessibilityRole).toBe("button");
});
