// Voice for Quick add when the server can transcribe: record a short take on the phone, send it to PawPi's server (which
// passes it to the speech-to-text provider), and put the text into the same box. Same shape as useVoiceInput, so the screen
// and VoiceControls do not care which one runs.
//
// Cost guard: a take stops by itself at `maxSeconds` (from the server), when the app leaves the screen, and when the screen
// closes. The recording is small (16 kHz mono AAC, about 4 KB a second), sent once, and the file is deleted right after.
// Nothing here logs a word of what is said.

import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { DEFAULT_MAX_SECONDS, transcribeRecording } from "@/utils/smartEntry/api";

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

export function useRecordedVoiceInput({ onText, maxLength = 2000, maxSeconds = DEFAULT_MAX_SECONDS, keyterms = [], petId = null }) {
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
    const recording = current.recording;
    reset();
    recording
      ?.stopAndUnloadAsync?.()
      .catch(() => {})
      .finally(() => deleteFile(recording?.getURI?.()));
  }, [reset]);

  /** Finish the take and send it; the words arrive in the box. */
  const stop = useCallback(async () => {
    const current = session.current;
    if (!current || current.stopping || !current.recording) return;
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

  const start = useCallback(
    async ({ base = "", language }) => {
      if (session.current) return;
      const current = { base, language, cancelled: false, stopping: false, recording: null };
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
        await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
        const { recording } = await Audio.Recording.createAsync(recordingOptions(Audio));
        current.recording = recording;
        if (current.cancelled || !alive.current) {
          recording.stopAndUnloadAsync().catch(() => {});
          deleteFile(recording.getURI?.());
          return;
        }
        const limit = Math.max(1, Math.min(DEFAULT_MAX_SECONDS, Number(maxSeconds) || DEFAULT_MAX_SECONDS));
        const startedAt = Date.now();
        setStatus("listening");
        setSecondsLeft(limit);
        current.tick = setInterval(() => {
          if (alive.current) setSecondsLeft(Math.max(0, limit - Math.floor((Date.now() - startedAt) / 1000)));
        }, 1000);
        // Stop a little before the server's cap, so a full take is never refused for a rounding second.
        current.max = setTimeout(stop, Math.max(1000, limit * 1000 - 500));
      } catch {
        if (session.current === current) reset();
        if (alive.current) setProblem("failed");
      }
    },
    [maxSeconds, reset, stop],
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
