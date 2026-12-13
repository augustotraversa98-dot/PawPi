import { CODE_TTL_MINUTES } from "@/app/api/utils/emailVerification";
import { renderBrandedEmail } from "@/app/api/utils/email/layout";

// The confirmation code email, in the app's language (`lang` from the app: 'en', anything else = es-AR).
const COPY = {
  en: {
    subject: (code) => `${code} is your PawPi code`,
    title: "Confirm your email",
    hi: "Hi,",
    body: "Type this code in PawPi to confirm your email:",
    expires: (m) => `It expires in ${m} minutes.`,
    ignore: "If you didn't ask for this, you can ignore this email.",
  },
  es: {
    subject: (code) => `${code} es tu código de PawPi`,
    title: "Confirmá tu email",
    hi: "Hola,",
    body: "Escribí este código en PawPi para confirmar tu email:",
    expires: (m) => `Vence en ${m} minutos.`,
    ignore: "Si no lo pediste vos, podés ignorar este email.",
  },
};

export const codeLang = (value) => (value === "en" ? "en" : "es");

export function verificationEmailBody(code, lang = "es") {
  const c = COPY[codeLang(lang)];
  const safe = String(code).replace(/\D/g, "").slice(0, 6);
  const text = [c.hi, "", c.body, "", safe, "", c.expires(CODE_TTL_MINUTES), "", c.ignore, "", "— PawPi"].join("\n");
  const { html } = renderBrandedEmail({
    lang,
    preheader: c.subject(safe),
    heading: c.title,
    blocks: [{ p: c.hi }, { p: c.body }, { code: safe }, { note: c.expires(CODE_TTL_MINUTES) }, { note: c.ignore }],
  });
  return { subject: c.subject(safe), text, html };
}
