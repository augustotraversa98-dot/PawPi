import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const req = () => new Request("http://localhost/api/admin/species");

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
  auth.mockResolvedValue({ user: { id: 42 } });
});

describe("GET /api/admin/species", () => {
  it("403 for a non-admin", async () => {
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    expect((await GET(req())).status).toBe(403);
  });

  it("before 0177: unavailable", async () => {
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: false }]);
    expect(await (await GET(req())).json()).toEqual({ unavailable: true });
  });

  it("counts per species as numbers; an unexpected species value is left out", async () => {
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([
        { species: "dog", pets: "40", owners: 30, new_pets_30d: 4, posts_30d: "120", active_routines: 55 },
        { species: "cat", pets: 2, owners: 2, new_pets_30d: 1, posts_30d: null, active_routines: 0 },
        { species: "<b>", pets: 1 },
      ]);
    const body = await (await GET(req())).json();
    expect(body.species).toEqual([
      { species: "dog", pets: 40, owners: 30, new_pets_30d: 4, posts_30d: 120, active_routines: 55 },
      { species: "cat", pets: 2, owners: 2, new_pets_30d: 1, posts_30d: 0, active_routines: 0 },
    ]);
  });
});
