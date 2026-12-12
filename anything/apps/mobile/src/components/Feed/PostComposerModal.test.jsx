// Daily-moment composer — camera-only capture. Product rule: a daily moment is a
// LIVE capture, so there is no "choose from gallery/library" path anywhere in the
// composer. The only route to a photo is launchCameraAsync; the camera-permission
// request and its friendly denied message stay. Native deps are mocked.

import React from "react";
import { Alert, Keyboard, KeyboardAvoidingView, ScrollView, StyleSheet } from "react-native";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";

jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);

const mockRequestCameraPerm = jest.fn();
const mockLaunchCamera = jest.fn();

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("expo-image-picker", () => ({
  MediaTypeOptions: { Images: "Images" },
  requestCameraPermissionsAsync: (...args) => mockRequestCameraPerm(...args),
  launchCameraAsync: (...args) => mockLaunchCamera(...args),
}));
// expo-av's native module isn't available under jest — stub Video to a plain
// View so the compose-step video preview renders (and forwards its testID).
jest.mock("expo-av", () => {
  const React = require("react");
  const { View } = require("react-native");
  return {
    ResizeMode: { COVER: "cover", CONTAIN: "contain" },
    Video: (props) => React.createElement(View, props),
  };
});

// The in-app recorder (camera + clips) is tested on its own (SegmentedVideoRecorder.test.jsx). Here it is a stub:
// visible → a "finish" button that hands back one recorded video, like the real one does on Post.
jest.mock("./SegmentedVideoRecorder", () => {
  const React = require("react");
  const { Pressable, Text } = require("react-native");
  return {
    SegmentedVideoRecorder: ({ visible, onDone }) =>
      visible
        ? React.createElement(
            Pressable,
            { testID: "stub-recorder-done", onPress: () => onDone({ uri: "file:///moment.mov", durationMs: 12000 }) },
            React.createElement(Text, null, "recorder"),
          )
        : null,
  };
});

import { PostComposerModal } from "./PostComposerModal";

// The composer fetches GET /api/posts/video-eligibility on open. Default to
// NOT eligible (photo-only); the video tests override this per-test.
beforeEach(() => {
  mockRequestCameraPerm.mockReset();
  mockLaunchCamera.mockReset();
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ eligible: false, date: "2026-06-28" }),
  });
});

test("offers the camera but no gallery/library affordance", () => {
  const { getByTestId, getByText, queryByText } = render(
    <PostComposerModal visible petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  expect(getByTestId("composer-take-photo")).toBeTruthy();
  expect(getByText("Take a photo")).toBeTruthy();
  // No way to pick an existing photo.
  expect(queryByText("Choose from gallery")).toBeNull();
  expect(queryByText("Choose from library")).toBeNull();
});

test("tapping the action opens the camera and advances to compose on capture", async () => {
  mockRequestCameraPerm.mockResolvedValue({ granted: true });
  mockLaunchCamera.mockResolvedValue({
    canceled: false,
    assets: [{ uri: "file:///moment.jpg" }],
  });

  const { getByTestId } = render(
    <PostComposerModal visible petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );

  fireEvent.press(getByTestId("composer-take-photo"));

  // It goes straight to the camera — never the library.
  await waitFor(() => expect(mockLaunchCamera).toHaveBeenCalled());
  // …cropping to the 4:5 portrait frame the feed shows (modern Instagram size).
  expect(mockLaunchCamera).toHaveBeenCalledWith(
    expect.objectContaining({ allowsEditing: true, aspect: [4, 5] }),
  );
  // Once a photo is captured, the caption step appears.
  await waitFor(() => expect(getByTestId("composer-caption")).toBeTruthy());
});

test("permission-denied shows the friendly message and never opens the camera", async () => {
  mockRequestCameraPerm.mockResolvedValue({ granted: false });
  const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});

  const { getByTestId, queryByTestId } = render(
    <PostComposerModal visible petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );

  fireEvent.press(getByTestId("composer-take-photo"));

  await waitFor(() => expect(alertSpy).toHaveBeenCalledWith(
    "Camera access needed",
    "Please allow camera access in settings.",
    expect.arrayContaining([expect.objectContaining({ text: "Open settings" })]),
  ));
  expect(mockLaunchCamera).not.toHaveBeenCalled();
  // Stays on the picker step — no crash, no compose.
  expect(queryByTestId("composer-caption")).toBeNull();

  alertSpy.mockRestore();
});

