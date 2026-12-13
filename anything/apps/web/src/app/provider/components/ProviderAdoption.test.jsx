import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

// ProviderAdoption (ticket 2.12) — the adoption place's listing + application workspace. The
// data hooks are mocked; we assert: listings render with their status, empty states show,
// creating a listing calls the create mutation, and reviewing an application (approve/decline)
// calls the review mutation with the right status (approval = the pet-transfer trigger).

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// react-router's useNavigate — the adoption "Message" button deep-links to /provider/chats (A4).
const navigateMock = vi.fn();
vi.mock("react-router", () => ({ useNavigate: () => navigateMock }));
// The media uploaders (ticket 2.85) use the shared upload hook; stub it so render is fetch-free.
vi.mock("@/utils/useUpload", () => ({
  __esModule: true,
  default: () => [vi.fn().mockResolvedValue({ url: "https://cdn/x.jpg" }), { loading: false }],
}));
vi.mock("../hooks/useProviders", () => ({
  useAdoptableListings: vi.fn(),
  useCreateAdoptableListing: vi.fn(),
  useUpdateAdoptableListing: vi.fn(),
  useDeleteAdoptableListing: vi.fn(),
  useRelistAdoptableListing: vi.fn(),
  useAdoptionApplications: vi.fn(),
  useReviewAdoptionApplication: vi.fn(),
  useOpenAdoptionApplicantThread: vi.fn(),
  useProvider: vi.fn(),
  useUpdateProviderProfile: vi.fn(),
  usePaymentAccounts: vi.fn(),
}));

import {
  useAdoptableListings,
  useCreateAdoptableListing,
  useUpdateAdoptableListing,
  useDeleteAdoptableListing,
  useRelistAdoptableListing,
  useAdoptionApplications,
  useReviewAdoptionApplication,
  useOpenAdoptionApplicantThread,
  useProvider,
  useUpdateProviderProfile,
  usePaymentAccounts,
} from "../hooks/useProviders";
import ProviderAdoption from "./ProviderAdoption";

const mutationStub = (overrides = {}) => ({
  mutate: vi.fn(),
  mutateAsync: vi.fn().mockResolvedValue({}),
  isPending: false,
  ...overrides,
});

const queryStub = (data, extra = {}) => ({
  data,
  isLoading: false,
  isError: false,
  error: null,
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  useCreateAdoptableListing.mockReturnValue(mutationStub());
  useUpdateAdoptableListing.mockReturnValue(mutationStub());
  useDeleteAdoptableListing.mockReturnValue(mutationStub());
  useRelistAdoptableListing.mockReturnValue(mutationStub());
  useReviewAdoptionApplication.mockReturnValue(mutationStub());
  useProvider.mockReturnValue(queryStub({ provider: { id: 10, donation_info: null } }));
  useUpdateProviderProfile.mockReturnValue(mutationStub());
  usePaymentAccounts.mockReturnValue(queryStub({ accounts: {} }));
  useOpenAdoptionApplicantThread.mockReturnValue(
    mutationStub({ mutateAsync: vi.fn().mockResolvedValue({ thread: { id: 100 } }) }),
  );
  useAdoptableListings.mockReturnValue(queryStub([]));
  useAdoptionApplications.mockReturnValue(queryStub([]));
});

