// Registrar > Historial (Tats, Dec 2026): every log of the last 30 days, easy to find, with its note (add / edit /
// delete) and "Delete this entry" for a mistake. EN + ES.
import React from "react";
import { render, fireEvent, act, waitFor } from "@testing-library/react-native";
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
jest.mock("@/components/DateField", () => {
  const { Text } = require("react-native");
  return ({ testID, value }) => <Text testID={testID}>{value}</Text>;
});
jest.mock("@/components/TimeField", () => {
  const { Text } = require("react-native");
  return ({ testID, value }) => <Text testID={testID}>{value}</Text>;
});

import LogHistoryModal from "./LogHistoryModal";

const L = {
  en: require("@/i18n/locales/en.json").health,
  es: require("@/i18n/locales/es.json").health,
};
const now = new Date();
const at = (daysAgo, h) => {
  const d = new Date(now);
  d.setDate(d.getDate() - daysAgo);
  d.setHours(h, 0, 0, 0);
  return d.toISOString();
};
const ENTRIES = [
  { type: "food", id: 1, at: at(0, 9), notes: "Dejó la mitad", data: { meal_type: "Cena" } },
  { type: "walk", id: 2, at: at(1, 8), notes: null, data: { duration_minutes: 30 } },
  { type: "poo", id: 3, at: at(2, 9), notes: null, data: {} },
];

let calls;
const mockFetch = (canEdit = true) => {
  calls = [];
  global.fetch = jest.fn(async (url, init) => {
    calls.push([url, init]);
    if (!init || init.method === undefined) {
      return { ok: true, json: async () => ({ entries: ENTRIES, canEdit }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  });
};

afterEach(() => {
  delete global.__lang;
  jest.restoreAllMocks();
});

describe.each(["en", "es"])("LogHistoryModal (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });

  test("loads only when opened, and lists the dog's logs by day with their notes", async () => {
    mockFetch();
    const { rerender, getByTestId, getByText } = render(
      <LogHistoryModal visible={false} petId={5} petName="Mango" onClose={jest.fn()} />,
    );
    expect(global.fetch).not.toHaveBeenCalled();
    rerender(<LogHistoryModal visible petId={5} petName="Mango" onClose={jest.fn()} />);
    await waitFor(() => getByTestId("log-history-entry-food:1"));
    expect(calls[0][0]).toBe("/api/health/log-history?petId=5&days=30");
    getByText("Cena");
    getByText(L[lang].logHistory.types.walk);
    getByTestId("log-history-entry-poo:3");
    getByText(L[lang].todayView.doneNote.replace("{{note}}", "Dejó la mitad"));
  });

  test("filters by kind", async () => {
    mockFetch();
    const { getByTestId, queryByTestId } = render(<LogHistoryModal visible petId={5} onClose={jest.fn()} />);
    await waitFor(() => getByTestId("log-history-entry-food:1"));
    fireEvent.press(getByTestId("log-history-filter-walk"));
    expect(queryByTestId("log-history-entry-food:1")).toBeNull();
    getByTestId("log-history-entry-walk:2");
    fireEvent.press(getByTestId("log-history-filter-bathroom"));
    getByTestId("log-history-entry-poo:3");
  });

  test("adds a note to a stool log from Editar registro", async () => {
    mockFetch();
    const { getByTestId, getByText } = render(<LogHistoryModal visible petId={5} onClose={jest.fn()} />);
    await waitFor(() => getByTestId("log-history-entry-poo:3"));
    fireEvent.press(getByTestId("log-history-entry-poo:3"));
    fireEvent.press(getByTestId("care-note-edit-entry"));
    fireEvent.changeText(getByTestId("edit-log-notes"), "Con moco");
    await act(async () => {
      fireEvent.press(getByTestId("edit-log-save"));
    });
    const patch = calls.find(([, init]) => init?.method === "PATCH");
    expect(patch[0]).toBe("/api/health/log-history?type=poo&id=3");
    expect(JSON.parse(patch[1].body)).toEqual({ notes: "Con moco" });
    getByText(L[lang].todayView.doneNote.replace("{{note}}", "Con moco"));
  });

  test("deletes an entry logged by mistake, after asking", async () => {
    mockFetch();
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const { getByTestId, queryByTestId } = render(<LogHistoryModal visible petId={5} onClose={jest.fn()} />);
    await waitFor(() => getByTestId("log-history-entry-walk:2"));
    fireEvent.press(getByTestId("log-history-entry-walk:2"));
    fireEvent.press(getByTestId("care-note-delete-entry"));
    expect(calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe(L[lang].careNote.deleteEntryTitle);
    await act(async () => {
      await buttons.find((b) => b.style === "destructive").onPress();
    });
    const del = calls.find(([, init]) => init?.method === "DELETE");
    expect(del[0]).toBe("/api/health/log-history?type=walk&id=2");
    expect(queryByTestId("log-history-entry-walk:2")).toBeNull();
  });

  test("a caregiver sees the notes but cannot change or delete", async () => {
    mockFetch(false);
    const { getByTestId, queryByTestId } = render(<LogHistoryModal visible petId={5} onClose={jest.fn()} />);
    await waitFor(() => getByTestId("log-history-entry-food:1"));
    fireEvent.press(getByTestId("log-history-entry-food:1"));
    getByTestId("care-note-saved");
    expect(queryByTestId("care-note-input")).toBeNull();
    expect(queryByTestId("care-note-delete-entry")).toBeNull();
  });

  test("type to search: title, kind, note and day, ignoring accents and case", async () => {
    mockFetch();
    const { getByTestId, queryByTestId, getByText } = render(<LogHistoryModal visible petId={5} onClose={jest.fn()} />);
    await waitFor(() => getByTestId("log-history-entry-food:1"));
    // A word from the note, typed without the accent.
    fireEvent.changeText(getByTestId("log-history-search"), "DEJO la");
    getByTestId("log-history-entry-food:1");
    expect(queryByTestId("log-history-entry-walk:2")).toBeNull();
    // The meal's title.
    fireEvent.changeText(getByTestId("log-history-search"), "cena");
    getByTestId("log-history-entry-food:1");
    expect(queryByTestId("log-history-entry-poo:3")).toBeNull();
    // The kind, in the app's language.
    fireEvent.changeText(getByTestId("log-history-search"), L[lang].logHistory.types.walk);
    getByTestId("log-history-entry-walk:2");
    expect(queryByTestId("log-history-entry-food:1")).toBeNull();
    // Nothing matches: says so, with the words typed.
    fireEvent.changeText(getByTestId("log-history-search"), "zzz");
    getByText(L[lang].logHistory.emptySearch.replace("{{query}}", "zzz").replace("{{days}}", "30"));
    // Clearing brings everything back.
    fireEvent.press(getByTestId("log-history-search-clear"));
    getByTestId("log-history-entry-poo:3");
    getByTestId("log-history-entry-food:1");
  });

  test("search and the kind filter work together", async () => {
    mockFetch();
    const { getByTestId, queryByTestId } = render(<LogHistoryModal visible petId={5} onClose={jest.fn()} />);
    await waitFor(() => getByTestId("log-history-entry-food:1"));
    fireEvent.press(getByTestId("log-history-filter-bathroom"));
    fireEvent.changeText(getByTestId("log-history-search"), "cena");
    expect(queryByTestId("log-history-entry-food:1")).toBeNull();
    getByTestId("log-history-empty");
  });
});
