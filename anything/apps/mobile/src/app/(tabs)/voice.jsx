import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, Modal, ActivityIndicator, Animated, AppState, Linking, Platform } from "react-native";
import { VOZ_ANDROID_OVERHANG } from "@/components/VozCenterButton";
import { useRouter } from "expo-router";
import { useIsFocused } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, ChevronUp, ClipboardList, BellRing, Stethoscope, Search, Mic, Send } from "lucide-react-native";
import { COLORS, TYPE, RADIUS, SPACING, MATERIALS } from "@/constants/theme";
import { useReducedMotion } from "@/hooks/useAccessibilityPrefs";
import { FirstFocusGate } from "@/components/FirstFocusGate";
import { PawMark } from "@/components/ui/PawMark";
import KeyboardAwareScrollView from "@/components/KeyboardAwareScrollView";
import VoiceConsentScreen from "@/components/SmartEntry/VoiceConsentScreen";
import QuickAddEntries from "@/components/SmartEntry/QuickAddEntries";
import { useCurrentPet, usePetProfile } from "@/hooks/usePetProfile";
import { useSmartEntryInfo } from "@/hooks/useSmartEntryStatus";
import { useVoiceInput, MAX_RECORDING_MS } from "@/hooks/useVoiceInput";
import { useRecordedVoiceInput } from "@/hooks/useRecordedVoiceInput";
import { useAuthStore } from "@/utils/auth/store";
import { useIsOnline } from "@/utils/connectivity";
import { canDoOnPet } from "@/utils/petPermissions";
import { MAX_TEXT_LENGTH, requestConverseOpening, requestConverseTurn } from "@/utils/smartEntry/api";
import { getLocalPostDateString } from "@/utils/dateUtils";
import { sayLine, stopQuestion } from "@/utils/smartEntry/playAudio";
import { loadLiveAudio } from "@/utils/smartEntry/liveAudio";
import { createLiveLine } from "@/utils/smartEntry/liveConversation";
import { createAgentCall } from "@/utils/smartEntry/voiceAgentCall";
import { grantVoiceConsent, hasVoiceConsent } from "@/utils/smartEntry/voiceConsent";
import { doneReply, endsWithDone, endsWithSend, newWords } from "@/utils/smartEntry/voiceTurns";
import { routeSpoken, searchRoute } from "@/utils/voiceRoute";
import { track, trackFunnel } from "@/telemetry/track";

// The VOICE tab (centre of the bar since 2026-12-10, where "Care" used to be; Care is now in the Profile menu).
//
// ONE thread about the pet, with all three ways in on the first frame and nothing to pick first (Tats, 2026-12-14: "make
// it a chatbot with voice, so users can just do voice call, voice note, or write straight away"). The subtitle already
// promised it ("Hablá, grabá una nota de voz o escribí"); the mode picker made you choose anyway, which is the friction
// CLAUDE.md tells us to remove — never ask for a choice the user already made. All three end in Quick add's editable
// form, to save or keep as a draft:
//   • The circle: PawPi TALKS BACK, like a vet nurse taking a history. Tap → it OPENS the conversation itself (the
//     server writes that first line from the pet's file: who it is, what is missing, where to start) and listens. After each answer the server (smart-entry/converse: Claude with the pet's file) says the next
//     thing: the detail missing from what was just said, then the gaps on the file ("No veo la antirrábica de Mango
//     cargada. ¿Ya se la dieron?"), until it has the essentials. A turn ends only after a real pause (no words and no voice
//     on the microphone). Then Quick add reads the whole conversation and shows the form. Without the server's answer
//     (offline, limit), PawPi asks a plain "¿Algo más?" until "no / eso es todo".
//   • The microphone button: HOLD to talk, let go to think, hold again to go on, as often as needed (or tap to start and tap to
//     pause). Nothing ends on a pause. Everything said stays on screen as text, editable; "Enviar" (or saying "enviar" at
//     the end) builds the form from all of it.
//   • The composer's box, right here: typing when nothing is going on logs what you wrote; typing while PawPi is waiting
//     for you answers its question, so one conversation can be half spoken and half typed.
//
// utils/voiceRoute decides where the words go, offline (no AI call): a SEARCH ("vets near me") opens the Services search;
// anything else opens Quick add with the words, which reviews them right away (the consent says the words go to the
// server for that). Searching needs no pet; logging does (the screen says so, and a log take without one stays here).
//
// The same voice pipeline as Quick add: live/recorded through PawPi's server when it can transcribe (status.voice), the
// phone's own dictation otherwise. Same consent, asked once. Leaving the tab drops a take or a conversation in progress.

const MIC_SIZE = 132;
// Clear space: the mark plus 1X on each side (1.5w x 1.447w) has a diagonal of 2.08w, so w = 60 fits a 132 circle.
const PAW_SIZE = 60;
// A press this long is a hold (released → pause); shorter is a tap (starts, and the next tap pauses).
export const HOLD_MS = 350;
// A conversation turn ends after this much real quiet (no words, no voice on the microphone). Was 4 s; Tats: "takes too
// long to answer". Silence no longer sends half a thought to the form (it pauses), so 2 s is safe.
export const TURN_PAUSE_MS = 2000;
// Phone-call mode (Tats: "treat PawPi like a phone"): one live line for the whole conversation. AssemblyAI says a turn
// ended (after at most 1.5 s of silence, server side); PawPi answers after this short grace unless the words go on.
export const LINE_GRACE_MS = 700;
// On the line, no answer at all for this long pauses the conversation (nothing more is spent; a tap resumes).
export const NO_ANSWER_MS = 12000;
// At most this many owner turns, then PawPi reads what it has (the server closes after 8 questions on its own).
const MAX_ROUNDS = 10;

const join = (...parts) => parts.map((p) => String(p || "").trim()).filter(Boolean).join(" ");

