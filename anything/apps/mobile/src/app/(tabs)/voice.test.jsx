// The Voice tab (centre of the bar since 2026-12-10): three modes (Conversación, Nota de voz, Escribir; Tats 2026-12-12),
// consent before the first take, a search ("vets near me") opens the Services search and anything else opens Quick add,
// which reads it and shows the form; the overview and limits in EN and ES, every blocked state says why, and leaving the
// tab drops a take. The voice hooks and PawPi's spoken lines are faked: their own behaviour has its own tests.

import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, back: jest.fn() }) }));
let mockFocused = true;
jest.mock("@react-navigation/native", () => ({ useIsFocused: () => mockFocused, useFocusEffect: (fn) => require("react").useEffect(fn, [fn]) }));
jest.mock("@/components/FirstFocusGate", () => ({ FirstFocusGate: ({ children }) => children }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, key) => (key === "then" ? undefined : () => null) }));
jest.mock("react-i18next", () => {
  const mocks = {};
  return {
    useTranslation: () => {
      const lang = global.__lang || "en";
      mocks[lang] = mocks[lang] || require("@/i18n/testMock").makeReactI18nextMock(lang).useTranslation();
      return { t: mocks[lang].t, i18n: { language: lang } };
    },
  };
});
let mockPet;
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: mockPet, isLoading: false }),
  usePetProfile: () => ({ data: mockPet ? [mockPet] : [] }),
}));
let mockInfo;
jest.mock("@/hooks/useSmartEntryStatus", () => ({ useSmartEntryInfo: () => mockInfo }));
let mockOnline = true;
jest.mock("@/utils/connectivity", () => ({ useIsOnline: () => mockOnline }));
jest.mock("@/utils/auth/store", () => ({ useAuthStore: (select) => select({ auth: { user: { id: 42 } } }) }));
jest.mock("@/hooks/useAccessibilityPrefs", () => ({ useReducedMotion: () => true }));

// A controllable fake take, shared by both voice hooks.
let mockVoice;
let mockOnText;
const makeVoice = (mode) => ({
  available: true,
  mode,
  status: "idle",
  listening: false,
  active: false,
  secondsLeft: null,
  problem: null,
  start: jest.fn(),
  stop: jest.fn(),
  cancel: jest.fn(),
  prefetch: jest.fn(),
  clearProblem: jest.fn(),
});
jest.mock("@/hooks/useRecordedVoiceInput", () => ({
  useRecordedVoiceInput: ({ onText }) => {
    mockOnText = onText;
    return mockVoice.mode === "recorded" ? mockVoice : { ...mockVoice, mode: "recorded" };
  },
}));
jest.mock("@/hooks/useVoiceInput", () => ({
  MAX_RECORDING_MS: 60000,
  useVoiceInput: ({ onText }) => {
    if (mockVoice.mode === "dictation") mockOnText = onText;
    return mockVoice;
  },
}));

// Phone-call mode: the live line (utils/smartEntry/liveConversation), faked.
let mockHasLiveAudio = false;
jest.mock("@/utils/smartEntry/liveAudio", () => ({ loadLiveAudio: () => (mockHasLiveAudio ? {} : null) }));
let mockLines = [];
let mockLineOpens = true;
jest.mock("@/utils/smartEntry/liveConversation", () => ({
  createLiveLine: (handlers) => {
    const line = {
      handlers,
      open: jest.fn(async () => mockLineOpens),
      listen: jest.fn(async () => true),
      hold: jest.fn(async () => ""),
      close: jest.fn(async () => ""),
      isOpen: () => true,
    };
    mockLines.push(line);
    return line;
  },
}));
// Cartesia's managed voice agent: one full-duplex call for the whole conversation. Faked; its own protocol and audio
// wiring have their own tests (cartesiaAgentSocket.test.js, voiceAgentCall.test.js).
let mockAgentCalls = [];
let mockAgentOpens = true;
jest.mock("@/utils/smartEntry/voiceAgentCall", () => ({
  createAgentCall: (handlers) => {
    const call = {
      handlers,
      open: jest.fn(async () => mockAgentOpens),
      close: jest.fn(async () => {}),
      isOpen: () => true,
    };
    mockAgentCalls.push(call);
    return call;
  },
}));
const mockSay = jest.fn(async () => {});
const mockConverse = jest.fn();
// The opening line is its own call (no turns yet), so a test can set it without disturbing the turn-by-turn answers.
const mockOpening = jest.fn(async () => ({ ok: false, reason: "failed" }));
jest.mock("@/utils/smartEntry/api", () => ({
  ...jest.requireActual("@/utils/smartEntry/api"),
  requestConverseTurn: (...a) => mockConverse(...a),
  requestConverseOpening: (...a) => mockOpening(...a),
}));
jest.mock("@/utils/smartEntry/playAudio", () => ({ sayLine: (...a) => mockSay(...a), stopQuestion: jest.fn() }));
// How each conversation went: the only thing the tab counts, and it carries no words.
const mockTrack = jest.fn();
jest.mock("@/telemetry/track", () => ({ ...jest.requireActual("@/telemetry/track"), track: (...a) => mockTrack(...a) }));

import VoiceTab from "./voice";
import { voiceConsentKey } from "@/utils/smartEntry/voiceConsent";

const PET = { id: 7, name: "Rex", species: "dog", role: "owner" };

