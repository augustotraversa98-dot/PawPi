import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { emitAiCall, refusalOutcome } from "@/lib/telemetry/behaviourMetrics";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { enforceAiOwnerLimit } from "@/app/api/utils/aiPayer";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, MAX_TEXT_LENGTH, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { daysBetween, realDate } from "@/app/api/utils/smartEntry/dates";
import { proposeHistoryEdits } from "@/app/api/utils/smartEntry/historyEdit";
import { loadHistoryEntries } from "@/app/api/utils/logHistoryEntries";
import { localHour, readInput as readInputMode, readPlatform, recordBehaviour } from "@/app/api/utils/behaviour";
import { refuseUnverifiedEmail } from "@/app/api/utils/emailVerification";

// POST /api/smart-entry/history-edit  { petId, text, locale: "en"|"es", timezone, today: "YYYY-MM-DD" }
//   → { edits: [{ type, id, at, action, note, previous, added }], question, applied: false, degraded? }
//
// Registrar > Historial by voice: "agregá una nota a la cena de ayer: Mango comió muy rápido" → the change, proposed. It
// WRITES NOTHING: the app shows each change and the owner accepts or rejects it; an accepted one is saved through
// PATCH /api/health/log-history, which checks access again.
//
// Same order as /parse: the switch first (404 { disabled: true }), then sign-in, input, pet access (owner or family: the
// people who may change a note; a caregiver or viewer gets 403), the Pro seam, the provider key (503), the same rate-limit
// buckets as /parse (one model call each), and only then the model. Privacy: the text is never logged or stored.
// Behaviour patterns (0194): one anonymous "edited" (ok / empty) or "failed" count, with optional input ("voice"|"text") and
// platform from the body; an owner who turned anonymous insights off is not counted.

const ClientError = (status, error) => Response.json({ error }, { status });

/** How far back a spoken change can reach: the same window Historial shows. */
export const HISTORY_EDIT_DAYS = 30;

function validTimeZone(value) {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function readInput(body) {
  const petId = Number(body?.petId);
  if (!Number.isInteger(petId) || petId <= 0 || petId > 2147483647) return { error: "petId is required" };
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return { error: "text is required" };
  if (text.length > MAX_TEXT_LENGTH) return { error: `text is longer than ${MAX_TEXT_LENGTH} characters` };
  if (body.locale !== "en" && body.locale !== "es") return { error: "locale must be en or es" };
  if (!validTimeZone(body.timezone)) return { error: "timezone is not valid" };
  const today = realDate(body.today);
  if (!today || Math.abs(daysBetween(new Date().toISOString().slice(0, 10), today)) > 2) {
    return { error: "today must be the device's date as YYYY-MM-DD" };
  }
  return { petId, text, locale: body.locale, timezone: body.timezone, today };
}

// Everything that needs the database, in one short request transaction, finished BEFORE the model is called.
const prepare = withRequestContext(async (request, { body }) => {
  const session = await auth();
  if (!session?.user?.id) return ClientError(401, "Unauthorized");

  const input = readInput(body);
  if (input.error) return ClientError(400, input.error);

  const callerId = await resolveUserId(session.user.id);
  const gate = await resolvePetLogOwner(callerId, input.petId);
  if (gate.error) {
    return Response.json({ error: gate.error, ...(gate.code ? { code: gate.code } : {}) }, { status: gate.status });
  }
  if (!(await canUseSmartEntry(callerId))) return ClientError(403, "Quick add isn't available for this account");
  const unverified = await refuseUnverifiedEmail(session.user.id);
  if (unverified) return unverified;
  if (!anthropicConfig()) return ClientError(503, "Quick add isn't set up yet");

  const limited =
    (await enforceRateLimit("smart_entry_parse", request, { userId: callerId })) ||
    (await enforceRateLimit("smart_entry_parse_daily", request, { userId: callerId })) ||
    (await enforceRateLimit("smart_entry_parse_monthly", request, { userId: callerId })) ||
    (await enforceAiOwnerLimit("smart_entry_parse", request, callerId, [input.petId])) ||
    (await enforceRateLimit("smart_entry_parse_all_daily", request, { subject: "smart-entry:all" }));
  if (limited) return limited;

  const since = new Date(Date.now() - HISTORY_EDIT_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const entries = await loadHistoryEntries(input.petId, gate.ownerUserId, since);
  return {
    behaviour: { input: readInputMode(body?.input), platform: readPlatform(body?.platform), hour: localHour(input.timezone) },
    context: { text: input.text, locale: input.locale, timezone: input.timezone, today: input.today, entries },
  };
});

const countEdit = withRequestContext(async (_request, { result, behaviour }) =>
  recordBehaviour({
    surface: "history_edit",
    ...behaviour,
    ...(result.degraded
      ? { action: "failed", outcome: "failed" }
      : { action: "edited", outcome: result.edits.length > 0 ? "ok" : "empty" }),
  }),
);

function logOutcome(started, outcome, counts = {}) {
  console.log(`[smart-entry] history-edit ${JSON.stringify({ outcome, ...counts, ms: Date.now() - started })}`);
}

async function POST(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  const started = Date.now();
  try {
    const body = await request.json().catch(() => null);
    const prepared = await prepare(request, { body });
    if (prepared instanceof Response) {
      if (prepared.status === 429 || prepared.status === 403) emitAiCall("history_edit", refusalOutcome(prepared.status));
      logOutcome(started, `refused_${prepared.status}`);
      return prepared;
    }
    const result = await proposeHistoryEdits(prepared.context);
    emitAiCall("history_edit", result.degraded ? "degraded" : "ok");
    await countEdit(request, { result, behaviour: prepared.behaviour }).catch(() => {});
    logOutcome(started, result.degraded ? result.reason : "ok", {
      entries: prepared.context.entries.length,
      edits: result.edits.length,
    });
    return Response.json({
      edits: result.edits,
      question: result.question,
      applied: false,
      ...(result.degraded ? { degraded: true } : {}),
    });
  } catch (error) {
    emitAiCall("history_edit", "error");
    console.error(`[smart-entry] history-edit failed (${error?.name || "Error"}${error?.code ? ` ${error.code}` : ""})`);
    return ClientError(500, "Something went wrong");
  }
}

export { POST };
