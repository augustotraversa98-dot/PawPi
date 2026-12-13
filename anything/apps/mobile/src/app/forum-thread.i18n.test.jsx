// Android QA 2026-12-04: the thread page showed the category as stored ("Health") on a Spanish
// device, while the list says "Salud"; a missing author read "someone" in Spanish too.
import React from "react";
import { render } from "@testing-library/react-native";

const mockLang = { current: "es" };
let mockData;

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => ({ id: "5" }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/useForum", () => ({
  useForumThread: () => mockData,
  useCreateComment: () => ({ mutate: jest.fn(), isPending: false }),
  useForumVote: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLang.current).useTranslation(),
}));

import ForumThreadScreen from "./forum-thread";

const thread = (over) => ({
  data: {
    thread: { id: 5, title: "¿Cada cuánto?", body: "x", category: "Health", author_username: null, score: 0, my_vote: null, ...over },
    comments: [{ id: 9, body: "Una vez al año", author_username: null, score: 0, my_vote: null }],
  },
  isLoading: false,
  refetch: jest.fn(),
});

test.each([
  ["es", "Salud", "alguien"],
  ["en", "Health", "someone"],
])("(%s) category and missing author are translated", (lang, category, someone) => {
  mockLang.current = lang;
  mockData = thread();
  const s = render(<ForumThreadScreen />);
  expect(s.getByText(new RegExp(`^${category} · ${someone}`, "i"))).toBeTruthy(); // no 🐾 emoji (brand kit)
  expect(s.getAllByText(new RegExp(someone)).length).toBe(2); // thread author + comment author
});

test("an unknown category is shown as stored", () => {
  mockLang.current = "es";
  mockData = thread({ category: "Viajes", author_username: "mike" });
  const s = render(<ForumThreadScreen />);
  expect(s.getByText(/^Viajes · mike$/)).toBeTruthy();
});

// Android pass F-08: the icon-only comment send button is a labelled button (Spanish).
test("(es) the comment submit button is announced as 'Enviar'", () => {
  mockLang.current = "es";
  mockData = thread();
  const s = render(<ForumThreadScreen />);
  const btn = s.getByTestId("comment-submit");
  expect(btn.props.accessibilityRole).toBe("button");
  expect(btn.props.accessibilityLabel).toBe("Enviar");
});

// R2-G-23 (night 7): a failed load read "no longer available"; it now offers Retry. Only a 404 says gone.
test.each([
  ["es", "Algo salió mal. Intentá de nuevo."],
  ["en", "Something went wrong. Please try again."],
])("(%s) a failed load shows an error with Retry, not 'no longer available'", (lang) => {
  mockLang.current = lang;
  const refetch = jest.fn();
  const err = Object.assign(new Error("Failed to load thread"), { status: 500 });
  mockData = { data: undefined, isLoading: false, isError: true, error: err, refetch };
  const s = render(<ForumThreadScreen />);
  const cat = require(`@/i18n/locales/${lang}.json`);
  expect(s.getByText(cat.common.somethingWrong)).toBeTruthy();
  expect(s.queryByText(cat.forum.threadNotAvailable)).toBeNull();
  require("@testing-library/react-native").fireEvent.press(s.getByTestId("thread-load-error-retry"));
  expect(refetch).toHaveBeenCalled();
});

test("a 404 still says the thread is no longer available", () => {
  mockLang.current = "es";
  const err = Object.assign(new Error("Failed to load thread"), { status: 404 });
  mockData = { data: undefined, isLoading: false, isError: true, error: err, refetch: jest.fn() };
  const s = render(<ForumThreadScreen />);
  const es = require("@/i18n/locales/es.json");
  expect(s.getByText(es.forum.threadNotAvailable)).toBeTruthy();
  expect(s.queryByTestId("thread-load-error")).toBeNull();
});
