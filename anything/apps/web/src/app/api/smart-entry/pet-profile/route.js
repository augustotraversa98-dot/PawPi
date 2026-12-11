import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { enforceAiOwnerLimit } from "@/app/api/utils/aiPayer";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { daysBetween, realDate } from "@/app/api/utils/smartEntry/dates";
import { MAX_PROFILE_TEXT, PROFILE_FIELDS, readPetProfile } from "@/app/api/utils/smartEntry/petProfile";
import { refuseUnverifiedEmail } from "@/app/api/utils/emailVerification";

// POST /api/smart-entry/pet-profile
//   { text, locale: "en"|"es", today: "YYYY-MM-DD", asking? } → { fields }
//
// Onboarding by voice: the owner described the new pet ("Es una periquito, se llama Phoebe, nació en marzo 2024") and the
// app fills the wizard with what was said. `asking` is the step the app had just asked about, so a short answer
// ("tres kilos") lands on it. Writes nothing, reads no pet: the owner still reviews every step and creates the profile.
//
// Order: the switch first, then sign-in, the Quick add allowlist, the model key (503), input, and the limits. Privacy: the
// words are never logged or stored; the log line carries the outcome, how many fields were filled, and latency only.

const ClientError = (status, error) => Response.json({ error }, { status });

function readInput(body) {
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return { error: "text is required" };
  if (text.length > MAX_PROFILE_TEXT) return { error: `text is longer than ${MAX_PROFILE_TEXT} characters` };
  if (body.locale !== "en" && body.locale !== "es") return { error: "locale must be en or es" };
  const today = realDate(body.today);
  if (!today || Math.abs(daysBetween(new Date().toISOString().slice(0, 10), today)) > 2) {
    return { error: "today must be the device's date as YYYY-MM-DD" };
  }
  if (body.asking !== undefined && body.asking !== null && !PROFILE_FIELDS.includes(body.asking)) {
    return { error: "asking is not valid" };
  }
  return { text, locale: body.locale, today, asking: body.asking ?? null };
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
    (await enforceRateLimit("smart_entry_profile", request, { userId })) ||
    (await enforceRateLimit("smart_entry_profile_daily", request, { userId })) ||
    (await enforceAiOwnerLimit("smart_entry_profile", request, userId)) ||
    (await enforceRateLimit("smart_entry_profile_all_daily", request, { subject: "smart-entry:profile" }));
  if (limited) return limited;
  return { input };
});

function logOutcome(started, outcome, facts = {}) {
  console.log(`[smart-entry] pet-profile ${JSON.stringify({ outcome, ...facts, ms: Date.now() - started })}`);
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
    const result = await readPetProfile(prepared.input);
    const filled = Object.keys(result.fields).length;
    logOutcome(started, result.degraded ? "degraded" : filled ? "ok" : "nothing", { filled });
    return Response.json({ fields: result.fields, ...(result.degraded ? { degraded: true } : {}) });
  } catch (error) {
    console.error(`[smart-entry] pet-profile failed (${error?.name || "Error"})`);
    return ClientError(500, "Something went wrong");
  }
}

export { POST };
