import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";

// Controllable session state for each case.
let mockSession = { user: null, loading: false };
vi.mock("@/utils/useUser", () => ({
  default: () => mockSession,
}));

// Spy on navigation while keeping the rest of react-router intact (MemoryRouter etc.).
const navigateSpy = vi.fn();
vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useNavigate: () => navigateSpy };
});

import Page from "./page";

function renderPage(initial = "/") {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <Page />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSession = { user: null, loading: false };
});

describe("/ homepage (session-aware, WEB1 PR2)", () => {
  it("logged out: renders the branded es-AR homepage with hero + no redirect", () => {
    renderPage();

    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toContain("Tu mascota.");
    expect(h1.textContent).toContain("Toda su vida, en un solo lugar.");

    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it("logged out: the App Store badges link to the live listing", () => {
    renderPage();
    const badges = screen.getAllByRole("link", { name: "Descárgalo en el App Store" });
    expect(badges.length).toBeGreaterThan(0);
    for (const badge of badges) {
      expect(badge).toHaveAttribute(
        "href",
        "https://apps.apple.com/ar/app/pawpi/id6785949610?l=es",
      );
    }
  });

  it("logged out: footer carries the four legal cross-links + support email", () => {
    renderPage();
    const footer = screen.getByRole("contentinfo");
    for (const name of ["Privacidad", "Términos", "EULA", "Soporte"]) {
      expect(within(footer).getByRole("link", { name })).toBeInTheDocument();
    }
    expect(
      within(footer).getByRole("link", { name: "support@pawpi.info" }),
    ).toHaveAttribute("href", "mailto:support@pawpi.info");
  });

  it("logged out: business audiences link to account signup", () => {
    renderPage();
    const join = screen.getByRole("link", { name: "Sumate" });
    expect(join).toHaveAttribute("href", "/account/signup");
  });

  it("EN toggle switches the homepage copy to English", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toContain("Your pet's whole life.");
    expect(
      screen.getAllByRole("link", { name: "Download on the App Store" }).length,
    ).toBeGreaterThan(0);
  });

  it("honors ?lang=en on initial load", () => {
    renderPage("/?lang=en");
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toContain("Your pet's whole life.");
  });

  // Admin-console night run, problem 1: "signed in as a business I can no longer reach pawpi.info". Root cause: this
  // page sent EVERY signed-in visitor to /provider, so a business (whose www session cookie is always sent) could never
  // see the public site, and the panel had no way back. The public homepage must render for everyone.
  it("logged in (e.g. a business): shows the public homepage and never redirects", () => {
    mockSession = { user: { id: "u1" }, loading: false };
    renderPage();
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toContain("Tu mascota.");
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it("logged in: offers the business panel instead of the business sign-in link (ES + EN)", () => {
    mockSession = { user: { id: "u1" }, loading: false };
    renderPage();
    expect(screen.getByRole("link", { name: "Ir a tu panel de negocio" })).toHaveAttribute("href", "/provider");
    expect(screen.queryByText("¿Ya tenés una cuenta de negocio? Iniciá sesión")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(screen.getByRole("link", { name: "Go to your business panel" })).toHaveAttribute(
      "href",
      "/provider?lang=en",
    );
  });

  it("logged out: keeps the business sign-in link", () => {
    renderPage();
    expect(
      screen.getByRole("link", { name: "¿Ya tenés una cuenta de negocio? Iniciá sesión" }),
    ).toHaveAttribute("href", "/account/signin");
    expect(screen.queryByRole("link", { name: "Ir a tu panel de negocio" })).not.toBeInTheDocument();
  });

  it("logged out: the header carries a business login button (ES + EN)", () => {
    renderPage();
    const header = within(screen.getByRole("banner"));
    expect(header.getByRole("link", { name: "Ingreso negocios" })).toHaveAttribute("href", "/account/signin");
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Business login" })).toHaveAttribute(
      "href",
      "/account/signin?lang=en",
    );
  });

  it("logged in: the header button goes to the business panel instead (ES + EN)", () => {
    mockSession = { user: { id: "u1" }, loading: false };
    renderPage();
    const header = within(screen.getByRole("banner"));
    expect(header.getByRole("link", { name: "Mi panel de negocio" })).toHaveAttribute("href", "/provider");
    expect(header.queryByRole("link", { name: "Ingreso negocios" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "My business panel" })).toHaveAttribute(
      "href",
      "/provider?lang=en",
    );
  });

  it("loading: renders the page (server-rendered for crawlers) but keeps the business links invisible", () => {
    mockSession = { user: null, loading: true };
    renderPage();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Tu mascota.");
    // Neither "Ingreso negocios" nor "Mi panel de negocio" is exposed until the session is known.
    expect(within(screen.getByRole("banner")).queryByRole("link", { name: /negocio/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Iniciá sesión|Ir a tu panel/ })).not.toBeInTheDocument();
    expect(navigateSpy).not.toHaveBeenCalled();
  });
});
