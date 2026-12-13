// Voice for Quick add when the server can transcribe: record a short take on the phone, send it to PawPi's server (which
// passes it to the speech-to-text provider), and put the text into the same box. Same shape as useVoiceInput, so the screen
// and VoiceControls do not care which one runs.
//
// Cost guard: a take stops by itself at `maxSeconds` (from the server), when the app leaves the screen, and when the screen
// closes. The recording is small (16 kHz mono AAC, about 4 KB a second), sent once, and the file is deleted right after.
// Nothing here logs a word of what is said.
//
// Live voice (`live`, from the server's status): when the build has the live audio module, the take is streamed instead to
// AssemblyAI Realtime (Veterinary Mode) and the words land in the box WHILE the person talks. If live does not start
// (older build, no module, server says no, socket refused) the same tap records a file as before.
//
// Never drop speech (2026-12-12, "I paused to think and the second part was lost"):
//   • The microphone starts FIRST and keeps what is said while the live line opens; that audio is sent as soon as it is open
//     (at most twice real time, so the provider never sees a burst). The first words are no longer lost to the connect.
//   • start({ autoStop: false }) never stops on a pause: the person says when they are done (tap again, release the hold,
//     "Enviar"). Hold-to-talk, the Voice note and Quick add's box use this.
//   • start({ autoStop: true }) (the conversation's turns, short follow-up answers) stops after `pauseMs` of real quiet:
//     both no new words AND no voice on the microphone (its loudness), so a thinking pause with a breath or an "eh..." keeps
//     the turn open. Before any word, FIRST_WORDS_MS.

import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { DEFAULT_MAX_SECONDS, reportLiveUsage, requestLiveSession, transcribeRecording } from "@/utils/smartEntry/api";
import { floatToPcm16, LIVE_BUFFER_LENGTH, LIVE_SAMPLE_RATE, loadLiveAudio } from "@/utils/smartEntry/liveAudio";
import { createLiveSession } from "@/utils/smartEntry/liveSession";
import { FIRST_WORDS_MS } from "@/hooks/useVoiceInput";

// Quiet after the last words (and after the last sound of a voice) before an autoStop take ends.
export const LIVE_PAUSE_MS = 5000;
// A prefetched live address is used only this fresh: its token expires 30 s after it was made, and the line must open
// before then.
export const PREFETCH_FRESH_MS = 20000;
// Loudness (RMS of the -1…1 samples) above which the microphone hears a voice, not a quiet room.
export const VOICE_RMS = 0.02;
// What the microphone keeps while the live line opens: at most 30 s (300 chunks of 100 ms).
const MAX_PENDING_CHUNKS = 300;

/** Loudness of one chunk of float samples (0…1). */
export function rmsOf(samples) {
  const n = samples?.length ?? 0;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const v = Number(samples[i]) || 0;
    sum += v * v;
  }
  return Math.sqrt(sum / n);
}

// The native modules are looked up when a take starts, not at import: a screen that never records (or a test, or a build
// without them) never loads them.
const loadAudio = () => require("expo-av").Audio;