beforeEach(async () => {
  global.__lang = "en";
  mockPush.mockClear();
  mockFocused = true;
  mockOnline = true;
  mockPet = PET;
  mockInfo = { known: true, enabled: true, voice: true, voiceProvider: "assemblyai", maxSeconds: 60, dailyTakes: 40 };
  mockVoice = makeVoice("recorded");
  mockSay.mockClear();
  mockHasLiveAudio = false;
  mockLines = [];
  mockLineOpens = true;
  mockAgentCalls = [];
  mockAgentOpens = true;
  mockConverse.mockReset();
  mockConverse.mockResolvedValue({ ok: false, reason: "failed" });
  mockOpening.mockReset();
  mockOpening.mockResolvedValue({ ok: false, reason: "failed" });
  mockTrack.mockClear();
  await AsyncStorage.clear();
});

// Every voice_convo the tab sent, so a test can assert the counters and that no words ride along.
const convos = () => mockTrack.mock.calls.filter(([name]) => name === "voice_convo").map(([, props]) => props);

// One turn: the take listens, writes `text` (what the hook writes: everything said so far), and ends.
async function turn(screen, text) {
  setVoice(screen, { status: "listening", listening: true, active: true });
  act(() => mockOnText(text));
  await act(async () => {
    setVoice(screen, { status: "idle", listening: false, active: false });
  });
  await act(async () => {});
}
const said = () => mockSay.mock.calls.map(([arg]) => arg.text);
async function startConversation(screen) {
  await AsyncStorage.setItem(voiceConsentKey(42, "recorded"), "granted");
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-mic"));
  });
  await waitFor(() => expect(mockVoice.start).toHaveBeenCalled());
}

// A voice note is held on the composer's microphone now, not on the big circle.
const hold = (screen, event) => fireEvent(screen.getByTestId("voice-tab-note-hold"), event);

const setVoice = (screen, change) => {
  mockVoice = { ...mockVoice, ...change };
  screen.rerender(<VoiceTab />);
};

test("one thread: the circle, the microphone and the box are all there, with nothing to pick first (EN)", () => {
  const screen = render(<VoiceTab />);
  expect(screen.getByTestId("voice-tab-mic")).toBeTruthy();
  // The PawPi paw on the button, not a microphone (Tats, build 45).
  expect(screen.getByTestId("voice-tab-paw")).toBeTruthy();
  // All three ways in, on the first frame (Tats, 2026-12-14), and no mode picker left to answer.
  expect(screen.getByTestId("voice-tab-note-hold")).toBeTruthy();
  expect(screen.getByTestId("voice-tab-transcript")).toBeTruthy();
  expect(screen.queryByTestId("voice-tab-mode")).toBeNull();
  expect(screen.getByText("Talk to PawPi")).toBeTruthy();
  expect(screen.getByText("Speak or type a message")).toBeTruthy();
  expect(screen.getByText("Log the day")).toBeTruthy();
  expect(screen.getByText(/Rex ate 200 g/)).toBeTruthy();
  expect(screen.getByTestId("voice-tab-limit-seconds").props.children).toContain("Up to 60 seconds each time.");
  expect(screen.getByTestId("voice-tab-limit-daily").props.children).toContain("Up to 40 recordings a day for now.");
});

test("Spanish copy", () => {
  global.__lang = "es";
  const screen = render(<VoiceTab />);
  expect(screen.getByText("Hablale a PawPi")).toBeTruthy();
  expect(screen.getByText("Hablá o escribí un mensaje")).toBeTruthy();
  expect(screen.getByPlaceholderText("Escribí un mensaje")).toBeTruthy();
  expect(screen.getByTestId("voice-tab-limit-daily").props.children).toContain("Hasta 40 grabaciones por día, por ahora.");
});

test("an older server without dailyTakes: the daily line is left out, never invented", () => {
  mockInfo = { ...mockInfo, dailyTakes: null };
  const screen = render(<VoiceTab />);
  expect(screen.queryByTestId("voice-tab-limit-daily")).toBeNull();
});

test("first tap asks for consent; Allow starts the conversation: PawPi asks, then listens", async () => {
  const screen = render(<VoiceTab />);
  fireEvent.press(screen.getByTestId("voice-tab-mic"));
  await waitFor(() => expect(screen.getByTestId("voice-consent")).toBeTruthy());
  expect(screen.getByTestId("voice-consent-recorded")).toBeTruthy();
  expect(mockVoice.start).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-consent-allow"));
  });
  await waitFor(() => expect(mockVoice.start).toHaveBeenCalledWith({ base: "", language: "en", autoStop: true, pauseMs: 2000 }));
  expect(said()).toEqual(["What would you like to log for Rex?"]);
  expect(mockSay.mock.calls[0][0]).toEqual(expect.objectContaining({ locale: "en", petId: 7 }));
  // The live line for the answer is asked for while PawPi speaks.
  expect(mockVoice.prefetch).toHaveBeenCalledWith({ language: "en" });
  expect(await AsyncStorage.getItem(voiceConsentKey(42, "recorded"))).toBe("granted");
});

test("with consent already given, one tap starts recording straight away", async () => {
  await AsyncStorage.setItem(voiceConsentKey(42, "recorded"), "granted");
  const screen = render(<VoiceTab />);
  fireEvent.press(screen.getByTestId("voice-tab-mic"));
  await waitFor(() => expect(mockVoice.start).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId("voice-consent")).toBeNull();
});

