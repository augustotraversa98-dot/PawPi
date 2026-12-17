import { describe, it, expect, vi, beforeEach } from "vitest";

// /api/providers/[id]/clinic/* — the clinic file (migration 0210): the clients, patients and history a vet brings
// from their previous system, which belong to the BUSINESS and not to any PawPi account.
// auth() and `sql` are mocked; resolveUserId + requireProviderRole run for real against the mock.
// sql order per request: 1) profile, 2) membership, then the route's own queries.
import { GET as listClients, POST as addClient } from "./clients/route";
import { GET as getClient, PATCH as patchClient, DELETE as removeClient } from "./clients/[clientId]/route";
import { GET as listPatients, POST as addPatient } from "./patients/route";
import { GET as getPatient, PATCH as patchPatient, DELETE as removePatient } from "./patients/[patientId]/route";
import { POST as addHistory } from "./patients/[patientId]/history/route";
import { POST as askToLink, DELETE as cancelLink } from "./patients/[patientId]/link-request/route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 7, auth_user_id: 42 };
const MEMBER = { id: 1, role: "staff", status: "active" };
const PARAMS = { params: { id: "100" } };
const CLIENT_PARAMS = { params: { id: "100", clientId: "5" } };
const PATIENT_PARAMS = { params: { id: "100", patientId: "9" } };

const CLIENT_ROW = { id: 5, provider_id: 100, name: "María González", email: "maria@example.com" };
const PATIENT_ROW = { id: 9, provider_id: 100, client_id: 5, name: "Mango", pet_id: null, claimed_at: null };

const text = (i) => (sql.mock.calls[i]?.[0] ?? []).join(" ");
const values = (i) => sql.mock.calls[i]?.slice(1) ?? [];
const missingTable = Object.assign(new Error('relation "clinic_clients" does not exist'), { code: "42P01" });

const arrange = (...rest) => {
  auth.mockResolvedValue(SESSION);
  sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([MEMBER]);
  for (const r of rest) {
    if (r instanceof Error) sql.mockRejectedValueOnce(r);
    else sql.mockResolvedValueOnce(r);
  }
};
const req = (method, body, url = "http://localhost/api/providers/100/clinic/clients") =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("who may read the clinic file", () => {
  it("401s a caller with no session", async () => {
    auth.mockResolvedValue(null);
    expect((await listClients(req("GET"), PARAMS)).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("404s when the session has no profile row", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([]);
    expect((await listClients(req("GET"), PARAMS)).status).toBe(404);
  });

  it("403s someone who is not active staff of this provider", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([]);
    const response = await listClients(req("GET"), PARAMS);
    expect(response.status).toBe(403);
    // Nothing of the clinic file was read.
    expect(sql).toHaveBeenCalledTimes(2);
  });
});

describe("GET /clinic/clients", () => {
  it("lists this provider's live clients with how many patients each has", async () => {
    arrange([{ ...CLIENT_ROW, patient_count: "2" }]);
    const response = await listClients(req("GET"), PARAMS);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.clients).toHaveLength(1);
    expect(body.available).toBe(true);
    expect(text(2)).toContain("FROM clinic_clients");
    expect(text(2)).toContain("c.deleted_at IS NULL");
    expect(values(2)).toContain("100");
  });

  it("searches name, email, phone and document number, with the user's wildcards escaped", async () => {
    arrange([]);
    await listClients(req("GET", null, "http://localhost/api/providers/100/clinic/clients?q=50%25"), PARAMS);
    expect(text(2)).toContain("ILIKE");
    expect(text(2)).toContain("c.doc_number");
    expect(values(2)).toContain("%50\\%%");
  });

  it("caps the limit at 200 and falls back to 50", async () => {
    arrange([]);
    await listClients(req("GET", null, "http://localhost/api/providers/100/clinic/clients?limit=9999"), PARAMS);
    expect(values(2)).toContain(50);

    vi.clearAllMocks();
    arrange([]);
    await listClients(req("GET", null, "http://localhost/api/providers/100/clinic/clients?limit=200"), PARAMS);
    expect(values(2)).toContain(200);
  });

  it("answers 503, not 500, while 0210 is still unapplied", async () => {
    arrange(missingTable);
    const response = await listClients(req("GET"), PARAMS);
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("clinic_file_unavailable");
  });

  it("still 500s a real database failure", async () => {
    arrange(new Error("connection reset"));
    expect((await listClients(req("GET"), PARAMS)).status).toBe(500);
  });
});

