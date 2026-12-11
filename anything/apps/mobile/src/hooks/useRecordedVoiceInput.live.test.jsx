// Live voice: with the live audio module and the server's go-ahead, the take is streamed to AssemblyAI and the words land in
// the box while the person talks; it stops by itself after a pause; any failure before it starts records a file instead;
// cancel takes the live words back out; every live take is reported to the credit meter.
import { renderHook, act } from "@testing-library/react-native";

const mockRecording = { stopAndUnloadAsync: jest.fn(async () => {}), getURI: jest.fn(() => "file:///take.m4a") };
const mockAudio = {
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  setAudioModeAsync: jest.fn(async () => {}),
  Recording: { createAsync: jest.fn(async () => ({ recording: mockRecording })) },
};
jest.mock("expo-av", () => ({ Audio: mockAudio }));
jest.mock("expo-file-system", () => ({ File: jest.fn().mockImplementation(() => ({ delete: jest.fn() })) }));

const mockTranscribe = jest.fn();
const mockRequestLive = jest.fn();
const mockReport = jest.fn();
jest.mock("@/utils/smartEntry/api", () => ({
  DEFAULT_MAX_SECONDS: 60,
  transcribeRecording: (...a) => mockTranscribe(...a),
  requestLiveSession: (...a) => mockRequestLive(...a),
  reportLiveUsage: (...a) => mockReport(...a),
}));

// The native recorder: the test pushes audio through the callback it registered.
let mockOnAudio = null;
const mockRecorder = {
  onAudioReady: jest.fn((_opts, cb) => {
    mockOnAudio = cb;
    return { status: "success" };
  }),
  clearOnAudioReady: jest.fn(),
  start: jest.fn(async () => ({ status: "success" })),
  stop: jest.fn(async () => ({ status: "success" })),
};
const mockLiveAudio = {
  AudioRecorder: jest.fn().mockImplementation(() => mockRecorder),
  AudioManager: { setSystemOptions: jest.fn(), setAudioSessionActivity: jest.fn(async () => {}) },
};
let mockHasModule = true;
jest.mock("@/utils/smartEntry/liveAudio", () => {
  const actual = jest.requireActual("@/utils/smartEntry/liveAudio");
  return { ...actual, loadLiveAudio: () => (mockHasModule ? mockLiveAudio : null) };
});

import { useRecordedVoiceInput } from "./useRecordedVoiceInput";

// A WebSocket the test drives by hand.
let sockets = [];
class FakeSocket {
  constructor(url) {
    this.url = url;
    this.sent = [];
    sockets.push(this);
    if (FakeSocket.autoBegin) Promise.resolve().then(() => this.server({ type: "Begin", id: "s", expires_at: 0 }));
  }
  send(data) {
    this.sent.push(data);
    if (typeof data === "string" && JSON.parse(data).type === "Terminate") {
      Promise.resolve().then(() => {
        this.onmessage?.({ data: JSON.stringify({ type: "Termination", session_duration_seconds: 7, audio_duration_seconds: 6 }) });
        this.onclose?.();
      });
    }
  }
  close() {
    this.closed = true;
    this.onclose?.();
  }
  server(msg) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

const URL_ = "wss://streaming.eu.assemblyai.com/v3/ws?token=t";
const sock = () => sockets[sockets.length - 1];

const flush = async (n = 20) => {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
};

async function startLive(result, { base = "" } = {}) {
  await act(async () => result.current.start({ base, language: "es" }));
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  sockets = [];
  mockHasModule = true;
  mockOnAudio = null;
  FakeSocket.autoBegin = true;
  global.WebSocket = FakeSocket;
  mockRequestLive.mockResolvedValue({ ok: true, url: URL_, maxSeconds: 60 });
  mockRecorder.start.mockResolvedValue({ status: "success" });
});
afterEach(() => jest.useRealTimers());

test("streams the take: audio goes out as PCM, words land live after what was typed, and the final text stays", async () => {
  const onText = jest.fn();
  const { result } = renderHook(() => useRecordedVoiceInput({ onText, maxSeconds: 30, keyterms: ["Mango"], live: true }));
  await startLive(result, { base: "Hoy" });

  expect(mockRequestLive).toHaveBeenCalledWith({ language: "es", keyterms: ["Mango"], petId: null });
  expect(sock().url).toBe(URL_);
  expect(result.current.status).toBe("listening");
  expect(mockAudio.Recording.createAsync).not.toHaveBeenCalled();
  expect(mockRecorder.onAudioReady.mock.calls[0][0]).toEqual({ sampleRate: 16000, bufferLength: 1600, channelCount: 1 });

  // 100 ms of audio → 3,200 bytes of 16-bit PCM on the socket.
  act(() => mockOnAudio({ buffer: { getChannelData: () => new Float32Array(1600) } }));
  expect(sock().sent[0].byteLength).toBe(3200);

  act(() => sock().server({ type: "Turn", turn_order: 0, end_of_turn: false, transcript: "", words: [{ text: "Mango" }, { text: "tomó" }] }));
  expect(onText).toHaveBeenLastCalledWith("Hoy Mango tomó");
  act(() => sock().server({ type: "Turn", turn_order: 0, end_of_turn: true, transcript: "Mango tomó Apoquel 16 mg." }));
  expect(onText).toHaveBeenLastCalledWith("Hoy Mango tomó Apoquel 16 mg.");

  await act(async () => result.current.stop());
  expect(sock().sent.some((d) => typeof d === "string" && JSON.parse(d).type === "Terminate")).toBe(true);
  expect(mockRecorder.stop).toHaveBeenCalled();
  expect(onText).toHaveBeenLastCalledWith("Hoy Mango tomó Apoquel 16 mg.");
  expect(mockReport).toHaveBeenCalledWith({ seconds: 7, ok: true });
  expect(mockTranscribe).not.toHaveBeenCalled();
  expect(result.current.status).toBe("idle");
});

