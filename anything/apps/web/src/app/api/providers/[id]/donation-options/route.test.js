import { describe, it, expect, vi, beforeEach } from "vitest";

// "Donar a este lugar" only shows when it leads somewhere: this route says which ways a place can take a donation.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/requestContext", () => ({ withRequestContext: (fn) => fn }));
vi.mock("@/app/api/utils/payments/config", () => ({ isRailConfigured: vi.fn() }));

import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { isRailConfigured } from "@/app/api/utils/payments/config";

const call = (id = "5") => GET(new Request(`http://localhost/api/providers/${id}/donation-options`), { params: { id } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.mockResolvedValue({ user: { id: 42 } });
  isRailConfigured.mockReturnValue(true);
});

describe("GET /api/providers/[id]/donation-options", () => {
  it("a connected place with transfer details offers both", async () => {
    sql.mockResolvedValueOnce([{ donation_info: "alias refugio.patitas", claim_status: "claimed", mp_connected: true }]);
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ mercadopago: true, transfer: "alias refugio.patitas" });
  });

  it("no Mercado Pago account and no details → neither (the app hides the button)", async () => {
    sql.mockResolvedValueOnce([{ donation_info: null, claim_status: null, mp_connected: false }]);
    expect(await (await call()).json()).toEqual({ mercadopago: false, transfer: null });
  });

  it("platform Mercado Pago keys missing → no Mercado Pago option even if the place connected", async () => {
    isRailConfigured.mockReturnValue(false);
    sql.mockResolvedValueOnce([{ donation_info: "CBU 123", claim_status: null, mp_connected: true }]);
    expect(await (await call()).json()).toEqual({ mercadopago: false, transfer: "CBU 123" });
  });

  it("an unclaimed listing can't take a checkout", async () => {
    sql.mockResolvedValueOnce([{ donation_info: null, claim_status: "unclaimed", mp_connected: true }]);
    expect((await (await call()).json()).mercadopago).toBe(false);
  });

  it("an unpublished or unknown place → 404", async () => {
    sql.mockResolvedValueOnce([]);
    expect((await call()).status).toBe(404);
  });

  it("a non-integer id → 404 before any SQL", async () => {
    expect((await call("abc")).status).toBe(404);
    expect(sql).not.toHaveBeenCalled();
  });

  it("signed out → 401", async () => {
    auth.mockResolvedValueOnce(null);
    expect((await call()).status).toBe(401);
  });
});
