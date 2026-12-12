import { describe, it, expect, vi, beforeEach } from "vitest";

// POST /api/posts/[id]/paw — paw a post + notify the post owner (ticket 2.26).
// Session + DB mocked at the module boundary; each await sql`...` consumes one
// mockResolvedValueOnce in order.

import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 7 };
const pawReq = () =>
  new Request("http://localhost/api/posts/5/paw", { method: "POST" });
// The single post lookup row: owner, blocked flag, already-pawed flag.
const postRow = (owner, extra = {}) => ({ id: 5, user_id: owner, blocked: false, already_pawed: false, ...extra });
const sqlTexts = () => sql.mock.calls.map((c) => (c?.[0] ?? []).join(" "));
const notifyCall = () =>
  sql.mock.calls.find((c) => (c?.[0] ?? []).join(" ").includes("app_notify"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/posts/[id]/paw", () => {
  it("401 when anonymous, never touches the DB", async () => {
    auth.mockResolvedValue(undefined);
    const res = await POST(pawReq(), { params: { id: "5" } });
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("404 when the post does not exist", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([]); // post missing
    const res = await POST(pawReq(), { params: { id: "5" } });
    expect(res.status).toBe(404);
  });

  it("already pawed → 200 and does NOT notify", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([postRow(9, { already_pawed: true })]); // existing paw → early return
    const res = await POST(pawReq(), { params: { id: "5" } });
    expect(res.status).toBe(200);
    expect(notifyCall()).toBeFalsy();
  });

  it("new paw → notifies the post owner (not the actor)", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW]) // profile (7)
      .mockResolvedValueOnce([postRow(9)]) // post owned by 9, not pawed yet
      .mockResolvedValueOnce([{ id: 1 }]) // INSERT ... RETURNING id (a row WAS created)
      .mockResolvedValueOnce([{ count: 1 }]) // paw count
      .mockResolvedValueOnce([{ app_notify: 1 }]); // notify
    const res = await POST(pawReq(), { params: { id: "5" } });
    expect(res.status).toBe(200);
    const call = notifyCall();
    expect(call).toBeTruthy();
    const values = call.slice(1);
    expect(values).toContain(9); // recipient = post owner
    expect(values).toContain(7); // actor = caller
    expect(values).toContain("paw");
    // AUDIT A-26: the INSERT is idempotent (ON CONFLICT DO NOTHING) so a
    // concurrent double-tap can't 500 on the (post_id,user_id) unique.
    const insertText = sql.mock.calls
      .map((c) => (c?.[0] ?? []).join(" "))
      .find((t) => t.includes("INSERT INTO post_paws"));
    expect(insertText).toContain("ON CONFLICT");
  });

  it("self-paw (owner is the actor) → no notification", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW]) // profile (7)
      .mockResolvedValueOnce([postRow(7)]) // post owned by the actor
      .mockResolvedValueOnce([{ id: 1 }]) // INSERT ... RETURNING id
      .mockResolvedValueOnce([{ count: 1 }]); // paw count (no notify call follows)
    const res = await POST(pawReq(), { params: { id: "5" } });
    expect(res.status).toBe(200);
    expect(notifyCall()).toBeFalsy();
  });

  // Flow audit F2-08: two concurrent taps both pass the existence check; the loser's INSERT is a
  // no-op (ON CONFLICT DO NOTHING, no row returned) and must NOT notify a second time.
  it("concurrent duplicate tap (INSERT returned no row) → 200 but does NOT notify", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([postRow(9)]) // existence check raced
      .mockResolvedValueOnce([]) // INSERT ... RETURNING → nothing (the other tap won)
      .mockResolvedValueOnce([{ count: 1 }]);
    const res = await POST(pawReq(), { params: { id: "5" } });
    expect(res.status).toBe(200);
    expect(notifyCall()).toBeFalsy();
  });

  // Flow audit F2-05: blocks are enforced on the API, not just in the UI.
  it("blocked pair (either direction) → 403, no paw row, no notification", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([postRow(9, { blocked: true })]);
    const res = await POST(pawReq(), { params: { id: "5" } });
    expect(res.status).toBe(403);
    expect(sqlTexts().some((t) => t.includes("INSERT INTO post_paws"))).toBe(false);
    expect(notifyCall()).toBeFalsy();
  });

  // Health sweep 2026-12-12: the post, the block check and the already-pawed check are ONE round trip
  // (they were three sequential cross-region queries on every paw tap).
  it("checks the post, the block (never for yourself) and an existing paw in a single query", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([postRow(9, { already_pawed: true })]);
    await POST(pawReq(), { params: { id: "5" } });
    expect(sql).toHaveBeenCalledTimes(2); // profile + the combined lookup, nothing else
    const text = sqlTexts()[1];
    expect(text).toContain("app_user_is_blocked");
    expect(text).toContain("p.user_id <>");
    expect(text).toContain("FROM post_paws");
  });

  it("the post lookup excludes hidden posts (posts are hard-deleted, there is no deleted_at)", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([]);
    await POST(pawReq(), { params: { id: "5" } });
    const text = (sql.mock.calls[1]?.[0] ?? []).join(" ");
    expect(text).toContain("hidden_at IS NULL");
    expect(text).not.toContain("deleted_at");
  });
});