// Tats: "it should stop and not just close it… the user can decide just log that, discard it, or continue talking".
test("conversation: PawPi asks what the record and a vet need, from the pet's file, then stops and Log this opens the whole talk", async () => {
  mockConverse
    .mockResolvedValueOnce({ ok: true, say: "Anotado. No veo la antirrábica de Rex cargada. ¿Ya se la dieron?", done: false })
    .mockResolvedValueOnce({ ok: true, say: "Perfecto, ya tengo todo. Te armo el formulario para revisar.", done: true });
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  await turn(screen, "Rex ate 200 g at 8");
  expect(mockConverse).toHaveBeenLastCalledWith({
    petId: 7,
    locale: "en",
    today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    turns: [
      { who: "pawpi", text: "What would you like to log for Rex?" },
      { who: "owner", text: "Rex ate 200 g at 8" },
    ],
  });
  expect(said()).toEqual(["What would you like to log for Rex?", "Anotado. No veo la antirrábica de Rex cargada. ¿Ya se la dieron?"]);
  // The next turn continues after what was said: a pause never loses the first part.
  expect(mockVoice.start).toHaveBeenLastCalledWith({ base: "Rex ate 200 g at 8", language: "en", autoStop: true, pauseMs: 2000 });
  // "No" answers the question; it does not end the conversation.
  await turn(screen, "Rex ate 200 g at 8 no, not yet");
  expect(mockConverse.mock.calls[1][0].turns.slice(-2)).toEqual([
    { who: "pawpi", text: "Anotado. No veo la antirrábica de Rex cargada. ¿Ya se la dieron?" },
    { who: "owner", text: "no, not yet" },
  ]);
  expect(said().at(-1)).toBe("Perfecto, ya tengo todo. Te armo el formulario para revisar.");
  // It stops (nothing opens by itself) and offers: log it, keep talking, or discard.
  expect(mockPush).not.toHaveBeenCalled();
  expect(screen.getByText("All set! Would you like to log it, keep talking, or discard it?")).toBeTruthy();
  expect(screen.getByText("Log this")).toBeTruthy();
  expect(screen.getByText("Keep talking")).toBeTruthy();
  expect(screen.getByText("Discard")).toBeTruthy();
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-convo-finish"));
  });
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/quick-add",
    params: {
      text: [
        "PawPi: What would you like to log for Rex?",
        "You: Rex ate 200 g at 8",
        "PawPi: Anotado. No veo la antirrábica de Rex cargada. ¿Ya se la dieron?",
        "You: no, not yet",
        "PawPi: Perfecto, ya tengo todo. Te armo el formulario para revisar.",
      ].join("\n"),
      conversation: "1",
    },
  });
});

test("conversation without the server's answer: a plain 'Anything else?' until 'no, that's it'", async () => {
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  await turn(screen, "Rex ate 200 g at 8");
  expect(said()).toEqual(["What would you like to log for Rex?", "Got it. Anything else you'd like to add?"]);
  await turn(screen, "Rex ate 200 g at 8 and we walked 30 minutes");
  expect(mockPush).not.toHaveBeenCalled();
  await turn(screen, "Rex ate 200 g at 8 and we walked 30 minutes No, that's it.");
  expect(mockPush).not.toHaveBeenCalled();
  expect(screen.getByTestId("voice-tab-paused")).toBeTruthy();
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-convo-finish"));
  });
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/quick-add", params: { text: expect.stringContaining("You: and we walked 30 minutes"), conversation: "1" } });
});

test("conversation: nothing heard on the first turn says so and opens nothing", async () => {
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  await turn(screen, "");
  expect(said()).toContain("I couldn't hear you. Whenever you're ready, tap to try again.");
  expect(mockPush).not.toHaveBeenCalled();
});

// Tats: "after some time I don't reply anymore, it should stop… allow the user to resume it… same if I leave the tab".
test("conversation: no answer pauses it (nothing opens); a tap resumes, and See the form opens what was said", async () => {
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  await turn(screen, "Rex ate 200 g at 8");
  expect(said().at(-1)).toBe("Got it. Anything else you'd like to add?");
  const starts = mockVoice.start.mock.calls.length;
  await turn(screen, "Rex ate 200 g at 8");
  expect(screen.getByTestId("voice-tab-paused")).toBeTruthy();
  expect(screen.getByText("Paused, so nothing is spent while you think.")).toBeTruthy();
  expect(mockPush).not.toHaveBeenCalled();
  expect(mockVoice.start).toHaveBeenCalledTimes(starts);
  // The chat stays on screen.
  expect(screen.getByText("Rex ate 200 g at 8")).toBeTruthy();
  // A tap picks it up again: it listens after what was already said.
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-mic"));
  });
  expect(mockVoice.start).toHaveBeenLastCalledWith({ base: "Rex ate 200 g at 8", language: "en", autoStop: true, pauseMs: 2000 });
  expect(screen.queryByTestId("voice-tab-paused")).toBeNull();
  // Quiet again, then "Log this": the form gets the conversation so far.
  await turn(screen, "Rex ate 200 g at 8");
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-convo-finish"));
  });
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/quick-add", params: { text: expect.stringContaining("You: Rex ate 200 g at 8"), conversation: "1" } });
});

test("conversation: leaving the tab pauses it (mic and voice stop), and back on the tab a tap resumes with the chat kept", async () => {
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  await turn(screen, "Rex ate 200 g at 8");
  setVoice(screen, { status: "listening", listening: true, active: true });
  mockFocused = false;
  setVoice(screen, {});
  expect(mockVoice.stop).toHaveBeenCalled();
  expect(mockVoice.cancel).not.toHaveBeenCalled();
  await act(async () => {
    setVoice(screen, { status: "idle", listening: false, active: false });
  });
  mockFocused = true;
  setVoice(screen, {});
  expect(screen.getByTestId("voice-tab-paused")).toBeTruthy();
  expect(screen.getByText("Rex ate 200 g at 8")).toBeTruthy();
  const starts = mockVoice.start.mock.calls.length;
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-mic"));
  });
  expect(mockVoice.start).toHaveBeenCalledTimes(starts + 1);
  expect(mockPush).not.toHaveBeenCalled();
});

test("conversation: the app going to the background pauses it", async () => {
  const { AppState } = require("react-native");
  const listeners = [];
  const spy = jest.spyOn(AppState, "addEventListener").mockImplementation((_, fn) => {
    listeners.push(fn);
    return { remove: jest.fn() };
  });
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  await act(async () => listeners.forEach((fn) => fn("background")));
  expect(screen.getByTestId("voice-tab-paused")).toBeTruthy();
  spy.mockRestore();
});

