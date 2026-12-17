// The vet import (migrations 0210-0212), run END TO END against real Postgres as pawpi_app.
//
// WHY THIS FILE EXISTS. The route tests for the importer mock `sql`, so they can only check which statements a route
// SENDS. That is exactly what missed the worst bug it had: every write was well formed, the jsonb parameters were
// encoded twice (porsager encodes them once itself — see utils/jsonb.js, the same lesson as PR #19), so commit read
// its own stored rows back as strings, wrote nothing at all, and answered 200 "committed". A clinic would have
// believed their entire history had moved across. No mocked test can see that; this one can, and does.
//
// Everything here goes through the real HTTP handlers with the real parsers, as the clinic's own staff.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, inject } from 'vitest';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb, seedUser, seedProviderWithStaff } from './db';

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock('@/auth', () => ({ auth: async () => authState.session }));

// The only thing mocked: fetching the uploaded object out of private storage. The PARSERS are real.
const fileState = vi.hoisted(() => ({ bytes: null as Uint8Array | null }));
vi.mock('@/app/api/utils/clinicImportParse', async (importOriginal) => {
  const actual = (await importOriginal()) as any;
  return { ...actual, readImportBytes: async () => fileState.bytes };
});

const VET = { authUserId: 7001, profileId: 7001, username: 'clinicvet' };
const PROVIDER_ID = 7100;

let raw: Sql;
let api: any;
let appSql: any;
let run: any;

const utf8 = (text: string) => new TextEncoder().encode(text);

const post = (path: string, body?: unknown) =>
  api.request(`/providers/${PROVIDER_ID}/clinic${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const patch = (path: string, body: unknown) =>
  api.request(`/providers/${PROVIDER_ID}/clinic${path}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

/** Upload a CSV and wait until the server has read it: nothing is in the clinic file yet. */
async function read(csv: string, filename = 'clientes.csv') {
  fileState.bytes = utf8(csv);
  const res = await post('/imports', { key: `providers/${PROVIDER_ID}/imports/a.csv`, filename });
  expect(res.status).toBe(202);
  const { import: created } = await res.json();
  await run.importsIdle(PROVIDER_ID);
  const [record] = await raw`select * from clinic_imports where id = ${created.id}`;
  return { id: created.id as number, status: record.status, body: { import: record, summary: record.counts, mapping: record.mapping, code: record.error } as any };
}

/** Say yes to an import and wait until the server has saved it. */
async function save(id: number) {
  const res = await post(`/imports/${id}/commit`);
  await run.importsIdle(PROVIDER_ID);
  const [record] = await raw`select * from clinic_imports where id = ${id}`;
  const failed = await raw`
    select row_number as row, (select i->>'code' from jsonb_array_elements(issues) i where i->>'field' = 'row') as reason
    from clinic_import_rows where import_id = ${id} and status = 'failed' order by row_number`;
  const { written, reused, remaining } = record?.counts ?? {};
  return { status: res.status, json: async () => ({ written, reused, remaining, done: record.status === 'committed', failed: [...failed] }) };
}

const countsOf = async () => {
  const [row] = await raw<{ clients: number; patients: number; visits: number; treatments: number }[]>`
    select
      (select count(*)::int from clinic_clients)    as clients,
      (select count(*)::int from clinic_patients)   as patients,
      (select count(*)::int from clinic_visits)     as visits,
      (select count(*)::int from clinic_treatments) as treatments
  `;
  return row;
};

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  url.username = 'pawpi_app';
  url.password = 'pawpi_app';
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = 'disable';
  ({ api } = (await import('../../__create/route-builder')) as any);
  appSql = ((await import('@/app/api/utils/sql')) as any).default;
  run = await import('@/app/api/utils/clinicImportRun');
});

afterAll(async () => {
  await appSql?.end?.();
  await resetDb(raw);
  await raw.end();
});

beforeEach(async () => {
  await resetDb(raw);
  await seedUser(raw, VET);
  await seedProviderWithStaff(raw, {
    providerId: PROVIDER_ID,
    ownerUserProfileId: VET.profileId,
    staffUserProfileId: VET.profileId,
    slug: 'clinica-patitas',
    staffRole: 'owner',
  });
  authState.session = { user: { id: VET.authUserId } };
  fileState.bytes = null;
});

describe('reading a file writes nothing', () => {
  it('stores the rows and leaves the clinic file empty until the vet commits', async () => {
    const { status, body, id } = await read(
      'Nombre propietario,DNI,Mascota,Especie,Vacuna,Fecha\n' +
        'Florencia Gómez,30111222,Mango,Perro,Antirrábica,10/03/2026\n',
    );
    expect(status).toBe('review');
    expect(body.import.status).toBe('review');
    expect(body.import.row_count).toBe(1);

    const rows = await raw`select * from clinic_import_rows where import_id = ${id}`;
    expect(rows).toHaveLength(1);
    // The row is stored as REAL jsonb, not as a JSON string inside jsonb — the whole commit depends on it.
    const [{ kind }] = await raw<{ kind: string }[]>`
      select jsonb_typeof(parsed) as kind from clinic_import_rows where import_id = ${id}
    `;
    expect(kind).toBe('object');
    expect((rows[0] as any).parsed.patient.name).toBe('Mango');
    expect((rows[0] as any).raw.DNI).toBe('30111222');

    expect(await countsOf()).toEqual({ clients: 0, patients: 0, visits: 0, treatments: 0 });
  });
});

describe('committing actually writes the clinic file', () => {
  it('creates the person, the animal and its history, with the codes the preview proposed', async () => {
    const { id } = await read(
      'Nombre propietario,DNI,Telefono,Mascota,Especie,Fecha consulta,Motivo,Vacuna,Fecha\n' +
        'Florencia Gómez,30111222,1155550000,Mango,Perro,10/03/2026,Vacunación anual,Antirrábica,10/03/2026\n',
    );
    const res = await save(id);
    const body = await res.json();
    expect(res.status).toBe(202);
    expect(body.done).toBe(true);
    expect(body.failed).toEqual([]);
    expect(body.written).toEqual({ clients: 1, patients: 1, visits: 1, treatments: 1, appointments: 0 });

    const [client] = await raw`select * from clinic_clients`;
    expect(client).toMatchObject({ name: 'Florencia Gómez', doc_number: '30111222', source: 'import' });
    const [patient] = await raw`select * from clinic_patients`;
    expect(patient).toMatchObject({ name: 'Mango', species: 'Perro', species_key: 'dog', client_id: client.id });
    const [visit] = await raw`select * from clinic_visits`;
    expect(visit).toMatchObject({ visit_type: 'vaccination', patient_id: patient.id });
    expect(new Date(visit.visit_date).toISOString().slice(0, 10)).toBe('2026-03-10');
    const [treatment] = await raw`select * from clinic_treatments`;
    expect(treatment).toMatchObject({ kind: 'vaccine', vaccine_key: 'rabies' });
    expect(new Date(treatment.given_on).toISOString().slice(0, 10)).toBe('2026-03-10');

    const [record] = await raw`select * from clinic_imports where id = ${id}`;
    expect(record.status).toBe('committed');
    expect(record.committing_at).toBeNull();
  });

  it('adds nothing the second time, so a double press or a re-import cannot duplicate a history', async () => {
    const csv =
      'Nombre propietario,DNI,Mascota,Fecha consulta,Vacuna,Fecha\n' +
      'Florencia Gómez,30111222,Mango,10/03/2026,Antirrábica,10/03/2026\n';
    const first = await read(csv);
    expect((await save(first.id)).status).toBe(202);
    const after = await countsOf();

    // The same button again: refused outright.
    expect((await save(first.id)).status).toBe(409);

    // And the same file uploaded again, under another name: recognised by what it says, and it adds nothing.
    const second = await read(csv, 'otro nombre.csv');
    expect([second.status, second.body.code, second.body.summary]).toEqual([
      'failed', 'repeated_saved', { same_as: 'clientes.csv', saved: 1, rows: 1 },
    ]);
    expect(await countsOf()).toEqual(after);
    expect((await save(second.id)).status).toBe(409);

    // One more row is another file. What it repeats is not written twice.
    const third = await read(csv + 'Florencia Gómez,30111222,Mango,11/03/2026,,\n');
    const res = await save(third.id);
    expect(await countsOf()).toEqual({ ...after, visits: 2 });
    expect((await res.json()).reused).toMatchObject({ clients: 1, patients: 1, visits: 1, treatments: 1 });
  });

  it('writes a person once for a file that names them on forty rows', async () => {
    const lines = Array.from(
      { length: 12 },
      (_, i) => `Florencia Gómez,30111222,Mango,0${(i % 9) + 1}/03/2026,Control`,
    );
    const { id } = await read(
      ['Nombre propietario,DNI,Mascota,Fecha consulta,Motivo', ...lines].join('\n') + '\n',
    );
    expect((await save(id)).status).toBe(202);
    const c = await countsOf();
    expect(c.clients).toBe(1);
    expect(c.patients).toBe(1);
    expect(c.visits).toBe(9); // nine distinct dates, the repeats folded in
  });
});

