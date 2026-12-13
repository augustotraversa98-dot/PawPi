// In-app recorder for daily video moments: tap to start, tap to stop, tap to start again; hold records while held and
// letting go offers continue / discard / post; clips add up to 30 s and come out as ONE video (pause/resume).
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, act, waitFor } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));

const mockCam = {
  recordAsync: jest.fn(),
  toggleRecordingAsync: jest.fn(async () => {}),
  stopRecording: jest.fn(),
  // Like the real expo-camera: getSupportedFeatures lives on the camera instance, NOT on the CameraView class.
  getSupportedFeatures: () => ({ toggleRecordingAsyncAvailable: mockCanPause }),
};
let mockCanPause = true;
let mockFinishRecording;

jest.mock("expo-camera", () => {
  const React = require("react");
  const { View } = require("react-native");
  const CameraView = React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => mockCam);
    React.useEffect(() => {
      props.onCameraReady?.();
    }, []);
    return React.createElement(View, { testID: props.testID });
  });
  return {
    CameraView,
    useCameraPermissions: () => [{ granted: true }, jest.fn(async () => ({ granted: true }))],
    useMicrophonePermissions: () => [{ granted: true }, jest.fn(async () => ({ granted: true }))],
  };
});

import { SegmentedVideoRecorder } from "./SegmentedVideoRecorder";

let clock;
beforeEach(() => {
  jest.useFakeTimers();
  clock = 1_000_000;
  jest.spyOn(Date, "now").mockImplementation(() => clock);
  mockCanPause = true;
  mockCam.recordAsync.mockReset().mockImplementation(
    () =>
      new Promise((resolve) => {
        mockFinishRecording = resolve;
      }),
  );
  mockCam.toggleRecordingAsync.mockClear();
  mockCam.stopRecording.mockReset().mockImplementation(() => mockFinishRecording?.({ uri: "file:///take.mov" }));
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// Move the clock and run the 100 ms timer.
function advance(ms) {
  act(() => {
    clock += ms;
    jest.advanceTimersByTime(ms);
  });
}

async function tap(el, holdMs = 50) {
  await act(async () => {
    fireEvent(el, "pressIn");
  });
  advance(holdMs);
  await act(async () => {
    fireEvent(el, "pressOut");
  });
}

function setup(props = {}) {
  const onDone = jest.fn();
  const onClose = jest.fn();
  const utils = render(<SegmentedVideoRecorder visible onDone={onDone} onClose={onClose} {...props} />);
  return { ...utils, onDone, onClose };
}

test("tap to start, tap to stop, tap to start again: one recording, paused and resumed", async () => {
  const { getByTestId, onDone } = setup();
  const btn = () => getByTestId("video-recorder-button");

  await tap(btn()); // start (hands-free)
  expect(mockCam.recordAsync).toHaveBeenCalledTimes(1);
  expect(mockCam.recordAsync).toHaveBeenCalledWith(expect.objectContaining({ codec: "avc1" }));
  advance(4_000);
  expect(getByTestId("video-recorder-timer").props.children.join("")).toContain("0:04");

  await tap(btn()); // stop → paused, not finished
  expect(mockCam.toggleRecordingAsync).toHaveBeenCalledTimes(1);
  expect(mockCam.stopRecording).not.toHaveBeenCalled();
  expect(getByTestId("video-recorder-post")).toBeTruthy();
  expect(getByTestId("video-recorder-discard")).toBeTruthy();
  expect(getByTestId("video-recorder-continue")).toBeTruthy();

  advance(10_000); // paused time does not count
  await tap(btn()); // start again → resumes the same recording
  expect(mockCam.recordAsync).toHaveBeenCalledTimes(1);
  expect(mockCam.toggleRecordingAsync).toHaveBeenCalledTimes(2);
  advance(3_000);
  await tap(btn());

  await act(async () => {
    fireEvent.press(getByTestId("video-recorder-post"));
  });
  expect(mockCam.stopRecording).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  const { uri, durationMs } = onDone.mock.calls[0][0];
  expect(uri).toBe("file:///take.mov");
  // ~4 s + ~3 s (each tap adds a few ms while the finger is down)
  expect(durationMs).toBeGreaterThanOrEqual(7_000);
  expect(durationMs).toBeLessThan(7_500);
});

test("hold records while held; letting go offers continue, discard and post", async () => {
  const { getByTestId, queryByTestId } = setup();
  await tap(getByTestId("video-recorder-button"), 2_000);
  expect(mockCam.recordAsync).toHaveBeenCalledTimes(1);
  expect(mockCam.toggleRecordingAsync).toHaveBeenCalledTimes(1); // paused on release
  expect(getByTestId("video-recorder-continue")).toBeTruthy();
  expect(getByTestId("video-recorder-discard")).toBeTruthy();
  expect(getByTestId("video-recorder-post")).toBeTruthy();

  // "Continue" starts the next clip hands-free.
  await act(async () => {
    fireEvent.press(getByTestId("video-recorder-continue"));
  });
  expect(mockCam.toggleRecordingAsync).toHaveBeenCalledTimes(2);
  expect(queryByTestId("video-recorder-continue")).toBeNull();
});

test("clips stop at 30 s in total: auto-pause, no more recording, post still possible", async () => {
  const { getByTestId, queryByTestId } = setup();
  await tap(getByTestId("video-recorder-button"));
  advance(20_000);
  await tap(getByTestId("video-recorder-button"));
  await tap(getByTestId("video-recorder-button"));
  for (let i = 0; i < 12; i++) advance(1_000);
  await act(async () => {});
  expect(getByTestId("video-recorder-timer").props.children.join("")).toContain("0:30 / 0:30");
  expect(getByTestId("video-recorder-hint").props.children).toBe("That's 30 seconds! Post it or discard it.");
  expect(queryByTestId("video-recorder-continue")).toBeNull();
  expect(getByTestId("video-recorder-button").props.accessibilityState.disabled).toBe(true);
  expect(getByTestId("video-recorder-post")).toBeTruthy();
});

test("discard asks first, then throws the clips away and starts over", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId, queryByTestId, onDone } = setup();
  await tap(getByTestId("video-recorder-button"), 1_500);
  fireEvent.press(getByTestId("video-recorder-discard"));
  expect(alert).toHaveBeenCalledWith("Discard this video?", expect.any(String), expect.any(Array));
  const destructive = alert.mock.calls[0][2].find((b) => b.style === "destructive");
  await act(async () => {
    await destructive.onPress();
  });
  expect(mockCam.stopRecording).toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
  expect(queryByTestId("video-recorder-post")).toBeNull();
  expect(getByTestId("video-recorder-timer").props.children.join("")).toContain("0:00");
});

