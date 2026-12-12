// Business mode: the visit summary editor. The vet corrects the sections; "save to the pet's record" and "email"
// save the corrections first; a walk-in's details are editable and needed before emailing.

import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import VisitSummaryScreen, { isDirty } from "./visit-summary";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock("es").useTranslation(),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({ id: "77" }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/useActiveProvider", () => ({
  useActiveProvider: () => ({ activeProvider: { id: 3, name: "North Clinic" } }),
}));

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const linked = (over) => ({
  id: 77,
  linked: true,
  pet_name: "Luna",
  client_name: "Olivia",
  has_owner_email: true,
  visit_date: "2026-12-12",
  status: "draft",
  shared_at: null,
  emailed_at: null,
  transcript: "Luna tiene otitis.",
  summary: { reason: "Se rasca la oreja", findings: "Otitis", diagnosis: "", treatment: "", next_steps: "" },
  ...over,
});

let current;
let client;

beforeEach(() => {
  current = linked();
  global.fetch = jest.fn(async (url, init) => {
    const method = init?.method || "GET";
    const body = init?.body ? JSON.parse(init.body) : null;
    if (method === "PATCH") {
      current = { ...current, ...body, summary: { ...current.summary, ...(body.summary || {}) } };
      return reply({ summary: current });
    }
    if (url.endsWith("/share") && method === "POST") {
      current = { ...current, shared_at: "2026-12-12T12:00:00Z", status: "final" };
      return reply({ summary: current });
    }
    if (url.endsWith("/email")) {
      current = { ...current, emailed_at: "2026-12-12T12:00:00Z", status: "final" };
      return reply({ sent: true, summary: current });
    }
    return reply({ summary: current });
  });
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => {
  client?.clear();
  jest.restoreAllMocks();
});

const open = () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  return render(
    <QueryClientProvider client={client}>
      <VisitSummaryScreen />
    </QueryClientProvider>,
  );
};
const writes = () =>
  global.fetch.mock.calls
    .filter(([, init]) => init?.method && init.method !== "GET")
    .map(([url, init]) => [init.method, url, init.body ? JSON.parse(init.body) : null]);

test("isDirty notices section and walk-in changes", () => {
  const saved = linked();
  const draft = { summary: { ...saved.summary } };
  expect(isDirty(saved, draft)).toBe(false);
  expect(isDirty(saved, { summary: { ...saved.summary, diagnosis: "Otitis externa" } })).toBe(true);
  const walkIn = { ...saved, linked: false, pet_name: "Toby" };
  expect(isDirty(walkIn, { summary: { ...saved.summary }, pet_name: "Tobi" })).toBe(true);
});

test("a correction is saved before the summary goes on the pet's record", async () => {
  const s = open();
  await waitFor(() => expect(s.getByTestId("visit-summary-section-diagnosis")).toBeTruthy());
  expect(global.fetch.mock.calls[0][0]).toBe("/api/providers/3/visit-summaries/77");
  expect(s.getByTestId("visit-summary-linked")).toBeTruthy();
  fireEvent.changeText(s.getByTestId("visit-summary-section-diagnosis"), "Otitis externa");

  await act(async () => fireEvent.press(s.getByTestId("visit-summary-share")));
  await waitFor(() => expect(s.getByTestId("visit-summary-on-record")).toBeTruthy());
  const [patch, share] = writes();
  expect(patch[0]).toBe("PATCH");
  expect(patch[2].summary.diagnosis).toBe("Otitis externa");
  expect(patch[2].pet_name).toBeUndefined();
  expect(share.slice(0, 2)).toEqual(["POST", "/api/providers/3/visit-summaries/77/share"]);
});

test("email goes to the owner's account address and is marked as sent", async () => {
  const s = open();
  await waitFor(() => expect(s.getByTestId("visit-summary-email-send")).toBeTruthy());
  await act(async () => fireEvent.press(s.getByTestId("visit-summary-email-send")));
  await waitFor(() => expect(s.getByTestId("visit-summary-emailed")).toBeTruthy());
  expect(writes()).toEqual([["POST", "/api/providers/3/visit-summaries/77/email", {}]]);
  expect(Alert.alert).toHaveBeenCalled();
});

test("a walk-in needs an email before sending, and the details typed are saved with it", async () => {
  current = linked({ linked: false, pet_name: "", client_name: "", client_email: "", has_owner_email: false });
  const s = open();
  await waitFor(() => expect(s.getByTestId("visit-summary-walkin")).toBeTruthy());
  expect(s.getByTestId("visit-summary-need-email")).toBeTruthy();
  expect(s.queryByTestId("visit-summary-share")).toBeNull();

  fireEvent.changeText(s.getByTestId("visit-summary-pet"), "Toby");
  fireEvent.changeText(s.getByTestId("visit-summary-owner"), "Ana");
  fireEvent.changeText(s.getByTestId("visit-summary-email"), "ana@example.com");
  expect(s.queryByTestId("visit-summary-need-email")).toBeNull();

  await act(async () => fireEvent.press(s.getByTestId("visit-summary-email-send")));
  await waitFor(() => expect(writes()).toHaveLength(2));
  const [patch, send] = writes();
  expect(patch[2]).toMatchObject({ pet_name: "Toby", client_name: "Ana", client_email: "ana@example.com" });
  expect(send[1]).toBe("/api/providers/3/visit-summaries/77/email");
});

test("the recording's text can be shown", async () => {
  const s = open();
  await waitFor(() => expect(s.getByTestId("visit-summary-transcript-toggle")).toBeTruthy());
  expect(s.queryByTestId("visit-summary-transcript")).toBeNull();
  fireEvent.press(s.getByTestId("visit-summary-transcript-toggle"));
  expect(s.getByText("Luna tiene otitis.")).toBeTruthy();
});
