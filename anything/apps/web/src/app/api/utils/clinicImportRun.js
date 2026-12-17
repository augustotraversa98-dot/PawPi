// The work of an import, done by the server on its own: reading an uploaded file and saving a reviewed one.
//
// Both used to live inside the browser's requests, so leaving the page cut a file half way. Now a request only says what
// is wanted (the import's status: 'parsing' or 'committing') and this carries on, one clinic at a time, as the person who
// asked: every statement runs under their identity, so someone who stops being staff stops being able to write.
//
// Nothing is lost when the server restarts half way: each batch is its own transaction, the status stays in the database,
// and the next time anybody of the clinic opens the panel (isStalled, below) it carries on where it stopped.

import sql from "@/app/api/utils/sql";
import { setCurrentUserId, withRequestContext, withTransaction } from "@/app/api/utils/requestContext";
import { buildDraftsInTurns, guessMapping, mappedShape, storedDraft, summarize } from "@/app/api/utils/clinicImportMapping";
import { parseImportFile, readImportBytes } from "@/app/api/utils/clinicImportParse";
import { clinicNow, writeImportRows } from "@/app/api/utils/clinicImportWrite";

/** Rows saved per transaction: it bounds how long the clinic's lock is held, not the import's size. */
const ROW_BUDGET = 500;
/** Rows per statement when a file is stored. They travel as arrays, so this is about memory, not parameters. */
export const ROW_CHUNK = 2000;
const ATTEMPTS = 3;
const STALE_SECONDS = 60;

const json = (value) => JSON.stringify(value);
const asStaff = (userId, work) =>
  withTransaction(async () => {
    await setCurrentUserId(userId);
    return await work();
  });

/** The order files have to be saved in: people, then their pets, then what happened to them. */
export function importRank(mapping) {
  const shape = mappedShape(mapping ?? {});
  return shape.visit || shape.treatment || shape.appointment ? 2 : shape.patient ? 1 : 0;
}

const statusOf = (draft) => (draft.blocking ? "empty" : draft.issues.length > 0 ? "flagged" : "ready");
/** The columns of clinic_import_rows that come from reading a row, as arrays for unnest. */
export const draftColumns = (drafts) => [
  drafts.map(storedDraft),
  drafts.map((d) => json(d.proposed)),
  drafts.map((d) => json(d.issues)),
  drafts.map(statusOf),
];

/**
 * Read an import under review again from the rows we kept of it, after the vet said what a column is or corrected some
 * cells: the file is never fetched or parsed twice. `fixes` is row id -> { header: value }; `raw` stays as the file had
 * it and every correction, old and new, is kept beside it. Returns the import as it is now.
 */
export async function readAgain({ providerId, record, mapping = record.mapping, fixes = new Map() }) {
  const rows = await sql`
    SELECT id, raw, proposed->'fixes' AS fixes FROM clinic_import_rows
    WHERE import_id = ${record.id} AND provider_id = ${providerId} ORDER BY row_number`;
  const fixed = rows.map((row) => (row.fixes || fixes.has(row.id) ? { ...row.fixes, ...fixes.get(row.id) } : null));
  const now = await clinicNow(providerId);
  const drafts = await buildDraftsInTurns(rows.map((row, i) => ({ ...row.raw, ...fixed[i] })), mapping, now);
  drafts.forEach((draft, i) => fixed[i] && (draft.proposed.fixes = fixed[i]));
  for (let from = 0; from < rows.length; from += ROW_CHUNK) {
    const [read, proposed, issues, status] = draftColumns(drafts.slice(from, from + ROW_CHUNK));
    await sql`
      UPDATE clinic_import_rows r SET
        parsed = v.parsed::jsonb, proposed = v.proposed::jsonb, issues = v.issues::jsonb, status = v.status, updated_at = now()
      FROM unnest(${rows.slice(from, from + ROW_CHUNK).map((row) => row.id)}::int[], ${read}::text[], ${proposed}::text[],
                  ${issues}::text[], ${status}::text[]) AS v(id, parsed, proposed, issues, status)
      WHERE r.id = v.id AND r.provider_id = ${providerId}`;
  }
  const summary = { ...summarize(drafts, now), skipped_sheets: record.counts?.skipped_sheets ?? [] };
  const [updated] = await sql`
    UPDATE clinic_imports SET mapping = (${json(mapping)}::text)::jsonb, counts = (${json(summary)}::text)::jsonb,
      status = 'review', error = NULL, updated_at = now()
    WHERE id = ${record.id} AND provider_id = ${providerId} RETURNING *`;
  return updated;
}

