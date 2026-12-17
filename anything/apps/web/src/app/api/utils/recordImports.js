/** How many rows a proposal actually proposed. */
export function countRecords(records) {
  if (!records || typeof records !== "object") return 0;
  return Object.values(records).reduce((n, rows) => n + (Array.isArray(rows) ? rows.length : 0), 0);
}

// The words the bell uses when a document has been read and is waiting for its owner (migration 0220). EN + ES, same
// shape as the other owner notifications (see utils/carePlans → sentBody).

/** "We read Buddy's document: 4 records to check." */
export function importReadyBody(locale, { petName, count } = {}) {
  const lang = locale === "en" ? "en" : "es";
  const n = Number(count) || 0;
  const pet = (petName && String(petName).trim()) || (lang === "en" ? "your dog" : "tu perro");
  if (lang === "en") {
    return `We read a document for ${pet} and found ${n} ${n === 1 ? "record" : "records"}. Check them and add the ones that are right.`;
  }
  return `Leímos un documento de ${pet} y encontramos ${n} ${n === 1 ? "registro" : "registros"}. Revisalos y agregá los que estén bien.`;
}

/** "Something arrived for Buddy: 2 files, waiting to be read." Mail (0221), which nobody has read yet. */
export function arrivedBody(locale, { petName, count } = {}) {
  const lang = locale === "en" ? "en" : "es";
  const n = Number(count) || 0;
  const pet = (petName && String(petName).trim()) || (lang === "en" ? "your dog" : "tu perro");
  if (lang === "en") {
    return `${n} ${n === 1 ? "document" : "documents"} for ${pet} arrived by email. Open the history to have them read and check what they say.`;
  }
  return `${n === 1 ? "Llegó" : "Llegaron"} ${n} ${n === 1 ? "documento" : "documentos"} de ${pet} por mail. Abrí la historia para que los leamos y revisar lo que dicen.`;
}
