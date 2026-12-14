import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { enforceAiOwnerLimit } from "@/app/api/utils/aiPayer";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { daysBetween, realDate } from "@/app/api/utils/smartEntry/dates";
import { readKnownTopics } from "@/app/api/utils/smartEntry/knownRead";
import { nextTurn, readTurns } from "@/app/api/utils/smartEntry/converse";
import { keepOpening, openingKey, readOpening } from "@/app/api/utils/smartEntry/openingCache";
import { refuseUnverifiedEmail } from "@/app/api/utils/emailVerification";

// POST /api/smart-entry/converse { petId, locale: "en"|"es", today: "YYYY-MM-DD", turns: [{ who: "pawpi"|"owner", text }] }
//   → { say, done }
//
// `turns: []` asks for the OPENING: PawPi speaks first, against the pet's file, greeting the owner by first name and
// saying where to start. Every later call carries the conversation so far and must include the owner's own words.
//
// The Voice tab's conversation: what PawPi says next, from what was said so far and what is on the pet's file (see
// utils/smartEntry/converse.js). Writes nothing: when it is done the app sends the conversation to /parse and the owner
// reviews the proposed records.
//
// Order: the switch (404), sign-in, the pet gate (owner or family, like /parse and /known), the Quick add allowlist, the
// model key (503), input, then the limits; only then the reads and the model. A model failure is a 502 and the app goes on
// with its own simple "¿Algo más?".
//
// The opening is kept for the rest of the day (utils/smartEntry/openingCache.js), so a mis-tap on the mic button costs
// nothing to tap again; the key carries a fingerprint of the file, so the line is recomputed as soon as it changes.
//
// Privacy: the conversation is never logged or stored. The log line carries the outcome, turn count and latency only.

const ClientError = (status, error, code) => Response.json({ error, ...(code ? { code } : {}) }, { status });

function readInput(body) {
  const petId = Number(body?.petId);
  if (!Number.isInteger(petId) || petId <= 0 || petId > 2147483647) return { error: "petId is required" };
  if (body.locale !== "en" && body.locale !== "es") return { error: "locale must be en or es" };
  const today = realDate(body.today);
  if (!today || Math.abs(daysBetween(new Date().toISOString().slice(0, 10), today)) > 2) {
    return { error: "today must be the device's date as YYYY-MM-DD" };
  }
  const turns = readTurns(body.turns);
  if (!turns) return { error: "turns must be the conversation so far, with at least one answer from the owner (or empty for the opening line)" };
  return { petId, locale: body.locale, today, turns };
}

const prepare = withRequestContext(async (request, { body }) => {
  const session = await auth();
  if (!session?.user?.id) return ClientError(401, "Unauthorized");
  const userId = await resolveUserId(session.user.id);
  // Only to greet them by name in the opening; it never reaches the record or a log line.
  const owner = session.user.name;
  const input = readInput(body);
  if (input.error) return ClientError(400, input.error);
  const gate = await resolvePetLogOwner(userId, input.petId);
  if (gate.error) return ClientError(gate.status, gate.error);
  if (!(await canUseSmartEntry(userId))) return ClientError(403, "Quick add isn't available for this account");
  const unverified = await refuseUnverifiedEmail(session.user.id);
  if (unverified) return unverified;
  if (!anthropicConfig()) return ClientError(503, "Quick add isn't set up yet", "not_configured");
  const limited =
    (await enforceRateLimit("smart_entry_converse", request, { userId })) ||
    (await enforceRateLimit("smart_entry_converse_daily", request, { userId })) ||
    (await enforceAiOwnerLimit("smart_entry_converse", request, userId, [input.petId])) ||
    (await enforceRateLimit("smart_entry_converse_all_daily", request, { subject: "smart-entry:converse" }));
  if (limited) return limited;
  // Both reads at once: every turn of a spoken conversation waits on this route.
  const [[row], topics] = await Promise.all([
    sql`SELECT to_jsonb(p) AS pet FROM pets p WHERE id = ${input.petId} LIMIT 1`,
    readKnownTopics({ petId: input.petId, anchor: gate.ownerUserId, today: input.today }),
  ]);
  return { ...input, userId, owner, pet: row?.pet || {}, topics };
});

function logOutcome(started, outcome, facts = {}) {
  console.log(`[smart-entry] converse ${JSON.stringify({ outcome, ...facts, ms: Date.now() - started })}`);
}

async function POST(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  const started = Date.now();
  try {
    const body = await request.json().catch(() => null);
    const prepared = await prepare(request, { body });
    if (prepared instanceof Response) {
      logOutcome(started, `refused_${prepared.status}`);
      return prepared;
    }
    const opening = prepared.turns.length === 0;
    const key = opening ? openingKey(prepared) : null;
    const kept = readOpening(key);
    if (kept) {
      logOutcome(started, "cached", { turns: 0 });
      return Response.json({ say: kept, done: false });
    }
    const result = await nextTurn(prepared);
    const facts = { turns: prepared.turns.length };
    if (result.degraded) {
      logOutcome(started, "degraded", facts);
      return ClientError(502, "PawPi could not answer right now", "model");
    }
    if (opening) keepOpening(key, result.say);
    logOutcome(started, result.done ? "done" : "ok", facts);
    return Response.json({ say: result.say, done: result.done });
  } catch (error) {
    console.error(`[smart-entry] converse failed (${error?.name || "Error"})`);
    return ClientError(500, "Something went wrong");
  }
}

export { POST };
