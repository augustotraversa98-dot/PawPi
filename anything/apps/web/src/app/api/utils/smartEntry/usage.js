// Voice usage meter (migration 0190): one anonymous counter per day and speech-to-text provider, so the admin console can
// show how much of the provider's credit is used. It holds NO user id, no audio, no transcript, no pet and no device:
// only "one more take, this long, it worked or not". The same for everyone, whatever their insights choice, because it is
// a bill meter, not a record about a person.
//
// Best-effort: never throws and never makes the person wait for a retry. Before 0190 is applied it does nothing.

import sql from "@/app/api/utils/sql";
import { emitVoiceTake } from "@/lib/telemetry/behaviourMetrics";

const PROVIDER = /^[a-z][a-z0-9_]{1,29}$/;

/** @returns {Promise<boolean>} whether the take was counted */
export async function recordVoiceUsage({ provider, ok, seconds } = {}) {
  if (typeof provider !== "string" || !PROVIDER.test(provider)) return false;
  const secs = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) : 0;
  try {
    const rows = await sql`SELECT app_record_voice_usage(${provider}, ${ok === true}, ${secs}) AS ok`;
    const counted = rows?.[0]?.ok === true;
    // Grafana mirrors the meter only once the database counted the take, so both show the same numbers.
    if (counted) emitVoiceTake({ provider, ok: ok === true, seconds: secs });
    return counted;
  } catch (e) {
    // 42883 / 42P01: 0190 not applied yet. Anything else: the meter misses one take, the person still gets the text.
    if (e?.code !== "42883" && e?.code !== "42P01") console.error("[smart-entry] voice usage not counted:", e?.code ?? "error");
    return false;
  }
}
