// Voice in Quick add: nothing at all without the native module (installed builds), consent before the first use, a live
// editable transcript, automatic stops, permission refused, and the language switch. Fake timers; no native code.

import React from "react";
import { Linking } from "react-native";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

let mockSpeech;
let mockUseRealLookup = false;

jest.mock("@/utils/smartEntry/speechModule", () => {
  const real = jest.requireActual("@/utils/smartEntry/speechModule");
  return { loadSpeechModule: () => (mockUseRealLookup ? real.loadSpeechModule() : mockSpeech) };
});
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }), useLocalSearchParams: () => ({}), Stack: { Screen: () => null } }));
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
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 7, name: "Rex", species: "dog" } }),
  usePetProfile: () => ({ data: [{ id: 7, name: "Rex", species: "dog" }] }),
}));
let mockVoiceAllowed = true;
jest.mock("@/hooks/useSmartEntryStatus", () => ({
  useSmartEntryStatus: () => true,
  useSmartEntryInfo: () => ({ enabled: true, voice: false, voiceProvider: null, maxSeconds: 60, voiceAllowed: mockVoiceAllowed }),
}));
jest.mock("@/utils/connectivity", () => ({ useIsOnline: () => true }));
jest.mock("@/utils/auth/store", () => ({ useAuthStore: (select) => select({ auth: { user: { id: 42 } } }) }));
jest.mock("@/store/routinesStore", () => ({ __esModule: true, default: { getState: () => ({ addRoutine: jest.fn() }) } }));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { ScrollView } = require("react-native");
  return (props) => <ScrollView {...props} />;
});
jest.mock("@/components/ui", () => {
  const { Text, TouchableOpacity } = require("react-native");
  return {
    Button: ({ title, onPress, disabled, testID }) => (
      <TouchableOpacity testID={testID} onPress={onPress} disabled={disabled} accessibilityState={{ disabled: !!disabled }}>
        <Text>{title}</Text>
      </TouchableOpacity>
    ),
  };
});
jest.mock("@/components/DateField", () => () => null);
jest.mock("@/components/TimeField", () => () => null);

import QuickAddScreen from "./quick-add";
import { FIRST_WORDS_MS, MAX_RECORDING_MS, SILENCE_STOP_MS, mergeTranscript } from "@/hooks/useVoiceInput";
import { voiceConsentKey } from "@/utils/smartEntry/voiceConsent";
import { isAccountKey } from "@/utils/accountStorage";

function fakeSpeech({ granted = true } = {}) {
  const listeners = {};
  const module = {
    requestPermissionsAsync: jest.fn(async () => ({ granted })),
    start: jest.fn(),
    stop: jest.fn(() => module.emit("end")),
    abort: jest.fn(),
    addListener: jest.fn((name, listener) => {
      listeners[name] = listener;
      return { remove: () => delete listeners[name] };
    }),
    emit: (name, event) => listeners[name]?.(event),
    listening: () => Object.keys(listeners).length,
  };
  return module;
}
const say = (transcript, isFinal = false) => act(() => mockSpeech.emit("result", { isFinal, results: [{ transcript }] }));
const wait = (ms) => act(() => jest.advanceTimersByTime(ms));
const value = (screen) => screen.getByTestId("quick-add-text").props.value;
const disabled = (screen, id) => !!screen.getByTestId(id).props.accessibilityState.disabled;

/** Tap the mic with consent already given, and wait until it is listening. */
async function dictate(screen) {
  await AsyncStorage.setItem(voiceConsentKey(42), "granted");
  await act(async () => {
    fireEvent.press(screen.getByTestId("voice-mic"));
  });
  await waitFor(() => expect(mockSpeech.start).toHaveBeenCalled());
}

beforeEach(async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  await AsyncStorage.clear();
  global.__lang = "en";
  mockUseRealLookup = false;
  mockVoiceAllowed = true;
  mockSpeech = fakeSpeech();
  global.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ items: [{ id: "i1", type: "allergy", fields: { allergen: "chicken" }, source_quote: "q", confidence: "high" }], questions: [] }),
  }));
});
afterEach(() => jest.useRealTimers());
afterAll(() => delete global.__lang);

describe("without the speech module (installed builds)", () => {
  it("the screen renders with no microphone and typing works exactly as before", async () => {
    mockUseRealLookup = true; // the real lookup, in an environment that has no native module
    const screen = render(<QuickAddScreen />);
    expect(screen.queryByTestId("voice-mic")).toBeNull();
    expect(screen.queryByTestId("voice-language-es")).toBeNull();
    fireEvent.changeText(screen.getByTestId("quick-add-text"), "allergic to chicken");
    await act(async () => {
      fireEvent.press(screen.getByTestId("quick-add-review"));
    });
    expect(screen.getByTestId("quick-add-save")).toBeTruthy();
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).text).toBe("allergic to chicken");
  });
});