function useVoiceTab() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const isFocused = useIsFocused();
  const info = useSmartEntryInfo();
  const online = useIsOnline();
  const userId = useAuthStore((s) => s.auth?.user?.id);
  const { data: pet, isLoading: petLoading } = useCurrentPet();
  const { data: allPets } = usePetProfile();

  const allowed = !!pet && canDoOnPet(pet, "smartEntry");
  // Why a LOG can't be added (search still works), or null.
  const logBlocked = petLoading && !pet ? null : !pet ? "noPet" : !allowed ? "notAllowed" : null;
  const [stayed, setStayed] = useState(null); // a log take that could not open Quick add: why
  // The pets' names help the provider hear "Mango" as a name (keyterms), as in Quick add.
  const petNames = useMemo(() => {
    if (!allowed) return [];
    const others = (Array.isArray(allPets) ? allPets : []).filter((p) => p?.id !== pet.id && canDoOnPet(p, "smartEntry"));
    return [pet, ...others].map((p) => p?.name).filter(Boolean).slice(0, 10);
  }, [allowed, pet, allPets]);

  // What is in the composer while a conversation is running. `said` can't serve then: it holds the whole spoken
  // conversation (afterTurn diffs each turn against `base`), so the box would fill up with words already answered.
  // Off a conversation the box IS `said`, so a voice note's words can be fixed by hand before they are sent.
  const [typed, setTyped] = useState("");
  // Everything said so far: every hold of a voice note, every turn of a conversation. Each take writes base + its words.
  const [said, setSaid] = useState("");
  const saidRef = useRef("");
  const base = useRef("");
  const writeSaid = useCallback((text) => {
    saidRef.current = String(text || "");
    setSaid(saidRef.current);
  }, []);
  const onText = useCallback((text) => writeSaid(text), [writeSaid]);
  const dictation = useVoiceInput({ onText, maxLength: MAX_TEXT_LENGTH });
  const recorded = useRecordedVoiceInput({
    onText,
    maxLength: MAX_TEXT_LENGTH,
    maxSeconds: info.maxSeconds,
    keyterms: petNames,
    live: info.live,
    petId: pet?.id,
  });
  const voice = info.voice ? recorded : dictation;
  const mode = voice.mode === "recorded" ? "recorded" : "dictation";
  const language = String(i18n?.language || "es").slice(0, 2) === "en" ? "en" : "es";
  const name = pet?.name || t("voiceHome.yourPet");

  const refs = useRef({});
  refs.current = { petNames, logBlocked, voice, info, language, petId: pet?.id, name };

  const focused = useRef(isFocused);
  focused.current = isFocused;

  // Where finished words go: a search opens the search; anything else opens Quick add, which reads them right away.
  // `routeText`: what decides search or log (a conversation decides on the owner's words, not PawPi's questions).
  const deliver = useCallback(
    (text, how, routeText = text) => {
      const words = String(text || "").trim();
      if (!words || !focused.current) return;
      trackFunnel("voice", "voice_take");
      const route = routeSpoken(String(routeText || words), { petNames: refs.current.petNames });
      if (route.to === "search") {
        trackFunnel("voice", "voice_search");
        router.push(searchRoute(String(routeText || words).trim()));
        return;
      }
      if (refs.current.logBlocked) {
        setStayed(refs.current.logBlocked);
        return;
      }
      trackFunnel("voice", "voice_log");
      router.push({ pathname: "/quick-add", params: { text: words, ...(how === "conversation" ? { conversation: "1" } : { review: "1" }) } });
    },
    [router],
  );

  // ── Conversation ────────────────────────────────────────────────────────────────────────────────────────────────────
  // convo: null, or { phase: "speaking" | "listening" | "thinking" | "paused", round } ; lines: what each side said, shown as a chat.
  const [convo, setConvo] = useState(null);
  const convoRef = useRef(null);
  // Cartesia's managed voice agent (full-duplex call), when the server has it on: set on the token once that call is
  // open, cleared on pause/end. `token.agentMode` (not cleared on pause) is what a resume checks to call back in.
  const agentCallRef = useRef(null);
  const [lines, setLines] = useState([]);
  const linesRef = useRef([]);
  const sound = useRef(null);
  const addLine = (who, text) => {
    if (!text) return;
    linesRef.current = [...linesRef.current, { who, text }];
    setLines(linesRef.current);
  };
  const clearLines = () => {
    linesRef.current = [];
    setLines([]);
  };
  const setPhase = (token, phase) => {
    if (convoRef.current !== token) return;
    token.phase = phase;
    setConvo({ phase, round: token.round, ready: !!token.ready, agentMode: !!token.agentMode });
  };

  // ── The live line (phone-call mode) ──
  const clearTurnTimers = (token) => {
    clearTimeout(token?.grace);
    clearTimeout(token?.noAnswer);
  };
  const closeLine = (token) => {
    if (!token) return;
    clearTurnTimers(token);
    const line = token.line;
    token.line = null;
    token.lineReady = null;
    line?.close();
  };
  // Opens the line in the background (while PawPi speaks). Only with live voice and the audio module in this build;
  // otherwise each turn is its own take, as before.
  const openLine = (token) => {
    if (!token || token.lineReady) return;
    const { info, language, petNames: names, petId } = refs.current;
    if (!info.live || !info.voice || !loadLiveAudio()) return;
    const line = createLiveLine({
      language,
      keyterms: names,
      petId,
      onWords: (words) => {
        if (convoRef.current !== token || token.phase !== "listening") return;
        writeSaid(join(base.current, words));
        clearTimeout(token.grace);
        if (words) clearTimeout(token.noAnswer);
      },
      onTurnEnd: (words) => {
        if (convoRef.current !== token || token.phase !== "listening" || !words) return;
        writeSaid(join(base.current, words));
        clearTimeout(token.grace);
        token.grace = setTimeout(() => endLineTurn(token), LINE_GRACE_MS);
      },
      // The line dropped: pause (a tap opens a new one).
      onDrop: () => {
        if (token.line !== line) return;
        token.line = null;
        token.lineReady = null;
        if (convoRef.current === token && token.phase === "listening") pauseConversation(token);
      },
    });
    token.line = line;
    token.lineReady = line.open().then((ok) => {
      if (!ok && token.line === line) {
        token.line = null;
        token.lineReady = null;
      }
      return ok;
    });
  };
  // The owner's turn on the line is over: the microphone goes off (the line stays), PawPi answers.
  const endLineTurn = async (token) => {
    if (convoRef.current !== token || token.phase !== "listening") return;
    clearTurnTimers(token);
    setPhase(token, "thinking");
    await token.line?.hold();
    if (convoRef.current !== token) return;
    token.phase = "listening"; // afterTurn reads this turn's words
    afterTurn(token, newWords(saidRef.current, base.current));
  };

  const listenTurn = (token) => {
    if (convoRef.current !== token) return;
    setPhase(token, "listening");
    base.current = saidRef.current;
    const take = () =>
      refs.current.voice.start({ base: saidRef.current, language: refs.current.language, autoStop: true, pauseMs: TURN_PAUSE_MS });
    const ready = token.lineReady;
    if (!ready) {
      take();
      return;
    }
    ready.then(async (ok) => {
      if (convoRef.current !== token || token.phase !== "listening") return;
      if (ok && token.line && (await token.line.listen())) {
        if (convoRef.current !== token || token.phase !== "listening") return;
        clearTimeout(token.noAnswer);
        token.noAnswer = setTimeout(() => endLineTurn(token), NO_ANSWER_MS);
        return;
      }
      // No line after all: this conversation goes on one take per turn.
      closeLine(token);
      take();
    });
  };
  const speakThen = async (token, line, next) => {
    if (convoRef.current !== token) return;
    setPhase(token, "speaking");
    addLine("pawpi", line);
    // While PawPi speaks, the next turn's live line is asked for, so listening starts the moment it stops. Only when it
    // will listen next: a live line counts as a take.
    if (next === listenTurn && !token.lineReady) refs.current.voice.prefetch?.({ language: refs.current.language });
    await sayLine({
      text: line,
      locale: refs.current.language,
      petId: refs.current.petId,
      speak: refs.current.info.speak,
      current: sound,
      cancelled: () => convoRef.current !== token || token.phase === "paused",
      // On the live line the microphone comes back right after: the audio session must stay able to record.
      keepMic: !!token.line,
    });
    if (convoRef.current === token && token.phase !== "paused") next?.(token);
  };
  // Tats: no answer for a while, or leaving the tab or the app, pauses the conversation: the microphone and PawPi's voice
  // stop (nothing more is spent), the chat stays, and a tap picks it up again. Words said before the pause are kept.
  const pauseConversation = (token) => {
    if (!token || convoRef.current !== token || token.phase === "paused") return;
    setPhase(token, "paused");
    stopQuestion(sound);
    // The live call has no "hold": a tap mid-call hangs up. "Seguir hablando" calls back in (a fresh call).
    if (token.agentCall) {
      const call = token.agentCall;
      token.agentCall = null;
      agentCallRef.current = null;
      call.close();
      return;
    }
    // The line closes (nothing is billed while paused); its words so far are already in `said`.
    closeLine(token);
    if (refs.current.voice.active) refs.current.voice.stop();
  };
  // Tats: when PawPi has what it needs, the conversation stops (mic off) instead of closing, and the owner picks: log it
  // ("Anotar esto"), keep talking, or discard. Nothing opens by itself.
  const readyConversation = (token) => {
    if (!token || convoRef.current !== token) return;
    token.ready = true;
    if (token.phase === "paused") setPhase(token, "paused");
    else pauseConversation(token);
  };
  const resumeConversation = (token) => {
    if (!token || convoRef.current !== token || token.phase !== "paused") return;
    setStayed(null);
    if (token.agentMode) {
      startAgentConversation(token);
      return;
    }
    if (token.ready) {
      // "Seguir hablando" after PawPi was done: a few more turns are allowed and PawPi listens again.
      token.ready = false;
      token.limit = token.round + MAX_ROUNDS;
      // What was said is already answered: only new words count from here.
      base.current = saidRef.current;
    }
    openLine(token);
    // PawPi's answer that arrived during the pause is said now.
    const waiting = token.resumeWith;
    if (waiting) {
      token.resumeWith = null;
      speakThen(token, waiting.say, waiting.done ? readyConversation : listenTurn);
      return;
    }
    // Words said just before the pause count as the answer.
    if (newWords(saidRef.current, base.current)) {
      token.phase = "listening";
      afterTurn(token, newWords(saidRef.current, base.current));
      return;
    }
    listenTurn(token);
  };
  // One conversation, counted when it ends: how it ended, how many turns the owner took, whether any turn was typed.
  // No words, no topic, no pet — this is what shows where conversations stall, and nothing more (Tats, 2026-12-14).
  const countConversation = (token, ending) => {
    if (!token || token.counted) return;
    token.counted = true;
    const n = linesRef.current.filter((l) => l.who === "you").length;
    const turns = n === 0 ? "0" : n === 1 ? "1" : n <= 3 ? "2-3" : n <= 6 ? "4-6" : "7+";
    track("voice_convo", { ending, turns, typed: !!token.typed });
  };
  const endConversation = () => {
    closeLine(convoRef.current);
    agentCallRef.current?.close();
    agentCallRef.current = null;
    convoRef.current = null;
    setConvo(null);
    stopQuestion(sound);
  };
  // The whole conversation goes to Quick add ("PawPi: …" questions and the owner's answers), which reads it and shows
  // the form; search or log is decided on the owner's words only.
  const finishConversation = (token) => {
    if (convoRef.current !== token) return;
    const you = t("voiceHome.convo.you");
    const transcript = linesRef.current.map((l) => (l.who === "pawpi" ? `PawPi: ${l.text}` : `${you}: ${l.text}`)).join("\n");
    const ownerWords = linesRef.current.filter((l) => l.who === "you").map((l) => l.text).join(" ");
    countConversation(
      token,
      !ownerWords.trim()
        ? "discarded"
        : routeSpoken(ownerWords, { petNames: refs.current.petNames }).to === "search"
          ? "search"
          : "form",
    );
    endConversation();
    clearLines();
    writeSaid("");
    if (ownerWords.trim()) deliver(transcript, "conversation", ownerWords);
  };
  const startConversation = () => {
    stopQuestion(sound);
    const token = { round: 0, phase: "speaking" };
    convoRef.current = token;
    writeSaid("");
    clearLines();
    setStayed(null);
    // Cartesia's managed voice agent (full-duplex, the server's own STT+LLM+TTS): takes over the whole call. Falls back
    // to the per-turn flow below when the server doesn't have it on, or the call itself fails to open.
    if (refs.current.info.voiceAgent) {
      startAgentConversation(token);
      return;
    }
    // The line opens while PawPi works out how to open the conversation.
    openLine(token);
    openConversation(token);
  };
  // One call on Cartesia's managed voice agent: the server's own STT+LLM+TTS, full duplex, like a phone line. Same
  // `lines`/`convo` state as the per-turn flow, so the rest of the screen (and Quick add after it) needs no change.
  const startAgentConversation = (token) => {
    token.agentMode = true;
    setPhase(token, "thinking");
    const call = createAgentCall({
      language: refs.current.language,
      petId: refs.current.petId,
      onLine: (who, text) => {
        if (convoRef.current === token) addLine(who, text);
      },
      onPhase: (phase) => setPhase(token, phase),
      onDrop: () => {
        if (convoRef.current === token) pauseConversation(token);
      },
    });
    token.agentCall = call;
    agentCallRef.current = call;
    call.open().then((ok) => {
      if (convoRef.current !== token || token.agentCall !== call) return;
      if (ok) {
        setPhase(token, "listening");
        return;
      }
      // The call could not open (server off, offline, busy): fall back to the per-turn flow for this conversation.
      token.agentMode = false;
      token.agentCall = null;
      agentCallRef.current = null;
      openLine(token);
      openConversation(token);
    });
  };
  // PawPi SPEAKS FIRST, and the opening comes from the server (Claude with the pet's file), not from a fixed string:
  // it greets the owner by first name, says what the file is missing and recommends where to start, then asks (Tats,
  // 2026-12-14: "it should tell the user what to tell PawPi"). Without it — no pet yet, offline, limit reached, model
  // down — the plain question is still asked, so tapping always gets an answer.
  const openConversation = async (token) => {
    const plain = t("voiceHome.convo.ask", { name: refs.current.name });
    if (!refs.current.petId) {
      speakThen(token, plain, listenTurn);
      return;
    }
    setPhase(token, "thinking");
    const opening = await requestConverseOpening({
      petId: refs.current.petId,
      locale: refs.current.language,
      today: getLocalPostDateString(),
    });
    if (convoRef.current !== token || token.phase === "paused") return;
    speakThen(token, opening?.ok ? opening.say : plain, listenTurn);
  };
  // One conversation turn ended: PawPi answers. The server (Claude + the pet's file) says the next question, or closes.
  // `added` is the owner's turn, however it arrived: what the take heard, or what they typed into the composer.
  const afterTurn = async (token, added) => {
    if (refs.current.voice.problem) {
      countConversation(token, "abandoned");
      endConversation();
      return;
    }
    if (!added) {
      // No answer: pause (no more listening, nothing spent) until a tap picks it up, or "See the form" ends it.
      if (token.round === 0) speakThen(token, t("voiceHome.convo.notHeard"), pauseConversation);
      else pauseConversation(token);
      return;
    }
    addLine("you", added);
    // A search needs no interview.
    if (token.round === 0 && routeSpoken(added, { petNames: refs.current.petNames }).to === "search") {
      finishConversation(token);
      return;
    }
    // After the plain "¿Algo más?" (no server answer), "no / eso es todo" ends it.
    if (token.plainMore && (doneReply(added) || endsWithDone(added) !== null)) {
      readyConversation(token);
      return;
    }
    token.round += 1;
    if (token.round > (token.limit ?? MAX_ROUNDS)) {
      readyConversation(token);
      return;
    }
    setPhase(token, "thinking");
    const reply = refs.current.petId
      ? await requestConverseTurn({
          petId: refs.current.petId,
          locale: refs.current.language,
          today: getLocalPostDateString(),
          turns: linesRef.current.map((l) => ({ who: l.who === "you" ? "owner" : "pawpi", text: l.text })),
        })
      : { ok: false };
    if (convoRef.current !== token) return;
    const next = reply.ok ? { say: reply.say, done: !!reply.done } : { say: t("voiceHome.convo.more"), done: false };
    token.plainMore = !reply.ok;
    // Paused while PawPi was thinking: the answer waits for the tap that resumes.
    if (token.phase === "paused") {
      token.resumeWith = next;
      return;
    }
    speakThen(token, next.say, next.done ? readyConversation : listenTurn);
  };

  // ── Voice note ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const takeKind = useRef(null); // "note" | "conversation" for the take in progress
  const startNoteTake = () => {
    setStayed(null);
    takeKind.current = "note";
    base.current = saidRef.current;
    refs.current.voice.start({ base: saidRef.current, language: refs.current.language, autoStop: false });
  };
  const sendNote = () => {
    const words = saidRef.current.trim();
    if (!words || voice.active) return;
    writeSaid("");
    deliver(words, "note");
  };

  // Send on the composer. While PawPi is waiting for the owner (listening, or paused because nothing was heard), what
  // they typed IS their turn, so the conversation carries on in writing; otherwise it is a note and goes to the form.
  // The live line is closed first so it cannot answer the same turn a second time, and reopened for the next one.
  const sendDraft = () => {
    const token = convoRef.current;
    if (!token) {
      sendNote();
      return;
    }
    // The live call has no way to inject a typed turn mid-call (Cartesia's protocol speaks and listens; it doesn't read
    // text). The composer stays disabled for the whole call (see `answering` below).
    if (token.agentMode) return;
    const words = typed.trim();
    if (!words || voice.active) return;
    // PawPi is still talking or thinking: the answer would arrive before its question. Nothing is lost — the words stay
    // in the box and Send works again the moment it is listening.
    if (token.phase !== "listening" && token.phase !== "paused") return;
    token.typed = true;
    closeLine(token);
    setTyped("");
    writeSaid("");
    base.current = "";
    token.phase = "listening";
    openLine(token);
    afterTurn(token, words);
  };

  // A take ended: a note waits for more (or sends on "enviar"); a conversation answers.
  const wasActive = useRef(false);
  useEffect(() => {
    if (voice.active) {
      wasActive.current = true;
      return;
    }
    if (!wasActive.current) return;
    wasActive.current = false;
    if (!focused.current) return;
    const token = convoRef.current;
    if (token && token.phase === "listening") {
      afterTurn(token, newWords(saidRef.current, base.current));
      return;
    }
    if (takeKind.current === "note") {
      const kept = endsWithSend(saidRef.current);
      if (kept !== null) {
        writeSaid(kept);
        sendNote();
      }
    }
  });

  // Leaving the tab pauses a conversation (back on the tab, a tap resumes it) and drops a voice note's take in progress:
  // nothing is sent and nothing opens later on another tab.
  const cancel = voice.cancel;
  useEffect(() => {
    if (isFocused) return;
    if (convoRef.current) pauseConversation(convoRef.current);
    else {
      stopQuestion(sound);
      cancel();
    }
  }, [isFocused, cancel]);
  // The app going to the background (another app, the lock screen) pauses a conversation too.
  useEffect(() => {
    const sub = AppState.addEventListener?.("change", (state) => {
      if (state !== "active" && convoRef.current) pauseConversation(convoRef.current);
    });
    return () => sub?.remove?.();
  }, []);
  useEffect(() => () => stopQuestion(sound), []);

  const loading = !info.known;
  // Why the button can't start, or null. No pet (or a view-only pet) does not block: voice can still search.
  const blocked = loading ? "loading" : !info.enabled ? "disabled" : !online ? "offline" : null;

  // Consent once, then `then()`. A ref so a second tap before the lookup ends does nothing.
  const [asking, setAsking] = useState(false);
  const afterConsent = useRef(null);
  const checking = useRef(false);
  const withConsent = async (then) => {
    if (checking.current) return false;
    checking.current = true;
    voice.clearProblem();
    try {
      if (await hasVoiceConsent(userId, mode)) {
        then();
        return true;
      }
      afterConsent.current = then;
      setAsking(true);
    } catch {
      afterConsent.current = then;
      setAsking(true);
    } finally {
      checking.current = false;
    }
    return false;
  };
  const allow = async () => {
    setAsking(false);
    try {
      await grantVoiceConsent(userId, mode);
    } catch {
      // not remembered this time; they just agreed, so it still starts
    }
    const then = afterConsent.current;
    afterConsent.current = null;
    then?.();
  };

  // The big circle: the spoken conversation. A tap starts it, and mid-conversation a tap resumes a paused one, ends
  // PawPi's line (it listens straight away) or ends your turn now.
  const onMic = async () => {
    // Mid-conversation: a tap resumes a paused one, ends PawPi's line (it listens straight away) or ends your turn now.
    if (convoRef.current) {
      if (convoRef.current.phase === "paused") {
        if (!voice.active && !blocked) resumeConversation(convoRef.current);
        return;
      }
      // On a live call: a tap hangs up (pauses). There is no "I'm done, answer now" on Cartesia's own turn-taking.
      if (convoRef.current.agentMode) {
        pauseConversation(convoRef.current);
        return;
      }
      // On the line: a tap means "I'm done", PawPi answers now.
      if (convoRef.current.line && convoRef.current.phase === "listening") {
        endLineTurn(convoRef.current);
        return;
      }
      if (voice.active) voice.stop();
      else if (convoRef.current.phase === "speaking") stopQuestion(sound);
      return;
    }
    if (voice.active) {
      voice.stop();
      return;
    }
    if (blocked) return;
    if (!voice.available) {
      router.push("/quick-add");
      return;
    }
    await withConsent(startConversation);
  };
  const press = useRef(null);
  const onNotePressIn = async () => {
    if (convoRef.current) return;
    if (voice.active) {
      press.current = { pause: true };
      return;
    }
    if (blocked) return;
    if (!voice.available) {
      router.push("/quick-add");
      return;
    }
    const current = { at: Date.now(), started: false };
    press.current = current;
    await withConsent(() => {
      current.started = true;
      startNoteTake();
      // Let go (after a hold) before the take had started: it ends as soon as it starts.
      if (current.released && current.held) refs.current.voice.stop();
    });
  };
  const onNotePressOut = () => {
    const current = press.current;
    press.current = null;
    if (!current) return;
    if (current.pause) {
      voice.stop();
      return;
    }
    current.released = true;
    current.held = Date.now() - current.at >= HOLD_MS;
    if (current.held && current.started) voice.stop();
  };

  // Seconds in one take: the server's cap when it records, the phone's dictation cap otherwise.
  const seconds = info.voice ? info.maxSeconds : Math.round(MAX_RECORDING_MS / 1000);
  const dailyTakes = info.voice && info.dailyTakes ? info.dailyTakes : null;

  return {
    voice,
    mode,
    provider: info.voiceProvider,
    blocked,
    logBlocked,
    stayed,
    petName: pet?.name || "",
    seconds,
    dailyTakes,
    asking,
    onMic,
    onNotePressIn,
    onNotePressOut,
    allow,
    notNow: () => {
      afterConsent.current = null;
      setAsking(false);
    },
    said,
    // The composer, whichever source it is reading: its words, how to change them, and what Send does with them.
    draft: convo ? typed : said,
    editDraft: (text) => {
      const next = String(text || "").slice(0, MAX_TEXT_LENGTH);
      if (convoRef.current) setTyped(next);
      else if (!voice.active) writeSaid(next);
    },
    clearDraft: () => (convoRef.current ? setTyped("") : !voice.active && writeSaid("")),
    sendDraft,
    // Typing answers PawPi instead of logging a note: the composer says so, and Send carries the turn. Disabled for the
    // whole live call (Cartesia's protocol has no way to take a typed turn mid-call).
    answering: !convo?.agentMode && (convo?.phase === "listening" || convo?.phase === "paused"),
    convo,
    lines,
    // The words of the turn in progress (a conversation shows them under the status line). The live call has no
    // interim transcript of its own turn (Cartesia's protocol gives a turn's final text only once it has ended).
    liveText: !convo?.agentMode && convo?.phase === "listening" ? newWords(said, base.current) : "",
    // A paused conversation with something said: "See the form" ends it and opens the form with what it has.
    canFinish: convo?.phase === "paused" && lines.some((l) => l.who === "you"),
    finishPaused: () => convoRef.current && finishConversation(convoRef.current),
    paused: convo?.phase === "paused",
    resumePaused: () => convoRef.current && resumeConversation(convoRef.current),
    // Cancelar: stop and throw away the take in progress (and the conversation). Nothing opens.
    cancelTake: () => {
      if (convoRef.current) {
        countConversation(convoRef.current, "discarded");
        endConversation();
        clearLines();
        writeSaid("");
        cancel();
        return;
      }
      cancel();
    },
    openSearch: () => router.push({ pathname: "/service/discover", params: { all: "1" } }),
  };
}

