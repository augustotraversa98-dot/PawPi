// WhatsApp messages a clinic sends from its own phone: PawPi writes the text and opens the chat (wa.me), and the person
// at the clinic presses send. Leaf module, used by the panel and by the invitation route. The words are always Spanish
// (es-AR): the clinics are in Argentina and their clients' language is unknown.

/**
 * A phone as a clinic writes it -> the digits WhatsApp wants, or null when we can't tell. Argentine mobiles are
 * "54 9 <area><number>", without the 0 and the 15 people write: "011 15-5555-0799", "(0351) 15 555 0799", "11-5555-0799".
 * With no area code the number is nobody's yet, so it is never guessed. Of two numbers, the first.
 */
export function whatsappNumber(phone) {
  const first = String(phone ?? "").split(/[/;,|]|\s[yo]\s/i)[0].trim();
  let digits = first.replace(/\D/g, "").replace(/^00/, "");
  if (/^(\+|00)/.test(first) && !digits.startsWith("54")) return /^\d{8,15}$/.test(digits) ? digits : null;
  digits = digits.replace(/^54/, "").replace(/^9(?=\d{10}$)/, "").replace(/^0/, "");
  const withFifteen = /^(11|[23]\d{2,3})15(\d+)$/.exec(digits);
  if (digits.length === 12 && withFifteen) digits = withFifteen[1] + withFifteen[2];
  return /^(11|[23]\d)\d{8}$/.test(digits) ? `549${digits}` : null;
}

export const whatsappLink = (number, text) => `https://wa.me/${number}?text=${encodeURIComponent(text)}`;

const day = (iso) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
};
const hello = (name) => {
  const first = String(name ?? "").trim().split(/\s+/)[0];
  return first ? `Hola ${first}` : "Hola";
};
const all = (names) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`);

export const whatsappText = {
  invite: ({ client, clinic, pets, link, code, expiresOn }) =>
    [
      `${hello(client)}, te escribimos de ${clinic}. Ya podés ver en PawPi la historia de ${all(pets)}: vacunas, visitas y tratamientos. Es gratis.`,
      `Abrila acá: ${link}`,
      `O escribí este código en la app PawPi: ${code}`,
      `Te va a pedir los últimos 4 números de este teléfono. Sirve una sola vez, hasta el ${day(expiresOn)}.`,
    ].join("\n\n"),
  visit: ({ client, clinic, pet, date, time }) =>
    `${hello(client)}, te escribimos de ${clinic}. Te recordamos el turno${pet ? ` de ${pet}` : ""}: ${day(date)}${time ? ` a las ${time}` : ""}. Si no podés venir, avisanos por acá.`,
  due: ({ client, clinic, pet, name, date, today }) =>
    `${hello(client)}, te escribimos de ${clinic}. A ${pet} le ${date < today ? "tocaba" : "toca"} ${name} el ${day(date)}. ¿Querés que te guardemos un turno?`,
  free: ({ client, clinic }) => `${hello(client)}, te escribimos de ${clinic}. `,
};
