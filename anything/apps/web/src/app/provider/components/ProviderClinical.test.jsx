import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

// The bookings hook is mocked; react-router's Link is stubbed to an anchor so we
// can assert the deep-link href. The index surfaces NO medical data — only the
// distinct pet names already exposed by bookings, each linking into the gated
// record.
vi.mock("react-router", () => ({
  Link: ({ to, children, ...p }) => (
    <a href={to} {...p}>
      {children}
    </a>
  ),
}));
vi.mock("../hooks/useProviders", () => ({
  useProviderBookings: vi.fn(),
  useSharedPets: vi.fn(),
}));

// The invitations block has its own tests (ClinicalShareOffers.test.jsx); here only that it is on the screen.
vi.mock("./ClinicalShareOffers", () => ({
  default: ({ providerId }) => <div data-testid="share-offers">{providerId}</div>,
}));

import { useProviderBookings, useSharedPets } from "../hooks/useProviders";
import ProviderClinical from "./ProviderClinical";

function setBookings(data, extra = {}) {
  useProviderBookings.mockReturnValue({
    data,
    isLoading: false,
    isError: false,
    error: null,
    ...extra,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useSharedPets.mockReturnValue({ data: [] });
});

describe("ProviderClinical index", () => {
  it("lists DISTINCT pets from bookings, linking into each gated record", () => {
    setBookings([
      { id: 1, pet_id: 55, pet_name: "Rex" },
      { id: 2, pet_id: 55, pet_name: "Rex" }, // dup pet → one row
      { id: 3, pet_id: 77, pet_name: "Milo" },
    ]);
    render(<ProviderClinical providerId={3} />);

    expect(screen.getByText("Rex")).toBeInTheDocument();
    expect(screen.getByText("Milo")).toBeInTheDocument();
    // Two distinct pets → two record links.
    const links = screen.getAllByRole("link", { name: /open record/i });
    expect(links).toHaveLength(2);
    // Sorted by name: Milo, then Rex.
    expect(links[1].getAttribute("href")).toContain("/provider/pets/55/record");
    expect(links[1].getAttribute("href")).toContain("petName=Rex");
  });

  it("shows this business's invitations", () => {
    setBookings([]);
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByTestId("share-offers")).toHaveTextContent("3");
  });

  it("lists pets shared without a booking, linking into the gated record", () => {
    setBookings([]);
    useSharedPets.mockReturnValue({
      data: [{ pet_id: 88, pet_name: "Nina & Co", expires_at: null }],
    });
    render(<ProviderClinical providerId={3} />);

    expect(screen.getByText("Shared by the family")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /nina & co/i });
    expect(link.getAttribute("href")).toBe("/provider/pets/88/record?petName=Nina+%26+Co&from=clinical");
    expect(useSharedPets).toHaveBeenCalledWith(3);
  });

  it("does not say there are no pets under a list of shared ones", () => {
    setBookings([]);
    useSharedPets.mockReturnValue({ data: [{ pet_id: 88, pet_name: "Nina", expires_at: null }] });
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByRole("link", { name: /nina/i })).toBeInTheDocument();
    expect(screen.queryByText("No pets yet")).not.toBeInTheDocument();
  });

  it("keeps booked pets listed beside shared ones", () => {
    setBookings([{ id: 1, pet_id: 55, pet_name: "Rex" }]);
    useSharedPets.mockReturnValue({ data: [{ pet_id: 88, pet_name: "Nina", expires_at: null }] });
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByText("Rex")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /nina/i })).toBeInTheDocument();
  });

  it("lists a pet that is both booked and shared ONCE, saying both", () => {
    setBookings([
      { id: 1, pet_id: 9, pet_name: "Mango", owner_name: "Ana", start_at: "2026-11-02T13:00:00Z" },
      { id: 4, pet_id: 9, pet_name: "Mango", owner_name: "Ana", start_at: "2026-12-01T13:00:00Z" },
    ]);
    useSharedPets.mockReturnValue({ data: [{ pet_id: 9, pet_name: "Mango", expires_at: "2027-01-15T12:00:00Z" }] });
    render(<ProviderClinical providerId={3} />);

    const links = screen.getAllByRole("link", { name: /mango/i });
    expect(links).toHaveLength(1);
    // The most recent booking travels in the deep link.
    expect(links[0].getAttribute("href")).toBe("/provider/pets/9/record?petName=Mango&bookingId=4&from=clinical");
    const row = screen.getByTestId("clinical-pet-9");
    expect(within(row).getByText("Shared by the family")).toBeInTheDocument();
    expect(within(row).getByText(/booked with you · 2 bookings/i)).toBeInTheDocument();
    expect(within(row).getByText(/family: ana/i)).toBeInTheDocument();
    // Hover / focus explanations are the elements' descriptions.
    expect(within(row).getByText("Shared by the family").closest("[aria-describedby]")).toHaveAccessibleDescription(
      /gave your business access.*access until 15\/01\/2027|gave your business access.*2027-01-15/i,
    );
    expect(links[0]).toHaveAccessibleDescription(/vaccine card/i);
  });

  it("searches by pet or family, and filters by why a pet is listed", () => {
    setBookings([
      { id: 1, pet_id: 55, pet_name: "Rex", owner_name: "Bruno" },
      { id: 2, pet_id: 77, pet_name: "Milo", owner_name: "Carla" },
    ]);
    useSharedPets.mockReturnValue({ data: [{ pet_id: 88, pet_name: "Nina", expires_at: null }] });
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByText("3 pets")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: /search pets/i }), { target: { value: "carla" } });
    expect(screen.getByText("Milo")).toBeInTheDocument();
    expect(screen.queryByText("Rex")).not.toBeInTheDocument();
    expect(screen.getByText("1 pet")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: /search pets/i }), { target: { value: "zzz" } });
    expect(screen.getByText("No pets match")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /clear search and filters/i }));
    expect(screen.getByText("3 pets")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Shared with us" }));
    expect(screen.getByText("Nina")).toBeInTheDocument();
    expect(screen.queryByText("Rex")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "With bookings" }));
    expect(screen.queryByText("Nina")).not.toBeInTheDocument();
    expect(screen.getByText("Rex")).toBeInTheDocument();
  });

  it("sorts by name or by most recent booking", () => {
    setBookings([
      { id: 1, pet_id: 55, pet_name: "Rex", start_at: "2026-12-05T13:00:00Z" },
      { id: 2, pet_id: 77, pet_name: "Ari", start_at: "2026-10-01T13:00:00Z" },
    ]);
    render(<ProviderClinical providerId={3} />);
    const names = () => screen.getAllByTestId(/clinical-pet-/).map((li) => li.getAttribute("data-testid"));
    expect(names()).toEqual(["clinical-pet-77", "clinical-pet-55"]);
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "recent" } });
    expect(names()).toEqual(["clinical-pet-55", "clinical-pet-77"]);
  });

  it("waits for the shared pets before saying there are none", () => {
    setBookings([]);
    useSharedPets.mockReturnValue({ data: undefined, isLoading: true });
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByText("Loading pets…")).toBeInTheDocument();
    expect(screen.queryByText("No pets yet")).not.toBeInTheDocument();
  });

  it("shows no shared section while nothing is shared", () => {
    setBookings([]);
    render(<ProviderClinical providerId={3} />);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("shows the empty state when there are no bookings", () => {
    setBookings([]);
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByText("No pets yet")).toBeInTheDocument();
  });
});

