// Voice for Quick add when the server can transcribe: record a short take on the phone, send it to PawPi's server (which
// passes it to the speech-to-text provider), and put the text into the same box. Same shape as useVoiceInput, so the screen
// and VoiceControls do not care which one runs.
//
// Cost guard: a take stops by itself at `maxSeconds` (from the server), when the app leaves the screen, and when the screen
// closes. The recording is small (16 kHz mono AAC, about 4 KB a second), sent once, and the file is deleted right after.
// Nothing here logs a word of what is said.
//
// Live voice (`live`, from the server's status): when the build has the live audio module, the take is streamed instead to
// AssemblyAI Realtime (Veterinary Mode) and the words land in the box WHILE the person talks. It stops by itself
// SILENCE_STOP_MS after they finish a thought, or FIRST_WORDS_MS when nothing is said, like the phone's own dictation. If
// live does not start (older build, no module, server says no, socket refused) the same tap records a file as before, so
// the person never sees a difference except speed.

import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { DEFAULT_MAX_SECONDS, reportLiveUsage, requestLiveSession, transcribeRecording } from "@/utils/smartEntry/api";
import { floatToPcm16, LIVE_BUFFER_LENGTH, LIVE_SAMPLE_RATE, loadLiveAudio } from "@/utils/smartEntry/liveAudio";
import { createLiveSession } from "@/utils/smartEntry/liveSession";
import { FIRST_WORDS_MS, SILENCE_STOP_MS } from "@/hooks/useVoiceInput";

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
      const result = await current.session.finish();
      const seconds = Number.isFinite(result.seconds) ? result.seconds : (Date.now() - current.startedAt) / 1000;
      reportLiveUsage({ seconds, ok: true });
      if (!current.cancelled && alive.current && result.text) onTextRef.current(join(current.base, result.text).slice(0, maxLength));
      if (session.current === current) reset();
      return;
    }
    if (!current.recording) return;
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

  /**
   * Try the live path. "listening" = live is on; "done" = handled (cancelled, or a limit that a recording would hit too);
   * "fallback" = record a file instead. Never throws.
   */
  const startLive = async (current) => {
    const audio = loadLiveAudio();
    if (!audio) return "fallback";
    const answer = await requestLiveSession({ language: current.language, keyterms: keytermsRef.current, petId: petIdRef.current });
    if (current.cancelled || !alive.current) return "done";
    if (!answer.ok) {
      if (answer.reason !== "busy") return "fallback";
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
      onSpeech: () => {
        current.heard = true;
        clearTimeout(current.quiet);
      },
      // They finished a thought: stop after a pause, unless they go on.
      onTurnEnd: () => {
        clearTimeout(current.quiet);
        current.quiet = setTimeout(stop, SILENCE_STOP_MS);
      },
      // The line dropped mid-take: keep what came in.
      onClose: () => {
        if (!current.stopping && !current.cancelled) stop();
      },
    });
    try {
      await liveSession.connect();
    } catch {
      return current.cancelled || !alive.current ? "done" : "fallback";
    }
    if (current.cancelled || !alive.current) {
      liveSession.abort();
      return "done";
    }
    current.audio = audio;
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
          if (samples) liveSession.sendAudio(floatToPcm16(samples));
        },
      );
      if (ready?.status === "error") throw new Error("audio callback refused");
      const started = await recorder.start();
      if (started?.status === "error") throw new Error("recorder refused");
    } catch {
      liveSession.abort();
      await stopLiveRecorder(current);
      return current.cancelled || !alive.current ? "done" : "fallback";
    }
    if (current.cancelled || !alive.current) {
      liveSession.abort();
      await stopLiveRecorder(current);
      return "done";
    }
    current.kind = "live";
    current.session = liveSession;
    listen(current, Math.max(1, Math.min(DEFAULT_MAX_SECONDS, Number(maxSeconds) || DEFAULT_MAX_SECONDS, answer.maxSeconds)));
    // Nothing said at all: give up quietly, like dictation does.
    current.quiet = setTimeout(stop, FIRST_WORDS_MS);
    return "listening";
  };

  const start = useCallback(
    async ({ base = "", language }) => {
      if (session.current) return;
      const current = { base, language, cancelled: false, stopping: false, recording: null, kind: "file" };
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
    clearProblem: useCallback(() => setProblem(null), []),
  };
}
