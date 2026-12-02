// Account deletion → erase the person's uploaded files from Supabase Storage.
//
// DELETE /api/account deletes database rows (delete_my_account() / app_delete_my_account(), 0062 + 0142). Files live in
// Supabase Storage and have no owner of their own: an object is "someone's" only because a row points at it. So:
//
//   1. collectAccountMedia(userId)   — INSIDE the request transaction, BEFORE the delete, as the caller (RLS): read every
//      file reference on rows the deletion can remove (the caller's profile, dogs, posts, logs, records, messages …) plus
//      the ids of the dogs they own (their private files live under `pets/<id>/`). Savepoint-isolated and read-only: a
//      failure returns null and the deletion goes on unchanged (nothing will be erased).
//   2. the delete runs exactly as before.
//   3. eraseAccountMedia(plan)       — AFTER the transaction COMMITTED, outside it: add the private objects listed under each
//      deleted dog's folder, ask app_media_refs_in_use() (0165) which paths a SURVIVING row still uses (a member's post on
//      someone else's dog, a sighting on another owner's lost dog, a business's session photos …), and delete only the rest
//      through the Storage API, in batches, with retries. It never throws.
//
// FAIL-SAFE: when unsure, keep the file. If the reference check is missing (0165 not applied yet), errors, or answers with
// anything but a list, NOTHING is erased. Storage failures leave the account deleted and log the leftover object paths
// (random UUID names, no personal data) so a clean-up can finish them. Never deletes storage.objects rows with SQL.

import sql from "./sql";
import { withSavepoint } from "./requestContext";
import { PRIVATE_BUCKET, parsePrivateMediaKey } from "./mediaAccess";

export const PUBLIC_BUCKET = "media";
const DELETE_BATCH = 100;
const LIST_PAGE = 1000;
const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 8000;
const LOG = "[account-erase]";

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Object paths in the shapes POST /api/upload produces. Anything else is not ours to erase.
const PUBLIC_PATH_RE = /^uploads\/[A-Za-z0-9._-]+$/;

/**
 * Pull every storage object reference out of one stored value (a URL, a bare private key, or a jsonb blob as text).
 * Public files count only when the URL is on THIS project's Supabase host; private keys only in the exact
 * `pets/<id>/<name>` shape. Returns [{ bucket, path }].
 */
