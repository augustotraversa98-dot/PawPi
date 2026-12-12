// Bell rows whose body the server stored as an English sentence (lost-pet alerts before they were localized
// server-side, and food recalls, which the database writes in English). Shown raw, a Spanish user read
// "Rex is missing near Palermo. Keep an eye out!" in an otherwise Spanish bell. Recognised English sentences
// are re-rendered from localized copy; anything else (already-localized rows, free text) is returned as is.

const RECALL_PREFIX = "A product matching your pet's food was recalled: ";
const LOST_RE = /^(.+?) is missing(?: near (.+?))?\. Keep an eye out!$/;
const SIGHTING_EN = "New sighting reported for your lost pet";

function looksLikeJsonObject(body) {
  const s = body.trim();
  if (!s.startsWith("{") || !s.endsWith("}")) return false;
  try {
    const v = JSON.parse(s);
    return v !== null && typeof v === "object" && !Array.isArray(v);
  } catch {
    return false;
  }
}

/** Pure: the text to show for a server notification `n` ({ type, body }). */
export function localizeServerBody(n, t) {
  const body = typeof n?.body === "string" ? n.body : "";
  if (!body) return t("notifications.newActivity");
  // A structured (JSON) body is data for a type this build has no copy for (a type newer than the build). Never show
  // the raw JSON ({"service":"Chequeos","provider":...}): a plain "New activity" reads better.
  if (looksLikeJsonObject(body)) return t("notifications.newActivity");
  if (n.type === "food_recall" && body.startsWith(RECALL_PREFIX)) {
    const reason = body.slice(RECALL_PREFIX.length).trim();
    return reason ? t("notifications.foodRecallBody", { reason }) : t("notifications.foodRecallBodyGeneric");
  }
  if (n.type === "lost_alert") {
    if (body === SIGHTING_EN) return t("notifications.lostSightingBody");
    const m = body.match(LOST_RE);
    if (m) {
      return m[2]
        ? t("notifications.lostAlertBodyNear", { name: m[1], area: m[2] })
        : t("notifications.lostAlertBody", { name: m[1] });
    }
  }
  return body;
}