test("conversation: paused, Spanish copy", async () => {
  global.__lang = "es";
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  await turn(screen, "");
  expect(screen.getByText("En pausa, así no se gasta nada mientras pensás.")).toBeTruthy();
  expect(screen.getByLabelText("Seguir la conversación")).toBeTruthy();
  expect(screen.getByText("Seguir hablando")).toBeTruthy();
  expect(screen.getByText("Descartar")).toBeTruthy();
});

test("conversation: Spanish asks cordially", async () => {
  global.__lang = "es";
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  expect(said()[0]).toBe("¿Qué te gustaría anotar de Rex?");
});

test("conversation: PawPi opens with the server's line — who it is, what is missing, where to start", async () => {
  global.__lang = "es";
  const opening =
    "Hola Pedro, soy el agente de voz de PawPi y estoy acá para ayudar a Rex. Veo que todavía no hay nada cargado. " +
    "Te recomiendo empezar por las vacunas que ya le dieron. ¿Me contás cuáles se dio?";
  mockOpening.mockResolvedValue({ ok: true, say: opening, done: false });
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  expect(mockOpening).toHaveBeenCalledWith(expect.objectContaining({ petId: 7, locale: "es" }));
  expect(said()[0]).toBe(opening);
  // It is shown as well as said, and it never ends the conversation: the tab listens straight after.
  expect(screen.getByText(opening)).toBeTruthy();
  expect(mockVoice.start).toHaveBeenCalled();
});

test("conversation: the plain question is still asked when the server cannot open", async () => {
  global.__lang = "es";
  for (const answer of [{ ok: false, reason: "offline" }, { ok: false, reason: "busy" }, undefined]) {
    mockSay.mockClear();
    mockVoice.start.mockClear();
    mockOpening.mockResolvedValue(answer);
    const screen = render(<VoiceTab />);
    await startConversation(screen);
    expect(said()[0]).toBe("¿Qué te gustaría anotar de Rex?");
    expect(mockVoice.start).toHaveBeenCalled();
    screen.unmount();
  }
});

// Tats, 2026-12-14: the thread takes voice and writing, so a conversation can be half spoken and half typed.
test("conversation: typing an answer carries the turn instead of logging a note", async () => {
  mockConverse.mockResolvedValueOnce({ ok: true, say: "Got it. What time was that?", done: false });
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  // PawPi is waiting, so Send answers it rather than opening the form.
  expect(screen.getByText("Answer")).toBeTruthy();
  fireEvent.changeText(screen.getByTestId("voice-tab-transcript"), "He ate 200 g");
  await act(async () => fireEvent.press(screen.getByTestId("voice-tab-send")));
  expect(mockConverse.mock.calls[0][0].turns.at(-1)).toEqual({ who: "owner", text: "He ate 200 g" });
  expect(mockPush).not.toHaveBeenCalled();
  // It is in the thread, said out loud, and the box is empty for the next turn.
  expect(screen.getByText("He ate 200 g")).toBeTruthy();
  expect(said().at(-1)).toBe("Got it. What time was that?");
  expect(screen.getByTestId("voice-tab-transcript").props.value).toBe("");
});

test("conversation: when PawPi is done, Keep talking listens again and the talk goes on; Discard throws it away", async () => {
  mockConverse
    .mockResolvedValueOnce({ ok: true, say: "Perfect, I have it all.", done: true })
    .mockResolvedValueOnce({ ok: true, say: "Got it, anything else?", done: false });
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  await turn(screen, "Rex ate 200 g at 8");
  expect(screen.getByText("All set! Would you like to log it, keep talking, or discard it?")).toBeTruthy();
  const starts = mockVoice.start.mock.calls.length;
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-convo-resume"));
  });
  expect(mockVoice.start.mock.calls.length).toBe(starts + 1);
  expect(screen.queryByTestId("voice-tab-paused")).toBeNull();
  await turn(screen, "Rex ate 200 g at 8 and he limped a bit");
  expect(said().at(-1)).toBe("Got it, anything else?");
  expect(mockConverse.mock.calls[1][0].turns.at(-1)).toEqual({ who: "owner", text: "and he limped a bit" });
  // Quiet: it pauses; Discard closes it and opens nothing.
  await turn(screen, "Rex ate 200 g at 8 and he limped a bit");
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-cancel"));
  });
  expect(mockPush).not.toHaveBeenCalled();
  expect(screen.queryByText("and he limped a bit")).toBeNull();
});

test("conversation: a tap while listening ends the turn now", async () => {
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  setVoice(screen, { status: "listening", listening: true, active: true });
  expect(screen.getByText("I'm listening. Take your time; tap when you're done.")).toBeTruthy();
  fireEvent.press(screen.getByTestId("voice-tab-mic"));
  expect(mockVoice.stop).toHaveBeenCalled();
});

