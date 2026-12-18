// The vet-to-owner invitation (migration 0215): the link and code, the 6-digit mailbox check, and copying the clinic's
// history into the owner's records.
//
// Which person, pet and clinic belong together is decided in the database functions of 0215, never here. The link
// secret and the code are stored only as sha256 and must never be logged.

import crypto, { createHash, randomInt } from "node:crypto";
import sql from "@/app/api/utils/sql";
import { deliverClinicCarePlans } from "@/app/api/utils/clinicCarePlans";
import { generateInviteCode, hashInviteCode, normalizeInviteCode } from "@/app/api/utils/inviteCodes";
import { hashInviteToken, isInviteToken, newInviteToken } from "@/app/api/utils/vetInvite";
import { publicBaseUrl } from "@/app/api/utils/emailUnsubscribe";
import { withSavepoint } from "@/app/api/utils/requestContext";
import { findFreeHandles, handleCandidates, takenAmong } from "@/app/api/utils/petHandle";
import { matchVaccine } from "@/lib/medical/taxonomy";

export const CLINIC_INVITE_DAYS = 30;

/** A fresh link secret and code, with the hashes to store. */
export function newClinicInvite() {
  const token = newInviteToken();
  const code = generateInviteCode();
  return { token, code, tokenHash: hashInviteToken(token), codeHash: hashInviteCode(normalizeInviteCode(code)) };
}

/** The hash of what the person holds, the link's secret or the typed code; null when it can be neither. */
export function inviteKeyHash(body) {
  if (isInviteToken(body?.token)) return hashInviteToken(body.token);
  const code = normalizeInviteCode(body?.code);
  return code ? hashInviteCode(code) : null;
}

// The secret stays after the '#', which is never sent to a server or in a Referer. The page opens in the email's
// language (Spanish, see the invite route).
export const clinicInviteLink = (token) => `${publicBaseUrl()}/invitacion?lang=es#${token}`;

export const newConfirmCode = () => String(randomInt(1_000_000)).padStart(6, "0");
/**
 * Bound to the invitation, so equal digits of two people do not share a hash. The 6 we emailed, or the last 4 of the
 * phone the clinic wrote to (app_clinic_invite_accept hashes them the same way). Null for anything else.
 */
export function hashConfirmCode(keyHash, input) {
  const digits = typeof input === "string" ? input.replace(/\s/g, "") : "";
  return /^(\d{4}|\d{6})$/.test(digits) ? createHash("sha256").update(`${keyHash}:${digits}`).digest("hex") : null;
}

const ANSWERS = {
  invalid: [404, "That invitation doesn't exist. Check the code and try again."],
  expired: [410, "That invitation has expired. Ask the clinic for a new one."],
  revoked: [410, "That invitation was cancelled. Ask the clinic for a new one."],
  used: [409, "That invitation was already used."],
  already_yours: [409, "You already accepted this invitation."],
  confirm_email: [409, "Type the code we sent to the email the clinic has."],
  confirm_wrong: [400, "Those 6 digits aren't right."],
  confirm_expired: [410, "Those 6 digits are no longer valid. Ask for new ones."],
  confirm_phone: [409, "Type the last 4 digits of the phone the clinic wrote to."],
  phone_wrong: [400, "Those aren't the last 4 digits of that phone."],
  too_many: [429, "Too many codes were sent. Ask the clinic for a new invitation."],
  choose_pet: [409, "Tell us whether this is a pet you already have."],
  species_differs: [409, "That pet is a different kind of animal."],
  bad_choice: [400, "That pet can't be used for this invitation."],
  nothing_chosen: [400, "Choose at least one pet."],
};

/** Every answer but 'ok', as a response with a stable `code`. */
export function clinicInviteAnswer(outcome) {
  const result = Object.hasOwn(ANSWERS, outcome?.result ?? "") ? outcome.result : "invalid";
  const [status, error] = ANSWERS[result];
  const extra = {};
  if (outcome?.patients) extra.patients = outcome.patients;
  if (outcome?.patient_id) extra.patient_id = outcome.patient_id;
  return Response.json({ error, code: `clinic_invite_${result}`, ...extra }, { status });
}

/** Before 0215 is applied the functions are missing. */
export const isMissingClinicInvites = (e) => e?.code === "42883" || e?.code === "42P01";
export const clinicInvitesUnavailable = () =>
  Response.json(
    { error: "Clinic invitations aren't available yet.", code: "clinic_invites_unavailable" },
    { status: 503 },
  );

