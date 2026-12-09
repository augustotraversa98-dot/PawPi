// night3 R3-3-01: a quick double tap must not stack the same screen twice.
import React from "react";
import { Text, Pressable } from "react-native";
import { render, fireEvent, renderHook } from "@testing-library/react-native";

const mockPush = jest.fn();
const mockNavigate = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, navigate: mockNavigate, replace: mockReplace, back: mockBack }),
}));

import { useGuardedRouter, hrefKey, NAV_GUARD_MS } from "./useGuardedRouter";

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date("2026-12-05T10:00:00Z"));
  [mockPush, mockNavigate, mockReplace, mockBack].forEach((m) => m.mockClear());
});
afterEach(() => jest.useRealTimers());

function Row({ href, label }) {
  const router = useGuardedRouter();
  return (
    <Pressable onPress={() => router.push(href)}>
      <Text>{label}</Text>
    </Pressable>
  );
}

test("a double tap on the same row pushes once", () => {
  const { getByText } = render(<Row href="/forum-thread?id=7" label="Thread" />);
  fireEvent.press(getByText("Thread"));
  fireEvent.press(getByText("Thread"));
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith("/forum-thread?id=7");
});

test("the same destination opens again once the window has passed", () => {
  const { getByText } = render(<Row href="/messages" label="Messages" />);
  fireEvent.press(getByText("Messages"));
  jest.setSystemTime(Date.now() + NAV_GUARD_MS + 1);
  fireEvent.press(getByText("Messages"));
  expect(mockPush).toHaveBeenCalledTimes(2);
});

test("a different destination is never held back", () => {
  const { result } = renderHook(() => useGuardedRouter());
  result.current.push("/a");
  result.current.push("/b");
  result.current.push({ pathname: "/pet", params: { id: 1 } });
  result.current.push({ pathname: "/pet", params: { id: 2 } });
  expect(mockPush.mock.calls.map((c) => c[0])).toEqual([
    "/a",
    "/b",
    { pathname: "/pet", params: { id: 1 } },
    { pathname: "/pet", params: { id: 2 } },
  ]);
});

test("object hrefs with the same params (any key order) are the same destination; navigate is guarded too", () => {
  const { result } = renderHook(() => useGuardedRouter());
  result.current.navigate({ pathname: "/pet", params: { id: 1, tab: "x" } });
  result.current.navigate({ pathname: "/pet", params: { tab: "x", id: 1 } });
  expect(mockNavigate).toHaveBeenCalledTimes(1);
  expect(hrefKey({ pathname: "/p", params: { a: 1, b: 2 } })).toBe(hrefKey({ pathname: "/p", params: { b: 2, a: 1 } }));
});

test("replace and back pass straight through", () => {
  const { result } = renderHook(() => useGuardedRouter());
  result.current.replace("/x");
  result.current.replace("/x");
  result.current.back();
  result.current.back();
  expect(mockReplace).toHaveBeenCalledTimes(2);
  expect(mockBack).toHaveBeenCalledTimes(2);
});