test("voice note: hold to talk, let go to think, hold again to go on; Send builds the form from all of it", async () => {
  await AsyncStorage.setItem(voiceConsentKey(42, "recorded"), "granted");
  const screen = render(<VoiceTab />);
  const now = jest.spyOn(Date, "now");
  try {
    // Hold 1.
    now.mockReturnValue(1000);
    await act(async () => hold(screen, "pressIn"));
    expect(mockVoice.start).toHaveBeenLastCalledWith({ base: "", language: "en", autoStop: false });
    setVoice(screen, { status: "listening", listening: true, active: true });
    act(() => mockOnText("Rex ate 200 g"));
    expect(screen.getByTestId("voice-tab-transcript").props.value).toBe("Rex ate 200 g");
    now.mockReturnValue(3000);
    act(() => hold(screen, "pressOut"));
    expect(mockVoice.stop).toHaveBeenCalledTimes(1);
    await act(async () => setVoice(screen, { status: "idle", listening: false, active: false }));
    // Thinking… nothing is sent.
    expect(mockPush).not.toHaveBeenCalled();
    // Hold 2 goes on after what was said.
    now.mockReturnValue(10000);
    await act(async () => hold(screen, "pressIn"));
    expect(mockVoice.start).toHaveBeenLastCalledWith({ base: "Rex ate 200 g", language: "en", autoStop: false });
    setVoice(screen, { status: "listening", listening: true, active: true });
    act(() => mockOnText("Rex ate 200 g and walked 30 minutes"));
    now.mockReturnValue(12000);
    act(() => hold(screen, "pressOut"));
    await act(async () => setVoice(screen, { status: "idle", listening: false, active: false }));
  } finally {
    now.mockRestore();
  }
  // The words can be fixed by hand before sending.
  fireEvent.changeText(screen.getByTestId("voice-tab-transcript"), "Rex ate 200 g and walked 35 minutes");
  fireEvent.press(screen.getByTestId("voice-tab-send"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/quick-add", params: { text: "Rex ate 200 g and walked 35 minutes", review: "1" } });
  expect(mockSay).not.toHaveBeenCalled();
});

test("voice note: a quick tap starts and keeps listening; the next tap pauses", async () => {
  await AsyncStorage.setItem(voiceConsentKey(42, "recorded"), "granted");
  const screen = render(<VoiceTab />);
  const now = jest.spyOn(Date, "now");
  try {
    now.mockReturnValue(1000);
    await act(async () => hold(screen, "pressIn"));
    now.mockReturnValue(1100);
    act(() => hold(screen, "pressOut"));
    expect(mockVoice.start).toHaveBeenCalledTimes(1);
    expect(mockVoice.stop).not.toHaveBeenCalled();
    setVoice(screen, { status: "listening", listening: true, active: true });
    await act(async () => hold(screen, "pressIn"));
    await act(async () => hold(screen, "pressOut"));
    expect(mockVoice.stop).toHaveBeenCalledTimes(1);
  } finally {
    now.mockRestore();
  }
});

test("voice note: saying 'send' at the end sends it, without that word", async () => {
  const screen = render(<VoiceTab />);
  await AsyncStorage.setItem(voiceConsentKey(42, "recorded"), "granted");
  await act(async () => hold(screen, "pressIn"));
  await turn(screen, "Rex took his pill. Send it");
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/quick-add", params: { text: "Rex took his pill.", review: "1" } });
});

// Tats, 2026-12-14: writing happens in the thread itself, not on another screen. Nothing is spoken and no microphone
// is touched: the words go straight to the form.
test("typing and sending logs what was written, with no voice at all", async () => {
  const screen = render(<VoiceTab />);
  fireEvent.changeText(screen.getByTestId("voice-tab-transcript"), "Rex ate 200 g at 8");
  await act(async () => fireEvent.press(screen.getByTestId("voice-tab-send")));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/quick-add", params: { text: "Rex ate 200 g at 8", review: "1" } });
  expect(mockVoice.start).not.toHaveBeenCalled();
  expect(mockSay).not.toHaveBeenCalled();
});

test("Send is dead until something is written", () => {
  const screen = render(<VoiceTab />);
  expect(screen.getByTestId("voice-tab-send").props.accessibilityState.disabled).toBe(true);
  fireEvent.changeText(screen.getByTestId("voice-tab-transcript"), "Rex ate 200 g");
  expect(screen.getByTestId("voice-tab-send").props.accessibilityState.disabled).toBe(false);
});

test("a take that ends with no words opens nothing and shows the problem", () => {
  const screen = render(<VoiceTab />);
  setVoice(screen, { status: "transcribing", active: true });
  setVoice(screen, { status: "idle", active: false, problem: "busy" });
  expect(mockPush).not.toHaveBeenCalled();
  expect(screen.getByTestId("voice-tab-problem-busy")).toBeTruthy();
});

test("leaving the tab drops the take: cancelled, and nothing opens later", () => {
  const screen = render(<VoiceTab />);
  setVoice(screen, { status: "listening", listening: true, active: true });
  act(() => mockOnText("half a sentence"));
  mockFocused = false;
  screen.rerender(<VoiceTab />);
  expect(mockVoice.cancel).toHaveBeenCalled();
  setVoice(screen, { status: "idle", listening: false, active: false });
  expect(mockPush).not.toHaveBeenCalled();
});

test("a search opens the full Services search with the words, not Quick add (EN + ES)", async () => {
  const screen = render(<VoiceTab />);
  await startConversation(screen);
  await turn(screen, "grooming on Saturday near me");
  // A search needs no "Anything else?".
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/discover", params: { q: "grooming on Saturday near me", all: "1" } });

  await act(async () => hold(screen, "pressIn"));
  await turn(screen, "turnos disponibles mañana");
  fireEvent.press(screen.getByTestId("voice-tab-send"));
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/service/discover", params: { q: "turnos disponibles mañana", all: "1" } });
  expect(mockPush).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: "/quick-add" }));
});