/** An import's own totals with what another batch, or the vet's answers, added. */
export const addTotals = (counts, { written, reused }) => {
  const sum = (before, more) => Object.fromEntries(Object.entries(more).map(([key, n]) => [key, n + (before?.[key] ?? 0)]));
  return { written: sum(counts?.written, written), reused: sum(counts?.reused, reused) };
};

// ── reading ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** An import of this clinic holding exactly these rows: the content says it is the same file, not its name. */
async function sameContent(providerId, importId, numbers, raw) {
  const candidates = await sql`
    SELECT id FROM clinic_imports
    WHERE provider_id = ${providerId} AND id <> ${importId} AND row_count = ${raw.length} AND parsed_at IS NOT NULL
      AND status IN ('review', 'committing', 'committed', 'failed')`;
  if (candidates.length === 0) return null;
  const [found] = await sql`
    SELECT i.id, i.filename, i.status, i.counts, i.row_count,
      EXISTS (SELECT 1 FROM clinic_import_rows r WHERE r.import_id = i.id AND r.status = 'failed') AS left_out
    FROM clinic_imports i
    WHERE i.id = ANY(${candidates.map((one) => one.id)}::int[]) AND (
      SELECT md5(string_agg(md5(r.raw::text), '' ORDER BY r.row_number)) FROM clinic_import_rows r WHERE r.import_id = i.id
    ) = (
      SELECT md5(string_agg(md5(v.raw::jsonb::text), '' ORDER BY v.n)) FROM unnest(${numbers}::int[], ${raw}::text[]) AS v(n, raw)
    )
    ORDER BY i.id DESC LIMIT 1`;
  return found ?? null;
}

/** This upload adds nothing of its own: it stays only to tell the vet what was done with it. */
async function settleRepeated(job, providerId, same) {
  const answers = { review: "repeated_waiting", committed: same.left_out ? "repeated_retried" : "repeated_saved" };
  const error = answers[same.status] ?? "repeated_continues";
  if (["repeated_retried", "repeated_continues"].includes(error)) {
    await sql`
      UPDATE clinic_imports SET status = 'committing', committing_at = now(), updated_at = now()
      WHERE id = ${same.id} AND provider_id = ${providerId}`;
  }
  const saved = same.row_count - (same.counts?.remaining ?? (same.status === "committed" ? 0 : same.row_count));
  await sql`
    UPDATE clinic_imports SET status = 'failed', error = ${error}, updated_at = now(),
      counts = (${json({ same_as: same.filename, saved, rows: same.row_count })}::text)::jsonb
    WHERE id = ${job.id} AND provider_id = ${providerId}`;
}

const cannotRead = (job, providerId, error) => sql`
  UPDATE clinic_imports SET status = 'failed', error = ${error}, updated_at = now()
  WHERE id = ${job.id} AND provider_id = ${providerId}`;