// AAC in an MP4 container on both platforms: the server reads its length from the file's own header.
export const recordingOptions = (Audio) => ({
  isMeteringEnabled: false,
  android: {
    extension: ".m4a",
    outputFormat: Audio.AndroidOutputFormat?.MPEG_4 ?? 2,
    audioEncoder: Audio.AndroidAudioEncoder?.AAC ?? 3,
    sampleRate: 16000,
    numberOfChannels: 1,
    bitRate: 32000,
  },
  ios: {
    extension: ".m4a",
    outputFormat: Audio.IOSOutputFormat?.MPEG4AAC ?? "aac ",
    audioQuality: Audio.IOSAudioQuality?.MEDIUM ?? 64,
    sampleRate: 16000,
    numberOfChannels: 1,
    bitRate: 32000,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: {},
});

// Server answer → what VoiceControls says (smartEntry.voice.<key>).
const PROBLEMS = { offline: "network", busy: "busy", too_long: "tooLong", disabled: "unavailable", failed: "failed" };

const join = (...parts) => parts.map((p) => String(p || "").trim()).filter(Boolean).join(" ");

function deleteFile(uri) {
  if (!uri) return;
  try {
    const { File } = require("expo-file-system");
    new File(uri).delete();
  } catch {
    // already gone, or never written
  }
}

/** Stop the live microphone (never throws). */
async function stopLiveRecorder(current) {
  const recorder = current?.recorder;
  current.recorder = null;
  if (!recorder) return;
  try {
    recorder.clearOnAudioReady?.();
    await recorder.stop?.();
  } catch {
    // already stopped
  }
  try {
    await current.audio?.AudioManager?.setAudioSessionActivity?.(false);
  } catch {
    // the next sound sets its own session
  }
}

export function useRecordedVoiceInput({ onText, maxLength = 2000, maxSeconds = DEFAULT_MAX_SECONDS, keyterms = [], live = false, petId = null }) {
  const [status, setStatus] = useState("idle"); // idle | starting | listening | transcribing
  const [problem, setProblem] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(null);
  const session = useRef(null);
  const alive = useRef(true);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const keytermsRef = useRef(keyterms);
  keytermsRef.current = keyterms;
  const petIdRef = useRef(petId);
  petIdRef.current = petId;
  // A live address asked for ahead of time (prefetch), so the next take listens without waiting on PawPi's server
  // (~1.5 s per conversation turn on build 49). Its token lives 30 s; an older one is dropped and asked again.
  const early = useRef(null);

  const clearTimers = (current) => {
    clearTimeout(current?.max);
    clearInterval(current?.tick);
    clearTimeout(current?.quiet);
  };

  const reset = useCallback(() => {
    session.current = null;
    if (alive.current) {
      setStatus("idle");
      setSecondsLeft(null);
    }
  }, []);

  /** Drop the take: nothing is sent and nothing more is written into the box. */
  const cancel = useCallback(() => {
    const current = session.current;
    if (!current) return;
    current.cancelled = true;
    clearTimers(current);
    if (current.kind === "live") {
      current.session?.abort();
      stopLiveRecorder(current);
      reportLiveUsage({ seconds: (Date.now() - (current.startedAt || Date.now())) / 1000, ok: false });
      // The words that came in live are taken back out: a cancelled take writes nothing.
      if (current.wrote && alive.current) onTextRef.current(String(current.base || "").slice(0, maxLength));
      reset();
      return;
    }
    // Still opening the live line: the microphone stops now (startLive sees `cancelled` and lets go of the rest).
    if (current.recorder) stopLiveRecorder(current);
    current.session?.abort?.();
    const recording = current.recording;
    reset();
    recording
      ?.stopAndUnloadAsync?.()
      .catch(() => {})
      .finally(() => deleteFile(recording?.getURI?.()));
  }, [reset, maxLength]);

  /** Finish the take and send it; the words arrive in the box. */
  const stop = useCallback(async () => {
    const current = session.current;
    if (!current || current.stopping) return;
    if (current.kind === "live") {
      current.stopping = true;
      clearTimers(current);
      if (alive.current) {
        setStatus("transcribing");
        setSecondsLeft(null);
      }
      await stopLiveRecorder(current);
      // What the microphone kept while the line opened goes out before the end (twice real time, never a burst).
      const pending = current.pending || [];
      while (pending.length > 0 && current.session?.isOpen?.()) {
        for (let i = 0; i < 2 && pending.length > 0; i += 1) current.session.sendAudio(pending.shift());
        if (pending.length > 0) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const result = await current.session.finish();
      const seconds = Number.isFinite(result.seconds) ? result.seconds : (Date.now() - current.startedAt) / 1000;
      reportLiveUsage({ seconds, ok: true });
      if (!current.cancelled && alive.current && result.text) onTextRef.current(join(current.base, result.text).slice(0, maxLength));
      if (session.current === current) reset();
      return;
    }
    // Released (or tapped) before the take was listening: it finishes as soon as it starts, with what was said.
    if (!current.recording) {
      current.stopAsked = true;
      return;
    }
    current.stopping = true;
    clearTimers(current);
    if (alive.current) {
      setStatus("transcribing");
      setSecondsLeft(null);
    }
    let uri = null;
    try {
      await current.recording.stopAndUnloadAsync();
      uri = current.recording.getURI();
      await loadAudio()
        .setAudioModeAsync({ allowsRecordingIOS: false })
        .catch(() => {});
      if (!uri) throw new Error("no recording");
      const answer = await transcribeRecording({ uri, language: current.language, keyterms: keytermsRef.current, petId: petIdRef.current });
      if (current.cancelled || !alive.current) return;
      if (answer.ok) onTextRef.current(join(current.base, answer.text).slice(0, maxLength));
      else setProblem(PROBLEMS[answer.reason] || "failed");
    } catch {
      if (!current.cancelled && alive.current) setProblem("failed");
    } finally {
      deleteFile(uri);
      if (session.current === current) reset();
    }
  }, [maxLength, reset]);

  const listen = (current, limit) => {
    const startedAt = Date.now();
    current.startedAt = startedAt;
    setStatus("listening");
    setSecondsLeft(limit);
    current.tick = setInterval(() => {
      if (alive.current) setSecondsLeft(Math.max(0, limit - Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    // Stop a little before the server's cap, so a full take is never refused for a rounding second.
    current.max = setTimeout(stop, Math.max(1000, limit * 1000 - 500));
  };

  // autoStop takes: (re)start the countdown to stop. Mid-sentence there is none; the end of a thought starts `pauseMs`.
  const arm = (current, ms) => {
    clearTimeout(current.quiet);
    current.quietMs = null;
    if (!current.autoStop || current.stopping || current.cancelled) return;
    current.quietMs = ms;
    current.armedAt = Date.now();
    current.quiet = setTimeout(stop, ms);
  };
  const disarm = (current) => {
    clearTimeout(current.quiet);
    current.quietMs = null;
  };

  /** One chunk from the microphone: queued while the line opens, then sent (the backlog at most twice real time). */
  const onChunk = (current, samples) => {
    if (current.cancelled) return;
    // A voice on the microphone keeps a pending stop away (a breath, an "eh...", words not transcribed yet).
    if (current.quietMs && rmsOf(samples) >= VOICE_RMS && Date.now() - (current.armedAt || 0) >= 400) arm(current, current.quietMs);
    const pending = current.pending;
    pending.push(floatToPcm16(samples));
    if (pending.length > MAX_PENDING_CHUNKS) pending.shift();
    const live = current.session;
    if (!live?.isOpen?.()) return;
    for (let i = 0; i < 2 && pending.length > 0; i += 1) live.sendAudio(pending.shift());
  };

  /**
   * Try the live path. "listening" = live is on; "done" = handled (cancelled, or a limit that a recording would hit too);
   * "fallback" = record a file instead. Never throws. The microphone starts first, so nothing said while the line opens
   * is lost.
   */
  const startLive = async (current) => {
    const audio = loadLiveAudio();
    if (!audio) return "fallback";
    current.audio = audio;
    current.pending = [];
    const giveUp = async (outcome) => {
      current.session?.abort?.();
      current.session = null;
      await stopLiveRecorder(current);
      return outcome;
    };
    // 1. The microphone, straight away.
    try {
      audio.AudioManager.setSystemOptions?.({
        ios: { category: "playAndRecord", mode: "default", options: ["defaultToSpeaker", "allowBluetoothHFP"] },
      });
      await audio.AudioManager.setAudioSessionActivity?.(true);
      const recorder = new audio.AudioRecorder();
      current.recorder = recorder;
      const ready = recorder.onAudioReady(
        { sampleRate: LIVE_SAMPLE_RATE, bufferLength: LIVE_BUFFER_LENGTH, channelCount: 1 },
        (event) => {
          const samples = event?.buffer?.getChannelData?.(0);
          if (samples) onChunk(current, samples);
        },
      );
      if (ready?.status === "error") throw new Error("audio callback refused");
      const started = await recorder.start();
      if (started?.status === "error") throw new Error("recorder refused");
    } catch {
      return giveUp(current.cancelled || !alive.current ? "done" : "fallback");
    }
    if (current.cancelled || !alive.current) return giveUp("done");
    // Listening already: the words show once the line is open.
    if (alive.current) setStatus("listening");
    // 2. The line.
    const ready = early.current;
    early.current = null;
    let answer = ready && ready.language === current.language && Date.now() - ready.at < PREFETCH_FRESH_MS ? await ready.answer : null;
    if (!answer?.ok) answer = await requestLiveSession({ language: current.language, keyterms: keytermsRef.current, petId: petIdRef.current });
    if (current.cancelled || !alive.current) return giveUp("done");
    if (!answer.ok) {
      if (answer.reason !== "busy") return giveUp("fallback");
      await giveUp("done");
      reset();
      setProblem("busy");
      return "done";
    }
    const liveSession = createLiveSession({
      url: answer.url,
      onText: (said) => {
        if (current.cancelled || current.stopping || !alive.current) return;
        current.wrote = true;
        onTextRef.current(join(current.base, said).slice(0, maxLength));
      },
      // Words are coming: mid-sentence, nothing ends the take.
      onSpeech: () => {
        current.heard = true;
        disarm(current);
      },
      // They finished a thought: stop after a real pause, unless they go on.
      onTurnEnd: () => arm(current, current.pauseMs),
      // The line dropped mid-take: keep what came in.
      onClose: () => {
        if (!current.stopping && !current.cancelled) stop();
      },
    });
    current.session = liveSession;
    try {
      await liveSession.connect();
    } catch {
      return giveUp(current.cancelled || !alive.current ? "done" : "fallback");
    }
    if (current.cancelled || !alive.current) return giveUp("done");
    current.kind = "live";
    listen(current, Math.max(1, Math.min(DEFAULT_MAX_SECONDS, Number(maxSeconds) || DEFAULT_MAX_SECONDS, answer.maxSeconds)));
    // Nothing said at all: give up quietly, like dictation does (autoStop takes only).
    arm(current, FIRST_WORDS_MS);
    // Released (or tapped) while the line was opening: finish now, with what was said meanwhile.
    if (current.stopAsked) stop();
    return "listening";
  };

  const start = useCallback(
    async ({ base = "", language, autoStop = true, pauseMs = LIVE_PAUSE_MS } = {}) => {
      if (session.current) return;
      const current = { base, language, autoStop, pauseMs, cancelled: false, stopping: false, recording: null, kind: "file" };
      session.current = current;
      setProblem(null);
      setStatus("starting");
      try {
        const Audio = loadAudio();
        const permission = await Audio.requestPermissionsAsync();
        if (current.cancelled || !alive.current) return;
        if (!permission?.granted) {
          reset();
          setProblem("permission");
          return;
        }
        if (live) {
          const outcome = await startLive(current);
          if (outcome === "listening" || outcome === "done") return;
        }
        if (current.cancelled || !alive.current) return;
        await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
        const { recording } = await Audio.Recording.createAsync(recordingOptions(Audio));
        current.recording = recording;
        if (current.cancelled || !alive.current) {
          recording.stopAndUnloadAsync().catch(() => {});
          deleteFile(recording.getURI?.());
          return;
        }
        listen(current, Math.max(1, Math.min(DEFAULT_MAX_SECONDS, Number(maxSeconds) || DEFAULT_MAX_SECONDS)));
        if (current.stopAsked) stop();
      } catch {
        if (session.current === current) reset();
        if (alive.current) setProblem("failed");
      }
    },
    [maxSeconds, reset, stop, live],
  );
  useEffect(() => {
    alive.current = true;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") stop();
    });
    return () => {
      alive.current = false;
      subscription?.remove?.();
      cancel();
    };
  }, [stop, cancel]);

  // Ask for the next take's live address now (a conversation does it while PawPi speaks). Never throws.
  const prefetch = useCallback(
    ({ language } = {}) => {
      if (!live || session.current) return;
      const at = Date.now();
      if (early.current && early.current.language === language && at - early.current.at < PREFETCH_FRESH_MS / 2) return;
      early.current = { language, at, answer: requestLiveSession({ language, keyterms: keytermsRef.current, petId: petIdRef.current }) };
    },
    [live],
  );

  return {
    available: true,
    mode: "recorded",
    status,
    listening: status === "listening",
    active: status !== "idle",
    secondsLeft,
    problem,
    start,
    stop,
    cancel,
    prefetch,
    clearProblem: useCallback(() => setProblem(null), []),
  };
}
