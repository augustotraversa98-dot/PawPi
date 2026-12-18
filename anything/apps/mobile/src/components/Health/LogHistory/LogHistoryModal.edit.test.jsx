// Registrar > Historial > "Editar registro" (Tats, Dec 2026, build 50: "actually change it … write down in there last
// edit at this day at X date and time"). EN + ES.
import React from "react";
import { render, fireEvent, act, waitFor } from "@testing-library/react-native";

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
const at = new Date();
at.setHours(at.getHours() - 2, 0, 0, 0);
const WALK = { type: "walk", id: 2, at: at.toISOString(), notes: null, data: { duration_minutes: 30 } };
const POO = { type: "poo", id: 3, at: at.toISOString(), notes: null, data: { amount: "small" } };

let calls;
const mockFetch = (canEdit = true, entries = [WALK]) => {
  calls = [];
  global.fetch = jest.fn(async (url, init) => {
    calls.push([url, init]);
    if (!init || init.method === undefined) return { ok: true, json: async () => ({ entries, canEdit }) };
    const body = JSON.parse(init.body);
    const entry = entries.find((e) => url.includes(`type=${e.type}&id=${e.id}`));
    if ("fields" in body) {
      return {
        ok: true,
        json: async () => ({ entry: { ...entry, data: { ...entry.data, ...body.fields }, editedAt: new Date().toISOString() } }),
      };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  });
};

afterEach(() => {
  delete global.__lang;
  jest.restoreAllMocks();
});

describe.each(["en", "es"])("Historial: edit an entry (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });

  test("corrects a walk's minutes; only the change is sent; the entry then says when it was last edited", async () => {
    mockFetch();
    const { getByTestId, findByTestId, getByText } = render(<LogHistoryModal visible petId={5} onClose={jest.fn()} />);
    fireEvent.press(await findByTestId("log-history-entry-walk:2"));
    fireEvent.press(getByTestId("care-note-edit-entry"));
    getByText(L[lang].logEdit.title);
    fireEvent.changeText(getByTestId("edit-log-duration"), "45");
    await act(async () => {
      fireEvent.press(getByTestId("edit-log-save"));
    });
    const [url, init] = calls.find(([, i]) => i?.method === "PATCH");
    expect(url).toBe("/api/health/log-history?type=walk&id=2");
    expect(JSON.parse(init.body)).toEqual({ fields: { duration_minutes: 45 } });
    // back on the entry's sheet, with the stamp; and on its row
    await waitFor(() => getByTestId("care-note-edited"));
    expect(getByTestId("care-note-edited").props.children).toMatch(
      new RegExp(`^${L[lang].logEdit.lastEdited.split("{{")[0]}`),
    );
    getByTestId("log-history-edited-walk:2");
  });

  test("a caregiver (read only) gets no edit button", async () => {
    mockFetch(false);
    const { findByTestId, queryByTestId } = render(<LogHistoryModal visible petId={5} onClose={jest.fn()} />);
    fireEvent.press(await findByTestId("log-history-entry-walk:2"));
    expect(queryByTestId("care-note-edit-entry")).toBeNull();
  });

  // The bug Tats hit on TestFlight: opening a poo entry only let him edit its note, never the record (amount, shape,
  // colour…). "Editar registro" now opens every poo field, with the note in the same sheet.
  test("corrects a stool's fields and its note together, from the one 'Editar registro' sheet", async () => {
    mockFetch(true, [POO]);
    const { getByTestId, findByTestId, getByText, queryByTestId } = render(
      <LogHistoryModal visible petId={5} onClose={jest.fn()} />,
    );
    fireEvent.press(await findByTestId("log-history-entry-poo:3"));
    // No separate note edit/delete, or add-note box: just the one "Editar registro" action.
    expect(queryByTestId("care-note-input")).toBeNull();
    fireEvent.press(getByTestId("care-note-edit-entry"));
    getByText(L[lang].logEdit.title);
    fireEvent.press(getByTestId("edit-log-amount-large"));
    fireEvent.changeText(getByTestId("edit-log-notes"), "Con moco");
    await act(async () => {
      fireEvent.press(getByTestId("edit-log-save"));
    });
    const patches = calls.filter(([, i]) => i?.method === "PATCH");
    expect(patches).toHaveLength(2);
    expect(JSON.parse(patches[0][1].body)).toEqual({ fields: { amount: "large" } });
    expect(JSON.parse(patches[1][1].body)).toEqual({ notes: "Con moco" });
    await waitFor(() => getByTestId("care-note-edited"));
  });
});
