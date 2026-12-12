import { describe, it, expect, vi, beforeEach } from "vitest";

// GET /api/vet-record/summary — section counts for the Vet Record hub.
//
// Under test: the "Vaccination History" count now reads pet_vaccinations (the
// vaccination SSOT, migration 0018), NOT the old health_medical_care_logs
// care_type='vaccine' DISTINCT-item query. Semantics intentionally change from
// "distinct vaccine routine items" to "vaccination events/records" (deleted_at IS
// NULL). `auth` + `sql` mocked at the module boundary.
//
// Call order: sql 1 = user_profiles lookup, sql 2 = pet-ownership check, then ONE
// statement returns all 11 counts as columns (allergies, conditions, medications,
// vaccines, upcoming_appointments, completed_appointments, surgeries, lab_results,
// documents, photo_checks, vet_notes).

import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 7, auth_user_id: 42 };

const getReq = (qs = "?petId=55") =>
  new Request(`http://localhost/api/vet-record/summary${qs}`, { method: "GET" });

const queryText = (call) => (call?.[0] ?? []).join(" ");

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/vet-record/summary — vaccines count from pet_vaccinations", () => {
  it("401 when unauthenticated", async () => {
    auth.mockResolvedValue(null);
    const res = await GET(getReq());
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("400 when petId missing", async () => {
    auth.mockResolvedValue(SESSION);
    const res = await GET(getReq(""));
    expect(res.status).toBe(400);
  });

  it("400 (not a DB error / 500) when petId is not an integer", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]); // user_profiles lookup
    const res = await GET(getReq("?petId=abc"));
    expect(res.status).toBe(400);
    // Only the profile lookup ran: the bad id never reached a pets/pet_* query.
    expect(sql.mock.calls.some((c) => /FROM pets/.test(queryText(c)))).toBe(false);
  });

  it("counts pet_vaccinations rows (deleted_at IS NULL), not vaccine logs", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW]) // user_profiles
      .mockResolvedValueOnce([{ id: 55 }]) // pet ownership
      // ONE statement returns every count (11 statements cost 2 cold round trips each, in series).
      .mockResolvedValueOnce([
        {
          allergies: 1,
          conditions: 2,
          medications: 3,
          vaccines: 4, // ← pet_vaccinations
          upcoming_appointments: 5,
          completed_appointments: 6,
          surgeries: 7,
          lab_results: 8,
          documents: 9,
          photo_checks: 10,
          vet_notes: 11,
        },
      ]);

    const res = await GET(getReq());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.vaccinesCount).toBe(4);

    // The vaccines query reads the SSOT table with a soft-delete filter — and does
    // NOT count vaccine medical-care logs the old way.
    const vaccQuery = sql.mock.calls.find((c) =>
      queryText(c).includes("FROM pet_vaccinations"),
    );
    expect(vaccQuery).toBeTruthy();
    expect(queryText(vaccQuery)).toContain("deleted_at IS NULL");
    const anyVaccineLogCount = sql.mock.calls.some((c) =>
      queryText(c).includes("care_type = 'vaccine'"),
    );
    expect(anyVaccineLogCount).toBe(false);

    // Medications: the active list the tab shows (pet_medications), not doses logged in the last 30 days.
    expect(body.medicationsCount).toBe(3);
    const medQuery = sql.mock.calls.find((c) => queryText(c).includes("FROM pet_medications"));
    expect(medQuery).toBeTruthy();
    expect(queryText(medQuery)).toContain("status = 'active'");
    // ...plus the meds set up as routines (not vaccines), which the Medications tab lists too.
    expect(queryText(medQuery)).toContain("routine_type = 'medical_care'");
    expect(queryText(medQuery)).toContain("<> 'vaccine'");
    expect(sql.mock.calls.some((c) => queryText(c).includes("care_type = 'medication'"))).toBe(false);
  });
});

describe("GET /api/vet-record/summary — appointments split on the viewer's local day", () => {
  it("never compares with CURRENT_DATE (UTC): today's appointment stays upcoming after 21:00 in Argentina", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW]) // user_profiles
      .mockResolvedValueOnce([{ id: 55 }]); // pet ownership
    sql.mockResolvedValue([{}]); // the counts row
    const res = await GET(getReq());
    expect(res.status).toBe(200);
    expect((await res.json()).upcomingAppointmentsCount).toBe(0);

    const apptQueries = sql.mock.calls.filter((c) => queryText(c).includes("FROM vet_appointments"));
    // Both appointment counts live in the one counts statement and share the viewer's local "today".
    expect(apptQueries).toHaveLength(1);
    expect(queryText(apptQueries[0]).match(/FROM vet_appointments/g)).toHaveLength(2);
    expect(queryText(apptQueries[0])).toContain("appointment_date >= (SELECT d FROM viewer_today)");
    expect(queryText(apptQueries[0])).toContain("appointment_date < (SELECT d FROM viewer_today)");
    for (const call of apptQueries) {
      const text = queryText(call);
      expect(text).not.toContain("CURRENT_DATE");
      expect(text).toContain("now() AT TIME ZONE COALESCE(");
      expect(text).toContain("SELECT timezone FROM user_profiles WHERE id =");
      // Bound to the caller's profile, falling back to the app's default zone.
      expect(call.slice(1)).toEqual(expect.arrayContaining([PROFILE_ROW.id, "America/Buenos_Aires"]));
    }
    sql.mockReset();
  });
});
