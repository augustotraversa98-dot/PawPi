/** Lower case and without accents, so "clinica" finds "Clínica" and "nino" finds "Niño". */
export const normalize = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase();

const digits = (s) => String(s ?? "").replace(/\D/g, "");

/** Whether a booking is what was typed: pet, owner, service, notes, number, email, phone or ID number (dots or not). */
export function matchesBooking(b, typed) {
  const needle = normalize(typed).trim();
  if (!needle) return true;
  const words = [b.pet_name, b.owner_name, b.service_name, b.notes, b.capability, b.vet_name, b.owner_email, b.imported ? null : `#${b.id}`];
  if (words.some((word) => normalize(word).includes(needle))) return true;
  const number = /^[\d\s.+()-]+$/.test(needle) ? digits(needle) : "";
  return number !== "" && (String(b.id) === number || (number.length > 3 && [b.owner_doc, b.owner_phone].some((v) => digits(v).includes(number))));
}