describe("POST /clinic/clients", () => {
  it("adds a client, marked as entered by hand and by whom", async () => {
    arrange([CLIENT_ROW]);
    const response = await addClient(req("POST", { name: "María González", email: "Maria@Example.com" }), PARAMS);
    expect(response.status).toBe(201);
    expect((await response.json()).client).toMatchObject({ id: 5 });
    expect(text(2)).toContain("INSERT INTO clinic_clients");
    expect(values(2)).toContain("maria@example.com"); // normalised on the way in
    expect(values(2)).toContain(7); // created_by_user_id = the staff member's profile id
    expect(text(2)).toContain("'manual'");
  });

  it("refuses a client with no name", async () => {
    arrange();
    const response = await addClient(req("POST", { phone: "11 5555 5555" }), PARAMS);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("name_required");
    expect(sql).toHaveBeenCalledTimes(2); // nothing written
  });
});

describe("GET /clinic/clients/[clientId]", () => {
  it("returns the client with their patients", async () => {
    arrange([CLIENT_ROW], [PATIENT_ROW]);
    const response = await getClient(req("GET"), CLIENT_PARAMS);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.client.id).toBe(5);
    expect(body.patients).toHaveLength(1);
    // Both queries name the provider, so an id from another clinic cannot match.
    expect(values(2)).toEqual(expect.arrayContaining([5, "100"]));
    expect(values(3)).toEqual(expect.arrayContaining([5, "100"]));
  });

  it("404s an id that belongs to another clinic", async () => {
    arrange([]);
    const response = await getClient(req("GET"), CLIENT_PARAMS);
    expect(response.status).toBe(404);
    expect((await response.json()).code).toBe("client_not_found");
  });

  it("400s an id that is not a number", async () => {
    arrange();
    const response = await getClient(req("GET"), { params: { id: "100", clientId: "abc" } });
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("client_invalid");
  });
});

describe("PATCH and DELETE /clinic/clients/[clientId]", () => {
  // An edit reads the stored row first (query 2) and then writes it (query 3).
  it("saves an edit", async () => {
    const row = { ...CLIENT_ROW, phone: "11 4444 4444" };
    arrange([row], [row]);
    const response = await patchClient(req("PATCH", { name: "María González", phone: "11 4444 4444" }), CLIENT_PARAMS);
    expect(response.status).toBe(200);
    expect(text(3)).toContain("UPDATE clinic_clients");
    expect(values(3)).toContain("11 4444 4444");
  });

  it("keeps every field the edit did not mention", async () => {
    const row = { ...CLIENT_ROW, phone: "11 4444 4444", address: "Av. Siempre Viva 742", notes: "paga al mes" };
    arrange([row], [{ ...row, name: "María G." }]);
    const response = await patchClient(req("PATCH", { name: "María G." }), CLIENT_PARAMS);
    expect(response.status).toBe(200);
    expect(values(3)).toEqual(expect.arrayContaining(["María G.", "11 4444 4444", "Av. Siempre Viva 742", "paga al mes"]));
  });

  it("still clears a field that is sent as null", async () => {
    const row = { ...CLIENT_ROW, phone: "11 4444 4444" };
    arrange([row], [{ ...row, phone: null }]);
    expect((await patchClient(req("PATCH", { phone: null }), CLIENT_PARAMS)).status).toBe(200);
    expect(values(3)).not.toContain("11 4444 4444");
  });

  it("404s an edit of a client that is not this clinic's", async () => {
    arrange([]);
    expect((await patchClient(req("PATCH", { name: "X" }), CLIENT_PARAMS)).status).toBe(404);
    expect(text(3)).not.toContain("UPDATE");
  });

  it("removes a client softly, so their patients and history survive a mis-tap", async () => {
    arrange([{ id: 5 }]);
    const response = await removeClient(req("DELETE"), CLIENT_PARAMS);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deleted: true });
    expect(text(2)).toContain("deleted_at = now()");
    expect(text(2)).not.toContain("DELETE FROM");
  });

  it("404s a delete of something already gone", async () => {
    arrange([]);
    expect((await removeClient(req("DELETE"), CLIENT_PARAMS)).status).toBe(404);
  });
});

