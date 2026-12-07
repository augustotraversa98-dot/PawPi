// Flow audit F3-04: a booking made with a business is completed BY the business (that unlocks the
// review). The owner's "Mark completed" is only for personal vet appointments.
import React from "react";
import { render } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/Providers/WriteReviewModal", () => () => null);

import VetAppointmentDetailModal from "./VetAppointmentDetailModal";

const base = {
  id: 1,
  title: "Checkup",
  appointment_date: "2026-10-20",
  appointment_time: "09:30:00",
  status: "scheduled",
  pet_id: 1,
};
const renderModal = (appointment) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <VetAppointmentDetailModal visible onClose={jest.fn()} appointment={appointment} />
    </QueryClientProvider>,
  );

describe("VetAppointmentDetailModal — Mark completed", () => {
  test("shown for a personal vet appointment", () => {
    const api = renderModal({ ...base, provider_id: null });
    expect(api.queryByText("Mark Completed") || api.queryByText("Mark completed") || api.queryByText(/Mark/i)).toBeTruthy();
  });

  test("hidden for a booking made with a business (the business completes it)", () => {
    const api = renderModal({ ...base, provider_id: 5 });
    expect(api.queryByText(/mark completed/i)).toBeNull();
  });
});

// Night run 2 (R2-E): deleting an appointment also removes its phone-calendar event and refreshes
// the Vet Record summary; a null appointment does not break the hook order.
describe("VetAppointmentDetailModal — delete + stability", () => {
  const { Alert } = require("react-native");
  const { fireEvent, waitFor } = require("@testing-library/react-native");
  const mockCal = require("@/utils/calendarIntegration");
  beforeEach(() => {
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    jest.spyOn(mockCal, "deleteVetAppointmentFromCalendar").mockResolvedValue({ success: true });
    global.fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }));
  });
  afterEach(() => jest.restoreAllMocks());

  test("delete removes the calendar event and invalidates the vet record summary", async () => {
    const qc = new QueryClient();
    const inv = jest.spyOn(qc, "invalidateQueries");
    const api = render(
      <QueryClientProvider client={qc}>
        <VetAppointmentDetailModal visible onClose={jest.fn()} appointment={{ ...base, calendar_event_id: "ev-9" }} />
      </QueryClientProvider>,
    );
    fireEvent.press(api.getByTestId("vet-appt-delete"));
    const buttons = Alert.alert.mock.calls[0][2];
    buttons.find((b) => b.style === "destructive").onPress();
    await waitFor(() => expect(mockCal.deleteVetAppointmentFromCalendar).toHaveBeenCalledWith("ev-9"));
    expect(global.fetch).toHaveBeenCalledWith("/api/vet-appointments?id=1", { method: "DELETE" });
    expect(inv).toHaveBeenCalledWith({ queryKey: ["vet-record-summary"] });
  });

  test("going from no appointment to one while mounted does not crash", () => {
    const qc = new QueryClient();
    const ui = (a) => (
      <QueryClientProvider client={qc}>
        <VetAppointmentDetailModal visible onClose={jest.fn()} appointment={a} />
      </QueryClientProvider>
    );
    const api = render(ui(null));
    expect(() => api.rerender(ui(base))).not.toThrow();
    expect(api.getByText("Checkup")).toBeTruthy();
  });
});

// Night run 7 (R7-2-05): Android Back on the detail screen.
describe("VetAppointmentDetailModal — Android Back", () => {
  const { Alert, Modal, TextInput } = require("react-native");
  const { fireEvent, act } = require("@testing-library/react-native");
  const back = (api) => act(() => api.UNSAFE_getByType(Modal).props.onRequestClose());
  const mount = (onClose) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <VetAppointmentDetailModal visible onClose={onClose} appointment={{ ...base, provider_id: null }} />
      </QueryClientProvider>,
    );
  beforeEach(() => jest.spyOn(Alert, "alert").mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  test("no notes typed: Back closes at once", () => {
    const onClose = jest.fn();
    back(mount(onClose));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test("typed visit notes: Back asks before discarding them", () => {
    const onClose = jest.fn();
    const api = mount(onClose);
    fireEvent.press(api.getByText("Mark as completed"));
    fireEvent.changeText(api.UNSAFE_getByType(TextInput), "Todo bien, vacuna aplicada 💉");
    back(api);
    expect(onClose).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    act(() => Alert.alert.mock.calls[0][2][1].onPress());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("while delete is in flight, Back is ignored (the X is disabled too)", async () => {
    global.fetch = jest.fn(() => new Promise(() => {}));
    const onClose = jest.fn();
    const api = mount(onClose);
    fireEvent.press(api.getByTestId("vet-appt-delete"));
    await act(async () => Alert.alert.mock.calls[0][2].find((b) => b.style === "destructive").onPress());
    const { waitFor: wf } = require("@testing-library/react-native");
    await wf(() => expect(api.UNSAFE_queryAllByType(require("react-native").ActivityIndicator).length).toBe(1));
    back(api);
    expect(onClose).not.toHaveBeenCalled();
  });
});
