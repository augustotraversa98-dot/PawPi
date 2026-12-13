import { describe, it, expect, vi, beforeEach } from "vitest";

// /api/providers/[id]/clinic/imports/* — bringing a vet's old system in (migration 0212).
//
// The behaviours that matter, and that these tests exist to pin down:
//   • Reading a file WRITES NOTHING into the clinic file. The vet reviews first.
//   • Correcting the column mapping re-reads every row from its own stored `raw` — the file is never fetched twice.
//   • A committed import is read-only until it is undone.
//   • Commit creates a person once per file, however many rows mention them, and one bad row does not stop the rest.
//   • Undo takes the whole run back out, except an animal an owner has already claimed.
//
// auth() and `sql` are mocked; resolveUserId + requireProviderRole run for real against the mock.
// sql order per request: 1) profile, 2) membership, then the route's own queries.

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/clinicImportParse", () => ({
  readImportBytes: vi.fn(),
  parseImportFile: vi.fn(),
}));

import { GET as listImports, POST as createImport } from "./route";
import { GET as getImport, PATCH as patchImport } from "./[importId]/route";
import { POST as commitImport } from "./[importId]/commit/route";
import { POST as undoImport } from "./[importId]/undo/route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { parseImportFile, readImportBytes } from "@/app/api/utils/clinicImportParse";

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 7, auth_user_id: 42 };
const STAFF = { id: 1, role: "staff", status: "active" };
const OWNER = { id: 1, role: "owner", status: "active" };
const PARAMS = { params: { id: "100" } };
const IMPORT_PARAMS = { params: { id: "100", importId: "3" } };

const IMPORT_ROW = { id: 3, provider_id: 100, status: "review", filename: "clientes.csv", counts: {} };
const KEY = "providers/100/imports/abc.csv";

const text = (i) => (sql.mock.calls[i]?.[0] ?? []).join(" ");
const values = (i) => sql.mock.calls[i]?.slice(1) ?? [];
const calls = () => sql.mock.calls.map((c) => (c[0] ?? []).join(" "));
const missingTable = Object.assign(new Error('relation "clinic_imports" does not exist'), { code: "42P01" });

const arrange = (member, ...rest) => {
  auth.mockResolvedValue(SESSION);
  sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([member]);
  for (const r of rest) {
    if (r instanceof Error) sql.mockRejectedValueOnce(r);
    else sql.mockResolvedValueOnce(r);
  }
};

const req = (method, body, url = "http://localhost/api/providers/100/clinic/imports") =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  readImportBytes.mockResolvedValue(new Uint8Array([1, 2, 3]));
  parseImportFile.mockResolvedValue({
    kind: "csv",
    headers: ["Nombre", "DNI", "Mascota", "Vacuna", "Fecha"],
    rows: [
      { Nombre: "Florencia Gómez", DNI: "30111222", Mascota: "Mango", Vacuna: "Antirrábica", Fecha: "10/03/2026" },
    ],
  });
});