async function readFile(job, { providerId, userId }) {
  // Another instance may be on it (two overlap during a deploy), and a file that takes the server down with it must not
  // be tried for ever.
  const [claimed] = await asStaff(userId, () => sql`
    UPDATE clinic_imports SET updated_at = now(),
      counts = jsonb_build_object('attempts', coalesce((counts->>'attempts')::int, 0) + 1)
    WHERE id = ${job.id} AND provider_id = ${providerId} AND status = 'parsing'
      AND (NOT counts ? 'attempts' OR updated_at < now() - make_interval(secs => ${STALE_SECONDS * 3}))
    RETURNING (counts->>'attempts')::int AS attempts`);
  if (!claimed) return false;
  const fail = async (error) => {
    await asStaff(userId, () => cannotRead(job, providerId, error));
    return true;
  };
  if (claimed.attempts > ATTEMPTS) return await fail("file_unreadable");

  const bytes = await readImportBytes(job.storage_key, providerId).catch((e) => {
    console.error("[clinic import] could not fetch the file:", e?.message);
    return null;
  });
  if (!bytes) return await fail("file_unreadable");
  const parsed = await parseImportFile({ bytes, filename: job.filename });
  if (parsed.error) return await fail(parsed.error);

  const { mapping, unmapped } = guessMapping(parsed.headers);
  const now = await asStaff(userId, () => clinicNow(providerId));
  const drafts = await buildDraftsInTurns(parsed.rows, mapping, now);
  const summary = { ...summarize(drafts, now), skipped_sheets: parsed.skippedSheets ?? [] };
  const numbers = drafts.map((_, i) => parsed.lines?.[i] ?? i + 1);
  const raw = parsed.rows.map((row) => json(row ?? {}));

  await asStaff(userId, async () => {
    const same = await sameContent(providerId, job.id, numbers, raw);
    if (same) return await settleRepeated(job, providerId, same);
    for (let from = 0; from < drafts.length; from += ROW_CHUNK) {
      const to = from + ROW_CHUNK;
      const [read, proposed, issues, status] = draftColumns(drafts.slice(from, to));
      await sql`
        INSERT INTO clinic_import_rows (import_id, provider_id, row_number, raw, parsed, proposed, issues, status)
        SELECT ${job.id}, ${providerId}, v.n, v.raw::jsonb, v.parsed::jsonb, v.proposed::jsonb, v.issues::jsonb, v.status
        FROM unnest(${numbers.slice(from, to)}::int[], ${raw.slice(from, to)}::text[], ${read}::text[], ${proposed}::text[],
                    ${issues}::text[], ${status}::text[]) AS v(n, raw, parsed, proposed, issues, status)`;
    }
    // Last, and in the same transaction: an import is never shown with half its rows.
    await sql`
      UPDATE clinic_imports SET status = 'review', kind = ${parsed.kind}, row_count = ${drafts.length}, error = NULL,
        mapping = (${json(mapping)}::text)::jsonb, unmapped = (${json(unmapped)}::text)::jsonb,
        counts = (${json(summary)}::text)::jsonb, parsed_at = now(), updated_at = now()
      WHERE id = ${job.id} AND provider_id = ${providerId} AND status = 'parsing'`;
  });
  return true;
}

// ── saving ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The next ROW_BUDGET rows of an import, written into the clinic's file. The only place an import touches it.
 *   • No duplicate people or animals, and above all no MERGED ones: utils/clinicImportMatch.js decides, and a row that
 *     fits two of them fails for the vet to look at.
 *   • No duplicate history: the same visit, dose or appointment is written once.
 *   • Rows the vet skipped, rows with nothing in them and rows already saved are left alone.
 *   • Every row written carries this import's id, so the whole run can be undone in one act.
 */
