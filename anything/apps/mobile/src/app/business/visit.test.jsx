// Business mode: record a consultation. Recording and the patient question start together; "Terminar consulta" saves
// the transcript with the picked patient and opens the editor; a walk-in carries the details typed in; the vet can
// also write a summary by hand. The recorder is mocked (its own tests cover the audio); the hooks run over a mocked fetch.

import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import VisitRecordScreen, { clock, patientBody } from "./visit";

const mockLangRef = { current: "es" };
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLangRef.current).useTranslation(),
}));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: mockPush, canGoBack: () => true }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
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
jest.mock("@/hooks/useActiveProvider", () => ({
  useActiveProvider: () => ({ activeProvider: { id: 3, name: "North Clinic" } }),
}));

const mockRecorder = {
  status: "idle",
  active: false,
  paused: false,
  recording: false,
  text: "",
  seconds: 0,
  problem: null,
  clearProblem: jest.fn(),
  start: jest.fn(),
  pause: jest.fn(),
  resume: jest.fn(),
  finish: jest.fn(),
  cancel: jest.fn(),
};
jest.mock("@/hooks/useVisitRecorder", () => ({ useVisitRecorder: () => mockRecorder }));

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const booking = {
  key: "b-41",
  kind: "booking",
  appointment_id: 41,
  time: "10:30",
  pet_name: "Luna",
  client_name: "Olivia",
  summary_id: null,
};

let overview;
let client;

beforeEach(() => {
  mockLangRef.current = "es";
  mockPush.mockReset();
  Object.assign(mockRecorder, { status: "idle", active: false, paused: false, text: "", seconds: 0, problem: null });
  mockRecorder.start.mockReset().mockImplementation(async () => {
    Object.assign(mockRecorder, { status: "live", active: true, recording: true });
    return true;
  });
  mockRecorder.finish.mockReset().mockResolvedValue({ text: "Luna tiene otitis.", seconds: 300 });
  overview = { live: true, summarize: true, today: [booking], summaries: [] };
  global.fetch = jest.fn(async (url, init) => {
    if (init?.method === "POST") return reply({ summary: { id: 77 }, degraded: false }, 201);
    return typeof overview === "function" ? overview() : reply(overview);
  });
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => {
  client?.clear();
  jest.restoreAllMocks();
});

const open = () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const ui = () => (
    <QueryClientProvider client={client}>
      <VisitRecordScreen />
    </QueryClientProvider>
  );
  const s = render(ui());
  s.again = () => s.rerender(ui());
  return s;
};
const posts = () =>
  global.fetch.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [url, JSON.parse(init.body)]);

test("clock and patientBody", () => {
  expect(clock(0)).toBe("00:00");
  expect(clock(75)).toBe("01:15");
  expect(clock(3725)).toBe("1:02:05");
  expect(patientBody(null)).toEqual({});
  expect(patientBody({ kind: "booking", appointment_id: 41 })).toEqual({ appointment_id: 41 });
  expect(patientBody({ kind: "entry", calendar_entry_id: 9 })).toEqual({ calendar_entry_id: 9 });
  expect(patientBody({ kind: "walkin", pet_name: "Toby", pet_species: "", client_name: "Ana", client_email: "" })).toEqual({
    pet_name: "Toby",
    client_name: "Ana",
  });
});

test("one tap starts the recording and asks which patient at the same time; the booking is saved with the transcript", async () => {
  const s = open();
  await waitFor(() => expect(s.getByTestId("visit-write-by-hand")).toBeTruthy());
  expect(global.fetch.mock.calls[0][0]).toBe("/api/providers/3/visit-summaries");

  await act(async () => fireEvent.press(s.getByTestId("visit-start")));
  expect(mockRecorder.start).toHaveBeenCalledWith({ language: "es", keyterms: ["Luna"] });
  s.again();
  expect(s.getByTestId("visit-recording")).toBeTruthy();
  fireEvent.press(s.getByTestId("visit-patient-b-41"));
  expect(s.getByText("Luna · Olivia")).toBeTruthy();

  await act(async () => fireEvent.press(s.getByTestId("visit-finish")));
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: "/business/visit-summary", params: { id: "77" } }));
  expect(posts()).toEqual([
    ["/api/providers/3/visit-summaries", { transcript: "Luna tiene otitis.", language: "es", appointment_id: 41 }],
  ]);
});

test("a walk-in carries the details the vet typed", async () => {
  const s = open();
  await waitFor(() => expect(s.getByTestId("visit-write-by-hand")).toBeTruthy());
  await act(async () => fireEvent.press(s.getByTestId("visit-start")));
  s.again();
  fireEvent.press(s.getByTestId("visit-patient-walkin"));
  fireEvent.changeText(s.getByTestId("visit-walkin-pet"), "Toby");
  fireEvent.press(s.getByTestId("visit-walkin-species-dog"));
  fireEvent.changeText(s.getByTestId("visit-walkin-owner"), "Ana");
  fireEvent.changeText(s.getByTestId("visit-walkin-email"), "ana@example.com");
  fireEvent.press(s.getByTestId("visit-walkin-done"));

  await act(async () => fireEvent.press(s.getByTestId("visit-finish")));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0][1]).toEqual({
    transcript: "Luna tiene otitis.",
    language: "es",
    pet_name: "Toby",
    pet_species: "dog",
    client_name: "Ana",
    client_email: "ana@example.com",
  });
});

test("write by hand saves an empty draft and opens the editor", async () => {
  const s = open();
  await waitFor(() => expect(s.getByTestId("visit-write-by-hand")).toBeTruthy());
  await act(async () => fireEvent.press(s.getByTestId("visit-write-by-hand")));
  await waitFor(() => expect(mockPush).toHaveBeenCalled());
  expect(posts()[0][1]).toEqual({ transcript: "", language: "es" });
  expect(mockRecorder.start).not.toHaveBeenCalled();
});

test("drafts and sent summaries are listed and open the editor", async () => {
  overview.summaries = [
    { id: 5, pet_name: "Milo", client_name: "Juan", visit_date: "2026-12-10", status: "draft" },
    { id: 6, pet_name: "Kira", visit_date: "2026-12-09", status: "final", shared_at: "2026-12-09T10:00:00Z", emailed_at: null },
  ];
  const s = open();
  await waitFor(() => expect(s.getByTestId("visit-summary-5")).toBeTruthy());
  expect(s.getByText("Milo")).toBeTruthy();
  fireEvent.press(s.getByTestId("visit-summary-6"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/business/visit-summary", params: { id: "6" } });
});

test("before the database change is applied the button is off and says why", async () => {
  overview = () => reply({ code: "visit_summaries_unavailable" }, 503);
  const s = open();
  await waitFor(() => expect(s.getByTestId("visit-problem")).toBeTruthy());
  expect(s.queryByTestId("visit-write-by-hand")).toBeNull();
  await act(async () => fireEvent.press(s.getByTestId("visit-start")));
  expect(mockRecorder.start).not.toHaveBeenCalled();
});
