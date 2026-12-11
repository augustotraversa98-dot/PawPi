import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const SESSION = { user: { id: 42 } };
const get = (qs) => new Request(`http://localhost/api/admin/businesses${qs}`);
const ROW = {
  id: 9,
  name: "Vet Uno",
  slug: "vet-uno",
  provider_type: "vet",
  status: "published",
  claim_status: "claimed",
  source: "self",
  is_directory_listing: false,
  owner_user_id: 3,
  owner_username: "vetuno",
  created_at: "x",
  bookings_30d: "7",
  total: "5",
  claims: [{ id: 1, status: "approved", method: "email", created_at: "y", evidence: "secret", note: "secret" }],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
});

describe("GET /api/admin/businesses", () => {
  it("no search: the arrival list by view (0195), with bookings in the last 30 days and a total", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: true }]).mockResolvedValueOnce([ROW]);
    const body = await (await GET(get("?view=pending"))).json();
    expect(body).toMatchObject({ view: "pending", page: 0, total: 5 });
    expect(body.businesses[0]).toMatchObject({ id: 9, bookings_30d: 7, owner: { id: 3, username: "vetuno" } });
    expect(body.businesses[0].claims[0]).toEqual({
      id: 1,
      status: "approved",
      method: "email",
      created_at: "y",
      decided_at: null,
      claimant_username: null,
      decided_by_username: null,
    });
    expect(sql.mock.calls[2].slice(1)).toEqual(["pending", 50, 0]);
  });

  it("no search before 0195: unavailable; an unknown view falls back to real businesses", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: false }]);
    expect(await (await GET(get(""))).json()).toEqual({ unavailable: true, list: true });
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: true }]).mockResolvedValueOnce([]);
    expect(await (await GET(get("?view=all"))).json()).toMatchObject({ view: "real", total: 0, businesses: [] });
  });

  it("search still uses 0169 and never returns claim evidence", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: true }]).mockResolvedValueOnce([ROW]);
    const body = await (await GET(get("?q=vet"))).json();
    expect(body.businesses[0]).not.toHaveProperty("bookings_30d");
    expect(JSON.stringify(body)).not.toContain("secret");
  });
});
