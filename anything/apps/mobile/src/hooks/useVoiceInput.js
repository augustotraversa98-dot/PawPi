// Dictation for Quick add: tap to start, tap to stop, the transcript arrives live into the same text box. The phone's own
// recognizer does the work; no audio is recorded to a file, and nothing here logs a word of what is said.
//
// It stops by itself after a pause (SILENCE_STOP_MS), at MAX_RECORDING_MS, when the app leaves the screen, and when the
// screen closes. With no speech module in the build, `available` is false and nothing else happens.

import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { loadSpeechModule } from "@/utils/smartEntry/speechModule";

export const MAX_RECORDING_MS = 60000;
export const SILENCE_STOP_MS = 4000; // after the last words
export const FIRST_WORDS_MS = 8000; // before any word at all
const END_FALLBACK_MS = 3000; // if the recognizer never says it ended

export const SPEECH_LOCALES = { es: "es-AR", en: "en-US" };

// Recognizer error code → what the screen says. null = nothing to say.
const PROBLEMS = {
  "not-allowed": "permission",
  "service-not-allowed": "unavailable",
  "language-not-supported": "language_unsupported",
  network: "network",
  aborted: null,
  "no-speech": null,
  "speech-timeout": null,
};

const join = (...parts) => parts.map((p) => String(p || "").trim()).filter(Boolean).join(" ");

/** The dictated text so far. Final segments add up; a recognizer that repeats everything is not doubled. */
export function mergeTranscript(committed, segment) {
  const done = String(committed || "").trim();
  const next = String(segment || "").trim();
  if (done && next.toLowerCase().startsWith(done.toLowerCase())) return next;
  return join(done, next);
}

export function useVoiceInput({ onText, maxLength = 2000 }) {
  const [speech] = useState(loadSpeechModule);
  const [status, setStatus] = useState("idle"); // idle | starting | listening
  const [problem, setProblem] = useState(null);
  const session = useRef(null);
  const starting = useRef(false);
  const stopAsked = useRef(false);
  const alive = useRef(true);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  const finish = useCallback(() => {
    const current = session.current;
    session.current = null;
    starting.current = false;
    if (current) {
      clearTimeout(current.silence);
      clearTimeout(current.max);
      clearTimeout(current.fallback);
      current.subscriptions.forEach((s) => s?.remove?.());
    }
    if (alive.current) setStatus("idle");
  }, []);

  /** Ask the recognizer to finish: its last words still arrive. */
  const stop = useCallback(() => {
    const current = session.current;
    // Released before the recognizer was listening: it stops as soon as it starts.
    if (!current && starting.current) stopAsked.current = true;
    if (!current || current.stopping) return;
    current.stopping = true;
    clearTimeout(current.silence);
    clearTimeout(current.max);
    current.fallback = setTimeout(finish, END_FALLBACK_MS);
    try {
      speech.stop();
    } catch {
      finish();
    }
  }, [speech, finish]);

  /** Drop the recording now; nothing more is written into the box. */
  const cancel = useCallback(() => {
    const had = !!session.current;
    finish();
    if (had) {
      try {
        speech.abort();
      } catch {
        // already gone
      }
    }
  }, [speech, finish]);

  const start = useCallback(
    async ({ base = "", language, autoStop = true } = {}) => {
      if (!speech || session.current || starting.current) return;
      starting.current = true;
      stopAsked.current = false;
      setProblem(null);
      setStatus("starting");
      const fail = (reason) => {
        finish();
        if (alive.current && reason) setProblem(reason);
      };
      try {
        const permission = await speech.requestPermissionsAsync();
        // Closed or cancelled while the system dialog was up.
        if (!alive.current || !starting.current) return;
        if (!permission?.granted) {
          fail("permission");
          return;
        }
        const current = { subscriptions: [], committed: "", stopping: false };
        session.current = current;
        // autoStop false (hold-to-talk, the Voice note, Quick add's box): only the person ends the take.
        const quietFor = (ms) => {
          clearTimeout(current.silence);
          if (autoStop && !current.stopping) current.silence = setTimeout(stop, ms);
        };
        const on = (name, listener) => current.subscriptions.push(speech.addListener(name, listener));
        on("result", (event) => {
          if (session.current !== current) return;
          const segment = event?.results?.[0]?.transcript ?? "";
          const heard = mergeTranscript(current.committed, segment);
          if (event?.isFinal) current.committed = heard;
          onTextRef.current(join(base, heard).slice(0, maxLength));
          quietFor(SILENCE_STOP_MS);
        });
        on("error", (event) => {
          if (session.current !== current) return;
          const known = Object.prototype.hasOwnProperty.call(PROBLEMS, event?.error);
          fail(known ? PROBLEMS[event.error] : "failed");
        });
        on("end", () => {
          if (session.current === current) finish();
        });
        speech.start({
          lang: SPEECH_LOCALES[language] || SPEECH_LOCALES.es,
          interimResults: true,
          continuous: true,
          addsPunctuation: true,
        });
        setStatus("listening");
        current.max = setTimeout(stop, MAX_RECORDING_MS);
        quietFor(FIRST_WORDS_MS);
        if (stopAsked.current) {
          stopAsked.current = false;
          stop();
        }
      } catch {
        fail("failed");
      }
    },
    [speech, stop, finish, maxLength],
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
    available: !!speech,
    mode: "dictation",
    status,
    listening: status === "listening",
    active: status !== "idle",
    problem,
    start,
    stop,
    cancel,
    clearProblem: useCallback(() => setProblem(null), []),
  };
}