function MicButton({ tab }) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const { voice, blocked } = tab;
  const busy = voice.status === "starting" || voice.status === "transcribing";
  const disabled = (!!blocked && !voice.active && !tab.convo) || busy;

  // The ring around the button is alive (Tats: "like a heartbeat, so it's not static"): it breathes while the owner
  // talks (a voice note, or a conversation's turn, also on the live line where voice.listening stays false), more slowly
  // while PawPi speaks or thinks, and beats a little each time new words come in. Under Reduce Motion it stays still
  // (the icon and the words change too).
  const phase = tab.convo?.phase;
  const hearing = voice.listening || phase === "listening";
  const breathing = !reduceMotion && (hearing || phase === "speaking" || phase === "thinking");
  const half = hearing ? 650 : 1100;
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!breathing) {
      pulse.setValue(0);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: half, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: half, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [breathing, half, pulse]);
  // A beat when the words grow: a quick swell and settle, like the voice pushing the ring.
  const beat = useRef(new Animated.Value(0)).current;
  const heard = hearing ? String(tab.said || "").length : 0;
  useEffect(() => {
    if (reduceMotion || !heard) return;
    Animated.sequence([
      Animated.timing(beat, { toValue: 1, duration: 120, useNativeDriver: true }),
      Animated.timing(beat, { toValue: 0, duration: 380, useNativeDriver: true }),
    ]).start();
  }, [heard, reduceMotion, beat]);
  const ringScale = Animated.add(
    pulse.interpolate({ inputRange: [0, 1], outputRange: [1, hearing ? 1.1 : 1.05] }),
    beat.interpolate({ inputRange: [0, 1], outputRange: [0, 0.06] }),
  );
  // While the owner talks the button itself swells a touch too, so the whole circle feels like it is listening.
  const micScale = breathing && hearing ? pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.03] }) : 1;

  const paused = tab.convo?.phase === "paused";
  const label = paused ? t("voiceHome.convo.resumeLabel") : voice.active ? t("voiceHome.stopLabel") : t("voiceHome.startLabel");

  return (
    <View style={{ alignItems: "center", justifyContent: "center", height: MIC_SIZE + 40 }}>
      {(voice.active || (!!tab.convo && !paused)) && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: MIC_SIZE + 32,
            height: MIC_SIZE + 32,
            borderRadius: (MIC_SIZE + 32) / 2,
            backgroundColor: COLORS.peach,
            transform: [{ scale: ringScale }],
          }}
        />
      )}
      <Animated.View style={{ transform: [{ scale: micScale }] }}>
        <TouchableOpacity
          testID="voice-tab-mic"
          onPress={tab.onMic}
          disabled={disabled}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled, busy }}
          style={{
            width: MIC_SIZE,
            height: MIC_SIZE,
            borderRadius: MIC_SIZE / 2,
            backgroundColor: COLORS.coral,
            alignItems: "center",
            justifyContent: "center",
            opacity: disabled && !busy ? 0.45 : 1,
          }}
        >
          {busy ? (
            <ActivityIndicator testID="voice-tab-busy" size="large" color={COLORS.cream} />
          ) : (
            // The PawPi paw, cream on coral (an approved pairing), not a microphone. 60 wide in a 132 circle keeps the
            // brand's clear space (1X = 25% of the mark width) inside the circle.
            <View testID="voice-tab-paw">
              <PawMark size={PAW_SIZE} color={COLORS.cream} accessibilityLabel="" />
            </View>
          )}
        </TouchableOpacity>
      </Animated.View>
    </View>
  );
}

