import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import ProviderSite from "./ProviderSite";

const SUMMARY = (over = {}) => ({
  available: true,
  exists: false,
  url: "https://www.pawpi.info/sitio/happy-paws",
  provider_status: "published",
  site: { status: "draft", theme: "calido", tagline: null, about: null, whatsapp: null, published_at: null },
  counts: { services: 2, products: 0, reviews: 1, locations: 0, hasLogo: true, hasCover: false, hasBio: true },
  ...over,
});

let patches;
function serve(summary) {
  patches = [];
  global.fetch = vi.fn((url, init) => {
    if (String(url).includes("/site/preview")) {
      return Promise.resolve({ ok: true, status: 200, text: async () => "<html><body>preview</body></html>" });
    }
    if (init?.method === "PATCH") {
      const body = JSON.parse(init.body);
      patches.push(body);
      return Promise.resolve({ ok: true, status: 200, json: async () => SUMMARY({ site: { ...summary.site, ...body } }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => summary });
  });
}

const renderSite = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <ProviderSite providerId={1} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

describe("ProviderSite", () => {
  it("shows the address, what the site has and what is missing (English)", async () => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["en-US"]);
    serve(SUMMARY());
    renderSite();
    expect(await screen.findByText("https://www.pawpi.info/sitio/happy-paws")).toBeInTheDocument();
    expect(screen.getByText("2 services")).toBeInTheDocument();
    expect(screen.getByText("1 review")).toBeInTheDocument();
    expect(screen.getByText("Add your address and hours")).toBeInTheDocument();
    expect(screen.getByText("Add a cover photo")).toBeInTheDocument();
    expect(screen.getByTitle("Website preview")).toBeInTheDocument();
  });

  it("publishes the site", async () => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["en-US"]);
    serve(SUMMARY());
    renderSite();
    fireEvent.click(await screen.findByText("Publish my website"));
    await waitFor(() => expect(patches).toEqual([{ status: "live" }]));
  });

  it("asks to publish the business profile first", async () => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["en-US"]);
    serve(SUMMARY({ provider_status: "draft" }));
    renderSite();
    expect(await screen.findByText(/Publish your business profile first/)).toBeInTheDocument();
    expect(screen.queryByText("Publish my website")).toBeNull();
  });

  it("speaks Spanish to a Spanish browser", async () => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["es-AR"]);
    serve(SUMMARY());
    renderSite();
    expect(await screen.findByText("Mi sitio web")).toBeInTheDocument();
    expect(await screen.findByText("2 servicios")).toBeInTheDocument();
    expect(screen.getByText("Publicar mi sitio")).toBeInTheDocument();
  });

  it("says when websites are not switched on yet", async () => {
    vi.spyOn(window.navigator, "languages", "get").mockReturnValue(["en-US"]);
    serve(SUMMARY({ available: false }));
    renderSite();
    expect(await screen.findByText(/Websites are not switched on yet/)).toBeInTheDocument();
  });
});