test.each([
  ["no pet", () => (mockPet = undefined), "noPet"],
  ["a shared pet this person may only see", () => (mockPet = { ...PET, is_shared: true, access_role: "caregiver" }), "notAllowed"],
])("%s: voice still searches; a log take stays here and says why", async (_, arrange, why) => {
  arrange();
  await AsyncStorage.setItem(voiceConsentKey(42, "recorded"), "granted");
  const screen = render(<VoiceTab />);
  expect(screen.getByTestId(`voice-tab-lognote-${why}`)).toBeTruthy();
  const mic = screen.getByTestId("voice-tab-mic");
  expect(mic.props.accessibilityState.disabled).toBe(false);
  await act(async () => {
    fireEvent.press(mic);
  });
  await waitFor(() => expect(mockVoice.start).toHaveBeenCalledTimes(1));
  await turn(screen, "vets near me");
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/discover", params: { q: "vets near me", all: "1" } });

  mockPush.mockClear();
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-mic"));
  });
  await turn(screen, "she ate 200 g at 8");
  await turn(screen, "she ate 200 g at 8 no");
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-tab-convo-finish"));
  });
  expect(mockPush).not.toHaveBeenCalled();
  expect(screen.getByTestId(`voice-tab-stayed-${why}`)).toBeTruthy();
});

