import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { streamingConfig } from "@/app/api/utils/smartEntry/streaming";
import { isRecordId } from "@/app/api/utils/sharedWrites";
import { visitStaffGate } from "@/app/api/utils/visitAccess";
import {
  cleanBlock,
  cleanEmail,
  cleanLine,
  isMissingVisitTable,
  loadBusinessSummary,
  normalizeSummary,
  presentForBusiness,
  summarizeVisit,
  visitsUnavailableResponse,
  VISIT_LIMITS,
} from "@/app/api/utils/visitSummaries";

// /api/providers/[id]/visit-summaries — Vet Voice in the business app (migration 0202).
//
// GET  → { live, summarize, today: [patient…], summaries: [summary…] }
//   live / summarize: whether recording (AssemblyAI live) and the Claude summary are switched on, so the app shows every
//   option on its first frame. today: who is booked TODAY (the business's own day): PawPi bookings (a linked pet) and
//   hand-added appointments (client details typed by the business). summaries: drafts first, then the latest 40.
//   Booking context only: names, species, time, service. No medical table is read.
//
// POST { transcript?, language?, appointment_id? | calendar_entry_id? | client_name?, client_email?, pet_name?,
//        pet_species? } → 201 { summary, degraded }
//   Saves a DRAFT and, when there is a transcript, asks Claude for the summary first. Claude failing never loses the
//   visit: the draft is saved with the transcript and empty sections (degraded: true), and the vet can retry or write.
//   appointment_id must be one of THIS business's bookings: the pet and its owner come from the booking, never the body.
//
// Any active staff of a vet business. The summary is rate limited (visit_summary_*, checked before the model call).
// Neither the transcript nor the summary is ever logged.

const OPEN_BOOKING = ["requested", "confirmed", "completed"];

const timeOf = (value, tz) => {
  if (!value) return null;
  try {
    return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(
      new Date(value),
    );
  } catch {
    return null;
  }
};

async function providerZone(providerId) {
  const rows = await sql`SELECT time_zone FROM providers WHERE id = ${providerId} LIMIT 1`;
  return rows[0]?.time_zone || "America/Argentina/Buenos_Aires";
}

async function todaysPatients(providerId, tz) {
  const bookings = await sql`
    SELECT va.id AS appointment_id, va.pet_id, va.appointment_time, va.start_at,
           p.name AS pet_name, p.species AS pet_species,
           NULLIF(BTRIM(up.full_name), '') AS owner_name,
           s.name AS service_name,
           (SELECT vs.id FROM vet_visit_summaries vs
             WHERE vs.appointment_id = va.id AND vs.provider_id = va.provider_id AND vs.deleted_at IS NULL
             ORDER BY vs.id DESC LIMIT 1) AS summary_id
    FROM vet_appointments va
    LEFT JOIN pets p ON p.id = va.pet_id
    LEFT JOIN user_profiles up ON up.id = va.owner_user_id
    LEFT JOIN provider_services s ON s.id = va.service_id
    WHERE va.provider_id = ${providerId}
      AND va.deleted_at IS NULL
      AND va.booking_status = ANY(${OPEN_BOOKING})
      AND COALESCE((va.start_at AT TIME ZONE ${tz})::date, va.appointment_date) = (now() AT TIME ZONE ${tz})::date
    ORDER BY COALESCE(va.start_at, va.appointment_date::timestamp + COALESCE(va.appointment_time, '00:00')::time), va.id
    LIMIT 60
  `;
  let entries = [];
  try {
    entries = await withSavepoint(
      () => sql`
        SELECT e.id AS calendar_entry_id, e.starts_at, e.client_name, e.pet_name, e.pet_species,
               (e.client_email IS NOT NULL AND e.client_email <> '') AS has_email,
               s.name AS service_name,
               (SELECT vs.id FROM vet_visit_summaries vs
                 WHERE vs.calendar_entry_id = e.id AND vs.provider_id = e.provider_id AND vs.deleted_at IS NULL
                 ORDER BY vs.id DESC LIMIT 1) AS summary_id
        FROM provider_calendar_entries e
        LEFT JOIN provider_services s ON s.id = e.service_id
        WHERE e.provider_id = ${providerId}
          AND e.kind = 'appointment'
          AND e.deleted_at IS NULL
          AND (e.starts_at AT TIME ZONE ${tz})::date = (now() AT TIME ZONE ${tz})::date
        ORDER BY e.starts_at, e.id
        LIMIT 60
      `,
    );
  } catch (e) {
    // Hand-added appointments are missing until 0174 is applied: the bookings still list.
    if (e?.code !== "42P01") throw e;
  }
  const list = [
    ...bookings.map((b) => ({
      key: `booking-${b.appointment_id}`,
      kind: "booking",
      appointment_id: b.appointment_id,
      pet_id: b.pet_id,
      pet_name: b.pet_name ?? null,
      pet_species: b.pet_species ?? null,
      client_name: b.owner_name ?? null,
      service_name: b.service_name ?? null,
      time: b.start_at ? timeOf(b.start_at, tz) : b.appointment_time ? String(b.appointment_time).slice(0, 5) : null,
      summary_id: b.summary_id ?? null,
    })),
    ...entries.map((e) => ({
      key: `entry-${e.calendar_entry_id}`,
      kind: "entry",
      calendar_entry_id: e.calendar_entry_id,
      pet_name: e.pet_name ?? null,
      pet_species: e.pet_species ?? null,
      client_name: e.client_name ?? null,
      has_email: Boolean(e.has_email),
      service_name: e.service_name ?? null,
      time: timeOf(e.starts_at, tz),
      summary_id: e.summary_id ?? null,
    })),
  ];
  return list.sort((a, b) => String(a.time ?? "99").localeCompare(String(b.time ?? "99")));
}

