import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";

// The bookings hook is mocked; react-router's Link is stubbed to an anchor so we
// can assert the deep-link href. The index surfaces NO medical data — only the
// distinct pet names already exposed by bookings, each linking into the gated
// record.
const navigateMock = vi.fn();
vi.mock("react-router", async () => {
  const { useState } = await vi.importActual("react");
  return {
  // The list keeps its search, filters and page in the address: a plain state stands in for it here.
  useSearchParams: () => {
    const [params, setParams] = useState(() => new URLSearchParams(globalThis.listAddress ?? ""));
    return [params, (next) => setParams((now) => new URLSearchParams(typeof next === "function" ? next(now) : next))];
  },
  useNavigate: () => navigateMock,
  Link: ({ to, children, ...p }) => (
    <a href={to} {...p}>
      {children}
    </a>
  ),
  };
});
vi.mock("../hooks/useProviders", () => ({
  useProviderBookings: vi.fn(),
  useSharedPets: vi.fn(),
  useRequestAccess: vi.fn(),
  useOpenFamilyThread: vi.fn(),
}));
vi.mock("../hooks/useClinicRecords", () => ({ useClinicRecordsPage: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// The invitations block has its own tests (ClinicalShareOffers.test.jsx); here only that it is on the screen.
vi.mock("./ClinicalShareOffers", () => ({
  default: ({ providerId }) => <div data-testid="share-offers">{providerId}</div>,
}));

import { useProviderBookings, useSharedPets, useRequestAccess, useOpenFamilyThread } from "../hooks/useProviders";
import { useClinicRecordsPage } from "../hooks/useClinicRecords";
import { CLINICAL_SCOPES } from "../lib/clinicalScopes";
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

const setOwn = (patients, total = patients.length) =>
  useClinicRecordsPage.mockReturnValue({ data: { patients, total }, isSuccess: true });

const sharedTab = () => screen.getByRole("tab", { name: /shared by families|compartidas por las familias/i });

const requestMutate = vi.fn();
const familyMutate = vi.fn();
const FUTURE = "2099-03-01T13:00:00Z";
const PAST = "2020-03-01T13:00:00Z";

beforeEach(() => {
  vi.clearAllMocks();
  useSharedPets.mockReturnValue({ data: [] });
  setOwn([]); // a business with nothing of its own lands on the shared pets
  useRequestAccess.mockReturnValue({ mutate: requestMutate, isPending: false, variables: undefined });
  useOpenFamilyThread.mockReturnValue({ mutate: familyMutate, isPending: false, variables: undefined });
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
    // Two distinct pets, neither shared → no record link, one "Request access" each.
    expect(screen.queryByRole("link", { name: /open record/i })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /request access/i })).toHaveLength(2);
    expect(screen.getAllByTestId(/clinical-pet-/)).toHaveLength(2);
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

  it("splits pets into open access, upcoming visit without access, and access ended", () => {
    setBookings([
      { id: 1, pet_id: 9, pet_name: "Mango", start_at: PAST, booking_status: "completed" },
      { id: 2, pet_id: 55, pet_name: "Busdy", start_at: FUTURE, booking_status: "confirmed" },
      { id: 3, pet_id: 55, pet_name: "Busdy", start_at: PAST, booking_status: "completed" },
      { id: 4, pet_id: 77, pet_name: "Carly", start_at: PAST, booking_status: "completed" },
      // A cancelled future booking does not count as a visit coming up.
      { id: 5, pet_id: 77, pet_name: "Carly", start_at: FUTURE, booking_status: "cancelled" },
    ]);
    useSharedPets.mockReturnValue({ data: [{ pet_id: 9, pet_name: "Mango", expires_at: null }] });
    render(<ProviderClinical providerId={3} />);

    const active = screen.getByRole("region", { name: /access open/i });
    const upcoming = screen.getByRole("region", { name: /visit coming up, no access/i });
    const ended = screen.getByRole("region", { name: /access ended/i });
    expect(within(active).getByText("Mango")).toBeInTheDocument();
    expect(within(active).getByRole("link", { name: /mango/i })).toBeInTheDocument();
    expect(within(upcoming).getByText("Busdy")).toBeInTheDocument();
    expect(within(upcoming).getByText(/next visit: 01\/03\/2099|next visit: .*2099/i)).toBeInTheDocument();
    expect(within(ended).getByText("Carly")).toBeInTheDocument();
    expect(within(ended).getByText("No access")).toBeInTheDocument();
    expect(within(ended).queryByRole("link")).not.toBeInTheDocument();

    // Asking for access names the upcoming booking.
    fireEvent.click(within(upcoming).getByRole("button", { name: /busdy.*request access/i }));
    expect(requestMutate).toHaveBeenCalledWith(
      { petId: 55, scopes: CLINICAL_SCOPES, bookingId: 2 },
      expect.any(Object),
    );
    // On success the row says it was asked.
    act(() => requestMutate.mock.calls[0][1].onSuccess());
    expect(within(upcoming).getByText("Requested")).toBeInTheDocument();
    expect(within(upcoming).getByText("Waiting for the family")).toBeInTheDocument();
  });

  it("shows the pet's @handle and opens Messages with the family", () => {
    setBookings([
      { id: 1, pet_id: 9, pet_name: "Mango", pet_handle: "mango_rivera", owner_name: "Alex Rivera", owner_user_id: 31, start_at: PAST },
    ]);
    render(<ProviderClinical providerId={3} />);
    const row = screen.getByTestId("clinical-pet-9");
    expect(within(row).getByText("@mango_rivera")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: /family: alex rivera/i }));
    expect(familyMutate).toHaveBeenCalledWith({ ownerUserId: 31 }, expect.any(Object));
    act(() => familyMutate.mock.calls[0][1].onSuccess({ id: 41 }));
    expect(navigateMock).toHaveBeenCalledWith("/provider/chats?thread=41");
  });

  it("finds a pet by its @handle", () => {
    setBookings([
      { id: 1, pet_id: 9, pet_name: "Mango", pet_handle: "mango_rivera" },
      { id: 2, pet_id: 10, pet_name: "Mango", pet_handle: "mango_sur" },
    ]);
    render(<ProviderClinical providerId={3} />);
    fireEvent.change(screen.getByRole("searchbox", { name: /search pets/i }), { target: { value: "mango_sur" } });
    expect(screen.getAllByTestId(/clinical-pet-/)).toHaveLength(1);
    expect(screen.getByTestId("clinical-pet-10")).toBeInTheDocument();
  });

  it("opens the bookings list from the badge: coming ones first, with time, status and notes, linking to the calendar", () => {
    setBookings([
      { id: 1, pet_id: 9, pet_name: "Mango", start_at: PAST, booking_status: "completed", service_name: "Consultation" },
      { id: 2, pet_id: 9, pet_name: "Mango", start_at: FUTURE, booking_status: "confirmed", service_name: "Vaccine", notes: "Bring the card" },
    ]);
    render(<ProviderClinical providerId={3} />);
    const badge = screen.getByRole("button", { name: /2 bookings/i });
    expect(badge).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(badge);
    expect(badge).toHaveAttribute("aria-expanded", "true");
    const coming = screen.getByRole("list", { name: "Coming up" });
    const past = screen.getByRole("list", { name: "Past" });
    expect(coming).toHaveTextContent(/Vaccine · Confirmed/i);
    expect(coming).toHaveTextContent("Bring the card");
    expect(past).toHaveTextContent(/Consultation/);
    expect(within(coming).getByRole("link").getAttribute("href")).toBe(
      `/provider/calendar?booking=2&at=${encodeURIComponent(FUTURE)}`,
    );
  });

  it("treats an already-pending request as asked, not as a failure", () => {
    setBookings([{ id: 4, pet_id: 77, pet_name: "Carly", start_at: PAST }]);
    render(<ProviderClinical providerId={3} />);
    fireEvent.click(screen.getByRole("button", { name: /carly.*request access/i }));
    expect(requestMutate.mock.calls[0][0]).toEqual({ petId: 77, scopes: CLINICAL_SCOPES, bookingId: 4 });
    act(() => requestMutate.mock.calls[0][1].onError(Object.assign(new Error("exists"), { status: 409 })));
    expect(screen.getByText("Requested")).toBeInTheDocument();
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
    expect(within(row).getByText(/shared by the family/i)).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: /2 bookings/i })).toBeInTheDocument();
    expect(within(row).getByText(/family: ana/i)).toBeInTheDocument();
    // Hover / focus explanations are the elements' descriptions.
    expect(within(row).getByText(/shared by the family/i).closest("[aria-describedby]")).toHaveAccessibleDescription(
      /gave your business access.*access until 15\/01\/2027|gave your business access.*2027-01-15/i,
    );
    expect(links[0]).toHaveAccessibleDescription(/vaccine card/i);
  });

  it("searches by pet or family", () => {
    setBookings([
      { id: 1, pet_id: 55, pet_name: "Rex", owner_name: "Bruno" },
      { id: 2, pet_id: 77, pet_name: "Milo", owner_name: "Carla" },
    ]);
    useSharedPets.mockReturnValue({ data: [{ pet_id: 88, pet_name: "Nina", expires_at: null }] });
    render(<ProviderClinical providerId={3} />);
    expect(sharedTab()).toHaveTextContent("Shared by families · 3");
    fireEvent.click(sharedTab());

    fireEvent.change(screen.getByRole("searchbox", { name: /search pets/i }), { target: { value: "carla" } });
    expect(screen.getByText("Milo")).toBeInTheDocument();
    expect(screen.queryByText("Rex")).not.toBeInTheDocument();
    expect(sharedTab()).toHaveTextContent("Shared by families · 1");

    fireEvent.change(screen.getByRole("searchbox", { name: /search pets/i }), { target: { value: "zzz" } });
    expect(screen.getByText("No pets match")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /clear search/i }));
    expect(sharedTab()).toHaveTextContent("Shared by families · 3");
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

  it("shows no sections while there are no pets", () => {
    setBookings([]);
    render(<ProviderClinical providerId={3} />);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("shows the empty state when there are no bookings", () => {
    setBookings([]);
    render(<ProviderClinical providerId={3} />);
    fireEvent.click(sharedTab());
    expect(screen.getByText("No pets yet")).toBeInTheDocument();
  });
});

