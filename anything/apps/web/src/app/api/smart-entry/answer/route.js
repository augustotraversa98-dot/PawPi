import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { enforceAiOwnerLimit, petIdsFrom } from "@/app/api/utils/aiPayer";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { daysBetween, realDate } from "@/app/api/utils/smartEntry/dates";
import { ANSWER_FIELDS, answerQuestion, MAX_ANSWER_LENGTH } from "@/app/api/utils/smartEntry/answer";
import { refuseUnverifiedEmail } from "@/app/api/utils/emailVerification";

// POST /api/smart-entry/answer
//   { field, question?, text, locale: "en"|"es", timezone, today: "YYYY-MM-DD", from?, to? } → { value } (null = not understood)
//
// Quick add's follow-up: the owner answered one question ("¿Qué días corrió?" → "el martes y el finde") in words the app
// could not read by itself. One tiny model call returns the value for THAT field, checked like a proposal. Writes nothing,
// reads no pet: the app puts the value in the field and the owner still reviews and saves.
//
// Order: the switch first, then sign-in, the Quick add allowlist, the model key (503), input, and the limits. Privacy: the
// answer and the question are never logged or stored; the log line carries the field, outcome and latency only.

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

function readInput(body) {
  if (!ANSWER_FIELDS.includes(body?.field)) return { error: "field is not valid" };
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return { error: "text is required" };
  if (text.length > MAX_ANSWER_LENGTH) return { error: `text is longer than ${MAX_ANSWER_LENGTH} characters` };
  if (body.locale !== "en" && body.locale !== "es") return { error: "locale must be en or es" };
  if (!validTimeZone(body.timezone)) return { error: "timezone is not valid" };
  const today = realDate(body.today);
  if (!today || Math.abs(daysBetween(new Date().toISOString().slice(0, 10), today)) > 2) {
    return { error: "today must be the device's date as YYYY-MM-DD" };
  }
  const question = typeof body.question === "string" ? body.question.slice(0, 200) : "";
  return { field: body.field, question, text, locale: body.locale, timezone: body.timezone, today, from: body.from, to: body.to };
}

const prepare = withRequestContext(async (request, { body }) => {
  const session = await auth();
  if (!session?.user?.id) return ClientError(401, "Unauthorized");
  const userId = await resolveUserId(session.user.id);
  if (!(await canUseSmartEntry(userId))) return ClientError(403, "Quick add isn't available for this account");
  const unverified = await refuseUnverifiedEmail(session.user.id);
  if (unverified) return unverified;
  if (!anthropicConfig()) return ClientError(503, "Quick add isn't set up yet");
  const input = readInput(body);
  if (input.error) return ClientError(400, input.error);
  const limited =
    (await enforceRateLimit("smart_entry_answer", request, { userId })) ||
    (await enforceRateLimit("smart_entry_answer_daily", request, { userId })) ||
    (await enforceAiOwnerLimit("smart_entry_answer", request, userId, petIdsFrom(body))) ||
    (await enforceRateLimit("smart_entry_answer_all_daily", request, { subject: "smart-entry:answer" }));
  if (limited) return limited;
  return { input };
});

function logOutcome(started, outcome, facts = {}) {
  console.log(`[smart-entry] answer ${JSON.stringify({ outcome, ...facts, ms: Date.now() - started })}`);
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
    const result = await answerQuestion(prepared.input);
    const outcome = result.degraded ? "degraded" : result.value === null ? "not_understood" : "ok";
    logOutcome(started, outcome, { field: prepared.input.field });
    return Response.json({ value: result.value, ...(result.degraded ? { degraded: true } : {}) });
  } catch (error) {
    console.error(`[smart-entry] answer failed (${error?.name || "Error"})`);
    return ClientError(500, "Something went wrong");
  }
}

export { POST };
