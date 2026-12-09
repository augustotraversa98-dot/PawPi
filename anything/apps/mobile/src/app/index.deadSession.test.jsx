// A dead session (server answers a session_expired 401 on the startup fetch — e.g. a pre-#582 ghost
// Google token) must be CLEARED from the Keychain and land on Welcome, NOT the "couldn't reach PawPi" screen.
// Uses the REAL auth store (only expo-secure-store is faked) so this proves the Keychain item is
// actually deleted with the same key + options it was written under.

import React from "react";
import { render, waitFor } from "@testing-library/react-native";

jest.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock("expo-router", () => ({
  Redirect: ({ href }) => {
    const { Text } = require("react-native");
    return <Text>{`redirect:${href}`}</Text>;
  },
  useRouter: () => ({ replace: jest.fn() }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("@react-native-async-storage/async-storage", () => ({ setItem: jest.fn() }));
jest.mock("../../__create/boot-trace", () => ({ markBootStep: jest.fn(), markBootComplete: jest.fn() }));
jest.mock("@/utils/notificationDeepLink", () => ({ markNavigationReady: jest.fn() }));
jest.mock("@/components/ui", () => ({ PawMark: () => null }));
// Signing out runs the identity-change cleanup, which lazily loads the whole notifications module (expo-notifications): ~3.4 s on a cold
// Jest cache or a loaded machine, spent INSIDE the first test's 1 s findByText, so it failed there and passed on a warm cache. This
// file proves the Keychain item is deleted and the user lands on Welcome; the cleanup's own behaviour has its own tests
// (sessionCleanup.test.js), so it is stubbed here exactly as index.launch.test.jsx does.
jest.mock("@/utils/auth/sessionCleanup", () => ({
  ...jest.requireActual("@/utils/auth/sessionCleanup"),
  cleanUpAfterIdentityChange: jest.fn(),
}));

import * as SecureStore from "expo-secure-store";
import { useAuthStore, authKey, secureStoreOptions } from "@/utils/auth/store";
import { markBearerSent } from "@/utils/auth/sessionHealth";
import EntryPoint from "./index";
import { markNavigationReady } from "@/utils/notificationDeepLink";

const GOOD = "eyJhbGciOiJkaXIifQ..abc-_1.def.ghi";

test("startup 401 deletes the Keychain token and lands on Welcome (not the network-error screen)", async () => {
  useAuthStore.setState({ isReady: true, auth: { jwt: GOOD } });
  // (the real fetch wrapper marks a response whose request carried the Bearer token; the code only counts then)
  global.fetch = jest.fn(() => {
    const res = {
      ok: false,
      status: 401,
      headers: { get: (h) => (h.toLowerCase() === "x-pawpi-error-code" ? "session_expired" : null) },
      clone() { return this; },
      json: async () => ({ error: "expired", code: "session_expired" }),
    };
    markBearerSent(res);
    return Promise.resolve(res);
  });

  const { findByText, queryByText } = render(<EntryPoint />);

  await findByText("redirect:/welcome");
  expect(queryByText("Try again")).toBeNull();
  // R4-2: the parked notification tap is told where the person went, so it is not opened on top of Welcome.
  await waitFor(() => expect(markNavigationReady).toHaveBeenCalledWith("/welcome"));
  await waitFor(() =>
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(authKey, secureStoreOptions),
  );
  expect(useAuthStore.getState().auth).toBeNull();
});

test("a BARE startup 401 (no session_expired code, re-check unavailable) keeps the token and shows the retry screen", async () => {
  SecureStore.deleteItemAsync.mockClear();
  useAuthStore.setState({ isReady: true, auth: { jwt: GOOD } });
  global.fetch = jest.fn(() =>
    Promise.resolve({
      ok: false,
      status: 401,
      headers: { get: () => null },
      clone() { return this; },
      json: async () => ({ error: "Unauthorized" }),
    }),
  );

  const { findByText, queryByText } = render(<EntryPoint />);

  await findByText("Try again");
  expect(queryByText("redirect:/welcome")).toBeNull();
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  expect(useAuthStore.getState().auth).toEqual({ jwt: GOOD });
});
