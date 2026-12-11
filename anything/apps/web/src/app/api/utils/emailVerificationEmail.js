import { CODE_TTL_MINUTES } from "@/app/api/utils/emailVerification";

// The confirmation code email, in the app's language (`lang` from the app: 'en', anything else = es-AR).
const COPY = {
  en: {
    subject: (code) => `${code} is your PawPi code`,
    hi: "Hi,",
    body: "Type this code in PawPi to confirm your email:",
    expires: (m) => `It expires in ${m} minutes.`,
    ignore: "If you didn't ask for this, you can ignore this email.",
  },
  es: {
    subject: (code) => `${code} es tu código de PawPi`,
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
  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#3B241B;line-height:1.6">
      <p>${c.hi}</p>
      <p>${c.body}</p>
      <p style="font-size:32px;font-weight:800;letter-spacing:6px;color:#3B241B;margin:16px 0">${safe}</p>
      <p style="color:#7A6254;font-size:14px">${c.expires(CODE_TTL_MINUTES)}</p>
      <p style="color:#7A6254;font-size:14px">${c.ignore}</p>
      <p>— PawPi</p>
    </div>
  `;
  return { subject: c.subject(safe), text, html };
}