function StatusLine({ tab }) {
  const { t } = useTranslation();
  const { voice, blocked } = tab;
  let line;
  let testID = "voice-tab-status";
  if (tab.convo?.phase === "paused") {
    line = t(tab.convo.ready ? "voiceHome.convo.ready" : "voiceHome.convo.paused");
    testID = "voice-tab-paused";
  } else if (tab.convo?.phase === "speaking")
    line = t(tab.convo.agentMode ? "voiceHome.convo.callSpeaking" : "voiceHome.convo.speaking");
  else if (tab.convo?.phase === "thinking") line = t("voiceHome.convo.thinking");
  else if (tab.convo && voice.status === "transcribing") line = t("voiceHome.convo.thinking");
  else if (tab.convo?.agentMode && tab.convo.phase === "listening") line = t("voiceHome.convo.callListening");
  else if (tab.convo && (voice.listening || tab.convo.phase === "listening")) line = t("voiceHome.convo.listening");
  else if (voice.status === "transcribing") line = t("voiceHome.transcribing");
  else if (voice.status === "starting") line = t("voiceHome.starting");
  // Nothing above matched, so any take still running is a voice note from the composer.
  else if (voice.listening)
    line =
      typeof voice.secondsLeft === "number"
        ? t("voiceHome.listeningLeft", { count: voice.secondsLeft })
        : t("voiceHome.note.listening");
  else if (voice.problem) {
    line = t(`smartEntry.voice.${voice.problem}`);
    testID = `voice-tab-problem-${voice.problem}`;
  } else if (tab.stayed) {
    line = t(`voiceHome.${tab.stayed}`);
    testID = `voice-tab-stayed-${tab.stayed}`;
  } else if (blocked && blocked !== "loading") {
    line = blocked === "disabled" ? t("smartEntry.problem.disabled") : t(`voiceHome.${blocked}`);
    testID = `voice-tab-blocked-${blocked}`;
  }
  // The one line on an idle screen, and the whole offer: tap the circle, hold the microphone, or type. No choice to make.
  else line = t("voiceHome.composer.hint");

  const settings = voice.problem === "permission" || voice.problem === "unavailable";
  return (
    <View style={{ alignItems: "center", gap: SPACING.xs, minHeight: 44 }}>
      <Text
        testID={testID}
        accessibilityLiveRegion="polite"
        style={[TYPE.headline, { color: COLORS.warmBrown, textAlign: "center" }]}
      >
        {line}
      </Text>
      {!!tab.convo && tab.liveText ? (
        <Text
          testID="voice-tab-live-text"
          numberOfLines={4}
          style={[TYPE.body, { color: COLORS.mutedBrown, textAlign: "center", paddingHorizontal: SPACING.lg }]}
        >
          {tab.liveText}
        </Text>
      ) : null}
      {settings && (
        <TouchableOpacity
          testID="voice-tab-open-settings"
          accessibilityRole="link"
          onPress={() => {
            try {
              Linking.openSettings()?.catch?.(() => {});
            } catch {
              // no settings screen to open
            }
          }}
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "800", textDecorationLine: "underline" }]}>
            {t("smartEntry.voice.openSettings")}
          </Text>
        </TouchableOpacity>
      )}
      {/* No pet / view-only pet: voice still searches; say that logging needs a pet (once, not over another line). */}
      {!!tab.logBlocked && !tab.stayed && !voice.active && !blocked && (
        <Text testID={`voice-tab-lognote-${tab.logBlocked}`} style={[TYPE.callout, { color: COLORS.mutedBrown, textAlign: "center" }]}>
          {t(`voiceHome.${tab.logBlocked}`)}
        </Text>
      )}
    </View>
  );
}

