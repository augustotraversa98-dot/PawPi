import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET, __resetCockpitCache } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { readCockpit } from "@/app/api/utils/cockpit";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/cockpit", () => ({ readCockpit: vi.fn() }));

const TOOLS = {
  posthog: { configured: false, link: "https://eu.posthog.com/project/395750/dashboard/1206050" },
  grafana: { configured: false, link: "https://grafana.com/auth/sign-in" },
  cloudflare: { configured: false, link: "https://dash.cloudflare.com/" },
  links: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  __resetCockpitCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
  auth.mockResolvedValue({ user: { id: 42 } });
  readCockpit.mockResolvedValue(TOOLS);
});

const req = (q = "") => new Request(`http://localhost/api/admin/cockpit${q}`);

describe("GET /api/admin/cockpit", () => {
  it("401 without a session, 403 for a non-admin, and no tool is read", async () => {
    auth.mockResolvedValueOnce(null);
    expect((await GET(req())).status).toBe(401);
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    expect((await GET(req())).status).toBe(403);
    expect(readCockpit).not.toHaveBeenCalled();
  });

  it("returns the server's health and the tools, and caches the tools between loads", async () => {
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ "?column?": 1 }]);
    const body = await (await GET(req())).json();
    expect(body.server.db.ok).toBe(true);
    expect(typeof body.server.startedAt).toBe("string");
    expect(body.posthog.configured).toBe(false);
    expect(body.tools_read_at).toBeTruthy();

    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{}]);
    await GET(req("?fresh=1"));
    expect(readCockpit).toHaveBeenCalledTimes(1);
  });

  it("a tool error is read again after 30 s instead of 5 min", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    readCockpit.mockResolvedValueOnce({ ...TOOLS, grafana: { configured: true, link: "x", error: "unauthorized" } });
    sql.mockResolvedValue([{ is_admin: true }]);
    await GET(req());
    vi.setSystemTime(Date.now() + 31 * 1000);
    await GET(req());
    expect(readCockpit).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
    sql.mockReset();
  });

  it("a database that does not answer shows as down, not a 500", async () => {
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockRejectedValueOnce(new Error("timeout"));
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect((await res.json()).server.db).toEqual({ ok: false, ms: null });
  });
});
