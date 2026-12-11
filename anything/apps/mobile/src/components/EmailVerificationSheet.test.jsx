// "Confirm your email" sheet: sends the code as soon as it opens, confirms by itself on the 6th digit, shows the wrong /
// expired answers, and closes once confirmed.
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, act, waitFor } from "@testing-library/react-native";
import { EmailVerificationSheet } from "./EmailVerificationSheet";
import useEmailVerificationStore from "@/store/emailVerificationStore";

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k, o) => (o?.email ? `${k}:${o.email}` : k), i18n: { language: "es" } }),
}));
jest.mock("@/components/KeyboardSafeSheet", () => {
  const { View } = require("react-native");
  return ({ visible, header, footer, children }) =>
    visible ? (
      <View>
        {header}
        {children}
        {typeof footer === "function" ? footer({}) : footer}
      </View>
    ) : null;
});

const reply = (status, data) => Promise.resolve({ ok: status < 400, status, json: async () => data });

beforeEach(() => {
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  global.fetch = jest.fn((url) =>
    url.endsWith("/send") ? reply(200, { sent: true, email: "t***@example.com" }) : reply(200, { verified: true }),
  );
  act(() => useEmailVerificationStore.getState().hide());
});

test("closed: renders nothing and sends nothing", () => {
  const { queryByTestId } = render(<EmailVerificationSheet />);
  expect(queryByTestId("email-verification-code")).toBeNull();
  expect(global.fetch).not.toHaveBeenCalled();
});

test("opening sends the code in the app's language and shows the masked address", async () => {
  const { findByText } = render(<EmailVerificationSheet />);
  act(() => useEmailVerificationStore.getState().show());
  expect(await findByText("emailVerify.bodyWithEmail:t***@example.com")).toBeTruthy();
  const [url, init] = global.fetch.mock.calls[0];
  expect(url).toBe("/api/account/email-verification/send");
  expect(JSON.parse(init.body)).toEqual({ lang: "es" });
  // Re-renders never re-send: one code per opening.
  await act(() => new Promise((r) => setTimeout(r, 50)));
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test("the 6th digit confirms by itself and closes the sheet", async () => {
  const { getByTestId } = render(<EmailVerificationSheet />);
  act(() => useEmailVerificationStore.getState().show());
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
  fireEvent.changeText(getByTestId("email-verification-code"), "12 34 56");
  await waitFor(() => expect(useEmailVerificationStore.getState().open).toBe(false));
  const [url, init] = global.fetch.mock.calls[1];
  expect(url).toBe("/api/account/email-verification/confirm");
  expect(JSON.parse(init.body)).toEqual({ code: "123456" });
  expect(Alert.alert).toHaveBeenCalledWith("emailVerify.doneTitle", "emailVerify.doneBody");
});

test("a wrong code says so, clears the field and keeps the sheet open", async () => {
  global.fetch = jest.fn((url) =>
    url.endsWith("/send") ? reply(200, { sent: true, email: "t***@example.com" }) : reply(400, { code: "wrong_code" }),
  );
  const { getByTestId, findByText } = render(<EmailVerificationSheet />);
  act(() => useEmailVerificationStore.getState().show());
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
  fireEvent.changeText(getByTestId("email-verification-code"), "000000");
  expect(await findByText("emailVerify.wrongCode")).toBeTruthy();
  expect(getByTestId("email-verification-code").props.value).toBe("");
  expect(useEmailVerificationStore.getState().open).toBe(true);
});

test("already confirmed (e.g. on another device): the send answer closes the sheet", async () => {
  global.fetch = jest.fn(() => reply(200, { verified: true }));
  render(<EmailVerificationSheet />);
  act(() => useEmailVerificationStore.getState().show());
  await waitFor(() => expect(useEmailVerificationStore.getState().open).toBe(false));
});
