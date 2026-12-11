import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const SESSION = { user: { id: 42 } };
const get = (q) => new Request(`http://localhost/api/admin/users?q=${encodeURIComponent(q)}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
});

describe("GET /api/admin/users", () => {
  it("401 / 403", async () => {
    auth.mockResolvedValue(undefined);
    expect((await GET(get("ab"))).status).toBe(401);
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    expect((await GET(get("ab"))).status).toBe(403);
  });

  it("a one-character query returns nothing without a database call", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    expect(await (await GET(get("a"))).json()).toEqual({ users: [] });
    expect(sql).toHaveBeenCalledTimes(1);
  });

  it("before 0167: unavailable, not a 500", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: false }]);
    expect(await (await GET(get("owner"))).json()).toEqual({ unavailable: true });
  });

  it("answers only the metadata fields, whatever the function returns", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([{ id: 1, username: "owner", created_at: "x", last_seen_at: null, role: "pet_owner", is_admin: false, banned_at: null, reports_against: "3", email: "leak@example.com" }]);
    const body = await (await GET(get("owner"))).json();
    expect(body.users[0]).toEqual({ id: 1, username: "owner", created_at: "x", last_seen_at: null, role: "pet_owner", is_admin: false, banned_at: null, reports_against: 3 });
  });

  it("no search: the arrival list by view (0195), with pets and posts counts and a total", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([
        { id: 5, username: "newbie", created_at: "x", last_seen_at: null, role: "pet_owner", is_admin: false, banned_at: null, reports_against: 0, pets: "2", posts: "4", total: "61", email: "leak@example.com" },
      ]);
    const res = await GET(new Request("http://localhost/api/admin/users?view=reported&page=1"));
    const body = await res.json();
    expect(body).toMatchObject({ view: "reported", page: 1, pageSize: 50, total: 61 });
    expect(body.users[0]).toEqual({ id: 5, username: "newbie", created_at: "x", last_seen_at: null, role: "pet_owner", is_admin: false, banned_at: null, reports_against: 0, pets: 2, posts: 4 });
    const [, , call] = sql.mock.calls;
    expect(call.slice(1)).toEqual(["reported", 50, 50]);
  });

  it("no search: an unknown view falls back to newest; before 0195 it is unavailable", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: true }]).mockResolvedValueOnce([]);
    const body = await (await GET(new Request("http://localhost/api/admin/users?view=everything"))).json();
    expect(body).toMatchObject({ view: "newest", total: 0, users: [] });
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: false }]);
    expect(await (await GET(new Request("http://localhost/api/admin/users"))).json()).toEqual({ unavailable: true, list: true });
  });
});
