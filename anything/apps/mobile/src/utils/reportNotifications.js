// Bell copy for the three moderation notifications. All are SYSTEM notifications (no actor), so without this they fell
// to the generic row: the "Pet parent / Dueño/a" fallback name as the title and "New activity" for the JSON body
// (TestFlight build 50: a "not a pet" report showed "Dueño/a · Novedad" and opened the feed).
//
//   report_received  → a moderator: someone reported content. Body { report_id, target_type, target_id, reason,
//                      console_url? }. A tap opens the moderation console (console_url) in the browser.
//   report_resolved  → the reporter: a moderator decided (0207). Body { report_id, outcome: 'actioned'|'dismissed',
//                      target_type, target_id, reason, preset, note }. Removed content is gone, so the row says everything; a
//                      post that stays up opens that post.
//   content_removed  → the author of removed content (0207). Body { target_type, target_id, reason, preset, banned }.
//                      It never says who reported it. A tap opens the Terms (where the guidelines live), when set.

import { TERMS_OF_SERVICE_URL } from "@/constants/legal";

// The one-tap answers a moderator can pick (web utils/reportOutcome REMOVE_PRESETS + KEEP_PRESETS).
const PRESETS = new Set([
  "removed_not_a_pet",
  "removed_against_rules",
  "removed_spam",
  "removed_repeat",
  "kept_pet_visible",
  "kept_within_rules",
  "kept_watching",
]);

export const REPORT_NOTIFICATION_TYPES = new Set(["report_received", "report_resolved", "content_removed"]);
// Answers that are also shown to the author of removed content.
const AUTHOR_PRESETS = new Set(["removed_not_a_pet", "removed_against_rules", "removed_spam"]);

const REASON_KEYS = {
  not_a_pet: "moderation.reasonNotAPet",
  spam: "moderation.reasonSpam",
  harassment: "moderation.reasonHarassment",
  hate: "moderation.reasonHate",
  sexual: "moderation.reasonSexual",
  violence: "moderation.reasonViolence",
  other: "moderation.reasonOther",
};

// Content kinds a report can be about (content_reports.target_type). Anything newer reads "content".
const TARGET_TYPES = new Set([
  "post",
  "bark",
  "forum_thread",
  "forum_comment",
  "dm_message",
  "provider_message",
  "review",
  "pet_profile",
  "user_profile",
  "adoption_listing",
  "event",
  "social_walk",
  "lost_report",
  "provider_post",
  "provider_post_comment",
]);

function parse(body) {
  if (typeof body !== "string") return null;
  try {
    const v = JSON.parse(body);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** "This isn't a pet" etc., or null for an unknown / missing reason. */
export function reportReasonLabel(reason, t) {
  const key = REASON_KEYS[reason];
  return key ? t(key) : null;
}

/** "post" / "publicación" (with the article in Spanish, see reportTarget.* in the locales). */
export function reportTargetLabel(targetType, t) {
  return t(`reportNotif.target.${TARGET_TYPES.has(targetType) ? targetType : "other"}`);
}

/** The https URL of the moderation console carried by a report_received body, or null. */
function consoleUrlOf(payload) {
  const url = payload?.console_url;
  return typeof url === "string" && /^https:\/\//i.test(url) ? url : null;
}

/**
 * Pure: { title, message, externalUrl?, route?, staysOnScreen? } for a report notification row.
 * `route` is where a tap goes inside the app; `externalUrl` opens in the browser; otherwise the row stays put.
 */
export function reportNotificationDisplay(n, t, { rulesUrl = TERMS_OF_SERVICE_URL } = {}) {
  const payload = parse(n?.body) ?? {};
  const target = reportTargetLabel(payload.target_type, t);
  const reason = reportReasonLabel(payload.reason, t);

  if (n?.type === "report_received") {
    const url = consoleUrlOf(payload);
    const message = reason
      ? t("reportNotif.receivedBody", { target, reason })
      : t("reportNotif.receivedBodyNoReason", { target });
    return {
      title: t("reportNotif.receivedTitle"),
      message: url ? `${message} ${t("reportNotif.receivedOpenHint")}` : message,
      externalUrl: url,
      staysOnScreen: !url,
    };
  }

  if (n?.type === "content_removed") {
    const lines = [
      reason ? t("reportNotif.authorBody", { reason }) : t("reportNotif.authorBodyNoReason"),
    ];
    if (typeof payload.preset === "string" && AUTHOR_PRESETS.has(payload.preset)) {
      lines.push(t(`reportNotif.preset.${payload.preset}`));
    }
    if (rulesUrl) lines.push(t("reportNotif.authorRules"));
    return {
      title: t("reportNotif.authorTitle", { target: t(`reportNotif.ownTarget.${TARGET_TYPES.has(payload.target_type) ? payload.target_type : "other"}`) }),
      message: lines.join("\n"),
      externalUrl: rulesUrl || null,
      staysOnScreen: !rulesUrl,
    };
  }

  // report_resolved
  const removed = payload.outcome === "actioned";
  const note = typeof payload.note === "string" ? payload.note.trim() : "";
  const lines = [
    removed
      ? reason
        ? t("reportNotif.removedBody", { target, reason })
        : t("reportNotif.removedBodyNoReason", { target })
      : reason
        ? t("reportNotif.keptBody", { target, reason })
        : t("reportNotif.keptBodyNoReason", { target }),
  ];
  // The moderator's one-tap answer (0207), in the reader's language; an unknown (newer) preset is skipped.
  if (typeof payload.preset === "string" && PRESETS.has(payload.preset)) lines.push(t(`reportNotif.preset.${payload.preset}`));
  if (note) lines.push(t("reportNotif.note", { note }));
  const postId = payload.target_id;
  const opensPost = !removed && payload.target_type === "post" && postId != null && postId !== "";
  return {
    title: removed ? t("reportNotif.removedTitle", { target }) : t("reportNotif.keptTitle"),
    message: lines.join("\n"),
    route: opensPost ? { pathname: "/post", params: { postId: String(postId) } } : null,
    staysOnScreen: !opensPost,
  };
}
