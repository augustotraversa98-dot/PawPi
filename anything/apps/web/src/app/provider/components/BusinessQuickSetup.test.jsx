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
  useSaveProviderSite: vi.fn(),
}));
vi.mock("./ImageUploader", () => ({
  default: ({ onChange, label }) => (
    <button type="button" onClick={() => onChange(["https://cdn.example.com/logo.png"])}>{`upload ${label}`}</button>
  ),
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
  useSaveProviderSite,
} from "../hooks/useProviders";
import { toast } from "sonner";
import BusinessQuickSetup from "./BusinessQuickSetup";

let siteMutate, importMutate, profileMutate, locationMutate, windowAsync, serviceAsync, productAsync;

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
    tagline: "Baths and cuts in Palermo",
    brand_color: "#2e7d32",
    site_theme: "calido",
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
  siteMutate = vi.fn((_c, { onSuccess }) => onSuccess({}));
  useSaveProviderSite.mockReturnValue({ mutate: siteMutate, isPending: false });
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
    // The website is OFFERED, not built: only the question shows until they say yes.
    expect(screen.getByText("Do you want us to create a website from everything you've added?")).toBeInTheDocument();
    expect(screen.queryByText("Build my website")).not.toBeInTheDocument();
    expect(screen.getByDisplayValue("Bath")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Collar")).toBeInTheDocument();
    expect(profileMutate).not.toHaveBeenCalled();
    expect(serviceAsync).not.toHaveBeenCalled();
    expect(windowAsync).not.toHaveBeenCalled();
    expect(siteMutate).not.toHaveBeenCalled();
  });

  it("offers the website; on yes it asks for branding and saves a draft (never live)", async () => {
    const profileAsync = vi.fn().mockResolvedValue({});
    useUpdateProviderProfile.mockReturnValue({ mutate: profileMutate, mutateAsync: profileAsync, isPending: false });
    render(<BusinessQuickSetup providerId={3} provider={PROVIDER} />);
    fireEvent.click(screen.getByText("Read my website"));
    fireEvent.click(screen.getByText("Yes, create it"));
    fireEvent.change(screen.getByLabelText("Short line under your name"), { target: { value: "Spa for dogs in Palermo" } });
    fireEvent.click(screen.getByText("Editorial"));
    fireEvent.click(screen.getByText("upload Your logo"));
    expect(screen.getByText("Pets for adoption").closest("a")).toHaveAttribute("href", "/provider/adoption");
    fireEvent.click(screen.getByText("Build my website"));
    await waitFor(() => expect(siteMutate).toHaveBeenCalled());
    expect(profileAsync).toHaveBeenCalledWith({ logo_url: "https://cdn.example.com/logo.png" });
    expect(siteMutate).toHaveBeenCalledWith(
      { theme: "clinico", tagline: "Spa for dogs in Palermo", about: "Grooming salon in Palermo.", brand_color: "#2e7d32" },
      expect.any(Object),
    );
    expect(siteMutate.mock.calls[0][0]).not.toHaveProperty("status");
    expect(screen.getByText("Preview and publish it").closest("a")).toHaveAttribute("href", "/provider/site");
  });

  it("no thanks builds nothing", () => {
    render(<BusinessQuickSetup providerId={3} provider={PROVIDER} />);
    fireEvent.click(screen.getByText("Read my website"));
    fireEvent.click(screen.getByText("No, thanks"));
    expect(screen.queryByText("Do you want us to create a website from everything you've added?")).not.toBeInTheDocument();
    expect(siteMutate).not.toHaveBeenCalled();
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