test.each([
  ["offline", () => (mockOnline = false), "voice-tab-blocked-offline"],
  ["switched off on the server", () => (mockInfo = { ...mockInfo, enabled: false }), "voice-tab-blocked-disabled"],
])("%s: the button is disabled and the screen says why", async (_, arrange, testID) => {
  arrange();
  const screen = render(<VoiceTab />);
  const mic = screen.getByTestId("voice-tab-mic");
  expect(screen.getByTestId(testID)).toBeTruthy();
  expect(mic.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(mic);
  await act(async () => {});
  expect(mockVoice.start).not.toHaveBeenCalled();
  expect(screen.queryByTestId("voice-consent")).toBeNull();
});

test("no voice on this phone: the button opens Quick add to type", async () => {
  mockInfo = { ...mockInfo, voice: false };
  mockVoice = { ...makeVoice("dictation"), available: false };
  const screen = render(<VoiceTab />);
  fireEvent.press(screen.getByTestId("voice-tab-mic"));
  await act(async () => {});
  expect(mockPush).toHaveBeenCalledWith("/quick-add");
});

test("the find row opens the full search", () => {
  const screen = render(<VoiceTab />);
  fireEvent.press(screen.getByTestId("voice-tab-find"));
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/service/discover", params: { all: "1" } });
  // "Prefer to write? Write it" sent you to another screen; the box is right here now.
  expect(screen.queryByTestId("voice-tab-type")).toBeNull();
});

// Tats, build 45: after "Tap to talk", a Cancel that throws the take away.
test("Cancel while listening stops and discards the take: nothing sent, nothing opens", () => {
  const screen = render(<VoiceTab />);
  expect(screen.queryByTestId("voice-tab-cancel")).toBeNull();
  setVoice(screen, { status: "listening", listening: true, active: true, secondsLeft: 50 });
  act(() => mockOnText("never mind"));
  fireEvent.press(screen.getByTestId("voice-tab-cancel"));
  expect(mockVoice.cancel).toHaveBeenCalled();
  expect(mockVoice.stop).not.toHaveBeenCalled();
  setVoice(screen, { status: "idle", listening: false, active: false });
  expect(mockPush).not.toHaveBeenCalled();
  expect(screen.queryByTestId("voice-tab-cancel")).toBeNull();
});

test("Cancel reads Cancelar in Spanish", () => {
  global.__lang = "es";
  const screen = render(<VoiceTab />);
  setVoice(screen, { status: "listening", listening: true, active: true });
  expect(screen.getByText("Cancelar")).toBeTruthy();
  expect(screen.getByLabelText("Cancelar y descartar la grabación")).toBeTruthy();
});

test("drafts and what was saved by voice are listed; a draft opens again, and Borrar removes it", async () => {
  const { saveEntry, readEntries } = require("@/utils/smartEntry/drafts");
  await saveEntry(42, { id: "qa-1", status: "draft", text: "esta semana Mango corrió", review: null });
  await saveEntry(42, { id: "qa-2", status: "submitted", text: "Mango pesa 12 kg", savedIds: ["i1"] });
  const screen = render(<VoiceTab />);
  await waitFor(() => screen.getByTestId("voice-tab-drafts"));
  // Both lists have rows: one card, drafts first, history one tap away (not two stacked cards).
  expect(screen.getByTestId("voice-tab-lists")).toBeTruthy();
  expect(screen.queryByTestId("voice-tab-history")).toBeNull();
  fireEvent.press(screen.getByTestId("entry-open-qa-1"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/quick-add", params: { draft: "qa-1" } });
  await act(async () => {
    fireEvent.press(screen.getByTestId("entry-delete-qa-1"));
  });
  expect((await readEntries(42)).map((e) => e.id)).toEqual(["qa-2"]);
  // No drafts left: nothing to pick, so the toggle goes and the history shows under its own title.
  expect(screen.queryByTestId("voice-tab-drafts")).toBeNull();
  expect(screen.queryByTestId("voice-tab-lists")).toBeNull();
  expect(screen.getByTestId("voice-tab-history")).toBeTruthy();
  expect(screen.getByText("HISTORY")).toBeTruthy();
});

// Tats: "borradores one tab, history another ... we don't want 5 tabs". A small toggle inside one card, EN + ES.
test("Borradores (n) | Historial (n) switches the one list card, in Spanish", async () => {
  global.__lang = "es";
  const { saveEntry } = require("@/utils/smartEntry/drafts");
  await saveEntry(42, { id: "d-1", status: "draft", text: "Phoebe comió", review: null });
  for (const n of [1, 2]) await saveEntry(42, { id: `s-${n}`, status: "submitted", text: `guardado ${n}`, savedIds: ["i"] });
  const screen = render(<VoiceTab />);
  await waitFor(() => screen.getByTestId("voice-tab-lists"));
  expect(screen.getByText("Borradores (1)")).toBeTruthy();
  expect(screen.getByText("Historial (2)")).toBeTruthy();
  expect(screen.getByTestId("entry-open-d-1")).toBeTruthy();
  expect(screen.queryByTestId("entry-open-s-1")).toBeNull();
  fireEvent.press(screen.getByTestId("voice-tab-lists-history"));
  expect(screen.queryByTestId("entry-open-d-1")).toBeNull();
  expect(screen.getByTestId("entry-open-s-1")).toBeTruthy();
  expect(screen.getByText("Editá o borrá los registros guardados en Salud")).toBeTruthy();
});

// Tats: "the voice section will be endless". Each list shows its latest 2, with "Ver todos (N)"; the examples fold once saved.
test("drafts and saved lists show the latest 2 with Ver todos, and the examples fold after a voice save", async () => {
  global.__lang = "es";
  const { saveEntry } = require("@/utils/smartEntry/drafts");
  for (const n of [1, 2, 3]) await saveEntry(42, { id: `d-${n}`, status: "draft", text: `borrador ${n}`, review: null });
  for (const n of [1, 2, 3, 4]) await saveEntry(42, { id: `s-${n}`, status: "submitted", text: `guardado ${n}`, savedIds: ["i"] });
  const screen = render(<VoiceTab />);
  await waitFor(() => screen.getByTestId("voice-tab-drafts-all"));
  const rows = (prefix) => screen.queryAllByTestId(new RegExp(`^entry-open-${prefix}-`)).length;
  expect(rows("d")).toBe(2);
  expect(screen.getByText("Ver todos (3)")).toBeTruthy();
  fireEvent.press(screen.getByTestId("voice-tab-lists-history"));
  expect(rows("s")).toBe(2);
  expect(screen.getByText("Ver todos (4)")).toBeTruthy();
  expect(screen.getAllByTestId("voice-tab-history-health")).toHaveLength(1);
  fireEvent.press(screen.getByTestId("voice-tab-history-all"));
  expect(rows("s")).toBe(4);
  expect(screen.getByText("Ver menos")).toBeTruthy();
  // The examples card folds to its title once something was saved by voice, and opens on tap.
  expect(screen.getByTestId("voice-tab-can-toggle")).toBeTruthy();
  expect(screen.queryByText("Registrar el día")).toBeNull();
  fireEvent.press(screen.getByTestId("voice-tab-can-toggle"));
  expect(screen.getByText("Registrar el día")).toBeTruthy();
});

// Tats: "treat PawPi like a phone". One live line for the whole conversation; AssemblyAI says when a turn ended.
describe("phone-call mode (live line)", () => {
  beforeEach(() => {
    mockHasLiveAudio = true;
    mockInfo = { ...mockInfo, live: true };
  });
  const line = () => mockLines.at(-1);
  async function startOnLine(screen) {
    await AsyncStorage.setItem(voiceConsentKey(42, "recorded"), "granted");
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-tab-mic"));
    });
    await waitFor(() => expect(line()?.listen).toHaveBeenCalled());
  }

  test("one line for every turn: words show live, the end of a turn gets an answer, and it listens again on the same line", async () => {
    mockConverse.mockResolvedValueOnce({ ok: true, say: "Dale, anotamos eso. ¿Qué día se la dieron?", done: false });
    const screen = render(<VoiceTab />);
    await startOnLine(screen);
    expect(mockLines).toHaveLength(1);
    expect(line().open).toHaveBeenCalledTimes(1);
    expect(mockVoice.start).not.toHaveBeenCalled();
    expect(screen.getByText("I'm listening. Take your time; tap when you're done.")).toBeTruthy();

    act(() => line().handlers.onWords("Rex got the rabies"));
    expect(screen.getByTestId("voice-tab-live-text")).toBeTruthy();
    act(() => line().handlers.onTurnEnd("Rex got the rabies vaccine."));
    // A short grace: words that go on keep the turn open.
    expect(mockConverse).not.toHaveBeenCalled();
    await waitFor(() => expect(mockConverse).toHaveBeenCalled(), { timeout: 2000 });
    expect(line().hold).toHaveBeenCalled();
    expect(mockConverse.mock.calls[0][0].turns.at(-1)).toEqual({ who: "owner", text: "Rex got the rabies vaccine." });
    await waitFor(() => expect(said().at(-1)).toBe("Dale, anotamos eso. ¿Qué día se la dieron?"));
    await waitFor(() => expect(line().listen).toHaveBeenCalledTimes(2));
    expect(mockLines).toHaveLength(1);
    expect(mockVoice.prefetch).not.toHaveBeenCalled();
  });

  test("a tap while listening ends the turn now", async () => {
    const screen = render(<VoiceTab />);
    await startOnLine(screen);
    act(() => line().handlers.onWords("Rex ate 200 g"));
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-tab-mic"));
    });
    await waitFor(() => expect(mockConverse).toHaveBeenCalled());
    expect(line().hold).toHaveBeenCalled();
  });

  test("pausing closes the line (nothing billed); a tap resumes on a new line", async () => {
    const screen = render(<VoiceTab />);
    await startOnLine(screen);
    mockFocused = false;
    setVoice(screen, {});
    expect(line().close).toHaveBeenCalled();
    mockFocused = true;
    setVoice(screen, {});
    expect(screen.getByTestId("voice-tab-paused")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-tab-mic"));
    });
    await waitFor(() => expect(mockLines).toHaveLength(2));
    await waitFor(() => expect(mockLines[1].listen).toHaveBeenCalled());
  });

  test("Cancelar closes the line", async () => {
    const screen = render(<VoiceTab />);
    await startOnLine(screen);
    fireEvent.press(screen.getByTestId("voice-tab-cancel"));
    expect(line().close).toHaveBeenCalled();
  });

  test("no line (the server says no): each turn is its own take, as before", async () => {
    const screen = render(<VoiceTab />);
    await AsyncStorage.setItem(voiceConsentKey(42, "recorded"), "granted");
    mockLineOpens = false;
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-tab-mic"));
    });
    await waitFor(() => expect(mockVoice.start).toHaveBeenCalled());
  });
});

