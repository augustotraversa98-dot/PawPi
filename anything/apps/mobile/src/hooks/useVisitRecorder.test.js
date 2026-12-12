// Recording a whole vet visit: the words of every session are kept, a dropped line reconnects by itself, the app
// leaving the screen pauses (words kept), and a build without the live module says "update" instead of failing.

import { renderHook, act } from "@testing-library/react-native";
import { useVisitRecorder, MAX_RECONNECTS } from "./useVisitRecorder";

jest.mock("@/hooks/useVisitSummaries", () => ({ requestVisitSession: jest.fn() }));

function fakeAudio() {
  const recorders = [];
  class AudioRecorder {
    constructor() {
      this.callback = null;
      recorders.push(this);
    }
    onAudioReady(_opts, cb) {
      this.callback = cb;
      return { status: "success" };
    }
    async start() {
      return { status: "success" };
    }
    async stop() {}
    clearOnAudioReady() {}
  }
  return { AudioRecorder, AudioManager: { setAudioSessionActivity: jest.fn(async () => {}) }, recorders };
}

function fakeSessions() {
  const sessions = [];
  const create = (opts) => {
    const s = {
      opts,
      said: "",
      connect: jest.fn(async () => {}),
      sendAudio: jest.fn(() => true),
      finish: jest.fn(async () => ({ text: s.said, seconds: 10 })),
      abort: jest.fn(),
      say(text) {
        s.said = text;
        opts.onText(text);
      },
    };
    sessions.push(s);
    return s;
  };
  return { sessions, create };
}

function setup(over = {}) {
  const audio = fakeAudio();
  const { sessions, create } = fakeSessions();
  const deps = {
    loadLiveAudio: () => audio,
    micAllowed: async () => true,
    requestVisitSession: jest.fn(async () => ({ ok: true, url: "wss://x" })),
    createLiveSession: create,
    ...over,
  };
  const hook = renderHook(() => useVisitRecorder({ providerId: 3, deps }));
  return { hook, deps, sessions, audio };
}

test("records, keeps the words across a dropped line, and hands everything back on finish", async () => {
  const { hook, sessions, deps } = setup();
  await act(async () => {
    expect(await hook.result.current.start({ language: "es", keyterms: ["Luna"] })).toBe(true);
  });
  expect(hook.result.current.status).toBe("recording");
  expect(deps.requestVisitSession).toHaveBeenCalledWith(3, { language: "es", keyterms: ["Luna"] });

  act(() => sessions[0].say("Luna tose hace tres días"));
  expect(hook.result.current.text).toBe("Luna tose hace tres días");

  // The line drops: a second session opens by itself, and the first one's words stay.
  await act(async () => {
    sessions[0].opts.onClose();
  });
  expect(sessions).toHaveLength(2);
  act(() => sessions[1].say("le doy un jarabe"));
  expect(hook.result.current.text).toBe("Luna tose hace tres días le doy un jarabe");

  let out;
  await act(async () => {
    out = await hook.result.current.finish();
  });
  expect(out.text).toBe("Luna tose hace tres días le doy un jarabe");
  expect(hook.result.current.status).toBe("idle");
});

test("the microphone feeds whichever session is open", async () => {
  const { hook, sessions, audio } = setup();
  await act(async () => {
    await hook.result.current.start();
  });
  audio.recorders[0].callback({ buffer: { getChannelData: () => new Float32Array([0, 0.5]) } });
  expect(sessions[0].sendAudio).toHaveBeenCalledTimes(1);
});

test("pause keeps the words; resume opens a new session", async () => {
  const { hook, sessions } = setup();
  await act(async () => {
    await hook.result.current.start();
  });
  act(() => sessions[0].say("primera parte"));
  await act(async () => {
    await hook.result.current.pause();
  });
  expect(hook.result.current.status).toBe("paused");
  await act(async () => {
    await hook.result.current.resume();
  });
  expect(hook.result.current.status).toBe("recording");
  act(() => sessions[1].say("segunda parte"));
  expect(hook.result.current.text).toBe("primera parte segunda parte");
});

test("gives up reconnecting after MAX_RECONNECTS and pauses with the words kept", async () => {
  const { hook, sessions, deps } = setup();
  await act(async () => {
    await hook.result.current.start();
  });
  act(() => sessions[0].say("hola"));
  deps.requestVisitSession.mockResolvedValue({ ok: false, reason: "offline" });
  await act(async () => {
    sessions[0].opts.onClose();
  });
  expect(hook.result.current.status).toBe("paused");
  expect(hook.result.current.problem).toBe("dropped");
  expect(hook.result.current.text).toBe("hola");
  expect(MAX_RECONNECTS).toBeGreaterThan(0);
});

test("no live module → 'update'; no microphone → 'permission'; server says busy → 'busy'", async () => {
  let s = setup({ loadLiveAudio: () => null });
  await act(async () => {
    expect(await s.hook.result.current.start()).toBe(false);
  });
  expect(s.hook.result.current.problem).toBe("update");

  s = setup({ micAllowed: async () => false });
  await act(async () => {
    await s.hook.result.current.start();
  });
  expect(s.hook.result.current.problem).toBe("permission");

  s = setup({ requestVisitSession: jest.fn(async () => ({ ok: false, reason: "busy" })) });
  await act(async () => {
    await s.hook.result.current.start();
  });
  expect(s.hook.result.current.problem).toBe("busy");
  expect(s.hook.result.current.status).toBe("idle");
});

test("cancel throws the recording away", async () => {
  const { hook, sessions } = setup();
  await act(async () => {
    await hook.result.current.start();
  });
  act(() => sessions[0].say("algo"));
  act(() => hook.result.current.cancel());
  expect(sessions[0].abort).toHaveBeenCalled();
  expect(hook.result.current.text).toBe("");
  expect(hook.result.current.status).toBe("idle");
});