describe("consent", () => {
  it("is asked before the first use, names who gets what, and 'Not now' records nothing", async () => {
    const screen = render(<QuickAddScreen />);
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-mic"));
    });
    expect(screen.getByTestId("voice-consent")).toBeTruthy();
    expect(screen.getByText(/Apple's servers/)).toBeTruthy();
    expect(screen.getByText(/Anthropic \(Claude\)/)).toBeTruthy();
    expect(screen.getByText(/does not store your audio/)).toBeTruthy();
    expect(mockSpeech.requestPermissionsAsync).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-consent-not-now"));
    });
    expect(screen.queryByTestId("voice-consent")).toBeNull();
    expect(mockSpeech.start).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(voiceConsentKey(42))).toBeNull();
  });

  it("'Allow' is stored for this person, starts listening, and is not asked again", async () => {
    const screen = render(<QuickAddScreen />);
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-mic"));
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-consent-allow"));
    });
    await waitFor(() => expect(mockSpeech.start).toHaveBeenCalledTimes(1));
    expect(await AsyncStorage.getItem(voiceConsentKey(42))).toBe("granted");
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-mic")); // stop
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-mic")); // again
    });
    await waitFor(() => expect(mockSpeech.start).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("voice-consent")).toBeNull();
  });

  it("is account data: sign-out removes it", () => {
    expect(isAccountKey(voiceConsentKey(42))).toBe(true);
  });
});

describe("dictation", () => {
  it("writes live into the same box after what was typed, in the app language, without keeping audio", async () => {
    global.__lang = "es";
    const screen = render(<QuickAddScreen />);
    fireEvent.changeText(screen.getByTestId("quick-add-text"), "Hoy:");
    await dictate(screen);
    expect(mockSpeech.start).toHaveBeenCalledWith({ lang: "es-AR", interimResults: true, continuous: true, addsPunctuation: true });
    await say("le puse la");
    expect(value(screen)).toBe("Hoy: le puse la");
    expect(disabled(screen, "quick-add-review")).toBe(true);
    await say("le puse la antirrábica", true);
    await say("y pesó 12 kilos");
    expect(value(screen)).toBe("Hoy: le puse la antirrábica y pesó 12 kilos");
    expect(global.fetch).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-mic"));
    });
    expect(mockSpeech.stop).toHaveBeenCalledTimes(1);
    expect(disabled(screen, "quick-add-review")).toBe(false);
    expect(mockSpeech.listening()).toBe(0);
    fireEvent.changeText(screen.getByTestId("quick-add-text"), "edited");
    expect(value(screen)).toBe("edited");
  });

  it("the language switch picks the recognizer language and is locked while listening", async () => {
    const screen = render(<QuickAddScreen />);
    expect(screen.getByTestId("voice-language-en").props.accessibilityState.selected).toBe(true);
    fireEvent.press(screen.getByTestId("voice-language-es"));
    await dictate(screen);
    expect(mockSpeech.start.mock.calls[0][0].lang).toBe("es-AR");
    expect(disabled(screen, "voice-language-en")).toBe(true);
  });

  it("stops by itself after a pause", async () => {
    const screen = render(<QuickAddScreen />);
    await dictate(screen);
    await say("he ate");
    await wait(SILENCE_STOP_MS - 100);
    expect(mockSpeech.stop).not.toHaveBeenCalled();
    await say("he ate twice"); // more words restart the pause
    await wait(SILENCE_STOP_MS - 100);
    expect(mockSpeech.stop).not.toHaveBeenCalled();
    await wait(200);
    expect(mockSpeech.stop).toHaveBeenCalledTimes(1);
    expect(value(screen)).toBe("he ate twice");
  });

  it("stops when nothing is said, and never runs past the maximum", async () => {
    const screen = render(<QuickAddScreen />);
    await dictate(screen);
    await wait(FIRST_WORDS_MS);
    expect(mockSpeech.stop).toHaveBeenCalledTimes(1);

    mockSpeech.stop.mockClear();
    await dictate(screen);
    for (let ms = 0; ms < MAX_RECORDING_MS; ms += SILENCE_STOP_MS - 500) {
      await say(`still talking ${ms}`);
      await wait(SILENCE_STOP_MS - 500);
    }
    expect(mockSpeech.stop).toHaveBeenCalledTimes(1);
    expect(MAX_RECORDING_MS).toBe(60000);
  });

  it("typing takes over: the recording is dropped and later words are ignored", async () => {
    const screen = render(<QuickAddScreen />);
    await dictate(screen);
    await say("one");
    const late = mockSpeech.emit;
    fireEvent.changeText(screen.getByTestId("quick-add-text"), "typed");
    expect(mockSpeech.abort).toHaveBeenCalled();
    await act(async () => late("result", { isFinal: true, results: [{ transcript: "two" }] }));
    expect(value(screen)).toBe("typed");
  });

  it("leaving the screen stops the microphone", async () => {
    const screen = render(<QuickAddScreen />);
    await dictate(screen);
    screen.unmount();
    expect(mockSpeech.abort).toHaveBeenCalled();
  });

  it("keeps the text within the limit", async () => {
    const screen = render(<QuickAddScreen />);
    await dictate(screen);
    await say("a".repeat(2500));
    expect(value(screen)).toHaveLength(2000);
  });
});

