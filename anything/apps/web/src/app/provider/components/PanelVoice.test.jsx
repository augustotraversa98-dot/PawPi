import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

// PanelVoice — "Do it by voice". Proves: the typed text goes to the proposer with the business's own today; each proposal
// is saved only on Accept, through the EXISTING hooks (availability, calendar entries, reschedule, services, products,
// vet note); a move finds the appointment by pet name; a note for a pet whose record isn't shared can't be accepted;
// Spanish copy.

vi.mock("../hooks/useProviders", () => ({
  useAddVetNoteForPet: vi.fn(),
  useBusinessTranscribe: vi.fn(),
  useCreateAvailabilityWindow: vi.fn(),
  useCreateService: vi.fn(),
  useCreateShopProduct: vi.fn(),
  usePanelVoiceActions: vi.fn(),
  useProvider: vi.fn(),
  useProviderBookingsCalendar: vi.fn(),
  useProviderCalendarEntries: vi.fn(),
  useProviderServices: vi.fn(),
  useRescheduleBooking: vi.fn(),
  useSaveCalendarEntry: vi.fn(),
  useSharedPets: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import * as hooks from "../hooks/useProviders";
import { toast } from "sonner";
import PanelVoice from "./PanelVoice";

const BA = "America/Argentina/Buenos_Aires";
const future = new Date(Date.now() + 2 * 86400000);
const BOOKING = {
  id: 55,
  booking_status: "confirmed",
  pet_name: "Luna",
  owner_name: "Ana",
  start_at: future.toISOString(),
  end_at: new Date(future.getTime() + 45 * 60000).toISOString(),
};

let proposeMutate, windowAsync, entryAsync, rescheduleAsync, serviceAsync, productAsync, noteAsync;

function setActions(actions) {
  proposeMutate = vi.fn((_body, { onSuccess }) => onSuccess({ actions, degraded: false }));
  hooks.usePanelVoiceActions.mockReturnValue({ mutate: proposeMutate, isPending: false });
}

beforeEach(() => {
  vi.clearAllMocks();
  windowAsync = vi.fn().mockResolvedValue({});
  entryAsync = vi.fn().mockResolvedValue({});
  rescheduleAsync = vi.fn().mockResolvedValue({});
  serviceAsync = vi.fn().mockResolvedValue({});
  productAsync = vi.fn().mockResolvedValue({});
  noteAsync = vi.fn().mockResolvedValue({});
  setActions([]);
  hooks.useBusinessTranscribe.mockReturnValue({ mutate: vi.fn(), isPending: false });
  hooks.useCreateAvailabilityWindow.mockReturnValue({ mutateAsync: windowAsync });
  hooks.useSaveCalendarEntry.mockReturnValue({ mutateAsync: entryAsync });
  hooks.useRescheduleBooking.mockReturnValue({ mutateAsync: rescheduleAsync });
  hooks.useCreateService.mockReturnValue({ mutateAsync: serviceAsync });
  hooks.useCreateShopProduct.mockReturnValue({ mutateAsync: productAsync });
  hooks.useAddVetNoteForPet.mockReturnValue({ mutateAsync: noteAsync });
  hooks.useProvider.mockReturnValue({ data: { provider: { time_zone: BA } } });
  hooks.useProviderBookingsCalendar.mockReturnValue({ data: [BOOKING] });
  hooks.useProviderCalendarEntries.mockReturnValue({ data: { entries: [] } });
  hooks.useProviderServices.mockReturnValue({ data: [{ id: 4, name: "Baño", duration_min: 60 }] });
  hooks.useSharedPets.mockReturnValue({ data: [{ pet_id: 9, pet_name: "Toby" }] });
});

function openAndPropose(said = "do things") {
  render(<PanelVoice providerId={3} />);
  fireEvent.click(screen.getByRole("button", { name: "Do it by voice" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Do it by voice" }), { target: { value: said } });
  fireEvent.click(screen.getByRole("button", { name: /Show me/ }));
}

const acceptIn = (type) =>
  fireEvent.click(within(screen.getByTestId(`voice-card-${type}`)).getByRole("button", { name: /Accept/ }));

describe("PanelVoice", () => {
  it("sends the text with the business's today, and saves nothing before Accept", () => {
    setActions([{ type: "add_weekly_hours", weekday: 5, start: "09:00", end: "13:00" }]);
    openAndPropose("Abrimos los sábados de 9 a 13");
    expect(proposeMutate.mock.calls[0][0]).toMatchObject({ text: "Abrimos los sábados de 9 a 13", locale: "en" });
    expect(proposeMutate.mock.calls[0][0].today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(screen.getByText("Open a weekly slot")).toBeTruthy();
    expect(windowAsync).not.toHaveBeenCalled();
  });

  it("accepts a weekly slot, a block, a new appointment, a service and a product through their routes", async () => {
    setActions([
      { type: "add_weekly_hours", weekday: 5, start: "09:00", end: "13:00" },
      { type: "block_time", date: "2026-12-24", start: null, end: null, note: "Navidad" },
      { type: "add_appointment", date: "2026-12-11", start: "15:00", duration_min: null, client_name: "Ana", pet_name: "Luna", service_name: "baño", note: null },
      { type: "add_service", name: "Corte", price: 25000, duration_min: 90, description: null },
      { type: "add_product", name: "Collar", price: 3000, description: null },
    ]);
    openAndPropose();
    acceptIn("add_weekly_hours");
    await waitFor(() => expect(windowAsync).toHaveBeenCalledWith({ weekday: 5, start_time: "09:00", end_time: "13:00" }));
    acceptIn("block_time");
    await waitFor(() =>
      expect(entryAsync).toHaveBeenCalledWith({
        kind: "block",
        starts_at: "2026-12-24T03:00:00.000Z",
        ends_at: "2026-12-25T03:00:00.000Z",
        title: "Navidad",
      }),
    );
    acceptIn("add_appointment");
    // The service said is matched, and its 60 minutes are used when no length was said.
    await waitFor(() =>
      expect(entryAsync).toHaveBeenLastCalledWith(
        expect.objectContaining({
          kind: "appointment",
          starts_at: "2026-12-11T18:00:00.000Z",
          ends_at: "2026-12-11T19:00:00.000Z",
          service_id: 4,
          pet_name: "Luna",
        }),
      ),
    );
    acceptIn("add_service");
    await waitFor(() => expect(serviceAsync).toHaveBeenCalledWith(expect.objectContaining({ name: "Corte", price_cents: 2500000, duration_min: 90 })));
    acceptIn("add_product");
    await waitFor(() => expect(productAsync).toHaveBeenCalledWith(expect.objectContaining({ name: "Collar", price_cents: 300000 })));
    expect(toast.success).toHaveBeenCalledTimes(5);
  });

  it("moves a PawPi booking found by pet name, keeping its length", async () => {
    setActions([{ type: "move_appointment", pet_name: "luna", client_name: null, from_date: null, from_start: null, date: "2026-12-17", start: "17:00" }]);
    openAndPropose();
    expect(screen.getByText("The client is told about the new time.")).toBeTruthy();
    acceptIn("move_appointment");
    await waitFor(() =>
      expect(rescheduleAsync).toHaveBeenCalledWith({
        appointmentId: 55,
        start_at: "2026-12-17T20:00:00.000Z",
        end_at: "2026-12-17T20:45:00.000Z",
      }),
    );
  });

  it("can't move an appointment it can't find", () => {
    setActions([{ type: "move_appointment", pet_name: "Rocky", date: "2026-12-17", start: "17:00" }]);
    openAndPropose();
    expect(screen.getByText(/couldn't find an upcoming appointment for Rocky/)).toBeTruthy();
    expect(within(screen.getByTestId("voice-card-move_appointment")).getByRole("button", { name: /Accept/ }).disabled).toBe(true);
  });

  it("adds a note only to a pet whose record is shared with the business", async () => {
    setActions([
      { type: "add_pet_note", pet_name: "Toby", note: "Antirrábica hoy, 12 kg" },
      { type: "add_pet_note", pet_name: "Mora", note: "Control" },
    ]);
    openAndPropose();
    const cards = screen.getAllByTestId("voice-card-add_pet_note");
    expect(within(cards[1]).getByText(/Mora's record isn't shared with your business/)).toBeTruthy();
    expect(within(cards[1]).getByRole("button", { name: /Accept/ }).disabled).toBe(true);
    fireEvent.click(within(cards[0]).getByRole("button", { name: /Accept/ }));
    await waitFor(() => expect(noteAsync).toHaveBeenCalledWith({ petId: 9, note: "Antirrábica hoy, 12 kg" }));
  });

  it("says when only the owner can do it", async () => {
    serviceAsync.mockRejectedValue(Object.assign(new Error("Not authorized for this provider"), { status: 403 }));
    setActions([{ type: "add_service", name: "Corte", price: null, duration_min: null }]);
    openAndPropose();
    acceptIn("add_service");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Only the owner or an admin of the business can do this."));
  });

  it("speaks Spanish", () => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["es-AR"]);
    setActions([{ type: "add_weekly_hours", weekday: 5, start: "09:00", end: "13:00" }]);
    render(<PanelVoice providerId={3} />);
    fireEvent.click(screen.getByRole("button", { name: "Hacelo por voz" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Hacelo por voz" }), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: /Mostrame/ }));
    expect(screen.getByText("Abrir un horario semanal")).toBeTruthy();
    expect(proposeMutate.mock.calls[0][0].locale).toBe("es");
  });
});
