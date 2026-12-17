// ONE call on Cartesia's managed voice agent (the Voice tab's live call, Cartesia on): open() asks PawPi's server for a
// call-bound session (voice-agent/session already carries the owner's and pet's first names as dynamic variables, so
// the agent greets by name from the first word), then streams the microphone to Cartesia continuously and plays its
// speech back as it arrives — full duplex, like a real phone call: Cartesia's own voice-activity detection decides when
// a turn starts and ends, not a client-side timer.
//
//   open()   ask the server, connect the socket, start the microphone and the playback queue. Resolves true / false
//            (false → no live audio module, or the server could not open a call; the caller keeps the per-turn
//            conversation it already has).
//   close()  end it: the microphone and playback stop, the socket closes, and the server purges the call at Cartesia
//            (the call already happened, so a purge failure is never surfaced here).
//
// onLine(who, text) fires once per finished turn ("pawpi"|"you", Cartesia's own final transcript for it), building the
// same transcript the per-turn conversation already shows. onPhase("listening"|"speaking") fires when a turn starts, so
// the existing ring animation needs no change. Nothing here logs a word of what is said. Every dependency is
// injectable, so tests need no network, microphone or speaker.

import { endAgentSession, requestAgentSession } from "@/utils/smartEntry/api";
import { floatToPcm16, loadLiveAudio } from "@/utils/smartEntry/liveAudio";
import { createAgentSocket } from "@/utils/smartEntry/cartesiaAgentSocket";

export const AGENT_SAMPLE_RATE = 16000;
// 100 ms of audio per message: inside Cartesia's recommended 20-100 ms window.
export const AGENT_BUFFER_LENGTH = 1600;
const AGENT_INPUT_FORMAT = "pcm_16000";

/** ArrayBuffer of 16-bit PCM -> base64. No `Buffer` (not always present in the RN runtime). */
export function pcm16ToBase64(bytes) {
  const view = new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += 0x8000) binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function createAgentCall({
  language,
  petId,
  onLine,
  onPhase,
  onDrop,
  request = requestAgentSession,
  endCall = endAgentSession,
  loadAudio = loadLiveAudio,
  createSocket = createAgentSocket,
} = {}) {
  let audio = null;
  let socket = null;
  let recorder = null;
  let context = null;
  let queue = null;
  let queueStarted = false;
  let callId = null;
  let closed = false;
  let decoding = Promise.resolve();

  async function playChunk(base64) {
    decoding = decoding
      .then(async () => {
        if (closed || !context || !queue) return;
        const buffer = await context.decodePCMInBase64(base64, AGENT_SAMPLE_RATE, 1);
        if (closed || !queue) return;
        queue.enqueueBuffer(buffer);
        if (!queueStarted) {
          queue.start();
          queueStarted = true;
        }
      })
      .catch(() => {
        // one chunk lost to a bad decode: the next one still plays
      });
    await decoding;
  }

  async function startAudio() {
    audio.AudioManager.setSystemOptions?.({
      ios: { category: "playAndRecord", mode: "voiceChat", options: ["defaultToSpeaker", "allowBluetoothHFP"] },
      android: { mode: "inCommunication", communicationDevice: "speaker" },
    });
    await audio.AudioManager.setAudioSessionActivity?.(true);
    context = new audio.AudioContext({ sampleRate: AGENT_SAMPLE_RATE, androidOutputProfile: "voiceCommunication" });
    queue = context.createBufferQueueSource();
    queue.connect(context.destination);
    const r = new audio.AudioRecorder({ androidInputPreset: "voiceCommunication", iosVoiceProcessing: true });
    const ready = r.onAudioReady(
      { sampleRate: AGENT_SAMPLE_RATE, bufferLength: AGENT_BUFFER_LENGTH, channelCount: 1 },
      (event) => {
        const samples = event?.buffer?.getChannelData?.(0);
        if (samples) socket?.sendAudio?.(pcm16ToBase64(floatToPcm16(samples)));
      },
    );
    if (ready?.status === "error") throw new Error("audio callback refused");
    recorder = r;
    const started = await r.start();
    if (started?.status === "error") throw new Error("recorder refused");
  }

  async function teardown() {
    const r = recorder;
    recorder = null;
    try {
      await r?.stop?.();
    } catch {
      // already stopped
    }
    try {
      queue?.clearBuffers?.();
    } catch {
      // already cleared
    }
    queue = null;
    context = null;
    try {
      await audio?.AudioManager?.setAudioSessionActivity?.(false);
    } catch {
      // nothing to deactivate
    }
  }

  async function open() {
    audio = loadAudio();
    if (!audio?.AudioContext || closed) return false;
    const answer = await request({ petId, locale: language });
    if (!answer?.ok || closed) return false;
    callId = answer.callId;
    socket = createSocket({
      url: answer.url,
      token: answer.token,
      inputFormat: AGENT_INPUT_FORMAT,
      onAudio: (base64) => playChunk(base64),
      onAudioClear: () => {
        try {
          queue?.clearBuffers?.();
        } catch {
          // nothing queued
        }
      },
      onTurnStarted: (data) => onPhase?.(data?.role === "assistant" ? "speaking" : "listening"),
      onTurnEnded: (data) => {
        if (closed) return;
        const text = String(data?.text || "").trim();
        if (text) onLine?.(data?.role === "assistant" ? "pawpi" : "you", text);
      },
      onClose: () => {
        if (closed) return undefined;
        return close().then(() => onDrop?.());
      },
    });
    try {
      await socket.connect();
    } catch {
      socket = null;
      return false;
    }
    if (closed) {
      socket.abort();
      return false;
    }
    try {
      await startAudio();
    } catch {
      await close();
      return false;
    }
    return true;
  }

  /** End the call: stop the microphone and playback, close the socket, and purge it at Cartesia. Never rejects. */
  async function close() {
    if (closed) return;
    closed = true;
    await teardown();
    socket?.abort?.();
    socket = null;
    await endCall(callId);
  }

  return { open, close, isOpen: () => !closed && !!socket?.isOpen?.() };
}