describe('never merging two people who merely share something', () => {
  it('keeps two María Gonzálezes apart when their documents differ', async () => {
    const { id } = await read(
      'Nombre propietario,DNI,Mascota\n' +
        'María González,30111222,Luna\n' +
        'María González,27999888,Luna\n',
    );
    expect((await save(id)).status).toBe(202);
    const c = await countsOf();
    expect(c.clients).toBe(2);
    expect(c.patients).toBe(2);
  });

  it('keeps two owners on one household phone apart', async () => {
    const { id } = await read(
      'Nombre propietario,Telefono,Mascota\n' + 'Juan Pérez,1155550000,Rocky\n' + 'Ana Pérez,1155550000,Mia\n',
    );
    expect((await save(id)).status).toBe(202);
    expect((await countsOf()).clients).toBe(2);
  });

  it('will not attach a SECOND file’s bare name to a person already in the clinic file', async () => {
    const first = await read('Nombre propietario,Mascota\nMaría González,Luna\n');
    expect((await save(first.id)).status).toBe(202);
    const second = await read('Nombre propietario,Mascota\nMaría González,Mishi\n');
    expect((await save(second.id)).status).toBe(202);
    // Two clients: a name is not a person. Merging them would have handed one woman another one's animal.
    expect((await countsOf()).clients).toBe(2);
  });

  it('does group the rows of ONE file by a shared name, because the clinic exported them together', async () => {
    const { id } = await read(
      'Nombre propietario,Mascota,Fecha consulta\n' +
        'María González,Luna,01/03/2026\n' +
        'María González,Luna,02/03/2026\n',
    );
    expect((await save(id)).status).toBe(202);
    const c = await countsOf();
    expect(c.clients).toBe(1);
    expect(c.patients).toBe(1);
    expect(c.visits).toBe(2);
  });
});

describe('undoing an import', () => {
  it('takes its own rows back out', async () => {
    const { id } = await read(
      'Nombre propietario,DNI,Mascota,Fecha consulta,Vacuna,Fecha\n' +
        'Florencia Gómez,30111222,Mango,10/03/2026,Antirrábica,10/03/2026\n',
    );
    expect((await save(id)).status).toBe(202);
    const res = await post(`/imports/${id}/undo`);
    expect(res.status).toBe(200);
    expect(await countsOf()).toEqual({ clients: 0, patients: 0, visits: 0, treatments: 0 });
    const [record] = await raw`select status from clinic_imports where id = ${id}`;
    expect(record.status).toBe('undone');
  });

  it('KEEPS an animal the vet has gone on working on, and the visit they wrote by hand', async () => {
    const { id } = await read('Nombre propietario,DNI,Mascota\nFlorencia Gómez,30111222,Mango\n');
    expect((await save(id)).status).toBe(202);
    const [patient] = await raw<{ id: number }[]>`select id from clinic_patients`;

    // The vet writes a consultation of their own a week later. It carries no import id.
    await raw`
      insert into clinic_visits (provider_id, patient_id, visit_date, reason, source)
      values (${PROVIDER_ID}, ${patient.id}, '2026-03-17', 'Control post vacuna', 'manual')
    `;

    const res = await post(`/imports/${id}/undo`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.kept).toEqual({ total: 1, groups: [{ why: 'added', count: 1, files: [], pets: [{ id: patient.id, name: 'Mango', client: 'Florencia Gómez' }] }] });
    // It stays in view with its reason; once the reason is gone, undoing again finishes the job.
    const list = async () => (await (await api.request(`/providers/${PROVIDER_ID}/clinic/imports`)).json()).imports;
    expect((await list())[0]).toMatchObject({ id, status: 'undone', counts: { kept: { total: 1 } } });

    // The animal, its client and the hand-written visit all survive: the visit cascades off the animal, so deleting
    // the animal would have deleted work the import never did.
    const c = await countsOf();
    expect(c.patients).toBe(1);
    expect(c.visits).toBe(1);
    expect(c.clients).toBe(1);

    await raw`update clinic_visits set deleted_at = now()`;
    expect((await (await post(`/imports/${id}/undo`)).json()).kept.total).toBe(0);
    expect(await countsOf()).toMatchObject({ clients: 0, patients: 0 });
    expect(await list()).toEqual([]);
  });

  it('keeps a patient an owner has claimed', async () => {
    const { id } = await read('Nombre propietario,DNI,Mascota\nFlorencia Gómez,30111222,Mango\n');
    expect((await save(id)).status).toBe(202);
    const [patient] = await raw<{ id: number }[]>`select id from clinic_patients`;
    await raw`insert into pets (id, owner_user_id, name) values (9500, ${VET.profileId}, 'Mango')`;
    await raw`update clinic_patients set pet_id = 9500, claimed_at = now() where id = ${patient.id}`;

    const body = await (await post(`/imports/${id}/undo`)).json();
    expect(body.kept).toMatchObject({ total: 1, groups: [{ why: 'claimed', pets: [{ id: patient.id, name: 'Mango' }] }] });
    expect((await countsOf()).patients).toBe(1);
  });
});

