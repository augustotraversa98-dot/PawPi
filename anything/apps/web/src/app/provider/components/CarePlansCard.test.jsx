import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router";

const state = { data: null, send: vi.fn(), withdraw: vi.fn(), update: vi.fn() };
vi.mock("../hooks/useCarePlans", () => ({
  useCarePlans: () => ({ isLoading: false, data: state.data }),
  useSendCarePlan: () => ({ mutate: state.send, isPending: false }),
  useWithdrawCarePlan: () => ({ mutate: state.withdraw, isPending: false }),
  useUpdateCarePlan: () => ({ mutate: state.update, isPending: false }),
  useClinicCarePlans: () => ({ isLoading: false, data: state.data }),
  useSaveClinicCarePlan: () => ({ mutate: state.send, isPending: false }),
  useWithdrawClinicCarePlan: () => ({ mutate: state.withdraw, isPending: false }),
  useUpdateClinicCarePlan: () => ({ mutate: state.update, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from "sonner";
import CarePlansCard, { changeLines, formFromPlan } from "./CarePlansCard";
import carePlansCopy from "../i18n/carePlans";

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
  state.update.mockReset();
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

describe("changing a sent treatment (0188)", () => {
  it("a sent plan goes back into the form as every N hours from the first time", () => {
    expect(formFromPlan({ ...PLAN, times: ["16:00", "00:00", "08:00"], durationDays: null })).toMatchObject({
      everyHours: 8,
      firstTime: "00:00",
      ongoing: true,
      title: "Amoxicillin",
      dose: "250 mg",
    });
  });

  it("Change fills the form; saving sends only an update for that plan", () => {
    state.data = { available: true, canSend: true, plans: [{ ...PLAN, status: "accepted", routineId: 3 }] };
    render(<CarePlansCard providerId={1} petId={2} />);
    fireEvent.click(screen.getByTestId("care-plan-edit-7"));
    expect(screen.getByTestId("care-plan-editing").textContent).toMatch(/already accepted/);
    expect(screen.getByLabelText("Start").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Dose"), { target: { value: "500 mg" } });
    fireEvent.click(screen.getByText("Save the change"));
    expect(state.send).not.toHaveBeenCalled();
    expect(state.update).toHaveBeenCalledTimes(1);
    expect(state.update.mock.calls[0][0]).toMatchObject({ planId: 7, dose: "500 mg", everyHours: 12, firstTime: "08:00", durationDays: 7 });
  });

  it("no Change without access, or once the treatment was declined", () => {
    state.data = { available: true, canSend: false, plans: [{ ...PLAN, status: "accepted", routineId: 3 }] };
    const { unmount } = render(<CarePlansCard providerId={1} petId={2} />);
    expect(screen.queryByTestId("care-plan-edit-7")).toBeNull();
    unmount();
    state.data = { available: true, canSend: true, plans: [{ ...PLAN, status: "declined" }] };
    render(<CarePlansCard providerId={1} petId={2} />);
    expect(screen.queryByTestId("care-plan-edit-7")).toBeNull();
  });

  it("lists each change, old against new, with the owner's answer", () => {
    const change = {
      id: 1,
      status: "declined",
      changedByName: "Dr. Vega",
      respondedByName: "Ana",
      createdAt: "2026-12-09T10:00:00Z",
      values: { dose: { old: "250 mg", new: "500 mg" }, duration_days: { old: 7, new: null } },
    };
    state.data = { available: true, canSend: false, plans: [{ ...PLAN, status: "accepted", changes: [change] }] };
    render(<CarePlansCard providerId={1} petId={2} />);
    const box = screen.getByTestId("care-plan-changes-7");
    expect(box.textContent).toContain("declined by Ana");
    expect(box.textContent).toContain("Dose: 250 mg → 500 mg");
    expect(box.textContent).toContain("For how long: 7 days → No end date");
  });

  it("change lines read in Spanish too", () => {
    const lines = changeLines(carePlansCopy.es, "es", { times: { old: ["08:00", "20:00"], new: ["08:00"] }, instructions: { old: null, new: "Con comida" } });
    expect(lines.map((l) => `${l.label}: ${l.from} → ${l.to}`)).toEqual([
      "Horarios: 08:00 · 20:00 → 08:00",
      "Indicaciones: (vacío) → Con comida",
    ]);
  });
});

describe("CarePlansCard on a patient the clinic imported", () => {
  const imported = (plans) => {
    state.data = { available: true, canSend: true, plans };
    return render(
      <MemoryRouter>
        <CarePlansCard providerId={1} patientId={500} inviteQuery="Ana Ruiz" />
      </MemoryRouter>,
    );
  };

  it("says the owner needs the app, with a way to invite them, and saves instead of sending", () => {
    imported([]);
    expect(screen.getByTestId("care-plans-not-in-app")).toHaveTextContent("doesn't use PawPi yet");
    expect(screen.getByRole("link", { name: "Invite them" })).toHaveAttribute("href", "/provider/clients?q=Ana+Ruiz");
    fireEvent.change(screen.getByLabelText("Medicine or task *"), { target: { value: "Amoxicillin" } });
    fireEvent.click(screen.getByRole("button", { name: "Save reminder" }));
    expect(state.send).toHaveBeenCalledWith(expect.objectContaining({ title: "Amoxicillin", everyHours: 12 }), expect.anything());
  });

  it("can change or take back one still waiting for the owner, not one already delivered", () => {
    imported([
      { ...PLAN, id: 1, status: "pending" },
      { ...PLAN, id: 2, status: "waiting" },
    ]);
    expect(screen.getByTestId("care-plan-1")).toHaveTextContent("Waits until the owner uses PawPi");
    expect(screen.getByTestId("care-plan-1")).toHaveTextContent("Written by Dr. Vega");
    expect(screen.getByTestId("care-plan-edit-1")).toBeInTheDocument();
    expect(screen.queryByTestId("care-plan-edit-2")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Withdraw" })[0]);
    expect(state.withdraw).toHaveBeenCalledWith(1, expect.anything());
    expect(screen.getAllByRole("button", { name: "Withdraw" })).toHaveLength(1);
  });
});
