import { createAgentCall, pcm16ToBase64 } from "./voiceAgentCall";

function fakeSocket() {
  const s = {
    sent: [],
    handlers: null,
    connect: jest.fn(async () => {}),
    sendAudio: jest.fn((b64) => {
      s.sent.push(b64);
      return true;
    }),
    abort: jest.fn(),
    isOpen: () => s.open,
    open: true,
  };
  return s;
}

function fakeAudio({ recorderFails = false } = {}) {
  const recorders = [];
  const queues = [];
  class AudioRecorder {
    constructor(opts) {
      this.opts = opts;
      this.start = jest.fn(async () => (recorderFails ? { status: "error" } : { status: "success" }));
      this.stop = jest.fn(async () => {});
      recorders.push(this);
    }
    onAudioReady(_opts, cb) {
      this.cb = cb;
      return { status: "success" };
    }
  }
  class Queue {
    constructor() {
      this.buffers = [];
      this.started = false;
      this.connect = jest.fn();
      this.start = jest.fn(() => {
        this.started = true;
      });
      this.enqueueBuffer = jest.fn((b) => this.buffers.push(b));
      this.clearBuffers = jest.fn(() => {
        this.buffers = [];
      });
      queues.push(this);
    }
  }
  class AudioContext {
    constructor(opts) {
      this.opts = opts;
      this.destination = {};
      this.decodePCMInBase64 = jest.fn(async (b64) => ({ decodedFrom: b64 }));
    }
    createBufferQueueSource() {
      return new Queue();
    }
  }
  return {
    AudioContext,
    AudioRecorder,
    AudioManager: { setSystemOptions: jest.fn(), setAudioSessionActivity: jest.fn(async () => {}) },
    recorders,
    queues,
  };
}

function setup(over = {}) {
  const socket = fakeSocket();
  const audio = fakeAudio();
  const events = { lines: [], phases: [], drops: 0 };
  const endCall = jest.fn();
  const request = jest.fn(async () => ({ ok: true, url: "wss://x", token: "tok", callId: "call_1" }));
  const call = createAgentCall({
    language: "es",
    petId: 7,
    onLine: (who, text) => events.lines.push([who, text]),
    onPhase: (phase) => events.phases.push(phase),
    onDrop: () => {
      events.drops += 1;
    },
    request,
    endCall,
    loadAudio: () => audio,
    createSocket: (handlers) => {
      socket.handlers = handlers;
      return socket;
    },
    ...over,
  });
  return { call, socket, audio, events, endCall, request };
}

test("pcm16ToBase64: round-trips through atob", () => {
  const bytes = new Int16Array([0, 256, -1]).buffer;
  expect(atob(pcm16ToBase64(bytes))).toHaveLength(6);
});

test("open asks the server, connects, and streams the microphone as base64 PCM", async () => {
  const { call, socket, audio, request } = setup();
  expect(await call.open()).toBe(true);
  expect(request).toHaveBeenCalledWith({ petId: 7, locale: "es" });
  expect(socket.connect).toHaveBeenCalled();
  audio.recorders[0].cb({ buffer: { getChannelData: () => new Float32Array(1600) } });
  expect(socket.sendAudio).toHaveBeenCalledTimes(1);
  expect(typeof socket.sendAudio.mock.calls[0][0]).toBe("string");
  expect(call.isOpen()).toBe(true);
});

test("no audio module, or the server refusing: open() is false", async () => {
  expect(await setup({ loadAudio: () => null }).call.open()).toBe(false);
  expect(await setup({ request: jest.fn(async () => ({ ok: false, reason: "busy" })) }).call.open()).toBe(false);
});

test("turn_ended builds the transcript, mapping assistant/user to pawpi/you", async () => {
  const { call, socket, events } = setup();
  await call.open();
  socket.handlers.onTurnEnded({ role: "assistant", text: "Hola Pedro" });
  socket.handlers.onTurnEnded({ role: "user", text: "Le di la antirrábica" });
  socket.handlers.onTurnEnded({ role: "user", text: "   " }); // nothing said: dropped
  expect(events.lines).toEqual([
    ["pawpi", "Hola Pedro"],
    ["you", "Le di la antirrábica"],
  ]);
});

test("turn_started reports the phase so the existing ring animation needs no change", async () => {
  const { call, socket, events } = setup();
  await call.open();
  socket.handlers.onTurnStarted({ role: "assistant" });
  socket.handlers.onTurnStarted({ role: "user" });
  expect(events.phases).toEqual(["speaking", "listening"]);
});

test("audio_output decodes and enqueues to the playback queue, starting it once", async () => {
  const { call, socket, audio } = setup();
  await call.open();
  await socket.handlers.onAudio("QUJD");
  await socket.handlers.onAudio("REVG");
  const queue = audio.queues[0];
  expect(queue.buffers).toEqual([{ decodedFrom: "QUJD" }, { decodedFrom: "REVG" }]);
  expect(queue.start).toHaveBeenCalledTimes(1);
});

test("audio_output_clear (barge-in) clears whatever is queued", async () => {
  const { call, socket, audio } = setup();
  await call.open();
  await socket.handlers.onAudio("QUJD");
  socket.handlers.onAudioClear();
  expect(audio.queues[0].clearBuffers).toHaveBeenCalled();
});

test("close stops the microphone and playback, closes the socket, and purges the call", async () => {
  const { call, socket, audio, endCall } = setup();
  await call.open();
  await call.close();
  expect(audio.recorders[0].stop).toHaveBeenCalled();
  expect(audio.queues[0].clearBuffers).toHaveBeenCalled();
  expect(socket.abort).toHaveBeenCalled();
  expect(endCall).toHaveBeenCalledWith("call_1");
  expect(call.isOpen()).toBe(false);
  // Nothing more is heard once closed.
  socket.handlers.onTurnEnded({ role: "user", text: "too late" });
});

test("the call dropping on its own reports it once, and purges the call", async () => {
  const { call, socket, events, endCall } = setup();
  await call.open();
  socket.open = false;
  await socket.handlers.onClose();
  expect(events.drops).toBe(1);
  expect(call.isOpen()).toBe(false);
  expect(endCall).toHaveBeenCalledWith("call_1");
});

test("a refused recorder closes the call it just opened, and still purges it", async () => {
  const audio = fakeAudio({ recorderFails: true });
  const { call, socket, endCall } = setup({ loadAudio: () => audio });
  expect(await call.open()).toBe(false);
  expect(socket.abort).toHaveBeenCalled();
  expect(endCall).toHaveBeenCalledWith("call_1");
  expect(call.isOpen()).toBe(false);
});