describe("ProviderClinical in Spanish", () => {
  beforeEach(() => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["es-AR"]);
  });
  afterEach(() => vi.restoreAllMocks());

  it("words the list, and names a pet that has no name", () => {
    setBookings([{ id: 1, pet_id: 55, pet_name: null }]);
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByRole("heading", { name: "Historias clínicas" })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /mascota n\.º 55/i });
    expect(link).toHaveTextContent("Abrir historia");
    expect(link.getAttribute("href")).toBe("/provider/pets/55/record?bookingId=1&from=clinical");
  });

  it("words the badges, filters and hover help", () => {
    setBookings([{ id: 1, pet_id: 9, pet_name: "Mango" }]);
    useSharedPets.mockReturnValue({ data: [{ pet_id: 9, pet_name: "Mango", expires_at: null }] });
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByText("Compartida por la familia")).toBeInTheDocument();
    expect(screen.getByText(/con turnos con vos · 1 turno/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Compartidas con nosotros" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Buscar mascotas" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /mango/i })).toHaveAccessibleDescription(/cartilla de vacunas/i);
  });

  it("words the empty list and a failed load", () => {
    setBookings([]);
    const first = render(<ProviderClinical providerId={3} />);
    expect(screen.getByText("Todavía no hay mascotas")).toBeInTheDocument();
    first.unmount();
    setBookings(undefined, { isError: true, error: new Error("Failed to fetch bookings") });
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByText("No se pudieron cargar las mascotas")).toBeInTheDocument();
    expect(screen.getByText("Probá de nuevo.")).toBeInTheDocument();
  });
});
