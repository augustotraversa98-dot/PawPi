// The 6 digits that prove a mailbox is the one the clinic has on file (migration 0215). Pure: no DB, no sending.
import { emailLang, renderBrandedEmail } from "../layout";

const COPY = {
  es: {
    subject: "Tu código para aceptar la invitación",
    heading: "Confirmá que este email es tuyo",
    intro: (clinic) => `Alguien está aceptando la invitación de ${clinic} a PawPi. Si sos vos, escribí este código en la app.`,
    label: "Tu código:",
    expires: "Vale 15 minutos.",
    ignore: "Si no fuiste vos, no le pases el código a nadie. Sin él no se comparte nada.",
    signoff: "El equipo de PawPi",
  },
  en: {
    subject: "Your code to accept the invitation",
    heading: "Confirm this email is yours",
    intro: (clinic) => `Someone is accepting ${clinic}'s invitation to PawPi. If it's you, type this code in the app.`,
    label: "Your code:",
    expires: "It works for 15 minutes.",
    ignore: "If it wasn't you, don't give this code to anyone. Nothing is shared without it.",
    signoff: "The PawPi team",
  },
};

export function clinicConfirmEmail({ lang = "es", digits, clinicName }) {
  const L = emailLang(lang);
  const c = COPY[L];
  const { html, text } = renderBrandedEmail({
    lang: L,
    preheader: c.intro(clinicName),
    heading: c.heading,
    blocks: [{ p: c.intro(clinicName) }, { code: digits, label: c.label }, { note: c.expires }, { note: c.ignore }],
    signoff: c.signoff,
  });
  return { subject: c.subject, html, text };
}