describe("GET /clinic/patients", () => {
  const url = (qs = "") => `http://localhost/api/providers/100/clinic/patients${qs}`;

  it("lists the clinic's patients with their client's contact details", async () => {
    arrange([PATIENT_ROW]);
    const response = await listPatients(req("GET", null, url()), PARAMS);
    expect(response.status).toBe(200);
    expect((await response.json()).patients).toHaveLength(1);
    expect(text(2)).toContain("FROM clinic_patients");
    expect(text(2)).toContain("client_email");
  });

  it("filters by client", async () => {
    arrange([PATIENT_ROW]);
    await listPatients(req("GET", null, url("?client_id=5")), PARAMS);
    expect(text(2)).toContain("p.client_id =");
    expect(values(2)).toContain(5);
  });

  it("answers 'who is due by this date', the question a clinic lives on", async () => {
    arrange([PATIENT_ROW]);
    await listPatients(req("GET", null, url("?due_before=2026-12-31")), PARAMS);
    expect(text(2)).toContain("clinic_treatments");
    expect(text(2)).toContain("next_due_on");
    expect(values(2)).toContain("2026-12-31");
  });

  it("ignores a due date that is not a date, instead of guessing", async () => {
    arrange([]);
    await listPatients(req("GET", null, url("?due_before=next%20week")), PARAMS);
    expect(text(2)).not.toContain("next_due_on");
  });

  it("searches the patient's name, its chip and its owner's name", async () => {
    arrange([]);
    await listPatients(req("GET", null, url("?q=mango")), PARAMS);
    expect(text(2)).toContain("p.microchip_id");
    expect(values(2)).toContain("%mango%");
  });

  it("answers 503 while 0210 is unapplied", async () => {
    arrange(Object.assign(new Error('relation "clinic_patients" does not exist'), { code: "42P01" }));
    expect((await listPatients(req("GET", null, url()), PARAMS)).status).toBe(503);
  });
});

describe("POST /clinic/patients", () => {
  it("adds a patient under one of this clinic's clients", async () => {
    arrange([{ id: 5 }], [PATIENT_ROW]);
    const response = await addPatient(
      req("POST", { name: "Mango", client_id: 5, species: "Perro", weight_kg: "28,4", neutered: "si" }),
      PARAMS,
    );
    expect(response.status).toBe(201);
    expect(text(2)).toContain("FROM clinic_clients"); // the client is checked first
    expect(text(3)).toContain("INSERT INTO clinic_patients");
    expect(values(3)).toContain(28.4);
    expect(values(3)).toContain(true);
  });

  it("refuses a client id from another clinic", async () => {
    arrange([]);
    const response = await addPatient(req("POST", { name: "Mango", client_id: 999 }), PARAMS);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("client_invalid");
    expect(sql).toHaveBeenCalledTimes(3); // the check ran, the insert did not
  });

  it("takes a patient with no client at all: an old export often has the animal and no owner", async () => {
    arrange([{ ...PATIENT_ROW, client_id: null }]);
    const response = await addPatient(req("POST", { name: "Mango" }), PARAMS);
    expect(response.status).toBe(201);
    expect(text(2)).toContain("INSERT INTO clinic_patients");
  });

  it("stores the species key beside the clinic's own word, and reports what it could not take", async () => {
    arrange([{ ...PATIENT_ROW, species: "Caniche toy", species_key: "dog" }]);
    const response = await addPatient(
      req("POST", { name: "Mango", species: "Caniche toy", species_key: "dog", weight_kg: "muy gordo" }),
      PARAMS,
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.issues).toContainEqual({ field: "weight_kg", code: "weight_unreadable", value: "muy gordo" });
    expect(text(2)).toContain("species_key");
    expect(values(2)).toContain("dog");
    expect(values(2)).toContain("Caniche toy");
  });

  it("refuses a patient with no name", async () => {
    arrange();
    expect((await addPatient(req("POST", { species: "Perro" }), PARAMS)).status).toBe(400);
  });
});

describe("GET /clinic/patients/[patientId]", () => {
  it("returns the patient with its whole history", async () => {
    arrange([PATIENT_ROW], [{ id: 1, visit_date: "2026-11-02" }], [{ id: 2, kind: "vaccine" }]);
    const response = await getPatient(req("GET"), PATIENT_PARAMS);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.patient.id).toBe(9);
    expect(body.visits).toHaveLength(1);
    expect(body.treatments).toHaveLength(1);
    expect(text(3)).toContain("clinic_visits");
    expect(text(4)).toContain("clinic_treatments");
  });

  it("404s a patient of another clinic", async () => {
    arrange([]);
    expect((await getPatient(req("GET"), PATIENT_PARAMS)).status).toBe(404);
  });

  it("says who it belongs to in PawPi, and whether the clinic already asked (0222)", async () => {
    arrange(
      [{ ...PATIENT_ROW, pet_id: 55 }],
      [],
      [],
      [],
      [],
      [{ pet_id: 55, name: "Mango", owner_name: "Ana Gómez" }],
      [{ id: 3, status: "pending" }],
    );
    const body = await (await getPatient(req("GET"), PATIENT_PARAMS)).json();
    expect(body.link.pet).toMatchObject({ pet_id: 55, name: "Mango", owner_name: "Ana Gómez" });
    expect(body.link.request).toMatchObject({ id: 3, status: "pending" });
  });

  it("is not stopped by a database that has not had 0222 applied yet", async () => {
    arrange([PATIENT_ROW], [], [], [], [], new Error('relation "clinic_link_requests" does not exist'));
    const response = await getPatient(req("GET"), PATIENT_PARAMS);
    expect(response.status).toBe(200);
    expect((await response.json()).link).toEqual({ pet: null, request: null });
  });
});

