// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./sql", () => ({ default: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("./currentUser", () => ({ resolveUserId: vi.fn() }));
import sql from "./sql";
import { auth } from "@/auth";
import { resolveUserId } from "./currentUser";
import { __resetAdminRolesProbe, adminAllowed, adminOnly } from "./adminOnly.js";

beforeEach(() => {
  vi.clearAllMocks();
  __resetAdminRolesProbe();
  auth.mockResolvedValue({ user: { id: 9 } });
  resolveUserId.mockResolvedValue(19);
});

describe("adminAllowed", () => {
  it("before 0168: any admin passes, a non-admin does not (one query)", async () => {
    sql.mockResolvedValueOnce([{ is_admin: true, roles_ready: false }]);
    expect(await adminAllowed("audit.read")).toBe(true);
    sql.mockResolvedValueOnce([{ is_admin: false, roles_ready: false }]);
    expect(await adminAllowed("audit.read")).toBe(false);
    expect(sql).toHaveBeenCalledTimes(2);
  });

  it("after 0168: asks app_admin_can, then skips the probe from then on", async () => {
    sql.mockResolvedValueOnce([{ is_admin: true, roles_ready: true }]).mockResolvedValueOnce([{ allowed: false }]);
    expect(await adminAllowed("audit.read")).toBe(false);
    sql.mockResolvedValueOnce([{ allowed: true }]);
    expect(await adminAllowed("reports.act")).toBe(true);
    expect(sql).toHaveBeenCalledTimes(3);
    expect(sql.mock.calls[2].slice(1)).toEqual(["reports.act"]);
  });

  it("no specific permission = any console role, even once roles are known", async () => {
    sql.mockResolvedValueOnce([{ is_admin: true, roles_ready: true }]).mockResolvedValueOnce([{ allowed: true }]);
    await adminAllowed("users.read");
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    expect(await adminAllowed(null)).toBe(true);
    expect(sql.mock.calls[2][0].join("")).toContain("app_is_admin()");
  });

  it("a non-admin is refused before any permission lookup", async () => {
    sql.mockResolvedValueOnce([{ is_admin: false, roles_ready: true }]);
    expect(await adminAllowed("overview.read")).toBe(false);
    expect(sql).toHaveBeenCalledTimes(1);
  });
});

describe("adminOnly", () => {
  it("401 without a session, 403 without the permission, null when allowed", async () => {
    auth.mockResolvedValueOnce(null);
    expect((await adminOnly("users.read")).status).toBe(401);
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    expect((await adminOnly("users.read")).status).toBe(403);
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    expect(await adminOnly("users.read")).toBeNull();
  });
});

describe("adminOnly with ADMIN_EMAIL_DOMAINS", () => {
  it("403 for an admin signed in on another domain, before any query; the listed domain passes", async () => {
    vi.stubEnv("ADMIN_EMAIL_DOMAINS", "pawpi.info");
    try {
      auth.mockResolvedValueOnce({ user: { id: 9, email: "admin@gmail.com" } });
      expect((await adminOnly("users.read")).status).toBe(403);
      expect(sql).not.toHaveBeenCalled();
      auth.mockResolvedValueOnce({ user: { id: 9, email: "tats@pawpi.info" } });
      sql.mockResolvedValueOnce([{ is_admin: true }]);
      expect(await adminOnly("users.read")).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
