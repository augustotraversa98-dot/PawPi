import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";

// Every capability — a provider holding all of these sees every nav section.
const ALL_CAPS = [
  "vet",
  "telehealth",
  "groomer",
  "walker",
  "sitter",
  "daycare",
  "trainer",
  "shop",
  "pharmacy",
  "adoption",
  "transport",
  "insurance",
];

// Authenticated user for every case here (the auth-redirect path is its own
// concern). GET /api/providers is mocked at the fetch boundary.
vi.mock("@/utils/useUser", () => ({
  default: () => ({ user: { id: "u1", email: "owner@example.com" }, loading: false }),
}));

// Sign out is wired to useAuth; spy on it so the tests can check where the control lives.
const signOut = vi.hoisted(() => vi.fn());
vi.mock("@/utils/useAuth", () => ({ default: () => ({ signOut }) }));

import ProviderShell from "./ProviderShell";
import { getProviderQueryClient } from "../lib/queryClient";

function mockProviders(list) {
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ providers: list }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // The provider area uses a singleton QueryClient — clear its cache so each
  // case re-fetches against its own mocked providers list.
  getProviderQueryClient().clear();
  localStorage.clear();
});

describe("ProviderShell foundation", () => {
  it("renders the onboarding create form when the user is staff of none", async () => {
    mockProviders([]);
    render(
      <MemoryRouter>
        <ProviderShell active="bookings">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    expect(
      await screen.findByText("Create your provider"),
    ).toBeInTheDocument();
  });

  it("in the no-provider state, shows the pending-invites pointer when the user has invites", async () => {
    // URL-aware: the providers list is empty (staff of none) but the invites
    // read returns one pending invite — the discovery banner must appear.
    global.fetch = vi.fn().mockImplementation((url) => {
      const body = url.includes("/api/provider-invites")
        ? { invites: [{ id: 5, provider_id: 100, provider_name: "Happy Paws" }] }
        : { providers: [] };
      return Promise.resolve({ ok: true, status: 200, json: async () => body });
    });

    render(
      <MemoryRouter>
        <ProviderShell active="bookings">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText("You have 1 pending invitation"),
    ).toBeInTheDocument();
    // The create-your-provider onboarding is still offered alongside it.
    expect(screen.getByText("Create your provider")).toBeInTheDocument();
  });

  it("in the no-provider state, shows NO invites pointer when there are none", async () => {
    mockProviders([]); // every fetch returns { providers: [] } → invites read = []
    render(
      <MemoryRouter>
        <ProviderShell active="bookings">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Create your provider")).toBeInTheDocument();
    expect(screen.queryByText(/pending invitation/i)).not.toBeInTheDocument();
  });

  it("renders the shell, nav, and provider name for one provider, passing the id to children", async () => {
    mockProviders([{ id: 1, name: "Happy Paws", provider_type: "vet" }]);
    render(
      <MemoryRouter>
        <ProviderShell active="bookings">
          {(providerId) => <div>active:{String(providerId)}</div>}
        </ProviderShell>
      </MemoryRouter>,
    );

    // provider context resolved + rendered
    expect((await screen.findAllByText("Happy Paws")).length).toBeGreaterThan(0);
    // shell chrome
    expect(screen.getByText("PawPi Provider")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Bookings" })).toBeInTheDocument();
    // render-prop received the resolved active provider id
    expect(screen.getByText("active:1")).toBeInTheDocument();
  });

  it("on a phone, the menu button opens the sidebar as a drawer and the close button shuts it", async () => {
    mockProviders([{ id: 1, name: "Happy Paws", provider_type: "vet" }]);
    render(
      <MemoryRouter>
        <ProviderShell active="bookings">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    await screen.findAllByText("Happy Paws");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    screen.getByRole("button", { name: "Open menu" }).click();
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByRole("link", { name: "Bookings" })).toBeInTheDocument();
    within(drawer).getAllByRole("button", { name: "Close menu" })[0].click();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("renders all 16 nav items, still one flat set of links", async () => {
    // A provider holding every capability sees every section (nothing filtered out).
    mockProviders([
      { id: 1, name: "Happy Paws", provider_type: "vet", capabilities: ALL_CAPS },
    ]);
    render(
      <MemoryRouter>
        <ProviderShell active="dashboard">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    await screen.findAllByText("Happy Paws");

    // Every section is still present and reachable — nothing was hidden by the
    // Phase 1 grouping (purely presentational).
    // Medical records sit right under Dashboard and Chats; "Calendar import" folded into Calendar; Services,
    // Products, Locations and My website are reached from the one "My store" hub.
    const labels = [
      "Dashboard",
      "Chats",
      "Medical records",
      "Clients",
      "Bookings",
      "Calendar",
      "Opening hours",
      "My store",
      "Daycare",
      "Training",
      "Adoption",
      "Rx Fulfillment",
      "Policies",
      "Profile",
      "Staff",
      "Sales",
    ];
    for (const label of labels) {
      expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
    }
    // In this order.
    const navLinks = within(screen.getByRole("navigation")).getAllByRole("link").map((a) => a.textContent);
    expect(navLinks).toEqual(labels);
    // The nav items, plus the labelled links to the public site and to the help center (the logo duplicate is
    // aria-hidden).
    expect(screen.getAllByRole("link")).toHaveLength(labels.length + 2);
    expect(screen.getByRole("link", { name: "Help and guides" })).toHaveAttribute("href", "/negocios/ayuda?lang=en");
    const site = screen.getByRole("link", { name: "PawPi website" });
    expect(site).toHaveAttribute("href", "/");
    // Visible text, not just an aria-label on the logo: a signed-in business has to be able to see the way out.
    expect(site).toHaveTextContent("PawPi website");
  });

  it("renders the group headers in order and marks the active item", async () => {
    // A vet is bookable and holds the vet capability.
    mockProviders([
      { id: 1, name: "Happy Paws", provider_type: "vet", capabilities: ["vet"] },
    ]);
    render(
      <MemoryRouter>
        <ProviderShell active="clinical">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    await screen.findAllByText("Happy Paws");

    // Group headers present (Dashboard + Chats sit in the headerless top group).
    for (const header of ["Schedule", "Your customers see", "Business"]) {
      expect(screen.getByText(header)).toBeInTheDocument();
    }
    // Medical records moved to the top group, so a vet with no other care module has no "Care" header.
    expect(screen.queryByText("Care")).not.toBeInTheDocument();

    // The active key is highlighted via aria-current on its link.
    expect(screen.getByRole("link", { name: "Medical records" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Bookings" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("a shop-only provider sees the always-on set + Shop, and NO Care/Schedule modules", async () => {
    mockProviders([
      { id: 1, name: "Corner Pet Shop", provider_type: "shop", capabilities: ["shop"] },
    ]);
    render(
      <MemoryRouter>
        <ProviderShell active="dashboard">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    await screen.findAllByText("Corner Pet Shop");

    // Always-on sections + Shop (its 'shop' capability) are shown.
    for (const label of [
      "Dashboard",
      "Chats",
      "My store",
      "Profile",
      "Staff",
      "Sales",
    ]) {
      expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
    }

    // No bookable (Schedule + Services + Locations) and no other Care module.
    for (const label of [
      "Bookings",
      "Calendar",
      "Opening hours",
      "Medical records",
      "Clients",
      "Daycare",
      "Training",
      "Adoption",
      "Rx Fulfillment",
      "Policies",
    ]) {
      expect(screen.queryByRole("link", { name: label })).not.toBeInTheDocument();
    }

    // A group with no visible items drops its header; Store/Business remain.
    expect(screen.queryByText("Schedule")).not.toBeInTheDocument();
    expect(screen.queryByText("Care")).not.toBeInTheDocument();
    expect(screen.getByText("Your customers see")).toBeInTheDocument();
    expect(screen.getByText("Business")).toBeInTheDocument();
  });

  it("a vet provider sees the Schedule group + Clinical (bookable + vet)", async () => {
    mockProviders([
      { id: 1, name: "Vet Co", provider_type: "vet", capabilities: ["vet"] },
    ]);
    render(
      <MemoryRouter>
        <ProviderShell active="dashboard">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    await screen.findAllByText("Vet Co");

    for (const label of ["Bookings", "Calendar", "Opening hours", "Medical records"]) {
      expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole("link", { name: "Calendar import" })).not.toBeInTheDocument();
  });

  it("lists ONLY selected offerings — no 'Show all sections' escape hatch (2.96)", async () => {
    // Northside offers a store but NOT pharmacy — its Rx Fulfillment section must be
    // absent, and there must be no control that reveals unselected offerings.
    mockProviders([
      { id: 1, name: "Corner Pet Shop", provider_type: "shop", capabilities: ["shop"] },
    ]);
    render(
      <MemoryRouter>
        <ProviderShell active="dashboard">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    await screen.findAllByText("Corner Pet Shop");

    // Unselected capability sections are not listed...
    expect(screen.queryByRole("link", { name: "Rx Fulfillment" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Medical records" })).not.toBeInTheDocument();
    // ...and there is NO escape hatch to reveal them.
    expect(
      screen.queryByRole("button", { name: "Show all sections" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Show fewer sections" }),
    ).not.toBeInTheDocument();

    // Structural (non-offering) sections always show.
    for (const label of ["Dashboard", "Chats", "My store", "Profile", "Staff", "Sales"]) {
      expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
    }
  });

  it("selecting an offering makes its section appear (capability-driven, 2.96)", async () => {
    // The SAME provider, now with the pharmacy offering selected → Rx Fulfillment lists.
    mockProviders([
      {
        id: 1,
        name: "MediPet",
        provider_type: "pharmacy",
        capabilities: ["shop", "pharmacy"],
      },
    ]);
    render(
      <MemoryRouter>
        <ProviderShell active="dashboard">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    await screen.findAllByText("MediPet");

    expect(screen.getByRole("link", { name: "Rx Fulfillment" })).toBeInTheDocument();
    // Still no escape hatch — the section appears because the offering is selected.
    expect(
      screen.queryByRole("button", { name: "Show all sections" }),
    ).not.toBeInTheDocument();
  });
});

// The business panel makes no admin calls at all (admin console night run, step 4 of Phase 1): the console lives on its
// own host, and the panel no longer probes /api/admin/moderation-summary or links to it.
function mockWith({ providers = [] }) {
  global.fetch = vi.fn().mockImplementation((url) => {
    const body = url.includes("/api/provider-invites") ? { invites: [] } : { providers };
    return Promise.resolve({ ok: true, status: 200, json: async () => body });
  });
}

describe("ProviderShell — no admin entry points", () => {
  it.each([
    ["with a business", [{ id: 1, name: "Happy Paws", provider_type: "vet", capabilities: ["vet"] }]],
    ["with no business yet", []],
  ])("%s: never calls /api/admin and shows no moderation link or admin card", async (_label, providers) => {
    mockWith({ providers });
    render(
      <MemoryRouter>
        <ProviderShell active="dashboard">{() => <div>panel body</div>}</ProviderShell>
      </MemoryRouter>,
    );
    await screen.findAllByText(providers.length ? "Happy Paws" : "Create your provider");
    expect(global.fetch.mock.calls.some(([url]) => String(url).includes("/api/admin"))).toBe(false);
    expect(screen.queryByRole("link", { name: /moderation/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/you're an admin/i)).not.toBeInTheDocument();
  });
});

// Admin-console night run, problem 1: a signed-in business must always be able to reach the public site.
describe("ProviderShell — the way back to the public site", () => {
  const BIZ = [{ id: 1, name: "Happy Paws", provider_type: "vet", capabilities: ["vet"] }];

  it("links the brand to the public homepage", async () => {
    mockWith({ providers: BIZ });
    render(
      <MemoryRouter>
        <ProviderShell active="dashboard">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    await screen.findAllByText("Happy Paws");
    expect(screen.getByRole("link", { name: "PawPi website" })).toHaveAttribute("href", "/");
  });

  it("keeps working when the admin probe 404s (www with ADMIN_CONSOLE_HOST set) — no admin link, no error screen", async () => {
    global.fetch = vi.fn().mockImplementation((url) => {
      if (url.includes("/api/admin/")) {
        return Promise.resolve({ ok: false, status: 404, json: async () => ({ error: "not_found" }) });
      }
      const body = url.includes("/api/provider-invites") ? { invites: [] } : { providers: BIZ };
      return Promise.resolve({ ok: true, status: 200, json: async () => body });
    });
    render(
      <MemoryRouter>
        <ProviderShell active="dashboard">{() => <div>panel body</div>}</ProviderShell>
      </MemoryRouter>,
    );
    expect(await screen.findByText("panel body")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /moderation/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "PawPi website" })).toHaveAttribute("href", "/");
  });
});

// Tats, Dec 2026: it was not clear whose account the panel was signed in to, and sign out sat at the bottom of the
// sidebar. The account and the one sign-out control now sit at the top right of every page.
describe("ProviderShell — signed-in account at the top", () => {
  const BIZ = [{ id: 1, name: "Augusto Veterinario", provider_type: "vet", capabilities: ["vet"] }];

  it("shows the business name and the signed-in email in the top bar, with sign out beside them", async () => {
    mockProviders(BIZ);
    render(
      <MemoryRouter>
        <ProviderShell active="dashboard">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId("account-business-name")).toHaveTextContent("Augusto Veterinario");
    expect(screen.getAllByText("Signed in as owner@example.com").length).toBeGreaterThan(0);
    // One sign-out with a label (desktop bar) and one icon button (phone bar): both at the top, none in the sidebar.
    const buttons = screen.getAllByRole("button", { name: "Sign out" });
    expect(buttons).toHaveLength(2);
    const sidebar = screen.getByRole("complementary");
    expect(within(sidebar).queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
    buttons[0].click();
    expect(signOut).toHaveBeenCalledWith({ callbackUrl: "/", redirect: true });
  });

  it("a page opened from the store hub highlights 'My store' and has a way back to it", async () => {
    mockProviders([{ id: 1, name: "Vet Co", provider_type: "vet", capabilities: ["vet"] }]);
    render(
      <MemoryRouter>
        <ProviderShell active="services">{() => <div />}</ProviderShell>
      </MemoryRouter>,
    );
    await screen.findAllByText("Vet Co");
    expect(screen.getByRole("link", { name: "My store" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Back to My store" })).toHaveAttribute("href", "/provider/storefront");
  });
});
