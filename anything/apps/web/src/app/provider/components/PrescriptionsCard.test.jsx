import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const state = { data: null, isError: false, issue: vi.fn(), cancel: vi.fn(), send: vi.fn() };
vi.mock("../hooks/useVetPrescriptions", () => ({
  useVetPrescriptions: () => ({ isLoading: false, isError: state.isError, data: state.data }),
  useIssuePrescription: () => ({ mutate: state.issue, isPending: false }),
  useCancelPrescription: () => ({ mutate: state.cancel, isPending: false }),
  useSendToRegistry: () => ({ mutate: state.send, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import PrescriptionsCard, { bodyFromForm, emptyRx } from "./PrescriptionsCard";
import rxCopy from "../i18n/prescriptions";

const RX = {
  id: 4,
  status: "active",
  drug_name: "Amoxicilina",
  product_presentation: "Comp. 250 mg x 10",
  quantity: "1",
  dose: "1 comp.",
  frequency: "c/12 h",
  duration: "7 días",
  route: "oral",
  issued_at: "2026-12-13T12:00:00Z",
  valid_until: "2027-01-12T12:00:00Z",
  rve_type: "companion",
  owner_doc_type: "dni",
  owner_doc_number: "30123456",
  prescriber_license_number: "MP 1234",
  prescriber_license_jurisdiction: "Buenos Aires",
  prescriber_cuit: "20123456786",
};

beforeEach(() => {
  state.isError = false;
  state.issue.mockReset();
  state.send.mockReset();
});

describe("PrescriptionsCard", () => {
  it("draws nothing for a business that is not a vet (the list call fails)", () => {
    state.isError = true;
    const { container } = render(<PrescriptionsCard providerId={1} petId={2} />);
    expect(container.innerHTML).toBe("");
  });

  it("flag off: no Send to SENASA button, and says it is coming", () => {
    state.data = { prescriptions: [RX], registry: { mode: "off", submissions: [] } };
    render(<PrescriptionsCard providerId={1} petId={2} />);
    expect(screen.getByTestId("rx-registry-mode").textContent).toBe(rxCopy.en.registryOff);
    expect(screen.queryByTestId("rx-send-4")).toBeNull();
  });

  it("mock mode: sends, and shows the code SENASA returned", () => {
    state.data = {
      prescriptions: [RX, { ...RX, id: 5 }],
      registry: { mode: "mock", submissions: [{ prescription_id: 5, status: "accepted", external_id: "MOCK-ABC" }] },
    };
    render(<PrescriptionsCard providerId={1} petId={2} />);
    fireEvent.click(screen.getByTestId("rx-send-4"));
    expect(state.send).toHaveBeenCalledWith(4, expect.any(Object));
    expect(screen.getByTestId("rx-registry-5").textContent).toBe("SENASA code MOCK-ABC");
    expect(screen.queryByTestId("rx-send-5")).toBeNull();
  });

  it("lists what is still missing before it can go to SENASA", () => {
    state.data = { prescriptions: [{ ...RX, route: null }], registry: { mode: "mock", submissions: [] } };
    render(<PrescriptionsCard providerId={1} petId={2} />);
    expect(screen.getByTestId("rx-missing-4").textContent).toBe("Missing for SENASA: route");
    expect(screen.getByTestId("rx-send-4").disabled).toBe(true);
  });

  it("prefills the vet's matrícula and blocks a bad CUIT before sending", () => {
    state.data = {
      prescriptions: [],
      registry: { mode: "off", submissions: [] },
      prescriberDefaults: { prescriber_license_number: "MP 1234", prescriber_license_jurisdiction: "BA", prescriber_cuit: "20123456786" },
    };
    render(<PrescriptionsCard providerId={1} petId={2} />);
    expect(screen.getByLabelText(rxCopy.en.license).value).toBe("MP 1234");
    fireEvent.change(screen.getByLabelText(`${rxCopy.en.drugName} *`), { target: { value: "Amoxicilina" } });
    fireEvent.change(screen.getByLabelText(`${rxCopy.en.dose} *`), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText(`${rxCopy.en.frequency} *`), { target: { value: "c/12 h" } });
    fireEvent.change(screen.getByLabelText(rxCopy.en.cuit), { target: { value: "20123456780" } });
    fireEvent.click(screen.getByText(rxCopy.en.issue));
    expect(screen.getByRole("alert").textContent).toBe(rxCopy.en.errors.cuit);
    expect(state.issue).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(rxCopy.en.cuit), { target: { value: "20123456786" } });
    fireEvent.click(screen.getByText(rxCopy.en.issue));
    expect(state.issue).toHaveBeenCalledWith(
      expect.objectContaining({ drug_name: "Amoxicilina", prescriber_license_number: "MP 1234", rve_type: "companion" }),
      expect.any(Object),
    );
  });

  it("bodyFromForm drops blanks, the ID type without a number, and herd fields for pets", () => {
    const body = bodyFromForm({ ...emptyRx(), drug_name: " X ", renspa: "01.234", owner_doc_type: "dni" });
    expect(body).toEqual({ rve_type: "companion", drug_name: "X" });
  });
});

describe("copy", () => {
  it("EN and ES have the same keys", () => {
    const keys = (o, p = "") =>
      Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`])).sort();
    expect(keys(rxCopy.es)).toEqual(keys(rxCopy.en));
  });
});
