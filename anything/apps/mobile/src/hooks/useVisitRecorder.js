// Recording a vet visit (Vet Voice): the phone streams the consultation to AssemblyAI Realtime (Veterinary Mode) and the
// words come back while the vet and the owner talk. Unlike Quick add's short take this runs for a whole visit:
//
//   • No silence stop: a quiet exam is still the visit. It ends when the vet taps "Terminar".
//   • The line can drop (a weak signal, the hour cap): the words so far are kept and a new session carries on by itself.
//   • The screen stays on while recording (expo-keep-awake). If the app leaves the screen anyway, the recording PAUSES
//     with every word kept, and "Seguir grabando" continues it.
//   • Needs the live audio module (app builds from 2026-12 on). Without it: problem "update" (the vet can still write).
//
// The audio never touches PawPi's server and nothing here logs a word. Pure hook: the session and audio are injectable.

import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { requestVisitSession } from "@/hooks/useVisitSummaries";
import { floatToPcm16, LIVE_BUFFER_LENGTH, LIVE_SAMPLE_RATE, loadLiveAudio } from "@/utils/smartEntry/liveAudio";
import { createLiveSession } from "@/utils/smartEntry/liveSession";

export const MAX_RECONNECTS = 5;
const KEEP_AWAKE_TAG = "pawpi-visit-recording";

const join = (...parts) => parts.map((p) => String(p || "").trim()).filter(Boolean).join(" ");

function keepAwake(on) {
  try {
    const KeepAwake = require("expo-keep-awake");
    if (on) KeepAwake.activateKeepAwakeAsync?.(KEEP_AWAKE_TAG)?.catch?.(() => {});
    else KeepAwake.deactivateKeepAwake?.(KEEP_AWAKE_TAG)?.catch?.(() => {});
  } catch {
    // no module in this build: the vet keeps the screen on
  }
}

async function micAllowed() {
  try {
    const { Audio } = require("expo-av");
    const permission = await Audio.requestPermissionsAsync();
    return permission?.granted === true;
  } catch {
    return false;
  }
}