// Cartesia's managed voice agent on (info.voiceAgent): a tap opens ONE full-duplex call instead of the per-turn flow.
// Same `lines`/transcript the per-turn flow builds, so Quick add after it needs no change.
describe("Cartesia's managed voice agent (live call)", () => {
  beforeEach(() => {
    mockInfo = { ...mockInfo, voiceAgent: true };
  });
  const call = () => mockAgentCalls.at(-1);
  async function startCall(screen) {
    await AsyncStorage.setItem(voiceConsentKey(42, "recorded"), "granted");
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-tab-mic"));
    });
    await waitFor(() => expect(call()?.open).toHaveBeenCalled());
  }

  test("a tap opens the live call, not the per-turn flow", async () => {
    const screen = render(<VoiceTab />);
    await startCall(screen);
    expect(mockAgentCalls).toHaveLength(1);
    expect(mockVoice.start).not.toHaveBeenCalled();
    expect(mockOpening).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText("On the call… tap to hang up.")).toBeTruthy());
  });

  test("the call's own turns build the same transcript the per-turn flow would", async () => {
    const screen = render(<VoiceTab />);
    await startCall(screen);
    act(() => call().handlers.onPhase("speaking"));
    expect(screen.getByText("PawPi is talking… tap to hang up.")).toBeTruthy();
    act(() => call().handlers.onLine("pawpi", "Hi, how's Rex doing?"));
    act(() => call().handlers.onPhase("listening"));
    act(() => call().handlers.onLine("you", "He ate well today"));
    expect(screen.getByText("Hi, how's Rex doing?")).toBeTruthy();
    expect(screen.getByText("He ate well today")).toBeTruthy();
    expect(screen.getByText("On the call… tap to hang up.")).toBeTruthy();
  });

  test("a tap mid-call hangs up; a second tap calls back in", async () => {
    const screen = render(<VoiceTab />);
    await startCall(screen);
    act(() => call().handlers.onPhase("listening"));
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-tab-mic"));
    });
    expect(call().close).toHaveBeenCalled();
    expect(screen.getByTestId("voice-tab-paused")).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-tab-mic"));
    });
    await waitFor(() => expect(mockAgentCalls).toHaveLength(2));
    expect(mockAgentCalls[1].open).toHaveBeenCalled();
  });

  test("leaving the tab hangs up the call", async () => {
    const screen = render(<VoiceTab />);
    await startCall(screen);
    mockFocused = false;
    setVoice(screen, {});
    expect(call().close).toHaveBeenCalled();
  });

  test("typing is disabled for the whole call: Send carries no turn", async () => {
    const screen = render(<VoiceTab />);
    await startCall(screen);
    act(() => call().handlers.onPhase("listening"));
    expect(screen.getByTestId("voice-tab-send")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByTestId("voice-tab-send")));
    expect(mockConverse).not.toHaveBeenCalled();
  });

  test("the call drops on its own: the conversation pauses, not ends", async () => {
    const screen = render(<VoiceTab />);
    await startCall(screen);
    act(() => call().handlers.onPhase("listening"));
    act(() => call().handlers.onDrop());
    expect(screen.getByTestId("voice-tab-paused")).toBeTruthy();
  });

  test("the call fails to open: falls back to the per-turn flow", async () => {
    mockAgentOpens = false;
    const screen = render(<VoiceTab />);
    await AsyncStorage.setItem(voiceConsentKey(42, "recorded"), "granted");
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-tab-mic"));
    });
    await waitFor(() => expect(mockOpening).toHaveBeenCalled());
  });
});

// Tats, 2026-12-14: PawPi has to get better at asking, and today a conversation leaves no trace at all. These counters
// are what shows where conversations stall — how it ended, how many turns the owner took, whether any turn was typed.
describe("counting how a conversation went", () => {
  test("a conversation that reaches the form is counted, with no words in it", async () => {
    mockConverse.mockResolvedValueOnce({ ok: true, say: "Perfect, I have it all.", done: true });
    const screen = render(<VoiceTab />);
    await startConversation(screen);
    await turn(screen, "Rex ate 200 g at 8");
    await act(async () => fireEvent.press(screen.getByTestId("voice-tab-convo-finish")));
    expect(convos()).toEqual([{ ending: "form", turns: "1", typed: false }]);
    // Nothing the owner or PawPi said is in the event.
    for (const props of convos())
      for (const v of Object.values(props)) expect(String(v)).not.toMatch(/Rex|200|Perfect/);
  });

  test("a typed turn is counted as typed, and the turns are bucketed", async () => {
    mockConverse.mockResolvedValue({ ok: true, say: "Got it. Anything else?", done: false });
    const screen = render(<VoiceTab />);
    await startConversation(screen);
    await turn(screen, "He ate 200 g");
    fireEvent.changeText(screen.getByTestId("voice-tab-transcript"), "and he walked twice");
    await act(async () => fireEvent.press(screen.getByTestId("voice-tab-send")));
    await act(async () => fireEvent.press(screen.getByTestId("voice-tab-cancel")));
    expect(convos()).toEqual([{ ending: "discarded", turns: "2-3", typed: true }]);
  });

  test("Cancelar on a conversation with nothing said is counted as discarded, once", async () => {
    const screen = render(<VoiceTab />);
    await startConversation(screen);
    await act(async () => fireEvent.press(screen.getByTestId("voice-tab-cancel")));
    expect(convos()).toEqual([{ ending: "discarded", turns: "0", typed: false }]);
  });
});
