import { describe, it, expect, vi, beforeEach } from "vitest";

// /api/providers/[id]/calendar-entries (+ /[entryId]) — what the business adds to its calendar by hand
// (0174). auth() and `sql` are mocked; resolveUserId + requireProviderRole run for real against the mock.
// sql order per request: 1) profile, 2) membership, then the route's own queries.
import { GET, POST } from "./route";
import { PATCH, DELETE } from "./[entryId]/route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { sendEmail } from "@/app/api/utils/email";
import { bookForPawpiClient } from "@/app/api/utils/calendarEntriesServer";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/email", () => ({
  sendEmail: vi.fn(async () => ({ sent: true, id: "m1" })),
  redactEmail: (a) => a,
}));

// The PawPi-account match (0175) is unit-tested in utils/calendarEntriesServer.test.js; here it
// answers "no match" unless a test says otherwise, so the plain-entry paths keep their sql order.
vi.mock("@/app/api/utils/calendarEntriesServer", async (importOriginal) => ({
  ...(await importOriginal()),
  bookForPawpiClient: vi.fn(async () => null),
}));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 7, auth_user_id: 42 };
const MEMBER = { id: 1, role: "staff", status: "active" };
const PARAMS = { params: { id: "100" } };
const ENTRY_PARAMS = { params: { id: "100", entryId: "5" } };
const text = (i) => (sql.mock.calls[i]?.[0] ?? []).join(" ");
const values = (i) => sql.mock.calls[i]?.slice(1) ?? [];
const missingTable = Object.assign(new Error('relation "provider_calendar_entries" does not exist'), { code: "42P01" });

const arrange = (...rest) => {
  auth.mockResolvedValue(SESSION);
  sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([MEMBER]);
  for (const r of rest) {
    if (r instanceof Error) sql.mockRejectedValueOnce(r);
    else sql.mockResolvedValueOnce(r);
  }
};
const req = (method, body, url = "http://localhost/api/providers/100/calendar-entries") =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

const ROW = {
  id: 5,
  provider_id: 100,
  kind: "appointment",
  starts_at: new Date("2026-06-16T13:00:00.000Z"),
  ends_at: new Date("2026-06-16T13:30:00.000Z"),
  client_name: "Ana",
  client_email: "ana@example.com",
  pet_name: "Toby",
  service_id: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  bookForPawpiClient.mockResolvedValue(null);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET calendar-entries", () => {
  it("401 without a session", async () => {
    auth.mockResolvedValue(null);
    const res = await GET(req("GET", null, "http://localhost/x?from=a&to=b"), PARAMS);
    expect(res.status).toBe(401);
  });

  it("non-staff → 403", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([]);
    const res = await GET(req("GET", null, "http://localhost/x?from=2026-06-15&to=2026-06-22"), PARAMS);
    expect(res.status).toBe(403);
  });

  it("lists the provider's entries in the window, scoped by provider", async () => {
    arrange([ROW]);
    const res = await GET(
      req("GET", null, "http://localhost/x?from=2026-06-15T03:00:00.000Z&to=2026-06-22T03:00:00.000Z"),
      PARAMS,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.available).toBe(true);
    expect(body.entries).toHaveLength(1);
    expect(text(2)).toContain("FROM provider_calendar_entries");
    expect(text(2)).toContain("deleted_at IS NULL");
    expect(values(2)).toEqual(["100", "2026-06-15T03:00:00.000Z", "2026-06-22T03:00:00.000Z"]);
  });

  it("before 0174: an empty list with available:false, not a 500", async () => {
    arrange(missingTable);
    const res = await GET(req("GET", null, "http://localhost/x?from=2026-06-15&to=2026-06-22"), PARAMS);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ entries: [], available: false });
  });

  it("400 without a range", async () => {
    arrange();
    const res = await GET(req("GET", null, "http://localhost/x"), PARAMS);
    expect(res.status).toBe(400);
  });

  it("?view=clients merges past hand-added clients and PawPi clients (no PawPi email)", async () => {
    arrange(
      [{ client_name: "Ana", client_email: "ana@example.com", client_phone: null, pet_name: "Toby", pet_species: "dog" }],
      [
        { client_name: "Ana", pet_name: "Toby", pet_species: "dog" },
        { client_name: "Jane Doe", pet_name: "Rex", pet_species: "Dog" },
      ],
    );
    const res = await GET(req("GET", null, "http://localhost/x?view=clients&q=a%25"), PARAMS);
    const { clients } = await res.json();
    expect(clients).toEqual([
      { client_name: "Ana", client_email: "ana@example.com", client_phone: null, pet_name: "Toby", pet_species: "dog", source: "manual" },
      { client_name: "Jane Doe", client_email: null, client_phone: null, pet_name: "Rex", pet_species: "Dog", source: "pawpi" },
    ]);
    // LIKE wildcards in the search are escaped; both reads are scoped to this provider.
    expect(values(2)).toContain("%a\\%%");
    expect(values(2)[0]).toBe("100");
    expect(values(3)[0]).toBe("100");
  });
});