describe('files that are hostile, broken or simply big', () => {
  it('survives a NUL byte, which Postgres refuses inside jsonb', async () => {
    const { status, body } = await read('Nombre propietario,Observaciones mascota\nAna,wi\u0000th a nul\n');
    expect(status).toBe('review');
    expect(body.import.row_count).toBe(1);
    const rows = await raw`select raw from clinic_import_rows where import_id = ${body.import.id}`;
    expect((rows[0] as any).raw['Observaciones mascota']).toBe('with a nul');
  });

  it('refuses to store a day that does not exist', async () => {
    const { id, body } = await read('Nombre propietario,Mascota,Fecha consulta\nAna,Luna,30/02/2026\n');
    const rows = await raw<{ issues: any[] }[]>`select issues from clinic_import_rows where import_id = ${id}`;
    expect(rows[0].issues.some((i) => i.code === 'date_unreadable')).toBe(true);
    expect(body.summary.flagged).toBeGreaterThan(0);
    expect((await save(id)).status).toBe(202);
    // No visit, rather than a visit on 1 March that the vet never wrote.
    expect((await countsOf()).visits).toBe(0);
  });

  it('refuses a file over the limit, rather than importing half of it', async () => {
    const lines = Array.from({ length: 50003 }, (_, i) => `Owner ${i},Pet ${i}`).join('\n');
    const { status, body } = await read(`Nombre propietario,Mascota\n${lines}\n`);
    expect(status).toBe('failed');
    expect(body.code).toBe('too_many_rows');
  });

  const long = (n: number) =>
    'Nombre propietario,DNI,Mascota\n' +
    Array.from({ length: n }, (_, i) => `Owner ${i},${30000000 + i},Pet ${i}`).join('\n') + '\n';

  it('saves a long file to the end on its own, after one yes', async () => {
    const { id } = await read(long(1100));
    const res = await post(`/imports/${id}/commit`);
    expect(res.status).toBe(202); // answered before it is saved: the browser can go
    await run.importsIdle(PROVIDER_ID);
    expect(await (await save(id)).status).toBe(409); // already applied
    const [{ status, counts }] = await raw`select status, counts from clinic_imports where id = ${id}`;
    expect(status).toBe('committed');
    expect(counts).toMatchObject({ remaining: 0, written: { clients: 1100, patients: 1100 } });
    expect((await countsOf()).clients).toBe(1100);
  }, 60_000);

  /** What a server that died half way leaves: some rows saved, nobody working. */
  const cutHalfWay = async (id: number) => {
    await save(id);
    await raw`delete from clinic_patients where name in ('Pet 3', 'Pet 4')`;
    await raw`update clinic_import_rows set status = 'ready', clinic_patient_id = null where import_id = ${id} and row_number in (5, 6)`;
    await raw`update clinic_imports set status = 'committing', counts = counts || '{"remaining": 2}', updated_at = now() - interval '5 minutes' where id = ${id}`;
  };

  it('carries on by itself when somebody opens the panel after a cut', async () => {
    const { id } = await read(long(10));
    await cutHalfWay(id);
    const list = await (await api.request(`/providers/${PROVIDER_ID}/clinic/imports`)).json();
    expect(list.imports[0]).toMatchObject({ id, status: 'committing', rank: 1 });
    await run.importsIdle(PROVIDER_ID);
    expect((await raw`select status from clinic_imports where id = ${id}`)[0].status).toBe('committed');
    expect((await countsOf()).patients).toBe(10);
  });

  it('carries on from the same file uploaded again, and says where from', async () => {
    const { id } = await read(long(10), 'pacientes.csv');
    await cutHalfWay(id);
    await raw`update clinic_imports set status = 'failed', error = 'save_stopped' where id = ${id}`;
    const again = await read(long(10), 'pacientes.csv');
    expect(again.body).toMatchObject({ code: 'repeated_continues', summary: { saved: 8, rows: 10, same_as: 'pacientes.csv' } });
    expect((await raw`select status from clinic_imports where id = ${id}`)[0].status).toBe('committed');
    expect((await countsOf()).patients).toBe(10);
    // The notice can be put away; the import it speaks of cannot.
    const remove = (n: number) => api.request(`/providers/${PROVIDER_ID}/clinic/imports/${n}`, { method: 'DELETE' });
    expect((await remove(again.id)).status).toBe(200);
    expect((await remove(id)).status).toBe(404);
  });

  it('saves the people before the visits that name them, whatever order they were approved in', async () => {
    const visits = await read('Nro paciente,Fecha consulta,Motivo\nP-1,10/03/2026,Control\n', 'visitas.csv');
    const pets = await read('Nombre propietario,DNI,Nro paciente,Mascota\nAna,30111222,P-1,Luna\n', 'pacientes.csv');
    expect(visits.body.mapping).toMatchObject({ 'Nro paciente': 'patient.external_ref' });
    await raw`update clinic_imports set status = 'committing' where id = ${visits.id}`;
    await save(pets.id);
    expect(await countsOf()).toMatchObject({ clients: 1, patients: 1, visits: 1 });
  });

  it('forgets a file the vet does not want', async () => {
    const { id } = await read(long(3));
    expect((await api.request(`/providers/${PROVIDER_ID}/clinic/imports/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await raw`select count(*)::int as n from clinic_import_rows where import_id = ${id}`)[0].n).toBe(0);
  });

  it('writes ONE person for rows split across two batches, however they name them', async () => {
    // The 437-vs-241 bug, and the reason the grouping is stored on the row: a commit runs 500 rows at a time, so the
    // second batch cannot see the in-memory cache of the first. One person whose clinic wrote the document on some
    // rows and only the name on others used to be written once per batch.
    const header = 'Nombre propietario,DNI,Email,Mascota,Vacuna,Fecha\n';
    const lines: string[] = [];
    for (let i = 0; i < 800; i += 1) {
      // Every row is the same woman: the document on a third of them, the e-mail on a third, the name alone on a third.
      // One row holds both, which is what proves it. Without it, two women of one name each with a Mango would look
      // exactly the same, and their pets' histories would be mixed.
      if (i === 799) {
        lines.push(`María Gómez,30111222,maria@example.com,Mango,Antirrábica,10/03/2026`);
        continue;
      }
      if (i % 3 === 0) lines.push(`María Gómez,30111222,,Mango,Antirrábica,10/03/2026`);
      else if (i % 3 === 1) lines.push(`María Gómez,,maria@example.com,Mango,Antirrábica,10/03/2026`);
      else lines.push(`María Gómez,,,Mango,Antirrábica,10/03/2026`);
    }
    const { id } = await read(header + lines.join('\n') + '\n');

    const preview = await raw<{ counts: { clients: number } }[]>`select counts from clinic_imports where id = ${id}`;
    expect(preview[0].counts.clients).toBe(1);

    expect((await (await save(id)).json()).done).toBe(true);

    // What the preview promised is what the clinic file holds: one person, one animal.
    const c = await countsOf();
    expect(c.clients).toBe(1);
    expect(c.patients).toBe(1);
  }, 60_000);

  it('keeps two people who share one mailbox apart, even in the same file', async () => {
    // Straight off the clinic's own "do not mix" list: a couple answer one address and are still two people.
    const { id } = await read(
      'Nombre propietario,Email,Mascota\n' +
        'Juan Pérez,casa@example.com,Mango\n' +
        'Lucía Pérez,casa@example.com,Nina\n',
    );
    await save(id);
    const c = await countsOf();
    expect(c.clients).toBe(2);
    expect(c.patients).toBe(2);
  });

  it('marks the one row it cannot write and keeps the rest of the file', async () => {
    const { id } = await read(
      'Nombre propietario,DNI,Mascota,Fecha consulta\n' +
        'Ana,30111222,Luna,01/03/2026\n' +
        'Beto,27999888,Rocky,02/03/2026\n',
    );
    // Make row 1 impossible to write, the way a real database error would: a date column cannot take this.
    await raw`
      update clinic_import_rows
      set parsed = jsonb_set(parsed, '{visit,visit_date}', '"not-a-date"')
      where import_id = ${id} and row_number = 2
    `;
    const res = await save(id);
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.failed).toHaveLength(1);
    expect(body.failed[0].row).toBe(2); // its own line in the file
    // Row 2 is written. Without a savepoint per row, the failure above would have poisoned the transaction and the
    // whole import would have been lost with a 500.
    const c = await countsOf();
    expect(c.patients).toBe(1);
    expect(c.visits).toBe(1);
    const [{ name }] = await raw<{ name: string }[]>`select name from clinic_patients`;
    expect(name).toBe('Rocky');
    // What it says it wrote is what is there: row 1's client was inserted and then rolled back with the row, so it
    // counts for nothing. Reporting 2 clients with 1 stored is how a vet stops trusting the number.
    expect(body.written.clients).toBe(1);
    expect((await countsOf()).clients).toBe(1);
    // And the reason is a code of ours, never the driver's message: that text quotes the row's own values and the
    // column and constraint names, and every staff member of the clinic can read this answer.
    expect(body.failed[0].reason).toBe('date_invalid');
    expect(JSON.stringify(body.failed)).not.toMatch(/invalid input syntax|clinic_visits|visit_date/i);
  });

  it('still writes the people of a group whose first row failed', async () => {
    // One name, no document: the three rows are joined onto one person (see the grouping tests). If the first row
    // fails after inserting her, her id is gone with the savepoint — caching it would make the other two fail too.
    const { id } = await read(
      'Nombre propietario,Mascota,Fecha consulta\n' +
        'Luna Fernández,Mango,01/03/2026\n' +
        'Luna Fernández,Nina,02/03/2026\n' +
        'Luna Fernández,Toby,03/03/2026\n',
    );
    await raw`
      update clinic_import_rows
      set parsed = jsonb_set(parsed, '{visit,visit_date}', '"not-a-date"')
      where import_id = ${id} and row_number = 2
    `;
    const body = await (await save(id)).json();
    expect(body.failed).toHaveLength(1);
    expect(body.written).toMatchObject({ clients: 1, patients: 2, visits: 2 });
    const c = await countsOf();
    expect(c.clients).toBe(1);
    expect(c.patients).toBe(2);
  });

  it('flags a row that names a person and nothing else, instead of joining them in silence', async () => {
    const { body, id } = await read(
      'Nombre propietario,Mascota\n' + 'Luna Fernández,Mango\n' + 'Luna Fernández,Nina\n',
    );
    // The preview promises ONE person, the number the commit will really write, and flags both rows for the vet.
    expect(body.summary.clients).toBe(1);
    expect(body.summary.flagged).toBe(2);
    const detail = await (await api.request(`/providers/${PROVIDER_ID}/clinic/imports/${id}`)).json();
    const codes = detail.rows.flatMap((r: any) => (r.issues ?? []).map((i: any) => i.code));
    expect(codes).toContain('client_name_only');
  });
});

describe('appointments, conditions and private notes', () => {
  const day = (days: number) => {
    const d = new Date(Date.now() + days * 86400000);
    return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
  };
  const turnos = () =>
    'Propietario,DNI,Email,Mascota,Especie,Fecha turno,Hora turno,Duración,Servicio,Estado turno,Notas turno,Nro turno\n' +
    `Ana Ruiz,30111222,ana@example.com,Mango,Perro,${day(20)},9:30,45,Control,Confirmado,INTERNO: debe la última,T-881\n` +
    `Ana Ruiz,30111222,ana@example.com,Mango,Perro,${day(21)},10:00,30,Control,Cancelado,\n` +
    `Ana Ruiz,30111222,ana@example.com,Mango,Perro,${day(-30)},10:00,30,Control,Realizado,\n` +
    `Ana Ruiz,30111222,ana@example.com,Mango,Perro,${day(22)},,30,Baño,Pendiente,\n`;
  const stored = async () => ({
    appointments: await raw`select status, starts_at, calendar_entry_id from clinic_appointments order by appointment_date`,
    entries: await raw`select *, extract(epoch from ends_at - starts_at)::int / 60 as minutes from provider_calendar_entries where deleted_at is null`,
    told: (await raw`select count(*)::int as n from notifications`)[0].n,
  });

  it('keeps every appointment, puts only the ones to come in the calendar, and tells nobody', async () => {
    const { id, body } = await read(turnos());
    expect(body.summary).toMatchObject({ upcoming: 2, past: 2 });
    expect((await (await save(id)).json()).written.appointments).toBe(4);
    const { appointments, entries, told } = await stored();
    expect(appointments.map((a: any) => [a.status, a.calendar_entry_id !== null])).toEqual([
      ['done', false], ['scheduled', true], ['cancelled', false], ['scheduled', false], // the last one has no time
    ]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'appointment', client_name: 'Ana Ruiz', pet_name: 'Mango', pet_species: 'dog', minutes: 45 });
    // 9:30 is 9:30 at the clinic, not in UTC.
    expect(entries[0].starts_at.toISOString()).toMatch(/T12:30/);
    expect(told).toBe(0);
  });

  it('shows them in Reservas, following the calendar, and beside the patient', async () => {
    const { id } = await read(turnos());
    await save(id);
    const list = async () => (await (await api.request(`/providers/${PROVIDER_ID}/clinic/appointments`)).json()).appointments;
    const before = await list();
    expect(before.map((a: any) => [a.status, a.appointment_time, a.in_calendar])).toEqual([
      ['scheduled', null, false], ['cancelled', '10:00', false], ['scheduled', '09:30', true], ['done', '10:00', false],
    ]);
    expect(before[2]).toMatchObject({ pet_name: 'Mango', owner_name: 'Ana Ruiz', service: 'Control' });

    const { patients, total } = await (await api.request(`/providers/${PROVIDER_ID}/clinic/patients?view=records&q=ruiz`)).json();
    expect(total).toBe(1);
    expect(patients[0]).toMatchObject({ name: 'Mango', client_name: 'Ana Ruiz' });
    expect(patients[0].next_visit).toBe(before[2].starts_at);
    const patient = async () => (await api.request(`/providers/${PROVIDER_ID}/clinic/patients/${patients[0].id}`)).json();
    expect((await patient()).appointments).toHaveLength(2);

    // Deleted in the calendar: it is off.
    await raw`update provider_calendar_entries set deleted_at = now()`;
    expect((await list())[2]).toMatchObject({ status: 'cancelled', in_calendar: false });
    expect((await patient()).appointments).toHaveLength(1);
  });

  it('corrects one, and the calendar follows', async () => {
    const { id } = await read(turnos());
    await save(id);
    const url = `/providers/${PROVIDER_ID}/clinic/appointments`;
    const list = async () => (await (await api.request(url)).json()).appointments;
    const correct = (one: number, body: any) => patch(`/appointments/${one}`, body);
    const live = () => raw`select * from provider_calendar_entries where deleted_at is null order by id`;
    const [untimed, , booked, past] = await list();
    expect(booked).toMatchObject({ external_number: 'T-881', booking_code: expect.stringMatching(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/) });

    // Only what has no entry in the calendar, and not the cancelled one.
    const days = `${url}?from=2000-01-01&to=2999-01-01`;
    expect((await (await api.request(days)).json()).appointments.map((a: any) => a.id)).toEqual([untimed.id, past.id]);
    expect((await (await api.request(`${url}?from=${untimed.appointment_date}&to=${untimed.appointment_date}`)).json()).appointments).toEqual([]);

    // A time for the one to come puts it in the calendar; without it, it leaves.
    expect(await (await correct(untimed.id, { time: '11:15' })).json()).toEqual({ in_calendar: true });
    expect(await live()).toHaveLength(2);
    expect((await list())[0]).toMatchObject({ appointment_time: '11:15', in_calendar: true, status: 'scheduled' });
    expect(await (await correct(untimed.id, { time: '' })).json()).toEqual({ in_calendar: false });
    expect(await live()).toHaveLength(1);
    expect((await list())[0]).toMatchObject({ appointment_time: null, starts_at: null, status: 'scheduled' });

    // A new hour and new words reach the entry; words written in the calendar stay.
    await correct(booked.id, { time: '10:00', service: 'Ecografía' });
    let [entry] = await live();
    expect(entry.notes).toContain('Ecografía');
    expect((await list()).find((a: any) => a.id === booked.id)).toMatchObject({ appointment_time: '10:00', service: 'Ecografía' });
    await raw`update provider_calendar_entries set notes = 'Viene en ayunas' where id = ${entry.id}`;
    await correct(booked.id, { notes: 'x' });
    [entry] = await live();
    expect(entry.notes).toBe('Viene en ayunas');

    // Cancelled it leaves the calendar; confirmed again it comes back. The past one never enters it.
    await correct(booked.id, { status: 'cancelled' });
    expect(await live()).toHaveLength(0);
    await correct(booked.id, { status: 'scheduled' });
    expect(await live()).toHaveLength(1);
    expect(await (await correct(past.id, { status: '' })).json()).toEqual({ in_calendar: false });
    expect((await list())[3].status).toBeNull();

    for (const [body, code] of [[{ date: '2026-02-31' }, 'date_invalid'], [{ time: '25:00' }, 'time_invalid'], [{ status: 'x' }, 'status_invalid']] as any) {
      const refused = await correct(past.id, body);
      expect([refused.status, (await refused.json()).code]).toEqual([400, code]);
    }
    expect((await correct(999999, { status: 'done' })).status).toBe(404);
  });

  it('adds nothing the second time, and undoing takes the calendar entry out too', async () => {
    const first = await read(turnos());
    await save(first.id);
    const second = await read(turnos());
    expect(second.body.code).toBe('repeated_saved');
    expect((await stored()).appointments).toHaveLength(4);
    expect((await post(`/imports/${first.id}/undo`)).status).toBe(200);
    const { appointments, entries } = await stored();
    expect(appointments).toHaveLength(0);
    expect(entries).toHaveLength(0);
  });

  it('keeps conditions, a death, and what is private where the owner never sees it', async () => {
    const { id } = await read(
      'Propietario,DNI,Mascota,Condiciones,Alergias,Fecha consulta,Motivo,Observaciones consulta\n' +
        'Ana Ruiz,30111222,Mango,Diabetes - fallecido 01/2023,Pollo,20/03/2022,Control,INTERNO: debe 2 consultas\n' +
        'Ana Ruiz,30111222,Mango,diabetes,,marzo 2019,Otitis,\n',
    );
    expect((await save(id)).status).toBe(202);
    expect(await raw`select kind, name from clinic_patient_alerts order by kind`).toEqual([
      { kind: 'allergy', name: 'Pollo' }, { kind: 'condition', name: 'Diabetes' },
    ]);
    const [patient] = await raw`select deceased_on::text, deceased_note, internal_notes from clinic_patients`;
    expect(patient).toEqual({ deceased_on: '2023-01-01', deceased_note: 'Diabetes - fallecido 01/2023', internal_notes: '[marzo 2019] Otitis' });
    const [visit] = await raw`select notes, internal_notes from clinic_visits`;
    expect(visit).toEqual({ notes: null, internal_notes: 'INTERNO: debe 2 consultas' });
  });

  it('asks which of two pets a row is about, and writes the answer', async () => {
    const pets = await read(
      'Propietario,DNI,Mascota,Especie,Fecha de nacimiento\n' +
        'Hugo Medina,30111222,Coco,Perro,20/03/2009\n' + 'Hugo Medina,30111222,Coco,Perro,20/06/2023\n',
    );
    await save(pets.id);
    const visits = await read('Propietario,DNI,Mascota,Fecha consulta,Motivo\n' + 'Hugo Medina,30111222,Coco,20/03/2024,Control\n');
    expect((await (await save(visits.id)).json()).failed).toEqual([{ row: 2, reason: 'two_patients_match' }]);

    const get = async () => (await api.request(`/providers/${PROVIDER_ID}/clinic/imports/${visits.id}/rows`)).json();
    const { rows, total } = await get();
    expect(total).toBe(1);
    expect(rows[0]).toMatchObject({ row: 2, reason: 'two_patients_match', client: 'Hugo Medina', patient: 'Coco', what: 'Control' });
    expect(rows[0].patients).toHaveLength(2);

    const young = rows[0].patients.find((p: any) => p.birth_date === '2023-06-20');
    const answer = (choice: any) => post(`/imports/${visits.id}/rows`, { answers: [{ row_id: rows[0].id, ...choice }] });
    expect((await answer({})).status).toBe(400);
    expect((await answer({ patient_id: 999999 })).status).toBe(409);
    expect((await answer({ patient_id: young.id })).status).toBe(200);
    expect((await raw`select patient_id from clinic_visits`).map((v: any) => v.patient_id)).toEqual([young.id]);
    expect((await get()).total).toBe(0);
    expect((await answer({ patient_id: young.id })).status).toBe(404);
  });

  it('settles by the dates what the dates settle, and answers the rest in one go', async () => {
    const pets = await read(
      'Propietario,DNI,Mascota,Especie,Fecha de nacimiento\n' +
        'Hugo Medina,30111222,Coco,Perro,20/03/2009\n' + 'Hugo Medina,30111222,Coco,Perro,20/06/2023\n',
    );
    await save(pets.id);
    const visits = await read(
      'Propietario,DNI,Mascota,Fecha consulta,Motivo\n' + 'Hugo Medina,30111222,Coco,20/03/2015,Control\n' +
        'Hugo Medina,30111222,Coco,20/03/2024,Otitis\n' + 'Hugo Medina,30111222,Coco,21/03/2024,Vómitos\n',
      'consultas.csv',
    );
    // 2015: only the old one was born. 2024 fits both.
    expect((await (await save(visits.id)).json()).failed.map((f: any) => f.row)).toEqual([3, 4]);
    const { rows } = await (await api.request(`/providers/${PROVIDER_ID}/clinic/imports/${visits.id}/rows`)).json();
    const res = await post(`/imports/${visits.id}/rows`, { answers: rows.map((r: any) => ({ row_id: r.id, is_new: true })) });
    expect(await res.json()).toEqual({ saved: 2, failed: [] });
    // "A new pet", said of two rows about the same Coco, is one new pet of the same client.
    expect(await countsOf()).toMatchObject({ clients: 1, patients: 3, visits: 3 });
    const [record] = await raw`select counts->'written' as written from clinic_imports where id = ${visits.id}`;
    expect((record as any).written).toMatchObject({ patients: 1, visits: 3 });
  });

  it('asks about a booking to come even when one of the two has died, with the living one marked', async () => {
    await save((await read(
      'Propietario,DNI,Mascota,Especie,Fecha de nacimiento,Condiciones\n' +
        'Hugo Medina,30111222,Coco,Perro,20/03/2009,fallecido 01/2023\n' + 'Hugo Medina,30111222,Coco,Perro,20/06/2023,\n',
    )).id);
    const { id } = await read('Propietario,DNI,Mascota,Fecha turno,Hora turno,Servicio\nHugo Medina,30111222,Coco,05/01/2099,10:00,Control\n', 'turnos.csv');
    expect((await (await save(id)).json()).failed).toEqual([{ row: 2, reason: 'two_patients_match' }]);
    const { rows } = await (await api.request(`/providers/${PROVIDER_ID}/clinic/imports/${id}/rows`)).json();
    const living = rows[0].patients.find((p: any) => !p.deceased).id;
    expect(rows[0].likely).toBe(living);

    // Joined after all, the one that was born later did not die before, and it is still offered as the answer.
    const dead = rows[0].patients.find((p: any) => p.id !== living).id;
    expect((await post(`/patients/${living}/merge`, { patient_id: dead })).status).toBe(200);
    expect(await raw`select deceased_on from clinic_patients where id = ${living}`).toEqual([{ deceased_on: null }]);
    const again = await (await api.request(`/providers/${PROVIDER_ID}/clinic/imports/${id}/rows`)).json();
    expect(again.rows[0].patients.map((p: any) => p.id)).toEqual([living]);
  });

  it('corrects the cells of a file before saving it, one by one or with our suggestions, and keeps what it said', async () => {
    const { id } = await read(
      'Propietario,DNI,Mascota,Fecha consulta,Motivo,Vacuna,Fecha\n' +
        'Ana Ruiz,30111222,Mango,31/02/2024,Extracci\uFFFDn,antirravica,10/03/2026\n' +
        'Luis Paz,30111333,Luna,10/02/2024,Extracci\uFFFDn,antirravica,10/03/2026\n',
    );
    const doubts = async (code: string) =>
      (await api.request(`/providers/${PROVIDER_ID}/clinic/imports/${id}/rows?doubt=${code}`)).json();
    const damaged = await doubts('text_damaged');
    expect(damaged).toMatchObject({ total: 1, suggested: 1 });
    expect(damaged.groups[0]).toMatchObject({ suggestion: 'Extracción', client: 'Ana Ruiz' });
    expect(damaged.groups[0].ids).toHaveLength(2);

    const fix = (body: unknown) => patch(`/imports/${id}/rows`, body);
    expect((await fix({ fixes: [{ ids: damaged.groups[0].ids, cells: { 'No existe': 'x' } }] })).status).toBe(400);
    expect((await fix({ accept: 'text_damaged' })).status).toBe(200);
    expect((await fix({ accept: 'vaccine_key_suggested' })).status).toBe(200);
    const [date] = (await doubts('date_unreadable')).groups;
    expect(date).toMatchObject({ row: 2, cells: [{ written: '31/02/2024' }] });
    const { import: after } = await (await fix({ fixes: [{ ids: date.ids, cells: { [date.cells[0].header]: '28/02/2024' } }] })).json();
    expect(after.counts.issues).not.toHaveProperty('date_unreadable');
    expect(after.counts.issues).not.toHaveProperty('text_damaged');
    // Saying again what a column is keeps the corrections.
    expect((await patch(`/imports/${id}`, { mapping: after.mapping })).status).toBe(200);
    expect((await save(id)).status).toBe(202);
    expect(await raw`select visit_date::text as day, reason from clinic_visits order by visit_date`).toEqual([
      { day: '2024-02-10', reason: 'Extracción' }, { day: '2024-02-28', reason: 'Extracción' },
    ]);
    expect(await raw`select distinct name, vaccine_key from clinic_treatments`).toEqual([{ name: 'Antirrábica', vaccine_key: 'rabies' }]);
    const [row] = await raw<{ raw: any }[]>`select raw from clinic_import_rows where import_id = ${id} order by id limit 1`;
    expect(row.raw.Motivo).toBe('Extracci\uFFFDn');
    expect((await fix({ accept: 'text_damaged' })).status).toBe(409); // saved already
  });

  it('corrects, moves, joins and removes what is already in the records', async () => {
    const { id } = await read(
      'Propietario,DNI,Mascota,Especie,Fecha consulta,Motivo,Vacuna,Fecha\n' +
        'Ana Ruiz,30111222,Mango,Perro,10/02/2024,Control,Sextuple,10/02/2024\n' +
        'Ana Ruiz,30111222,Mango Ruiz,Perro,11/02/2024,Otitis,,\n',
    );
    await save(id);
    const pets = await raw<{ id: number; name: string }[]>`select id, name from clinic_patients order by name`;
    const [mango, other] = pets;
    const page = async (pet: number) => (await api.request(`/providers/${PROVIDER_ID}/clinic/patients/${pet}`)).json();
    const history = `/patients/${mango.id}/history`;
    const { visits: [visit], treatments: [dose] } = await page(mango.id);

    expect((await patch(history, { entry: 'visit', id: visit.id, diagnosis: 'Sano' })).status).toBe(200);
    expect((await page(mango.id)).visits[0]).toMatchObject({ visit_date: '2024-02-10', reason: 'Control', diagnosis: 'Sano' });
    expect((await patch(history, { entry: 'visit', id: visit.id, visit_date: 'ayer' })).status).toBe(400);
    expect((await patch(history, { entry: 'treatment', id: dose.id, name: 'Antirrábica' })).status).toBe(200);
    expect((await page(mango.id)).treatments[0]).toMatchObject({ name: 'Antirrábica', vaccine_key: 'rabies', given_on: '2024-02-10' });
    const { original } = await (await api.request(`/providers/${PROVIDER_ID}/clinic${history}?entry=treatment&id=${dose.id}`)).json();
    expect(original).toMatchObject({ row: 2, filename: 'clientes.csv', raw: { Vacuna: 'Sextuple' } });

    // The visit was the other one's; the dose given at it goes too.
    expect(await (await patch(history, { entry: 'visit', id: visit.id, patient_id: other.id })).json()).toEqual({ patient_id: other.id });
    expect((await page(other.id)).visits).toHaveLength(2);
    expect((await page(mango.id)).visits).toHaveLength(0);
    expect((await patch(`/patients/${other.id}/history`, { entry: 'visit', id: visit.id, patient_id: 999999 })).status).toBe(404);

    // They were one dog: what the other lacked is filled, and the history is one.
    await patch(`/patients/${mango.id}`, { breed: 'Caniche', deceased_on: '2025-06-01' });
    expect(await (await post(`/patients/${other.id}/merge`, { patient_id: mango.id })).json()).toEqual({ patient_id: other.id });
    expect(await page(other.id)).toMatchObject({ patient: { breed: 'Caniche', name: 'Mango Ruiz', deceased_on: '2025-06-01' }, visits: [{}, {}], treatments: [{}] });
    expect((await api.request(`/providers/${PROVIDER_ID}/clinic/patients/${mango.id}`)).status).toBe(404);

    const gone = await api.request(`/providers/${PROVIDER_ID}/clinic/patients/${other.id}/history`, {
      method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entry: 'visit', id: visit.id }),
    });
    expect(gone.status).toBe(200);
    expect((await page(other.id)).visits).toHaveLength(1);

    // Undoing the file still takes everything it brought, however it was corrected.
    expect((await (await post(`/imports/${id}/undo`)).json()).kept.total).toBe(0);
    expect(await countsOf()).toEqual({ clients: 0, patients: 0, visits: 0, treatments: 0 });
  });

  it('keeps the pet that is in its owner\'s PawPi when joining, and never joins two that are', async () => {
    await save((await read('Propietario,DNI,Mascota\nAna Ruiz,30111222,Mango\nAna Ruiz,30111222,Mangui\n')).id);
    const [mango, mangui] = await raw<{ id: number }[]>`select id from clinic_patients order by name`;
    await raw`insert into pets (id, owner_user_id, name) values (9500, ${VET.profileId}, 'Mango'), (9501, ${VET.profileId}, 'Mangui')`;
    await raw`update clinic_patients set pet_id = 9501, claimed_at = now() where id = ${mangui.id}`;
    expect(await (await post(`/patients/${mango.id}/merge`, { patient_id: mangui.id })).json()).toEqual({ patient_id: mangui.id });
    await raw`update clinic_patients set deleted_at = null, pet_id = 9500, claimed_at = now() where id = ${mango.id}`;
    const both = await post(`/patients/${mango.id}/merge`, { patient_id: mangui.id });
    expect([both.status, (await both.json()).code]).toEqual([409, 'both_in_pawpi']);
  });

  it('finds people by document and email, and the ones with something missing', async () => {
    await save((await read(
      'Propietario,DNI,Email,Teléfono,Mascota,Especie,Sexo,Fecha de nacimiento\n' +
        'Ana Ruiz,30111222,ana@example.com,1144445555,Mango,Perro,Macho,20/03/2019\n' + 'Luis Paz,30111333,,,Luna,,,\n',
    )).id);
    const get = async (path: string) => (await api.request(`/providers/${PROVIDER_ID}/clinic${path}`)).json();
    for (const q of ['30111222', 'ana@example']) {
      expect((await get(`/patients?view=records&q=${q}`)).patients.map((p: any) => p.name)).toEqual(['Mango']);
      expect((await get(`/invites?q=${q}`)).clients.map((c: any) => c.name)).toEqual(['Ana Ruiz']);
    }
    const missing = await get('/patients?view=records&missing=1');
    expect(missing).toMatchObject({ total: 1, incomplete: 1, patients: [{ name: 'Luna', missing: ['species', 'sex', 'birth'] }] });
    expect(await get('/invites?missing=1')).toMatchObject({ incomplete: 1, clients: [{ name: 'Luis Paz' }] });
  });

  it('does not ask when the dates say which pet it was', async () => {
    // The old Coco died in March 2023 and the new one was born that June: a 2024 visit can only be the new one, and a
    // 2015 treatment can only be the old one. A vet should not be asked about either.
    await save(
      (
        await read(
          'Propietario,DNI,Mascota,Especie,Fecha de nacimiento,Condiciones\n' +
            'Hugo Medina,30111222,Coco,Perro,02/03/2009,fallecido 14/03/2023\n' +
            'Hugo Medina,30111222,Coco,Perro,20/06/2023,\n',
        )
      ).id,
    );
    const visits = await read(
      'Propietario,DNI,Mascota,Fecha consulta,Motivo\n' +
        'Hugo Medina,30111222,Coco,20/03/2024,Control\n' +
        'Hugo Medina,30111222,Coco,30/08/2015,Vacuna anual\n',
    );
    expect((await (await save(visits.id)).json()).failed).toEqual([]);
    const [older, newer] = await raw`select id, birth_date::text from clinic_patients order by birth_date`;
    expect(await raw`select patient_id, visit_date::text from clinic_visits order by visit_date`).toEqual([
      { patient_id: older.id, visit_date: '2015-08-30' },
      { patient_id: newer.id, visit_date: '2024-03-20' },
    ]);
  });

  it('writes every answer of a screenful in one call', async () => {
    await save(
      (
        await read(
          'Propietario,DNI,Mascota,Especie,Fecha de nacimiento\n' +
            'Hugo Medina,30111222,Coco,Perro,20/03/2009\n' +
            'Hugo Medina,30111222,Coco,Perro,20/06/2023\n',
        )
      ).id,
    );
    const visits = await read(
      'Propietario,DNI,Mascota,Fecha consulta,Motivo\n' +
        'Hugo Medina,30111222,Coco,20/03/2024,Control\n' +
        'Hugo Medina,30111222,Coco,21/03/2024,Vacuna\n',
    );
    await save(visits.id);
    const get = async () => (await api.request(`/providers/${PROVIDER_ID}/clinic/imports/${visits.id}/rows`)).json();
    const { rows } = await get();
    expect(rows).toHaveLength(2);
    const young = rows[0].patients.find((p: any) => p.birth_date === '2023-06-20');
    const answered = await post(`/imports/${visits.id}/rows`, {
      answers: [
        { row_id: rows[0].id, patient_id: young.id },
        { row_id: rows[1].id, patient_id: young.id },
      ],
    });
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({ saved: 2, failed: [] });
    expect((await get()).total).toBe(0);
    expect((await raw`select count(*)::int as n from clinic_visits where patient_id = ${young.id}`)[0].n).toBe(2);
  });
});

describe('editing a client or a patient the import created', () => {
  /** One client with every field filled in, through the real routes. */
  async function seedClient() {
    const res = await post('/clients', {
      name: 'María González',
      doc_type: 'dni',
      doc_number: '30111222',
      phone: '11 4444 4444',
      email: 'maria@example.com',
      address: 'Av. Siempre Viva 742',
      notes: 'paga a fin de mes',
    });
    expect(res.status).toBe(201);
    return (await res.json()).client.id as number;
  }

  it('changes only the field the edit names', async () => {
    const clientId = await seedClient();
    const res = await patch(`/clients/${clientId}`, { name: 'María G.' });
    expect(res.status).toBe(200);
    // Years of a record must not be lost to an edit that never mentioned those fields.
    expect((await res.json()).client).toMatchObject({
      name: 'María G.',
      doc_number: '30111222',
      phone: '11 4444 4444',
      email: 'maria@example.com',
      address: 'Av. Siempre Viva 742',
      notes: 'paga a fin de mes',
    });
  });

  it('still clears a field that is sent as null', async () => {
    const clientId = await seedClient();
    const res = await patch(`/clients/${clientId}`, { phone: null });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.client.phone).toBeNull();
    expect(body.client.email).toBe('maria@example.com');
  });

  it("keeps a patient's breed and microchip when only the weight is sent", async () => {
    const clientId = await seedClient();
    const created = await post('/patients', {
      client_id: clientId,
      name: 'Mango',
      species_key: 'dog',
      breed: 'Mestizo',
      microchip_id: '900111222333444',
      weight_kg: 28,
    });
    expect(created.status).toBe(201);
    const patientId = (await created.json()).patient.id;

    const res = await patch(`/patients/${patientId}`, { weight_kg: 29.5 });
    expect(res.status).toBe(200);
    expect((await res.json()).patient).toMatchObject({
      name: 'Mango',
      breed: 'Mestizo',
      microchip_id: '900111222333444',
      species_key: 'dog',
    });
  });
});

describe('correcting the column mapping', () => {
  it('re-reads every row from what the file said, without the file', async () => {
    const { id, body } = await read('Columna rara,Mascota\nFlorencia Gómez,Mango\n');
    expect(body.mapping['Columna rara']).toBeUndefined();

    fileState.bytes = null; // the file is NOT read again
    const res = await patch(`/imports/${id}`, {
      mapping: { 'Columna rara': 'client.name', Mascota: 'patient.name' },
    });
    expect(res.status).toBe(200);
    const rows = await raw`select * from clinic_import_rows where import_id = ${id}`;
    expect((rows[0] as any).parsed.client.name).toBe('Florencia Gómez');

    expect((await save(id)).status).toBe(202);
    const [client] = await raw`select name from clinic_clients`;
    expect(client.name).toBe('Florencia Gómez');
  });

  it('refuses to change the mapping once the file has been applied', async () => {
    const { id } = await read('Nombre propietario,Mascota\nAna,Luna\n');
    expect((await save(id)).status).toBe(202);
    const res = await patch(`/imports/${id}`, { mapping: { 'Nombre propietario': 'patient.name' } });
    expect(res.status).toBe(409);
  });
});

describe('an owner leaving (migration 0213)', () => {
  it('can delete a claimed pet, and the clinic simply loses the link', async () => {
    // 0210 said a patient is claimed EXACTLY when it points at a pet, while pet_id is ON DELETE SET NULL. Both
    // cannot hold: deleting the pet (or the account, which deletes the pet) failed the check, so an owner who had
    // claimed their pet could never leave. Apple requires account deletion to work.
    const { id } = await read('Nombre propietario,DNI,Mascota\nFlorencia Gómez,30111222,Mango\n');
    expect((await save(id)).status).toBe(202);
    const [patient] = await raw<{ id: number }[]>`select id from clinic_patients`;
    await raw`insert into pets (id, owner_user_id, name) values (9600, ${VET.profileId}, 'Mango')`;
    await raw`update clinic_patients set pet_id = 9600, claimed_at = now() where id = ${patient.id}`;

    await expect(raw`delete from pets where id = 9600`).resolves.toBeDefined();

    // The clinic keeps its own copy; only the link between the two is gone, and the row still reads as claimed.
    const [after] = await raw<{ pet_id: number | null; claimed_at: Date | null }[]>`
      select pet_id, claimed_at from clinic_patients where id = ${patient.id}
    `;
    expect(after.pet_id).toBeNull();
    expect(after.claimed_at).not.toBeNull();
  });

  it('still refuses to point at a pet without being claimed', async () => {
    const { id } = await read('Nombre propietario,DNI,Mascota\nFlorencia Gómez,30111222,Mango\n');
    expect((await save(id)).status).toBe(202);
    const [patient] = await raw<{ id: number }[]>`select id from clinic_patients`;
    await raw`insert into pets (id, owner_user_id, name) values (9601, ${VET.profileId}, 'Mango')`;
    await expect(
      raw`update clinic_patients set pet_id = 9601 where id = ${patient.id}`,
    ).rejects.toThrow(/clinic_patients_claim_check/);
  });

  it('keeps a patient whose owner has left, because leaving was their decision', async () => {
    const { id } = await read('Nombre propietario,DNI,Mascota\nFlorencia Gómez,30111222,Mango\n');
    expect((await save(id)).status).toBe(202);
    const [patient] = await raw<{ id: number }[]>`select id from clinic_patients`;
    await raw`insert into pets (id, owner_user_id, name) values (9602, ${VET.profileId}, 'Mango')`;
    await raw`update clinic_patients set pet_id = 9602, claimed_at = now() where id = ${patient.id}`;
    await raw`delete from pets where id = 9602`;

    const body = await (await post(`/imports/${id}/undo`)).json();
    expect(body.kept).toMatchObject({ total: 1, groups: [{ why: 'claimed', pets: [{ id: patient.id, name: 'Mango' }] }] });
    expect((await countsOf()).patients).toBe(1);
  });
});

describe('two histories can never land on one pet (migration 0214)', () => {
  it('refuses a second patient of the same clinic pointing at one pet', async () => {
    const { id } = await read(
      'Nombre propietario,DNI,Mascota\n' + 'Ana,30111222,Luna\n' + 'Beto,27999888,Rocky\n',
    );
    expect((await save(id)).status).toBe(202);
    const patients = await raw<{ id: number }[]>`select id from clinic_patients order by id`;
    await raw`insert into pets (id, owner_user_id, name) values (9700, ${VET.profileId}, 'Luna')`;
    await raw`update clinic_patients set pet_id = 9700, claimed_at = now() where id = ${patients[0].id}`;

    // Rocky is not Luna. If a bug in the claim flow ever tried this, the database says no.
    await expect(
      raw`update clinic_patients set pet_id = 9700, claimed_at = now() where id = ${patients[1].id}`,
    ).rejects.toThrow(/uq_clinic_patients_pet/);
  });

  it('still lets ANOTHER clinic claim the same pet in its own file', async () => {
    const { id } = await read('Nombre propietario,DNI,Mascota\nAna,30111222,Luna\n');
    expect((await save(id)).status).toBe(202);
    const [mine] = await raw<{ id: number }[]>`select id from clinic_patients`;
    await raw`insert into pets (id, owner_user_id, name) values (9701, ${VET.profileId}, 'Luna')`;
    await raw`update clinic_patients set pet_id = 9701, claimed_at = now() where id = ${mine.id}`;

    // The same dog, seen by a second clinic: two copies, both claimed by the one owner.
    await seedUser(raw, { authUserId: 7003, profileId: 7003, username: 'segundavet' });
    await seedProviderWithStaff(raw, {
      providerId: 7300,
      ownerUserProfileId: 7003,
      staffUserProfileId: 7003,
      slug: 'segunda-clinica',
      staffRole: 'owner',
    });
    await raw`insert into clinic_clients (id, provider_id, name) values (7400, 7300, 'Ana')`;
    await expect(
      raw`
        insert into clinic_patients (provider_id, client_id, name, pet_id, claimed_at)
        values (7300, 7400, 'Luna', 9701, now())
      `,
    ).resolves.toBeDefined();
  });
});

describe('one clinic can never reach another’s file', () => {
  it('refuses to read, commit or undo an import that belongs to a different business', async () => {
    const { id } = await read('Nombre propietario,Mascota\nAna,Luna\n');

    // A second clinic, with its own staff member, asking for the first clinic's import.
    await seedUser(raw, { authUserId: 7002, profileId: 7002, username: 'otherevet' });
    await seedProviderWithStaff(raw, {
      providerId: 7200,
      ownerUserProfileId: 7002,
      staffUserProfileId: 7002,
      slug: 'otra-clinica',
      staffRole: 'owner',
    });
    authState.session = { user: { id: 7002 } };

    const get = await api.request(`/providers/7200/clinic/imports/${id}`);
    expect(get.status).toBe(404);
    const commit = await api.request(`/providers/7200/clinic/imports/${id}/commit`, { method: 'POST' });
    expect(commit.status).toBe(404);
    const undo = await api.request(`/providers/7200/clinic/imports/${id}/undo`, { method: 'POST' });
    expect(undo.status).toBe(404);
    // And not by claiming to be the first clinic either.
    const direct = await api.request(`/providers/${PROVIDER_ID}/clinic/imports/${id}`);
    expect(direct.status).toBe(403);
  });
});
