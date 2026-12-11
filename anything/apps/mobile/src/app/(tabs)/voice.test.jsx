// The Voice tab (centre of the bar since 2026-12-10): one big button, consent before the first take, a search ("vets near
// me") opens the Services search and anything else opens Quick add for review (never sent to the AI on its own), the overview and limits in EN and ES, every blocked state says why,
// and leaving the tab drops a take. The voice hooks are faked: their own behaviour is covered by quick-add.voice.test.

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
  await AsyncStorage.clear();
});

const setVoice = (screen, change) => {
  mockVoice = { ...mockVoice, ...change };
  screen.rerender(<VoiceTab />);
};

test("shows the big button, what voice can do and its limits, with the pet's name (EN)", () => {
  const screen = render(<VoiceTab />);
  expect(screen.getByTestId("voice-tab-mic")).toBeTruthy();
  // The PawPi paw on the button, not a microphone (Tats, build 45).
  expect(screen.getByTestId("voice-tab-paw")).toBeTruthy();
  expect(screen.getByText("Talk to PawPi")).toBeTruthy();
  expect(screen.getByText("Tap to talk")).toBeTruthy();
  expect(screen.getByText("Log the day")).toBeTruthy();
  expect(screen.getByText("Set reminders")).toBeTruthy();
  expect(screen.getByText(/Rex ate 200 g/)).toBeTruthy();
  expect(screen.getByTestId("voice-tab-limit-seconds").props.children).toContain("Up to 60 seconds each time.");
  expect(screen.getByTestId("voice-tab-limit-daily").props.children).toContain("Up to 40 recordings a day for now.");
});

test("Spanish copy", () => {
  global.__lang = "es";
  const screen = render(<VoiceTab />);
  expect(screen.getByText("Hablale a PawPi")).toBeTruthy();
  expect(screen.getByText("Tocá para hablar")).toBeTruthy();
  expect(screen.getByTestId("voice-tab-limit-daily").props.children).toContain("Hasta 40 grabaciones por día, por ahora.");
});

test("an older server without dailyTakes: the daily line is left out, never invented", () => {
  mockInfo = { ...mockInfo, dailyTakes: null };
  const screen = render(<VoiceTab />);
  expect(screen.queryByTestId("voice-tab-limit-daily")).toBeNull();
});

test("first tap asks for consent; Allow starts the take in the app language and remembers it", async () => {
  const screen = render(<VoiceTab />);
  fireEvent.press(screen.getByTestId("voice-tab-mic"));
  await waitFor(() => expect(screen.getByTestId("voice-consent")).toBeTruthy());
  expect(screen.getByTestId("voice-consent-recorded")).toBeTruthy();
  expect(mockVoice.start).not.toHaveBeenCalled();
  fireEvent.press(screen.getByTestId("voice-consent-allow"));
  await waitFor(() => expect(mockVoice.start).toHaveBeenCalledWith({ base: "", language: "en" }));
  expect(await AsyncStorage.getItem(voiceConsentKey(42, "recorded"))).toBe("granted");
});

test("with consent already given, one tap starts recording straight away", async () => {
  await AsyncStorage.setItem(voiceConsentKey(42, "recorded"), "granted");
  const screen = render(<VoiceTab />);
  fireEvent.press(screen.getByTestId("voice-tab-mic"));
  await waitFor(() => expect(mockVoice.start).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId("voice-consent")).toBeNull();
});

test("tap while listening stops; the words open in Quick add, which reviews them right away (Solo hablar)", () => {
  const screen = render(<VoiceTab />);
  setVoice(screen, { status: "listening", listening: true, active: true, secondsLeft: 42 });
  expect(screen.getByText(/42 seconds left/)).toBeTruthy();
  fireEvent.press(screen.getByTestId("voice-tab-mic"));
  expect(mockVoice.stop).toHaveBeenCalled();
  setVoice(screen, { status: "transcribing", listening: false, active: true, secondsLeft: null });
  expect(screen.getByText("Turning it into text…")).toBeTruthy();
  act(() => mockOnText("Rex ate 200 g at 8"));
  setVoice(screen, { status: "idle", active: false });
  // "Solo hablar" is the default: Quick add reviews it right away and asks what is missing.
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/quick-add", params: { text: "Rex ate 200 g at 8", talk: "1" } });
});

test("'Ver el formulario': the words open in Quick add's box to check first, and the choice is remembered", async () => {
  const screen = render(<VoiceTab />);
  expect(screen.getByTestId("voice-tab-mode-talk").props.accessibilityState.selected).toBe(true);
  fireEvent.press(screen.getByTestId("voice-tab-mode-form"));
  await waitFor(async () => expect(await AsyncStorage.getItem("pawpi.voiceMode.42")).toBe("form"));
  setVoice(screen, { status: "listening", listening: true, active: true });
  act(() => mockOnText("Rex ate 200 g at 8"));
  setVoice(screen, { status: "idle", active: false });
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/quick-add", params: { text: "Rex ate 200 g at 8" } });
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

test("a search opens the full Services search with the words, not Quick add (EN + ES)", () => {
  const screen = render(<VoiceTab />);
  setVoice(screen, { status: "transcribing", active: true });
  act(() => mockOnText("grooming on Saturday near me"));
  setVoice(screen, { status: "idle", active: false });
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/discover", params: { q: "grooming on Saturday near me", all: "1" } });

  setVoice(screen, { status: "transcribing", active: true });
  act(() => mockOnText("turnos disponibles mañana"));
  setVoice(screen, { status: "idle", active: false });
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
  fireEvent.press(mic);
  await waitFor(() => expect(mockVoice.start).toHaveBeenCalledTimes(1));

  setVoice(screen, { status: "transcribing", active: true });
  act(() => mockOnText("vets near me"));
  setVoice(screen, { status: "idle", active: false });
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/discover", params: { q: "vets near me", all: "1" } });

  mockPush.mockClear();
  setVoice(screen, { status: "transcribing", active: true });
  act(() => mockOnText("she ate 200 g at 8"));
  setVoice(screen, { status: "idle", active: false });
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

test("the find row opens the full search and 'type instead' opens Quick add", () => {
  const screen = render(<VoiceTab />);
  fireEvent.press(screen.getByTestId("voice-tab-find"));
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/service/discover", params: { all: "1" } });
  fireEvent.press(screen.getByTestId("voice-tab-type"));
  expect(mockPush).toHaveBeenLastCalledWith("/quick-add");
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
  expect(screen.getByTestId("voice-tab-history")).toBeTruthy();
  fireEvent.press(screen.getByTestId("entry-open-qa-1"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/quick-add", params: { draft: "qa-1" } });
  await act(async () => {
    fireEvent.press(screen.getByTestId("entry-delete-qa-1"));
  });
  expect((await readEntries(42)).map((e) => e.id)).toEqual(["qa-2"]);
  expect(screen.queryByTestId("voice-tab-drafts")).toBeNull();
});