describe("POST calendar-entries", () => {
  const body = {
    kind: "appointment",
    starts_at: "2026-06-16T13:00:00.000Z",
    ends_at: "2026-06-16T13:30:00.000Z",
    client_name: "Ana",
    client_email: "ana@example.com",
    pet_name: "Toby",
  };

  it("adds an appointment for this provider, by this user", async () => {
    arrange([ROW]);
    const res = await POST(req("POST", body), PARAMS);
    expect(res.status).toBe(201);
    expect(text(2)).toContain("INSERT INTO provider_calendar_entries");
    const v = values(2);
    expect(v[0]).toBe("100");
    expect(v[1]).toBe("appointment");
    expect(v[v.length - 1]).toBe(7); // created_by = the caller's profile id
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("a PawPi client's appointment becomes a booking in their app; no entry is inserted", async () => {
    bookForPawpiClient.mockResolvedValueOnce({ id: 900, pet_id: 3, owner_user_id: 55 });
    arrange([{ name: "Northside Vet", time_zone: "America/Argentina/Buenos_Aires" }]);
    const res = await POST(req("POST", { ...body, notify_client: true, lang: "en" }), PARAMS);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.linked).toBe(true);
    expect(json.booking.id).toBe(900);
    expect(bookForPawpiClient).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: "100", userId: 7, entry: expect.objectContaining({ client_email: "ana@example.com", pet_name: "Toby" }) }),
    );
    const allSql = sql.mock.calls.map((c) => c[0].join(" ")).join("\n");
    expect(allSql).not.toContain("INSERT INTO provider_calendar_entries");
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it("notify_client:true emails the client, in the business's zone", async () => {
    arrange([ROW], [{ name: "Northside Vet", time_zone: "America/Argentina/Buenos_Aires" }]);
    const res = await POST(req("POST", { ...body, notify_client: true, lang: "es" }), PARAMS);
    const json = await res.json();
    expect(json.emailed).toEqual({ sent: true, id: "m1" });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "ana@example.com", subject: "Tu turno en Northside Vet" }),
    );
    expect(sendEmail.mock.calls[0][0].text).toContain("10:00–10:30");
  });

  it("400 with a stable code for a bad body; no insert", async () => {
    arrange();
    const res = await POST(req("POST", { ...body, client_name: "", pet_name: "" }), PARAMS);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("client_required");
    expect(sql).toHaveBeenCalledTimes(2);
  });

  it("refuses another business's service id", async () => {
    arrange([]);
    const res = await POST(req("POST", { ...body, service_id: 99 }), PARAMS);
    expect(res.status).toBe(400);
    expect(values(2)).toEqual([99, "100"]);
  });

  it("before 0174: 503 calendar_entries_unavailable", async () => {
    arrange(missingTable);
    const res = await POST(req("POST", body), PARAMS);
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("calendar_entries_unavailable");
  });
});

describe("PATCH / DELETE calendar-entries/[entryId]", () => {
  it("another provider's entry id → 404", async () => {
    arrange([]);
    const res = await PATCH(req("PATCH", { starts_at: "2026-06-16T14:00:00.000Z", ends_at: "2026-06-16T14:30:00.000Z" }), ENTRY_PARAMS);
    expect(res.status).toBe(404);
    expect(values(2)).toEqual(["5", "100"]);
  });

  it("moves it, and emails the client the new time only when asked", async () => {
    const moved = { ...ROW, starts_at: new Date("2026-06-16T14:00:00.000Z"), ends_at: new Date("2026-06-16T14:30:00.000Z") };
    arrange([ROW], [moved], [{ name: "Northside Vet", time_zone: "America/Argentina/Buenos_Aires" }]);
    const res = await PATCH(
      req("PATCH", { starts_at: "2026-06-16T14:00:00.000Z", ends_at: "2026-06-16T14:30:00.000Z", notify_client: true, lang: "en" }),
      ENTRY_PARAMS,
    );
    expect(res.status).toBe(200);
    expect(text(3)).toContain("UPDATE provider_calendar_entries");
    expect(values(3).slice(0, 2)).toEqual(["2026-06-16T14:00:00.000Z", "2026-06-16T14:30:00.000Z"]);
    expect(sendEmail.mock.calls[0][0].subject).toBe("Your appointment at Northside Vet was moved");
    expect(sendEmail.mock.calls[0][0].text).toContain("11:00–11:30");
  });

  it("an edit that does not move it sends no email", async () => {
    arrange([ROW], [{ ...ROW, notes: "x" }]);
    await PATCH(req("PATCH", { notes: "x", notify_client: true }), ENTRY_PARAMS);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("adding an email on an edit sends the full details (no move needed)", async () => {
    const before = { ...ROW, client_email: null };
    arrange([before], [ROW], [{ name: "Northside Vet", time_zone: "America/Argentina/Buenos_Aires" }]);
    const res = await PATCH(
      req("PATCH", { client_email: "ana@example.com", notify_client: true, lang: "en" }),
      ENTRY_PARAMS,
    );
    const json = await res.json();
    expect(json.emailed).toEqual({ sent: true, id: "m1" });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "ana@example.com", subject: "Your appointment at Northside Vet" }),
    );
  });

  it("an email added on an edit that matches a PawPi pet moves it into their app and retires the entry", async () => {
    bookForPawpiClient.mockResolvedValueOnce({ id: 901, pet_id: 3, owner_user_id: 55 });
    arrange([{ ...ROW, client_email: null }], [ROW], []);
    const res = await PATCH(req("PATCH", { client_email: "ana@example.com" }), ENTRY_PARAMS);
    const json = await res.json();
    expect(json.linked).toBe(true);
    expect(text(4)).toContain("SET deleted_at = NOW()");
    expect(values(4)).toEqual(["5", "100"]);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("adding an email without notify_client sends nothing", async () => {
    arrange([{ ...ROW, client_email: null }], [ROW]);
    await PATCH(req("PATCH", { client_email: "ana@example.com" }), ENTRY_PARAMS);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("DELETE soft-deletes, scoped by both ids", async () => {
    arrange([{ id: 5 }]);
    const res = await DELETE(req("DELETE"), ENTRY_PARAMS);
    expect(res.status).toBe(200);
    expect(text(2)).toContain("SET deleted_at = NOW()");
    expect(values(2)).toEqual(["5", "100"]);
  });
});