describe("problems stay calm and typing keeps working", () => {
  it("permission refused → an explanation with a way to Settings", async () => {
    mockSpeech = fakeSpeech({ granted: false });
    const openSettings = jest.spyOn(Linking, "openSettings").mockImplementation(async () => {});
    const screen = render(<QuickAddScreen />);
    await AsyncStorage.setItem(voiceConsentKey(42), "granted");
    await act(async () => {
      fireEvent.press(screen.getByTestId("voice-mic"));
    });
    await waitFor(() => screen.getByTestId("voice-problem-permission"));
    expect(mockSpeech.start).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId("voice-open-settings"));
    expect(openSettings).toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId("quick-add-text"), "typed instead");
    expect(disabled(screen, "quick-add-review")).toBe(false);
    openSettings.mockRestore();
  });

  it.each([
    ["network", "network"],
    ["language-not-supported", "language_unsupported"],
    ["service-not-allowed", "unavailable"],
    ["audio-capture", "failed"],
  ])("recognizer error %s", async (code, problem) => {
    const screen = render(<QuickAddScreen />);
    await dictate(screen);
    await act(async () => mockSpeech.emit("error", { error: code, message: "NATIVE TECHNICAL TEXT" }));
    expect(screen.getByTestId(`voice-problem-${problem}`)).toBeTruthy();
    expect(screen.queryByText(/NATIVE TECHNICAL TEXT/)).toBeNull();
    expect(mockSpeech.listening()).toBe(0);
  });

  it("silence reported as an error says nothing", async () => {
    const screen = render(<QuickAddScreen />);
    await dictate(screen);
    await act(async () => mockSpeech.emit("error", { error: "no-speech" }));
    expect(screen.queryByTestId(/voice-problem/)).toBeNull();
  });
});

describe("screen readers", () => {
  it.each([
    ["en", "Start dictating in English", "Stop dictating", "Dictation language: Spanish"],
    ["es", "Empezar a dictar en Español", "Dejar de dictar", "Idioma del dictado: Español"],
  ])("%s labels", async (lang, startLabel, stopLabel, languageLabel) => {
    global.__lang = lang;
    const screen = render(<QuickAddScreen />);
    expect(screen.getByLabelText(startLabel)).toBeTruthy();
    expect(screen.getByLabelText(languageLabel)).toBeTruthy();
    await dictate(screen);
    expect(screen.getByLabelText(stopLabel)).toBeTruthy();
  });
});

it("a recognizer that repeats everything in each segment is not doubled", () => {
  expect(mergeTranscript("he ate", "and walked")).toBe("he ate and walked");
  expect(mergeTranscript("he ate", "He ate and walked")).toBe("He ate and walked");
  expect(mergeTranscript("", " hello ")).toBe("hello");
});

describe("after an anonymous-insights opt-out (owner decision 2026-12-09)", () => {
  it("shows no microphone, says why with a way to Settings, and typing still works", async () => {
    mockVoiceAllowed = false;
    const screen = render(<QuickAddScreen />);
    expect(screen.queryByTestId("voice-mic")).toBeNull();
    expect(screen.getByTestId("quick-add-voice-needs-sharing")).toBeTruthy();
    fireEvent.changeText(screen.getByTestId("quick-add-text"), "allergic to chicken");
    await act(async () => {
      fireEvent.press(screen.getByTestId("quick-add-review"));
    });
    expect(screen.getByTestId("quick-add-save")).toBeTruthy();
  });

  it("with sharing on, the microphone is there", () => {
    const screen = render(<QuickAddScreen />);
    expect(screen.queryByTestId("quick-add-voice-needs-sharing")).toBeNull();
    expect(screen.getByTestId("voice-mic")).toBeTruthy();
  });
});
