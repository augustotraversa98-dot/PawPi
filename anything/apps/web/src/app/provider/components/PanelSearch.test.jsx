import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

const navigate = vi.fn();
vi.mock("react-router", () => ({ useNavigate: () => navigate }));
vi.mock("../hooks/useProviders", () => ({
  useProviderBookings: vi.fn(),
  useSharedPets: vi.fn(),
  useProviderThreads: vi.fn(),
  useProviderServices: vi.fn(),
}));

vi.mock("../hooks/useClinicRecords", () => ({
  useClinicPatients: vi.fn(() => ({})),
  useImportedBookings: vi.fn(() => ({})),
}));
import { useClinicPatients, useImportedBookings } from "../hooks/useClinicRecords";
import {
  useProviderBookings,
  useSharedPets,
  useProviderThreads,
  useProviderServices,
} from "../hooks/useProviders";
import PanelSearch from "./PanelSearch";
import { normalize } from "../lib/findText";

const PAGES = [
  { key: "clinical", label: "Clinical", href: "/provider/clinical" },
  { key: "hours", label: "Opening hours", href: "/provider/availability" },
  { key: "sales", label: "Sales", href: "/provider/sales" },
];

beforeEach(() => {
  vi.clearAllMocks();
  useProviderBookings.mockReturnValue({
    data: [
      { id: 7, pet_id: 55, pet_name: "Busdy", owner_name: "Ana Gómez", service_name: "Vaccine", start_at: "2099-01-05T13:00:00Z" },
      { id: 3, pet_id: 77, pet_name: "Carly", owner_name: "Bruno", service_name: "Consultation", start_at: "2020-01-05T13:00:00Z" },
    ],
  });
  useSharedPets.mockReturnValue({ data: [{ pet_id: 9, pet_name: "Mango" }] });
  useProviderThreads.mockReturnValue({ data: [{ id: 41, owner_name: "Ana Gómez", last_message_body: "Is Busdy ok?" }] });
  useProviderServices.mockReturnValue({ data: [{ id: 2, name: "Vaccine", description: "Rabies and more" }] });
});

const box = () => screen.getByRole("combobox", { name: /search the panel/i });
const type = (q) => {
  fireEvent.focus(box());
  fireEvent.change(box(), { target: { value: q } });
};

describe("PanelSearch", () => {
  it("loads nothing until 2 letters are typed", () => {
    render(<PanelSearch providerId={3} pages={PAGES} hasClinical />);
    type("b");
    expect(screen.getByText("Type at least 2 letters")).toBeInTheDocument();
    expect(useProviderBookings).not.toHaveBeenCalled();
  });

  it("finds the clinic's own patients and opens their history; a business without records never asks", () => {
    useClinicPatients.mockReturnValue({ data: { pages: [{ patients: [{ id: 4, name: "Tango", client_name: "Gerardo" }] }] } });
    const { unmount } = render(<PanelSearch providerId={3} pages={PAGES} hasClinical />);
    type("tango");
    fireEvent.click(within(screen.getByRole("group", { name: "Pets" })).getByText("Tango"));
    expect(navigate).toHaveBeenCalledWith("/provider/patients/4");
    unmount();
    render(<PanelSearch providerId={3} pages={PAGES} hasClinical={false} />);
    type("tango");
    expect(useClinicPatients).toHaveBeenLastCalledWith(null, "tango", "name");
    useClinicPatients.mockReturnValue({});
  });

  it("finds a pet, its booking and its conversation, and opens the right place", () => {
    render(<PanelSearch providerId={3} pages={PAGES} hasClinical />);
    type("busdy");
    const list = screen.getByRole("listbox");
    expect(within(list).getByRole("group", { name: "Pets" })).toHaveTextContent("Busdy");
    expect(within(list).getByRole("group", { name: "Bookings" })).toHaveTextContent("Busdy · Vaccine");
    expect(within(list).getByRole("group", { name: "Messages" })).toHaveTextContent("Ana Gómez");

    fireEvent.click(within(within(list).getByRole("group", { name: "Pets" })).getByRole("option"));
    expect(navigate).toHaveBeenCalledWith("/provider/clinical?q=Busdy");
  });

  it("opens the chat for a conversation and Reservas for a booking", () => {
    render(<PanelSearch providerId={3} pages={PAGES} hasClinical={false} />);
    type("gomez"); // no accent typed
    const list = screen.getByRole("listbox");
    fireEvent.click(within(within(list).getByRole("group", { name: "Messages" })).getByRole("option"));
    expect(navigate).toHaveBeenLastCalledWith("/provider/chats?thread=41");

    type("carly");
    fireEvent.click(within(within(screen.getByRole("listbox")).getByRole("group", { name: "Bookings" })).getByRole("option"));
    expect(navigate).toHaveBeenLastCalledWith("/provider/bookings?q=Carly");
  });

  it("finds a section by an everyday word and opens it with Enter", () => {
    render(<PanelSearch providerId={3} pages={PAGES} hasClinical />);
    type("mercado pago");
    expect(within(screen.getByRole("listbox")).getByRole("group", { name: "Sections" })).toHaveTextContent("Sales");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(navigate).toHaveBeenCalledWith("/provider/sales");
  });

  it("moves through results with the arrow keys", () => {
    render(<PanelSearch providerId={3} pages={PAGES} hasClinical />);
    type("vaccine");
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
  });

  it("finds an appointment brought from another system by the owner's ID number", () => {
    useImportedBookings.mockReturnValue({
      data: [{ id: "imp-1", imported: true, pet_name: "Toby", owner_name: "Valeria", owner_doc: "30.111.222", appointment_date: "2027-02-26" }],
    });
    render(<PanelSearch providerId={3} pages={PAGES} hasClinical />);
    type("30111222");
    expect(screen.getByRole("option", { name: /Toby/ })).toHaveTextContent("Valeria");
  });

  it("says when nothing matches", () => {
    render(<PanelSearch providerId={3} pages={PAGES} hasClinical />);
    type("zzzz");
    expect(screen.getByText("Nothing found for “zzzz”")).toBeInTheDocument();
  });

  it("ignores accents and case", () => {
    expect(normalize("Clínica NIÑO")).toBe("clinica nino");
  });
});

describe("PanelSearch in Spanish", () => {
  beforeEach(() => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["es-AR"]);
  });
  afterEach(() => vi.restoreAllMocks());

  it("words the box and the groups", () => {
    render(<PanelSearch providerId={3} pages={[{ key: "hours", label: "Horario de atención", href: "/provider/availability" }]} hasClinical />);
    const input = screen.getByRole("combobox", { name: "Buscar en el panel" });
    expect(input).toHaveAttribute("placeholder", "Buscá mascotas, turnos, mensajes…");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "horarios" } });
    expect(screen.getByRole("group", { name: "Secciones" })).toHaveTextContent("Horario de atención");
    fireEvent.change(input, { target: { value: "busdy" } });
    expect(screen.getByRole("group", { name: "Turnos" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Mascotas" })).toHaveTextContent("Historia clínica");
  });
});