export function useVisitRecorder({ providerId, deps = {} } = {}) {
  const loadAudio = deps.loadLiveAudio ?? loadLiveAudio;
  const askSession = deps.requestVisitSession ?? requestVisitSession;
  const makeSession = deps.createLiveSession ?? createLiveSession;
  const askMic = deps.micAllowed ?? micAllowed;

  const [status, setStatus] = useState("idle"); // idle | starting | recording | paused | finishing
  const [problem, setProblem] = useState(null); // update | permission | busy | unavailable | offline | failed | dropped
  const [text, setText] = useState("");
  const [seconds, setSeconds] = useState(0);
  const run = useRef(null);
  const alive = useRef(true);

  const show = (current) => {
    if (alive.current && run.current === current) setText(join(...current.segments, current.live));
  };

  const stopRecorder = async (current) => {
    clearInterval(current.tick);
    const recorder = current.recorder;
    current.recorder = null;
    if (recorder) {
      try {
        recorder.clearOnAudioReady?.();
        await recorder.stop?.();
      } catch {
        // already stopped
      }
    }
    try {
      await current.audio?.AudioManager?.setAudioSessionActivity?.(false);
    } catch {
      // the next sound sets its own session
    }
    keepAwake(false);
  };

  /** Close the open session, keeping its words. */
  const closeSegment = async (current) => {
    const session = current.session;
    current.session = null;
    if (!session) return;
    const result = await session.finish();
    current.segments.push(join(result?.text, ""));
    current.live = "";
    show(current);
  };

  /** Open a new session (the first, a reconnect, or after a pause). False when it could not. */
  const openSegment = async (current) => {
    const answer = await askSession(providerId, { language: current.language, keyterms: current.keyterms });
    if (current.ended) return false;
    if (!answer.ok) {
      current.failure = answer.reason;
      return false;
    }
    const session = makeSession({
      url: answer.url,
      onText: (said) => {
        if (current.session !== session) return;
        current.live = said;
        show(current);
      },
      // The line dropped (or the session reached its cap): keep the words and carry on.
      onClose: () => {
        if (current.session !== session || current.ended || current.pausing) return;
        current.segments.push(current.live);
        current.live = "";
        current.session = null;
        reconnect(current);
      },
    });
    try {
      await session.connect();
    } catch {
      current.failure = "failed";
      return false;
    }
    if (current.ended) {
      session.abort();
      return false;
    }
    current.session = session;
    return true;
  };

  const reconnect = async (current) => {
    if (current.reconnects >= MAX_RECONNECTS) {
      await pauseWith(current, "dropped");
      return;
    }
    current.reconnects += 1;
    const ok = await openSegment(current);
    if (!ok && !current.ended) await pauseWith(current, "dropped");
  };

  const startRecorder = async (current) => {
    const audio = current.audio;
    audio.AudioManager?.setSystemOptions?.({
      ios: { category: "playAndRecord", mode: "default", options: ["defaultToSpeaker", "allowBluetoothHFP"] },
    });
    await audio.AudioManager?.setAudioSessionActivity?.(true);
    const recorder = new audio.AudioRecorder();
    current.recorder = recorder;
    const ready = recorder.onAudioReady(
      { sampleRate: LIVE_SAMPLE_RATE, bufferLength: LIVE_BUFFER_LENGTH, channelCount: 1 },
      (event) => {
        const samples = event?.buffer?.getChannelData?.(0);
        // Whichever session is open now gets the sound; between two sessions it is dropped (a fraction of a second).
        if (samples && current.session) current.session.sendAudio(floatToPcm16(samples));
      },
    );
    if (ready?.status === "error") throw new Error("audio callback refused");
    const started = await recorder.start();
    if (started?.status === "error") throw new Error("recorder refused");
    keepAwake(true);
    const from = Date.now() - current.elapsed * 1000;
    current.tick = setInterval(() => {
      current.elapsed = Math.floor((Date.now() - from) / 1000);
      if (alive.current && run.current === current) setSeconds(current.elapsed);
    }, 1000);
  };

  const pauseWith = async (current, reason = null) => {
    if (current.ended || current.pausing) return;
    current.pausing = true;
    await stopRecorder(current);
    await closeSegment(current);
    current.pausing = false;
    if (alive.current && run.current === current) {
      setStatus("paused");
      if (reason) setProblem(reason);
    }
  };

  /** Start recording a visit. Resolves true when the microphone is live. */
  const start = useCallback(
    async ({ language = "es", keyterms = [] } = {}) => {
      if (run.current) return false;
      const current = {
        language,
        keyterms,
        segments: [],
        live: "",
        session: null,
        recorder: null,
        audio: null,
        elapsed: 0,
        reconnects: 0,
        ended: false,
        pausing: false,
      };
      run.current = current;
      setProblem(null);
      setText("");
      setSeconds(0);
      setStatus("starting");
      const fail = (reason) => {
        if (run.current === current) run.current = null;
        if (alive.current) {
          setStatus("idle");
          setProblem(reason);
        }
        return false;
      };
      const audio = loadAudio();
      if (!audio) return fail("update");
      current.audio = audio;
      if (!(await askMic())) return fail("permission");
      if (current.ended) return false;
      if (!(await openSegment(current))) return fail(current.failure || "failed");
      try {
        await startRecorder(current);
      } catch {
        current.session?.abort();
        await stopRecorder(current);
        return fail("failed");
      }
      if (alive.current && run.current === current) setStatus("recording");
      return true;
    },
    [providerId],
  );

  /** Continue after a pause (the words so far stay). */
  const resume = useCallback(async () => {
    const current = run.current;
    if (!current || current.ended) return false;
    setProblem(null);
    setStatus("starting");
    current.reconnects = 0;
    if (!(await openSegment(current))) {
      if (alive.current) {
        setStatus("paused");
        setProblem(current.failure || "failed");
      }
      return false;
    }
    try {
      await startRecorder(current);
    } catch {
      await pauseWith(current, "failed");
      return false;
    }
    if (alive.current) setStatus("recording");
    return true;
  }, [providerId]);

  const pause = useCallback(async () => {
    const current = run.current;
    if (current && !current.ended) await pauseWith(current);
  }, []);

  /** Stop and hand back everything that was said: { text, seconds }. */
  const finish = useCallback(async () => {
    const current = run.current;
    if (!current) return { text: "", seconds: 0 };
    if (alive.current) setStatus("finishing");
    current.pausing = true;
    await stopRecorder(current);
    await closeSegment(current);
    current.ended = true;
    const said = join(...current.segments);
    run.current = null;
    if (alive.current) {
      setStatus("idle");
      setText(said);
    }
    return { text: said, seconds: current.elapsed };
  }, []);

  /** Throw the recording away. */
  const cancel = useCallback(() => {
    const current = run.current;
    if (!current) return;
    current.ended = true;
    current.session?.abort();
    current.session = null;
    stopRecorder(current);
    run.current = null;
    if (alive.current) {
      setStatus("idle");
      setText("");
      setSeconds(0);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    const subscription = AppState.addEventListener?.("change", (state) => {
      const current = run.current;
      if (state === "background" && current && !current.ended && current.recorder) pauseWith(current);
    });
    return () => {
      alive.current = false;
      subscription?.remove?.();
      const current = run.current;
      if (current) {
        current.ended = true;
        current.session?.abort();
        stopRecorder(current);
        run.current = null;
      }
    };
  }, []);

  return {
    status,
    recording: status === "recording",
    paused: status === "paused",
    active: status !== "idle",
    text,
    seconds,
    problem,
    clearProblem: useCallback(() => setProblem(null), []),
    start,
    pause,
    resume,
    finish,
    cancel,
  };
}
