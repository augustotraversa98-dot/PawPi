// Smart Entry ("talk to log"): the on/off switch every Smart Entry route checks FIRST.
//
// ANTHROPIC_API_KEY is already set on production (document reading uses it), so the key cannot keep this feature off. Only
// SMART_ENTRY_ENABLED turns it on: unset, empty or anything but a truthy word = OFF. Read on every call (not at import), so a
// test or a redeploy decides it. With the switch on, SMART_ENTRY_ALLOWED_USERS (access.js) still decides WHO: unset = nobody.

const TRUTHY = new Set(["1", "true", "on", "yes", "enabled"]);

export function isSmartEntryEnabled() {
  const raw = process.env.SMART_ENTRY_ENABLED;
  return typeof raw === "string" && TRUTHY.has(raw.trim().toLowerCase());
}

// The answer of every Smart Entry route while the switch is off. Returned before auth, database work or any provider call.
export function smartEntryDisabledResponse() {
  return Response.json({ disabled: true }, { status: 404 });
}

// The longest sentence (or short paragraph) one request may carry.
export const MAX_TEXT_LENGTH = 2000;
