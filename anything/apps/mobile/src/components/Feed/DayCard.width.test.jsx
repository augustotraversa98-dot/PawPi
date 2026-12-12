// Night run 2 (area B, B-13): the day-card carousel follows the LIVE window width (fold / split screen / rotation),
// not a width read once with Dimensions.get.
import React from "react";
import { render } from "@testing-library/react-native";

jest.mock("expo-image", () => ({ Image: () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("./FeedVideo", () => ({ FeedVideo: () => null })); // expo-av is native
let mockWidth = 360;
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 800, scale: 2, fontScale: 1 }),
}));

import { DayCard } from "./DayCard";

const card = {
  pet: { id: 1, name: "Rex" },
  author_count: 1,
  slides: [{ post_id: 10, image_url: "a.png", caption: "hi", author: { id: 1, username: "tats" }, _post: { id: 10 } }],
};

test("a slide is the window width minus the gutters, and follows a resize", () => {
  const { getByTestId, rerender } = render(<DayCard dayCard={card} likedByPostId={{}} />);
  expect(getByTestId("day-card-slide-10").props.style).toMatchObject({ width: 320 });
  mockWidth = 700; // unfolded
  rerender(<DayCard dayCard={{ ...card }} likedByPostId={{}} />);
  expect(getByTestId("day-card-slide-10").props.style).toMatchObject({ width: 660 });
});

test("a slide matches the carousel's measured width, so the next slide never peeks in", () => {
  mockWidth = 390;
  const { getByTestId } = render(<DayCard dayCard={{ ...card }} likedByPostId={{}} />);
  const { fireEvent, act } = require("@testing-library/react-native");
  act(() => {
    fireEvent(getByTestId("day-card-carousel-frame"), "layout", { nativeEvent: { layout: { width: 388, height: 485 } } });
  });
  expect(getByTestId("day-card-slide-10").props.style).toMatchObject({ width: 388 });
  expect(getByTestId("day-card-carousel").props.style).toMatchObject({ width: 388 });
});
