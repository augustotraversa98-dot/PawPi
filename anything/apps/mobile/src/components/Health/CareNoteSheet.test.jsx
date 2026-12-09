// "Agregar nota" on a meal or walk (Health > Today "Done today"): one note per meal / walk, with Editar / Eliminar like the
// dose notes, and the earlier notes on the same meal (or on walks) under it. EN + ES.
import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";
import { Alert } from "react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/KeyboardSafeSheet", () => {
  const { View } = require("react-native");
  return ({ visible, header, children }) =>
    visible ? (
      <View>
        {typeof header === "function" ? header({ requestClose: () => {} }) : header}
        {children}
      </View>
    ) : null;
});

import CareNoteSheet from "./CareNoteSheet";

const L = {
  en: require("@/i18n/locales/en.json").health.careNote,
  es: require("@/i18n/locales/es.json").health.careNote,
};
const MEAL = { key: "food:10", kind: "food", id: 10, at: "2026-06-10T19:30:00.000Z", note: null };
const HISTORY = [{ key: "food:9", kind: "food", id: 9, at: "2026-06-09T19:30:00.000Z", note: "Dejó la mitad" }];

afterEach(() => {
  delete global.__lang;
  jest.restoreAllMocks();
});

describe.each(["en", "es"])("CareNoteSheet (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });

  test("adds a note: Save is off until something is typed, then saves the trimmed text once", async () => {
    let finish;
    const onSave = jest.fn(() => new Promise((r) => (finish = r)));
    const { getByTestId, getByText } = render(
      <CareNoteSheet visible entry={MEAL} title="Cena" history={HISTORY} onSave={onSave} onDelete={jest.fn()} onClose={jest.fn()} />,
    );
    getByText(L[lang].title);
    expect(getByTestId("care-note-save").props.accessibilityState.disabled).toBe(true);
    fireEvent.changeText(getByTestId("care-note-input"), "  Comió poco ");
    fireEvent.press(getByTestId("care-note-save"));
    fireEvent.press(getByTestId("care-note-save"));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(MEAL, "Comió poco");
    await act(async () => finish());
  });

  test("shows the earlier notes on the same meal", () => {
    const { getByText, getByTestId } = render(
      <CareNoteSheet visible entry={MEAL} title="Cena" history={HISTORY} onSave={jest.fn()} onDelete={jest.fn()} onClose={jest.fn()} />,
    );
    getByText(L[lang].historyTitle);
    getByTestId("care-note-history-9");
    getByText("Dejó la mitad");
  });

  test("no earlier notes: says so", () => {
    const { getByText } = render(
      <CareNoteSheet visible entry={MEAL} title="Cena" history={[]} onSave={jest.fn()} onDelete={jest.fn()} onClose={jest.fn()} />,
    );
    getByText(L[lang].historyEmpty);
  });

  test("a saved note: Edit loads it, Save changes sends the new text", async () => {
    const onSave = jest.fn(async () => {});
    const entry = { ...MEAL, note: "Comió poco" };
    const { getByText, getByTestId, queryByTestId } = render(
      <CareNoteSheet visible entry={entry} title="Cena" onSave={onSave} onDelete={jest.fn()} onClose={jest.fn()} />,
    );
    getByTestId("care-note-saved");
    // one note per meal: no second box until Edit
    expect(queryByTestId("care-note-input")).toBeNull();
    fireEvent.press(getByText(L[lang].edit));
    expect(getByTestId("care-note-input").props.value).toBe("Comió poco");
    // unchanged: nothing to save
    expect(getByTestId("care-note-save").props.accessibilityState.disabled).toBe(true);
    fireEvent.changeText(getByTestId("care-note-input"), "Comió poco y vomitó");
    getByText(L[lang].saveChanges);
    await act(async () => {
      fireEvent.press(getByTestId("care-note-save"));
    });
    expect(onSave).toHaveBeenCalledWith(entry, "Comió poco y vomitó");
  });

  test("Delete asks first, then clears the note", async () => {
    const onDelete = jest.fn(async () => {});
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const entry = { ...MEAL, note: "Comió poco" };
    const { getByText } = render(
      <CareNoteSheet visible entry={entry} title="Cena" onSave={jest.fn()} onDelete={onDelete} onClose={jest.fn()} />,
    );
    fireEvent.press(getByText(L[lang].delete));
    expect(onDelete).not.toHaveBeenCalled();
    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe(L[lang].deleteTitle);
    await act(async () => {
      buttons.find((b) => b.style === "destructive").onPress();
    });
    expect(onDelete).toHaveBeenCalledWith(entry);
  });
});
