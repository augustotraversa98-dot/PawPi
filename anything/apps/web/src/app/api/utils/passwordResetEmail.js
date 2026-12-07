import { RESET_TOKEN_TTL_MINUTES } from "@/app/api/utils/passwordResetToken";

// The email is written in the language of the page (or app) the person asked from: `lang` in the body,
// 'en' or anything else = es-AR, PawPi's primary language. The link carries the same `?lang=` so the
// reset page opens in it too. (No account lookup: this request has no identity, see below.)
const RESET_COPY = {
  en: {
    subject: "Reset your PawPi password",
    hi: "Hi,",
    asked: "Someone asked to reset the password for your PawPi account. If that was you, open this link to choose a new one:",
    askedHtml: "Someone asked to reset the password for your PawPi account. If that was you, choose a new one:",
    button: "Set a new password",
    expires: (m) => `This link works once and expires in ${m} minutes.`,
    ignore: "If you didn't ask for this, you can ignore this email — your password stays as it is.",
  },
  es: {
    subject: "Restablecé tu contraseña de PawPi",
    hi: "Hola,",
    asked: "Alguien pidió restablecer la contraseña de tu cuenta de PawPi. Si fuiste vos, abrí este link para elegir una nueva:",
    askedHtml: "Alguien pidió restablecer la contraseña de tu cuenta de PawPi. Si fuiste vos, elegí una nueva:",
    button: "Elegir una contraseña nueva",
    expires: (m) => `Este link se puede usar una sola vez y vence en ${m} minutos.`,
    ignore: "Si no lo pediste vos, podés ignorar este email: tu contraseña sigue igual.",
  },
};

export const resetLang = (value) => (value === "en" ? "en" : "es");

export function resetEmailBody(link, lang = "es") {
  const c = RESET_COPY[resetLang(lang)];
  const text = [
    c.hi,
    "",
    c.asked,
    "",
    link,
    "",
    c.expires(RESET_TOKEN_TTL_MINUTES),
    "",
    c.ignore,
    "",
    "— PawPi 🐾",
  ].join("\n");

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#3B241B;line-height:1.6">
      <p>${c.hi}</p>
      <p>${c.askedHtml}</p>
      <p>
        <a href="${link}" style="display:inline-block;background:#FF6F61;color:#fff;text-decoration:none;padding:12px 20px;border-radius:12px;font-weight:bold">
          ${c.button}
        </a>
      </p>
      <p style="color:#7A6254;font-size:14px">
        ${c.expires(RESET_TOKEN_TTL_MINUTES)}
      </p>
      <p style="color:#7A6254;font-size:14px">
        ${c.ignore}
      </p>
      <p>— PawPi 🐾</p>
    </div>
  `;

  return { subject: c.subject, text, html };
}
