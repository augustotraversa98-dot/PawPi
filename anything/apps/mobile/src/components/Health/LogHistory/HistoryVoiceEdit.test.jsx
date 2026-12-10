// Registrar > Historial by voice (Tats, Dec 2026): say the change, see it, accept or not. Nothing is saved before "Accept";
// nothing shows while voice logging is off. EN + ES. The voice hook is a fake the test drives.
import React from "react";
import { render, fireEvent, act, waitFor } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => {
    const lang = global.__lang || "en";
    return { ...require("@/i18n/testMock").makeReactI18nextMock(lang).useTranslation(), i18n: { language: lang } };
  },
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, key) => (key === "then" ? undefined : () => null) }));
jest.mock("@/utils/auth/store", () => ({ useAuthStore: (select) => select({ auth: { user: { id: 42 } } }) }));
jest.mock("@/utils/smartEntry/voiceConsent", () => ({ hasVoiceConsent: async () => true, grantVoiceConsent: async () => {} }));
let mockInfo;
jest.mock("@/hooks/useSmartEntryStatus", () => ({ useSmartEntryInfo: () => mockInfo }));
let mockVoice;
let mockOnText;
jest.mock("@/hooks/useVoiceInput", () => ({
  useVoiceInput: ({ onText }) => {
    mockOnText = onText;
    return mockVoice;
  },
}));
jest.mock("@/hooks/useRecordedVoiceInput", () => ({ useRecordedVoiceInput: () => ({ available: false, active: false }) }));

import HistoryVoiceEdit from "./HistoryVoiceEdit";

const L = { en: require("@/i18n/locales/en.json").health, es: require("@/i18n/locales/es.json").health };
const DINNER = { type: "food", id: 41, at: "2026-12-09T23:30:00.000Z", notes: null, data: { meal_type: "Cena" } };
const SAID = "Agregá una nota a la cena de ayer: Mango comió muy rápido";
const EDIT = { type: "food", id: 41, at: DINNER.at, action: "add_note", note: "Mango comió muy rápido", previous: null, added: "Mango comió muy rápido" };

const idleVoice = () => ({
  available: true,
  mode: "dictation",
  status: "idle",
  listening: false,
  active: false,
  problem: null,
  start: jest.fn(),
  stop: jest.fn(),
  cancel: jest.fn(),
  clearProblem: jest.fn(),
});

let calls;
const mockServer = (answer) => {
  calls = [];
  global.fetch = jest.fn(async (url, init) => {
    calls.push([url, init]);
    return { ok: true, status: 200, json: async () => answer };
  });
};

// Speak: the take starts, the words arrive, the take ends.
const speak = (view, words) => {
  mockVoice = { ...idleVoice(), status: "listening", listening: true, active: true };
  view.rerender(view.element());
  act(() => mockOnText(words));
  mockVoice = idleVoice();
  view.rerender(view.element());
};

const mount = (onApply = jest.fn(async () => {})) => {
  const element = () => <HistoryVoiceEdit petId={5} petName="Mango" entries={[DINNER]} onApply={onApply} />;
  const view = render(element());
  view.element = element;
  return { view, onApply };
};

beforeEach(() => {
  mockInfo = { enabled: true, voice: false, voiceProvider: null, maxSeconds: 60, voiceAllowed: true };
  mockVoice = idleVoice();
});
afterEach(() => {
  delete global.__lang;
});

describe.each(["en", "es"])("HistoryVoiceEdit (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });

  test("nothing at all while voice logging is off; an insights opt-out does not turn it off (2026-12-10)", () => {
    mockInfo = { ...mockInfo, enabled: false };
    expect(mount().view.queryByTestId("log-history-voice")).toBeNull();
    mockInfo = { enabled: true, voice: false, maxSeconds: 60, voiceAllowed: false };
    expect(mount().view.queryByTestId("log-history-voice")).toBeTruthy();
  });

  test("the take ends → the change is proposed at once; Accept saves it, nothing before", async () => {
    mockServer({ edits: [EDIT], question: "", applied: false });
    const { view, onApply } = mount();
    view.getByText(L[lang].logHistory.voice.title);
    speak(view, SAID);
    await waitFor(() => view.getByTestId("log-history-voice-edit-food:41"));
    expect(calls[0][0]).toBe("/api/smart-entry/history-edit");
    const sent = JSON.parse(calls[0][1].body);
    expect(sent).toMatchObject({ petId: 5, text: SAID, locale: lang });
    view.getByText(L[lang].logHistory.voice.addNote.replace("{{note}}", "Mango comió muy rápido"));
    view.getByText("Cena");
    expect(onApply).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(view.getByTestId("log-history-voice-accept-food:41"));
    });
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ type: "food", id: 41, note: "Mango comió muy rápido" }));
    view.getByTestId("log-history-voice-saved-food:41");
  });

  test("No leaves the entry as it was", async () => {
    mockServer({ edits: [EDIT], question: "" });
    const { view, onApply } = mount();
    speak(view, SAID);
    await waitFor(() => view.getByTestId("log-history-voice-reject-food:41"));
    fireEvent.press(view.getByTestId("log-history-voice-reject-food:41"));
    view.getByText(L[lang].logHistory.voice.rejected);
    expect(onApply).not.toHaveBeenCalled();
  });

  test("no entry found: the server's question, or a plain hint", async () => {
    mockServer({ edits: [], question: "¿La cena del lunes o la del martes?" });
    const { view } = mount();
    speak(view, SAID);
    await waitFor(() => view.getByText("¿La cena del lunes o la del martes?"));
    mockServer({ edits: [], question: "" });
    speak(view, SAID);
    await waitFor(() => view.getByText(L[lang].logHistory.voice.nothing));
  });

  test("a failed save keeps Accept there to try again", async () => {
    mockServer({ edits: [EDIT], question: "" });
    const { view } = mount(jest.fn(async () => {
      throw new Error("offline");
    }));
    speak(view, SAID);
    await waitFor(() => view.getByTestId("log-history-voice-accept-food:41"));
    await act(async () => {
      fireEvent.press(view.getByTestId("log-history-voice-accept-food:41"));
    });
    view.getByTestId("log-history-voice-accept-food:41");
    expect(view.queryByTestId("log-history-voice-saved-food:41")).toBeNull();
  });
});