describe("asking the owner to link a patient (0222)", () => {
  const LINK_URL = "http://localhost/api/providers/100/clinic/patients/9/link-request";

  it("asks, and answers with the request", async () => {
    arrange([{ asked: { result: "asked", request_id: 4 } }]);
    const response = await askToLink(req("POST", null, LINK_URL), PATIENT_PARAMS);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ request: { id: 4, status: "pending" } });
    expect(text(2)).toContain("app_clinic_link_request");
    expect(values(2)).toEqual([100, 9]);
  });

  it("never says whether an email has an account, beyond its own refusal", async () => {
    arrange([{ asked: { result: "no_account" } }]);
    const response = await askToLink(req("POST", null, LINK_URL), PATIENT_PARAMS);
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.code).toBe("clinic_link_no_account");
    expect(JSON.stringify(body)).not.toMatch(/@/);
  });

  it("treats a second ask as the first one", async () => {
    arrange([{ asked: { result: "already_asked", request_id: 4 } }]);
    const response = await askToLink(req("POST", null, LINK_URL), PATIENT_PARAMS);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ request: { id: 4, status: "pending" } });
  });

  it("refuses a patient that is already linked, and one marked deceased", async () => {
    arrange([{ asked: { result: "already_linked" } }]);
    expect((await askToLink(req("POST", null, LINK_URL), PATIENT_PARAMS)).status).toBe(409);
    arrange([{ asked: { result: "deceased" } }]);
    expect((await askToLink(req("POST", null, LINK_URL), PATIENT_PARAMS)).status).toBe(409);
  });

  it("takes the question back, and says so when there was none", async () => {
    arrange([{ id: 4 }], [{ cancelled: { result: "cancelled" } }]);
    expect(await (await cancelLink(req("DELETE", null, LINK_URL), PATIENT_PARAMS)).json()).toMatchObject({ cancelled: true });
    arrange([]);
    expect(await (await cancelLink(req("DELETE", null, LINK_URL), PATIENT_PARAMS)).json()).toEqual({ cancelled: false });
  });

  it("401s a caller with no session, and never reaches the database", async () => {
    auth.mockResolvedValue(null);
    expect((await askToLink(req("POST", null, LINK_URL), PATIENT_PARAMS)).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });
});

describe("PATCH and DELETE /clinic/patients/[patientId]", () => {
  it("saves an edit without touching pet_id or claimed_at", async () => {
    arrange([PATIENT_ROW], [PATIENT_ROW]);
    const response = await patchPatient(
      req("PATCH", { name: "Mango", pet_id: 77, claimed_at: "2026-01-01" }),
      PATIENT_PARAMS,
    );
    expect(response.status).toBe(200);
    expect(text(3)).toContain("UPDATE clinic_patients");
    expect(text(3)).not.toContain("pet_id");
    expect(text(3)).not.toContain("claimed_at");
    expect(values(3)).not.toContain(77);
  });

  it("keeps the microchip and the breed when only the name is sent", async () => {
    const row = { ...PATIENT_ROW, breed: "Mestizo", microchip_id: "900111222333444" };
    arrange([row], [row]);
    expect((await patchPatient(req("PATCH", { name: "Mango" }), PATIENT_PARAMS)).status).toBe(200);
    expect(values(3)).toEqual(expect.arrayContaining(["Mestizo", "900111222333444"]));
  });

  it("removes a patient softly, so the history survives", async () => {
    arrange([{ id: 9 }]);
    expect((await removePatient(req("DELETE"), PATIENT_PARAMS)).status).toBe(200);
    expect(text(2)).toContain("deleted_at = now()");
  });
});