test("no video option for a non-eligible user (photo-only)", async () => {
  // Default beforeEach fetch already returns eligible:false.
  const { getByTestId, queryByTestId } = render(
    <PostComposerModal visible petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  // Let the eligibility fetch resolve.
  await waitFor(() => expect(global.fetch).toHaveBeenCalled());
  expect(getByTestId("composer-take-photo")).toBeTruthy();
  expect(queryByTestId("composer-take-video")).toBeNull();
  // No celebratory treatment either — composer looks exactly as it does today.
  expect(queryByTestId("composer-lucky-banner")).toBeNull();
});

test("a failed eligibility fetch keeps both choices (never blocks; the server re-checks on post)", async () => {
  global.fetch = jest.fn().mockRejectedValue(new Error("offline"));
  const { getByTestId, queryByTestId } = render(
    <PostComposerModal visible petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  await waitFor(() => expect(global.fetch).toHaveBeenCalled());
  expect(getByTestId("composer-take-photo")).toBeTruthy();
  expect(getByTestId("composer-take-video")).toBeTruthy();
  // On error there is no celebratory flash.
  expect(queryByTestId("composer-lucky-banner")).toBeNull();
});

// TestFlight build 43: the video button appeared a second or two after the photo one, so the composer looked
// photo-only. Both must be there on the first frame.
test("photo AND video are offered straight away, before the server answers", () => {
  global.fetch = jest.fn(() => new Promise(() => {})); // never answers
  const { getByTestId } = render(
    <PostComposerModal visible petId={9} petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  expect(getByTestId("composer-take-photo")).toBeTruthy();
  expect(getByTestId("composer-take-video")).toBeTruthy();
});

test("the day's answer the feed already has is used on the first frame (photo already in → greyed at once)", () => {
  const { queryClient } = require("@/utils/queryClient");
  queryClient.setQueryData(["daily-allowance", 77], {
    lucky: false,
    videoAllowed: true,
    legacy: false,
    allowance: { lucky: false, limit: 2, used: 1, photos: 1, videos: 0, remaining: 1, can_post_photo: false, can_post_video: true, next_slot: 2 },
  });
  global.fetch = jest.fn(() => new Promise(() => {}));
  const { getByTestId, queryByTestId } = render(
    <PostComposerModal visible petId={77} petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  expect(getByTestId("composer-take-video")).toBeTruthy();
  expect(queryByTestId("composer-take-photo")).toBeNull();
  expect(getByTestId("composer-photo-used")).toBeTruthy();
  queryClient.clear();
});

test("eligible user sees the celebratory lucky-day treatment + emphasized video option", async () => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ eligible: true, date: "2026-06-28" }),
  });
  const { getByTestId, getByText } = render(
    <PostComposerModal visible petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  // The treatment and the video affordance appear together once eligible.
  await waitFor(() => expect(getByTestId("composer-lucky-banner")).toBeTruthy());
  expect(getByTestId("composer-take-video")).toBeTruthy();
  // Copy makes clear it's a today-only, optional bonus.
  expect(getByText("🎉 You're one of today's lucky users!")).toBeTruthy();
  expect(
    getByText(
      "You can share up to 4 photos or videos today instead of 1 photo + 1 video. Just for today!",
    ),
  ).toBeTruthy();
  // The video option carries a "Today only" tag marking it as special.
  expect(getByText("Today only")).toBeTruthy();
  // The photo option stays present and primary.
  expect(getByText("Take a photo")).toBeTruthy();
});

