// Treatment reminders a vet sent (0177): review, accept (checking the phone's notifications first), change the first
// time, decline with a reason, and the warning while an accepted treatment can't ring.
import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { CarePlansSection, scheduleLine } from "./CarePlansSection";

const mockLangRef = { current: "en" };
let mockData;
const mockInvalidate = jest.fn();
const mockLoadRoutines = jest.fn();
const mockGranted = jest.fn();
const mockRequest = jest.fn();
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLangRef.current).useTranslation(),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: mockData, isLoading: false }),
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));
jest.mock("@/store/routinesStore", () => {
  const store = (sel) => sel({ loadRoutines: mockLoadRoutines });
  return { __esModule: true, default: store };
});
jest.mock("@/utils/notifications", () => ({
  getNotificationPermissionGranted: (...a) => mockGranted(...a),
  requestNotificationPermissions: (...a) => mockRequest(...a),
}));
jest.mock("@/components/TimeField", () => {
  const { Text } = require("react-native");
  return { __esModule: true, default: ({ value }) => <Text testID="time-field">{value}</Text> };
});
const mockContactVet = jest.fn();
jest.mock("./useVetContact", () => ({ useVetContact: () => mockContactVet }));
jest.mock("@/utils/dateUtils", () => ({ getLocalPostDateString: () => "2026-12-07" }));

const PLAN = {
  id: 5,
  petId: 9,
  petName: "Rex",
  providerName: "Clínica Norte",
  sentByName: "Dra. Vega",
  title: "Amoxicilina",
  dose: "250 mg",
  times: ["08:00", "20:00"],
  durationDays: 7,
  instructions: "Con comida",
  status: "waiting",
};

beforeEach(() => {
  mockLangRef.current = "en";
  mockData = { available: true, plans: [PLAN] };
  mockInvalidate.mockReset();
  mockLoadRoutines.mockReset();
  mockGranted.mockReset().mockResolvedValue(true);
  mockRequest.mockReset().mockResolvedValue(true);
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ plan: { ...PLAN, status: "accepted" } }) });
});

const tFor = (lang) => require("@/i18n/testMock").makeReactI18nextMock(lang).useTranslation().t;

test("the schedule reads in both languages", () => {
  expect(scheduleLine(tFor("en"), PLAN)).toBe("08:00 · 20:00 · for 7 days");
  expect(scheduleLine(tFor("es"), PLAN)).toBe("08:00 · 20:00 · durante 7 días");
  expect(scheduleLine(tFor("en"), { ...PLAN, durationDays: null })).toBe("08:00 · 20:00 · no end date");
});

test("shows what the vet sent and accepts it when the phone can ring", async () => {
  const s = render(<CarePlansSection currentPetId={9} />);
  await waitFor(() => expect(mockGranted).toHaveBeenCalled());
  expect(s.getByText("Clínica Norte sent a treatment for Rex")).toBeTruthy();
  expect(s.getByText("Amoxicilina · 250 mg")).toBeTruthy();
  expect(s.getByText("Sent by Dra. Vega · Clínica Norte Ask a question")).toBeTruthy();
  expect(s.getByText("From your vet")).toBeTruthy();
  await act(async () => fireEvent.press(s.getByTestId("care-plan-accept-5")));
  expect(mockRequest).not.toHaveBeenCalled();
  const [url, init] = global.fetch.mock.calls[0];
  expect(url).toBe("/api/care-plans/5");
  expect(JSON.parse(init.body)).toEqual({ action: "accept", today: "2026-12-07" });
  expect(mockLoadRoutines).toHaveBeenCalledWith(9, { silent: true });
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["care-plans"] });
});

test("off: asks to turn notifications on, and accepts either way", async () => {
  mockGranted.mockResolvedValue(false);
  mockRequest.mockResolvedValue(false);
  const s = render(<CarePlansSection currentPetId={1} />);
  await act(async () => fireEvent.press(s.getByTestId("care-plan-accept-5")));
  expect(mockRequest).toHaveBeenCalledWith({ fromUserAction: true });
  expect(global.fetch).toHaveBeenCalled();
  // Another dog than the one on screen: its reminders are armed in the background.
  expect(mockLoadRoutines).toHaveBeenCalledWith(9, { background: true });
});

test("Change times sends the new first time", async () => {
  const s = render(<CarePlansSection currentPetId={9} />);
  fireEvent.press(s.getByTestId("care-plan-change-5"));
  expect(s.getByTestId("time-field").props.children).toBe("08:00");
  await act(async () => fireEvent.press(s.getByTestId("care-plan-accept-5")));
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).firstTime).toBe("08:00");
});

test("decline asks why and sends the reason", async () => {
  const spy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const s = render(<CarePlansSection currentPetId={9} />);
  fireEvent.press(s.getByTestId("care-plan-decline-5"));
  const buttons = spy.mock.calls[0][2];
  expect(buttons.map((b) => b.text)).toEqual(["I already give it", "It's for another dog", "Other reason", "Cancel"]);
  await act(async () => buttons[0].onPress());
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ action: "decline", reason: "already_giving" });
  spy.mockRestore();
});

test("a refused answer says why", async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: false, json: async () => ({ code: "access_ended" }) });
  const spy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const s = render(<CarePlansSection currentPetId={9} />);
  await act(async () => fireEvent.press(s.getByTestId("care-plan-accept-5")));
  expect(spy).toHaveBeenCalledWith(
    "Couldn't answer",
    "This vet no longer has access to the record, so the treatment was withdrawn.",
  );
  expect(mockLoadRoutines).not.toHaveBeenCalled();
  spy.mockRestore();
});

