import { describe, it, expect, vi, beforeEach } from "vitest";

// POST /api/admin/reports/[id]/action — admin act on a report (Guideline 1.2, T2).

import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
// The reporter/author notifications (0207) are unit-tested in utils/reportOutcome.test.js.
vi.mock("@/app/api/utils/reportOutcome", async (orig) => {
  const real = await orig();
  return {
    ...real,
    openReportIdsFor: vi.fn(async (id) => [id, 9]),
    reportTargetAuthor: vi.fn(async () => 82),
    notifyReportersOfOutcome: vi.fn(async () => 2),
  };
});
import { openReportIdsFor, reportTargetAuthor, notifyReportersOfOutcome } from "@/app/api/utils/reportOutcome";

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const post = (body) =>
  new Request("http://localhost/api/admin/reports/3/action", {
    method: "POST",
    body: JSON.stringify(body),
  });
const P = { params: { id: "3" } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
});

describe("POST /api/admin/reports/[id]/action", () => {
  it("anonymous → 401", async () => {
    auth.mockResolvedValue(undefined);
    expect((await POST(post({ action: "hide" }), P)).status).toBe(401);
  });

  it("a non-admin → 403", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    expect((await POST(post({ action: "hide" }), P)).status).toBe(403);
  });

  it("an invalid action → 400", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    expect((await POST(post({ action: "nuke" }), P)).status).toBe(400);
  });

  it("admin 'hide' → 200 (calls the DEFINER action helper)", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    sql.mockResolvedValueOnce([]); // app_admin_action_report
    const res = await POST(post({ action: "hide" }), P);
    expect(res.status).toBe(200);
    expect((await res.json()).actioned).toBe(true);
    expect(sql.mock.calls[1][0].join(" ")).toContain("app_admin_action_report");
  });

  it("admin 'remove' with ban → 200 (ban flag threaded)", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    sql.mockResolvedValueOnce([]);
    const res = await POST(post({ action: "remove", ban: true }), P);
    expect(res.status).toBe(200);
    expect((await res.json()).ban).toBe(true);
  });

  it("a missing report → 404", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    sql.mockRejectedValueOnce(new Error("report not found"));
    expect((await POST(post({ action: "dismiss" }), P)).status).toBe(404);
  });

  it("a removal with a preset + note tells every reporter and the author (never who decided)", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    sql.mockResolvedValueOnce([]);
    const res = await POST(post({ action: "remove", preset: "removed_not_a_pet", note: "  Thanks!  " }), P);
    expect(res.status).toBe(200);
    expect((await res.json()).notified).toBe(2);
    expect(openReportIdsFor).toHaveBeenCalledWith(3);
    expect(reportTargetAuthor).toHaveBeenCalledWith(3);
    expect(notifyReportersOfOutcome).toHaveBeenCalledWith({
      reportIds: [3, 9],
      preset: "removed_not_a_pet",
      note: "Thanks!",
      authorId: 82,
      banned: false,
    });
  });

  it("a dismissal never looks up or notifies the author, and drops a removal preset", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    sql.mockResolvedValueOnce([]);
    await POST(post({ action: "dismiss", preset: "removed_spam" }), P);
    expect(reportTargetAuthor).not.toHaveBeenCalled();
    expect(notifyReportersOfOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ preset: null, authorId: null }),
    );
  });
});