// Conversación · Nota de voz · Escribir: how this tab takes what the owner wants to log. All three end in the form.
// The composer, always on screen: type a message, hold the microphone for a voice note, Send. Everything said out loud
// lands in the same box, live and editable, so a voice note can be corrected by hand before it is sent.
//
// Send does whatever the thread is waiting for: it answers PawPi's question mid-conversation, and logs what was written
// otherwise. One button, because the owner already said what they meant by writing it.
function Composer({ tab }) {
  const { t } = useTranslation();
  const { voice } = tab;
  const canSend = !!tab.draft.trim() && !voice.active && (!tab.convo || tab.answering);
  const holding = voice.active;
  // Mid-conversation the big circle is the microphone; holding a second one would start a take against it.
  const canHold = !tab.convo;
  return (
    <View testID="voice-tab-note" style={[card, { gap: SPACING.sm }]}>
      <TextInput
        testID="voice-tab-transcript"
        value={tab.draft}
        onChangeText={tab.editDraft}
        editable={!voice.active}
        multiline
        maxLength={MAX_TEXT_LENGTH}
        placeholder={t(holding ? "voiceHome.note.placeholder" : "voiceHome.composer.placeholder")}
        placeholderTextColor={COLORS.mutedBrown}
        accessibilityLabel={t("voiceHome.note.transcriptLabel")}
        style={[TYPE.body, { minHeight: 72, textAlignVertical: "top", color: COLORS.warmBrown }]}
      />
      <View style={{ flexDirection: "row", gap: SPACING.sm, alignItems: "center" }}>
        <TouchableOpacity
          testID="voice-tab-note-hold"
          onPressIn={tab.onNotePressIn}
          onPressOut={tab.onNotePressOut}
          disabled={!canHold}
          accessibilityRole="button"
          accessibilityLabel={t(holding ? "voiceHome.note.pauseLabel" : "voiceHome.note.startLabel")}
          accessibilityHint={holding ? undefined : t("voiceHome.note.hint")}
          accessibilityState={{ busy: holding, disabled: !canHold }}
          style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            opacity: canHold ? 1 : 0.4,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1.5,
            borderColor: holding ? COLORS.coral : MATERIALS.hairline,
            backgroundColor: holding ? COLORS.peach : MATERIALS.surface,
          }}
        >
          <Mic size={22} color={COLORS.coral} />
        </TouchableOpacity>
        {!!tab.draft && (
          <TouchableOpacity
            testID="voice-tab-clear"
            onPress={tab.clearDraft}
            disabled={voice.active}
            accessibilityRole="button"
            style={{ minHeight: 48, paddingHorizontal: SPACING.md, justifyContent: "center" }}
          >
            <Text style={[TYPE.subhead, { color: COLORS.warmBrown, fontWeight: "700", textDecorationLine: "underline" }]}>{t("voiceHome.note.clear")}</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          testID="voice-tab-send"
          onPress={tab.sendDraft}
          disabled={!canSend}
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSend }}
          style={{
            flex: 1,
            minHeight: 48,
            flexDirection: "row",
            gap: SPACING.xs,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: RADIUS.chip,
            backgroundColor: COLORS.coral,
            opacity: canSend ? 1 : 0.5,
          }}
        >
          <Send size={18} color="#FFF" />
          <Text style={[TYPE.headline, { color: "#FFF", fontWeight: "800" }]}>
            {t(tab.answering ? "voiceHome.composer.answer" : "voiceHome.note.send")}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

