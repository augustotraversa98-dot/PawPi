// Daily carousel (0181): once today's first item is in, the prompt offers the next one (the video after a photo,
// the photo after a video, or "add more" on a lucky day) instead of only "come back tomorrow".
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());

import { DailyPromptCard } from "./DailyPromptCard";

const allowance = (over = {}) => ({
  lucky: false, limit: 2, used: 1, photos: 1, videos: 0, remaining: 1,
  can_post_photo: false, can_post_video: true, next_slot: 2, ...over,
});

const renderCard = (props) =>
  render(<DailyPromptCard petName="Rex" hasPostedToday todayPostId={5} onPostPress={jest.fn()} {...props} />);

test("photo in → 'Add a video to today's post', and it opens the composer", () => {
  const onPostPress = jest.fn();
  const { getByTestId, getByLabelText } = renderCard({ dailyAllowance: allowance(), onPostPress });
  expect(getByLabelText("Add a video to today's post")).toBeTruthy();
  fireEvent.press(getByTestId("daily-prompt-add-more"));
  // The button already said "video": the composer opens the recorder, no "Photo or video?" again.
  expect(onPostPress).toHaveBeenCalledWith("video");
});

test("'Add a photo' opens the camera directly; 'Add more' still lets them choose", () => {
  const onPostPress = jest.fn();
  const photo = renderCard({
    dailyAllowance: allowance({ photos: 0, videos: 1, can_post_photo: true, can_post_video: false }),
    onPostPress,
  });
  fireEvent.press(photo.getByTestId("daily-prompt-add-more"));
  expect(onPostPress).toHaveBeenLastCalledWith("photo");
  photo.unmount();
  const more = renderCard({
    dailyAllowance: allowance({ lucky: true, limit: 4, remaining: 3, can_post_photo: true, can_post_video: true }),
    onPostPress,
  });
  fireEvent.press(more.getByTestId("daily-prompt-add-more"));
  expect(onPostPress).toHaveBeenLastCalledWith(undefined);
});

test("video in → 'Add a photo to today's post'", () => {
  const { getByLabelText } = renderCard({
    dailyAllowance: allowance({ photos: 0, videos: 1, can_post_photo: true, can_post_video: false }),
  });
  expect(getByLabelText("Add a photo to today's post")).toBeTruthy();
});

test("lucky day → 'Add more' with what is left", () => {
  const { getByLabelText } = renderCard({
    dailyAllowance: allowance({ lucky: true, limit: 4, remaining: 3, can_post_photo: true, can_post_video: true }),
  });
  expect(getByLabelText("Add more to today's post (3 left)")).toBeTruthy();
});

test("a full day (or an unknown allowance) keeps the old 'come back tomorrow' card", () => {
  const full = renderCard({
    dailyAllowance: allowance({ remaining: 0, can_post_photo: false, can_post_video: false, next_slot: null }),
  });
  expect(full.queryByTestId("daily-prompt-add-more")).toBeNull();
  const unknown = renderCard({ dailyAllowance: null });
  expect(unknown.queryByTestId("daily-prompt-add-more")).toBeNull();
});

// Tats, build 50: once posted, the card was a big green box that pushed friends' moments down.
// Now it is one compact row: ✓ posted · short "+ Video" chip · "View".
test("posted: one compact row with a short add chip and View, no prompt header", () => {
  const onViewTodayPost = jest.fn();
  const { getByTestId, getByText, queryByText } = renderCard({ dailyAllowance: allowance(), onViewTodayPost });
  expect(getByTestId("daily-prompt-posted")).toBeTruthy();
  expect(getByText("Today's update posted")).toBeTruthy();
  expect(getByText("Video")).toBeTruthy();
  expect(queryByText("Today's pet moment")).toBeNull();
  expect(queryByText(/joins today's post/)).toBeNull();
  fireEvent.press(getByTestId("daily-prompt-view-today"));
  expect(onViewTodayPost).toHaveBeenCalled();
});