describe("POST /clinic/patients/[patientId]/history", () => {
  const url = "http://localhost/api/providers/100/clinic/patients/9/history";

  it("adds a consultation", async () => {
    arrange([{ id: 9 }], [{ id: 11, visit_date: "2026-11-02" }]);
    const response = await addHistory(
      req("POST", { entry: "visit", visit_date: "2026-11-02", diagnosis: "Gastritis" }, url),
      PATIENT_PARAMS,
    );
    expect(response.status).toBe(201);
    expect((await response.json()).visit.id).toBe(11);
    expect(text(3)).toContain("INSERT INTO clinic_visits");
    expect(values(3)).toContain("Gastritis");
  });

  it("stores the visit type and the systems the consultation was about", async () => {
    arrange([{ id: 9 }], [{ id: 11 }]);
    const response = await addHistory(
      req(
        "POST",
        { entry: "visit", visit_date: "2026-11-02", visit_type: "checkup", body_systems: ["kidney", "skin"] },
        url,
      ),
      PATIENT_PARAMS,
    );
    expect(response.status).toBe(201);
    expect(text(3)).toContain("visit_type");
    expect(text(3)).toContain("body_systems");
    expect(values(3)).toContain("checkup");
    expect(values(3)).toContainEqual(["kidney", "skin"]);
  });

  it("stores the vaccine key, so a required-dose check need not compare names", async () => {
    arrange([{ id: 9 }], [{ id: 12 }]);
    const response = await addHistory(
      req("POST", { entry: "treatment", kind: "vaccine", name: "Antirrábica", vaccine_key: "rabies" }, url),
      PATIENT_PARAMS,
    );
    expect(response.status).toBe(201);
    expect(text(3)).toContain("vaccine_key");
    expect(values(3)).toContain("rabies");
    expect(values(3)).toContain("Antirrábica"); // the vet's own word is kept beside it
  });

  it("adds a vaccine with its next due date", async () => {
    arrange([{ id: 9 }], [{ id: 12, kind: "vaccine" }]);
    const response = await addHistory(
      req("POST", { entry: "treatment", kind: "vaccine", name: "Quíntuple", given_on: "2026-03-10", next_due_on: "2027-03-10" }, url),
      PATIENT_PARAMS,
    );
    expect(response.status).toBe(201);
    expect(text(3)).toContain("INSERT INTO clinic_treatments");
    expect(values(3)).toContain("2027-03-10");
  });

  it("only hangs a treatment off a visit of the same patient", async () => {
    arrange([{ id: 9 }], []); // the visit check finds nothing
    const response = await addHistory(
      req("POST", { entry: "treatment", kind: "vaccine", name: "Quíntuple", visit_id: 999 }, url),
      PATIENT_PARAMS,
    );
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("visit_invalid");
    expect(text(3)).toContain("FROM clinic_visits");
    expect(sql).toHaveBeenCalledTimes(4); // checked, then stopped
  });

  it("404s a patient of another clinic before writing anything", async () => {
    arrange([]);
    const response = await addHistory(req("POST", { entry: "visit", visit_date: "2026-11-02" }, url), PATIENT_PARAMS);
    expect(response.status).toBe(404);
    expect((await response.json()).code).toBe("patient_not_found");
    expect(sql).toHaveBeenCalledTimes(3);
  });

  it("refuses a body that does not say which of the two it is", async () => {
    arrange();
    const response = await addHistory(req("POST", { visit_date: "2026-11-02" }, url), PATIENT_PARAMS);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("entry_invalid");
  });

  it("keeps the treatment's own kind apart from which kind of entry it is", async () => {
    arrange([{ id: 9 }]);
    const response = await addHistory(req("POST", { entry: "treatment", name: "Quíntuple" }, url), PATIENT_PARAMS);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("kind_invalid");
  });

  it("refuses a visit with no date, after the patient checks out", async () => {
    arrange([{ id: 9 }]);
    const response = await addHistory(req("POST", { entry: "visit", reason: "Control" }, url), PATIENT_PARAMS);
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("visit_date_required");
  });

  it("needs the entry to correct or remove, and says so when it is not there", async () => {
    const { PATCH, DELETE } = await import("./patients/[patientId]/history/route");
    for (const handler of [PATCH, DELETE]) {
      arrange();
      expect((await handler(req("PATCH", { entry: "visit" }), PATIENT_PARAMS)).status).toBe(404);
      arrange([]);
      expect((await handler(req("PATCH", { entry: "visit", id: 3 }), PATIENT_PARAMS)).status).toBe(404);
    }
  });
});
