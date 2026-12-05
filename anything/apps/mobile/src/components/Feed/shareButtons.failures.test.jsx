// R6-3-02: the feed share buttons (daily post, memory slide, stat card) treated every failure as a silent no-op:
// a photo that never decoded, a snapshot that failed or a phone with no share target left a Share tap doing nothing.
// They now say so in the app language. Closing the share sheet is not a failure (expo-sharing resolves), a second
// tap while a share is in progress is ignored, and leaving the screen mid-capture shows nothing later.
// view-shot + expo-sharing are auto-mocked (root __mocks__).
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";

jest.mock("react-i18next", () => {
  const mock = require("@/i18n/testMock").makeReactI18nextMock("es");
  const es = require("@/i18n/locales/es.json");
  const t = (k) => k.split(".").reduce((o, p) => (o == null ? o : o[p]), es);
  return { ...mock, getI18n: () => ({ t }) };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props) => <View {...props} /> };
});

import { captureRef } from "react-native-view-shot";
import * as Sharing from "expo-sharing";
import { DailyShareButton } from "./DailyShareButton";
import { MemoryShareButton } from "./MemoryShareButton";

const ES_FAILED = "No se pudo compartir. Probá de nuevo.";
let alert;

beforeEach(() => {
  jest.clearAllMocks();
  captureRef.mockResolvedValue("file://capture.png");
  Sharing.isAvailableAsync.mockResolvedValue(true);
  Sharing.shareAsync.mockResolvedValue();
  alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => {
  alert.mockRestore();
  jest.useRealTimers();
});

const daily = () => render(<DailyShareButton petName="Toby" photoUri="https://x/p.png" />);

test("a shared (or dismissed) sheet shows no message", async () => {
  const { getByTestId } = daily();
  fireEvent.press(getByTestId("daily-share"));
  fireEvent(getByTestId("share-card-image"), "load");
  await waitFor(() => expect(Sharing.shareAsync).toHaveBeenCalledTimes(1));
  expect(alert).not.toHaveBeenCalled();
});

test("no share target on the phone: a Spanish message, not silence", async () => {
  Sharing.isAvailableAsync.mockResolvedValue(false);
  const { getByTestId } = daily();
  fireEvent.press(getByTestId("daily-share"));
  fireEvent(getByTestId("share-card-image"), "load");
  await waitFor(() => expect(alert).toHaveBeenCalledWith(ES_FAILED));
  expect(Sharing.shareAsync).not.toHaveBeenCalled();
});

test("the snapshot fails: a message", async () => {
  captureRef.mockRejectedValue(new Error("view-shot failed"));
  const { getByTestId } = render(<MemoryShareButton petName="Toby" card={{ photoUri: "https://x/m.png" }} />);
  fireEvent.press(getByTestId("memory-share"));
  fireEvent(getByTestId("memory-card-image"), "load");
  await waitFor(() => expect(alert).toHaveBeenCalledWith(ES_FAILED));
});

test("the photo never decodes: a message once the share is abandoned", async () => {
  const { getByTestId } = daily();
  fireEvent.press(getByTestId("daily-share"));
  fireEvent(getByTestId("share-card-image"), "error");
  await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));
  expect(alert).toHaveBeenCalledWith(ES_FAILED);
});

test("a second tap while the first share is in progress is ignored (no false failure later)", async () => {
  jest.useFakeTimers();
  let finishShare;
  Sharing.shareAsync.mockImplementation(() => new Promise((r) => (finishShare = r)));
  const { getByTestId } = daily();
  fireEvent.press(getByTestId("daily-share"));
  fireEvent(getByTestId("share-card-image"), "load");
  await act(async () => {});
  expect(Sharing.shareAsync).toHaveBeenCalledTimes(1);

  fireEvent.press(getByTestId("daily-share"));
  await act(async () => jest.advanceTimersByTime(6000));
  expect(alert).not.toHaveBeenCalled();
  await act(async () => finishShare());
  expect(Sharing.shareAsync).toHaveBeenCalledTimes(1);
});

test("leaving the screen while the stat card is being prepared shows nothing later", async () => {
  jest.useFakeTimers();
  const { ShareCardButton } = require("./ShareCardButton");
  const { getByTestId, unmount } = render(
    <ShareCardButton card={{ kind: "walks", value: 3 }} pet={{ name: "Toby", handle: "toby" }} label="Compartir" />,
  );
  fireEvent.press(getByTestId("share-card-button"));
  unmount();
  await act(async () => jest.advanceTimersByTime(6000));
  expect(alert).not.toHaveBeenCalled();
});
