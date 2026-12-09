// R6-2 screen-reader semantics: names, states, announcements and Reduce Motion on the highest-traffic
// surfaces (Feed photo/video/day card, Health care ring, shared ErrorState, celebratory confetti).
// RNTL queries by role / label / state, in English and Spanish.
import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";
import { AccessibilityInfo, Animated } from "react-native";

let mockReduceMotion = false;
jest.mock("@/hooks/useAccessibilityPrefs", () => ({
  useReducedMotion: () => mockReduceMotion,
  useReduceTransparency: () => false,
}));
jest.mock("expo-image", () => ({ Image: () => null }));
jest.mock("./Feed/FeedVideo", () => ({ FeedVideo: () => null })); // expo-av is native (DayCard plays video slides)
let mockLang = "en";
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLang).useTranslation(),
}));

import { Confetti } from "./Feed/Confetti";
import { CareRing } from "./Health/CareRing";
import { ErrorState } from "./ui/ErrorState";
import { PawablePhoto } from "./Feed/PawablePhoto";
import { DayCard } from "./Feed/DayCard";

beforeEach(() => {
  mockReduceMotion = false;
  mockLang = "en";
});
afterEach(() => jest.restoreAllMocks());

describe("Confetti", () => {
  test("is decoration: hidden from screen readers", () => {
    const { getByTestId } = render(<Confetti />);
    const root = getByTestId("confetti");
    expect(root.props.importantForAccessibility).toBe("no-hide-descendants");
    expect(root.props.accessibilityElementsHidden).toBe(true);
  });

  test("Reduce Motion on: renders nothing and starts no animation", () => {
    mockReduceMotion = true;
    const spy = jest.spyOn(Animated, "parallel");
    const { queryByTestId } = render(<Confetti />);
    expect(queryByTestId("confetti")).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("CareRing", () => {
  const open = { walk_done: true, moment_done: true, care_done: false };
  const closed = { walk_done: true, moment_done: true, care_done: true };

  test("with a label it is ONE image with that name (not '🐾 2/3')", () => {
    const { getByRole } = render(<CareRing state={open} accessibilityLabel="Rex's care ring, 2 of 3 done" />);
    expect(getByRole("image", { name: "Rex's care ring, 2 of 3 done" })).toBeTruthy();
  });

  test("without a label it is hidden (the card shows the same progress as text)", () => {
    const { getByTestId } = render(<CareRing state={open} />);
    expect(getByTestId("care-ring").props.importantForAccessibility).toBe("no-hide-descendants");
  });

  test("closing the ring bounces normally, but not with Reduce Motion", () => {
    const spy = jest.spyOn(Animated, "sequence");
    const { rerender } = render(<CareRing state={open} />);
    rerender(<CareRing state={closed} />);
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockClear();
    mockReduceMotion = true;
    const r2 = render(<CareRing state={open} />);
    r2.rerender(<CareRing state={closed} />);
    expect(spy).not.toHaveBeenCalled();
    expect(r2.getByText("🎉")).toBeTruthy(); // the celebration itself still shows
  });
});

describe("ErrorState", () => {
  test("announces the failure once when it appears (VoiceOver has no live regions)", () => {
    const spy = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    const { rerender } = render(<ErrorState onRetry={() => {}} />);
    expect(spy).toHaveBeenCalledWith(require("@/i18n/locales/en.json").common.somethingWrong);
    rerender(<ErrorState onRetry={() => {}} />);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test("Spanish message is announced in Spanish", () => {
    mockLang = "es";
    const es = require("@/i18n/locales/es.json");
    const spy = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    render(<ErrorState />);
    expect(spy).toHaveBeenCalledWith(es.common.somethingWrong);
  });
});

describe("PawablePhoto (feed photo)", () => {
  test("has a name, and the double-tap paw is reachable as a named action", () => {
    const onDoubleTap = jest.fn();
    const { getByRole } = render(
      <PawablePhoto photoUri="x.png" onSingleTap={() => {}} onDoubleTap={onDoubleTap} accessibilityLabel="Photo of Rex" />,
    );
    const photo = getByRole("button", { name: "Photo of Rex" });
    expect(photo.props.accessibilityActions).toEqual([{ name: "paw", label: "Give a paw" }]);
    act(() => fireEvent(photo, "accessibilityAction", { nativeEvent: { actionName: "paw" } }));
    expect(onDoubleTap).toHaveBeenCalledTimes(1);
  });

  test("no tap target → an image; generic Spanish name when no pet name", () => {
    mockLang = "es";
    const { getByRole } = render(<PawablePhoto photoUri="x.png" />);
    expect(getByRole("image", { name: "Foto" })).toBeTruthy();
  });
});

describe("DayCard carousel", () => {
  const card = {
    pet: { id: 1, name: "Rex", avatar_url: "rex.png" },
    author_count: 2,
    slides: [
      { post_id: 10, image_url: "a.png", created_at: "2026-08-13T09:00:00Z", author: { id: 1, username: "tats" }, _post: { id: 10 } },
      { post_id: 11, image_url: "b.png", created_at: "2026-08-13T18:00:00Z", author: { id: 2, username: "sofia" }, _post: { id: 11 } },
    ],
  };

  test("each slide is a named image with its position", () => {
    const { getByRole } = render(<DayCard dayCard={card} />);
    expect(getByRole("image", { name: "Rex's photo 1 of 2" })).toBeTruthy();
    expect(getByRole("image", { name: "Rex's photo 2 of 2" })).toBeTruthy();
  });

  test("Spanish", () => {
    mockLang = "es";
    const { getByRole } = render(<DayCard dayCard={card} />);
    expect(getByRole("image", { name: "Foto 2 de 2 de Rex" })).toBeTruthy();
  });
});