test("eligible user can record a video → opens the in-app recorder, previews it and posts media_type 'video'", async () => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ eligible: true, date: "2026-06-28" }),
  });
  const onPost = jest.fn();

  const { getByTestId, getByText, queryByTestId } = render(
    <PostComposerModal visible petName="Rex" onClose={jest.fn()} onPost={onPost} />,
  );

  // The video affordance appears only after eligibility resolves true, with the 30 s hint.
  await waitFor(() => expect(getByTestId("composer-take-video")).toBeTruthy());
  expect(getByTestId("composer-video-hint")).toBeTruthy();
  expect(queryByTestId("stub-recorder-done")).toBeNull();

  fireEvent.press(getByTestId("composer-take-video"));

  // The segmented recorder opens (not the system camera, which caps at one take).
  await waitFor(() => expect(getByTestId("stub-recorder-done")).toBeTruthy());
  expect(mockLaunchCamera).not.toHaveBeenCalled();
  fireEvent.press(getByTestId("stub-recorder-done"));
  await waitFor(() => expect(getByTestId("composer-video-preview")).toBeTruthy());
  expect(queryByTestId("stub-recorder-done")).toBeNull();

  // Posting hands the uri + video media type up to the feed hook.
  fireEvent.press(getByText("Post daily update 🐾"));
  expect(onPost).toHaveBeenCalledWith({
    uri: "file:///moment.mov",
    caption: "",
    mediaType: "video",
  });
});

// Keyboard avoidance (daily-moment caption hidden behind the keyboard). The compose step is a
// pageSheet, where KeyboardAvoidingView under-pads by the sheet's top offset and a plain
// ScrollView never scrolls the focused caption into view — so the compose step uses
// KeyboardAwareScrollView alone, and keeps the end of the form (caption + Post) in view.
describe("compose step keyboard avoidance", () => {
  async function openCompose() {
    mockRequestCameraPerm.mockResolvedValue({ granted: true });
    mockLaunchCamera.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "file:///moment.jpg" }],
    });
    const utils = render(
      <PostComposerModal visible petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
    );
    fireEvent.press(utils.getByTestId("composer-take-photo"));
    await waitFor(() => expect(utils.getByTestId("composer-caption")).toBeTruthy());
    return utils;
  }

  it("scrolls the caption via KeyboardAwareScrollView with no KeyboardAvoidingView stacked on it", async () => {
    const { getByTestId, UNSAFE_queryByType } = await openCompose();
    expect(getByTestId("composer-scroll").props.keyboardShouldPersistTaps).toBe("handled");
    expect(UNSAFE_queryByType(KeyboardAvoidingView)).toBeNull();
  });

  it("bounds the caption so a long multi-line caption scrolls inside the field", async () => {
    const { getByTestId } = await openCompose();
    const style = StyleSheet.flatten(getByTestId("composer-caption").props.style);
    expect(style.maxHeight).toBeGreaterThanOrEqual(style.minHeight);
    expect(style.maxHeight).toBeLessThanOrEqual(200);
  });

  it("keeps caption + Post in view when the content grows under the open keyboard", async () => {
    const handlers = {};
    const addSpy = jest.spyOn(Keyboard, "addListener").mockImplementation((name, cb) => {
      handlers[name] = [...(handlers[name] ?? []), cb];
      return { remove: () => {} };
    });
    const { getByTestId, UNSAFE_getByType } = await openCompose();
    const scrollToEnd = jest.fn();
    UNSAFE_getByType(ScrollView).instance.scrollToEnd = scrollToEnd;
    const grow = () => fireEvent(getByTestId("composer-scroll"), "contentSizeChange", 320, 900);
    const emit = (name) =>
      act(() => (handlers[name] ?? []).forEach((cb) => cb({ endCoordinates: { screenY: 516 } })));

    // Keyboard closed: layout changes never yank the scroll position.
    grow();
    expect(scrollToEnd).not.toHaveBeenCalled();

    // Keyboard open: growth (keyboard padding landing, caption lines added) pins the Post button.
    emit("keyboardWillShow");
    grow();
    expect(scrollToEnd).toHaveBeenCalledTimes(1);

    // Keyboard dismissed: back to leaving the scroll position alone.
    emit("keyboardWillHide");
    grow();
    expect(scrollToEnd).toHaveBeenCalledTimes(1);

    addSpy.mockRestore();
  });
});