async function GET(request, ctx) {
  try {
    const gate = await visitStaffGate(ctx.params);
    if (gate instanceof Response) return gate;
    const tz = await providerZone(gate.providerId);
    let rows;
    try {
      rows = await withSavepoint(
        () => sql`
          SELECT s.*, p.name AS linked_pet_name, p.species AS linked_pet_species,
                 NULLIF(BTRIM(up.full_name), '') AS linked_owner_name,
                 (up.email IS NOT NULL AND up.email <> '') AS owner_has_email
          FROM vet_visit_summaries s
          LEFT JOIN pets p ON p.id = s.pet_id
          LEFT JOIN user_profiles up ON up.id = s.owner_user_id
          WHERE s.provider_id = ${gate.providerId} AND s.deleted_at IS NULL
          ORDER BY (s.status = 'draft') DESC, s.created_at DESC, s.id DESC
          LIMIT 40
        `,
      );
    } catch (e) {
      if (isMissingVisitTable(e)) return visitsUnavailableResponse();
      throw e;
    }
    const today = await todaysPatients(gate.providerId, tz);
    return Response.json({
      live: streamingConfig() != null,
      summarize: anthropicConfig() != null,
      today,
      // The list never carries the transcripts (they are long): the editor reads one summary at a time.
      summaries: rows.map((r) => {
        const { transcript: _t, ...rest } = presentForBusiness(r);
        return rest;
      }),
    });
  } catch (error) {
    console.error(`[visit-summaries] list failed (${error?.name || "Error"})`);
    return Response.json({ error: "Failed to load visits" }, { status: 500 });
  }
}

// Step 1 (in a request transaction): who, which patient, and may the summary be paid for.
const preparePost = withRequestContext(async (request, ctx) => {
  const gate = await visitStaffGate(ctx.params);
  if (gate instanceof Response) return gate;
  const body = (await request.json().catch(() => null)) ?? {};
  if (typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "Bad request" }, { status: 400 });

  if (typeof body.transcript === "string" && body.transcript.length > VISIT_LIMITS.transcriptChars + 1000) {
    return Response.json({ error: "That recording is too long", code: "too_long" }, { status: 413 });
  }
  const transcript = typeof body.transcript === "string" ? cleanBlock(body.transcript, VISIT_LIMITS.transcriptChars) : "";
  const language = body.language === "en" ? "en" : "es";
  const appointmentId = body.appointment_id == null ? null : isRecordId(body.appointment_id) ? Number(body.appointment_id) : -1;
  const entryId = body.calendar_entry_id == null ? null : isRecordId(body.calendar_entry_id) ? Number(body.calendar_entry_id) : -1;
  if (appointmentId === -1 || entryId === -1 || (appointmentId && entryId)) {
    return Response.json({ error: "Pick one patient", code: "bad_patient" }, { status: 400 });
  }

  // Who the visit was with. A booking: the pet and owner come from THIS business's booking, never from the body.
  const link = { pet_id: null, owner_user_id: null, appointment_id: null, calendar_entry_id: null };
  let names = {
    client_name: cleanLine(body.client_name, VISIT_LIMITS.nameChars),
    client_email: cleanEmail(body.client_email),
    pet_name: cleanLine(body.pet_name, VISIT_LIMITS.nameChars),
    pet_species: cleanLine(body.pet_species, VISIT_LIMITS.speciesChars),
  };
  if (typeof body.client_email === "string" && body.client_email.trim() && !names.client_email) {
    return Response.json({ error: "That email doesn't look right", code: "bad_email" }, { status: 400 });
  }
  let prompt = { petName: names.pet_name, species: names.pet_species };
  if (appointmentId) {
    const rows = await sql`
      SELECT va.id, va.pet_id, va.owner_user_id, p.name AS pet_name, p.species AS pet_species
      FROM vet_appointments va
      LEFT JOIN pets p ON p.id = va.pet_id
      WHERE va.id = ${appointmentId} AND va.provider_id = ${gate.providerId} AND va.deleted_at IS NULL
      LIMIT 1
    `;
    const b = rows[0];
    if (!b) return Response.json({ error: "That appointment isn't on your calendar", code: "bad_patient" }, { status: 404 });
    Object.assign(link, { pet_id: b.pet_id, owner_user_id: b.owner_user_id, appointment_id: b.id });
    names = { client_name: null, client_email: null, pet_name: null, pet_species: null };
    prompt = { petName: b.pet_name ?? null, species: b.pet_species ?? null };
  } else if (entryId) {
    let entry;
    try {
      const rows = await withSavepoint(
        () => sql`
          SELECT id, client_name, client_email, pet_name, pet_species
          FROM provider_calendar_entries
          WHERE id = ${entryId} AND provider_id = ${gate.providerId} AND kind = 'appointment' AND deleted_at IS NULL
          LIMIT 1
        `,
      );
      entry = rows[0];
    } catch (e) {
      if (e?.code !== "42P01") throw e;
    }
    if (!entry) return Response.json({ error: "That appointment isn't on your calendar", code: "bad_patient" }, { status: 404 });
    link.calendar_entry_id = entry.id;
    // What the vet typed now wins over what the calendar entry says.
    names = {
      client_name: names.client_name ?? cleanLine(entry.client_name, VISIT_LIMITS.nameChars),
      client_email: names.client_email ?? cleanEmail(entry.client_email),
      pet_name: names.pet_name ?? cleanLine(entry.pet_name, VISIT_LIMITS.nameChars),
      pet_species: names.pet_species ?? cleanLine(entry.pet_species, VISIT_LIMITS.speciesChars),
    };
    prompt = { petName: names.pet_name, species: names.pet_species };
  }

  // The summary is paid: rate limited BEFORE the model call. Over the limit → the draft is still saved.
  let mayPay = false;
  if (transcript) {
    const limited =
      (await enforceRateLimit("visit_summary", request, { userId: gate.userId })) ||
      (await enforceRateLimit("visit_summary_daily", request, { userId: gate.userId })) ||
      (await enforceRateLimit("visit_summary_all_daily", request, { subject: "visit-summary:all" }));
    mayPay = !limited;
  }
  return { gate, transcript, language, link, names, prompt, mayPay };
});

