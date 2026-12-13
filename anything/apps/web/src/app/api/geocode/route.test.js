import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ withRateLimit: (_b, h) => h }));
vi.mock("@/app/api/utils/requestContext", () => ({ withRequestContext: (h) => h }));
vi.mock("@/app/api/utils/geocode", () => ({ geocodeAddress: vi.fn() }));

import { POST } from "./route";
import { auth } from "@/auth";
import { geocodeAddress } from "@/app/api/utils/geocode";

const req = (body) =>
  new Request("http://localhost/api/geocode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => vi.clearAllMocks());

describe("POST /api/geocode", () => {
  it("401 when signed out, without calling the map service", async () => {
    auth.mockResolvedValue(null);
    const res = await POST(req({ address: "Calle 1" }));
    expect(res.status).toBe(401);
    expect(geocodeAddress).not.toHaveBeenCalled();
  });

  it("400 without an address", async () => {
    auth.mockResolvedValue({ user: { id: 1 } });
    expect((await POST(req({ address: "  " }))).status).toBe(400);
  });

  it("returns the match (or null) for a signed-in user", async () => {
    auth.mockResolvedValue({ user: { id: 1 } });
    geocodeAddress.mockResolvedValueOnce({ lat: 1, lng: 2, label: "X" });
    const res = await POST(req({ address: "Calle 1", lang: "es" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: { lat: 1, lng: 2, label: "X" } });
    expect(geocodeAddress).toHaveBeenCalledWith("Calle 1", { lang: "es" });

    geocodeAddress.mockResolvedValueOnce(null);
    expect(await (await POST(req({ address: "Nowhere" }))).json()).toEqual({ result: null });
  });
});
