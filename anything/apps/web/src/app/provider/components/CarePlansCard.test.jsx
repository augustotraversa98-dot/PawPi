import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const state = { data: null, send: vi.fn(), withdraw: vi.fn() };
vi.mock("../hooks/useCarePlans", () => ({
  useCarePlans: () => ({ isLoading: false, data: state.data }),
  useSendCarePlan: () => ({ mutate: state.send, isPending: false }),
  useWithdrawCarePlan: () => ({ mutate: state.withdraw, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from "sonner";
import CarePlansCard from "./CarePlansCard";

const PLAN = {
  id: 7,
  title: "Amoxicillin",
  dose: "250 mg",
  times: ["08:00", "20:00"],
  durationDays: 7,
  instructions: "With food",
  status: "waiting",
  sentByName: "Dr. Vega",
  createdAt: "2026-12-01T10:00:00Z",
};

beforeEach(() => {
  state.send.mockReset();
  state.withdraw.mockReset();
  vi.mocked(toast.error).mockReset();
});

describe("CarePlansCard", () => {
  it("draws nothing before the feature exists", () => {
    state.data = { available: false, canSend: false, plans: [] };
    const { container } = render(<CarePlansCard providerId={1} petId={2} />);
    expect(container.innerHTML).toBe("");
  });

  it("explains why there is no form without active access, and still lists what was sent", () => {
    state.data = { available: true, canSend: false, plans: [{ ...PLAN, status: "accepted" }] };
    render(<CarePlansCard providerId={1} petId={2} />);
    expect(screen.getByText(/while the owner shares this pet's record/)).toBeTruthy();
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByText("Accepted")).toBeTruthy();
    expect(screen.getByText("08:00 · 20:00 · 7 days")).toBeTruthy();
    expect(screen.queryByText("Withdraw")).toBeNull();
  });

  it("shows when (Buenos Aires time) and by whom the owner accepted it", () => {
    state.data = {
      available: true,
      canSend: false,
      plans: [{ ...PLAN, status: "accepted", respondedAt: "2026-12-08T23:15:00Z", respondedByName: "Ana" }],
    };
    render(<CarePlansCard providerId={1} petId={2} />);
    expect(screen.getByTestId("care-plan-answered-7").textContent).toBe("by Ana on 2026-12-08 · 20:15");
  });

  it("sends every 12 hours for 7 days by default, with what was written", () => {
    state.data = { available: true, canSend: true, plans: [] };
    render(<CarePlansCard providerId={1} petId={2} />);
    fireEvent.change(screen.getByLabelText("Medicine or task *"), { target: { value: " Amoxicillin " } });
    fireEvent.change(screen.getByLabelText("Dose"), { target: { value: "250 mg" } });
    fireEvent.click(screen.getByRole("button", { name: /Send to the owner/ }));
    expect(state.send).toHaveBeenCalledWith(
      {
        kind: "medication",
        title: "Amoxicillin",
        dose: "250 mg",
        everyHours: 12,
        firstTime: "08:00",
        durationDays: 7,
        startDate: undefined,
        instructions: undefined,
      },
      expect.any(Object),
    );
  });

  it("asks for the name first and sends nothing", () => {
    state.data = { available: true, canSend: true, plans: [] };
    render(<CarePlansCard providerId={1} petId={2} />);
    fireEvent.click(screen.getByRole("button", { name: /Send to the owner/ }));
    expect(screen.getByRole("alert").textContent).toBe("Write the medicine or task.");
    expect(state.send).not.toHaveBeenCalled();
  });

  it("sends no end date when 'No end date' is ticked", () => {
    state.data = { available: true, canSend: true, plans: [] };
    render(<CarePlansCard providerId={1} petId={2} />);
    fireEvent.change(screen.getByLabelText("Medicine or task *"), { target: { value: "Ear drops" } });
    fireEvent.click(screen.getByLabelText("No end date"));
    fireEvent.click(screen.getByRole("button", { name: /Send to the owner/ }));
    expect(state.send.mock.calls[0][0].durationDays).toBeNull();
  });

  it("withdraws a waiting one and words a refusal", () => {
    state.data = { available: true, canSend: true, plans: [PLAN] };
    state.withdraw.mockImplementation((_id, { onError }) => onError({ code: "not_waiting" }));
    render(<CarePlansCard providerId={1} petId={2} />);
    expect(screen.getByText("Waiting for the owner")).toBeTruthy();
    expect(screen.getByText(/Sent by Dr. Vega/)).toBeTruthy();
    fireEvent.click(screen.getByText("Withdraw"));
    expect(state.withdraw.mock.calls[0][0]).toBe(7);
    expect(toast.error).toHaveBeenCalledWith("The owner already answered it.");
  });

  it("reads in es-AR for a Spanish-language browser", () => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["es-AR"]);
    state.data = { available: true, canSend: true, plans: [{ ...PLAN, status: "declined", declineReason: "already_giving" }] };
    render(<CarePlansCard providerId={1} petId={2} />);
    expect(screen.getByText("Recordatorios de tratamiento")).toBeTruthy();
    expect(screen.getByText("Rechazado")).toBeTruthy();
    expect(screen.getByText("La familia ya se lo da")).toBeTruthy();
    expect(screen.getByText("08:00 · 20:00 · 7 días")).toBeTruthy();
    vi.restoreAllMocks();
  });
});
