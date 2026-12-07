// Ticket 2.42 — owner adds a dated entry to the append-only history log.

import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("@/components/DateField", () => () => null);
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { ScrollView } = require("react-native");
  return (props) => <ScrollView {...props} />;
});
jest.mock("@/utils/dateUtils", () => ({
  getLocalPostDateString: () => "2026-06-18",
}));

import { AddVetNoteModal } from "./AddVetNoteModal";

beforeEach(() => {
  global.fetch = jest.fn();
});

test("renders the append-only framing", () => {
  const { getByText } = render(
    <AddVetNoteModal visible petId={3} onClose={jest.fn()} onSaved={jest.fn()} />,
  );
  expect(getByText("Add to history")).toBeTruthy();
  expect(getByText(/append-only/i)).toBeTruthy();
});

test("POSTs an owner-authored entry (no vetName) then refetches + closes", async () => {
  global.fetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
  const onSaved = jest.fn();
  const onClose = jest.fn();
  const { getByText, getByPlaceholderText } = render(
    <AddVetNoteModal visible petId={3} onClose={onClose} onSaved={onSaved} />,
  );

  fireEvent.changeText(
    getByPlaceholderText(/What happened/i),
    "Limping on left paw",
  );
  fireEvent.press(getByText("Add entry"));

  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(global.fetch).toHaveBeenCalledWith(
    "/api/vet-record/notes",
    expect.objectContaining({ method: "POST" }),
  );
  const body = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body).toMatchObject({
    petId: 3,
    noteDate: "2026-06-18",
    note: "Limping on left paw",
  });
  expect(body.vetName).toBeUndefined(); // owner-authored → labelled "You"
  expect(onClose).toHaveBeenCalled();
});

// Night run 2 (R2-E): discard guard + double-tap guard, same pattern as AddVetRecordModal (#951).
describe("leaving a typed entry", () => {
  const { Alert } = require("react-native");
  beforeEach(() => jest.spyOn(Alert, "alert").mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  test("X on an empty form closes right away", () => {
    const onClose = jest.fn();
    const { getByTestId } = render(<AddVetNoteModal visible petId={3} onClose={onClose} />);
    fireEvent.press(getByTestId("add-note-close"));
    expect(onClose).toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test("X on a typed entry asks first; Keep editing keeps it, Discard closes", () => {
    const onClose = jest.fn();
    const { getByTestId, getByPlaceholderText } = render(
      <AddVetNoteModal visible petId={3} onClose={onClose} />,
    );
    fireEvent.changeText(getByPlaceholderText(/What happened/i), "Vómitos — 2 veces 🐶");
    fireEvent.press(getByTestId("add-note-close"));
    expect(onClose).not.toHaveBeenCalled();
    const [title, , buttons] = Alert.alert.mock.calls[0];
    expect(title).toBe("Discard changes?");
    expect(buttons.map((b) => b.style)).toEqual(["cancel", "destructive"]);
    buttons[1].onPress();
    expect(onClose).toHaveBeenCalled();
  });

  test("whitespace-only text is not a draft", () => {
    const onClose = jest.fn();
    const { getByTestId, getByPlaceholderText } = render(
      <AddVetNoteModal visible petId={3} onClose={onClose} />,
    );
    fireEvent.changeText(getByPlaceholderText(/What happened/i), "   ");
    fireEvent.press(getByTestId("add-note-close"));
    expect(onClose).toHaveBeenCalled();
  });
});

test("a double tap on Add entry posts once", async () => {
  let resolve;
  global.fetch.mockReturnValue(new Promise((r) => { resolve = r; }));
  const { UNSAFE_root, getByPlaceholderText } = render(
    <AddVetNoteModal visible petId={3} onClose={jest.fn()} onSaved={jest.fn()} />,
  );
  fireEvent.changeText(getByPlaceholderText(/What happened/i), "Checkup");
  // Both taps land in the same frame, before React re-renders with saving=true.
  const { onPress } = UNSAFE_root.findAll(
    (n) => n.props.accessibilityLabel === "Add entry" && typeof n.props.onPress === "function",
  )[0].props;
  act(() => {
    onPress();
    onPress();
  });
  expect(global.fetch).toHaveBeenCalledTimes(1);
  resolve({ ok: true, json: () => Promise.resolve({}) });
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
});