describe("ProviderAdoption", () => {
  it("shows empty states when there are no dogs and no applications", () => {
    render(<ProviderAdoption providerId={10} />);
    expect(screen.getByText("No dogs listed yet")).toBeTruthy();
    expect(screen.getByText("No applications yet")).toBeTruthy();
  });

  it("renders a listing with its status tag", () => {
    useAdoptableListings.mockReturnValue(
      queryStub([
        { id: 1, name: "Rex", breed: "Beagle", adoption_fee_cents: 5000, currency: "ARS", status: "available" },
      ]),
    );
    render(<ProviderAdoption providerId={10} />);
    expect(screen.getByText("Rex")).toBeTruthy();
    // The status TAG (a span) — distinct from the new "Available" filter chip (a button).
    expect(screen.getByText("Available", { selector: "span" })).toBeTruthy();
  });

  it("creating a listing calls the create mutation with the name", async () => {
    const create = mutationStub();
    useCreateAdoptableListing.mockReturnValue(create);
    render(<ProviderAdoption providerId={10} />);
    fireEvent.change(screen.getByPlaceholderText("Dog's name"), { target: { value: "Buddy" } });
    fireEvent.click(screen.getByText("List a dog"));
    expect(create.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Buddy", photo_urls: [], video_url: null }),
    );
  });

  it("the cover photo (first photo_url) renders as the listing thumbnail", () => {
    useAdoptableListings.mockReturnValue(
      queryStub([
        {
          id: 1,
          name: "Rex",
          status: "available",
          photo_urls: ["https://cdn/cover.jpg", "https://cdn/2.jpg"],
          video_url: "https://cdn/v.mp4",
        },
      ]),
    );
    render(<ProviderAdoption providerId={10} />);
    expect(screen.getByAltText("Rex").getAttribute("src")).toBe("https://cdn/cover.jpg");
    expect(screen.getByText(/2 photos · video/)).toBeTruthy();
  });

  it("editing a listing prefills its info + media and saves the whole set via update (2.91)", () => {
    const update = mutationStub();
    useUpdateAdoptableListing.mockReturnValue(update);
    useAdoptableListings.mockReturnValue(
      queryStub([
        {
          id: 5,
          name: "Rex",
          breed: "Beagle",
          adoption_fee_cents: 5000,
          story: "A gentle boy",
          status: "available",
          photo_urls: ["https://cdn/a.jpg"],
          video_url: null,
        },
      ]),
    );
    render(<ProviderAdoption providerId={10} />);
    fireEvent.click(screen.getByText("Edit"));

    // The modal opens PREFILLED with the info the business wrote (previously unreachable).
    expect(screen.getByText("Edit Rex")).toBeTruthy();
    expect(screen.getByDisplayValue("Beagle")).toBeTruthy();
    expect(screen.getByDisplayValue("50.00")).toBeTruthy(); // 5000 cents -> "50.00"
    expect(screen.getByDisplayValue("A gentle boy")).toBeTruthy();

    // Change the story and re-save — the whole set (info + media) persists via PATCH.
    fireEvent.change(screen.getByDisplayValue("A gentle boy"), {
      target: { value: "A gentle, house-trained boy" },
    });
    fireEvent.click(screen.getByText("Save changes"));
    expect(update.mutate).toHaveBeenCalledWith(
      {
        listingId: 5,
        name: "Rex",
        breed: "Beagle",
        // No age was stored on this fixture → the (empty) age inputs save as null.
        age_years: null,
        age_months: null,
        adoption_fee_cents: 5000,
        story: "A gentle, house-trained boy",
        status: "available",
        photo_urls: ["https://cdn/a.jpg"],
        video_url: null,
        // No questions on this fixture → the editor saves an empty list (0086).
        application_questions: [],
      },
      expect.anything(),
    );
  });

  it("creating a listing sends the entered age (years + months)", () => {
    const create = mutationStub();
    useCreateAdoptableListing.mockReturnValue(create);
    render(<ProviderAdoption providerId={10} />);
    fireEvent.change(screen.getByPlaceholderText("Dog's name"), { target: { value: "Buddy" } });
    fireEvent.change(screen.getByLabelText("Age in years"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Extra months"), { target: { value: "6" } });
    fireEvent.click(screen.getByText("List a dog"));
    expect(create.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Buddy", age_years: 3, age_months: 6 }),
    );
  });

  it("an empty age creates the listing with null age (genuinely unknown)", () => {
    const create = mutationStub();
    useCreateAdoptableListing.mockReturnValue(create);
    render(<ProviderAdoption providerId={10} />);
    fireEvent.change(screen.getByPlaceholderText("Dog's name"), { target: { value: "Buddy" } });
    fireEvent.click(screen.getByText("List a dog"));
    expect(create.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ age_years: null, age_months: null }),
    );
  });

  it("rejects an invalid months value client-side (no mutation fired)", () => {
    const create = mutationStub();
    useCreateAdoptableListing.mockReturnValue(create);
    render(<ProviderAdoption providerId={10} />);
    fireEvent.change(screen.getByPlaceholderText("Dog's name"), { target: { value: "Buddy" } });
    fireEvent.change(screen.getByLabelText("Extra months"), { target: { value: "13" } });
    fireEvent.click(screen.getByText("List a dog"));
    expect(create.mutateAsync).not.toHaveBeenCalled();
  });

  it("the edit modal PREFILLS the stored age and saves the edited value", () => {
    const update = mutationStub();
    useUpdateAdoptableListing.mockReturnValue(update);
    useAdoptableListings.mockReturnValue(
      queryStub([
        {
          id: 9,
          name: "Rex",
          breed: "Beagle",
          age_years: 2,
          age_months: 3,
          adoption_fee_cents: 0,
          status: "available",
          photo_urls: [],
          video_url: null,
        },
      ]),
    );
    render(<ProviderAdoption providerId={10} />);
    fireEvent.click(screen.getByText("Edit"));
    // Prefilled from the stored age.
    expect(screen.getByDisplayValue("2")).toBeTruthy();
    expect(screen.getByDisplayValue("3")).toBeTruthy();
    // Change the years and save.
    fireEvent.change(screen.getByDisplayValue("2"), { target: { value: "4" } });
    fireEvent.click(screen.getByText("Save changes"));
    expect(update.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ listingId: 9, age_years: 4, age_months: 3 }),
      expect.anything(),
    );
  });

  it("approving an application calls review with status=approved (the transfer trigger)", () => {
    const review = mutationStub();
    useReviewAdoptionApplication.mockReturnValue(review);
    useAdoptionApplications.mockReturnValue(
      queryStub([
        {
          id: 7,
          listing_name: "Rex",
          applicant_name: "Augusto",
          applicant_owner_user_id: 1,
          answers: {},
          status: "submitted",
        },
      ]),
    );
    render(<ProviderAdoption providerId={10} />);
    fireEvent.click(screen.getByText("Approve"));
    expect(review.mutateAsync).toHaveBeenCalledWith({ applicationId: 7, status: "approved" });
  });

  it("declining an application calls review with status=declined", () => {
    const review = mutationStub();
    useReviewAdoptionApplication.mockReturnValue(review);
    useAdoptionApplications.mockReturnValue(
      queryStub([
        { id: 8, listing_name: "Rex", applicant_name: "Augusto", applicant_owner_user_id: 1, answers: {}, status: "submitted" },
      ]),
    );
    render(<ProviderAdoption providerId={10} />);
    fireEvent.click(screen.getByText("Decline"));
    expect(review.mutateAsync).toHaveBeenCalledWith({ applicationId: 8, status: "declined" });
  });
});

