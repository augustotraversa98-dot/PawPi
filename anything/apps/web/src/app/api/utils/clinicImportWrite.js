// Writing the rows of a reviewed import into the clinic's file.
//
// A row used to cost five or more round trips to a database in another region: a full file would have taken over an
// hour and one batch longer than a request may last. So a batch is PLANNED in memory (ImportIndex decides who is who,
// ids are reserved up front) and written in a handful of statements, whatever its size.
//
// One bad row must not cost the rest: a batch the database refuses is rolled back to its savepoint and tried again in
// halves, until only the bad row is left. It is reported by number and reason, and everything else is written.

import sql from "@/app/api/utils/sql";
import { withSavepoint } from "@/app/api/utils/requestContext";
import { AMBIGUOUS, ImportIndex, normalize, pastDay, whoIs } from "@/app/api/utils/clinicImportMatch";
import { wallClockIn } from "@/app/api/utils/calendarEntries";
import { isUpcoming } from "@/app/api/utils/clinicImportMapping";
import { APPOINTMENT_MINUTES, entryNotes } from "@/app/api/utils/clinicAppointments";

const TABLES = {
  clients: "clinic_clients",
  patients: "clinic_patients",
  visits: "clinic_visits",
  treatments: "clinic_treatments",
  entries: "provider_calendar_entries",
  appointments: "clinic_appointments",
};
const tally = () => ({ clients: 0, patients: 0, visits: 0, treatments: 0, appointments: 0 });
const json = (value) => JSON.stringify(value);

class RowProblem extends Error {}

/**
 * What a failed row is allowed to say back. NEVER the driver's own message: it quotes the row's own values, column
 * lists and constraint names, and this answer is read by every staff member of the clinic. The full error goes to our
 * logs instead.
 */
function failureReason(error) {
  if (error instanceof RowProblem) return error.message;
  if (error instanceof RangeError) return "date_invalid";
  const reasons = {
    22007: "date_invalid",
    22008: "date_invalid",
    22001: "value_too_long",
    "22P02": "value_unreadable",
    23502: "value_required",
    23503: "missing_reference",
    23505: "duplicate",
    23514: "value_refused",
  };
  return reasons[error?.code] ?? "row_failed";
}

// The same consultation, or two on one day? Equal words, or a side that says nothing, is the same one; anything else is
// kept as a second visit, because losing one is worse.
const VISIT_WORDS = ["reason", "exam", "diagnosis", "plan", "notes"];
const sameVisit = (a, b) => VISIT_WORDS.every((key) => !a[key] || !b[key] || normalize(a[key]) === normalize(b[key]));
const sameDose = (a, b) => !a.lot || !b.lot || normalize(a.lot) === normalize(b.lot);
const put = (map, key, value) => (map.has(key) ? map.get(key).push(value) : map.set(key, [value]));

/** Everything the clinic already has that a row could be about. */
export async function loadClinic(providerId, importId) {
  const index = new ImportIndex();
  const clients = await sql`
    SELECT id, name, doc_number, email, phone, external_ref, import_id FROM clinic_clients
    WHERE provider_id = ${providerId} AND deleted_at IS NULL ORDER BY id`;
  for (const c of clients) index.addClient(c.id, c, { sameFile: String(c.import_id) === String(importId) });
  const patients = await sql`
    SELECT id, client_id, name, microchip_id, external_ref, species_key, birth_date::text AS birth_date,
      deceased_on::text AS deceased_on
    FROM clinic_patients
    WHERE provider_id = ${providerId} AND deleted_at IS NULL ORDER BY id`;
  const owners = new Map();
  for (const p of patients) {
    index.addPatient(p.id, p.client_id, p);
    owners.set(p.id, p.client_id);
  }
  const services = await sql`SELECT id, name FROM provider_services WHERE provider_id = ${providerId}`;
  return {
    index,
    owners,
    services: new Map(services.map((s) => [normalize(s.name), s.id])),
  };
}