test("warns while an accepted treatment can't ring, and offers to turn notifications on", async () => {
  mockData = { available: true, plans: [{ ...PLAN, status: "accepted", running: true }] };
  mockGranted.mockResolvedValue(false);
  const s = render(<CarePlansSection currentPetId={9} />);
  await waitFor(() => expect(s.getByTestId("care-plans-off-warning")).toBeTruthy());
  expect(s.getByText("The treatment won't ring until you turn on notifications: Amoxicilina (Rex).")).toBeTruthy();
  await act(async () => fireEvent.press(s.getByTestId("care-plans-turn-on")));
  expect(mockRequest).toHaveBeenCalledWith({ fromUserAction: true });
});

test("nothing to show: no card, and no warning when the phone can ring", async () => {
  mockData = { available: true, plans: [{ ...PLAN, status: "accepted", running: true }] };
  const s = render(<CarePlansSection currentPetId={9} />);
  await waitFor(() => expect(mockGranted).toHaveBeenCalled());
  expect(s.queryByTestId("care-plans-section")).toBeNull();
});

test("Spanish", async () => {
  mockLangRef.current = "es";
  const s = render(<CarePlansSection currentPetId={9} />);
  await waitFor(() => expect(mockGranted).toHaveBeenCalled());
  expect(s.getByText("Clínica Norte te mandó un tratamiento para Rex")).toBeTruthy();
  expect(s.getByText("Aceptar")).toBeTruthy();
  expect(s.getByText("Cambiar horarios")).toBeTruthy();
});

test("tapping the vet offers to contact them about this treatment", async () => {
  mockData = { available: true, plans: [{ ...PLAN, providerId: 3, providerSlug: "clinica-norte" }] };
  const s = render(<CarePlansSection currentPetId={9} />);
  await waitFor(() => expect(mockGranted).toHaveBeenCalled());
  fireEvent.press(s.getByTestId("care-plan-vet-5"));
  expect(mockContactVet).toHaveBeenCalledWith({
    providerId: 3,
    providerSlug: "clinica-norte",
    providerName: "Clínica Norte",
    medicine: "Amoxicilina",
    petName: "Rex",
  });
});

// 0188 — the vet changed a treatment: old against new, Accept change or Decline only (the owner never edits it).
const CHANGED = {
  ...PLAN,
  status: "accepted",
  routineId: 3,
  pendingChange: {
    id: 41,
    status: "waiting",
    changedByName: "Dra. Vega",
    values: { dose: { old: "250 mg", new: "500 mg" }, duration_days: { old: 7, new: null } },
  },
};

test("change rows read old against new in both languages", () => {
  const { changeRows } = require("./CarePlansSection");
  const values = { times: { old: ["08:00", "20:00"], new: ["08:00"] }, instructions: { old: null, new: "Con comida" } };
  expect(changeRows(tFor("en"), values).map((r) => `${r.label}: ${r.from} → ${r.to}`)).toEqual([
    "Times: 08:00 · 20:00 → 08:00",
    "Instructions: (empty) → Con comida",
  ]);
  expect(changeRows(tFor("es"), { duration_days: { old: 7, new: 10 } }).map((r) => `${r.label}: ${r.from} → ${r.to}`)).toEqual([
    "Durante cuánto tiempo: 7 días → 10 días",
  ]);
});

test("a vet's change to an accepted treatment shows old and new; accepting it updates the reminders", async () => {
  mockData = { available: true, plans: [CHANGED] };
  const s = render(<CarePlansSection currentPetId={9} />);
  expect(s.getByText("Change from your vet")).toBeTruthy();
  expect(s.getByText("Clínica Norte changed Rex's treatment: Amoxicilina")).toBeTruthy();
  expect(s.getByText("Before: 250 mg")).toBeTruthy();
  expect(s.getByText("Now: 500 mg")).toBeTruthy();
  expect(s.getByText("Now: No end date")).toBeTruthy();
  // Only accept or decline: nothing to edit, no "Change times".
  expect(s.queryByTestId("care-plan-change-5")).toBeNull();
  await act(async () => fireEvent.press(s.getByTestId("care-plan-vetchange-accept-5")));
  const [url, init] = global.fetch.mock.calls[0];
  expect(url).toBe("/api/care-plans/5");
  expect(JSON.parse(init.body)).toEqual({ action: "accept_change", changeId: 41 });
  expect(mockLoadRoutines).toHaveBeenCalledWith(9, { silent: true });
});

test("declining a vet's change sends it and leaves the reminders alone", async () => {
  mockData = { available: true, plans: [CHANGED] };
  const s = render(<CarePlansSection currentPetId={9} />);
  await act(async () => fireEvent.press(s.getByTestId("care-plan-vetchange-decline-5")));
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ action: "decline_change", changeId: 41 });
  expect(mockLoadRoutines).not.toHaveBeenCalled();
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["care-plans"] });
});

test("a change made before the owner answered shows on the waiting card", () => {
  mockData = {
    available: true,
    plans: [{ ...PLAN, changes: [{ id: 2, status: "applied", values: { dose: { old: "100 mg", new: "250 mg" } } }] }],
  };
  const s = render(<CarePlansSection currentPetId={9} />);
  expect(s.getByTestId("care-plan-applied-5")).toBeTruthy();
  expect(s.getByText("Clínica Norte changed this treatment:")).toBeTruthy();
  expect(s.getByText("Before: 100 mg")).toBeTruthy();
});
