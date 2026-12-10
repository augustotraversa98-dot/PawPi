import { describe, it, expect, vi, beforeEach } from "vitest";

// PATCH / DELETE /api/health/medical-care-logs?id= — edit or delete a note on a dose (TestFlight build 43: notes could only
// pile up, "Mango has 2 notes, at 9:00 and 9:15"). Owner or family only; a caregiver appends (0139). A follow-up row is
// deleted; a dose row only loses its note (the dose and any vaccination written from it stay).
// sql calls: 1 = profile lookup, 2 = load the log, (gate mocked), 3 = the UPDATE / DELETE.

import { PATCH, DELETE } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn(), policyExists: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => {
  const fn = vi.fn();
  fn.json = vi.fn((value) => ({ __jsonb: value }));
  return { default: fn };
});

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 7 };
const FOLLOW_UP = { id: 901, pet_id: 55, owner_user_id: 7, status: "follow_up", reaction_or_issue: { followUp: true, reaction: "no" } };
const DOSE = { id: 900, pet_id: 55, owner_user_id: 7, status: "given", reaction_or_issue: { given: "yes", reaction: "no" } };

const req = (method, id, body) =>
  new Request(`http://localhost/api/health/medical-care-logs${id == null ? "" : `?id=${id}`}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const lastText = () => (sql.mock.calls[sql.mock.calls.length - 1]?.[0] ?? []).join(" ");
const lastValues = () => sql.mock.calls[sql.mock.calls.length - 1]?.slice(1) ?? [];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.mockResolvedValue(SESSION);
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 7, isOwner: true, role: "owner" });
});

describe("PATCH a dose note", () => {
  it("401 when signed out, nothing read", async () => {
    auth.mockResolvedValue(null);
    expect((await PATCH(req("PATCH", 901, { notes: "x" }))).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("400 without an id", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    expect((await PATCH(req("PATCH", null, { notes: "x" }))).status).toBe(400);
  });

  it("edits the text and reaction of a follow-up note, keeping what else it recorded", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([FOLLOW_UP]).mockResolvedValueOnce([{ ...FOLLOW_UP, notes: "Vomitó" }]);
    const res = await PATCH(req("PATCH", 901, { notes: "  Vomitó  ", reaction: "yes" }));
    expect(res.status).toBe(200);
    expect(lastText()).toContain("UPDATE health_medical_care_logs");
    expect(lastValues()).toContain("Vomitó");
    expect(lastValues()).toContainEqual({ __jsonb: { followUp: true, reaction: "yes" } });
    // owner/family gate, never the caregiver path
    expect(resolvePetLogOwner).toHaveBeenCalledWith(7, 55, { logTable: "health_medical_care_logs" });
  });

  it("a caregiver (or anyone without owner/family access) is refused before any write", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([FOLLOW_UP]);
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    expect((await PATCH(req("PATCH", 901, { notes: "x" }))).status).toBe(403);
    expect(sql).toHaveBeenCalledTimes(2);
  });

  it("emptying a follow-up note is refused (that is a delete)", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([FOLLOW_UP]);
    expect((await PATCH(req("PATCH", 901, { notes: "  ", reaction: "no" }))).status).toBe(400);
    expect(sql).toHaveBeenCalledTimes(2);
  });

  it("404 for a log that does not exist or belongs to another household", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([]);
    expect((await PATCH(req("PATCH", 999, { notes: "x" }))).status).toBe(404);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([{ ...FOLLOW_UP, owner_user_id: 8 }]);
    expect((await PATCH(req("PATCH", 901, { notes: "x" }))).status).toBe(404);
  });
});

describe("DELETE a dose note", () => {
  it("removes a follow-up note row", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([FOLLOW_UP]).mockResolvedValueOnce([{ id: 901 }]);
    const res = await DELETE(req("DELETE", 901));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, deleted: true });
    expect(lastText()).toContain("DELETE FROM health_medical_care_logs");
    expect(lastText()).toContain("status =");
  });

  it("on the dose itself, only clears the note: the dose is never deleted", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([DOSE]).mockResolvedValueOnce([{ id: 900 }]);
    const res = await DELETE(req("DELETE", 900));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, deleted: false });
    expect(lastText()).toContain("UPDATE health_medical_care_logs");
    expect(lastText()).not.toContain("DELETE");
    expect(lastValues()).toContainEqual({ __jsonb: { given: "yes" } });
  });

  it("a caregiver cannot delete", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([FOLLOW_UP]);
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    expect((await DELETE(req("DELETE", 901))).status).toBe(403);
    expect(sql).toHaveBeenCalledTimes(2);
  });
});

// Tats, Dec 2026: a dose logged wrong is corrected later from the clinical history (given / something off / skipped).
describe("PATCH a dose status", () => {
  it("changes only the status of a dose row", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([DOSE]).mockResolvedValueOnce([{ ...DOSE, status: "skipped" }]);
    const res = await PATCH(req("PATCH", 900, { status: "skipped" }));
    expect(res.status).toBe(200);
    expect(lastText()).toContain("UPDATE health_medical_care_logs");
    expect(lastText()).toContain("SET status =");
    expect(lastText()).not.toContain("notes");
    expect(lastValues()[0]).toBe("skipped");
  });

  it("refuses an unknown status, a note row and a vaccine, writing nothing", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([DOSE]);
    expect((await PATCH(req("PATCH", 900, { status: "follow_up" }))).status).toBe(400);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([FOLLOW_UP]);
    expect((await PATCH(req("PATCH", 901, { status: "given" }))).status).toBe(400);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([{ ...DOSE, care_type: "vaccine" }]);
    expect((await PATCH(req("PATCH", 900, { status: "skipped" }))).status).toBe(409);
    expect(sql.mock.calls.some((c) => (c[0] ?? []).join(" ").includes("UPDATE"))).toBe(false);
  });

  it("a caregiver is refused by the same gate as a note edit", async () => {
    resolvePetLogOwner.mockResolvedValue({ error: "Forbidden", status: 403 });
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([DOSE]);
    expect((await PATCH(req("PATCH", 900, { status: "given" }))).status).toBe(403);
  });
});
