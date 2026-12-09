import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import BusinessesConsole, { STRINGS } from "./BusinessesConsole";

const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
beforeEach(() => Object.defineProperty(window.navigator, "language", { value: "en-US", configurable: true }));
afterEach(() => vi.restoreAllMocks());

function searchFor(text) {
  fireEvent.change(screen.getByRole("textbox", { name: STRINGS.en.search }), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: STRINGS.en.search }));
}

describe("BusinessesConsole", () => {
  it("shows verification status and the request history", async () => {
    global.fetch = vi.fn(async (url) =>
      url.startsWith("/api/admin/businesses")
        ? jsonRes(200, {
            businesses: [
              {
                id: 1000, name: "Clinic Sur", slug: "clinic-sur", provider_type: "vet", status: "published",
                claim_status: "claimed", source: "serpapi_gmaps", is_directory_listing: false,
                owner: { id: 7, username: "ana_vet" }, created_at: "2026-11-01T00:00:00Z",
                claims: [
                  { id: 2, status: "approved", method: "phone", created_at: "2026-11-20T00:00:00Z", decided_at: "2026-11-21T00:00:00Z", claimant_username: "ana_vet", decided_by_username: "admin" },
                  { id: 1, status: "rejected", method: null, created_at: "2026-11-10T00:00:00Z", decided_at: "2026-11-11T00:00:00Z", claimant_username: "someone", decided_by_username: null },
                ],
              },
            ],
          })
        : jsonRes(200, {}),
    );
    render(<BusinessesConsole />);
    searchFor("clinic");
    expect(await screen.findByText("Owned")).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith("/api/admin/businesses?q=clinic");
    expect(screen.getByText("@ana_vet")).toBeInTheDocument();
    expect(screen.getByText(/approved · by @ana_vet · phone · .* decided by @admin/)).toBeInTheDocument();
    expect(screen.getByText(/rejected · by @someone/)).toBeInTheDocument();
  });

  it("a listing with no requests says so; no match, 403 and not-set-up states", async () => {
    global.fetch = vi.fn(async () =>
      jsonRes(200, { businesses: [{ id: 1, name: "X", slug: "x", provider_type: "vet", status: "draft", claim_status: "unclaimed", is_directory_listing: true, owner: null, created_at: null, claims: [] }] }),
    );
    const { unmount } = render(<BusinessesConsole />);
    searchFor("xx");
    expect(await screen.findByText(STRINGS.en.noRequests)).toBeInTheDocument();
    expect(screen.getByText("Unclaimed (directory)")).toBeInTheDocument();
    unmount();
    for (const [res, text] of [
      [jsonRes(200, { businesses: [] }), STRINGS.en.none],
      [jsonRes(403, {}), STRINGS.en.noAccess],
      [jsonRes(200, { unavailable: true }), STRINGS.en.unavailable],
    ]) {
      global.fetch = vi.fn(async () => res);
      const r = render(<BusinessesConsole />);
      searchFor("abc");
      expect(await screen.findByText(text)).toBeInTheDocument();
      r.unmount();
    }
  });

  it("EN and ES carry the same keys", () => {
    expect(Object.keys(STRINGS.es).sort()).toEqual(Object.keys(STRINGS.en).sort());
  });
});
