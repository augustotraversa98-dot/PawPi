import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within, waitFor } from "@testing-library/react";

// The data + mutation hooks are mocked so this test isolates rendering, the
// add/edit form (incl. the hours editor round-trip), and the hard-delete confirm
// (no DB / react-query).
vi.mock("../hooks/useProviders", () => ({
  useProviderLocations: vi.fn(),
  useCreateLocation: vi.fn(),
  useUpdateLocation: vi.fn(),
  useDeleteLocation: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import {
  useProviderLocations,
  useCreateLocation,
  useUpdateLocation,
  useDeleteLocation,
} from "../hooks/useProviders";
import ProviderLocations from "./ProviderLocations";

const MAIN = {
  id: 1,
  name: "Main clinic",
  address: "123 Bark Street",
  phone: "+1 555 0100",
  lat: 40.7128,
  lng: -74.006,
  hours_json: { mon: { open: "09:00", close: "17:00" } },
};

// A second location, so the per-location hours editor shows (a sole location uses the business hours).
const BRANCH = { id: 2, name: "Branch two", address: null, phone: null, lat: null, lng: null, hours_json: null };

let createMutate, updateMutate, deleteMutate;

function setLocations(data, extra = {}) {
  useProviderLocations.mockReturnValue({
    data,
    isLoading: false,
    isError: false,
    error: null,
    ...extra,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  createMutate = vi.fn();
  updateMutate = vi.fn();
  deleteMutate = vi.fn();
  useCreateLocation.mockReturnValue({ mutate: createMutate, isPending: false });
  useUpdateLocation.mockReturnValue({ mutate: updateMutate, isPending: false });
  useDeleteLocation.mockReturnValue({
    mutate: deleteMutate,
    isPending: false,
    variables: undefined,
  });
  setLocations([MAIN]);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  // The address → map lookup. Default: nothing found.
  global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ result: null }) }));
});

const found = (result) =>
  vi.fn(async () => ({ ok: true, json: async () => ({ result }) }));