async function saveBatch(importId, { providerId, userId }) {
  // Locked, so that two servers cannot interleave: the second waits here and then writes the NEXT batch.
  const [record] = await sql`
    SELECT status, counts FROM clinic_imports WHERE id = ${importId} AND provider_id = ${providerId} FOR UPDATE`;
  if (record?.status !== "committing") return;
  // Two files of one clinic saved at the same moment would each create the same person.
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`clinic_import:${providerId}`}))`;

  // Rows that failed before go last, so a file full of them can never keep the good ones from being reached.
  const [{ n: pending }] = await sql`
    SELECT count(*)::int AS n FROM clinic_import_rows
    WHERE import_id = ${importId} AND provider_id = ${providerId} AND status NOT IN ('skipped', 'empty', 'imported', 'failed')`;
  const rows = await sql`
    SELECT id, row_number, parsed, proposed, status FROM clinic_import_rows
    WHERE import_id = ${importId} AND provider_id = ${providerId} AND status NOT IN ('skipped', 'empty', 'imported')
    ORDER BY (status = 'failed'),
      -- The rows that say most about the person first (evidence() in clinicImportMatch.js).
      num_nonnulls(parsed->'client'->>'doc_number', parsed->'client'->>'email', parsed->'client'->>'phone',
                   parsed->'client'->>'external_ref') DESC,
      row_number ASC
    LIMIT ${ROW_BUDGET}`;
  const { timeZone, ...now } = await clinicNow(providerId);
  const { written, reused, failed } = await writeImportRows({ providerId: Number(providerId), importId, userId, rows, now, timeZone });

  const totals = addTotals(record.counts, { written, reused });
  const remaining = Math.max(0, pending - rows.filter((row) => row.status !== "failed").length);
  const done = remaining === 0;
  const nothing = [...Object.values(totals.written), ...Object.values(totals.reused)].every((n) => n === 0);
  await sql`
    UPDATE clinic_imports SET
      status = ${!done ? "committing" : failed.length > 0 && nothing ? "failed" : "committed"},
      counts = counts || (${json({ ...totals, failed: failed.length, remaining })}::text)::jsonb,
      committed_at = CASE WHEN ${done} THEN now() ELSE committed_at END,
      committing_at = CASE WHEN ${done} THEN NULL ELSE now() END,
      committed_by_user_id = ${userId},
      error = NULL,
      updated_at = now()
    WHERE id = ${importId} AND provider_id = ${providerId}`;
}

async function saveNext(job, who) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await asStaff(who.userId, () => saveBatch(job.id, who));
      return;
    } catch (error) {
      console.error("[clinic import] a batch failed", { importId: job.id, attempt, code: error?.code ?? null, message: error?.message });
      if (attempt >= ATTEMPTS) break;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  // It says it stopped, with a button to go on, instead of trying for ever. What was saved stays saved.
  await asStaff(who.userId, () => sql`
    UPDATE clinic_imports SET status = 'failed', error = 'save_stopped', committing_at = NULL, updated_at = now()
    WHERE id = ${job.id} AND provider_id = ${who.providerId} AND status = 'committing'`);
}

// ── one clinic at a time ─────────────────────────────────────────────────────────────────────────────────────────────

const running = new Map(); // provider -> { again, promise }

async function work(who, state) {
  const skipped = new Set(); // files another instance is reading
  for (;;) {
    state.again = false;
    const jobs = await asStaff(who.userId, () => sql`
      SELECT id, status, filename, storage_key, mapping FROM clinic_imports
      WHERE provider_id = ${who.providerId} AND status IN ('parsing', 'committing') ORDER BY id`);
    // Reading first: the vet is looking at it. Then the people before the visits that name them.
    const reading = jobs.find((job) => job.status === "parsing" && !skipped.has(job.id));
    const saving = jobs.filter((job) => job.status === "committing").sort((a, b) => importRank(a.mapping) - importRank(b.mapping))[0];
    if (reading) {
      const mine = await readFile(reading, who).catch((error) => {
        console.error("[clinic import] reading failed", { importId: reading.id, code: error?.code ?? null, message: error?.message });
        return false;
      });
      if (!mine) skipped.add(reading.id);
    } else if (saving) await saveNext(saving, who);
    else if (!state.again) {
      running.delete(who.providerId); // here, so a request that comes a moment later starts a new run
      return;
    }
  }
}

/** Do whatever this clinic's imports are waiting for. Returns at once; call it AFTER the request has committed. */
export function runImports(providerId, userId) {
  const key = String(providerId);
  const now = running.get(key);
  if (now) {
    now.again = true;
    return;
  }
  const state = { again: false };
  running.set(key, state);
  state.promise = work({ providerId: key, userId }, state)
    .catch((error) => console.error("[clinic import] stopped:", error?.message))
    .finally(() => running.get(key) === state && running.delete(key));
}

/** A route that can ask for work (`after.work = [providerId, userId]`): it starts once the request has COMMITTED. */
export function startsWork(handler) {
  const wrapped = withRequestContext(handler);
  return async (request, ctx) => {
    const after = { work: null };
    const response = await wrapped(request, { ...ctx, after });
    if (after.work && response.ok) runImports(...after.work);
    return response;
  };
}

/** Something was left half way by a server that is gone: nobody has touched it for a while. */
export const isStalled = (one) =>
  ["parsing", "committing"].includes(one.status) && Date.now() - new Date(one.updated_at).getTime() > STALE_SECONDS * 1000;

/** For the tests: when this clinic has nothing left to do. */
export const importsIdle = (providerId) => running.get(String(providerId))?.promise ?? Promise.resolve();
