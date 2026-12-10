// TestFlight build 44: "Chequeo general" saved as "Todo bien" stayed open on History with the answer still in the
// form, so closing asked "¿Descartar cambios?" for a check already saved, and the open form invited a second save
// (two logs 11 s apart). A save now closes the sheet, once, with no prompt. EN + ES.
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

import WellnessLogModal from "./WellnessLogModal";

const reminder = { id: "reminder_37_general_0_2026-12-06", routineId: 37, wellnessCheckItemIndex: 0, checkType: "general", title: "Chequeo general", scheduledAt: "2026-12-06T13:00:00.000Z" };

describe.each(["en", "es"])("%s", (lang) => {
  const c = require(`@/i18n/locales/${lang}.json`);
  let resolveSave;
  beforeEach(() => {
    global.__lang = lang;
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    global.fetch = jest.fn(() => new Promise((r) => { resolveSave = () => r({ ok: true, json: async () => ({}) }); }));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    delete global.__lang;
    delete global.fetch;
  });

  test("saving closes the sheet with no discard prompt, and a double tap saves once", async () => {
    const onClose = jest.fn();
    const onSaved = jest.fn();
    const api = render(<WellnessLogModal visible reminder={reminder} onClose={onClose} onSaved={onSaved} />);
    fireEvent.press(api.getByText(/^(All good|Todo bien)$/));
    const save = api.getByText(c.health.wellness.saveEntry);
    fireEvent.press(save);
    fireEvent.press(save);
    await act(async () => { resolveSave(); });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith(reminder.id);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test("untouched: Back closes with no prompt", () => {
    const onClose = jest.fn();
    const api = render(<WellnessLogModal visible reminder={reminder} onClose={onClose} />);
    act(() => api.UNSAFE_getByType(Modal).props.onRequestClose());
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
