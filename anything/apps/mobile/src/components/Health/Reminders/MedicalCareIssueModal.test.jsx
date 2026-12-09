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

describe.each(["en", "es"])("Add a note shows the notes already saved (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });

  test("a dose with a saved note lists it above the new note", () => {
    const dose = {
      id: "dose_1",
      title: "Heartworm Prevention",
      savedNotes: [{ text: "Todo ok", reaction: "no", at: "2026-12-09T12:00:00.000Z" }],
    };
    const screen = render(
      <MedicalCareIssueModal visible followUp reminder={dose} onClose={jest.fn()} onSubmit={jest.fn()} />,
    );
    expect(screen.getByTestId("medical-care-saved-notes")).toBeTruthy();
    expect(screen.getByText(L[lang].savedNotesTitle)).toBeTruthy();
    expect(screen.getByText("Todo ok")).toBeTruthy();
    expect(screen.getByPlaceholderText(L[lang].followUpPlaceholder)).toBeTruthy();
  });

  test("a reaction saved without text still shows", () => {
    const dose = { id: "dose_2", title: "Apoquel", savedNotes: [{ text: "", reaction: "yes", at: null }] };
    const screen = render(
      <MedicalCareIssueModal visible followUp reminder={dose} onClose={jest.fn()} onSubmit={jest.fn()} />,
    );
    expect(screen.getByText(L[lang].savedReaction)).toBeTruthy();
    expect(screen.getByText(L[lang].savedNoText)).toBeTruthy();
  });

  test("no saved notes: no list, the usual placeholder", () => {
    const screen = render(
      <MedicalCareIssueModal visible followUp reminder={{ id: "d3", title: "X" }} onClose={jest.fn()} onSubmit={jest.fn()} />,
    );
    expect(screen.queryByTestId("medical-care-saved-notes")).toBeNull();
  });
});
