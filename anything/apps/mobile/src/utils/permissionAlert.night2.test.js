// Night run 2 (area I): the two permission helpers are one module now, and H-09 — an in-app rationale BEFORE the
// system location dialog, with Settings once the dialog can no longer appear.
import { Alert, Linking } from "react-native";
import { alertPermissionRefused, requestLocationWithRationale, openAppSettings } from "./permissionAlert";

const en = require("@/i18n/locales/en.json");
const es = require("@/i18n/locales/es.json");
const tEs = (k) => k.split(".").reduce((o, p) => o?.[p], es) ?? k;

let alertSpy;
beforeEach(() => {
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

const pressButton = (text) => {
  const buttons = alertSpy.mock.calls[alertSpy.mock.calls.length - 1][2];
  buttons.find((b) => b.text === text).onPress();
};

test("the old utils/permissionDeniedAlert module is gone (one helper for the whole app)", () => {
  expect(() => require("./permissionDeniedAlert")).toThrow();
});

test("alertPermissionRefused: can still ask → a plain explanation; blocked → Cancel + Open settings", () => {
  const labels = { title: "T", body: "B", cancelLabel: "C", settingsLabel: "S" };
  alertPermissionRefused({ status: "denied", canAskAgain: true }, labels);
  expect(alertSpy.mock.calls[0]).toEqual(["T", "B"]);
  alertPermissionRefused({ status: "denied", canAskAgain: false }, labels);
  expect(alertSpy.mock.calls[1][2].map((b) => b.text)).toEqual(["C", "S"]);
  pressButton("S");
  expect(Linking.openSettings).toHaveBeenCalledTimes(1);
});

test("openAppSettings never rejects, even when the platform throws synchronously", async () => {
  Linking.openSettings.mockImplementation(() => {
    throw new Error("no activity");
  });
  await expect(openAppSettings()).resolves.toBeUndefined();
});

const makeLocation = (current, asked = { status: "granted" }) => ({
  getForegroundPermissionsAsync: jest.fn(async () => current),
  requestForegroundPermissionsAsync: jest.fn(async () => asked),
});

test("already granted: no rationale, no system dialog", async () => {
  const Location = makeLocation({ status: "granted", canAskAgain: true });
  await expect(requestLocationWithRationale(Location, tEs)).resolves.toBe("granted");
  expect(alertSpy).not.toHaveBeenCalled();
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

test("never asked: the Spanish rationale comes first; Continuar opens the system dialog", async () => {
  const Location = makeLocation({ status: "undetermined", canAskAgain: true });
  const result = requestLocationWithRationale(Location, tEs);
  await Promise.resolve();
  await Promise.resolve();
  const [title, body, buttons] = alertSpy.mock.calls[0];
  expect(title).toBe(es.common.locationWhyTitle);
  expect(body).toBe(es.common.locationWhyBody);
  expect(buttons.map((b) => b.text)).toEqual([es.common.notNow, es.common.continue]);
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  pressButton(es.common.continue);
  await expect(result).resolves.toBe("granted");
  expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
});

test("never asked + 'Ahora no': no system dialog, the screen gets 'undetermined'", async () => {
  const Location = makeLocation({ status: "undetermined", canAskAgain: true });
  const result = requestLocationWithRationale(Location, tEs);
  await Promise.resolve();
  await Promise.resolve();
  pressButton(es.common.notNow);
  await expect(result).resolves.toBe("undetermined");
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

test("blocked for good: no dead system call; with explainBlocked it offers Abrir ajustes", async () => {
  const Location = makeLocation({ status: "denied", canAskAgain: false });
  await expect(requestLocationWithRationale(Location, tEs)).resolves.toBe("denied");
  expect(alertSpy).not.toHaveBeenCalled();
  await requestLocationWithRationale(Location, tEs, { explainBlocked: true });
  expect(alertSpy.mock.calls[0][0]).toBe(es.common.locationOffTitle);
  pressButton(es.common.openSettings);
  expect(Linking.openSettings).toHaveBeenCalled();
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
});

test("a failing permissions API resolves 'denied' (never throws)", async () => {
  const Location = { getForegroundPermissionsAsync: jest.fn(async () => { throw new Error("x"); }) };
  await expect(requestLocationWithRationale(Location, tEs)).resolves.toBe("denied");
});

test("new copy exists in EN and ES and is translated", () => {
  for (const k of ["notNow", "continue", "locationWhyTitle", "locationWhyBody", "discardTitle", "discardBody", "discardConfirm", "keepEditing"]) {
    expect(typeof en.common[k]).toBe("string");
    expect(typeof es.common[k]).toBe("string");
    expect(es.common[k]).not.toBe(en.common[k]);
  }
});

// Android QA 2026-12-12: Stores asked "¿Usar tu ubicación?" every time it opened, even after "Ahora no".
describe("auto asks (a screen asking as it opens) stay quiet after one 'Ahora no'", () => {
  const AsyncStorage = require("@react-native-async-storage/async-storage");
  const { LOCATION_NOT_NOW_KEY } = require("./permissionAlert");
  const flush = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  };
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  test("first open asks; after 'Ahora no' the next open does not; a tap (not auto) still asks", async () => {
    const Location = makeLocation({ status: "undetermined", canAskAgain: true });
    const first = requestLocationWithRationale(Location, tEs, { auto: true });
    await flush();
    expect(alertSpy).toHaveBeenCalledTimes(1);
    pressButton(es.common.notNow);
    await expect(first).resolves.toBe("undetermined");
    await flush();
    expect(await AsyncStorage.getItem(LOCATION_NOT_NOW_KEY)).toBe("1");

    await expect(requestLocationWithRationale(Location, tEs, { auto: true })).resolves.toBe("undetermined");
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();

    const tapped = requestLocationWithRationale(Location, tEs);
    await flush();
    expect(alertSpy).toHaveBeenCalledTimes(2);
    pressButton(es.common.continue);
    await expect(tapped).resolves.toBe("granted");
    await flush();
    expect(await AsyncStorage.getItem(LOCATION_NOT_NOW_KEY)).toBeNull();
  });
});