describe("who may touch an import", () => {
  it("401s a caller with no session", async () => {
    auth.mockResolvedValue(null);
    expect((await listImports(req("GET"), PARAMS)).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("404s when the session has no profile row", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([]);
    expect((await listImports(req("GET"), PARAMS)).status).toBe(404);
  });

  it("403s someone who is not staff of this business", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([]);
    expect((await listImports(req("GET"), PARAMS)).status).toBe(403);
  });

  it("lets any staff member read and upload, because reading a file changes nothing", async () => {
    arrange(STAFF, []);
    expect((await listImports(req("GET"), PARAMS)).status).toBe(200);
    expect(text(2)).toMatch(/FROM clinic_imports/);
    expect(values(2)).toContain("100");
  });

  it("403s a staff member who tries to UNDO, which removes rows", async () => {
    // The role filter lives in the query (providerAuth), so a staff member asking for an owner/admin row finds none.
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([]);
    expect((await undoImport(req("POST"), IMPORT_PARAMS)).status).toBe(403);
  });

  it("answers 503 with a code while the migration is not applied yet", async () => {
    arrange(STAFF, missingTable);
    const res = await listImports(req("GET"), PARAMS);
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("clinic_file_unavailable");
  });
});

describe("reading an uploaded file", () => {
  it("stores the import and one row per line, and writes nothing into the clinic file", async () => {
    arrange(STAFF, [IMPORT_ROW], []);
    const res = await createImport(req("POST", { key: KEY, filename: "clientes.csv" }), PARAMS);
    expect(res.status).toBe(201);

    const body = await res.json();
    expect(body.import.id).toBe(3);
    expect(body.mapping).toMatchObject({ Mascota: "patient.name", DNI: "client.doc_number" });
    // A bare "Nombre" is the person in a clients export and the animal in a patients export: asked, never chosen.
    expect(body.ambiguous).toContainEqual({ header: "Nombre", candidates: ["client.name", "patient.name"] });

    // The clinic file itself is untouched: nothing was inserted into a clinic_clients/patients/visits/treatments.
    const written = calls().join(" | ");
    expect(written).toMatch(/INSERT INTO clinic_imports/);
    expect(written).toMatch(/INSERT INTO clinic_import_rows/);
    expect(written).not.toMatch(/INSERT INTO clinic_clients/);
    expect(written).not.toMatch(/INSERT INTO clinic_patients/);
  });

  it("keeps the row exactly as the file had it, so the vet can always be shown their own line", async () => {
    arrange(STAFF, [IMPORT_ROW], []);
    await createImport(req("POST", { key: KEY, filename: "clientes.csv" }), PARAMS);
    const rowInsert = sql.mock.calls.findIndex((c) => (c[0] ?? []).join(" ").includes("INSERT INTO clinic_import_rows"));
    const raw = JSON.parse(values(rowInsert)[3]);
    expect(raw).toEqual({
      Nombre: "Florencia Gómez",
      DNI: "30111222",
      Mascota: "Mango",
      Vacuna: "Antirrábica",
      Fecha: "10/03/2026",
    });
  });

  it("needs a key and a filename", async () => {
    arrange(STAFF);
    expect((await createImport(req("POST", { key: KEY }), PARAMS)).status).toBe(400);
    expect(sql).toHaveBeenCalledTimes(2);
  });

  it("refuses a file it could not read, before parsing anything", async () => {
    readImportBytes.mockResolvedValue(null);
    arrange(STAFF);
    const res = await createImport(req("POST", { key: "providers/999/imports/x.csv", filename: "x.csv" }), PARAMS);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("file_unreadable");
    expect(parseImportFile).not.toHaveBeenCalled();
  });

  it("passes the parser's own reason back, so the panel can say what is wrong with the file", async () => {
    parseImportFile.mockResolvedValue({ kind: "pdf", headers: [], rows: [], error: "kind_not_supported_yet" });
    arrange(STAFF);
    const res = await createImport(req("POST", { key: KEY, filename: "ficha.pdf" }), PARAMS);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("kind_not_supported_yet");
  });

  it("reports a column it could not place instead of quietly dropping it", async () => {
    parseImportFile.mockResolvedValue({
      kind: "csv",
      headers: ["Mascota", "Cod. interno sistema viejo"],
      rows: [{ Mascota: "Mango", "Cod. interno sistema viejo": "A-1200" }],
    });
    arrange(STAFF, [IMPORT_ROW], []);
    const body = await (await createImport(req("POST", { key: KEY, filename: "c.csv" }), PARAMS)).json();
    expect(body.unmapped).toContain("Cod. interno sistema viejo");
  });
});

describe("the review screen", () => {
  it("returns the import with its rows", async () => {
    arrange(STAFF, [IMPORT_ROW], [{ id: 11, row_number: 1, status: "ready" }]);
    const res = await getImport(req("GET", null, "http://localhost/x"), IMPORT_PARAMS);
    expect(res.status).toBe(200);
    expect((await res.json()).rows).toHaveLength(1);
  });

  it("filters to just the rows that need the vet's eye", async () => {
    arrange(STAFF, [IMPORT_ROW], []);
    await getImport(req("GET", null, "http://localhost/x?status=flagged"), IMPORT_PARAMS);
    expect(text(3)).toMatch(/status =/);
    expect(values(3)).toContain("flagged");
  });

  it("404s an import that is not this business's", async () => {
    arrange(STAFF, []);
    expect((await getImport(req("GET", null, "http://localhost/x"), IMPORT_PARAMS)).status).toBe(404);
  });

  it("400s an import id that is not a number", async () => {
    arrange(STAFF);
    const res = await getImport(req("GET", null, "http://localhost/x"), { params: { id: "100", importId: "abc" } });
    expect(res.status).toBe(400);
  });
});

describe("correcting which column is which", () => {
  it("re-reads every row from its stored raw, never from the file again", async () => {
    arrange(
      STAFF,
      [IMPORT_ROW],
      [{ id: 11, row_number: 1, raw: { Dueño: "Florencia Gómez", Animal: "Mango" } }],
      [],
      [{ ...IMPORT_ROW, mapping: {} }],
    );
    const res = await patchImport(
      req("PATCH", { mapping: { "Dueño": "client.name", Animal: "patient.name" } }, "http://localhost/x"),
      IMPORT_PARAMS,
    );
    expect(res.status).toBe(200);
    expect(readImportBytes).not.toHaveBeenCalled();
    expect(parseImportFile).not.toHaveBeenCalled();
    expect(calls().join(" | ")).toMatch(/UPDATE clinic_import_rows/);
  });

  it("refuses a mapping that names a field we do not have", async () => {
    arrange(STAFF);
    const res = await patchImport(
      req("PATCH", { mapping: { Nombre: "client.secret_field" } }, "http://localhost/x"),
      IMPORT_PARAMS,
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("mapping_invalid");
  });

  it("accepts a column explicitly set to be ignored", async () => {
    arrange(STAFF, [IMPORT_ROW], [], [{ ...IMPORT_ROW }]);
    const res = await patchImport(
      req("PATCH", { mapping: { "Saldo XYZ": null } }, "http://localhost/x"),
      IMPORT_PARAMS,
    );
    expect(res.status).toBe(200);
  });

  it("409s once the import has been applied, because rows already came from it", async () => {
    arrange(STAFF, [{ ...IMPORT_ROW, status: "committed" }]);
    const res = await patchImport(
      req("PATCH", { mapping: { Nombre: "client.name" } }, "http://localhost/x"),
      IMPORT_PARAMS,
    );
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("import_committed");
  });
});

describe("committing a reviewed import", () => {
  const rowFor = (n, over = {}) => ({
    id: 10 + n,
    row_number: n,
    status: "ready",
    parsed: {
      client: { name: "Florencia Gómez", doc_number: "30111222" },
      patient: { name: `Pet ${n}` },
      visit: { visit_date: "2026-03-10" },
      treatment: { name: "Antirrábica", kind: "vaccine" },
    },
    proposed: { species_key: "dog", vaccine_key: "rabies", visit_type: "vaccination", body_systems: [] },
    ...over,
  });

  it("creates the person once for a file that mentions them on every row", async () => {
    arrange(
      STAFF,
      [IMPORT_ROW],
      [rowFor(1), rowFor(2)],
      // row 1: no client by document, none by name → insert; no patient → insert; visit; treatment; mark the row
      [],
      [],
      [{ id: 500 }],
      [],
      [{ id: 900 }],
      [{ id: 1200 }],
      [{ id: 1500 }],
      [],
      // row 2: the client is already in this run's cache, so only the animal and its history are looked up
      [],
      [{ id: 901 }],
      [{ id: 1201 }],
      [{ id: 1501 }],
      [],
      [{ ...IMPORT_ROW, status: "committed" }],
    );
    const res = await commitImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.written.clients).toBe(1);
    expect(body.written.patients).toBe(2);
    expect(calls().filter((c) => c.includes("INSERT INTO clinic_clients"))).toHaveLength(1);
  });

  it("stores the codes the preview proposed, because pressing commit is the vet confirming them", async () => {
    arrange(
      STAFF,
      [IMPORT_ROW],
      [rowFor(1)],
      [],
      [],
      [{ id: 500 }],
      [],
      [{ id: 900 }],
      [{ id: 1200 }],
      [{ id: 1500 }],
      [],
      [{ ...IMPORT_ROW, status: "committed" }],
    );
    await commitImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS);
    const patientInsert = calls().findIndex((c) => c.includes("INSERT INTO clinic_patients"));
    expect(values(patientInsert)).toContain("dog");
    const treatmentInsert = calls().findIndex((c) => c.includes("INSERT INTO clinic_treatments"));
    expect(values(treatmentInsert)).toContain("rabies");
  });

  it("never writes a vaccine code on a row that is not a vaccine", async () => {
    arrange(
      STAFF,
      [IMPORT_ROW],
      [rowFor(1, {
        parsed: {
          client: { name: "Florencia Gómez" },
          patient: { name: "Mango" },
          treatment: { name: "Drontal", kind: "deworming" },
        },
        proposed: { vaccine_key: "rabies" },
      })],
      [],
      [{ id: 500 }],
      [],
      [{ id: 900 }],
      [{ id: 1500 }],
      [],
      [{ ...IMPORT_ROW, status: "committed" }],
    );
    await commitImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS);
    const treatmentInsert = calls().findIndex((c) => c.includes("INSERT INTO clinic_treatments"));
    expect(values(treatmentInsert)).not.toContain("rabies");
  });

  it("marks one failing row and carries on with the rest of the file", async () => {
    arrange(
      STAFF,
      [IMPORT_ROW],
      [rowFor(1), rowFor(2)],
      // row 1 blows up on the very first lookup
      new Error("deadlock detected"),
      [],
      // row 2 goes through
      [],
      [{ id: 500 }],
      [],
      [{ id: 900 }],
      [{ id: 1200 }],
      [{ id: 1500 }],
      [],
      [{ ...IMPORT_ROW, status: "committed" }],
    );
    const res = await commitImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS);
    const body = await res.json();
    expect(body.failed).toHaveLength(1);
    expect(body.failed[0].row).toBe(1);
    expect(body.written.patients).toBe(1);
    expect(calls().join(" | ")).toMatch(/status = 'failed'/);
  });

  it("leaves out the rows the vet skipped and the lines with nothing in them", async () => {
    arrange(STAFF, [IMPORT_ROW], [], [{ ...IMPORT_ROW, status: "committed" }]);
    await commitImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS);
    expect(text(3)).toMatch(/status NOT IN \('skipped', 'empty', 'imported'\)/);
  });

  it("409s a second commit, so a file cannot be applied twice", async () => {
    arrange(STAFF, [{ ...IMPORT_ROW, status: "committed" }]);
    const res = await commitImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS);
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("import_committed");
  });

  it("409s a commit of an import that was undone", async () => {
    arrange(STAFF, [{ ...IMPORT_ROW, status: "undone" }]);
    const res = await commitImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS);
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("import_undone");
  });
});

