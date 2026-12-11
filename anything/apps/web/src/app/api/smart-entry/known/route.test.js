// @vitest-environment node
// GET /api/smart-entry/known: the switch first, then sign-in and the same pet gate as /parse (owner or family); reads only.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn() }));
vi.mock("@/app/api/utils/requestContext", () => ({ withRequestContext: (fn) => fn, withSavepoint: (fn) => fn() }));

const get = (q = "petId=3&today=2026-12-11") => new Request(`http://localhost/api/smart-entry/known?${q}`);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.mockResolvedValue({ user: { id: 11 } });
  resolveUserId.mockResolvedValue(7);
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 9, isOwner: false, role: "family" });
  sql.mockResolvedValue([]);
});

describe("GET /api/smart-entry/known", () => {
  it("off: 404 before anything else", async () => {
    vi.stubEnv("SMART_ENTRY_ENABLED", "");
    const res = await GET(get());
    expect(res.status).toBe(404);
    expect(auth).not.toHaveBeenCalled();
  });

  it("signed out: 401", async () => {
    auth.mockResolvedValue(null);
    expect((await GET(get())).status).toBe(401);
  });

  it("a pet the caller may not log for: the gate's answer, and no record is read", async () => {
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    expect((await GET(get())).status).toBe(403);
    expect(sql).not.toHaveBeenCalled();
  });

  it("a family member: the household's records, read on the owner's anchor", async () => {
    sql.mockImplementation(async (strings) => {
      const text = strings.join("?");
      if (text.includes("FROM pet_vaccinations")) return [{ name: "Antirrábica", date_given: "2026-03-01", expires_on: "2027-03-01" }];
      if (text.includes("FROM routines")) return [{ routine_type: "walk" }];
      return [];
    });
    const res = await GET(get());
    expect(res.status).toBe(200);
    const { topics } = await res.json();
    expect(resolvePetLogOwner).toHaveBeenCalledWith(7, "3");
    expect(topics.rabies).toMatchObject({ known: true, due: "2027-03-01" });
    expect(topics.walks).toEqual({ known: true, count: 1 });
    expect(topics.deworming).toEqual({ known: false });
    const vaccineCall = sql.mock.calls.find(([s]) => s.join("?").includes("FROM pet_vaccinations"));
    expect(vaccineCall.slice(1)).toEqual([3, 9]);
  });

  it("a table missing on an older database reads as nothing on file", async () => {
    sql.mockImplementation(async (strings) => {
      if (strings.join("?").includes("FROM pet_preventive_treatments")) throw Object.assign(new Error("nope"), { code: "42P01" });
      return [];
    });
    const res = await GET(get());
    expect(res.status).toBe(200);
    expect((await res.json()).topics.flea_tick).toEqual({ known: false });
  });
});
