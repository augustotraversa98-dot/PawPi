// Real screenshots for the use-case landing pages, taken on the iOS simulator (phone) and the iPad
// (business panel) with the demo accounts, in both languages. Files: public/images/landing/<lang>/<key>.webp.
// A key missing in one language falls back to the homepage screenshot (Spanish) or the other language,
// and the page then notes which language the screen is in.

import { HOME_IMAGES } from "../home/copy.js";

const PHONE = { kind: "phone", width: 640, height: 1391 };
const PANEL = { kind: "panel", width: 1200, height: 826 };

const BOTH = ["es", "en"];
const ES_ONLY = ["es"];

export const LANDING_SHOTS = {
  health: { ...PHONE, langs: BOTH },
  routines: { ...PHONE, langs: BOTH },
  vet: { ...PHONE, langs: BOTH },
  "share-sections": { ...PHONE, langs: BOTH },
  "share-review": { ...PHONE, langs: BOTH },
  "share-link": { ...PHONE, langs: ES_ONLY },
  "hub-access": { ...PHONE, langs: BOTH },
  emergency: { ...PHONE, langs: BOTH },
  family: { ...PHONE, langs: BOTH },
  "family-role": { ...PHONE, langs: BOTH },
  services: { ...PHONE, langs: BOTH },
  "lost-found": { ...PHONE, langs: BOTH },
  "lost-mode": { ...PHONE, langs: BOTH },
  // The Spanish adoption screens were captured before the pet photos loaded, so Spanish uses the
  // homepage's adoption screenshot for the hero and skips the detail screen.
  adoption: { ...PHONE, langs: ["en"] },
  "adoption-detail": { ...PHONE, langs: ["en"] },
  "adoption-apps": { ...PHONE, langs: BOTH },
  "biz-dashboard": { ...PANEL, langs: BOTH },
  "biz-request": { ...PANEL, langs: BOTH },
  "biz-calendar": { ...PANEL, langs: BOTH },
  "biz-services": { ...PANEL, langs: BOTH },
  "biz-reviews": { ...PANEL, langs: BOTH },
  "biz-patients": { ...PANEL, langs: BOTH },
  "biz-record": { ...PANEL, langs: BOTH },
  "biz-storefront": { ...PANEL, langs: BOTH },
};

/**
 * The image for `key` in `lang`: { src, width, height, kind, framed?, localized }. `framed` marks a homepage
 * store screenshot, whose device frame is part of the image (Screenshot draws none around it). `localized` is false when the
 * screen shown is not in the page's language (a Spanish-only shot, or a legacy home screenshot on the
 * English page). Returns null for an unknown key.
 */
export function landingShot(key, lang) {
  if (!key) return null;
  const shot = LANDING_SHOTS[key];
  const home = HOME_IMAGES[key];
  if (shot && shot.langs.includes(lang)) return fileShot(key, shot, lang, true);
  // The homepage screenshots are Spanish screens.
  if (home && lang === "es") return { ...home, kind: "phone", framed: true, localized: true };
  if (shot) return fileShot(key, shot, shot.langs[0], false);
  if (home) return { ...home, kind: "phone", framed: true, localized: false };
  return null;
}

function fileShot(key, shot, shotLang, localized) {
  return {
    src: `/images/landing/${shotLang}/${key}.webp`,
    width: shot.width,
    height: shot.height,
    kind: shot.kind,
    localized,
  };
}

/** The screenshot next to guide `index` of a page, only when it is a screen in the page's language. */
export function guideShot(slug, index, lang) {
  const shot = landingShot(LANDING_GUIDE_SHOTS[slug]?.[index], lang);
  return shot?.localized ? shot : null;
}

/** The page's gallery for `lang`: [{ shot, caption }], only screens in the page's language. */
export function landingGallery(slug, lang) {
  return (LANDING_GALLERIES[slug] ?? [])
    .map((item) => ({ shot: landingShot(item.key, lang), caption: item[lang] }))
    .filter((item) => item.shot?.localized);
}

/** Every landing image file (for tests). */
export function landingShotFiles() {
  return Object.entries(LANDING_SHOTS).flatMap(([key, shot]) =>
    shot.langs.map((lang) => `/images/landing/${lang}/${key}.webp`),
  );
}

// Which screenshot goes next to each step-by-step guide (by guide order), per page slug.
export const LANDING_GUIDE_SHOTS = {
  salud: ["routines"],
  "historia-clinica": ["share-sections", "share-link"],
  "familia-y-cuidadores": ["family-role"],
  comunidad: ["lost-mode"],
  adopcion: ["adoption-detail"],
  "negocios/veterinarias": ["biz-record"],
  "negocios/peluquerias-y-adiestradores": ["biz-calendar"],
};

// A short "what it looks like" gallery under the guides: extra real screens with a caption.
export const LANDING_GALLERIES = {
  "historia-clinica": [
    { key: "share-review", es: "Antes de compartir, revisás qué ve la veterinaria y por cuánto tiempo.", en: "Before sharing, you review what the vet will see and for how long." },
    { key: "hub-access", es: "En Mi espacio ves quién tiene acceso a los datos de tu mascota.", en: "My Hub shows who has access to your pet's data." },
  ],
  adopcion: [
    { key: "adoption-apps", es: "Seguís el estado de cada postulación desde la app.", en: "Track each application's status from the app." },
  ],
  negocios: [
    { key: "biz-request", es: "Las solicitudes de turno llegan al panel para confirmar o rechazar.", en: "Booking requests land in the panel to confirm or decline." },
    { key: "biz-reviews", es: "Las reseñas de tus clientes, en un solo lugar.", en: "Your clients' reviews, all in one place." },
    { key: "biz-services", es: "Tus servicios con precio, duración y seña.", en: "Your services with price, duration and deposit." },
  ],
  "negocios/veterinarias": [
    { key: "biz-request", es: "Confirmás o rechazás cada solicitud de turno.", en: "Confirm or decline each booking request." },
    { key: "biz-dashboard", es: "El tablero muestra turnos, ingresos y próximos pacientes.", en: "The dashboard shows bookings, revenue and upcoming patients." },
  ],
  "negocios/pet-shops": [
    { key: "biz-services", es: "Cargás tus productos y servicios con precio, duración y seña.", en: "List your products and services with price, duration and deposit." },
  ],
  "negocios/refugios": [
    { key: "adoption-apps", es: "Quien se postula sigue el estado de su solicitud desde la app.", en: "Applicants track their application's status from the app." },
  ],
};
