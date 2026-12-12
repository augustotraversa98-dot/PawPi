// The onboarding mic: consent once, a take, the server's checked fields handed to the wizard; nothing understood → a hint,
// and the form below stays the way to type it.

import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/utils/auth/store", () => ({ useAuthStore: (pick) => pick({ auth: { user: { id: 5 } } }) }));
jest.mock("@/components/SmartEntry/VoiceConsentScreen", () => {
  const { Pressable, Text } = require("react-native");
  return { __esModule: true, default: ({ onAllow }) => <Pressable testID="consent-allow" onPress={onAllow}><Text>allow</Text></Pressable> };
});
const mockConsent = { has: true };
jest.mock("@/utils/smartEntry/voiceConsent", () => ({
  hasVoiceConsent: jest.fn(async () => mockConsent.has),
  grantVoiceConsent: jest.fn(async () => {}),
}));
const mockProfile = jest.fn();
jest.mock("@/utils/smartEntry/api", () => ({
  requestPetProfile: (...a) => mockProfile(...a),
  fetchQuestionAudio: jest.fn(async () => null),
}));
jest.mock("@/utils/smartEntry/playAudio", () => ({ playQuestion: jest.fn(), stopQuestion: jest.fn() }));
let mockVoice;
let mockOnText;
const makeVoice = () => ({
  available: true,
  mode: "recorded",
  status: "idle",
  active: false,
  problem: null,
  start: jest.fn(),
  stop: jest.fn(),
  cancel: jest.fn(),
  clearProblem: jest.fn(),
});
jest.mock("@/hooks/useRecordedVoiceInput", () => ({
  useRecordedVoiceInput: ({ onText }) => {
    mockOnText = onText;
    return mockVoice;
  },
}));
jest.mock("@/hooks/useVoiceInput", () => ({ useVoiceInput: () => ({ available: false }) }));

import VoiceSetupBar from "./VoiceSetupBar";

const info = { enabled: true, voice: true, speak: false, maxSeconds: 60 };

// Simulates one take: the mic starts, words are heard, the take ends.
async function speak(screen, rerender, props, words) {
  await act(async () => {
    fireEvent.press(screen.getByTestId("onboarding-voice-mic"));
  });
  mockVoice = { ...mockVoice, active: true, status: "listening" };
  rerender(<VoiceSetupBar {...props} />);
  mockOnText(words);
  mockVoice = { ...mockVoice, active: false, status: "idle" };
  await act(async () => {
    rerender(<VoiceSetupBar {...props} />);
  });
}

beforeEach(() => {
  mockVoice = makeVoice();
  mockConsent.has = true;
  mockProfile.mockReset();
});

test("the first step invites the whole description; what was said goes to the server with the step and comes back as fields", async () => {
  mockProfile.mockResolvedValue({ ok: true, fields: { name: "Phoebe", species: "bird" } });
  const onFields = jest.fn();
  const props = { asking: "name", hero: true, info, onFields };
  const screen = render(<VoiceSetupBar {...props} />);
  expect(screen.getByText("Just tell me about your pet")).toBeTruthy();
  await speak(screen, screen.rerender, props, "Es una periquito, se llama Phoebe");
  expect(mockVoice.start).toHaveBeenCalledWith({ base: "", language: "en", autoStop: false });
  await waitFor(() => expect(onFields).toHaveBeenCalledWith({ name: "Phoebe", species: "bird" }));
  expect(mockProfile).toHaveBeenCalledWith(expect.objectContaining({ text: "Es una periquito, se llama Phoebe", asking: "name" }));
});

test("nothing understood → a hint and no fields", async () => {
  mockProfile.mockResolvedValue({ ok: true, fields: {} });
  const onFields = jest.fn();
  const props = { asking: "weight", info, onFields };
  const screen = render(<VoiceSetupBar {...props} />);
  await speak(screen, screen.rerender, props, "mmm no sé");
  await waitFor(() => expect(screen.getByTestId("onboarding-voice-not-understood")).toBeTruthy());
  expect(onFields).not.toHaveBeenCalled();
});

test("consent is asked before the first take", async () => {
  mockConsent.has = false;
  const screen = render(<VoiceSetupBar asking="name" hero info={info} onFields={jest.fn()} />);
  await act(async () => {
    fireEvent.press(screen.getByTestId("onboarding-voice-mic"));
  });
  expect(mockVoice.start).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.press(screen.getByTestId("consent-allow"));
  });
  expect(mockVoice.start).toHaveBeenCalled();
});

test("personal: the first step greets the owner by first name", () => {
  const screen = render(<VoiceSetupBar asking="name" hero person="Augusto" info={info} onFields={jest.fn()} />);
  expect(screen.getByText("Hi Augusto! Just tell me about your pet")).toBeTruthy();
});

test("personal: the first step after the name opens with 'hablemos de Mango' and reads it before the question", async () => {
  const api = require("@/utils/smartEntry/api");
  const screen = render(
    <VoiceSetupBar
      asking="breed"
      question="¿Qué raza es Mango?"
      intro="Genial, Augusto, hablemos de Mango."
      speakAloud
      info={{ ...info, speak: true }}
      onFields={jest.fn()}
    />,
  );
  expect(screen.getByTestId("onboarding-voice-intro").props.children).toBe("Genial, Augusto, hablemos de Mango.");
  await waitFor(() =>
    expect(api.fetchQuestionAudio).toHaveBeenCalledWith({ text: "Genial, Augusto, hablemos de Mango. ¿Qué raza es Mango?", locale: "en" }),
  );
});