// Management view (collapse Past + type-search + status chips) over the already-loaded lists.
describe("ProviderAdoption — manage (collapse / search / filter)", () => {
  const DOGS = [
    { id: 1, name: "Rex", breed: "Beagle", status: "available" },
    { id: 2, name: "Milo", breed: "Poodle", status: "pending" },
    { id: 3, name: "Old Bud", breed: "Boxer", status: "adopted" },
  ];
  const APPS = [
    { id: 1, applicant_name: "Augusto", applicant_email: "aug@x.com", listing_name: "Rex", status: "submitted", answers: {} },
    { id: 2, applicant_name: "Bianca", applicant_email: "bia@y.com", listing_name: "Milo", status: "under_review", answers: {} },
    { id: 3, applicant_name: "Carlos", applicant_email: "car@z.com", listing_name: "Old Bud", status: "approved", answers: {} },
    { id: 4, applicant_name: "Dora", applicant_email: "dora@w.com", listing_name: "Fido", status: "declined", answers: {} },
  ];

  // ----- Dogs -----

  it("splits dogs into an active list and a collapsed Past (adopted) section", () => {
    useAdoptableListings.mockReturnValue(queryStub(DOGS));
    render(<ProviderAdoption providerId={10} />);
    // Active (available + pending) are visible.
    expect(screen.getByText("Rex")).toBeTruthy();
    expect(screen.getByText("Milo")).toBeTruthy();
    // The adopted dog is tucked into a collapsed Past section — hidden until expanded.
    expect(screen.getByRole("button", { name: /Past \(1\)/ })).toBeTruthy();
    expect(screen.queryByText("Old Bud")).toBeNull();
  });

  it("expanding the Past section reveals the adopted dog", () => {
    useAdoptableListings.mockReturnValue(queryStub(DOGS));
    render(<ProviderAdoption providerId={10} />);
    fireEvent.click(screen.getByRole("button", { name: /Past \(1\)/ }));
    expect(screen.getByText("Old Bud")).toBeTruthy();
  });

  it("search filters dogs by name/breed across BOTH groups (surfaces a past match)", () => {
    useAdoptableListings.mockReturnValue(queryStub(DOGS));
    render(<ProviderAdoption providerId={10} />);
    // A search hitting only the adopted dog surfaces it even though Past is collapsed by default.
    fireEvent.change(screen.getByLabelText("Search dogs"), { target: { value: "bud" } });
    expect(screen.getByText("Old Bud")).toBeTruthy();
    expect(screen.queryByText("Rex")).toBeNull();
    // Breed search hits an active dog.
    fireEvent.change(screen.getByLabelText("Search dogs"), { target: { value: "poodle" } });
    expect(screen.getByText("Milo")).toBeTruthy();
    expect(screen.queryByText("Old Bud")).toBeNull();
  });

  it("the dog status chips filter (and can pull an adopted dog into view)", () => {
    useAdoptableListings.mockReturnValue(queryStub(DOGS));
    render(<ProviderAdoption providerId={10} />);
    // "Available" → just Rex.
    fireEvent.click(screen.getByRole("button", { name: "Available" }));
    expect(screen.getByText("Rex")).toBeTruthy();
    expect(screen.queryByText("Milo")).toBeNull();
    expect(screen.queryByText("Old Bud")).toBeNull();
    // "Adopted" → the finished dog, fully in view (no collapsed section).
    fireEvent.click(screen.getByRole("button", { name: "Adopted" }));
    expect(screen.getByText("Old Bud")).toBeTruthy();
    expect(screen.queryByText("Rex")).toBeNull();
  });

  it("chips compose with search, and an empty result shows 'No dogs match'", () => {
    useAdoptableListings.mockReturnValue(queryStub(DOGS));
    render(<ProviderAdoption providerId={10} />);
    fireEvent.click(screen.getByRole("button", { name: "Adopted" }));
    fireEvent.change(screen.getByLabelText("Search dogs"), { target: { value: "rex" } });
    // Adopted ∩ "rex" = nothing.
    expect(screen.getByText("No dogs match")).toBeTruthy();
    expect(screen.queryByText("Old Bud")).toBeNull();
  });

  // ----- Applications -----

  it("search filters applications by applicant, email and dog name", () => {
    useAdoptionApplications.mockReturnValue(queryStub(APPS));
    render(<ProviderAdoption providerId={10} />);
    // By dog name.
    fireEvent.change(screen.getByLabelText("Search applications"), { target: { value: "milo" } });
    expect(screen.getByText(/Bianca/)).toBeTruthy();
    expect(screen.queryByText(/Augusto/)).toBeNull();
    // By email, surfacing an approved application.
    fireEvent.change(screen.getByLabelText("Search applications"), { target: { value: "car@z" } });
    expect(screen.getByText(/Carlos/)).toBeTruthy();
    expect(screen.queryByText(/Bianca/)).toBeNull();
  });

  it("shows 'No applications match' when a search yields nothing", () => {
    useAdoptionApplications.mockReturnValue(queryStub(APPS));
    render(<ProviderAdoption providerId={10} />);
    fireEvent.change(screen.getByLabelText("Search applications"), { target: { value: "zzz-nobody" } });
    expect(screen.getByText("No applications match")).toBeTruthy();
  });
});