/** Decide what one row adds. Ids of new things are the negative numbers of `plan.next`, until they are reserved. */
function planRow(row, plan, clinic, now) {
  const parsed = row.parsed ?? {};
  const choice = row.choice ?? {}; // what a person answered about a row that fitted two
  const proposed = row.proposed ?? {};
  const { index } = clinic;
  const add = (kind, value) => {
    const id = (plan.next -= 1);
    plan.new[kind].push({ ...value, id });
    return id;
  };

  const patient = parsed.patient && { ...parsed.patient, species_key: proposed.species_key ?? null };
  const on = pastDay(parsed, now);
  const who = chosen(clinic, choice, parsed.client, patient, on, plan) ?? whoIs(index, parsed.client, patient, on);
  let clientId = who.client;
  if (clientId === AMBIGUOUS) throw new RowProblem("two_clients_match");
  if (parsed.client?.name) {
    if (clientId === null) {
      clientId = add("clients", parsed.client);
      index.addClient(clientId, parsed.client);
    } else {
      plan.fill.clients.push({ ...parsed.client, id: clientId });
      plan.reused.clients.add(clientId);
      index.learnClient(clientId, parsed.client);
    }
  }

  let patientId = who.patient;
  if (patientId === AMBIGUOUS) throw new RowProblem("two_patients_match");
  if (patient && patientId === null) {
    if (!patient.name) throw new RowProblem("patient_not_found");
    if (parsed.client && clientId === null) throw new RowProblem("client_not_found");
    patientId = add("patients", { ...patient, client_id: clientId });
    index.addPatient(patientId, clientId, patient);
  } else if (patientId !== null) {
    if (patient.name) plan.fill.patients.push({ ...patient, id: patientId });
    plan.reused.patients.add(patientId);
  }

  if (choice.is_new) plan.made.set(newKey(parsed.client, patient), { client: clientId, patient: patientId });

  const done = { id: row.id, client: clientId, patient: patientId, visit: null, treatment: null, appointment: null };
  if (patientId !== null) {
    for (const [kind, list] of [["condition", patient?.conditions], ["allergy", patient?.allergies]]) {
      for (const name of list ?? []) plan.new.alerts.push({ patient_id: patientId, kind, name });
    }
    if (parsed.visit?.visit_date) {
      done.visit = { patient_id: patientId, ...parsed.visit, visit_type: proposed.visit_type ?? null, body_systems: proposed.body_systems ?? [] };
    }
    if (parsed.treatment?.name) {
      const kind = parsed.treatment.kind ?? "other";
      done.treatment = {
        patient_id: patientId,
        ...parsed.treatment,
        kind,
        vaccine_key: kind === "vaccine" ? proposed.vaccine_key ?? null : null,
      };
    }
  }
  if (parsed.appointment?.date) {
    const upcoming = isUpcoming(parsed.appointment, now);
    done.appointment = {
      client_id: clientId,
      patient_id: patientId,
      ...parsed.appointment,
      minutes: parsed.appointment.minutes ?? APPOINTMENT_MINUTES,
      on_calendar: upcoming && Boolean(parsed.appointment.time),
      who: { client: parsed.client ?? {}, pet: patient?.name ?? null, species: proposed.species_key ?? null },
    };
  }
  plan.rows.push(done);
}

const newKey = (client, patient) =>
  [client?.name, client?.doc_number, patient?.name, patient?.species_key, patient?.birth_date].map(normalize).join("|");

/** A person said who it is: that is the answer, whatever the row's own words fit. */
function chosen({ index, owners }, choice, client, patient, on, plan) {
  if (choice.patient_id) {
    if (!owners.has(choice.patient_id)) throw new RowProblem("patient_not_found");
    return { client: owners.get(choice.patient_id), patient: choice.patient_id };
  }
  if (choice.client_id) {
    if (!index.hasClient(choice.client_id)) throw new RowProblem("client_not_found");
    return { client: choice.client_id, patient: patient ? index.findPatient(choice.client_id, patient, on) : null };
  }
  if (!choice.is_new) return null;
  // "It's a new one", said of four rows about the same Coco, is one new Coco.
  const made = plan.made.get(newKey(client, patient));
  if (made) return made;
  // A new animal of the same person when the person is clear; otherwise both are new.
  const owner = index.findClient(client);
  return { client: owner === AMBIGUOUS ? null : owner, patient: null };
}