describe("the clinic's own patients", () => {
  const rocky = {
    id: 4, name: "Rocky", species_key: "dog", breed: "Caniche", client_name: "Ana Ruiz", pet_id: 88, deceased_on: null,
    last_visit: "2026-03-20", next_due: "2027-03-20", next_visit: null,
  };

  it("come first, say when they were last seen, and open their own history", () => {
    setBookings([]);
    useSharedPets.mockReturnValue({ data: [{ pet_id: 88, pet_name: "Rocky", expires_at: null }] });
    setOwn([rocky, { ...rocky, id: 5, name: "Coco", pet_id: null, deceased_on: "2023-01-01", last_visit: null }], 426);
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent("All · 427");
    expect(screen.getByRole("tab", { name: /your clinic's patients/i })).toHaveTextContent("· 426");
    const [first, second] = screen.getAllByRole("link");
    expect(first).toHaveAttribute("href", "/provider/patients/4");
    expect(first).toHaveTextContent("Ana Ruiz");
    expect(first).toHaveTextContent("The family also shares with you");
    expect(first).toHaveTextContent("Last visit: 2026-03-20 · Next dose: 2027-03-20");
    expect(second).toHaveTextContent("Deceased");
    expect(second).not.toHaveTextContent("Next dose");
  });

  it("shows both kinds together, so a search finds a pet wherever it is", () => {
    setBookings([{ id: 1, pet_id: 55, pet_name: "Rex" }]);
    setOwn([rocky]);
    render(<ProviderClinical providerId={3} />);
    const [own, shared] = [screen.getByText("Rocky"), screen.getByText("Rex")];
    expect(own.compareDocumentPosition(shared) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(sharedTab());
    expect(screen.queryByText("Rocky")).toBeNull();
  });

  it("keeps the filter, the tab and the page in the address, so Back returns to them", () => {
    setOwn([]);
    globalThis.listAddress = "missing=1&page=4&tab=own&sort=recent";
    render(<ProviderClinical providerId={3} />);
    delete globalThis.listAddress;
    expect(useClinicRecordsPage).toHaveBeenLastCalledWith(3, "", "recent", true, 3, 10);
  });

  it("shows only the shared pets when only those match the search", () => {
    setBookings([{ id: 1, pet_id: 55, pet_name: "Rex" }]);
    setOwn([]);
    globalThis.listAddress = "q=rex"; // as the panel search opens it: /provider/clinical?q=rex
    render(<ProviderClinical providerId={3} />);
    delete globalThis.listAddress;
    expect(useClinicRecordsPage).toHaveBeenCalledWith(3, "rex", "name", false, 0, 10);
    expect(screen.getByText("Rex")).toBeInTheDocument();
    expect(screen.queryByText("No pets match")).toBeNull();
  });
});

describe("ProviderClinical in Spanish", () => {
  beforeEach(() => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["es-AR"]);
  });
  afterEach(() => vi.restoreAllMocks());

  it("words the list, and names a pet that has no name", () => {
    setBookings([{ id: 1, pet_id: 55, pet_name: null }]);
    useSharedPets.mockReturnValue({ data: [{ pet_id: 55, pet_name: null, expires_at: null }] });
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByRole("heading", { name: "Historias clínicas" })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /mascota n\.º 55/i });
    expect(link).toHaveTextContent("Abrir historia");
    expect(link.getAttribute("href")).toBe("/provider/pets/55/record?bookingId=1&from=clinical");
  });

  it("words the sections, badges, request button and hover help", () => {
    setBookings([
      { id: 1, pet_id: 9, pet_name: "Mango" },
      { id: 2, pet_id: 55, pet_name: "Busdy", start_at: FUTURE, booking_status: "confirmed" },
      { id: 3, pet_id: 77, pet_name: "Carly", start_at: PAST },
    ]);
    useSharedPets.mockReturnValue({ data: [{ pet_id: 9, pet_name: "Mango", expires_at: null }] });
    render(<ProviderClinical providerId={3} />);
    expect(screen.getByRole("region", { name: /con acceso/i })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /con turno próximo, sin acceso/i })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /acceso terminado/i })).toBeInTheDocument();
    expect(screen.getByText("Compartida por la familia")).toBeInTheDocument();
    expect(screen.getAllByText("1 turno")).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: /pedir acceso/i })).toHaveLength(2);
    expect(screen.getByText(/próximo turno:/i)).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Buscar mascotas" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /mango/i })).toHaveAccessibleDescription(/cartilla de vacunas/i);
  });

  it("words the empty list and a failed load", () => {
    setBookings([]);
    const first = render(<ProviderClinical providerId={3} />);
    expect(screen.getByRole("link", { name: "Importar un archivo" })).toHaveAttribute("href", "/provider/clients");
    fireEvent.click(sharedTab());
    expect(screen.getByText("Todavía no hay mascotas")).toBeInTheDocument();
    first.unmount();
    setBookings(undefined, { isError: true, error: new Error("Failed to fetch bookings") });
    render(<ProviderClinical providerId={3} />);
    fireEvent.click(sharedTab());
    expect(screen.getByText("No se pudieron cargar las mascotas")).toBeInTheDocument();
    expect(screen.getByText("Probá de nuevo.")).toBeInTheDocument();
  });
});