// Group-by-dog + message the applicant (ticket A4).
describe("ProviderAdoption — applications grouped by dog + message", () => {
  // Two dogs. Rex has three applications (one still open, one approved, one declined) so we can
  // assert declined sinks to the bottom; Milo has one open application.
  const GROUPED = [
    {
      id: 1,
      listing_id: 50,
      listing_name: "Rex",
      listing_breed: "Beagle",
      listing_status: "available",
      applicant_name: "Ana",
      applicant_owner_user_id: 11,
      status: "submitted",
      created_at: "2026-08-10T10:00:00Z",
      answers: {},
    },
    {
      id: 2,
      listing_id: 50,
      listing_name: "Rex",
      listing_breed: "Beagle",
      listing_status: "available",
      applicant_name: "Beto",
      applicant_owner_user_id: 12,
      status: "declined",
      created_at: "2026-08-11T10:00:00Z",
      answers: {},
    },
    {
      id: 3,
      listing_id: 50,
      listing_name: "Rex",
      listing_breed: "Beagle",
      listing_status: "available",
      applicant_name: "Caro",
      applicant_owner_user_id: 13,
      status: "approved",
      created_at: "2026-08-09T10:00:00Z",
      answers: {},
    },
    {
      id: 4,
      listing_id: 60,
      listing_name: "Milo",
      listing_breed: "Poodle",
      listing_status: "pending",
      applicant_name: "Dani",
      applicant_owner_user_id: 14,
      status: "under_review",
      created_at: "2026-08-12T10:00:00Z",
      answers: {},
    },
  ];

  it("renders per-dog sections with a breed, listing status and an application count", () => {
    useAdoptionApplications.mockReturnValue(queryStub(GROUPED));
    render(<ProviderAdoption providerId={10} />);
    // A dog section header naming Rex + its 3 applications, and Milo + its 1.
    expect(screen.getByText("Rex")).toBeTruthy();
    expect(screen.getByText("Beagle")).toBeTruthy();
    expect(screen.getByText("3 applications")).toBeTruthy();
    expect(screen.getByText("Milo")).toBeTruthy();
    expect(screen.getByText("1 application")).toBeTruthy();
  });

  it("orders a dog's applications open-first with declined at the bottom", () => {
    useAdoptionApplications.mockReturnValue(queryStub(GROUPED));
    const { container } = render(<ProviderAdoption providerId={10} />);
    // Within Rex: open (Ana) and approved (Caro) both rank above the declined (Beto).
    const text = container.textContent;
    expect(text.indexOf("Ana")).toBeLessThan(text.indexOf("Beto"));
    expect(text.indexOf("Caro")).toBeLessThan(text.indexOf("Beto"));
  });

  it("Message opens/reuses the applicant thread then deep-links to /provider/chats", async () => {
    const open = mutationStub({
      mutateAsync: vi.fn().mockResolvedValue({ thread: { id: 777 } }),
    });
    useOpenAdoptionApplicantThread.mockReturnValue(open);
    useAdoptionApplications.mockReturnValue(
      queryStub([
        {
          id: 9,
          listing_id: 50,
          listing_name: "Rex",
          applicant_name: "Ana",
          applicant_owner_user_id: 11,
          status: "submitted",
          answers: {},
        },
      ]),
    );
    render(<ProviderAdoption providerId={10} />);
    fireEvent.click(screen.getByText("Message"));
    expect(open.mutateAsync).toHaveBeenCalledWith({ applicationId: 9 });
    // Await the mutation's promise so the navigate fires.
    await Promise.resolve();
    await Promise.resolve();
    expect(navigateMock).toHaveBeenCalledWith("/provider/chats?thread=777");
  });

  it("keeps a Message button on decided (approved/declined) applications", () => {
    useAdoptionApplications.mockReturnValue(
      queryStub([
        {
          id: 3,
          listing_id: 50,
          listing_name: "Rex",
          applicant_name: "Caro",
          applicant_owner_user_id: 13,
          status: "approved",
          answers: {},
        },
      ]),
    );
    render(<ProviderAdoption providerId={10} />);
    // Decided → no review buttons, but Message stays.
    expect(screen.queryByText("Approve")).toBeNull();
    expect(screen.getByText("Message")).toBeTruthy();
  });
});

describe("ProviderAdoption — donations", () => {
  it("not connected: says so, links to Sales, and saves the trimmed transfer details", async () => {
    const mutateAsync = vi.fn().mockResolvedValue({});
    useUpdateProviderProfile.mockReturnValue(mutationStub({ mutateAsync }));
    render(<ProviderAdoption providerId={10} />);
    expect(screen.getByText("Donations")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Connect in Sales" }));
    expect(navigateMock).toHaveBeenCalledWith("/provider/sales");
    fireEvent.change(screen.getByLabelText("Bank transfer"), { target: { value: "  Alias: mi.refugio  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(mutateAsync).toHaveBeenCalledWith({ donation_info: "Alias: mi.refugio" });
  });

  it("connected Mercado Pago and saved details show as they are", () => {
    useProvider.mockReturnValue(queryStub({ provider: { id: 10, donation_info: "CBU 123" } }));
    usePaymentAccounts.mockReturnValue(queryStub({ accounts: { mercadopago: { connected: true } } }));
    render(<ProviderAdoption providerId={10} />);
    expect(screen.getByText(/Connected\. Donors pick an amount/)).toBeInTheDocument();
    expect(screen.getByLabelText("Bank transfer")).toHaveValue("CBU 123");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});
