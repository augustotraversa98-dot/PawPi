// Night run 3 — health trackers:
//  - R2-C-16: Android Back / the X on a tracker with typed details asks "Discard changes?" first
//    (untouched or just-saved trackers close at once). EN + ES.
//  - R2-C-12: the 1.5 s "Saved!" auto-close timer is cancelled when the sheet closes, so reopening it
//    within 1.5 s no longer closes the NEW sheet.
import React from "react";
import { Alert, Modal, TextInput } from "react-native";
import { render, fireEvent, act } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Luna" } }) }));
jest.mock("expo-image-picker", () => ({}));
jest.mock("@/utils/useUpload", () => {
  const hook = () => [jest.fn(async () => ({ key: "k" })), { loading: false }];
  return { __esModule: true, default: hook, useUpload: hook };
});
jest.mock("@/components/ui/PrivateImage", () => ({ __esModule: true, default: () => null }));
const mockQueryResult = { data: { logs: [] }, isLoading: false };
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn(async () => {}) }),
  useQuery: () => mockQueryResult,
}));
jest.mock("@/hooks/useHealthTracking", () => ({
  useLogPoo: () => ({ mutateAsync: jest.fn(async () => ({})), isPending: false }),
  useLogFood: () => ({ mutateAsync: jest.fn(async () => ({})), isPending: false }),
}));

import PeeTrackerModal from "./Pee/PeeTrackerModal";
import PooTrackerModal from "./Poo/PooTrackerModal";
import VomitTrackerModal from "./Vomit/VomitTrackerModal";
import FoodWaterTrackerModal from "./FoodWater/FoodWaterTrackerModal";
import WeightModal from "./Weight/WeightModal";
import WellnessLogModal from "./WellnessCheck/WellnessLogModal";

const back = (api) => act(() => api.UNSAFE_getByType(Modal).props.onRequestClose());
const lastTextInput = (api) => api.UNSAFE_getAllByType(TextInput).at(-1);

const toDetails = (key) => (api, c) => fireEvent.press(api.getByText(c.trackers[key].somethingChanged));
const CASES = [
  ["Pee", (p) => <PeeTrackerModal {...p} />, toDetails("pee")],
  ["Poo", (p) => <PooTrackerModal {...p} />, toDetails("poo")],
  ["Vomit", (p) => <VomitTrackerModal {...p} />, toDetails("vomit")],
  ["Food", (p) => <FoodWaterTrackerModal {...p} />, (api, c) => {
    fireEvent.press(api.getByText(c.trackers.foodWater.optionFood));
    fireEvent.press(api.getByText(c.trackers.foodWater.somethingChanged));
  }],
  ["Weight", (p) => <WeightModal {...p} />, () => {}],
  ["Wellness log", (p) => <WellnessLogModal {...p} reminder={{ id: "r1", checkType: "temperature", title: "Temp" }} />, () => {}],
];

describe.each(["en", "es"])("%s", (lang) => {
  const c = require(`@/i18n/locales/${lang}.json`);
  beforeEach(() => {
    global.__lang = lang;
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    global.alert = jest.fn();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    delete global.__lang;
  });

  test.each(CASES)("%s: untouched form closes on Back with no prompt", (_n, el, open) => {
    const onClose = jest.fn();
    const api = render(el({ visible: true, onClose }));
    open(api, c);
    back(api);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test.each(CASES)("%s: typed notes ask before Back / X throws them away", (_n, el, open) => {
    const onClose = jest.fn();
    const api = render(el({ visible: true, onClose }));
    open(api, c);
    fireEvent.changeText(lastTextInput(api), "Comió pasto 🐶");
    back(api);
    expect(onClose).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const [title, , buttons] = Alert.alert.mock.calls[0];
    expect(title).toBe(c.leftoverUi.discardTitle);
    act(() => buttons[0].onPress()); // Keep editing
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.press(api.getAllByLabelText(c.common.close)[0]);
    expect(Alert.alert).toHaveBeenCalledTimes(2);
    act(() => Alert.alert.mock.calls[1][2][1].onPress()); // Discard
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("Pee: closing during 'Saved!' and reopening within 1.5 s keeps the new sheet open", async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ log: { id: 1 } }) }));
    const onClose = jest.fn();
    const api = render(<PeeTrackerModal visible onClose={onClose} />);
    await act(async () => {
      fireEvent.press(api.getByText(c.trackers.pee.sameAsUsual));
    });
    // Saved: the X closes at once (nothing to discard) …
    fireEvent.press(api.getAllByLabelText(c.common.close)[0]);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    // … the parent hides and reopens it inside the 1.5 s window.
    api.rerender(<PeeTrackerModal visible={false} onClose={onClose} />);
    api.rerender(<PeeTrackerModal visible onClose={onClose} />);
    act(() => jest.advanceTimersByTime(2000));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("Food: the auto-close still fires when the sheet is left open, and only once", async () => {
    jest.useFakeTimers();
    const onClose = jest.fn();
    const api = render(<FoodWaterTrackerModal visible onClose={onClose} />);
    fireEvent.press(api.getByText(c.trackers.foodWater.optionFood));
    await act(async () => {
      fireEvent.press(api.getByText(c.trackers.foodWater.sameAsUsual));
    });
    act(() => jest.advanceTimersByTime(1500));
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => jest.advanceTimersByTime(5000));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("Poo: a parent-side close (visible=false) cancels the pending auto-close", async () => {
    jest.useFakeTimers();
    const onClose = jest.fn();
    const api = render(<PooTrackerModal visible onClose={onClose} />);
    await act(async () => {
      fireEvent.press(api.getByText(c.trackers.poo.sameAsUsual));
    });
    api.rerender(<PooTrackerModal visible={false} onClose={onClose} />);
    act(() => jest.advanceTimersByTime(2000));
    expect(onClose).not.toHaveBeenCalled();
  });
});
