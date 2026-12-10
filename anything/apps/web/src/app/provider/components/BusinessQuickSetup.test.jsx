import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// BusinessQuickSetup — "Set up your business for you". Proves: the website tab sends the address; the typed tab sends
// the text; the proposed draft renders editable parts; each part is saved only on Accept, through the EXISTING owner
// hooks (profile PATCH, location, availability windows, services, products); a blocked address shows its own message.

vi.mock("../hooks/useProviders", () => ({
  useBusinessImport: vi.fn(),
  useBusinessTranscribe: vi.fn(),
  useUpdateProviderProfile: vi.fn(),
  useCreateLocation: vi.fn(),
  useCreateAvailabilityWindow: vi.fn(),
  useCreateService: vi.fn(),
  useCreateShopProduct: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import {
  useBusinessImport,
  useBusinessTranscribe,
  useUpdateProviderProfile,
  useCreateLocation,
  useCreateAvailabilityWindow,
  useCreateService,
  useCreateShopProduct,
} from "../hooks/useProviders";
import { toast } from "sonner";
import BusinessQuickSetup from "./BusinessQuickSetup";

let importMutate, profileMutate, locationMutate, windowAsync, serviceAsync, productAsync;

const RESPONSE = {
  found: true,
  pages: ["https://pelu.example.com/"],
  draft: {
    description: "Grooming salon in Palermo.",
    phone: "+54 11 5555-1234",
    address: "Gorriti 1234, CABA",
    instagram_url: null,
    facebook_url: null,
    hours: [
      { weekday: 0, start: "09:00", end: "18:00" },
      { weekday: 5, start: "10:00", end: "14:00" },
    ],
    services: [{ name: "Bath", price: 15000, duration_min: 60 }],
    products: [{ name: "Collar", price: 3000 }],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  importMutate = vi.fn((_body, { onSuccess }) => onSuccess(RESPONSE));
  profileMutate = vi.fn((_c, { onSuccess }) => onSuccess());
  locationMutate = vi.fn((_c, { onSuccess }) => onSuccess());
  windowAsync = vi.fn().mockResolvedValue({});
  serviceAsync = vi.fn().mockResolvedValue({});
  productAsync = vi.fn().mockResolvedValue({});
  useBusinessImport.mockReturnValue({ mutate: importMutate, isPending: false });
  useBusinessTranscribe.mockReturnValue({ mutate: vi.fn(), isPending: false });
  useUpdateProviderProfile.mockReturnValue({ mutate: profileMutate, isPending: false });
  useCreateLocation.mockReturnValue({ mutate: locationMutate, isPending: false });
  useCreateAvailabilityWindow.mockReturnValue({ mutateAsync: windowAsync, isPending: false });
  useCreateService.mockReturnValue({ mutateAsync: serviceAsync, isPending: false });
  useCreateShopProduct.mockReturnValue({ mutateAsync: productAsync, isPending: false });
});

const PROVIDER = { id: 3, name: "Pelu", website_url: "pelu.example.com" };

describe("BusinessQuickSetup", () => {
  it("reads the website and shows the draft without saving anything", () => {
    render(<BusinessQuickSetup providerId={3} provider={PROVIDER} />);
    fireEvent.click(screen.getByText("Read my website"));
    expect(importMutate).toHaveBeenCalledWith(
      { source: "website", url: "pelu.example.com", locale: "en" },
      expect.any(Object),
    );
    expect(screen.getByDisplayValue("Grooming salon in Palermo.")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Bath")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Collar")).toBeInTheDocument();
    expect(profileMutate).not.toHaveBeenCalled();
    expect(serviceAsync).not.toHaveBeenCalled();
    expect(windowAsync).not.toHaveBeenCalled();
  });

  it("the typed tab sends the owner's words", () => {
    render(<BusinessQuickSetup providerId={3} provider={{ id: 3, name: "Pelu" }} />);
    fireEvent.change(screen.getByLabelText("About your business"), { target: { value: "Baths 15000, 1 hour" } });
    fireEvent.click(screen.getByText("Create my profile"));
    expect(importMutate).toHaveBeenCalledWith(
      { source: "speech", text: "Baths 15000, 1 hour", locale: "en" },
      expect.any(Object),
    );
  });

  it("each part is saved only on Accept, through the existing routes", async () => {
    render(<BusinessQuickSetup providerId={3} provider={PROVIDER} />);
    fireEvent.click(screen.getByText("Read my website"));
    const accepts = () => screen.getAllByText("Accept");

    fireEvent.click(accepts()[0]); // description
    expect(profileMutate).toHaveBeenCalledWith({ bio: "Grooming salon in Palermo." }, expect.any(Object));

    fireEvent.click(accepts()[0]); // contact
    expect(locationMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        address: "Gorriti 1234, CABA",
        phone: "+54 11 5555-1234",
        hours_json: { mon: { open: "09:00", close: "18:00" }, sat: { open: "10:00", close: "14:00" } },
      }),
      expect.any(Object),
    );

    fireEvent.click(accepts()[0]); // hours
    await waitFor(() => expect(windowAsync).toHaveBeenCalledTimes(2));
    expect(windowAsync).toHaveBeenCalledWith({ weekday: 0, start_time: "09:00", end_time: "18:00" });

    fireEvent.click(screen.getByText("Add all (2)"));
    await waitFor(() => expect(productAsync).toHaveBeenCalledTimes(1));
    expect(serviceAsync).toHaveBeenCalledWith(expect.objectContaining({ name: "Bath", price_cents: 1500000, duration_min: 60 }));
    expect(productAsync).toHaveBeenCalledWith(expect.objectContaining({ name: "Collar", price_cents: 300000 }));
  });

  it("a blocked address shows its own message", () => {
    importMutate.mockImplementation((_b, { onError }) => onError(Object.assign(new Error("x"), { status: 422, code: "website_blocked" })));
    render(<BusinessQuickSetup providerId={3} provider={PROVIDER} />);
    fireEvent.click(screen.getByText("Read my website"));
    expect(toast.error).toHaveBeenCalledWith("That address can't be read. Use your public website address.");
  });
});