describe("undoing an import", () => {
  it("takes the whole run back out and reports what went", async () => {
    arrange(
      OWNER,
      [IMPORT_ROW],
      [], // nothing claimed
      [{ id: 1 }, { id: 2 }], // treatments
      [{ id: 3 }], // visits
      [{ id: 4 }, { id: 5 }], // patients
      [{ id: 6 }], // clients
      [], // reset the import rows
      [{ ...IMPORT_ROW, status: "undone" }],
    );
    const res = await undoImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.removed).toEqual({ clients: 1, patients: 2, visits: 1, treatments: 2 });
    expect(body.kept_claimed).toEqual([]);
  });

  it("keeps an animal an owner has already claimed, with its history, and names it", async () => {
    arrange(
      OWNER,
      [IMPORT_ROW],
      [{ id: 900, name: "Mango" }], // claimed
      [], // treatments, excluding Mango's
      [], // visits, excluding Mango's
      [], // patients: claimed_at IS NULL only
      [], // clients: only those with nothing left
      [],
      [{ ...IMPORT_ROW, status: "undone" }],
    );
    const res = await undoImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS);
    const body = await res.json();
    expect(body.kept_claimed).toEqual([{ id: 900, name: "Mango" }]);
    // Mango's own history is excluded from the delete, not deleted and re-created.
    expect(text(4)).toMatch(/patient_id <> ALL/);
    expect(text(6)).toMatch(/claimed_at IS NULL/);
  });

  it("keeps a client who still has an animal, so an owner is never orphaned", async () => {
    arrange(OWNER, [IMPORT_ROW], [], [], [], [], [], [], [{ ...IMPORT_ROW, status: "undone" }]);
    await undoImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS);
    expect(text(7)).toMatch(/NOT EXISTS/);
  });

  it("puts the import's rows back to ready, so the file can be mapped again and re-committed", async () => {
    arrange(OWNER, [IMPORT_ROW], [], [], [], [], [], [], [{ ...IMPORT_ROW, status: "undone" }]);
    await undoImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS);
    expect(text(8)).toMatch(/status = 'ready'/);
  });

  it("409s a second undo", async () => {
    arrange(OWNER, [{ ...IMPORT_ROW, status: "undone" }]);
    expect((await undoImport(req("POST", null, "http://localhost/x"), IMPORT_PARAMS)).status).toBe(409);
  });
});
