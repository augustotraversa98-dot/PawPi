// E11 — the delivered weekly-digest copy (push body + email), EN + ES.
//
// The PUSH body is a compact JSON payload the mobile client localizes by type (the booking/adoption
// notification pattern) — the server never guesses the user's language for the in-app surface. The
// EMAIL is server-rendered in the recipient's stored locale (FF1: user_profiles.preferred_locale,
// 'en'|'es'), defaulting to the app's Spanish (es-AR) fallback when null. Warm and honest for every
// `state`: a quiet/empty week is never a shame frame.

import { renderBrandedEmail, withoutPaws } from "@/app/api/utils/email/layout";

/** The compact JSON body stored on the 'weekly_digest' notification; localized on the client. */
export function digestPushBody({ petName, walks, ringDays, streak, state, weekStart }) {
  return JSON.stringify({
    pet: petName ?? null,
    walks: Number(walks) || 0,
    ring_days: Number(ringDays) || 0,
    streak: Number(streak) || 0,
    state: state || "rich",
    week_start: weekStart ?? null,
  });
}

const EMAIL = {
  es: {
    subjectRich: (n) => `La semana de ${n} 🐾`,
    subjectQuiet: (n) => `Un lindo momento de ${n} esta semana 🐾`,
    subjectEmpty: (n) => `${n} te espera esta semana 🐾`,
    rich: (n, w, r, s) =>
      `¡Qué semana la de ${n}! ${w} ${w === 1 ? "paseo" : "paseos"}, ${r}/7 días con el aro cerrado` +
      (s > 0 ? `, y una racha de ${s} ${s === 1 ? "día" : "días"}` : "") +
      `. Abrí PawPi para ver el resumen y compartirlo. 🐾`,
    quiet: (n) =>
      `Una semana más tranquila para ${n} — y está perfecto. Guardamos un lindo momento para vos. ` +
      `Un paseo corto es una hermosa forma de arrancar la semana. 🐾`,
    empty: (n) =>
      `Esta semana estuvo tranquila. Cuando quieras, una foto o un paseo de ${n} arrancan de nuevo el aro. ` +
      `Te esperamos. 🐾`,
    subjectAll: "La semana de tus mascotas 🐾",
    headingAll: "La semana de tus mascotas",
    introAll: (c) => `Así estuvo la semana de tus ${c} mascotas. 🐾`,
  },
  en: {
    subjectRich: (n) => `${n}'s week 🐾`,
    subjectQuiet: (n) => `One nice moment from ${n} this week 🐾`,
    subjectEmpty: (n) => `${n} is waiting for you this week 🐾`,
    rich: (n, w, r, s) =>
      `What a week for ${n}! ${w} ${w === 1 ? "walk" : "walks"}, ${r}/7 days with the ring closed` +
      (s > 0 ? `, and a ${s}-day streak` : "") +
      `. Open PawPi to see the recap and share it. 🐾`,
    quiet: (n) =>
      `A quieter week for ${n} — and that's okay. We saved one nice moment for you. ` +
      `A short walk is a lovely way to start the week. 🐾`,
    empty: (n) =>
      `A quiet week. Whenever you're ready, a photo or a walk with ${n} starts the ring again. ` +
      `We're here. 🐾`,
    subjectAll: "Your pets' week 🐾",
    headingAll: "Your pets' week",
    introAll: (c) => `Here's how the week went for your ${c} pets. 🐾`,
  },
};

const petFallback = (locale) => (locale === "en" ? "your pup" : "tu compañero");

// The one warm+honest line for a pet's week, in the recipient's locale.
function petLine(L, n, { walks = 0, ringDays = 0, streak = 0, state = "rich" }) {
  if (state === "empty") return L.empty(n);
  if (state === "quiet") return L.quiet(n);
  return L.rich(n, walks, ringDays, streak);
}

/** Render the email { subject, text } for a locale (default es-AR fallback). */
export function digestEmail({ locale = "es", petName, walks = 0, ringDays = 0, streak = 0, state = "rich" }) {
  const L = EMAIL[locale] || EMAIL.es;
  const n = petName || petFallback(locale);
  const subject =
    state === "empty" ? L.subjectEmpty(n) : state === "quiet" ? L.subjectQuiet(n) : L.subjectRich(n);
  const text = petLine(L, n, { walks, ringDays, streak, state });
  const { html } = renderBrandedEmail({
    lang: locale,
    preheader: withoutPaws(text),
    heading: withoutPaws(subject),
    blocks: [{ p: withoutPaws(text) }],
    footer: {
      reason:
        locale === "en"
          ? "You get this weekly recap because you turned it on in PawPi."
          : "Recibís este resumen semanal porque lo activaste en PawPi.",
    },
  });
  return { subject, text, html };
}

/**
 * ONE weekly email per OWNER, covering every pet on the account ("tus mascotas"), with a
 * recognisable section per pet. A single-pet account still gets the exact single-pet email.
 *
 * @param {{ locale?: 'es'|'en', pets: Array<{ petName?: string, walks?: number, ringDays?: number,
 *   streak?: number, state?: 'rich'|'quiet'|'empty' }> }} input
 */
export function digestEmailForOwner({ locale = "es", pets = [] }) {
  if (pets.length === 1) return digestEmail({ locale, ...pets[0] });
  const L = EMAIL[locale] || EMAIL.es;
  const lines = pets.map((pet) => ({
    name: pet.petName || petFallback(locale),
    line: petLine(L, pet.petName || petFallback(locale), pet),
  }));
  const intro = L.introAll(pets.length);
  // Every per-pet line already names the pet, so the text twin needs no "Name:" prefix; the HTML
  // gets the name as the section heading.
  const text = [intro, ...lines.map(({ line }) => line)].join("\n\n");
  const { html } = renderBrandedEmail({
    lang: locale,
    preheader: withoutPaws(intro),
    heading: L.headingAll,
    blocks: [
      { p: withoutPaws(intro) },
      ...lines.map(({ name, line }) => ({ section: { title: name, body: withoutPaws(line) } })),
    ],
    footer: {
      reason:
        locale === "en"
          ? "You get this weekly recap because you turned it on in PawPi."
          : "Recibís este resumen semanal porque lo activaste en PawPi.",
    },
  });
  return { subject: L.subjectAll, text, html };
}
