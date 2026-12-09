// R3-5-06 — "Something was off" (medical care issue): a double tap on Save posted the issue twice
// (two medical-care logs). One save at a time; the button is disabled while saving; a failed save
// lets the owner try again. Choices are radios with their selected state (EN + ES).
import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/KeyboardSafeSheet", () => {
  const { View } = require("react-native");
  return ({ visible, header, children }) =>
    visible ? (
      <View>
        {header}
        {children}
      </View>
    ) : null;
});

import MedicalCareIssueModal from "./MedicalCareIssueModal";

const L = {
  en: require("@/i18n/locales/en.json").routinesUi.medicalCareIssue,
  es: require("@/i18n/locales/es.json").routinesUi.medicalCareIssue,
};
const reminder = { id: "r1", title: "Apoquel" };

afterEach(() => {
  delete global.__lang;
});

describe.each(["en", "es"])("MedicalCareIssueModal (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });

  test("two quick taps on Save send ONE issue", async () => {
    let finish;
    const onSubmit = jest.fn(() => new Promise((r) => (finish = r)));
    const screen = render(<MedicalCareIssueModal visible reminder={reminder} onClose={jest.fn()} onSubmit={onSubmit} />);
    const save = screen.getByTestId("medical-care-issue-save");
    let press;
    for (let n = save; n && !press; n = n.parent) if (typeof n.props?.onPress === "function") press = n.props.onPress;
    await act(async () => {
      // both taps land before React re-renders
      press();
      press();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("medical-care-issue-save").props.accessibilityState).toMatchObject({ disabled: true });
    await act(async () => finish());
    expect(screen.getByTestId("medical-care-issue-save").props.accessibilityState).toMatchObject({ disabled: false });
  });

  test("a failed save can be tried again", async () => {
    const onSubmit = jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(undefined);
    const screen = render(<MedicalCareIssueModal visible reminder={reminder} onClose={jest.fn()} onSubmit={onSubmit} />);
    await act(async () => {
      fireEvent.press(screen.getByText(L[lang].saveIssue));
    });
    await act(async () => {
      fireEvent.press(screen.getByText(L[lang].saveIssue));
    });
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  test("answers are radios with their selected state, and the chosen answer is sent", async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const screen = render(<MedicalCareIssueModal visible reminder={reminder} onClose={jest.fn()} onSubmit={onSubmit} />);
    const partially = screen.getByRole("radio", { name: L[lang].partially });
    expect(partially.props.accessibilityState).toMatchObject({ selected: false });
    fireEvent.press(partially);
    expect(screen.getByRole("radio", { name: L[lang].partially }).props.accessibilityState).toMatchObject({ selected: true });
    await act(async () => {
      fireEvent.press(screen.getByText(L[lang].saveIssue));
    });
    expect(onSubmit).toHaveBeenCalledWith({ reactionOrIssue: { given: "partially", reaction: "no" }, notes: "" });
  });
});

// TestFlight 1.0.7 (12-09): reopening "Add a note" showed an empty form, so "Todo ok" written earlier looked lost.
describe.each(["en", "es"])("saved notes on a follow-up (%s)", (lang) => {
  const H = {
    en: require("@/i18n/locales/en.json").health.reminders.medicalCareIssue,
    es: require("@/i18n/locales/es.json").health.reminders.medicalCareIssue,
  }[lang];
  beforeEach(() => {
    global.__lang = lang;
  });

  test("the notes already saved are shown above the form", () => {
    const { getByText, getByTestId } = render(
      <MedicalCareIssueModal
        visible
        followUp
        reminder={reminder}
        onClose={() => {}}
        onSubmit={jest.fn()}
        savedNotes={[{ text: "Todo ok", reaction: "no", at: "2026-12-09T12:05:00.000Z" }]}
      />,
    );
    expect(getByTestId("medical-care-saved-notes")).toBeTruthy();
    expect(getByText("Todo ok")).toBeTruthy();
    expect(getByText(H.savedNotesLabel)).toBeTruthy();
    expect(getByText(H.addAnotherNoteLabel)).toBeTruthy();
  });

  test("no saved notes: no section, the usual label", () => {
    const { queryByTestId, getByText } = render(
      <MedicalCareIssueModal visible followUp reminder={reminder} onClose={() => {}} onSubmit={jest.fn()} />,
    );
    expect(queryByTestId("medical-care-saved-notes")).toBeNull();
    expect(getByText(H.notesLabel)).toBeTruthy();
  });
});
