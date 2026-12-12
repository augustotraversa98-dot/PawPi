import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router";

// All three data/mutation hooks are mocked so this isolates the profile screen:
// field rendering, the status toggle, the changed-fields-only save, and the 409
// slug surfacing (no DB / react-query).
vi.mock("../hooks/useProviders", () => ({
  useProvider: vi.fn(),
  useUpdateProviderProfile: vi.fn(),
  useSetProviderStatus: vi.fn(),
  useEnrichProvider: vi.fn(),
  useProviderCapabilities: vi.fn(),
  useAddCapability: vi.fn(),
  useRemoveCapability: vi.fn(),
  // Embedded Open-hours editor (Phase 2) — its hooks are mocked so Profile renders it.
  useAvailabilityWindows: vi.fn(),
  useCreateAvailabilityWindow: vi.fn(),
  useUpdateAvailabilityWindow: vi.fn(),
  useDeleteAvailabilityWindow: vi.fn(),
}));
// The quick-setup panel has its own tests and hooks (BusinessQuickSetup.test.jsx).
vi.mock("./BusinessQuickSetup", () => ({ default: () => null }));
// The logo picker uploads through Storage; here it is a plain stand-in that reports what it holds.
vi.mock("./ImageUploader", () => ({
  default: ({ value, onChange, label }) => (
    <button type="button" data-testid="logo-uploader" data-value={value.join(",")} onClick={() => onChange(["https://img/new-logo.png"])}>
      {label}
    </button>
  ),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

import {
  useProvider,
  useUpdateProviderProfile,
  useSetProviderStatus,
  useEnrichProvider,
  useProviderCapabilities,
  useAddCapability,
  useRemoveCapability,
  useAvailabilityWindows,
  useCreateAvailabilityWindow,
  useUpdateAvailabilityWindow,
  useDeleteAvailabilityWindow,
} from "../hooks/useProviders";
import ProviderProfile from "./ProviderProfile";

const render = (ui, path = "/provider/profile") =>
  rtlRender(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/provider/profile" element={ui} />
        <Route path="/provider/availability" element={<p>hours page</p>} />
      </Routes>
    </MemoryRouter>,
  );

const DRAFT = {
  id: 3,
  name: "Happy Paws",
  provider_type: "vet",
  bio: "We love dogs",
  logo_url: "",
  slug: "happy-paws",
  status: "draft",
};

let updateMutate;
let statusMutate;
let addCapMutate;
let removeCapMutate;

function setProvider(provider, extra = {}) {
  useProvider.mockReturnValue({
    data: { provider, staff: [] },
    isLoading: false,
    isError: false,
    error: null,
    ...extra,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  updateMutate = vi.fn();
  statusMutate = vi.fn();
  useUpdateProviderProfile.mockReturnValue({
    mutate: updateMutate,
    isPending: false,
  });
  useSetProviderStatus.mockReturnValue({
    mutate: statusMutate,
    isPending: false,
  });
  useEnrichProvider.mockReturnValue({ mutate: vi.fn(), isPending: false });
  addCapMutate = vi.fn();
  removeCapMutate = vi.fn();
  // The provider already offers the vet capability by default.
  useProviderCapabilities.mockReturnValue({ data: ["vet"], isLoading: false });
  useAddCapability.mockReturnValue({
    mutate: addCapMutate,
    isPending: false,
    variables: undefined,
  });
  useRemoveCapability.mockReturnValue({
    mutate: removeCapMutate,
    isPending: false,
    variables: undefined,
  });
  // Embedded Open-hours editor: no windows by default; its mutations are inert stubs.
  useAvailabilityWindows.mockReturnValue({
    data: { windows: [], scoped_count: 0 },
    isLoading: false,
    isError: false,
    error: null,
  });
  useCreateAvailabilityWindow.mockReturnValue({ mutate: vi.fn(), isPending: false });
  useUpdateAvailabilityWindow.mockReturnValue({ mutate: vi.fn(), isPending: false });
  useDeleteAvailabilityWindow.mockReturnValue({
    mutate: vi.fn(),
    isPending: false,
    variables: undefined,
  });
  setProvider(DRAFT);
});

describe("ProviderProfile", () => {
  it("renders the current fields and the Draft status with a Publish action", () => {
    render(<ProviderProfile providerId={3} />);
    expect(screen.getByDisplayValue("Happy Paws")).toBeInTheDocument();
    expect(screen.getByDisplayValue("happy-paws")).toBeInTheDocument();
    expect(screen.getByDisplayValue("We love dogs")).toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.getByText("Publish")).toBeInTheDocument();
  });

  it("points to the opening-hours page instead of hiding the hours at the bottom", () => {
    render(<ProviderProfile providerId={3} />);
    expect(screen.getByRole("link", { name: /Opening hours/ })).toHaveAttribute("href", "/provider/availability");
    // The old "Import from the web" header button (a smaller copy of "From my website") is gone.
    expect(screen.queryByRole("button", { name: "Import from the web" })).not.toBeInTheDocument();
  });

  it("sends an old /provider/profile#hours link to the opening-hours page", () => {
    window.history.replaceState(null, "", "/provider/profile#hours");
    render(<ProviderProfile providerId={3} />);
    expect(screen.getByText("hours page")).toBeInTheDocument();
    window.history.replaceState(null, "", "/");
  });

  it("shows Published status and an Unpublish action, without an internal data address", () => {
    setProvider({ ...DRAFT, status: "published" });
    render(<ProviderProfile providerId={3} />);
    expect(screen.getByText("Published")).toBeInTheDocument();
    expect(screen.getByText("Unpublish")).toBeInTheDocument();
    expect(screen.queryByText("/providers/public/happy-paws")).not.toBeInTheDocument();
    expect(screen.getByText(/pet families can find you/)).toBeInTheDocument();
  });

  it("uploads the logo as a picture (it used to ask for its web address) and saves it", async () => {
    render(<ProviderProfile providerId={3} />);
    fireEvent.click(screen.getByTestId("logo-uploader"));
    fireEvent.click(screen.getByText("Save changes"));
    await waitFor(() => expect(updateMutate).toHaveBeenCalled());
    expect(updateMutate).toHaveBeenCalledWith({ logo_url: "https://img/new-logo.png" }, expect.any(Object));
  });

  it("saves only the changed fields via PATCH", async () => {
    render(<ProviderProfile providerId={3} />);
    fireEvent.change(screen.getByDisplayValue("Happy Paws"), {
      target: { value: "Happy Paws Clinic" },
    });
    fireEvent.click(screen.getByText("Save changes"));

    await waitFor(() => expect(updateMutate).toHaveBeenCalled());
    expect(updateMutate).toHaveBeenCalledWith(
      { name: "Happy Paws Clinic" },
      expect.any(Object),
    );
  });

  it("publishes via the status toggle", () => {
    render(<ProviderProfile providerId={3} />);
    fireEvent.click(screen.getByText("Publish"));
    expect(statusMutate).toHaveBeenCalledWith("published", expect.any(Object));
  });

  it("surfaces a slug-in-use message inline when the save 409s", async () => {
    // Drive the update hook's onError with a 409 to assert the inline message.
    updateMutate.mockImplementation((_changes, { onError }) =>
      onError(new Error("slug already in use")),
    );
    render(<ProviderProfile providerId={3} />);
    fireEvent.change(screen.getByDisplayValue("happy-paws"), {
      target: { value: "taken-slug" },
    });
    // (the field sits in the closed links section; it still submits)
    fireEvent.click(screen.getByText("Save changes"));

    expect(
      await screen.findByText("slug already in use"),
    ).toBeInTheDocument();
  });

  it("shows the description up front and keeps the links and page address behind one closed section", () => {
    render(<ProviderProfile providerId={3} />);
    expect(screen.getByDisplayValue("Happy Paws")).toBeVisible();
    expect(screen.getByDisplayValue("We love dogs")).toBeVisible();
    // The page address (was "slug") is present (it still seeds/submits) but hidden until expanded.
    const slug = screen.getByDisplayValue("happy-paws");
    expect(slug).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Social links, website and your page address/ }));
    expect(slug).toBeVisible();
  });

  it("capability editor: enabling a capability POSTs it, disabling an on one DELETEs it", () => {
    render(<ProviderProfile providerId={3} />);

    // The "What this business offers" editor is present.
    expect(screen.getByText("What this business offers")).toBeInTheDocument();

    // 'vet' is on (selected) → clicking it removes; 'Products' is off → clicking it adds.
    fireEvent.click(screen.getByRole("button", { name: "Products" }));
    expect(addCapMutate).toHaveBeenCalledWith("shop", expect.any(Object));

    fireEvent.click(screen.getByRole("button", { name: "Vet clinic" }));
    expect(removeCapMutate).toHaveBeenCalledWith("vet", expect.any(Object));
  });

  it("groups the offering picker under the recommended parent sections (2.89)", () => {
    render(<ProviderProfile providerId={3} />);

    // The parent section headers render (labels + grouping only). A couple of headers
    // ("Training", "Adoption") share their text with a chip, so match the <p> header itself.
    for (const header of [
      "Veterinary & Health",
      "Walking & Sitting",
      "Training",
      "Store",
      "Adoption",
      "Other",
    ]) {
      const matches = screen.getAllByText(header);
      expect(matches.some((el) => el.tagName === "P")).toBe(true);
    }

    // Every capability chip is still present and toggleable (a role query ignores the
    // section-header <p> with the same text, so grouping doesn't hide any offering).
    for (const chip of ["Vet clinic", "Telehealth", "Grooming", "Products", "Adoption"]) {
      expect(screen.getByRole("button", { name: chip })).toBeInTheDocument();
    }
  });
});
