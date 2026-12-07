// Bell-row sentences for lost-pet alerts, in the recipient's language (app_recipient_locale: 'en', else es-AR).
// The mobile bell shows a lost_alert row's body as written, so the sentence must already be in the reader's
// language — before this, every follower read "Rex is missing near Palermo. Keep an eye out!" in English.

/** Pure: the alert a follower gets when a pet they follow is marked lost. */
export function lostAlertBody(locale, { petName, area } = {}) {
  const en = locale === "en";
  const name = (petName && String(petName).trim()) || (en ? "A pet you follow" : "Una mascota que seguís");
  const where = area && String(area).trim();
  if (en) return `${name} is missing${where ? ` near ${where}` : ""}. Keep an eye out!`;
  return `${name} se perdió${where ? ` cerca de ${where}` : ""}. ¡Prestá atención!`;
}

/** Pure: the alert the owner gets when someone reports a sighting of their lost pet. */
export function sightingBody(locale) {
  return locale === "en"
    ? "New sighting reported for your lost pet"
    : "Alguien reportó haber visto a tu mascota perdida";
}

export const toLocale = (value) => (value === "en" ? "en" : "es");
