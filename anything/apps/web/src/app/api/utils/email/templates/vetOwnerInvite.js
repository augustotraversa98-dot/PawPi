// The vet-to-owner invitation: a clinic that moved its records to PawPi invites a client to claim their pet.
// Spanish by default and on purpose (lang: "es"): never derive the language from the clinic or the owner.
// "Florencia de Vet Patitas Felices te invita a PawPi" — the clinic is the sender people recognise, PawPi is
// the place the history now lives. Pure: no DB, no sending. The import / invite flow owns the link and the
// code (their shape, expiry and redemption); this file only presents them.
//
// vetOwnerInviteEmail({...}) → { subject, text, html, headers }

import { emailLang, renderBrandedEmail, safeUrl, unsubscribeHeaders } from "../layout";

const joinNames = (names, and) => {
  const list = names.filter(Boolean);
  if (list.length <= 1) return list[0] || "";
  return `${list.slice(0, -1).join(", ")} ${and} ${list[list.length - 1]}`;
};

const COPY = {
  es: {
    and: "y",
    yourPet: "tu mascota",
    yourPets: "tus mascotas",
    subject: (sender, clinic) => (sender ? `${sender} de ${clinic} te invita a PawPi` : `${clinic} te invita a PawPi`),
    preheader: (pets) => `La historia de ${pets} ya está lista para vos, gratis y en tu celular.`,
    heading: (pets) => `La historia de ${pets} ya te espera en PawPi`,
    hello: (name) => (name ? `Hola ${name},` : "Hola,"),
    intro: (sender, clinic, pets) =>
      `${sender ? `${sender}, de ${clinic},` : clinic} te invita a tener la historia clínica de ${pets} en PawPi, siempre a mano.`,
    consent: (clinic) =>
      `${clinic} ya tiene estos datos en su ficha de clientes. No se comparte nada con tu cuenta hasta que aceptes la invitación.`,
    highlightsTitle: "Lo que ya está cargado",
    benefitsTitle: "Con PawPi vas a poder",
    benefits: (pets) => [
      `Ver las vacunas, visitas y recetas de ${pets} desde tu celular.`,
      "Recibir un aviso antes de cada vacuna o control.",
      "Compartir la historia con tu familia o con otro veterinario cuando quieras.",
    ],
    button: "Aceptar la invitación",
    buttonHint: "Si todavía no tenés la app, el link te lleva a descargarla y después seguís desde donde quedaste.",
    codeLabel: "¿Preferís escribir el código? Abrí PawPi, tocá «Tengo un código de invitación» y escribí:",
    expires: (date) => `La invitación vale hasta el ${date}.`,
    free: "PawPi es gratis para vos. La historia es tuya: decidís qué compartir y con quién.",
    notYou: (clinic) => `Si no sos cliente de ${clinic}, podés ignorar este email.`,
    reason: (clinic) => `Te escribimos porque ${clinic} cargó tu email en su ficha de clientes.`,
    signoff: (clinic) => `Con cariño, ${clinic} y el equipo de PawPi`,
  },
  en: {
    and: "and",
    yourPet: "your pet",
    yourPets: "your pets",
    subject: (sender, clinic) => (sender ? `${sender} from ${clinic} invites you to PawPi` : `${clinic} invites you to PawPi`),
    preheader: (pets) => `${pets}'s history is ready for you, free and on your phone.`,
    heading: (pets) => `${pets}'s history is waiting for you on PawPi`,
    hello: (name) => (name ? `Hi ${name},` : "Hi,"),
    intro: (sender, clinic, pets) =>
      `${sender ? `${sender}, from ${clinic},` : clinic} invites you to keep ${pets}'s medical history on PawPi, always with you.`,
    consent: (clinic) =>
      `${clinic} already holds this information in its client file. Nothing is shared with your account until you accept the invitation.`,
    highlightsTitle: "Already on file",
    benefitsTitle: "With PawPi you can",
    benefits: (pets) => [
      `See ${pets}'s vaccines, visits and prescriptions on your phone.`,
      "Get a heads-up before every vaccine or check-up.",
      "Share the history with your family or another vet whenever you want.",
    ],
    button: "Accept the invitation",
    buttonHint: "If you don't have the app yet, the link takes you to download it and you pick up right where you left off.",
    codeLabel: "Rather type a code? Open PawPi, tap “I have an invite code” and enter:",
    expires: (date) => `This invitation is valid until ${date}.`,
    free: "PawPi is free for you. The history is yours: you decide what to share and with whom.",
    notYou: (clinic) => `If you're not a client of ${clinic}, you can ignore this email.`,
    reason: (clinic) => `You're getting this because ${clinic} has your email on their client file.`,
    signoff: (clinic) => `Warmly, ${clinic} and the PawPi team`,
  },
};

