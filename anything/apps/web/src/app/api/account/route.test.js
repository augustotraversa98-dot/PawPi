import { describe, it, expect, vi, beforeEach } from "vitest";

// DELETE /api/account — in-app account deletion (ticket 2.78). Calls delete_my_account() for the
// signed-in caller; falls back to deleting the auth row when there's no profile yet.

import { DELETE } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
// Account media: the order collect → delete rows → erase files is what these tests pin (behaviour of the erase itself:
// utils/accountMedia.test.js; real database: test/integration/account-media-erase.integration.test.ts).
const order = vi.hoisted(() => []);
vi.mock("@/app/api/utils/accountMedia", () => ({
  collectAccountMedia: vi.fn(async () => {
    order.push("collect");
    return { refs: [{ bucket: "media", path: "uploads/a.jpg" }], petIds: [1] };
  }),
  eraseAccountMedia: vi.fn(async () => {
    order.push("erase");
  }),
}));
import { collectAccountMedia, eraseAccountMedia } from "@/app/api/utils/accountMedia";

const SESSION = { user: { id: 42 }, expires: "9999999999" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
  order.length = 0;
});

const delReq = () => new Request("https://www.pawpi.info/api/account", { method: "DELETE" });

describe("DELETE /api/account", () => {
  it("anonymous → 401", async () => {
    auth.mockResolvedValue(undefined);
    expect((await DELETE()).status).toBe(401);
  });

  it("deletes the account via delete_my_account() → 200", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ ok: true }]);
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
    expect(sql.mock.calls[0][0].join(" ")).toContain("delete_my_account");
  });

  it("returns 404 when the fn reports no account", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ ok: false }]);
    expect((await DELETE()).status).toBe(404);
  });

  it("no profile yet → deletes the auth row directly → 200", async () => {
    auth.mockResolvedValue(SESSION);
    resolveUserId.mockResolvedValueOnce(null);
    sql.mockResolvedValueOnce([]); // DELETE FROM auth_users
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect((await res.json()).deleted).toBe("auth_only");
    expect(sql.mock.calls[0][0].join(" ")).toContain("DELETE FROM auth_users");
  });

  describe("uploaded files", () => {
    it("collects BEFORE the rows are deleted and erases only AFTER, with the collected plan", async () => {
      auth.mockResolvedValue(SESSION);
      sql.mockImplementation(async (strings) => {
        const text = strings.join(" ");
        if (text.includes("delete_my_account")) {
          order.push("delete rows");
          return [{ ok: true }];
        }
        return [];
      });
      const res = await DELETE(delReq());
      expect(res.status).toBe(200);
      expect(order).toEqual(["collect", "delete rows", "erase"]);
      expect(collectAccountMedia).toHaveBeenCalledWith(7);
      expect(eraseAccountMedia).toHaveBeenCalledWith({ refs: [{ bucket: "media", path: "uploads/a.jpg" }], petIds: [1] });
    });

    it("nothing is erased when the account was not deleted (404)", async () => {
      auth.mockResolvedValue(SESSION);
      sql.mockImplementation(async (strings) => (strings.join(" ").includes("delete_my_account") ? [{ ok: false }] : []));
      expect((await DELETE(delReq())).status).toBe(404);
      expect(eraseAccountMedia).not.toHaveBeenCalled();
    });

    it("nothing is erased when the delete itself fails (500)", async () => {
      auth.mockResolvedValue(SESSION);
      sql.mockImplementation(async (strings) => {
        if (strings.join(" ").includes("delete_my_account")) throw new Error("db down");
        return [];
      });
      expect((await DELETE(delReq())).status).toBe(500);
      expect(eraseAccountMedia).not.toHaveBeenCalled();
    });

    it("a storage failure never fails the deletion: the person still gets ok", async () => {
      auth.mockResolvedValue(SESSION);
      sql.mockImplementation(async (strings) => (strings.join(" ").includes("delete_my_account") ? [{ ok: true }] : []));
      eraseAccountMedia.mockRejectedValueOnce(new Error("storage exploded"));
      const res = await DELETE(delReq());
      expect(res.status).toBe(200);
      expect((await res.json()).ok).toBe(true);
    });

    it("collection failed (null plan): the account is still deleted, nothing is erased", async () => {
      auth.mockResolvedValue(SESSION);
      collectAccountMedia.mockResolvedValueOnce(null);
      sql.mockImplementation(async (strings) => (strings.join(" ").includes("delete_my_account") ? [{ ok: true }] : []));
      expect((await DELETE(delReq())).status).toBe(200);
      expect(eraseAccountMedia).not.toHaveBeenCalled();
    });
  });
});
