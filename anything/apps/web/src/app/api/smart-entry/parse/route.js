import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { emitAiCall, refusalOutcome } from "@/lib/telemetry/behaviourMetrics";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { enforceAiOwnerLimit } from "@/app/api/utils/aiPayer";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { computePetAge, toDateString } from "@/app/api/utils/petAge";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, MAX_TEXT_LENGTH, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { daysBetween, realDate } from "@/app/api/utils/smartEntry/dates";
import { parseSmartEntry } from "@/app/api/utils/smartEntry/parse";
import { readTopic } from "@/app/api/utils/smartEntry/guided";
import { countBy, localHour, quickAddCategory, readInput as readInputMode, readPlatform, recordBehaviour, recordBehaviourCounts } from "@/app/api/utils/behaviour";
import { refuseUnverifiedEmail } from "@/app/api/utils/emailVerification";

// POST /api/smart-entry/parse
//   { petId | petIds: number[] (1–MAX_PETS), text, locale: "en"|"es", timezone, today: "YYYY-MM-DD", species?, topic?,
//     input?: "voice"|"text", platform?: "ios"|"android"|"web" }
//   → { items (each with pet_id), questions, applied: false, degraded? }
//
// Several pets: the owner can talk about all of them at once; every pet in petIds is checked exactly like petId, and the
// model can only name one of THOSE pets. topic: a guided question key (guided.js), or absent.
//
// Returns a PROPOSAL and WRITES NOTHING about the pet: the owner reviews it in the app, which then creates each accepted item
// through the existing add routes (their own owner-or-Editor gates and attribution apply there).
//
// Order matters: the switch first (404 { disabled: true } before any other work), then sign-in, input, pet access (a Viewer
// or caregiver gets 403), Pro seam, provider key (503), rate limit, and only then the model.
//
// Privacy: the text is never logged and never stored. The one log line carries counts, latency and outcome.
// Behaviour patterns (0194): after the model answers, the anonymous daily counters get "proposed" per item kind (or
// "nothing" / "failed"), with input (voice / typed), part of day and platform. No text, no pet, no id; an owner who turned
// anonymous insights off is not counted (the database decides). input and platform only feed those counters.

const ClientError = (status, error) => Response.json({ error }, { status });