export function extractStorageRefs(raw, supabaseUrl) {
  if (typeof raw !== "string" || raw.length === 0) return [];
  const out = [];
  const base = (supabaseUrl || "").replace(/\/+$/, "");
  if (base) {
    const publicRe = new RegExp(`${escapeRe(base)}/storage/v1/object/public/${PUBLIC_BUCKET}/([A-Za-z0-9._/-]+)`, "g");
    for (const m of raw.matchAll(publicRe)) {
      const path = m[1];
      if (!path.includes("..") && PUBLIC_PATH_RE.test(path)) out.push({ bucket: PUBLIC_BUCKET, path });
    }
  }
  // A bare key (the whole value) or a key inside a jsonb blob / signed URL (preceded by a quote or "media-private/").
  if (parsePrivateMediaKey(raw.trim())) out.push({ bucket: PRIVATE_BUCKET, path: raw.trim() });
  for (const m of raw.matchAll(/(?:"|media-private\/)(pets\/\d+\/[A-Za-z0-9._-]+)/g)) {
    if (parsePrivateMediaKey(m[1])) out.push({ bucket: PRIVATE_BUCKET, path: m[1] });
  }
  return out;
}

function dedupe(refs) {
  const seen = new Set();
  return refs.filter((r) => {
    const k = `${r.bucket}\u0000${r.path}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Step 1 (inside the request transaction, before the delete). Read-only, as the caller under RLS. Every source here is a
 * row the deletion can remove; anything that SURVIVES is protected later by app_media_refs_in_use(), so collecting a bit
 * too much is safe and collecting too little only leaves a file stored.
 * Returns { refs, petIds } or null when the collection itself failed (then nothing is erased).
 */
export async function collectAccountMedia(userId, { env = process.env } = {}) {
  try {
    return await withSavepoint(async () => {
      const pets = await sql`SELECT id FROM pets WHERE owner_user_id = ${userId}`;
      const petIds = pets.map((p) => Number(p.id)).filter((id) => Number.isInteger(id) && id > 0);
      const rows = await sql`
        SELECT r FROM (
          SELECT avatar_url AS r FROM user_profiles WHERE id = ${userId}
          UNION ALL SELECT avatar_url FROM pets WHERE owner_user_id = ${userId}
          UNION ALL SELECT unnest(array[image_url, video_url, video_thumbnail_url]) FROM posts
                    WHERE user_id = ${userId} OR pet_id = ANY(${petIds}::int[])
          UNION ALL SELECT image_url FROM health_photo_checks WHERE pet_id = ANY(${petIds}::int[]) OR owner_user_id = ${userId}
          UNION ALL SELECT photo_url FROM health_poo_logs WHERE pet_id = ANY(${petIds}::int[]) OR owner_user_id = ${userId}
          UNION ALL SELECT photo_url FROM health_vomit_logs WHERE pet_id = ANY(${petIds}::int[]) OR owner_user_id = ${userId}
          UNION ALL SELECT photo_url FROM health_weight_logs WHERE pet_id = ANY(${petIds}::int[]) OR owner_user_id = ${userId}
          UNION ALL SELECT image_url FROM health_wellness_logs WHERE pet_id = ANY(${petIds}::int[]) OR owner_user_id = ${userId}
          UNION ALL SELECT areas::text FROM health_general_checks WHERE pet_id = ANY(${petIds}::int[]) OR owner_user_id = ${userId}
          UNION ALL SELECT photo_check_details::text FROM routines WHERE pet_id = ANY(${petIds}::int[]) OR owner_user_id = ${userId}
          UNION ALL SELECT file_url FROM vet_documents WHERE pet_id = ANY(${petIds}::int[]) OR owner_user_id = ${userId}
          UNION ALL SELECT attachment_url FROM messages
                    WHERE sender_user_id = ${userId}
                       OR thread_id IN (SELECT id FROM message_threads WHERE owner_user_id = ${userId})
          UNION ALL SELECT image_url FROM dm_messages
                    WHERE sender_user_id = ${userId}
                       OR thread_id IN (SELECT id FROM dm_threads WHERE user_a_id = ${userId} OR user_b_id = ${userId})
          UNION ALL SELECT unnest(image_urls) FROM forum_threads WHERE author_user_id = ${userId}
          UNION ALL SELECT cover_image_url FROM events WHERE host_user_id = ${userId}
          UNION ALL SELECT photo_url FROM lost_sightings
                    WHERE reporter_user_id = ${userId}
                       OR lost_report_id IN (SELECT id FROM lost_reports WHERE owner_user_id = ${userId})
          UNION ALL SELECT unnest(before_urls || after_urls) FROM groom_sessions WHERE owner_user_id = ${userId}
          UNION ALL SELECT unnest(photo_urls) FROM walk_sessions WHERE owner_user_id = ${userId}
          UNION ALL SELECT unnest(photo_urls || video_urls) FROM sitting_visits WHERE owner_user_id = ${userId}
          UNION ALL SELECT unnest(rc.photo_urls) FROM report_cards rc
                    JOIN daycare_stays ds ON ds.id = rc.stay_id WHERE ds.owner_user_id = ${userId}
        ) s
        WHERE r IS NOT NULL
      `;
      const supabaseUrl = env.SUPABASE_URL;
      const refs = dedupe(rows.flatMap((row) => extractStorageRefs(row.r, supabaseUrl)));
      return { refs, petIds };
    });
  } catch (e) {
    // Read-only and savepoint-isolated: the deletion continues; nothing will be erased for this account.
    console.error(`${LOG} collect failed, no files will be erased:`, e?.code || e?.message);
    return null;
  }
}

async function storageFetch(fetchImpl, url, init, sleep) {
  let last;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (res.ok) return res;
      last = new Error(`status ${res.status}`);
      // 4xx other than 429 will not get better by retrying.
      if (res.status !== 429 && res.status < 500) throw last;
    } catch (e) {
      last = e;
      if (/^status 4(?!29)/.test(e?.message || "")) throw e;
    }
    if (attempt < MAX_ATTEMPTS) await sleep(250 * 4 ** (attempt - 1));
  }
  throw last;
}

async function listPetFolder({ fetchImpl, base, headers, sleep }, petId) {
  const prefix = `pets/${petId}/`;
  const paths = [];
  for (let offset = 0; ; offset += LIST_PAGE) {
    const res = await storageFetch(
      fetchImpl,
      `${base}/storage/v1/object/list/${PRIVATE_BUCKET}`,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ prefix, limit: LIST_PAGE, offset, sortBy: { column: "name", order: "asc" } }),
      },
      sleep,
    );
    const items = await res.json();
    if (!Array.isArray(items)) break;
    for (const it of items) {
      // Folders come back with id null; our keys are flat files directly under the dog's folder.
      if (it && it.id && typeof it.name === "string" && parsePrivateMediaKey(prefix + it.name)) paths.push(prefix + it.name);
    }
    if (items.length < LIST_PAGE) break;
  }
  return paths;
}

/**
 * Ask the database which of these object paths a surviving row still uses. Returns a Set, or null when the answer cannot
 * be trusted (function missing — 0165 not applied — any error, or a non-array answer): the caller then erases NOTHING.
 */
export async function pathsStillInUse(paths, { sqlImpl = sql } = {}) {
  if (paths.length === 0) return new Set();
  try {
    const rows = await sqlImpl`SELECT public.app_media_refs_in_use(${paths}::text[]) AS in_use`;
    const inUse = rows?.[0]?.in_use;
    if (!Array.isArray(inUse)) {
      console.error(`${LOG} reference check gave no list; keeping all ${paths.length} files`);
      return null;
    }
    return new Set(inUse);
  } catch (e) {
    const why = e?.code === "42883" ? "reference check not installed (migration 0165)" : `reference check failed (${e?.code || "error"})`;
    console.error(`${LOG} ${why}; keeping all ${paths.length} files`);
    return null;
  }
}

/**
 * Step 3 (after COMMIT, outside the request transaction). Never throws; returns a summary for tests and logs.
 * deps are injectable for tests: { fetchImpl, sqlImpl, env, sleep }.
 */
export async function eraseAccountMedia(plan, deps = {}) {
  const { fetchImpl = globalThis.fetch, sqlImpl = sql, env = process.env, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = deps;
  const summary = { candidates: 0, kept: 0, erased: 0, orphaned: [], skipped: null };
  try {
    if (!plan) {
      summary.skipped = "no plan";
      return summary;
    }
    const base = env.SUPABASE_URL?.replace(/\/+$/, "");
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!base || !key) {
      summary.skipped = "storage not configured";
      console.error(`${LOG} storage not configured; no files erased`);
      return summary;
    }
    const headers = { Authorization: `Bearer ${key}`, apikey: key };
    const ctx = { fetchImpl, base, headers, sleep };

    const refs = [...plan.refs];
    for (const petId of plan.petIds || []) {
      try {
        for (const path of await listPetFolder(ctx, petId)) refs.push({ bucket: PRIVATE_BUCKET, path });
      } catch (e) {
        console.error(`${LOG} could not list a dog's private folder; its unlisted files stay:`, e?.message);
      }
    }
    const candidates = dedupe(refs);
    summary.candidates = candidates.length;
    if (candidates.length === 0) return summary;

    const inUse = await pathsStillInUse(
      [...new Set(candidates.map((c) => c.path))],
      { sqlImpl },
    );
    if (inUse === null) {
      summary.kept = candidates.length;
      summary.skipped = "reference check unavailable";
      return summary;
    }
    const toErase = candidates.filter((c) => !inUse.has(c.path));
    summary.kept = candidates.length - toErase.length;

    for (const bucket of [PUBLIC_BUCKET, PRIVATE_BUCKET]) {
      const paths = toErase.filter((c) => c.bucket === bucket).map((c) => c.path);
      for (let i = 0; i < paths.length; i += DELETE_BATCH) {
        const batch = paths.slice(i, i + DELETE_BATCH);
        try {
          await storageFetch(
            fetchImpl,
            `${base}/storage/v1/object/${bucket}`,
            { method: "DELETE", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: batch }) },
            sleep,
          );
          summary.erased += batch.length;
        } catch (e) {
          summary.orphaned.push(...batch.map((p) => `${bucket}/${p}`));
          console.error(`${LOG} delete batch failed (${e?.message}); leftover objects for clean-up:`, JSON.stringify(batch.map((p) => `${bucket}/${p}`)));
        }
      }
    }
    console.info(`${LOG} done: ${summary.erased} erased, ${summary.kept} kept (still in use), ${summary.orphaned.length} left for clean-up`);
    return summary;
  } catch (e) {
    console.error(`${LOG} unexpected error; remaining files stay:`, e?.message);
    summary.skipped = summary.skipped || "error";
    return summary;
  }
}