// ─── "No more of these emails" ────────────────────────────────────────────────────────────────────────────────────
// Signed, never expires, and names only the invitation. The person usually has no account, so it cannot reuse
// utils/emailUnsubscribe.js, whose token names a profile.
function signOptOut(inviteId) {
  const key = process.env.NOTIF_UNSUBSCRIBE_SECRET || process.env.AUTH_SECRET;
  if (typeof key !== "string" || key.length < 8) return null;
  return crypto.createHmac("sha256", key).update(`clinic-invite-opt-out:${inviteId}`).digest("base64url");
}

/** The opt-out link of one invitation, or null when it cannot be signed (then the email is not sent). */
export function optOutUrl(inviteId) {
  const signature = signOptOut(inviteId);
  return signature && `${publicBaseUrl()}/api/clinic-invites/opt-out?t=${inviteId}.${signature}`;
}

export function verifyOptOut(value) {
  const match = /^([1-9]\d{0,8})\.([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  const expected = match && signOptOut(Number(match[1]));
  if (!expected) return null;
  return crypto.timingSafeEqual(Buffer.from(match[2]), Buffer.from(expected)) ? Number(match[1]) : null;
}

// ─── Copying the clinic's history into the owner's records ─────────────────────────────────────────────────────────
const norm = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const VISIT_PARTS = {
  es: { reason: "Motivo", exam: "Examen", diagnosis: "Diagnóstico", plan: "Indicaciones", notes: "Notas" },
  en: { reason: "Reason", exam: "Exam", diagnosis: "Diagnosis", plan: "Plan", notes: "Notes" },
};

/** One visit as the text of a vet note. Empty when the clinic wrote nothing but a date or a weight. */
export function visitText(visit, lang = "es") {
  const labels = VISIT_PARTS[lang === "en" ? "en" : "es"];
  return Object.entries(labels)
    .filter(([key]) => visit[key]?.trim())
    .map(([key, label]) => `${label}: ${visit[key].trim()}`)
    .join("\n");
}
// The labels do not count: the same visit copied in the other language is still the same visit.
const bareVisit = (text) => norm(String(text ?? "").replace(/^(Motivo|Examen|Diagnóstico|Indicaciones|Notas|Reason|Exam|Diagnosis|Plan|Notes): /gm, ""));

const vaccineKey = (name, species, known) => known || matchVaccine(name, species) || norm(name);
const KG = { kg: 1, kgs: 1, lb: 0.45359237, lbs: 0.45359237, g: 0.001 };

/**
 * Copy what the clinic has of one linked patient into the owner's records, as the owner. Anything the owner already
 * has, from this clinic, another one or their own typing, is not written again: only its blanks are filled in. Safe to
 * run any number of times. Returns { added, merged }, or null when the patient is not linked to a pet of the caller.
 *
 * "The same" is strict, because two entries are better than one lost: same day and same vaccine (by its key, so "Rabia"
 * is "Antirrábica") and no two different lots; same day and same product; same day and same words for a visit; same day
 * and same weight.
 */
export async function copyClinicHistory({ userId, patientId, lang = "es" }) {
  const [{ history }] = await sql`SELECT app_clinic_linked_history(${patientId}) AS history`;
  if (!history) return null;
  const { pet_id: petId, provider_id: providerId, clinic_name: clinic, species } = history;
  // One copy at a time per pet: two clinics, or two phones, must not both miss each other's rows.
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`clinic_copy:${petId}`}))`;

  const done = new Set(
    (await sql`SELECT source_kind, source_id FROM clinic_record_copies WHERE pet_id = ${petId}`).map(
      (r) => `${r.source_kind}:${r.source_id}`,
    ),
  );
  // A copied record that the owner deleted does not come back: `done` still holds it.
  const vaccines = await sql`
    SELECT id, name, date_given::text AS day, expires_on::text AS expires_on, lot FROM pet_vaccinations
    WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND deleted_at IS NULL`;
  const medicines = await sql`
    SELECT id, name, start_date::text AS day FROM pet_medications
    WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND deleted_at IS NULL`;
  const preventives = await sql`
    SELECT id, product_name AS name, last_given::text AS day, next_due::text AS next_due FROM pet_preventive_treatments
    WHERE pet_id = ${petId} AND owner_user_id = ${userId} AND deleted_at IS NULL`;
  const notes = await sql`
    SELECT id, note_date::text AS day, note FROM vet_notes WHERE pet_id = ${petId} AND owner_user_id = ${userId}`;
  const weights = await sql`
    SELECT id, (logged_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS day, weight::float8 AS weight, weight_unit
    FROM health_weight_logs WHERE pet_id = ${petId} AND owner_user_id = ${userId}`;
  const [conditions, allergies] = !history.alerts?.length
    ? [[], []]
    : [
        await sql`SELECT id, condition AS name FROM pet_conditions WHERE pet_id = ${petId} AND owner_user_id = ${userId}`,
        await sql`SELECT id, allergen AS name FROM pet_allergies WHERE pet_id = ${petId} AND owner_user_id = ${userId}`,
      ];

  let added = 0;
  let merged = 0;
  const remember = async (kind, sourceId, table, targetId, isMerged, filled = {}) => {
    await sql`
      INSERT INTO clinic_record_copies
        (owner_user_id, pet_id, provider_id, patient_id, source_kind, source_id, target_table, target_id, merged, filled)
      VALUES (${userId}, ${petId}, ${providerId}, ${patientId}, ${kind}, ${sourceId}, ${table}, ${targetId}, ${isMerged},
              ${JSON.stringify(filled)}::text::jsonb)`;
    if (isMerged) merged += 1;
    else added += 1;
  };

  for (const t of history.treatments) {
    if (done.has(`treatment:${t.id}`)) continue;
    if (t.kind === "vaccine") {
      const key = vaccineKey(t.name, species, t.vaccine_key);
      const same = vaccines.find(
        (v) =>
          v.day === t.given_on &&
          vaccineKey(v.name, species) === key &&
          !(v.lot && t.lot && norm(v.lot) !== norm(t.lot)),
      );
      if (same) {
        const filled = {};
        if (!same.lot && t.lot) filled.lot = same.lot = t.lot;
        if (!same.expires_on && t.next_due_on) filled.expires_on = same.expires_on = t.next_due_on;
        if (Object.keys(filled).length > 0) {
          await sql`
            UPDATE pet_vaccinations SET lot = ${same.lot}, expires_on = ${same.expires_on}, updated_at = now()
            WHERE id = ${same.id} AND owner_user_id = ${userId}`;
        }
        await remember("treatment", t.id, "pet_vaccinations", same.id, true, filled);
        continue;
      }
      const [row] = await sql`
        INSERT INTO pet_vaccinations
          (pet_id, owner_user_id, name, date_given, expires_on, lot, notes, clinic_name, administered_by_provider_id)
        VALUES (${petId}, ${userId}, ${t.name}, ${t.given_on}, ${t.next_due_on}, ${t.lot}, ${t.notes}, ${clinic}, ${providerId})
        RETURNING id`;
      vaccines.push({ id: row.id, name: t.name, day: t.given_on, expires_on: t.next_due_on, lot: t.lot });
      await remember("treatment", t.id, "pet_vaccinations", row.id, false);
      continue;
    }

    const isMedicine = t.kind === "medication";
    const table = isMedicine ? "pet_medications" : "pet_preventive_treatments";
    const list = isMedicine ? medicines : preventives;
    const same = list.find((m) => m.day === t.given_on && norm(m.name) === norm(t.name));
    if (same) {
      const filled = {};
      if (!isMedicine && !same.next_due && t.next_due_on) {
        filled.next_due = same.next_due = t.next_due_on;
        await sql`
          UPDATE pet_preventive_treatments SET next_due = ${t.next_due_on}, updated_at = now()
          WHERE id = ${same.id} AND owner_user_id = ${userId}`;
      }
      await remember("treatment", t.id, table, same.id, true, filled);
      continue;
    }
    // A medicine from a history is one that was given; nothing says the pet still takes it.
    const [row] = isMedicine
      ? await sql`
          INSERT INTO pet_medications (pet_id, owner_user_id, name, start_date, status, prescribed_by, notes)
          VALUES (${petId}, ${userId}, ${t.name}, ${t.given_on}, 'completed', ${clinic}, ${t.notes}) RETURNING id`
      : await sql`
          INSERT INTO pet_preventive_treatments
            (pet_id, owner_user_id, product_name, treatment_type, last_given, next_due, notes)
          VALUES (${petId}, ${userId}, ${t.name}, ${t.kind === "deworming" ? "deworming" : null}, ${t.given_on},
                  ${t.next_due_on}, ${[clinic, t.notes].filter(Boolean).join("\n")}) RETURNING id`;
    list.push({ id: row.id, name: t.name, day: t.given_on, next_due: t.next_due_on });
    await remember("treatment", t.id, table, row.id, false);
  }

  for (const v of history.visits) {
    const text = visitText(v, lang);
    if (text && !done.has(`visit:${v.id}`)) {
      const same = notes.find((n) => n.day === v.visit_date && bareVisit(n.note) === bareVisit(text));
      if (same) {
        await remember("visit", v.id, "vet_notes", same.id, true);
      } else {
        const [row] = await sql`
          INSERT INTO vet_notes (pet_id, owner_user_id, vet_name, note_date, note)
          VALUES (${petId}, ${userId}, ${[v.vet_name, clinic].filter(Boolean).join(" · ")}, ${v.visit_date}, ${text})
          RETURNING id`;
        notes.push({ id: row.id, day: v.visit_date, note: text });
        await remember("visit", v.id, "vet_notes", row.id, false);
      }
    }
    const kg = Number(v.weight_kg);
    if (kg > 0 && kg < 1000 && !done.has(`weight:${v.id}`)) {
      const same = weights.find(
        (w) => w.day === v.visit_date && Math.abs(w.weight * (KG[w.weight_unit ?? "lbs"] ?? 1) - kg) < 0.06,
      );
      if (same) {
        await remember("weight", v.id, "health_weight_logs", same.id, true);
      } else {
        const [row] = await sql`
          INSERT INTO health_weight_logs (pet_id, owner_user_id, logged_at, weight, weight_unit, notes)
          VALUES (${petId}, ${userId}, (${v.visit_date}::date + time '12:00') AT TIME ZONE 'America/Argentina/Buenos_Aires',
                  ${kg}, 'kg', ${clinic})
          RETURNING id`;
        weights.push({ id: row.id, day: v.visit_date, weight: kg, weight_unit: "kg" });
        await remember("weight", v.id, "health_weight_logs", row.id, false);
      }
    }
  }

  // Conditions and allergies. The owner's own words win: only one they do not have yet is added.
  for (const alert of history.alerts ?? []) {
    if (done.has(`alert:${alert.id}`)) continue;
    const isAllergy = alert.kind === "allergy";
    const table = isAllergy ? "pet_allergies" : "pet_conditions";
    const mine = isAllergy ? allergies : conditions;
    const same = mine.find((one) => norm(one.name) === norm(alert.name));
    if (same) {
      await remember("alert", alert.id, table, same.id, true);
      continue;
    }
    const [row] = isAllergy
      ? await sql`
          INSERT INTO pet_allergies (pet_id, owner_user_id, allergen, notes)
          VALUES (${petId}, ${userId}, ${alert.name}, ${clinic}) RETURNING id`
      : await sql`
          INSERT INTO pet_conditions (pet_id, owner_user_id, condition, notes)
          VALUES (${petId}, ${userId}, ${alert.name}, ${clinic}) RETURNING id`;
    mine.push({ id: row.id, name: alert.name });
    await remember("alert", alert.id, table, row.id, false);
  }
  return { added, merged };
}

/** The @handle of a pet the invitation just created, chosen like the one offered when adding a pet by hand. */
export async function givePetHandle({ petId, userId, name }) {
  const [handle] = await findFreeHandles(handleCandidates({ name }), (candidates) => takenAmong(sql, candidates));
  if (handle) await sql`UPDATE pets SET handle = ${handle} WHERE id = ${petId} AND owner_user_id = ${userId} AND handle IS NULL`;
}

/**
 * Accept an invitation as `userId`: link each chosen pet, then copy the clinic's history into it. ALL OR NOTHING: both
 * share one savepoint, so a failure half way leaves the invitation unused. Returns the database's answer; on 'ok' each
 * `linked` pet also carries { added, merged }.
 */
export async function acceptClinicInvite({ hash, userId, choices = {}, confirmHash = null, lang = "es" }) {
  return await withSavepoint(async () => {
    const [{ accepted }] = await sql`
      SELECT app_clinic_invite_accept(${hash}, ${JSON.stringify(choices)}::text::jsonb, ${confirmHash}) AS accepted`;
    if (accepted.result !== "ok") return accepted;
    for (const pet of accepted.linked) {
      if (pet.created) await givePetHandle({ petId: pet.pet_id, userId, name: pet.pet_name });
      const copied = await copyClinicHistory({ userId, patientId: pet.patient_id, lang });
      if (!copied) throw new Error("the linked history could not be read");
      Object.assign(pet, copied);
    }
    // What the clinic left waiting for them (0225): their reminders arrive now, to accept or decline.
    for (const pet of accepted.linked) await deliverClinicCarePlans({ patientId: pet.patient_id, actor: null });
    return accepted;
  });
}