// The thread: what PawPi said and what you said, as a chat. It stays on screen once the conversation ends, until the
// form is opened or it is discarded, so the owner can read back what they told PawPi.
function ConversationLines({ tab }) {
  const { t } = useTranslation();
  if (tab.lines.length === 0) return null;
  return (
    <View testID="voice-tab-convo" style={{ gap: SPACING.sm }}>
      {tab.lines.map((line, i) => {
        const mine = line.who === "you";
        return (
          <View
            // eslint-disable-next-line react/no-array-index-key -- lines only grow; the index is stable
            key={i}
            testID={`voice-tab-line-${line.who}`}
            accessibilityLabel={`${mine ? t("voiceHome.convo.you") : "PawPi"}: ${line.text}`}
            style={{
              alignSelf: mine ? "flex-end" : "flex-start",
              maxWidth: "85%",
              backgroundColor: mine ? COLORS.peach : MATERIALS.surface,
              borderRadius: RADIUS.card,
              borderWidth: mine ? 0 : 1,
              borderColor: MATERIALS.hairline,
              paddingHorizontal: SPACING.md,
              paddingVertical: SPACING.sm,
            }}
          >
            <Text style={[TYPE.body, { color: COLORS.warmBrown }]}>{line.text}</Text>
          </View>
        );
      })}
    </View>
  );
}