/** Reserve real ids, so every row knows its people and animals before anything is written. */
async function reserveIds(counts) {
  const wanted = Object.entries(counts).filter(([, n]) => n > 0);
  const out = {};
  if (wanted.length === 0) return out;
  const rows = await sql`
    SELECT w.kind, nextval(pg_get_serial_sequence(w.tbl, 'id'))::int AS id
    FROM unnest(${wanted.map(([kind]) => kind)}::text[], ${wanted.map(([kind]) => TABLES[kind])}::text[],
                ${wanted.map(([, n]) => n)}::int[]) AS w(kind, tbl, n), generate_series(1, w.n)`;
  for (const { kind, id } of rows) (out[kind] ??= []).push(id);
  return out;
}

async function writeBatch(rows, ctx) {
  const { providerId, importId, userId, clinic, now, timeZone } = ctx;
  const plan = {
    next: ctx.next,
    new: { clients: [], patients: [], alerts: [] },
    fill: { clients: [], patients: [] },
    reused: { clients: new Set(), patients: new Set() },
    made: new Map(ctx.made),
    rows: [],
  };
  for (const row of rows) planRow(row, plan, clinic, now);

  // ── what the history already has ──
  const touched = [...new Set(plan.rows.map((r) => r.patient).filter((id) => id !== null && id > 0))];
  const visits = new Map();
  const doses = new Map();
  if (touched.length > 0) {
    for (const v of await sql`
      SELECT id, patient_id, visit_date::text AS visit_date, reason, exam, diagnosis, plan, notes FROM clinic_visits
      WHERE provider_id = ${providerId} AND patient_id = ANY(${touched}::int[]) AND deleted_at IS NULL`)
      put(visits, `${v.patient_id}|${v.visit_date}`, v);
    for (const t of await sql`
      SELECT id, patient_id, name, given_on::text AS given_on, lot FROM clinic_treatments
      WHERE provider_id = ${providerId} AND patient_id = ANY(${touched}::int[]) AND deleted_at IS NULL`)
      put(doses, `${t.patient_id}|${normalize(t.name)}|${t.given_on}`, t);
  }
  const bookings = new Map();
  const days = [...new Set(plan.rows.map((r) => r.appointment?.date).filter(Boolean))];
  const bookingKey = (a) => `${a.patient_id ?? `c${a.client_id}`}|${a.date}|${a.time ?? ""}`;
  if (days.length > 0) {
    for (const a of await sql`
      SELECT id, client_id, patient_id, appointment_date::text AS date,
             to_char(starts_at AT TIME ZONE ${timeZone}, 'HH24:MI') AS time
      FROM clinic_appointments
      WHERE provider_id = ${providerId} AND appointment_date = ANY(${days}::date[]) AND deleted_at IS NULL`)
      bookings.set(bookingKey(a), a);
  }

  const fresh = { visits: [], treatments: [], appointments: [], entries: [] };
  const reused = { ...tally(), clients: plan.reused.clients.size, patients: plan.reused.patients.size };
  const settle = (kind, found, value) => {
    if (found) reused[kind] += 1;
    else fresh[kind].push(value);
    return found ?? value;
  };
  for (const row of plan.rows) {
    if (row.visit) {
      const key = `${row.visit.patient_id}|${row.visit.visit_date}`;
      const value = settle("visits", (visits.get(key) ?? []).find((v) => sameVisit(v, row.visit)), row.visit);
      if (value === row.visit) put(visits, key, value);
      row.visit = value;
    }
    if (row.treatment) {
      const key = `${row.treatment.patient_id}|${normalize(row.treatment.name)}|${row.treatment.given_on ?? null}`;
      const value = settle("treatments", (doses.get(key) ?? []).find((t) => sameDose(t, row.treatment)), row.treatment);
      if (value === row.treatment) {
        put(doses, key, value);
        value.visit = row.visit;
      }
      row.treatment = value;
    }
    if (row.appointment) {
      const key = bookingKey(row.appointment);
      const value = settle("appointments", bookings.get(key), row.appointment);
      if (value === row.appointment) {
        bookings.set(key, value);
        if (value.on_calendar) fresh.entries.push(value);
      }
      row.appointment = value;
    }
  }

  // ── real ids in place of the negative ones ──
  const ids = await reserveIds({
    clients: plan.new.clients.length,
    patients: plan.new.patients.length,
    visits: fresh.visits.length,
    treatments: fresh.treatments.length,
    appointments: fresh.appointments.length,
    entries: fresh.entries.length,
  });
  const real = new Map();
  for (const kind of ["clients", "patients"]) plan.new[kind].forEach((value, i) => real.set(value.id, ids[kind][i]));
  const idOf = (id) => (id === null || id === undefined ? null : real.get(id) ?? id);
  fresh.entries.forEach((value, i) => (value.entry_id = ids.entries[i]));
  for (const kind of ["visits", "treatments", "appointments"]) {
    fresh[kind].forEach((value, i) => {
      value.id = ids[kind][i];
      value.patient_id = idOf(value.patient_id);
      if (kind === "appointments") value.client_id = idOf(value.client_id);
    });
  }

  // ── the writes ──
  if (plan.new.clients.length > 0) {
    const list = plan.new.clients.map((c) => ({ ...c, id: idOf(c.id) }));
    await sql`
      INSERT INTO clinic_clients (id, provider_id, name, doc_type, doc_number, phone, email, address, notes, balance_note,
                                  external_ref, source, import_id, created_by_user_id)
      SELECT v.id, ${providerId}, v.name, v.doc_type, v.doc_number, v.phone, v.email, v.address, v.notes, v.balance_note,
             v.external_ref, 'import', ${importId}, ${userId}
      FROM jsonb_to_recordset(${json(list)}::text::jsonb) AS v(id int, name text, doc_type text, doc_number text, phone text,
             email text, address text, notes text, balance_note text, external_ref text)`;
  }
  if (plan.new.patients.length > 0) {
    const list = plan.new.patients.map((p) => ({ ...p, id: idOf(p.id), client_id: idOf(p.client_id) }));
    await sql`
      INSERT INTO clinic_patients (id, provider_id, client_id, name, species, species_key, breed, sex, birth_date, weight_kg,
                                   colour, microchip_id, neutered, notes, internal_notes, external_ref, deceased_on,
                                   deceased_note, source, import_id, created_by_user_id)
      SELECT v.id, ${providerId}, v.client_id, v.name, v.species, v.species_key, v.breed, v.sex, v.birth_date, v.weight_kg,
             v.colour, v.microchip_id, v.neutered, v.notes, v.internal_notes, v.external_ref, v.deceased_on,
             v.deceased_note, 'import', ${importId}, ${userId}
      FROM jsonb_to_recordset(${json(list)}::text::jsonb) AS v(id int, client_id int, name text, species text,
             species_key text, breed text, sex text, birth_date date, weight_kg numeric, colour text, microchip_id text,
             neutered boolean, notes text, internal_notes text, external_ref text, deceased_on date, deceased_note text)`;
  }
  // A later file often knows more about somebody already here. Only blanks are filled: nothing the clinic has is changed.
  const blanks = (kind, fields) => {
    const merged = new Map();
    for (const value of plan.fill[kind]) {
      const id = idOf(value.id);
      const known = merged.get(id) ?? {};
      for (const field of fields) known[field] ??= value[field] ?? undefined;
      merged.set(id, known);
    }
    return [...merged].filter(([, v]) => Object.values(v).some((x) => x !== undefined)).map(([id, v]) => ({ id, ...v }));
  };
  const clientBlanks = blanks("clients", ["doc_type", "doc_number", "phone", "email", "address", "notes", "balance_note", "external_ref"]);
  if (clientBlanks.length > 0) {
    await sql`
      UPDATE clinic_clients c SET
        doc_type = CASE WHEN c.doc_number IS NULL THEN coalesce(v.doc_type, c.doc_type) ELSE c.doc_type END,
        doc_number = coalesce(c.doc_number, v.doc_number), phone = coalesce(c.phone, v.phone),
        email = coalesce(c.email, v.email), address = coalesce(c.address, v.address), notes = coalesce(c.notes, v.notes),
        balance_note = coalesce(c.balance_note, v.balance_note), external_ref = coalesce(c.external_ref, v.external_ref),
        updated_at = now()
      FROM jsonb_to_recordset(${json(clientBlanks)}::text::jsonb) AS v(id int, doc_type text, doc_number text, phone text,
             email text, address text, notes text, balance_note text, external_ref text)
      WHERE c.id = v.id AND c.provider_id = ${providerId}`;
  }
  const patientBlanks = blanks("patients", [
    "species", "species_key", "breed", "sex", "birth_date", "weight_kg", "colour", "microchip_id", "neutered", "notes",
    "external_ref", "deceased_on", "deceased_note",
  ]);
  // Private notes add up: each row may bring a consultation that had no date.
  for (const value of plan.fill.patients.filter((p) => p.internal_notes)) {
    const id = idOf(value.id);
    const blank = patientBlanks.find((b) => b.id === id) ?? { id };
    if (!patientBlanks.includes(blank)) patientBlanks.push(blank);
    blank.internal_notes = [...new Set([...(blank.internal_notes ?? "").split("\n"), ...value.internal_notes.split("\n")])]
      .filter(Boolean)
      .join("\n");
  }
  if (patientBlanks.length > 0) {
    await sql`
      UPDATE clinic_patients p SET
        species = coalesce(p.species, v.species), species_key = coalesce(p.species_key, v.species_key),
        breed = coalesce(p.breed, v.breed), sex = coalesce(p.sex, v.sex), birth_date = coalesce(p.birth_date, v.birth_date),
        weight_kg = coalesce(p.weight_kg, v.weight_kg), colour = coalesce(p.colour, v.colour),
        microchip_id = coalesce(p.microchip_id, v.microchip_id), neutered = coalesce(p.neutered, v.neutered),
        notes = coalesce(p.notes, v.notes),
        internal_notes = nullif(concat_ws(E'\\n', p.internal_notes, (
          SELECT string_agg(line, E'\\n') FROM unnest(string_to_array(v.internal_notes, E'\\n')) line
          WHERE strpos(coalesce(p.internal_notes, ''), line) = 0)), ''),
        deceased_on = coalesce(p.deceased_on, v.deceased_on), deceased_note = coalesce(p.deceased_note, v.deceased_note),
        external_ref = coalesce(p.external_ref, v.external_ref), updated_at = now()
      FROM jsonb_to_recordset(${json(patientBlanks)}::text::jsonb) AS v(id int, species text, species_key text, breed text,
             sex text, birth_date date, weight_kg numeric, colour text, microchip_id text, neutered boolean, notes text,
             internal_notes text, external_ref text, deceased_on date, deceased_note text)
      WHERE p.id = v.id AND p.provider_id = ${providerId}`;
  }
  if (plan.new.alerts.length > 0) {
    const list = plan.new.alerts.map((a) => ({ ...a, patient_id: idOf(a.patient_id) }));
    await sql`
      INSERT INTO clinic_patient_alerts (provider_id, patient_id, kind, name, source, import_id, created_by_user_id)
      SELECT ${providerId}, v.patient_id, v.kind, v.name, 'import', ${importId}, ${userId}
      FROM jsonb_to_recordset(${json(list)}::text::jsonb) AS v(patient_id int, kind text, name text)
      ON CONFLICT DO NOTHING`;
  }
  if (fresh.visits.length > 0) {
    await sql`
      INSERT INTO clinic_visits (id, provider_id, patient_id, visit_date, visit_type, body_systems, reason, exam, diagnosis,
                                 plan, notes, internal_notes, vet_name, source, import_id, created_by_user_id)
      SELECT v.id, ${providerId}, v.patient_id, v.visit_date, v.visit_type,
             coalesce((SELECT array_agg(s) FROM jsonb_array_elements_text(v.body_systems) s), '{}'), v.reason, v.exam,
             v.diagnosis, v.plan, v.notes, v.internal_notes, v.vet_name, 'import', ${importId}, ${userId}
      FROM jsonb_to_recordset(${json(fresh.visits)}::text::jsonb) AS v(id int, patient_id int, visit_date date,
             visit_type text, body_systems jsonb, reason text, exam text, diagnosis text, plan text, notes text,
             internal_notes text, vet_name text)`;
  }
  if (fresh.treatments.length > 0) {
    const list = fresh.treatments.map(({ visit, ...t }) => ({ ...t, visit_id: visit?.id ?? null }));
    await sql`
      INSERT INTO clinic_treatments (id, provider_id, patient_id, visit_id, kind, vaccine_key, name, given_on, next_due_on,
                                     lot, notes, internal_notes, source, import_id, created_by_user_id)
      SELECT v.id, ${providerId}, v.patient_id, v.visit_id, v.kind, v.vaccine_key, v.name, v.given_on, v.next_due_on, v.lot,
             v.notes, v.internal_notes, 'import', ${importId}, ${userId}
      FROM jsonb_to_recordset(${json(list)}::text::jsonb) AS v(id int, patient_id int, visit_id int, kind text,
             vaccine_key text, name text, given_on date, next_due_on date, lot text, notes text, internal_notes text)`;
  }
  if (fresh.appointments.length > 0) {
    if (fresh.entries.length > 0) {
      const list = fresh.entries.map((a) => {
        const serviceId = clinic.services.get(normalize(a.service)) ?? null;
        return {
          id: a.entry_id,
          date: a.date,
          time: a.time,
          minutes: a.minutes,
          client_name: a.who.client.name?.slice(0, 120) ?? null,
          client_email: a.who.client.email ?? null,
          client_phone: a.who.client.phone?.slice(0, 40) ?? null,
          pet_name: a.who.pet?.slice(0, 80) ?? null,
          pet_species: a.who.species,
          service_id: serviceId,
          notes: entryNotes(a, serviceId),
        };
      });
      await sql`
        INSERT INTO provider_calendar_entries (id, provider_id, kind, starts_at, ends_at, client_name, client_email,
                                               client_phone, pet_name, pet_species, service_id, notes, created_by_user_id)
        SELECT v.id, ${providerId}, 'appointment', (v.date + v.time) AT TIME ZONE ${timeZone},
               (v.date + v.time) AT TIME ZONE ${timeZone} + make_interval(mins => v.minutes), v.client_name, v.client_email,
               v.client_phone, v.pet_name, v.pet_species, v.service_id, v.notes, ${userId}
        FROM jsonb_to_recordset(${json(list)}::text::jsonb) AS v(id int, date date, time time, minutes int, client_name text,
               client_email text, client_phone text, pet_name text, pet_species text, service_id int, notes text)`;
    }
    await sql`
      INSERT INTO clinic_appointments (id, provider_id, client_id, patient_id, appointment_date, starts_at, ends_at, service,
                                       status, vet_name, notes, calendar_entry_id, source, import_id, created_by_user_id,
                                       external_number)
      SELECT v.id, ${providerId}, v.client_id, v.patient_id, v.date, (v.date + v.time) AT TIME ZONE ${timeZone},
             (v.date + v.time) AT TIME ZONE ${timeZone} + make_interval(mins => v.minutes), v.service, v.status, v.vet_name,
             v.notes, v.entry_id, 'import', ${importId}, ${userId}, v.number
      FROM jsonb_to_recordset(${json(fresh.appointments)}::text::jsonb) AS v(id int, client_id int, patient_id int, date date,
             time time, minutes int, service text, status text, vet_name text, notes text, entry_id int,
             number text)`;
  }
  const done = plan.rows.map((r) => ({
    id: r.id,
    client: idOf(r.client),
    patient: idOf(r.patient),
    visit: r.visit?.id ?? null,
    treatment: r.treatment?.id ?? null,
    appointment: r.appointment?.id ?? null,
  }));
  await sql`
    UPDATE clinic_import_rows r SET status = 'imported', clinic_client_id = v.client, clinic_patient_id = v.patient,
      clinic_visit_id = v.visit, clinic_treatment_id = v.treatment, clinic_appointment_id = v.appointment, updated_at = now()
    FROM jsonb_to_recordset(${json(done)}::text::jsonb) AS v(id int, client int, patient int, visit int, treatment int, appointment int)
    WHERE r.id = v.id AND r.provider_id = ${providerId}`;

  return {
    real,
    made: new Map([...plan.made].map(([key, who]) => [key, { client: idOf(who.client), patient: idOf(who.patient) }])),
    next: plan.next,
    written: {
      clients: plan.new.clients.length,
      patients: plan.new.patients.length,
      visits: fresh.visits.length,
      treatments: fresh.treatments.length,
      appointments: fresh.appointments.length,
    },
    reused,
  };
}

