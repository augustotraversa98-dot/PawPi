// One live take on AssemblyAI's Realtime socket (v3): open, stream PCM, read the words back, close.
// https://www.assemblyai.com/docs/streaming/api-spec/streaming-websocket.md (read 2026-12-11)
//
//   server → Begin                       the session is open
//   server → Turn { turn_order, transcript, end_of_turn, words: [{ text, word_is_final }] }
//            every few hundred ms while someone talks; end_of_turn = they finished a sentence or thought
//   client → binary PCM, then { "type": "Terminate" }
//   server → Termination { audio_duration_seconds, session_duration_seconds }, then it closes
//
// The address (token, model, Veterinary Mode, region) comes from PawPi's server; nothing here chooses any of it.
// Nothing here logs a word of what is said. Pure JavaScript (the WebSocket is injectable) so tests need no network.

const CONNECT_TIMEOUT_MS = 5000;
const FINISH_TIMEOUT_MS = 4000;

const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

export function createLiveSession({ url, WebSocketImpl = globalThis.WebSocket, onText, onTurnEnd, onSpeech, onClose }) {
  const turns = new Map(); // turn_order → text
  let socket = null;
  let open = false;
  let closed = false;
  let seconds = null;
  let settleFinish = null;

  const text = () =>
    [...turns.keys()]
      .sort((a, b) => a - b)
      .map((k) => turns.get(k))
      .filter(Boolean)
      .join(" ");

  function handle(message) {
    let data;
    try {
      data = JSON.parse(typeof message === "string" ? message : "");
    } catch {
      return;
    }
    if (data?.type === "Turn") {
      const order = Number.isInteger(data.turn_order) ? data.turn_order : turns.size;
      const words = Array.isArray(data.words) ? data.words.map((w) => w?.text).filter(Boolean).join(" ") : "";
      const said = clean(data.end_of_turn ? data.transcript || words : words || data.transcript);
      if (said) {
        turns.set(order, said);
        onSpeech?.();
        onText?.(text());
      }
      if (data.end_of_turn) onTurnEnd?.();
    } else if (data?.type === "Termination") {
      const s = Number(data.session_duration_seconds ?? data.audio_duration_seconds);
      if (Number.isFinite(s) && s >= 0) seconds = s;
      settleFinish?.();
    }
  }

  /** Resolves once AssemblyAI said Begin; rejects on any refusal, close or timeout (the caller then records instead). */
  function connect() {
    return new Promise((resolve, reject) => {
      let done = false;
      const fail = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        abort();
        reject(new Error("live session did not start"));
      };
      const timer = setTimeout(fail, CONNECT_TIMEOUT_MS);
      try {
        socket = new WebSocketImpl(url);
      } catch {
        fail();
        return;
      }
      socket.binaryType = "arraybuffer";
      socket.onmessage = (event) => {
        if (!open) {
          try {
            if (JSON.parse(event?.data)?.type === "Begin") {
              open = true;
              done = true;
              clearTimeout(timer);
              resolve();
              return;
            }
          } catch {
            // not Begin
          }
        }
        handle(event?.data);
      };
      socket.onerror = () => (open ? undefined : fail());
      socket.onclose = () => {
        const byUs = closed;
        closed = true;
        open = false;
        settleFinish?.();
        if (!done) fail();
        else if (!byUs) onClose?.(); // the line dropped (or the server closed after Terminate)
      };
    });
  }

  /** One chunk of 16-bit PCM bytes. Dropped quietly once the socket is gone. */
  function sendAudio(bytes) {
    if (!open || closed || !socket) return false;
    try {
      socket.send(bytes);
      return true;
    } catch {
      return false;
    }
  }

  /** Ask AssemblyAI to finish the last words, then close. Resolves with { text, seconds } (never rejects). */
  function finish() {
    return new Promise((resolve) => {
      const end = () => {
        clearTimeout(timer);
        settleFinish = null;
        abort();
        resolve({ text: text(), seconds });
      };
      const timer = setTimeout(end, FINISH_TIMEOUT_MS);
      settleFinish = end;
      if (!open || closed || !socket) {
        end();
        return;
      }
      try {
        socket.send(JSON.stringify({ type: "Terminate" }));
      } catch {
        end();
      }
    });
  }

  /** Close now, keeping nothing more. Safe to call twice. */
  function abort() {
    open = false;
    if (socket && !closed) {
      closed = true;
      try {
        socket.close();
      } catch {
        // already closing
      }
    }
  }

  return { connect, sendAudio, finish, abort, text, isOpen: () => open && !closed };
}
