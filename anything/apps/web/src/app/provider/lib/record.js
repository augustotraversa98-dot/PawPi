// How the record screens show a stored date and open a stored file. Leaf module: no React, no router.

import { formatDay } from "../i18n/lib/format";

// A date column or timestamp as the screen shows it: YYYY-MM-DD in English, dd/MM/yyyy in Spanish. A timestamp
// (created_at, vet_edited_at) is the day it was in Argentina, not the UTC day: a note at 22:30 kept its own date.
export function formatRecordDate(value, lang, timeZone) {
  if (!value) return "—";
  return formatDay(value, lang, timeZone) || String(value).slice(0, 10);
}

const PRIVATE_KEY = /^pets\/\d+\/[a-zA-Z0-9._-]+$/;

// Where a stored file opens from: a private key goes through the authenticated media route as this provider; an
// https address opens as it is; anything else is not linked.
export function recordFileHref(value, providerId) {
  if (typeof value !== "string") return null;
  if (PRIVATE_KEY.test(value) && !value.includes("..")) {
    return `/api/media?key=${encodeURIComponent(value)}&providerId=${encodeURIComponent(providerId)}`;
  }
  return /^https:\/\//i.test(value) ? value : null;
}

// Who added something through a record link: their name, or that they had no account. `copy` is the record copy.
export function linkAuthorName(row, copy) {
  if (row.external_author_name === "Former member") return copy.notes.formerMember;
  return row.external_author_name || copy.notes.anonymous;
}
