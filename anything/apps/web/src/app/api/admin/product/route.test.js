import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const SESSION = { user: { id: 42 } };
const get = (qs = "") => new Request(`http://localhost/api/admin/product${qs}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
});

describe("GET /api/admin/product", () => {
  it("401 / 403", async () => {
    auth.mockResolvedValue(undefined);
    expect((await GET(get())).status).toBe(401);
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    expect((await GET(get())).status).toBe(403);
  });

  it("before 0196: unavailable, not a 500", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: false }]);
    expect(await (await GET(get())).json()).toEqual({ unavailable: true });
  });

  it("only 7/30/90 days and ios/android; builds the sections and the daily series", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([{ event: "session_start", a: "cold", b: "", events: "4" }])
      .mockResolvedValueOnce([{ day: "2026-12-10", sessions: "4", screen_views: "9", errors: null, exits: "2" }]);
    const body = await (await GET(get("?days=365&platform=windows"))).json();
    expect(body).toMatchObject({ days: 30, platform: null, hasData: true });
    expect(body.sessions.total).toBe(4);
    expect(body.daily).toEqual([{ day: "2026-12-10", sessions: 4, screen_views: 9, errors: 0, exits: 2 }]);
    expect(sql.mock.calls[3].slice(1)).toEqual([30, null]);
  });

  it("passes a valid platform through", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    const body = await (await GET(get("?days=7&platform=android"))).json();
    expect(body).toMatchObject({ days: 7, platform: "android", hasData: false });
    expect(sql.mock.calls[3].slice(1)).toEqual([7, "android"]);
  });
});
