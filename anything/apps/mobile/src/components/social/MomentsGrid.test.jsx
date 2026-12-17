// Shared moments image grid (pet profile + business storefront). Renders one tappable tile per
// moment: an image cover when imageUri is set, else a text tile (body preview). onOpen(moment)
// fires the detail; the empty node shows only when there are no moments and nothing is loading.
import React from "react";
import { Text } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";
import { MomentsGrid } from "./MomentsGrid";

let mockWindowWidth = 400;
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: mockWindowWidth, height: 844, scale: 2, fontScale: 1 }),
}));

jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props) => <View {...props} /> };
});

let mockLang = "en";
jest.mock("react-i18next", () => ({
  useTranslation: () =>
    require("@/i18n/testMock").makeReactI18nextMock(mockLang).useTranslation(),
}));

const MOMENTS = [
  { id: 1, imageUri: "https://x/a.jpg", post: { id: 1 }, badge: { icon: null, count: 2 } },
  { id: 2, imageUri: null, body: "text only", post: { id: 2 } },
];

test("renders one tappable tile per moment and opens it", () => {
  const onOpen = jest.fn();
  const { getAllByTestId, getByText } = render(
    <MomentsGrid moments={MOMENTS} onOpen={onOpen} tileTestID="tile" />,
  );
  const tiles = getAllByTestId("tile");
  expect(tiles).toHaveLength(2);
  // Text-only moment shows its body preview (no image).
  expect(getByText("text only")).toBeTruthy();
  fireEvent.press(tiles[0]);
  expect(onOpen).toHaveBeenCalledWith(MOMENTS[0]);
});

test("shows the caller's empty node when there are no moments", () => {
  const { getByText, queryByTestId } = render(
    <MomentsGrid moments={[]} tileTestID="tile" empty={<Text>Nothing here</Text>} />,
  );
  expect(getByText("Nothing here")).toBeTruthy();
  expect(queryByTestId("tile")).toBeNull();
});

test("shows a spinner while the first page loads (no empty node yet)", () => {
  const { queryByText } = render(
    <MomentsGrid moments={[]} isLoading tileTestID="tile" empty={<Text>Nothing here</Text>} />,
  );
  expect(queryByText("Nothing here")).toBeNull();
});

test("grid thumbnails use the shared memory-disk cache + cross-fade", () => {
  const { getByTestId } = render(
    <MomentsGrid moments={MOMENTS} tileTestID="tile" />,
  );
  expect(getByTestId("moments-grid-image").props).toMatchObject({
    cachePolicy: "memory-disk",
    transition: 150,
    contentFit: "cover",
  });
});

// Tiles follow the live window width (not one read at app load): 3 across, minus 32 of gutters and 8 of gaps.
test("sizes the tiles from the live window width", () => {
  mockWindowWidth = 400;
  const screen = render(<MomentsGrid moments={MOMENTS} tileTestID="tile" />);
  expect(screen.getByTestId("moments-grid-image").props.style.width).toBe(120);
  mockWindowWidth = 700;
  screen.rerender(<MomentsGrid moments={MOMENTS} tileTestID="tile" />);
  expect(screen.getByTestId("moments-grid-image").props.style.width).toBe(220);
  mockWindowWidth = 400;
});

test("a video moment shows its poster with a play mark, never a blank tile (Judy, 2026-12-12)", () => {
  const { getByTestId, queryByTestId } = render(
    <MomentsGrid moments={[{ id: 7, imageUri: "https://x/poster.jpg", isVideo: true, post: { id: 7 } }]} tileTestID="tile" />,
  );
  expect(getByTestId("moments-grid-image").props.source).toEqual({ uri: "https://x/poster.jpg" });
  expect(getByTestId("moments-grid-video-mark")).toBeTruthy();
  expect(queryByTestId("moments-grid-video-placeholder")).toBeNull();
});

test("a video moment with no poster still shows a play tile", () => {
  const { getByTestId, queryByTestId } = render(
    <MomentsGrid moments={[{ id: 8, imageUri: null, isVideo: true, post: { id: 8 } }]} tileTestID="tile" />,
  );
  expect(queryByTestId("moments-grid-image")).toBeNull();
  expect(getByTestId("moments-grid-video-placeholder")).toBeTruthy();
  expect(getByTestId("moments-grid-video-mark")).toBeTruthy();
});

// R6-2 screen-reader names: a photo or video tile has no text of its own, so without a label
// VoiceOver/TalkBack only says "button". Text tiles keep no label — they read their own body.
describe("screen-reader names for the tiles", () => {
  const GRID = [
    { id: 1, imageUri: "https://x/a.jpg", post: { id: 1 } },
    { id: 2, imageUri: "https://x/poster.jpg", isVideo: true, post: { id: 2 } },
    { id: 3, imageUri: null, body: "text only", post: { id: 3 } },
  ];

  afterEach(() => {
    mockLang = "en";
  });

  test("English: photo and video tiles are named with their position", () => {
    const { getByRole, getByText } = render(
      <MomentsGrid moments={GRID} tileTestID="tile" />,
    );
    expect(getByRole("imagebutton", { name: "Photo moment 1 of 3" })).toBeTruthy();
    expect(getByRole("imagebutton", { name: "Video moment 2 of 3" })).toBeTruthy();
    // The text tile reads its own preview instead of a label.
    expect(getByText("text only")).toBeTruthy();
  });

  test("Spanish: the same tiles are named in Spanish", () => {
    mockLang = "es";
    const { getByRole } = render(<MomentsGrid moments={GRID} tileTestID="tile" />);
    expect(getByRole("imagebutton", { name: "Momento con foto 1 de 3" })).toBeTruthy();
    expect(getByRole("imagebutton", { name: "Momento en video 2 de 3" })).toBeTruthy();
  });
});
