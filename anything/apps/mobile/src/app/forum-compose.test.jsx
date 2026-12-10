// Render pins for composing a forum thread (ticket 2.44): title required to submit; submit
// posts title/body/category.

import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";

let mockCreate;

let mockComposeParams = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => mockComposeParams,
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/hooks/useForum", () => ({
  FORUM_CATEGORIES: ["All", "Health", "Food", "Training", "Behavior", "General"],
  useCreateThread: () => mockCreate,
}));
jest.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key, opts) => {
      const translations = {
        "forum.composeTitle": "New Discussion",
        "forum.categoryLabel": "Category",
        "forum.titleLabel": "Title",
        "forum.questionPlaceholder": "What's your question?",
        "forum.detailsLabel": "Details (optional)",
        "forum.contextPlaceholder": "Add more context...",
        "forum.postButton": "Post",
      };
      return translations[key] || key;
    },
  }),
}));

import ForumComposeScreen from "./forum-compose";

beforeEach(() => {
  mockCreate = { mutate: jest.fn(), isPending: false };
});

test("submit is a no-op until a title is entered", () => {
  const { getByTestId } = render(<ForumComposeScreen />);
  fireEvent.press(getByTestId("compose-submit"));
  expect(mockCreate.mutate).not.toHaveBeenCalled();
});

test("opened from a filtered forum (?category=Health), the post starts in that category", () => {
  mockComposeParams = { category: "Health" };
  try {
    const { getByTestId } = render(<ForumComposeScreen />);
    expect(getByTestId("compose-category-Health").props.accessibilityState?.selected).toBe(true);
  } finally {
    mockComposeParams = {};
  }
});

test("posts the thread with title/body/category", () => {
  const { getByTestId } = render(<ForumComposeScreen />);
  fireEvent.press(getByTestId("compose-category-Training"));
  fireEvent.changeText(getByTestId("compose-title"), "Leash pulling?");
  fireEvent.changeText(getByTestId("compose-body"), "Any tips");
  fireEvent.press(getByTestId("compose-submit"));
  expect(mockCreate.mutate).toHaveBeenCalledTimes(1);
  expect(mockCreate.mutate.mock.calls[0][0]).toMatchObject({
    title: "Leash pulling?",
    body: "Any tips",
    category: "Training",
  });
});

test("a double tap on Post creates ONE thread; after a failure the next tap posts again", () => {
  const { getByTestId } = render(<ForumComposeScreen />);
  fireEvent.changeText(getByTestId("compose-title"), "Leash pulling?");
  fireEvent.press(getByTestId("compose-submit"));
  fireEvent.press(getByTestId("compose-submit"));
  expect(mockCreate.mutate).toHaveBeenCalledTimes(1);
  act(() => mockCreate.mutate.mock.calls[0][1].onSettled());
  fireEvent.press(getByTestId("compose-submit"));
  expect(mockCreate.mutate).toHaveBeenCalledTimes(2);
});
