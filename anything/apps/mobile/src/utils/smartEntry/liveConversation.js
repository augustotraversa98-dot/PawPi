// One live line for a whole spoken conversation (the Voz tab's Conversación): ONE AssemblyAI Realtime session stays open
// across every turn, instead of a new one per answer. Tats, build 49: "it takes too long to answer". Each new line cost
// ~1.6 s (PawPi's server) + the socket's connect, on every turn.
//
//   open()   ask PawPi's server for a conversation line (longer cap, AssemblyAI ends a turn after at most 1.5 s of
//            silence), connect. Resolves true / false (false → the caller uses one take per turn, as before).
//   listen() the microphone on: its audio goes out, and the words of THIS turn come back (onWords, onTurnEnd).
//   hold()   the microphone off while PawPi speaks (expo-av takes the audio session to play), the line stays open: a
//            little silence keeps it alive, so the next listen() starts at once. Resolves with this turn's words.
//   close()  end it (the conversation ended or paused): billing stops, the anonymous meter gets its length.
//
// Nothing here logs a word of what is said. Every dependency is injectable, so tests need no network or microphone.

import { reportLiveUsage, requestLiveSession } from "@/utils/smartEntry/api";
import { floatToPcm16, LIVE_BUFFER_LENGTH, LIVE_SAMPLE_RATE, loadLiveAudio } from "@/utils/smartEntry/liveAudio";
import { createLiveSession } from "@/utils/smartEntry/liveSession";

// While held, 100 ms of silence every 100 ms: the line stays open between turns without sending the room.
const KEEPALIVE_MS = 100;
const SILENCE = new ArrayBuffer(LIVE_BUFFER_LENGTH * 2);

const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

/** The words said since `before` (the session's text when this turn began). */
export function wordsSince(before, now) {
  const a = clean(before);
  const b = clean(now);
  if (!a) return b;
  return b.startsWith(a) ? clean(b.slice(a.length)) : b;
}

export function createLiveLine({
  language,
  keyterms = [],
  petId = null,
  onWords,
  onTurnEnd,
  onDrop,
  request = requestLiveSession,
  loadAudio = loadLiveAudio,
  createSession = createLiveSession,
  report = reportLiveUsage,
} = {}) {
  let audio = null;
  let session = null;
  let recorder = null;
  let keepalive = null;
  let before = "";
  let listening = false;
  let closed = false;
  let openedAt = 0;

  const turnWords = () => wordsSince(before, session?.text?.() || "");

  const startKeepalive = () => {
    clearInterval(keepalive);
    keepalive = setInterval(() => session?.sendAudio?.(SILENCE), KEEPALIVE_MS);
  };
  const stopKeepalive = () => {
    clearInterval(keepalive);
    keepalive = null;
  };

  const stopMic = async () => {
    const r = recorder;
    recorder = null;
    if (!r) return;
    try {
      r.clearOnAudioReady?.();
      await r.stop?.();
    } catch {
      // already stopped
    }
  };

  async function open() {
    audio = loadAudio();
    if (!audio || closed) return false;
    const answer = await request({ language, keyterms, petId, conversation: true });
    if (!answer?.ok || closed) return false;
    session = createSession({
      url: answer.url,
      onText: () => {
        if (listening && !closed) onWords?.(turnWords());
      },
      onTurnEnd: () => {
        if (listening && !closed) onTurnEnd?.(turnWords());
      },
      onClose: () => {
        if (closed) return;
        closed = true;
        stopKeepalive();
        stopMic();
        onDrop?.();
      },
    });
    try {
      await session.connect();
    } catch {
      session = null;
      return false;
    }
    if (closed) {
      session.abort();
      return false;
    }
    openedAt = Date.now();
    startKeepalive();
    return true;
  }

  /** The microphone on. Resolves true when it listens (false: no microphone, or the line is gone). */
  async function listen() {
    if (closed || !session?.isOpen?.()) return false;
    before = session.text();
    try {
      // PawPi's voice (expo-av) may have moved the iOS session to Playback since the last turn, and the audio module only
      // re-applies its category when it activates the session itself: off, then on, so it is set again (build 50: the
      // second answer of a conversation was never heard). Best effort: a refusal here still tries to listen.
      try {
        await audio.AudioManager.setAudioSessionActivity?.(false);
      } catch {
        // could not deactivate (I/O still running): go on
      }
      audio.AudioManager.setSystemOptions?.({
        ios: { category: "playAndRecord", mode: "default", options: ["defaultToSpeaker", "allowBluetoothHFP"] },
      });
      await audio.AudioManager.setAudioSessionActivity?.(true);
      const r = new audio.AudioRecorder();
      const ready = r.onAudioReady({ sampleRate: LIVE_SAMPLE_RATE, bufferLength: LIVE_BUFFER_LENGTH, channelCount: 1 }, (event) => {
        const samples = event?.buffer?.getChannelData?.(0);
        if (samples && listening) session?.sendAudio?.(floatToPcm16(samples));
      });
      if (ready?.status === "error") throw new Error("audio callback refused");
      recorder = r;
      stopKeepalive();
      listening = true;
      const started = await r.start();
      if (started?.status === "error") throw new Error("recorder refused");
    } catch {
      listening = false;
      await stopMic();
      if (!closed) startKeepalive();
      return false;
    }
    return true;
  }

  /** The microphone off, the line kept. Resolves with this turn's words. */
  async function hold() {
    const words = turnWords();
    listening = false;
    await stopMic();
    if (!closed && session?.isOpen?.()) startKeepalive();
    return words;
  }

  /** End the line. Resolves with this turn's last words (never rejects). */
  async function close() {
    if (closed && !session) return "";
    const words = listening ? turnWords() : "";
    closed = true;
    listening = false;
    stopKeepalive();
    await stopMic();
    const s = session;
    session = null;
    if (!s) return words;
    const result = await s.finish();
    const seconds = Number.isFinite(result?.seconds) ? result.seconds : (Date.now() - openedAt) / 1000;
    report({ seconds, ok: true });
    return words;
  }

  return { open, listen, hold, close, isOpen: () => !closed && !!session?.isOpen?.(), isListening: () => listening };
}
