// Android pass (area B): the paw / bark counts on every feed card were hardcoded English ("3 paws", "2 barks")
// even in Spanish, and a long name / owner line pushed the tag chip off the card. Rendered against the real
// Spanish catalog so a missing or English-only string fails here.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
const mockMutateAsync = jest.fn(() => Promise.resolve());
jest.mock("@/hooks/useFeedPosts", () => ({
  useTogglePaw: () => ({ mutateAsync: mockMutateAsync, isPending: false }),
}));
jest.mock("@/hooks/useAccessibilityPrefs", () => ({
  useReduceTransparency: () => false,
  useReducedMotion: () => true,
}));
jest.mock("expo-av", () => {
  const { View } = require("react-native");
  return { __esModule: true, ResizeMode: { COVER: "cover", CONTAIN: "contain" }, Video: (p) => <View testID={p.testID} /> };
});
jest.mock("@/utils/dateUtils", () => ({
  ...jest.requireActual("@/utils/dateUtils"),
  getLocalPostDateString: () => "2026-06-18",
}));

import { PostCard } from "./PostCard";

const post = {
  id: 1,
  pet_name: "Phoebe",
  username: "Agos",
  pet_avatar: "https://example.com/a.jpg",
  image_url: "https://example.com/p.jpg",
  caption: "hola",
  paw_count: 3,
  bark_count: 1,
};

beforeEach(() => mockMutateAsync.mockClear());

describe("PostCard — Spanish counts + long names", () => {
  it("renders the paw and bark counts in Spanish, with plural forms", () => {
    const { getByText, queryByText } = render(<PostCard post={post} liked={false} />);
    expect(getByText("3 patitas")).toBeTruthy();
    expect(getByText("1 ladrido")).toBeTruthy();
    expect(queryByText(/paws|barks/)).toBeNull();
  });

  it("singular paw / zero barks read naturally", () => {
    const { getByText } = render(<PostCard post={{ ...post, paw_count: 1, bark_count: 0 }} liked={false} />);
    expect(getByText("1 patita")).toBeTruthy();
    expect(getByText("0 ladridos")).toBeTruthy();
  });

  it("paw + bark actions are labelled buttons and still work", () => {
    const onOpenBarks = jest.fn();
    const { getByTestId } = render(<PostCard post={post} liked onOpenBarks={onOpenBarks} />);
    const paw = getByTestId("feed-post-paw");
    expect(paw.props.accessibilityRole).toBe("button");
    expect(paw.props.accessibilityLabel).toBe("3 patitas");
    expect(paw.props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    fireEvent.press(paw);
    expect(mockMutateAsync).toHaveBeenCalledWith({ isPawed: true });
    const barks = getByTestId("feed-post-barks");
    expect(barks.props.accessibilityLabel).toBe("1 ladrido");
    fireEvent.press(barks);
    expect(onOpenBarks).toHaveBeenCalledTimes(1);
  });

  it("truncates a long name / owner to one line instead of pushing the tag off the card", () => {
    const long = "Mostaza Fernández de la Colina Alta y Ojos Grandes";
    const { getByText } = render(
      <PostCard post={{ ...post, pet_name: long, pet_handle: "mostaza_fernandez_de_la_colina", username: long }} liked={false} />,
    );
    // The header name is the first match; the caption also prints the name in bold.
    expect(getByText("@mostaza_fernandez_de_la_colina").props.numberOfLines).toBe(1);
    expect(getByText(`de ${long}`).props.numberOfLines).toBe(1);
    // The tag chip still renders, in Spanish.
    expect(getByText("Momento")).toBeTruthy();
  });

  it("renders with missing counts / caption / avatar without throwing", () => {
    const { getByText } = render(
      <PostCard post={{ id: 9, pet_name: "Rex", image_url: null }} liked={false} />,
    );
    expect(getByText("0 patitas")).toBeTruthy();
  });
});