describe("ProviderLocations", () => {
  it("renders a card per location with name, address, phone and hours summary", () => {
    render(<ProviderLocations providerId={3} />);
    expect(screen.getByText("Main clinic")).toBeInTheDocument();
    expect(screen.getByText("123 Bark Street")).toBeInTheDocument();
    expect(screen.getByText("+1 555 0100")).toBeInTheDocument();
    expect(screen.getByText("Mon 09:00–17:00")).toBeInTheDocument();
  });

  it("shows the empty state when there are no locations", () => {
    setLocations([]);
    render(<ProviderLocations providerId={3} />);
    expect(screen.getByText("No locations yet")).toBeInTheDocument();
  });

  it("Add posts the entered fields and round-trips the hours editor into hours_json", async () => {
    render(<ProviderLocations providerId={3} />);
    fireEvent.click(screen.getByRole("button", { name: /add location/i }));

    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("Main clinic"), {
      target: { value: "Branch" },
    });
    fireEvent.change(within(dialog).getByLabelText("Mon open"), {
      target: { value: "09:00" },
    });
    fireEvent.change(within(dialog).getByLabelText("Mon close"), {
      target: { value: "17:00" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /add location/i }));

    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).toEqual({
      name: "Branch",
      address: "",
      phone: "",
      lat: null,
      lng: null,
      hours_json: { mon: { open: "09:00", close: "17:00" } },
    });
  });

  it("shows an imported listing's hours and saves them with the edit made", async () => {
    // As the directory loader stores them.
    setLocations([
      {
        ...MAIN,
        hours_json: {
          mon: [
            { open: "10:00", close: "13:00" },
            { open: "16:00", close: "20:00" },
          ],
          tue: { open: "00:00", close: "24:00" },
          sun: "closed",
        },
      },
      BRANCH,
    ]);
    render(<ProviderLocations providerId={3} />);
    expect(
      screen.getByText("Mon 10:00–13:00, 16:00–20:00 · Tue 24 hours · Sun closed"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: /edit/i })[0]);
    const dialog = screen.getByRole("dialog");
    const field = (label) => within(dialog).getByLabelText(label, { exact: true });
    expect(field("Mon open").value).toBe("10:00");
    expect(field("Mon close").value).toBe("13:00");
    expect(field("Mon open 2").value).toBe("16:00");
    expect(field("Mon close 2").value).toBe("20:00");
    expect(field("Tue schedule").value).toBe("allDay");
    expect(field("Sun schedule").value).toBe("closed");

    fireEvent.change(field("Mon close 2"), { target: { value: "21:00" } });
    fireEvent.change(field("Sun schedule"), { target: { value: "hours" } });
    fireEvent.change(field("Sun open"), { target: { value: "10:00" } });
    fireEvent.change(field("Sun close"), { target: { value: "14:00" } });
    fireEvent.click(field("Add hours on Sun"));
    fireEvent.change(field("Sun open 2"), { target: { value: "17:00" } });
    fireEvent.change(field("Sun close 2"), { target: { value: "19:00" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /save changes/i }));

    await waitFor(() => expect(updateMutate).toHaveBeenCalledTimes(1));
    expect(updateMutate.mock.calls[0][0].hours_json).toEqual({
      mon: [
        { open: "10:00", close: "13:00" },
        { open: "16:00", close: "21:00" },
      ],
      tue: { open: "00:00", close: "24:00" },
      sun: [
        { open: "10:00", close: "14:00" },
        { open: "17:00", close: "19:00" },
      ],
    });
  });

  it("removes the second range of a split day", async () => {
    setLocations([
      {
        ...MAIN,
        hours_json: {
          mon: [
            { open: "10:00", close: "13:00" },
            { open: "16:00", close: "20:00" },
          ],
        },
      },
      BRANCH,
    ]);
    render(<ProviderLocations providerId={3} />);
    fireEvent.click(screen.getAllByRole("button", { name: /edit/i })[0]);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText("Remove Mon hours 2"));
    fireEvent.click(within(dialog).getByRole("button", { name: /save changes/i }));

    await waitFor(() => expect(updateMutate).toHaveBeenCalledTimes(1));
    expect(updateMutate.mock.calls[0][0].hours_json).toEqual({
      mon: { open: "10:00", close: "13:00" },
    });
  });

  it("blocks an out-of-range latitude before any POST", async () => {
    render(<ProviderLocations providerId={3} />);
    fireEvent.click(screen.getByRole("button", { name: /add location/i }));

    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("40.7128"), {
      target: { value: "999" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /add location/i }));

    expect(
      await within(dialog).findByText(/latitude must be between/i),
    ).toBeInTheDocument();
    expect(createMutate).not.toHaveBeenCalled();
  });

  it("keeps phone/map/coords/hours behind Advanced; expanding reveals them and their values still submit", async () => {
    render(<ProviderLocations providerId={3} />);
    fireEvent.click(screen.getByRole("button", { name: /add location/i }));
    const dialog = screen.getByRole("dialog");

    // Essentials visible.
    expect(within(dialog).getByPlaceholderText("Main clinic")).toBeVisible();
    expect(within(dialog).getByPlaceholderText("123 Bark Street, Springfield")).toBeVisible();

    // Phone (advanced) present but hidden until expanded.
    const phone = within(dialog).getByPlaceholderText("+1 555 0100");
    expect(phone).not.toBeVisible();

    fireEvent.click(within(dialog).getByRole("button", { name: "Advanced" }));
    expect(phone).toBeVisible();

    fireEvent.change(within(dialog).getByPlaceholderText("Main clinic"), {
      target: { value: "Branch" },
    });
    fireEvent.change(phone, { target: { value: "+1 555 9999" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /add location/i }));

    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0].phone).toBe("+1 555 9999");
  });

  it("the only location uses the business hours: no separate schedule, and none is sent", async () => {
    render(<ProviderLocations providerId={3} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Advanced" }));
    expect(within(dialog).queryByLabelText("Mon open")).toBeNull();
    expect(within(dialog).getByText(/uses your business hours/i)).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Change business hours" })).toHaveAttribute(
      "href",
      "/provider/availability",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(updateMutate).toHaveBeenCalledTimes(1));
    expect(updateMutate.mock.calls[0][0].hours_json).toBeNull();
  });

  it("the first location added also uses the business hours", () => {
    setLocations([]);
    render(<ProviderLocations providerId={3} />);
    fireEvent.click(screen.getAllByRole("button", { name: /add location/i })[0]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByLabelText("Mon open")).toBeNull();
  });

  it("links each saved location to Google Maps and Apple Maps", () => {
    render(<ProviderLocations providerId={3} />);
    expect(screen.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute(
      "href",
      "https://www.google.com/maps/search/?api=1&query=40.7128,-74.006",
    );
    expect(screen.getByRole("link", { name: "Open in Apple Maps" })).toHaveAttribute(
      "href",
      "https://maps.apple.com/?ll=40.7128,-74.006&q=Main%20clinic",
    );
  });

  it("finds a typed address on the map when the field is left, and saves its coordinates", async () => {
    global.fetch = found({ lat: -34.4708, lng: -58.5286, label: "Av. Centenario 1200, San Isidro" });
    render(<ProviderLocations providerId={3} />);
    fireEvent.click(screen.getByRole("button", { name: /add location/i }));
    const dialog = screen.getByRole("dialog");
    const address = within(dialog).getByPlaceholderText("123 Bark Street, Springfield");
    fireEvent.change(address, { target: { value: "Av. Centenario 1200, San Isidro" } });
    fireEvent.blur(address);

    expect(
      await within(dialog).findByText("Found on the map: Av. Centenario 1200, San Isidro"),
    ).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/geocode",
      expect.objectContaining({ method: "POST" }),
    );
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({
      address: "Av. Centenario 1200, San Isidro",
      lang: "en",
    });
    expect(within(dialog).getByTestId("address-map-preview")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute(
      "href",
      "https://www.google.com/maps/search/?api=1&query=-34.4708,-58.5286",
    );

    fireEvent.click(within(dialog).getByRole("button", { name: /add location/i }));
    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).toMatchObject({
      address: "Av. Centenario 1200, San Isidro",
      lat: -34.4708,
      lng: -58.5286,
    });
    expect(global.fetch).toHaveBeenCalledTimes(1); // the same address is not looked up twice
  });

  it("saving straight after typing still waits for the map and sends the coordinates", async () => {
    global.fetch = found({ lat: 1.5, lng: 2.5, label: "Somewhere" });
    render(<ProviderLocations providerId={3} />);
    fireEvent.click(screen.getByRole("button", { name: /add location/i }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("123 Bark Street, Springfield"), {
      target: { value: "Somewhere 1" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /add location/i }));
    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).toMatchObject({ lat: 1.5, lng: 2.5 });
  });

  it("a changed address the map can't find drops the old pin and says so", async () => {
    render(<ProviderLocations providerId={3} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    // Unchanged address with a saved pin: no lookup.
    expect(global.fetch).not.toHaveBeenCalled();
    const address = within(dialog).getByDisplayValue("123 Bark Street");
    fireEvent.change(address, { target: { value: "Nowhere road" } });
    fireEvent.blur(address);
    expect(
      await within(dialog).findByText(/couldn't find that address on the map/i),
    ).toBeInTheDocument();
    // Google can still search the typed text.
    expect(within(dialog).getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute(
      "href",
      "https://www.google.com/maps/search/?api=1&query=Nowhere%20road",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(updateMutate).toHaveBeenCalledTimes(1));
    expect(updateMutate.mock.calls[0][0]).toMatchObject({ lat: null, lng: null });
  });

  it("an older location with an address but no pin is found as soon as it is opened", async () => {
    global.fetch = found({ lat: 10, lng: 20, label: "Old place" });
    setLocations([{ ...MAIN, lat: null, lng: null }]);
    render(<ProviderLocations providerId={3} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText("Found on the map: Old place")).toBeInTheDocument();
  });

  it("Delete confirms (permanent) then DELETEs the location", () => {
    render(<ProviderLocations providerId={3} />);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    expect(window.confirm).toHaveBeenCalledWith(
      expect.stringMatching(/permanently delete/i),
    );
    expect(deleteMutate).toHaveBeenCalledWith(MAIN.id, expect.anything());
  });
});
