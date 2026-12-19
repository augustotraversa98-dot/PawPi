// Settings → Account shows the signed-in email and offers Change password (QA account review, 2026-12-05).
// Change password only asks the existing reset flow to email a link to the SIGNED-IN address; the app never handles a password.
import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en"));
// appAlert translates through the i18next singleton (getI18n), which the mock above doesn't provide;
// resolve it against the same catalog instead (same pattern as BarkModal.androidPass.test.jsx).
jest.mock("@/utils/appAlert", () => {
  const { useTranslation } = require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en");
  const { t } = useTranslation();
  return { friendlyErrorMessage: (_e, key) => t(key) };
});

import AccountIdentityRows, { FORGOT_PASSWORD_PATH } from "./AccountIdentityRows";
import { useAuthStore } from "@/utils/auth/store";

const en = require("@/i18n/locales/en.json");
const es = require("@/i18n/locales/es.json");

const signIn = (email) => useAuthStore.setState({ auth: { jwt: "x", user: { id: "1", email } } });

afterEach(() => {
  jest.restoreAllMocks();
  useAuthStore.setState({ auth: null });
});

describe.each([
  ["en", en],
  ["es", es],
])("AccountIdentityRows (%s)", (lang, dict) => {
  it("has every string in this language", () => {
    for (const key of ["yourName", "editNameLabel", "editNamePlaceholder", "editNameRequired", "editNameSave", "editNameSaving", "editNameError", "signedInAs", "changePassword", "changePasswordHint", "changePasswordConfirmTitle", "changePasswordConfirmBody", "changePasswordSend", "changePasswordSentTitle", "changePasswordSentBody", "changePasswordErrorTitle", "changePasswordSending"]) {
      expect(typeof dict.settings[key]).toBe("string");
    }
  });
});

it("shows the signed-in email", () => {
  signIn("alex@example.com");
  const { getByText, getByTestId } = render(<AccountIdentityRows />);
  expect(getByTestId("signed-in-email")).toBeTruthy();
  expect(getByText("alex@example.com")).toBeTruthy();
});

it("shows nothing without an email", () => {
  signIn(undefined);
  const { queryByTestId } = render(<AccountIdentityRows />);
  expect(queryByTestId("signed-in-email")).toBeNull();
  expect(queryByTestId("change-password")).toBeNull();
  expect(queryByTestId("edit-name")).toBeNull();
});

it("shows the current name and lets you change it", async () => {
  signIn("alex@example.com");
  global.fetch = jest.fn(async (url) => {
    if (url === "/api/user-profile") return { ok: true, json: async () => ({ profile: { full_name: "Juan Previaje" } }) };
    return { ok: true, json: async () => ({}) };
  });
  const { getByTestId, getByText, queryByText, queryByTestId } = render(<AccountIdentityRows />);

  await waitFor(() => expect(getByText("Juan Previaje")).toBeTruthy());
  fireEvent.press(getByTestId("edit-name"));
  fireEvent.changeText(getByTestId("edit-name-input"), "Ine Rau");
  fireEvent.press(getByTestId("edit-name-save"));

  await waitFor(() =>
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/user-profile",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ full_name: "Ine Rau" }) }),
    ),
  );
  await waitFor(() => expect(queryByTestId("edit-name-form")).toBeNull());
  expect(getByText("Ine Rau")).toBeTruthy();
  expect(queryByText("Juan Previaje")).toBeNull();
});

it("blocks saving an empty name", async () => {
  signIn("alex@example.com");
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ profile: { full_name: "Juan Previaje" } }) }));
  const alerts = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId } = render(<AccountIdentityRows />);

  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
  fireEvent.press(getByTestId("edit-name"));
  fireEvent.changeText(getByTestId("edit-name-input"), "   ");
  fireEvent.press(getByTestId("edit-name-save"));

  expect(alerts).toHaveBeenCalledWith(en.common.error, en.settings.editNameRequired);
  expect(global.fetch).toHaveBeenCalledTimes(1); // no PATCH sent
});

it("a failed name save says so, with nothing technical", async () => {
  signIn("alex@example.com");
  global.fetch = jest.fn(async (url, init) => {
    if (init?.method === "PATCH") return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, json: async () => ({ profile: { full_name: "Juan Previaje" } }) };
  });
  const alerts = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId } = render(<AccountIdentityRows />);

  await waitFor(() => expect(getByTestId("edit-name")).toBeTruthy());
  fireEvent.press(getByTestId("edit-name"));
  fireEvent.changeText(getByTestId("edit-name-input"), "Ine Rau");
  fireEvent.press(getByTestId("edit-name-save"));

  await waitFor(() => expect(alerts).toHaveBeenCalled());
  expect(alerts.mock.calls[alerts.mock.calls.length - 1][1]).toBe(en.settings.editNameError);
});

it("Change password asks first, then emails the link to the signed-in address", async () => {
  signIn("alex@example.com");
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
  const alerts = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId } = render(<AccountIdentityRows />);
  // Let the mount-time name fetch settle before asserting the button press triggers nothing on its own.
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
  global.fetch.mockClear();

  fireEvent.press(getByTestId("change-password"));
  expect(global.fetch).not.toHaveBeenCalled();
  const [, body, buttons] = alerts.mock.calls[0];
  expect(body).toContain("alex@example.com");
  buttons.find((b) => b.style !== "cancel").onPress();

  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
  const [url, init] = global.fetch.mock.calls[0];
  expect(url).toBe(FORGOT_PASSWORD_PATH);
  expect(init.method).toBe("POST");
  expect(JSON.parse(init.body)).toEqual({ email: "alex@example.com", lang: global.__lang === "es" ? "es" : "en" });
  await waitFor(() => expect(alerts).toHaveBeenCalledTimes(2));
  expect(alerts.mock.calls[1][1]).toContain("alex@example.com");
});

it("a failed request says so, with nothing technical", async () => {
  signIn("alex@example.com");
  global.fetch = jest.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }));
  const alerts = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId } = render(<AccountIdentityRows />);
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
  global.fetch.mockClear();

  fireEvent.press(getByTestId("change-password"));
  alerts.mock.calls[0][2].find((b) => b.style !== "cancel").onPress();
  await waitFor(() => expect(alerts).toHaveBeenCalledTimes(2));
  expect(alerts.mock.calls[1][0]).toBe(en.settings.changePasswordErrorTitle);
});
