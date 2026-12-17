import { describe, it, expect, vi, beforeEach } from "vitest";

// One parked proposal (0220): reading it and taking it out of the inbox. Both are scoped to the caller's own row,
// and neither writes a medical record — the review sheet does that through the existing VR-B add routes.

import { GET, PATCH } from "./route";
import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const url = "http://localhost/api/vet-record/imports/11";
const patch = (body) => new Request(url, { method: "PATCH", body: JSON.stringify(body) });
const params = { params: { importId: "11" } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
  auth.mockResolvedValue({ user: { id: "a" } });
  sql.mockResolvedValue([{ id: 11, pet_id: 3, status: "review", proposal: { records: {} } }]);
});

describe("GET /api/vet-record/imports/[importId]", () => {
  it("401 unauthenticated", async () => {
    auth.mockResolvedValue(undefined);
    expect((await GET(new Request(url), params)).status).toBe(401);
  });

  it("reads the caller's own row only", async () => {
    const res = await GET(new Request(url), params);
    expect(res.status).toBe(200);
    const statement = sql.mock.calls[0][0].join(" ");
    expect(statement).toContain("i.owner_user_id =");
    expect(sql.mock.calls[0].slice(1)).toContain(7);
  });

  it("404 when the row is not this caller's", async () => {
    sql.mockResolvedValue([]);
    expect((await GET(new Request(url), params)).status).toBe(404);
  });
});

describe("PATCH /api/vet-record/imports/[importId]", () => {
  it("401 unauthenticated", async () => {
    auth.mockResolvedValue(undefined);
    expect((await PATCH(patch({ status: "applied" }), params)).status).toBe(401);
  });

  it("400 for any status but applied or dismissed", async () => {
    for (const status of ["review", "deleted", "", undefined]) {
      const res = await PATCH(patch({ status }), params);
      expect(res.status).toBe(400);
    }
    expect(sql).not.toHaveBeenCalled();
  });

  it("takes an applied row out of the inbox without writing a record", async () => {
    sql.mockResolvedValue([{ id: 11, pet_id: 3, status: "applied", reviewed_at: "2026-12-17T00:00:00.000Z" }]);
    const res = await PATCH(patch({ status: "applied" }), params);
    expect(res.status).toBe(200);
    expect((await res.json()).import.status).toBe("applied");
    const statement = sql.mock.calls[0][0].join(" ");
    expect(statement).toContain("UPDATE pet_record_imports");
    expect(statement).toContain("owner_user_id =");
    // Only a row that is still waiting can be answered, so a second tap cannot re-date the review.
    expect(statement).toContain("status = 'review'");
  });

  it("404 when there is nothing of this caller's still waiting", async () => {
    sql.mockResolvedValue([]);
    expect((await PATCH(patch({ status: "dismissed" }), params)).status).toBe(404);
  });
});
