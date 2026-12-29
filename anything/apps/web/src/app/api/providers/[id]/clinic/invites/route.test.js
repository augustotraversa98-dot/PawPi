import { describe, it, expect, vi, beforeEach } from "vitest";

// GET /api/providers/[id]/clinic/invites — the clinic's Clients screen list.
//
// auth() and `sql` are mocked; resolveUserId + requireProviderRole run for real against the
// mock. sql order per request: 1) profile, 2) membership, then the route's own two independent
// reads (clients + the incomplete/clinic_name summary), issued together via Promise.all (perf:
// saves one DB round trip off this route's p95 — same pattern as /api/posts, /api/me/bookings
// and /api/feed/suggestions). getActiveTx/runWithTx mock no active transaction, so withSavepoint
// runs its callback directly, same as the real code path outside a request transaction.

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({
  default: Object.assign(vi.fn(), { begin: undefined }),
  getActiveTx: () => null,
  runWithTx: (_tx, fn) => fn(),
}));

import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 7, auth_user_id: 42 };
const STAFF = { id: 1, role: "staff", status: "active" };
const PARAMS = { params: { id: "100" } };

const CLIENT_ROW = {
  id: 1,
  name: "Florencia Gómez",
  email: "flor@example.com",
  phone: null,
  doc_number: "30111222",
  total: 1,
  incomplete: true,
  pets: [{ id: 5, name: "Mango", linked: true, deceased: false }],
  state: "joined",
  sent_at: null,
  expires_at: null,
  next_visit: null,
  next_due: null,
  check_pets: false,
};
const SUMMARY_ROW = { incomplete: 3, clinic_name: "Vet Feliz" };

const arrange = (member, ...rest) => {
  auth.mockResolvedValue(SESSION);
  sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([member]);
  for (const r of rest) {
    if (r instanceof Error) sql.mockRejectedValueOnce(r);
    else sql.mockResolvedValueOnce(r);
  }
};

const req = (url = "http://localhost/api/providers/100/clinic/invites") => new Request(url);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/providers/[id]/clinic/invites", () => {
  it("401s a caller with no session, no query", async () => {
    auth.mockResolvedValue(null);
    const res = await GET(req(), PARAMS);
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("runs both independent reads and merges the client list with the clinic summary", async () => {
    arrange(STAFF, [CLIENT_ROW], [SUMMARY_ROW]);

    const res = await GET(req(), PARAMS);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.clients).toHaveLength(1);
    expect(body.clients[0].name).toBe("Florencia Gómez");
    // The `total` window column is stripped from each row but surfaced at the top level.
    expect(body.clients[0]).not.toHaveProperty("total");
    expect(body.total).toBe(1);
    // The second, independent query's columns reach the response untouched.
    expect(body.incomplete).toBe(3);
    expect(body.clinic_name).toBe("Vet Feliz");
    // Both reads were issued: profile, membership, clients, summary.
    expect(sql.mock.calls.length).toBe(4);
  });

  it("still maps each result to its own field when the summary settles before the clients query", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([STAFF]);
    // The summary promise resolves on the next microtask tick, after the clients query's own
    // promise is already pending — Promise.all must still wait for both and keep each result
    // mapped to its own field regardless of resolution order.
    sql.mockImplementationOnce(() => Promise.resolve().then(() => [CLIENT_ROW]));
    sql.mockResolvedValueOnce([SUMMARY_ROW]);

    const res = await GET(req(), PARAMS);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.clients).toHaveLength(1);
    expect(body.incomplete).toBe(3);
    expect(body.clinic_name).toBe("Vet Feliz");
  });
});