const card = {
  backgroundColor: MATERIALS.surface,
  borderRadius: RADIUS.card,
  borderWidth: 1,
  borderColor: MATERIALS.hairline,
  padding: SPACING.lg,
};

function CanRow({ icon: Icon, title, body, last }) {
  return (
    <View
      style={{
        flexDirection: "row",
        gap: SPACING.md,
        paddingVertical: SPACING.md,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: MATERIALS.hairline,
      }}
    >
      <Icon size={20} color={COLORS.coral} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>{title}</Text>
        <Text style={[TYPE.callout, { color: COLORS.mutedBrown }]}>{body}</Text>
      </View>
    </View>
  );
}

function VoiceTabContent() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const tab = useVoiceTab();
  const name = tab.petName || t("voiceHome.yourPet");
  // Tats: the screen must not grow endlessly. Once something was saved by voice, the examples fold to one line.
  const [hasSaved, setHasSaved] = useState(false);
  const [canOpen, setCanOpen] = useState(false);
  const showCan = !hasSaved || canOpen;

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      {/* Keyboard-aware: the voice note's words can be edited by hand. */}
      <KeyboardAwareScrollView
        testID="voice-tab"
        // Scroll behind the translucent iOS tab bar; the native tab controller insets the last row.
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingTop: insets.top + SPACING.xl,
          paddingHorizontal: SPACING.xl,
          // Android: room for the raised Voz circle, which reaches above the bar (it half covered "Cancelar").
          paddingBottom: SPACING.xxxl + (Platform.OS === "android" ? VOZ_ANDROID_OVERHANG : 0),
          gap: SPACING.lg,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ alignItems: "center", gap: SPACING.xs }}>
          <Text accessibilityRole="header" style={[TYPE.title, { color: COLORS.warmBrown, textAlign: "center" }]}>
            {t("voiceHome.title")}
          </Text>
          <Text style={[TYPE.callout, { color: COLORS.mutedBrown, textAlign: "center" }]}>{t("voiceHome.subtitle")}</Text>
        </View>

        <MicButton tab={tab} />
        <StatusLine tab={tab} />
        <ConversationLines tab={tab} />
        <Composer tab={tab} />
        {tab.canFinish && (
          <TouchableOpacity
            testID="voice-tab-convo-finish"
            onPress={tab.finishPaused}
            accessibilityRole="button"
            style={{
              alignSelf: "center",
              minHeight: 44,
              paddingHorizontal: SPACING.xl,
              justifyContent: "center",
              borderRadius: RADIUS.chip,
              backgroundColor: COLORS.coral,
            }}
          >
            <Text style={[TYPE.headline, { color: COLORS.cream }]}>{t("voiceHome.convo.finish")}</Text>
          </TouchableOpacity>
        )}
        {tab.paused && (
          <TouchableOpacity
            testID="voice-tab-convo-resume"
            onPress={tab.resumePaused}
            accessibilityRole="button"
            style={{
              alignSelf: "center",
              minHeight: 44,
              paddingHorizontal: SPACING.xl,
              justifyContent: "center",
              borderRadius: RADIUS.chip,
              borderWidth: 1.5,
              borderColor: COLORS.coral,
              backgroundColor: MATERIALS.surface,
            }}
          >
            <Text style={[TYPE.headline, { color: COLORS.coral }]}>{t("voiceHome.convo.keepTalking")}</Text>
          </TouchableOpacity>
        )}
        {(tab.voice.active || !!tab.convo) && (
          <TouchableOpacity
            testID="voice-tab-cancel"
            onPress={tab.cancelTake}
            accessibilityRole="button"
            accessibilityLabel={t("voiceHome.cancelLabel")}
            hitSlop={{ top: 8, bottom: 8, left: 16, right: 16 }}
            style={{
              alignSelf: "center",
              minHeight: 44,
              paddingHorizontal: SPACING.xl,
              justifyContent: "center",
              borderRadius: RADIUS.chip,
              borderWidth: 1.5,
              borderColor: MATERIALS.hairline,
              backgroundColor: MATERIALS.surface,
            }}
          >
            <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>
              {t(tab.paused ? "voiceHome.convo.discard" : "voiceHome.cancel")}
            </Text>
          </TouchableOpacity>
        )}

        {/* What was said and not saved yet (drafts), and what was saved (history). */}
        <QuickAddEntries onSaved={setHasSaved} />

        <View testID="voice-tab-can" style={card}>
          {hasSaved ? (
            <TouchableOpacity
              testID="voice-tab-can-toggle"
              onPress={() => setCanOpen((v) => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: canOpen }}
              style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 }}
            >
              <Text style={[TYPE.overline, { color: COLORS.mutedBrown }]}>{t("voiceHome.canTitle").toUpperCase()}</Text>
              {canOpen ? <ChevronUp size={20} color={COLORS.mutedBrown} /> : <ChevronDown size={20} color={COLORS.mutedBrown} />}
            </TouchableOpacity>
          ) : (
            <Text style={[TYPE.overline, { color: COLORS.mutedBrown }]}>{t("voiceHome.canTitle").toUpperCase()}</Text>
          )}
          {showCan && (
            <>
              <CanRow icon={ClipboardList} title={t("voiceHome.logTitle")} body={t("voiceHome.logExample", { name })} />
              <CanRow icon={BellRing} title={t("voiceHome.remindTitle")} body={t("voiceHome.remindExample", { name })} />
              <CanRow icon={Stethoscope} title={t("voiceHome.vetTitle")} body={t("voiceHome.vetExample", { name })} />
            </>
          )}
          <TouchableOpacity
            testID="voice-tab-find"
            onPress={tab.openSearch}
            accessibilityRole="button"
            accessibilityLabel={t("voiceHome.findLabel")}
            style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md, paddingTop: SPACING.md, minHeight: 44 }}
          >
            <Search size={20} color={COLORS.coral} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[TYPE.headline, { color: COLORS.warmBrown }]}>{t("voiceHome.findTitle")}</Text>
              <Text style={[TYPE.callout, { color: COLORS.mutedBrown }]}>{t("voiceHome.findBody")}</Text>
            </View>
            <ChevronRight size={20} color={COLORS.mutedBrown} />
          </TouchableOpacity>
        </View>

        <View testID="voice-tab-limits" style={[card, { gap: SPACING.xs }]}>
          <Text style={[TYPE.overline, { color: COLORS.mutedBrown, marginBottom: SPACING.xs }]}>
            {t("voiceHome.limitsTitle").toUpperCase()}
          </Text>
          <Text testID="voice-tab-limit-seconds" style={[TYPE.callout, { color: COLORS.warmBrown }]}>
            {`• ${t("voiceHome.limitSeconds", { count: tab.seconds })}`}
          </Text>
          {tab.dailyTakes ? (
            <Text testID="voice-tab-limit-daily" style={[TYPE.callout, { color: COLORS.warmBrown }]}>
              {`• ${t("voiceHome.limitDaily", { count: tab.dailyTakes })}`}
            </Text>
          ) : null}
          <Text style={[TYPE.callout, { color: COLORS.warmBrown }]}>{`• ${t("voiceHome.limitReview")}`}</Text>
          <Text style={[TYPE.callout, { color: COLORS.warmBrown }]}>{`• ${t("voiceHome.limitInternet")}`}</Text>
        </View>

        <Text style={[TYPE.caption, { color: COLORS.mutedBrown, textAlign: "center" }]}>{t("smartEntry.disclaimer")}</Text>
      </KeyboardAwareScrollView>

      <Modal visible={tab.asking} animationType="slide" presentationStyle="pageSheet" onRequestClose={tab.notNow}>
        {tab.asking && <VoiceConsentScreen mode={tab.mode} provider={tab.provider} onAllow={tab.allow} onNotNow={tab.notNow} />}
      </Modal>
    </View>
  );
}

// Mounted only once the tab has been opened, like the other tabs (hooks/useHasBeenFocused): no microphone hooks and no
// reads at app launch.
export default function VoiceTab() {
  return (
    <FirstFocusGate backgroundColor={COLORS.cream}>
      <VoiceTabContent />
    </FirstFocusGate>
  );
}

// Route-level crash fallback: "Try again" / "Go home" for this tab instead of the whole-app root boundary.
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
