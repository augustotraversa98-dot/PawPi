// Walk routine sheet (round 2, area D):
//   - the preset walks are named in the app language (Spanish users got "Morning walk" in reminders);
//   - a failed save keeps the sheet open with the walks as typed (it closed first and lost them);
//   - Back on an edited sheet asks before discarding;
//   - the header and the Save bar respect the safe areas (60 px top / 30 px bottom were fixed numbers, H-08);
//   - the count picker keeps its last option above the Android navigation bar (H-08) and the pace is translated.

import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";
import { Alert, Modal } from "react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 48, left: 0, right: 0 }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/components/TimeField", () => {
  const { Text } = require("react-native");
  return ({ value }) => <Text>{value}</Text>;
});
jest.mock("@/utils/calendarIntegration", () => ({ addWalkToCalendar: jest.fn() }));

import WalkRoutineModal from "./WalkRoutineModal";

beforeEach(() => {
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const flat = (style) => Object.assign({}, ...[].concat(style).flat(Infinity).filter(Boolean));

function renderNew(onSave = jest.fn(), onClose = jest.fn()) {
  const api = render(
    <WalkRoutineModal visible onClose={onClose} onSave={onSave} onDelete={jest.fn()} editingRoutine={null} petName="Mango" />,
  );
  return { ...api, onSave, onClose };
}

test("count picker: Spanish copy, bottom inset over the navigation bar, backdrop closes", () => {
  const { getByText, getByTestId, onClose } = renderNew();
  expect(getByText("Dos veces por día")).toBeTruthy();
  expect(flat(getByTestId("walk-count-sheet").props.style).paddingBottom).toBeGreaterThanOrEqual(48 + 16);
  fireEvent.press(getByTestId("walk-count-backdrop"));
  expect(onClose).toHaveBeenCalled();
});

test("twice a day: the preset walks are named in Spanish and saved that way", async () => {
  const onSave = jest.fn().mockResolvedValue(undefined);
  const { getByText, getAllByText, getByTestId, onClose } = renderNew(onSave);
  fireEvent.press(getByText("Dos veces por día"));
  expect(getByText("Caminata de la mañana")).toBeTruthy();
  expect(getByText("Caminata de la tarde")).toBeTruthy();
  expect(getAllByText("Ritmo Normal")).toHaveLength(2);
  await act(async () => {
    fireEvent.press(getByTestId("walk-routine-save"));
  });
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave.mock.calls[0][0].walks.map((w) => w.name)).toEqual(["Caminata de la mañana", "Caminata de la tarde"]);
  // The parent closes the sheet once the routine is stored.
  expect(onClose).not.toHaveBeenCalled();
});

test("a save still in flight: a second tap does not save again", async () => {
  let finish;
  const onSave = jest.fn(() => new Promise((res) => (finish = res)));
  const { getByText, getByTestId } = renderNew(onSave);
  fireEvent.press(getByText("Una vez por día"));
  await act(async () => {
    fireEvent.press(getByTestId("walk-routine-save"));
  });
  await act(async () => {
    fireEvent.press(getByTestId("walk-routine-save"));
  });
  expect(onSave).toHaveBeenCalledTimes(1);
  await act(async () => finish());
});

test("the header and the Save bar sit inside the safe areas", () => {
  const { getByText, getByTestId, UNSAFE_getAllByType } = renderNew();
  fireEvent.press(getByText("Una vez por día"));
  const header = getByTestId("walk-routine-header");
  expect(flat(header.props.style).paddingTop).toBe(47 + 16);
  const saveBar = getByTestId("walk-routine-save-bar");
  expect(flat(saveBar.props.style).paddingBottom).toBe(48 + 20);
  expect(UNSAFE_getAllByType(Modal).length).toBeGreaterThan(0);
});

test("Back on an edited routine asks before discarding; untouched closes at once", () => {
  const editing = {
    id: 3,
    walks: [{ name: "Paseo", time: "08:00", pace: "relaxed", durationMinutes: 20 }],
  };
  const onClose = jest.fn();
  const { getByLabelText, getByText, getByDisplayValue, UNSAFE_getByType } = render(
    <WalkRoutineModal visible onClose={onClose} onSave={jest.fn()} onDelete={jest.fn()} editingRoutine={editing} />,
  );
  expect(getByText("Ritmo Relajado")).toBeTruthy(); // not the raw "relaxed"
  fireEvent.press(getByLabelText("Cerrar"));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(Alert.alert).not.toHaveBeenCalled();

  fireEvent.press(getByText("Editar detalles del paseo")); // expand the walk
  fireEvent.changeText(getByDisplayValue("Paseo"), "Paseo largo");
  act(() => UNSAFE_getByType(Modal).props.onRequestClose());
  expect(onClose).toHaveBeenCalledTimes(1);
  const [title, , buttons] = Alert.alert.mock.calls[0];
  expect(title).toBe("¿Descartar cambios?");
  buttons[1].onPress();
  expect(onClose).toHaveBeenCalledTimes(2);
});

test("a walk name cleared to spaces is saved as the stock name, not blank (R5-1)", async () => {
  const onSave = jest.fn().mockResolvedValue(undefined);
  const { getByText, getByTestId, queryAllByPlaceholderText } = renderNew(onSave);
  fireEvent.press(getByText("Una vez por día"));
  fireEvent.press(getByText("Editar detalles del paseo"));
  fireEvent.changeText(queryAllByPlaceholderText("Nombre del paseo")[0], "   ");
  await act(async () => {
    fireEvent.press(getByTestId("walk-routine-save"));
  });
  expect(onSave.mock.calls[0][0].walks[0].name).toBe("Caminata");
});
