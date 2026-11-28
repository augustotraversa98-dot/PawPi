// Smart Entry ("talk to log"): the two server calls. The server proposes, it never saves (utils/smartEntry/save does that,
// through the existing add routes, only for what the owner confirms). Nothing here logs the owner's text.

export const MAX_TEXT_LENGTH = 2000;

/** { enabled }. A 404 is the server's "off"; any other problem throws (the caller then shows nothing). */
export async function fetchSmartEntryStatus() {
  const res = await fetch("/api/smart-entry/status");
  if (res.status === 404) return { enabled: false };
  if (!res.ok) throw new Error(`smart entry status ${res.status}`);
  const data = await res.json();
  return { enabled: data?.enabled === true };
}

/** The IANA time zone of the phone, or "UTC" when the engine cannot tell. */
export function deviceTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * Ask for a proposal. NEVER throws.
 * @returns {Promise<{ ok: true, items: object[], questions: object[] } | { ok: false, reason: "offline"|"busy"|"disabled"|"denied"|"failed" }>}
 */
export async function requestProposal({ petId, text, locale, today, species }) {
  let res;
  try {
    res = await fetch("/api/smart-entry/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ petId, text, locale, timezone: deviceTimeZone(), today, species: species || undefined }),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (res.status === 429) return { ok: false, reason: "busy" };
  if (res.status === 404) return { ok: false, reason: "disabled" };
  if (res.status === 403) return { ok: false, reason: "denied" };
  if (!res.ok) return { ok: false, reason: "failed" };
  try {
    const data = await res.json();
    if (data?.degraded || !Array.isArray(data?.items)) return { ok: false, reason: "failed" };
    return { ok: true, items: data.items, questions: Array.isArray(data.questions) ? data.questions : [] };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
