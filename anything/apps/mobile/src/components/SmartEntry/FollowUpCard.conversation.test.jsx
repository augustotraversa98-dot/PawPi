// The conversation in Quick add's follow-up card: PawPi says the question (after what it understood, on the first one),
// then listens for the answer by itself; an answer it cannot read is asked again once, out loud.
import React from "react";
import { render, waitFor, act } from "@testing-library/react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, key) => (key === "then" ? undefined : () => null) }));
jest.mock("react-i18next", () => ({ useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock("es").useTranslation() }));
jest.mock("@/components/DateField", () => () => null);
jest.mock("@/components/TimeField", () => () => null);
const mockSay = jest.fn(async () => {});
jest.mock("@/utils/smartEntry/playAudio", () => ({ sayLine: (...a) => mockSay(...a), stopQuestion: jest.fn() }));
const mockAnswer = jest.fn();
jest.mock("@/utils/smartEntry/api", () => ({ requestAnswer: (...a) => mockAnswer(...a) }));
let mockOnText;
let mockVoice;
jest.mock("@/hooks/useRecordedVoiceInput", () => ({
  useRecordedVoiceInput: ({ onText }) => {
    mockOnText = onText;
    return mockVoice;
  },
}));
jest.mock("@/hooks/useVoiceInput", () => ({ useVoiceInput: () => ({ available: false }) }));

import FollowUpCard from "./FollowUpCard";

const QUESTION = { item_id: "i1", field: "weight", text: "¿Cuánto pesa Mango?" };
const DRAFT = { id: "i1", type: "weight", petId: 7, fields: { date: "2026-12-10" } };

const makeVoice = () => ({ available: true, mode: "recorded", status: "idle", active: false, problem: null, start: jest.fn(), stop: jest.fn(), cancel: jest.fn(), clearProblem: jest.fn() });

beforeEach(() => {
  jest.clearAllMocks();
  mockVoice = makeVoice();
});

const card = (props = {}) => (
  <FollowUpCard
    question={QUESTION}
    draft={DRAFT}
    remaining={1}
    today="2026-12-10"
    locale="es"
    info={{ voice: true, speak: true, maxSeconds: 60 }}
    speakAloud
    conversation
    lead="Anoté 1 cosa."
    onAnswer={jest.fn()}
    onSkip={jest.fn()}
    {...props}
  />
);

test("says what it understood and the question, then listens for the answer by itself", async () => {
  render(card());
  await waitFor(() => expect(mockVoice.start).toHaveBeenCalledWith({ base: "", language: "es", autoStop: true, pauseMs: 3000 }));
  expect(mockSay.mock.calls[0][0]).toEqual(expect.objectContaining({ text: "Anoté 1 cosa. ¿Cuánto pesa Mango?", speak: true, locale: "es", petId: 7 }));
});

test("without the server's voice the question is on screen and it still listens", async () => {
  render(card({ info: { voice: true, speak: false, maxSeconds: 60 } }));
  await waitFor(() => expect(mockVoice.start).toHaveBeenCalledTimes(1));
});

test("outside a conversation nothing listens by itself", async () => {
  render(card({ conversation: false }));
  await act(async () => {});
  expect(mockVoice.start).not.toHaveBeenCalled();
});

test("an answer it cannot read: says so and listens once more", async () => {
  mockAnswer.mockResolvedValue({ ok: true, value: null });
  const screen = render(card());
  await waitFor(() => expect(mockVoice.start).toHaveBeenCalledTimes(1));
  mockVoice = { ...mockVoice, active: true, status: "listening" };
  screen.rerender(card());
  act(() => mockOnText("mmm no sé qué decir"));
  mockVoice = { ...mockVoice, active: false, status: "idle" };
  await act(async () => screen.rerender(card()));
  await waitFor(() => expect(mockVoice.start).toHaveBeenCalledTimes(2));
  expect(mockSay).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId("follow-up-not-understood")).toBeTruthy();
});