function validTimeZone(value) {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const MAX_PETS = 10;
const validId = (n) => Number.isInteger(n) && n > 0 && n <= 2147483647;

function readPetIds(body) {
  if (Array.isArray(body?.petIds)) {
    const ids = [...new Set(body.petIds.map(Number))];
    if (ids.length === 0 || ids.length > MAX_PETS || !ids.every(validId)) return null;
    return ids;
  }
  const petId = Number(body?.petId);
  return validId(petId) ? [petId] : null;
}

function readInput(body) {
  const petIds = readPetIds(body);
  if (!petIds) return { error: `petId (or petIds, 1 to ${MAX_PETS}) is required` };
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return { error: "text is required" };
  if (text.length > MAX_TEXT_LENGTH) return { error: `text is longer than ${MAX_TEXT_LENGTH} characters` };
  if (body.locale !== "en" && body.locale !== "es") return { error: "locale must be en or es" };
  if (!validTimeZone(body.timezone)) return { error: "timezone is not valid" };
  const today = realDate(body.today);
  // The device's calendar day: at most a day or so away from the server's.
  if (!today || Math.abs(daysBetween(new Date().toISOString().slice(0, 10), today)) > 2) {
    return { error: "today must be the device's date as YYYY-MM-DD" };
  }
  const species = typeof body.species === "string" ? body.species.slice(0, 40) : null;
  if (body.topic !== undefined && body.topic !== null && !readTopic(body.topic)) return { error: "topic is not valid" };
  return {
    petIds,
    text,
    locale: body.locale,
    timezone: body.timezone,
    today,
    species,
    topic: readTopic(body.topic),
    input: readInputMode(body.input),
    platform: readPlatform(body.platform),
  };
}

// Everything that needs the database, in one short request transaction, finished BEFORE the model is called.
const prepare = withRequestContext(async (request, { body }) => {
  const session = await auth();
  if (!session?.user?.id) return ClientError(401, "Unauthorized");

  const input = readInput(body);
  if (input.error) return ClientError(400, input.error);

  const callerId = await resolveUserId(session.user.id);
  // Every pet is checked the same way; one the caller may not log for refuses the whole request.
  for (const petId of input.petIds) {
    const gate = await resolvePetLogOwner(callerId, petId);
    if (gate.error) {
      return Response.json({ error: gate.error, ...(gate.code ? { code: gate.code } : {}) }, { status: gate.status });
    }
  }
  if (!(await canUseSmartEntry(callerId))) return ClientError(403, "Quick add isn't available for this account");
  const unverified = await refuseUnverifiedEmail(session.user.id);
  if (unverified) return unverified;
  if (!anthropicConfig()) return ClientError(503, "Quick add isn't set up yet");

  const limited =
    (await enforceRateLimit("smart_entry_parse", request, { userId: callerId })) ||
    (await enforceRateLimit("smart_entry_parse_daily", request, { userId: callerId })) ||
    (await enforceRateLimit("smart_entry_parse_monthly", request, { userId: callerId })) ||
    (await enforceAiOwnerLimit("smart_entry_parse", request, callerId, input.petIds)) ||
    (await enforceRateLimit("smart_entry_parse_all_daily", request, { subject: "smart-entry:all" }));
  if (limited) return limited;

  const pets = [];
  for (const petId of input.petIds) {
    const [row] = await sql`SELECT to_jsonb(p) AS pet FROM pets p WHERE id = ${petId} LIMIT 1`;
    const pet = row?.pet;
    if (!pet) return ClientError(403, "Pet not found or access denied");
    const age = computePetAge(pet, input.today);
    pets.push({
      id: petId,
      name: typeof pet.name === "string" ? pet.name.slice(0, 60) : "",
      // The stored species decides; the app's value is used only for a single pet that has none.
      species: pet.species || (input.petIds.length === 1 ? input.species : null),
      birthday: toDateString(pet.birthday),
      ageMonths: age ? age.years * 12 + age.months : null,
    });
  }

  return {
    behaviour: { input: input.input, platform: input.platform, hour: localHour(input.timezone) },
    context: {
      text: input.text,
      locale: input.locale,
      timezone: input.timezone,
      today: input.today,
      pets,
      ...(input.topic ? { topic: input.topic } : {}),
    },
  };
});

// Its own short request transaction (the model call above runs outside one), so the database knows who is counted.
const countProposal = withRequestContext(async (_request, { result, behaviour }) => {
  const base = { surface: "quick_add", ...behaviour };
  if (result.degraded) return recordBehaviour({ ...base, action: "failed", outcome: "failed" });
  if (result.items.length === 0) return recordBehaviour({ ...base, action: "nothing", outcome: "empty" });
  return recordBehaviourCounts(countBy(result.items.map(quickAddCategory)), { ...base, action: "proposed" });
});

function logOutcome(started, outcome, counts = {}) {
  console.log(`[smart-entry] parse ${JSON.stringify({ outcome, ...counts, ms: Date.now() - started })}`);
}

async function POST(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  const started = Date.now();
  try {
    // A parse error message quotes the body, so it is swallowed here and never logged.
    const body = await request.json().catch(() => null);
    const prepared = await prepare(request, { body });
    if (prepared instanceof Response) {
      if (prepared.status === 429 || prepared.status === 403) emitAiCall("quick_add", refusalOutcome(prepared.status));
      logOutcome(started, `refused_${prepared.status}`);
      return prepared;
    }
    const result = await parseSmartEntry(prepared.context);
    emitAiCall("quick_add", result.degraded ? "degraded" : "ok");
    await countProposal(request, { result, behaviour: prepared.behaviour }).catch(() => {});
    logOutcome(started, result.degraded ? result.reason : "ok", {
      items: result.items.length,
      questions: result.questions.length,
    });
    return Response.json({
      items: result.items,
      questions: result.questions,
      applied: false,
      ...(result.degraded ? { degraded: true } : {}),
    });
  } catch (error) {
    emitAiCall("quick_add", "error");
    console.error(`[smart-entry] parse failed (${error?.name || "Error"}${error?.code ? ` ${error.code}` : ""})`);
    return ClientError(500, "Something went wrong");
  }
}

export { POST };