/**
 * Write these rows of one import. Returns { written, reused, failed: [{ row, reason }] }.
 * `now` is the clinic's own { date, time }: what is still to come goes in the calendar, what is past does not.
 */
export async function writeImportRows({ providerId, importId, userId, rows, now, timeZone }) {
  const ctx = { providerId, importId, userId, now, timeZone, next: 0, made: new Map(), clinic: await loadClinic(providerId, importId) };
  const written = tally();
  const reused = tally();
  const failed = [];

  const attempt = async (part) => {
    const mark = ctx.clinic.index.mark();
    try {
      const result = await withSavepoint(() => writeBatch(part, ctx));
      ctx.next = result.next;
      ctx.made = result.made;
      ctx.clinic.index.rename(result.real);
      for (const key of Object.keys(written)) {
        written[key] += result.written[key];
        reused[key] += result.reused[key];
      }
    } catch (error) {
      ctx.clinic.index.undoTo(mark);
      if (part.length > 1) {
        const half = Math.ceil(part.length / 2);
        await attempt(part.slice(0, half));
        await attempt(part.slice(half));
        return;
      }
      if (!(error instanceof RowProblem)) {
        console.error("[clinic import] row failed", {
          importId,
          row: part[0].row_number,
          code: error?.code ?? null,
          message: error?.message,
        });
      }
      const reason = failureReason(error);
      failed.push({ row: part[0].row_number, reason });
      await sql`
        UPDATE clinic_import_rows SET status = 'failed', updated_at = now(),
          -- Why, beside what the reader already noted: the list of rows left out is built from here.
          issues = (SELECT coalesce(jsonb_agg(i), '[]'::jsonb) FROM jsonb_array_elements(issues) i WHERE i->>'field' <> 'row')
                   || jsonb_build_array(jsonb_build_object('field', 'row', 'code', ${reason}::text))
        WHERE id = ${part[0].id} AND provider_id = ${providerId}`;
    }
  };
  if (rows.length > 0) await attempt(rows);
  return { written, reused, failed };
}

/** The clinic's own clock: { timeZone, date: "YYYY-MM-DD", time: "HH:MM" }. What is still to come is decided by it. */
export async function clinicNow(providerId) {
  const [row] = await sql`SELECT time_zone FROM providers WHERE id = ${providerId}`;
  const timeZone = row?.time_zone || "America/Argentina/Buenos_Aires";
  const { date, time } = wallClockIn(new Date(), timeZone);
  return { timeZone, date, time: time.slice(0, 5) };
}
