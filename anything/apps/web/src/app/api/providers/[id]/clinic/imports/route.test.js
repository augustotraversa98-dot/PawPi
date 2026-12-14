import { describe, it, expect, vi, beforeEach } from "vitest";

// /api/providers/[id]/clinic/imports/* — bringing a vet's old system in (migration 0212).
//
// The behaviours that matter, and that these tests exist to pin down:
//   • Reading a file WRITES NOTHING into the clinic file. The vet reviews first.
//   • Correcting the column mapping re-reads every row from its own stored `raw` — the file is never fetched twice.
//   • A committed import is read-only until it is undone.
//
// WHAT IS NOT HERE. Committing and undoing are proven in test/integration/clinic-import.integration.test.ts against
// real Postgres, not here. Mocking `sql` can only check which statements a route SENDS, and that is precisely what
// missed the bug that mattered most: the writes were well formed, the parameters were double-encoded JSON, and the
// commit cheerfully answered 200 having saved nothing. A mocked test cannot see that. These keep what mocking can
// honestly prove: who is allowed in, what a bad request gets back, and that reading a file writes nothing.
//
// auth() and `sql` are mocked; resolveUserId + requireProviderRole run for real against the mock.
// sql order per request: 1) profile, 2) membership, then the route's own queries.

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/clinicImportParse", () => ({
  readImportBytes: vi.fn(),
  parseImportFile: vi.fn(),
}));

// The clinic's clock is one more query, tested with the writer in the integration file.
vi.mock("@/app/api/utils/clinicImportWrite", () => ({
  clinicNow: async () => ({ timeZone: "America/Argentina/Buenos_Aires", date: "2026-12-14", time: "15:00" }),
}));

import { GET as listImports, POST as createImport } from "./route";
import { GET as getImport, PATCH as patchImport } from "./[importId]/route";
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
    // A bare "Nombre" beside "Mascota" is the person.
    expect(body.mapping.Nombre).toBe("client.name");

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