// Step 3 (a new request transaction): save the draft.
const saveDraft = (draft) =>
  withRequestContext(async () => {
    const { gate, link, names, transcript, language, summary } = draft;
    let created;
    try {
      created = await withSavepoint(
        async () => sql`
          INSERT INTO vet_visit_summaries (
            provider_id, created_by_user_id, visit_date,
            pet_id, owner_user_id, appointment_id, calendar_entry_id,
            client_name, client_email, pet_name, pet_species,
            transcript, language, summary, status
          ) VALUES (
            ${gate.providerId}, ${gate.userId},
            (now() AT TIME ZONE ${await providerZone(gate.providerId)})::date,
            ${link.pet_id}, ${link.owner_user_id}, ${link.appointment_id}, ${link.calendar_entry_id},
            ${names.client_name}, ${names.client_email}, ${names.pet_name}, ${names.pet_species},
            ${transcript || null}, ${language}, ${JSON.stringify(summary)}::jsonb, 'draft'
          )
          RETURNING id
        `,
      );
    } catch (e) {
      if (isMissingVisitTable(e)) return visitsUnavailableResponse();
      throw e;
    }
    return { row: await loadBusinessSummary(gate.providerId, created[0].id) };
  });

async function POST(request, ctx) {
  const started = Date.now();
  const log = (outcome, facts = {}) =>
    console.log(`[visit-summaries] create ${JSON.stringify({ outcome, ...facts, ms: Date.now() - started })}`);
  try {
    const prepared = await preparePost(request, ctx);
    if (prepared instanceof Response) {
      log(`refused_${prepared.status}`);
      return prepared;
    }
    // Step 2 (no transaction held while Claude writes, up to a minute): the summary.
    let summary = normalizeSummary({});
    let degraded = false;
    let reason = null;
    if (prepared.transcript) {
      if (prepared.mayPay) {
        const result = await summarizeVisit({ transcript: prepared.transcript, language: prepared.language, ...prepared.prompt });
        summary = result.summary;
        degraded = result.degraded;
        reason = result.reason ?? null;
      } else {
        degraded = true;
        reason = "rate_limited";
      }
    }
    const saved = await saveDraft({ ...prepared, summary })(request, ctx);
    if (saved instanceof Response) return saved;
    log(degraded ? `degraded_${reason}` : "ok", { chars: prepared.transcript.length, linked: prepared.link.pet_id != null });
    return Response.json({ summary: presentForBusiness(saved.row), degraded, reason }, { status: 201 });
  } catch (error) {
    console.error(`[visit-summaries] create failed (${error?.name || "Error"})`);
    return Response.json({ error: "Failed to save the visit" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET, POST };