test("stops by itself after a pause at the end of a thought, but not while they keep talking", async () => {
  const onText = jest.fn();
  const { result } = renderHook(() => useRecordedVoiceInput({ onText, live: true }));
  await startLive(result);
  act(() => sock().server({ type: "Turn", turn_order: 0, end_of_turn: true, transcript: "Mango comió." }));
  act(() => jest.advanceTimersByTime(3000));
  act(() => sock().server({ type: "Turn", turn_order: 1, end_of_turn: false, words: [{ text: "Y" }] }));
  act(() => jest.advanceTimersByTime(3000));
  expect(result.current.status).toBe("listening");
  act(() => sock().server({ type: "Turn", turn_order: 1, end_of_turn: true, transcript: "Y paseó." }));
  await act(async () => {
    jest.advanceTimersByTime(4100);
  });
  await act(async () => {
    jest.advanceTimersByTime(50);
  });
  expect(onText).toHaveBeenLastCalledWith("Mango comió. Y paseó.");
  expect(result.current.status).toBe("idle");
});

test("nothing said at all: gives up quietly", async () => {
  const onText = jest.fn();
  const { result } = renderHook(() => useRecordedVoiceInput({ onText, live: true }));
  await startLive(result);
  await act(async () => {
    jest.advanceTimersByTime(8100);
  });
  await act(async () => {
    jest.advanceTimersByTime(50);
  });
  expect(result.current.status).toBe("idle");
  expect(onText).not.toHaveBeenCalled();
  expect(result.current.problem).toBe(null);
});

test.each([
  ["the build has no live audio module", () => (mockHasModule = false)],
  ["the server says no", () => mockRequestLive.mockResolvedValue({ ok: false, reason: "disabled" })],
  ["the socket never says Begin", () => {}],
  ["the microphone refuses to start", () => mockRecorder.start.mockResolvedValue({ status: "error", message: "x" })],
])("falls back to a recorded take when %s", async (_why, arrange) => {
  arrange();
  mockTranscribe.mockResolvedValue({ ok: true, text: "Mango comió" });
  const onText = jest.fn();
  const { result } = renderHook(() => useRecordedVoiceInput({ onText, live: true }));
  const noBegin = _why.includes("Begin");
  if (noBegin) FakeSocket.autoBegin = false;
  await act(async () => {
    const started = result.current.start({ language: "es" });
    if (noBegin) {
      await flush();
      jest.advanceTimersByTime(5100);
    }
    await started;
  });
  expect(mockAudio.Recording.createAsync).toHaveBeenCalledTimes(1);
  expect(result.current.status).toBe("listening");
  await act(async () => result.current.stop());
  expect(onText).toHaveBeenCalledWith("Mango comió");
});

test("a limit from the server is shown as busy, without recording (the recording would hit it too)", async () => {
  mockRequestLive.mockResolvedValue({ ok: false, reason: "busy" });
  const { result } = renderHook(() => useRecordedVoiceInput({ onText: jest.fn(), live: true }));
  await act(async () => result.current.start({ language: "es" }));
  expect(result.current.problem).toBe("busy");
  expect(mockAudio.Recording.createAsync).not.toHaveBeenCalled();
});

test("cancel takes the live words back out and closes everything", async () => {
  const onText = jest.fn();
  const { result } = renderHook(() => useRecordedVoiceInput({ onText, live: true }));
  await startLive(result, { base: "Hoy" });
  act(() => sock().server({ type: "Turn", turn_order: 0, end_of_turn: false, words: [{ text: "Mango" }] }));
  expect(onText).toHaveBeenLastCalledWith("Hoy Mango");
  await act(async () => result.current.cancel());
  expect(onText).toHaveBeenLastCalledWith("Hoy");
  expect(sock().closed).toBe(true);
  expect(mockRecorder.stop).toHaveBeenCalled();
  expect(mockReport).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
  expect(result.current.status).toBe("idle");
});

test("without live (older server), nothing live is tried", async () => {
  mockTranscribe.mockResolvedValue({ ok: true, text: "hola" });
  const { result } = renderHook(() => useRecordedVoiceInput({ onText: jest.fn() }));
  await act(async () => result.current.start({ language: "es" }));
  expect(mockRequestLive).not.toHaveBeenCalled();
  expect(mockAudio.Recording.createAsync).toHaveBeenCalled();
});