function formatDate(value, lang) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "es-AR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(d);
}

const clean = (s) => (typeof s === "string" ? s.trim() : "");

/**
 * @param {{
 *   lang?: 'es'|'en',
 *   senderName?: string,        the staff member who sent it, first name ("Florencia"); optional
 *   clinicName: string,         the business name ("Vet Patitas Felices")
 *   ownerFirstName?: string,
 *   petNames?: string[],        one or more pets this invitation covers
 *   inviteUrl: string,          the deep link (opens the app, or the store, with the invite prefilled)
 *   inviteCode?: string,        the same invitation as a code to type by hand
 *   expiresAt?: Date|string,
 *   highlights?: string[],      short "already on file" lines ("3 vacunas", "Última visita: 2 de noviembre")
 *   unsubscribeUrl: string,     REQUIRED opt-out link: footer link + one-click List-Unsubscribe headers
 * }} input
 */
export function vetOwnerInviteEmail({
  lang = "es",
  senderName,
  clinicName,
  ownerFirstName,
  petNames = [],
  inviteUrl,
  inviteCode,
  expiresAt,
  highlights = [],
  unsubscribeUrl,
} = {}) {
  // A clinic writing to people who never signed up: no opt-out link, no send.
  if (!safeUrl(unsubscribeUrl)) throw new Error("vetOwnerInviteEmail: unsubscribeUrl (http/https) is required");
  const L = emailLang(lang);
  const c = COPY[L];
  const clinic = clean(clinicName) || (L === "en" ? "Your vet" : "Tu veterinaria");
  const sender = clean(senderName);
  const names = (Array.isArray(petNames) ? petNames : [petNames]).map(clean).filter(Boolean);
  const pets = names.length ? joinNames(names, c.and) : c.yourPet;
  const link = safeUrl(inviteUrl);
  const code = clean(inviteCode);
  const expires = formatDate(expiresAt, L);
  const facts = (highlights || []).map(clean).filter(Boolean).slice(0, 6);

  const { html, text } = renderBrandedEmail({
    lang: L,
    preheader: c.preheader(pets),
    kicker: clinic,
    heading: c.heading(pets),
    blocks: [
      { p: c.hello(clean(ownerFirstName)) },
      { p: c.intro(sender, clinic, pets) },
      { p: c.consent(clinic) },
      facts.length > 0 && { title: c.highlightsTitle },
      facts.length > 0 && { list: facts },
      { title: c.benefitsTitle },
      { list: c.benefits(pets) },
      link && { button: { label: c.button, url: link } },
      link && { note: c.buttonHint },
      code && { divider: true },
      code && { code, label: c.codeLabel },
      expires && { note: c.expires(expires) },
      { note: c.free },
      { note: c.notYou(clinic) },
    ],
    signoff: c.signoff(clinic),
    footer: { reason: c.reason(clinic), unsubscribeUrl },
  });

  return { subject: c.subject(sender, clinic), text, html, headers: unsubscribeHeaders(unsubscribeUrl) };
}
