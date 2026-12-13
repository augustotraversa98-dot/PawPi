import { Platform } from "react-native";
import { eventPlaceLabel } from "@/utils/calendarFormat";
import { formatLocalDateTime } from "@/utils/localeDateTime";

// Juntadas: "Cómo llegar" and the text a host sends to invite people.

function coordsOf(e) {
  const lat = Number(e?.lat);
  const lng = Number(e?.lng);
  return e?.lat != null && e?.lng != null && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

// Directions to the pin, or to the typed address when the event has no pin. null = nothing to go to.
export function eventDirectionsUrl(e, os = Platform.OS) {
  const c = coordsOf(e);
  const place = eventPlaceLabel(e);
  if (!c && !place) return null;
  const dest = c ? `${c.lat},${c.lng}` : encodeURIComponent(place);
  return os === "ios"
    ? `http://maps.apple.com/?daddr=${dest}`
    : `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
}

// A plain message any chat app shows well: what, when, where, a maps link, and where to get PawPi.
export function eventInviteMessage(e, t) {
  const lines = [t("events.inviteIntro", { title: e?.title || "" })];
  if (e?.starts_at) {
    const d = new Date(e.starts_at);
    if (!Number.isNaN(d.getTime())) lines.push(`🗓 ${formatLocalDateTime(d, { year: undefined })}`);
  }
  const place = eventPlaceLabel(e);
  if (place) lines.push(`📍 ${place}`);
  const c = coordsOf(e);
  if (c) lines.push(`https://maps.google.com/?q=${c.lat},${c.lng}`);
  if (e?.description) lines.push("", e.description);
  lines.push("", t("events.inviteFooter"));
  return lines.join("\n");
}
