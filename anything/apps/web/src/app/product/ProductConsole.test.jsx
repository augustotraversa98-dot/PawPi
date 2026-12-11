import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import ProductConsole, { STRINGS } from "./ProductConsole";
import { buildProductInsights } from "@/lib/admin/productInsights";

const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
beforeEach(() => Object.defineProperty(window.navigator, "language", { value: "en-US", configurable: true }));
afterEach(() => vi.restoreAllMocks());

const insights = buildProductInsights([
  { event: "session_start", a: "cold", b: "", events: 10 },
  { event: "session_end", a: "/services", b: "lt60", events: 6 },
  { event: "screen_view", a: "/services", b: "", events: 12 },
  { event: "screen_flow", a: "/", b: "/services", events: 5 },
  { event: "funnel_step", a: "services", b: "services_tab", events: 10 },
  { event: "funnel_step", a: "services", b: "discover_view", events: 4 },
]);

describe("ProductConsole", () => {
  it("shows funnels with the bottleneck, exit screens and paths; filters refetch", async () => {
    global.fetch = vi.fn(async (url) =>
      url.startsWith("/api/admin/product") ? jsonRes(200, { days: 30, platform: null, ...insights, daily: [] }) : jsonRes(200, {}),
    );
    render(<ProductConsole />);
    expect(await screen.findByText(STRINGS.en.funnelNames.services)).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith("/api/admin/product?days=30");
    expect(screen.getByText(`${STRINGS.en.bottleneck}: discover view`)).toBeInTheDocument();
    expect(screen.getByText(STRINGS.en.exitsTitle)).toBeInTheDocument();
    expect(screen.getByText("/ → /services")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: STRINGS.en.platforms.android }));
    await screen.findByText(STRINGS.en.funnelNames.services);
    expect(global.fetch).toHaveBeenCalledWith("/api/admin/product?days=30&platform=android");
    fireEvent.click(screen.getByRole("button", { name: STRINGS.en.days[7] }));
    await screen.findByText(STRINGS.en.funnelNames.services);
    expect(global.fetch).toHaveBeenCalledWith("/api/admin/product?days=7&platform=android");
  });

  it("not set up, nothing counted yet, and no access: plain messages, never sample numbers", async () => {
    for (const [res, text] of [
      [jsonRes(200, { unavailable: true }), STRINGS.en.unavailable],
      [jsonRes(200, { ...buildProductInsights([]), daily: [] }), STRINGS.en.empty],
      [jsonRes(403, {}), STRINGS.en.noAccess],
    ]) {
      global.fetch = vi.fn(async () => res);
      const r = render(<ProductConsole />);
      expect(await screen.findByText(text)).toBeInTheDocument();
      r.unmount();
    }
  });

  it("EN and ES carry the same keys", () => {
    const keys = (o) => Object.keys(o).sort();
    expect(keys(STRINGS.es)).toEqual(keys(STRINGS.en));
    for (const k of ["tiles", "funnelNames", "screensCols", "formsCols", "durations", "loads", "days", "platforms"]) {
      expect(keys(STRINGS.es[k])).toEqual(keys(STRINGS.en[k]));
    }
  });
});
