import { createLiveLine, wordsSince } from "./liveConversation";

jest.mock("@/utils/smartEntry/api", () => ({ requestLiveSession: jest.fn(), reportLiveUsage: jest.fn() }));

function fakeSession() {
  const s = {
    said: "",
    sent: [],
    open: true,
    handlers: null,
    connect: jest.fn(async () => {}),
    sendAudio: jest.fn((bytes) => s.sent.push(bytes)),
    finish: jest.fn(async () => ({ text: s.said, seconds: 42 })),
    abort: jest.fn(),
    text: () => s.said,
    isOpen: () => s.open,
    // AssemblyAI: words of the session so far, and maybe "they finished".
    hear(text, end = false) {
      s.said = text;
      s.handlers.onText?.(text);
      if (end) s.handlers.onTurnEnd?.();
    },
  };
  return s;
}

function fakeAudio() {
  const recorders = [];
  class AudioRecorder {
    constructor() {
      this.start = jest.fn(async () => ({ status: "success" }));
      this.stop = jest.fn(async () => {});
      this.clearOnAudioReady = jest.fn();
      recorders.push(this);
    }
    onAudioReady(_opts, cb) {
      this.cb = cb;
      return { status: "success" };
    }
  }
  return { AudioRecorder, AudioManager: { setSystemOptions: jest.fn(), setAudioSessionActivity: jest.fn(async () => {}) }, recorders };
}

function setup(over = {}) {
  const session = fakeSession();
  const audio = fakeAudio();
  const events = { words: [], ends: [], drops: 0 };
  const report = jest.fn();
  const request = jest.fn(async () => ({ ok: true, url: "wss://x", maxSeconds: 60 }));
  const line = createLiveLine({
    language: "es",
    keyterms: ["Mango"],
    petId: 7,
    onWords: (w) => events.words.push(w),
    onTurnEnd: (w) => events.ends.push(w),
    onDrop: () => {
      events.drops += 1;
    },
    request,
    report,
    loadAudio: () => audio,
    createSession: (handlers) => {
      session.handlers = handlers;
      return session;
    },
    ...over,
  });
  return { line, session, audio, events, report, request };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test("wordsSince: only this turn's words", () => {
  expect(wordsSince("", "hola")).toBe("hola");
  expect(wordsSince("Quiero anotar la vacuna.", "Quiero anotar la vacuna. Ayer")).toBe("Ayer");
  expect(wordsSince("abc", "xyz")).toBe("xyz");
});

test("one line for the whole conversation: asked once as a conversation, each turn reports only its own words", async () => {
  const { line, session, audio, events, request } = setup();
  expect(await line.open()).toBe(true);
  expect(request).toHaveBeenCalledWith({ language: "es", keyterms: ["Mango"], petId: 7, conversation: true });

  expect(await line.listen()).toBe(true);
  audio.recorders[0].cb({ buffer: { getChannelData: () => new Float32Array(1600) } });
  expect(session.sent.at(-1).byteLength).toBe(3200);
  session.hear("Quiero anotar la vacuna.", true);
  expect(events.ends).toEqual(["Quiero anotar la vacuna."]);
  expect(await line.hold()).toBe("Quiero anotar la vacuna.");
  expect(audio.recorders[0].stop).toHaveBeenCalled();

  // While held (PawPi speaks) the line gets silence, not the room, and stays open: the next turn needs no new line.
  const before = session.sent.length;
  jest.advanceTimersByTime(300);
  expect(session.sent.length).toBe(before + 3);
  expect(session.sent.at(-1).byteLength).toBe(3200);

  expect(await line.listen()).toBe(true);
  session.hear("Quiero anotar la vacuna. Ayer a la tarde", false);
  expect(events.words.at(-1)).toBe("Ayer a la tarde");
  expect(request).toHaveBeenCalledTimes(1);
});

test("close ends the line and reports its length; nothing is heard after", async () => {
  const { line, session, events, report } = setup();
  await line.open();
  await line.listen();
  await line.close();
  expect(session.finish).toHaveBeenCalled();
  expect(report).toHaveBeenCalledWith({ seconds: 42, ok: true });
  session.hear("algo", true);
  expect(events.ends).toEqual([]);
  expect(line.isOpen()).toBe(false);
});

test("no audio module, or the server says no: open() is false (the caller uses one take per turn)", async () => {
  expect(await setup({ loadAudio: () => null }).line.open()).toBe(false);
  expect(await setup({ request: jest.fn(async () => ({ ok: false, reason: "busy" })) }).line.open()).toBe(false);
});

test("the line dropping is reported once", async () => {
  const { line, session, events } = setup();
  await line.open();
  await line.listen();
  session.open = false;
  session.handlers.onClose();
  expect(events.drops).toBe(1);
  expect(line.isOpen()).toBe(false);
});

// Build 50 (Tats): the 2nd answer was never heard. PawPi's voice had moved the iOS session to Playback; each turn now
// turns the session off and on, so the audio module sets its recording category again before the microphone starts.
test("every listen re-activates the audio session before the microphone starts", async () => {
  const { line, audio } = setup();
  await line.open();
  const calls = audio.AudioManager.setAudioSessionActivity.mock.calls;
  await line.listen();
  await line.hold();
  await line.listen();
  expect(calls.map((c) => c[0])).toEqual([false, true, false, true]);
  // A refused deactivation still listens.
  audio.AudioManager.setAudioSessionActivity.mockImplementationOnce(async () => {
    throw new Error("I/O running");
  });
  await line.hold();
  expect(await line.listen()).toBe(true);
});
