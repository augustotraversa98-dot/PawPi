import { describe, it, expect, vi, beforeEach } from "vitest";

// /api/clinic-link-requests — the family's side of "a clinic asks to link a pet" (migration 0222).
// auth() and `sql` are mocked; resolveUserId runs for real against the mock.
// sql order per request: 1) profile, then the route's own call.
import { GET, POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 20, auth_user_id: 42 };
const PENDING = [
  {
    request_id: 7,
    clinic_name: "Huellas",
    patient_name: "Coco",
    species: "dog",
    same_name: [{ pet_id: 9000, name: "Coco" }],
    pets: [{ pet_id: 9000, name: "Coco" }],
  },
];

const text = (i) => (sql.mock.calls[i]?.[0] ?? []).join(" ");
const values = (i) => sql.mock.calls[i]?.slice(1) ?? [];
const arrange = (...rest) => {
  auth.mockResolvedValue(SESSION);
  sql.mockResolvedValueOnce([PROFILE_ROW]);
  for (const r of rest) {
    if (r instanceof Error) sql.mockRejectedValueOnce(r);
    else sql.mockResolvedValueOnce(r);
  }
};
const req = (method, body) =>
  new Request("http://localhost/api/clinic-link-requests", {
    method,
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("what the bell opens on", () => {
  it("lists the pending requests, and never caches them", async () => {
    arrange([{ requests: PENDING }]);
    const response = await GET(req("GET"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ requests: PENDING });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(text(1)).toContain("app_clinic_link_pending");
  });

  it("401s a caller with no session, and never reaches the database", async () => {
    auth.mockResolvedValue(null);
    expect((await GET(req("GET"))).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("shows nothing rather than failing on a database without 0222", async () => {
    arrange(new Error('relation "clinic_link_requests" does not exist'));
    const response = await GET(req("GET"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ requests: [] });
  });
});

describe("answering one", () => {
  it("accepts, naming the pet it is", async () => {
    arrange([{ decided: { result: "accepted", pet_id: 9000, provider_id: 2 } }]);
    const response = await POST(req("POST", { request_id: 7, pet_id: 9000, accept: true }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accepted: true, pet_id: 9000, provider_id: 2 });
    expect(text(1)).toContain("app_clinic_link_decide");
    expect(values(1)).toEqual([7, 9000, true]);
  });

  it("declines without a pet", async () => {
    arrange([{ decided: { result: "declined" } }]);
    const response = await POST(req("POST", { request_id: 7, accept: false }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accepted: false });
    expect(values(1)).toEqual([7, null, false]);
  });

  it("will not accept without saying which pet it is", async () => {
    arrange();
    const response = await POST(req("POST", { request_id: 7, accept: true }));
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("clinic_link_pet_required");
    expect(sql).toHaveBeenCalledTimes(1); // the profile lookup only
  });

  it("hides somebody else's request behind a 404, the same as one that does not exist", async () => {
    arrange([{ decided: { result: "forbidden" } }]);
    expect((await POST(req("POST", { request_id: 7, pet_id: 9000, accept: true }))).status).toBe(404);
    arrange();
    expect((await POST(req("POST", { request_id: 0, accept: false }))).status).toBe(404);
  });

  it("says in its own words why a pet cannot take that history", async () => {
    for (const [result, status] of [
      ["pet_taken", 409],
      ["species_differs", 409],
      ["not_your_pet", 403],
      ["already_linked", 409],
      ["cancelled", 410],
      ["accepted", 409],
    ]) {
      vi.clearAllMocks();
      arrange([{ decided: { result } }]);
      const response = await POST(req("POST", { request_id: 7, pet_id: 9000, accept: true }));
      expect(response.status, result).toBe(status);
      expect((await response.json()).code).toBe(`clinic_link_${result}`);
    }
  });

  it("401s a caller with no session", async () => {
    auth.mockResolvedValue(null);
    expect((await POST(req("POST", { request_id: 7, accept: false }))).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });
});
