// The live socket: Begin opens it, Turn messages build the text in turn order, Terminate closes it with AssemblyAI's own
// length, and a socket that never opens rejects so the caller can record instead.
import { createLiveSession } from "./liveSession";
import { floatToPcm16, loadLiveAudio } from "./liveAudio";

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
  server(m) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

async function opened(extra = {}) {
  const s = createLiveSession({ url: "wss://x", WebSocketImpl: FakeSocket, ...extra });
  const p = s.connect();
  FakeSocket.last.server({ type: "Begin", id: "1", expires_at: 0 });
  await p;
  return s;
}

test("builds the text from turns in order, live words first, then the formatted turn", async () => {
  const onText = jest.fn();
  const onTurnEnd = jest.fn();
  const s = await opened({ onText, onTurnEnd });
  FakeSocket.last.server({ type: "Turn", turn_order: 1, end_of_turn: false, words: [{ text: "paseó" }] });
  FakeSocket.last.server({ type: "Turn", turn_order: 0, end_of_turn: true, transcript: "Mango comió." });
  expect(onText).toHaveBeenLastCalledWith("Mango comió. paseó");
  expect(onTurnEnd).toHaveBeenCalledTimes(1);
  expect(s.text()).toBe("Mango comió. paseó");
});

test("finish sends Terminate and resolves with the session length", async () => {
  const s = await opened();
  FakeSocket.last.server({ type: "Turn", turn_order: 0, end_of_turn: true, transcript: "Hola." });
  const done = s.finish();
  expect(JSON.parse(FakeSocket.last.sent.at(-1))).toEqual({ type: "Terminate" });
  FakeSocket.last.server({ type: "Termination", session_duration_seconds: 4, audio_duration_seconds: 3 });
  await expect(done).resolves.toEqual({ text: "Hola.", seconds: 4 });
});

test("finish still resolves if AssemblyAI never answers", async () => {
  const s = await opened();
  const done = s.finish();
  jest.advanceTimersByTime(4100);
  await expect(done).resolves.toEqual({ text: "", seconds: null });
});

test("connect rejects on timeout or an early close; audio is only sent once open", async () => {
  const s = createLiveSession({ url: "wss://x", WebSocketImpl: FakeSocket });
  expect(s.sendAudio(new ArrayBuffer(2))).toBe(false);
  const p = s.connect();
  jest.advanceTimersByTime(5100);
  await expect(p).rejects.toThrow();

  const s2 = createLiveSession({ url: "wss://x", WebSocketImpl: FakeSocket });
  const p2 = s2.connect();
  FakeSocket.last.onclose();
  await expect(p2).rejects.toThrow();
});

test("a dropped line after Begin calls onClose; our own close does not", async () => {
  const onClose = jest.fn();
  const s = await opened({ onClose });
  FakeSocket.last.onclose();
  expect(onClose).toHaveBeenCalledTimes(1);
  const s2 = await opened({ onClose });
  s2.abort();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(s.isOpen()).toBe(false);
});

test("floatToPcm16: clamps and writes little-endian 16-bit samples", () => {
  const view = new DataView(floatToPcm16(new Float32Array([0, 1, -1, 2])));
  expect(view.byteLength).toBe(8);
  expect(view.getInt16(0, true)).toBe(0);
  expect(view.getInt16(2, true)).toBe(32767);
  expect(view.getInt16(4, true)).toBe(-32768);
  expect(view.getInt16(6, true)).toBe(32767);
});

test("loadLiveAudio: null when the build has no native audio module", () => {
  expect(loadLiveAudio()).toBe(null);
});