test("a device that cannot pause records one take: stopping finishes it", async () => {
  mockCanPause = false;
  const { getByTestId, queryByTestId } = setup();
  await tap(getByTestId("video-recorder-button"));
  expect(mockCam.recordAsync).toHaveBeenCalledWith(expect.objectContaining({ maxDuration: 30 }));
  advance(5_000);
  await tap(getByTestId("video-recorder-button"));
  expect(mockCam.toggleRecordingAsync).not.toHaveBeenCalled();
  expect(mockCam.stopRecording).toHaveBeenCalled();
  expect(queryByTestId("video-recorder-continue")).toBeNull();
  expect(getByTestId("video-recorder-post")).toBeTruthy();
});

test("closing with nothing recorded just closes", async () => {
  const { getByTestId, onClose } = setup();
  fireEvent.press(getByTestId("video-recorder-close"));
  expect(onClose).toHaveBeenCalled();
});

describe("supportsPause", () => {
  const { Platform } = require("react-native");
  const { supportsPause } = require("./SegmentedVideoRecorder");

  test("asks the mounted camera (getSupportedFeatures is an instance method in expo-camera)", () => {
    expect(supportsPause({ getSupportedFeatures: () => ({ toggleRecordingAsyncAvailable: true }) })).toBe(true);
    expect(supportsPause({ getSupportedFeatures: () => ({ toggleRecordingAsyncAvailable: false }) })).toBe(false);
  });

  test("without a camera answer, falls back to the OS: Android and iOS 18+ can pause", () => {
    const saved = {
      OS: Object.getOwnPropertyDescriptor(Platform, "OS"),
      Version: Object.getOwnPropertyDescriptor(Platform, "Version"),
    };
    const set = (key, value) => Object.defineProperty(Platform, key, { value, configurable: true, writable: true });
    try {
      set("OS", "android");
      expect(supportsPause(null)).toBe(true);
      set("OS", "ios");
      set("Version", "18.2");
      expect(supportsPause(null)).toBe(true);
      set("Version", "17.5");
      expect(supportsPause(null)).toBe(false);
    } finally {
      for (const [key, desc] of Object.entries(saved)) {
        if (desc) Object.defineProperty(Platform, key, desc);
        else delete Platform[key];
      }
    }
  });
});
      expect(supportsPause(null)).toBe(true);
      Object.defineProperty(Platform, "Version", { value: "17.5", configurable: true });
      expect(supportsPause(null)).toBe(false);
    } finally {
      Platform.OS = os;
      if (version) Object.defineProperty(Platform, "Version", version);
    }
  });
});
