// Chat payment safety (anti-phishing). Scammers pose as a business, a vet or PawPi itself in chat and ask for card
// details, passwords or one-time codes. Two checks, shared by the server (web) and the app (mobile keeps a copy with the
// same tests):
//   - containsCardNumber(text): a real-looking payment card number (15-19 digits, spaces or dashes allowed, a known card
//     prefix, valid Luhn check digit). Chat refuses to send it: no business on PawPi needs a card number in chat.
//     Phone numbers (at most 13 digits) and Argentine CBU/CVU (22 digits) never match.
//   - asksForSecrets(text): a message that asks for a card number, CVV, password or verification code. The app shows the
//     reader a short warning under it. Never blocks anything (false positives only cost a hint).

const fold = (text) =>
  String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

function luhnValid(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

// Visa 4, Mastercard 51-55 / 2221-2720, Amex 34/37, Diners 36/38/300-305, Discover/Elo/UnionPay 6, JCB 35.
const CARD_PREFIX = /^(4|5[1-5]|2(2[2-9][1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720)|3[47]|3[0689]|35|6)/;

export function containsCardNumber(text) {
  const runs = String(text ?? "").match(/\d(?:[ .-]?\d){14,}/g) ?? [];
  return runs.some((run) => {
    const digits = run.replace(/\D/g, "");
    return digits.length >= 15 && digits.length <= 19 && CARD_PREFIX.test(digits) && luhnValid(digits);
  });
}

const SECRET_ASKS = [
  /\b(numero|nro|datos|digitos) de (tu |la )?tarjeta\b/,
  /\b(card number|card details|credit card number|debit card number)\b/,
  /\b(cvv|cvc|cvv2|codigo de seguridad|security code)\b/,
  /\b(codigo|clave) (de verificacion|de seguridad|que te (llego|mandamos|enviamos)|por sms|de acceso)\b/,
  /\b(verification code|one[- ]time (code|password)|otp code|the code (we|i) (just )?sent)\b/,
  /\b(tu|su|your) (contrasena|password|clave)\b/,
  /\bhome ?banking\b/,
];

export function asksForSecrets(text) {
  const folded = fold(text);
  if (!folded) return false;
  return SECRET_ASKS.some((re) => re.test(folded));
}

// The standard 422 for a card number in a chat message (server only).
export const CARD_NUMBER_REJECTION = {
  error: "Card numbers can't be sent in chat. PawPi never asks for card details in chat: pay only inside the app.",
  code: "card_number_blocked",
};

/** Routes: `const blocked = cardNumberResponse(text); if (blocked) return blocked;` */
export function cardNumberResponse(text) {
  return containsCardNumber(text) ? Response.json(CARD_NUMBER_REJECTION, { status: 422 }) : null;
}
