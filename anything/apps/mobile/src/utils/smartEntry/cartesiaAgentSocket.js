// One websocket to Cartesia's managed voice agent, for a single call. The protocol (read 2026-12-17):
// https://docs.cartesia.ai/api-reference/agents/agent-websocket
//
//   client → session_create   the FIRST message, or Cartesia closes the connection (also closes if nothing arrives
//                              within 10 s of connecting). No dynamic_variables here: PawPi's server already fixed them
//                              when it minted this call's session (voice-agent/session), and sending them again from a
//                              client is refused ("dynamic_variables_not_allowed").
//   server → session_ready    the agent will now take audio_input.
//   client → audio_input      base64 PCM, sent continuously (continuous_input: true, like a phone line).
//   server → audio_output     the agent's speech, base64 PCM in the same format.
//   server → audio_output_clear   the owner started talking: drop whatever of the agent's voice is still buffered.
//   server → turn_started / turn_ended   one counter shared by both sides; turn_ended carries the turn's final text.
//   server → error            fatal:true means the server is closing (code 1008 or 1011); fatal:false is one dropped
//                              event, and the call goes on.
//
// Nothing here logs a word of what is said. Pure JavaScript (the WebSocket is injectable) so tests need no network.

// session_ready within Cartesia's own 10 s session_create deadline, with margin for the round trip.
const READY_TIMEOUT_MS = 8000;

export function createAgentSocket({
  url,
  token,
  inputFormat,
  WebSocketImpl = globalThis.WebSocket,
  onAudio,
  onAudioClear,
  onTurnStarted,
  onTurnEnded,
  onClose,
}) {
  let socket = null;
  let ready = false;
  let closed = false;

  function handle(data) {
    switch (data?.type) {
      case "audio_output":
        if (typeof data.audio === "string") onAudio?.(data.audio);
        break;
      case "audio_output_clear":
        onAudioClear?.();
        break;
      case "turn_started":
        onTurnStarted?.(data);
        break;
      case "turn_ended":
        onTurnEnded?.(data);
        break;
      case "error":
        if (data?.fatal) abort();
        break;
      default:
        // client_tool_call, dtmf_output and anything new: nothing here asks for a tool or bridges telephony.
        break;
    }
  }

  /** Resolves once Cartesia sent session_ready; rejects on any refusal, close or timeout. */
  function connect() {
    return new Promise((resolve, reject) => {
      let done = false;
      const fail = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        abort();
        reject(new Error("agent session did not start"));
      };
      const timer = setTimeout(fail, READY_TIMEOUT_MS);
      const address = `${url}${url.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`;
      try {
        socket = new WebSocketImpl(address);
      } catch {
        fail();
        return;
      }
      socket.onopen = () => {
        try {
          socket.send(
            JSON.stringify({
              type: "session_create",
              audio: { input_format: inputFormat, output_delivery: "speaking_pace", continuous_input: true },
            }),
          );
        } catch {
          fail();
        }
      };
      socket.onmessage = (event) => {
        let data;
        try {
          data = JSON.parse(typeof event?.data === "string" ? event.data : "");
        } catch {
          return;
        }
        if (!ready) {
          if (data?.type === "session_ready") {
            ready = true;
            done = true;
            clearTimeout(timer);
            resolve();
          }
          return;
        }
        handle(data);
      };
      socket.onerror = () => (ready ? undefined : fail());
      socket.onclose = () => {
        const byUs = closed;
        closed = true;
        ready = false;
        if (!done) fail();
        else if (!byUs) onClose?.();
      };
    });
  }

  /** One chunk of base64 PCM. Dropped quietly once the socket is gone or not ready yet. */
  function sendAudio(base64) {
    if (!ready || closed || !socket) return false;
    try {
      socket.send(JSON.stringify({ type: "audio_input", audio: base64 }));
      return true;
    } catch {
      return false;
    }
  }

  /** Close now. Safe to call twice. */
  function abort() {
    ready = false;
    if (socket && !closed) {
      closed = true;
      try {
        socket.close();
      } catch {
        // already closing
      }
    }
  }

  return { connect, sendAudio, abort, isOpen: () => ready && !closed };
}
