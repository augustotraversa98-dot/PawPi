// session_create is the first message after the socket opens; session_ready resolves connect(); audio_output,
// audio_output_clear, turn_started and turn_ended are routed to their own callback, and a fatal error closes the socket.
import { createAgentSocket } from "./cartesiaAgentSocket";

class FakeSocket {
  constructor(url) {
    this.url = url;
    this.sent = [];
    FakeSocket.last = this;
  }
  send(d) {
    this.sent.push(d);
  }
  close() {
    this.closed = true;
    this.onclose?.();
  }
  open() {
    this.onopen?.();
  }
  server(m) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

async function opened(extra = {}) {
  const s = createAgentSocket({ url: "wss://x", token: "tok", inputFormat: "pcm_16000", WebSocketImpl: FakeSocket, ...extra });
  const p = s.connect();
  FakeSocket.last.open();
  FakeSocket.last.server({ type: "session_ready", call_id: "call_1" });
  await p;
  return s;
}

test("appends the token as access_token, and session_create is the first message sent", async () => {
  await opened();
  expect(FakeSocket.last.url).toBe("wss://x?access_token=tok");
  expect(JSON.parse(FakeSocket.last.sent[0])).toEqual({
    type: "session_create",
    audio: { input_format: "pcm_16000", output_delivery: "speaking_pace", continuous_input: true },
  });
});

test("a url that already has a query string gets the token with &", async () => {
  const s = createAgentSocket({ url: "wss://x?region=us", token: "tok", inputFormat: "pcm_16000", WebSocketImpl: FakeSocket });
  const p = s.connect();
  FakeSocket.last.open();
  FakeSocket.last.server({ type: "session_ready" });
  await p;
  expect(FakeSocket.last.url).toBe("wss://x?region=us&access_token=tok");
});

test("routes audio_output, audio_output_clear, turn_started and turn_ended to their own callback", async () => {
  const onAudio = jest.fn();
  const onAudioClear = jest.fn();
  const onTurnStarted = jest.fn();
  const onTurnEnded = jest.fn();
  const s = await opened({ onAudio, onAudioClear, onTurnStarted, onTurnEnded });
  FakeSocket.last.server({ type: "audio_output", audio: "QUJD" });
  FakeSocket.last.server({ type: "audio_output_clear" });
  FakeSocket.last.server({ type: "turn_started", turn: 1, role: "user" });
  FakeSocket.last.server({ type: "turn_ended", turn: 1, role: "user", text: "Hola" });
  expect(onAudio).toHaveBeenCalledWith("QUJD");
  expect(onAudioClear).toHaveBeenCalledTimes(1);
  expect(onTurnStarted).toHaveBeenCalledWith(expect.objectContaining({ role: "user" }));
  expect(onTurnEnded).toHaveBeenCalledWith(expect.objectContaining({ text: "Hola" }));
  expect(s.isOpen()).toBe(true);
});

test("sendAudio sends audio_input only once ready, dropped quietly before that or after close", async () => {
  const s = createAgentSocket({ url: "wss://x", token: "tok", inputFormat: "pcm_16000", WebSocketImpl: FakeSocket });
  expect(s.sendAudio("QUJD")).toBe(false);
  const p = s.connect();
  FakeSocket.last.open();
  FakeSocket.last.server({ type: "session_ready" });
  await p;
  expect(s.sendAudio("QUJD")).toBe(true);
  expect(JSON.parse(FakeSocket.last.sent.at(-1))).toEqual({ type: "audio_input", audio: "QUJD" });
  s.abort();
  expect(s.sendAudio("QUJD")).toBe(false);
});

test("a fatal error closes the socket; a non-fatal one does not", async () => {
  const onClose = jest.fn();
  const s = await opened({ onClose });
  FakeSocket.last.server({ type: "error", code: "invalid_event", message: "oops", fatal: false });
  expect(s.isOpen()).toBe(true);
  FakeSocket.last.server({ type: "error", code: "agent_failed", message: "boom", fatal: true });
  expect(s.isOpen()).toBe(false);
  // Our own abort() does not fire onClose; only a drop the server initiates does.
  expect(onClose).not.toHaveBeenCalled();
});

test("connect rejects on timeout or an early close; audio is only sent once ready", async () => {
  const s = createAgentSocket({ url: "wss://x", token: "tok", inputFormat: "pcm_16000", WebSocketImpl: FakeSocket });
  const p = s.connect();
  jest.advanceTimersByTime(8100);
  await expect(p).rejects.toThrow();

  const s2 = createAgentSocket({ url: "wss://x", token: "tok", inputFormat: "pcm_16000", WebSocketImpl: FakeSocket });
  const p2 = s2.connect();
  FakeSocket.last.onclose();
  await expect(p2).rejects.toThrow();
});

test("a dropped line after session_ready calls onClose; our own abort does not", async () => {
  const onClose = jest.fn();
  const s = await opened({ onClose });
  FakeSocket.last.onclose();
  expect(onClose).toHaveBeenCalledTimes(1);
  const s2 = await opened({ onClose });
  s2.abort();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(s.isOpen()).toBe(false);
});
