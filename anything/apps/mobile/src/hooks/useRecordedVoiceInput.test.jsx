// Recorded voice for Quick add: a take stops by itself at the server's limit, is sent once with the pets' names, its
// words land in the box after what was typed, the file is always deleted, and every refusal has its own message.
import { renderHook, act } from "@testing-library/react-native";

const mockRecording = { stopAndUnloadAsync: jest.fn(async () => {}), getURI: jest.fn(() => "file:///take.m4a") };
const mockAudio = {
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setAudioModeAsync: jest.fn(async () => {}),
  Recording: { createAsync: jest.fn(async () => ({ recording: mockRecording })) },
};
jest.mock("expo-av", () => ({ Audio: mockAudio }));
const mockDelete = jest.fn();
jest.mock("expo-file-system", () => ({ File: jest.fn().mockImplementation(() => ({ delete: mockDelete })) }));
const mockTranscribe = jest.fn();
jest.mock("@/utils/smartEntry/api", () => ({
  DEFAULT_MAX_SECONDS: 60,
  transcribeRecording: (...a) => mockTranscribe(...a),
}));

import { useRecordedVoiceInput } from "./useRecordedVoiceInput";

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockAudio.requestPermissionsAsync.mockResolvedValue({ granted: true });
});
afterEach(() => jest.useRealTimers());

test("records, sends the take with the pets' names, appends the words and deletes the file", async () => {
  mockTranscribe.mockResolvedValue({ ok: true, text: "Mango ate twice" });
  const onText = jest.fn();
  const { result } = renderHook(() => useRecordedVoiceInput({ onText, maxSeconds: 30, keyterms: ["Mango"] }));
  expect(result.current.mode).toBe("recorded");
  await act(async () => result.current.start({ base: "Today", language: "en" }));
  expect(result.current.status).toBe("listening");
  expect(result.current.secondsLeft).toBe(30);
  await act(async () => result.current.stop());
  expect(mockTranscribe).toHaveBeenCalledWith({ uri: "file:///take.m4a", language: "en", keyterms: ["Mango"], petId: null });
  expect(onText).toHaveBeenCalledWith("Today Mango ate twice");
  expect(mockDelete).toHaveBeenCalled();
  expect(result.current.status).toBe("idle");
});

test("a take stops by itself just before the limit", async () => {
  mockTranscribe.mockResolvedValue({ ok: true, text: "hi" });
  const onText = jest.fn();
  const { result } = renderHook(() => useRecordedVoiceInput({ onText, maxSeconds: 10 }));
  await act(async () => result.current.start({ language: "es" }));
  await act(async () => {
    jest.advanceTimersByTime(9400);
  });
  expect(mockRecording.stopAndUnloadAsync).not.toHaveBeenCalled();
  await act(async () => {
    jest.advanceTimersByTime(200);
  });
  expect(mockRecording.stopAndUnloadAsync).toHaveBeenCalledTimes(1);
  expect(onText).toHaveBeenCalledWith("hi");
});

test.each([
  ["busy", "busy"],
  ["too_long", "tooLong"],
  ["disabled", "unavailable"],
  ["offline", "network"],
  ["failed", "failed"],
])("a %s answer shows %s and writes nothing", async (reason, problem) => {
  mockTranscribe.mockResolvedValue({ ok: false, reason });
  const onText = jest.fn();
  const { result } = renderHook(() => useRecordedVoiceInput({ onText }));
  await act(async () => result.current.start({ language: "en" }));
  await act(async () => result.current.stop());
  expect(onText).not.toHaveBeenCalled();
  expect(result.current.problem).toBe(problem);
  expect(mockDelete).toHaveBeenCalled();
});

test("no microphone permission: nothing is recorded", async () => {
  mockAudio.requestPermissionsAsync.mockResolvedValue({ granted: false });
  const { result } = renderHook(() => useRecordedVoiceInput({ onText: jest.fn() }));
  await act(async () => result.current.start({ language: "en" }));
  expect(result.current.problem).toBe("permission");
  expect(mockAudio.Recording.createAsync).not.toHaveBeenCalled();
});

test("cancel sends nothing and deletes the file", async () => {
  const { result } = renderHook(() => useRecordedVoiceInput({ onText: jest.fn() }));
  await act(async () => result.current.start({ language: "en" }));
  await act(async () => result.current.cancel());
  expect(mockTranscribe).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalled();
  expect(result.current.status).toBe("idle");
});
