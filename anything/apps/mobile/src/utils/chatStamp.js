import { formatLocalTime, formatLocalDateTime } from "./localeDateTime";
import { toValidDate } from "./canonicalDateTime";

// The time stamp above a group of chat messages. Today's messages show the time only; older ones also show
// the day, so a conversation from August doesn't read as if it happened today at 13:51 (QA night 2026-12-05).
// The year is added only when it isn't the current one.
export function formatChatStamp(value, now = new Date()) {
  const d = toValidDate(value);
  if (!d) return "";
  const sameDay =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return formatLocalTime(d);
  return formatLocalDateTime(d, d.getFullYear() === now.getFullYear() ? { year: undefined } : undefined);
}