// ── Daily carousel (0181): everyone may add 1 photo + 1 video a day, lucky users up to 4 ──
const carouselServer = (body) => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => body });
};
const allowance = (over = {}) => ({
  lucky: false, limit: 2, used: 0, photos: 0, videos: 0, remaining: 2,
  can_post_photo: true, can_post_video: true, next_slot: 1, ...over,
});

test("daily carousel: a non-lucky user is offered photo AND video, with no lucky banner or 'Today only' chip", async () => {
  carouselServer({ eligible: false, lucky: false, video_allowed: true, allowance: allowance() });
  const { getByTestId, queryByTestId, queryByText, getByText } = render(
    <PostComposerModal visible petId={9} petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  await waitFor(() => expect(getByTestId("composer-take-video")).toBeTruthy());
  expect(getByTestId("composer-take-photo")).toBeTruthy();
  // The first thing the composer asks.
  expect(getByText("Photo or video?")).toBeTruthy();
  expect(queryByTestId("composer-photo-used")).toBeNull();
  expect(queryByTestId("composer-video-used")).toBeNull();
  expect(queryByTestId("composer-lucky-banner")).toBeNull();
  expect(queryByText("Today only")).toBeNull();
  expect(global.fetch).toHaveBeenCalledWith("/api/posts/video-eligibility?pet_id=9");
});

test("daily carousel: after the morning photo only the video is offered, and it says it joins today's post", async () => {
  carouselServer({
    eligible: false, lucky: false, video_allowed: true,
    allowance: allowance({ used: 1, photos: 1, remaining: 1, can_post_photo: false, next_slot: 2 }),
  });
  const { getByTestId, queryByTestId } = render(
    <PostComposerModal visible petId={9} petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  await waitFor(() => expect(getByTestId("composer-take-video")).toBeTruthy());
  expect(queryByTestId("composer-take-photo")).toBeNull();
  expect(getByTestId("composer-adding-to-today")).toBeTruthy();
  // Still asks "Photo or video?": the photo shows greyed, with why.
  expect(getByTestId("composer-photo-used")).toBeTruthy();
  expect(queryByTestId("composer-video-used")).toBeNull();
});

test("daily carousel: video first → only the photo is offered later", async () => {
  carouselServer({
    eligible: false, lucky: false, video_allowed: true,
    allowance: allowance({ used: 1, videos: 1, remaining: 1, can_post_video: false, next_slot: 2 }),
  });
  const { getByTestId, queryByTestId } = render(
    <PostComposerModal visible petId={9} petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  await waitFor(() => expect(getByTestId("composer-adding-to-today")).toBeTruthy());
  expect(getByTestId("composer-take-photo")).toBeTruthy();
  expect(queryByTestId("composer-take-video")).toBeNull();
  expect(getByTestId("composer-video-used")).toBeTruthy();
});

test("daily carousel: a lucky user sees the banner and both options until 4 items", async () => {
  carouselServer({
    eligible: true, lucky: true, video_allowed: true,
    allowance: allowance({ lucky: true, limit: 4, used: 2, photos: 1, videos: 1, remaining: 2, next_slot: 3 }),
  });
  const { getByTestId, queryByText } = render(
    <PostComposerModal visible petId={9} petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  await waitFor(() => expect(getByTestId("composer-lucky-banner")).toBeTruthy());
  expect(getByTestId("composer-take-photo")).toBeTruthy();
  expect(getByTestId("composer-take-video")).toBeTruthy();
  expect(queryByText("Today only")).toBeNull(); // video is not a lucky-only bonus any more
});

test("daily carousel: a full day offers nothing and says so", async () => {
  carouselServer({
    eligible: false, lucky: false, video_allowed: true,
    allowance: allowance({ used: 2, photos: 1, videos: 1, remaining: 0, can_post_photo: false, can_post_video: false, next_slot: null }),
  });
  const { getByTestId, queryByTestId } = render(
    <PostComposerModal visible petId={9} petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
  );
  await waitFor(() => expect(getByTestId("composer-day-full")).toBeTruthy());
  expect(queryByTestId("composer-take-photo")).toBeNull();
  expect(queryByTestId("composer-take-video")).toBeNull();
  expect(queryByTestId("composer-photo-used")).toBeNull();
  expect(queryByTestId("composer-video-used")).toBeNull();
});

// Remove friction (Tats, 2026-12-10): a choice already made is never asked again.
describe("no second question when the choice is already made", () => {
  const never = () => new Promise(() => {});
  afterEach(() => {
    require("@/utils/queryClient").queryClient.clear();
  });

  it("startWith='photo' opens the camera straight away", async () => {
    global.fetch = jest.fn(never);
    mockRequestCameraPerm.mockResolvedValue({ granted: true });
    mockLaunchCamera.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///p.jpg" }] });
    const { getByTestId } = render(
      <PostComposerModal visible startWith="photo" petId={9} petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
    );
    await waitFor(() => expect(mockLaunchCamera).toHaveBeenCalledTimes(1), { timeout: 2000 });
    await waitFor(() => expect(getByTestId("composer-caption")).toBeTruthy());
  });

  it("cancelling that camera closes the composer (the question was never shown)", async () => {
    global.fetch = jest.fn(never);
    mockRequestCameraPerm.mockResolvedValue({ granted: true });
    mockLaunchCamera.mockResolvedValue({ canceled: true });
    const onClose = jest.fn();
    render(<PostComposerModal visible startWith="photo" petId={9} petName="Rex" onClose={onClose} onPost={jest.fn()} />);
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: 2000 });
  });

  it("startWith='video' opens the recorder straight away", async () => {
    global.fetch = jest.fn(never);
    const { getByTestId } = render(
      <PostComposerModal visible startWith="video" petId={9} petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
    );
    await waitFor(() => expect(getByTestId("stub-recorder-done")).toBeTruthy(), { timeout: 2000 });
    expect(mockLaunchCamera).not.toHaveBeenCalled();
  });

  it("only a video left today → the recorder opens without asking", async () => {
    require("@/utils/queryClient").queryClient.setQueryData(["daily-allowance", 55], {
      lucky: false,
      videoAllowed: true,
      legacy: false,
      allowance: { lucky: false, limit: 2, used: 1, photos: 1, videos: 0, remaining: 1, can_post_photo: false, can_post_video: true, next_slot: 2 },
    });
    global.fetch = jest.fn(never);
    const { getByTestId } = render(
      <PostComposerModal visible petId={55} petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
    );
    await waitFor(() => expect(getByTestId("stub-recorder-done")).toBeTruthy(), { timeout: 2000 });
  });

  it("both still open → it asks, and opens nothing by itself", async () => {
    global.fetch = jest.fn(never);
    const { getByTestId } = render(
      <PostComposerModal visible petId={9} petName="Rex" onClose={jest.fn()} onPost={jest.fn()} />,
    );
    await new Promise((r) => setTimeout(r, 700));
    expect(getByTestId("composer-take-photo")).toBeTruthy();
    expect(getByTestId("composer-take-video")).toBeTruthy();
    expect(mockLaunchCamera).not.toHaveBeenCalled();
  });
});
