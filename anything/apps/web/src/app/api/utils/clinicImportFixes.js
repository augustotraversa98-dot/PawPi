// What a vet can correct in a file before saving it: the doubts grouped so that one answer settles every row that has
// the same one, and the word we would propose for each. Pure: the routes read and write the rows.
//
// A correction never changes `raw`, what the file said. It is kept beside it, in `proposed.fixes`.

import { SPECIES, VACCINES, labelFor } from "@/lib/medical/taxonomy";
import { eventDay, normalize } from "@/app/api/utils/clinicImportMatch";

const LOST = "�"; // the character left where an old system lost one
const WORD = /[\p{L}\p{N}�'-]+/gu;

// Words a clinic writes that its own file may have only broken. Anything spelt right elsewhere in the file is known too.
const COMMON = `
  Extracción Extracciones Castración Vacunación Desparasitación Esterilización Internación Operación Cirugía Curación
  Revisión Atención Aplicación Medicación Observación Evolución Infección Inflamación Lesión Lesiones Tensión Presión
  Corazón Riñón Riñones Hígado Estómago Oído Oídos Pulmón Pulmones Articulación Columna Fractura Dermatitis Otitis
  Conjuntivitis Gastroenteritis Diarrea Vómito Vómitos Convulsión Convulsiones Alergia Alérgico Alérgica Anestesia
  Ecografía Radiografía Análisis Clínica Clínico Clínicas Crónico Crónica Crónicas Médico Médica Odontología Peluquería
  Antirrábica Quíntuple Séxtuple Óctuple Cuádruple Triple Próxima Próximo Dosis Día Días Año Años Mañana Señora Señor
  Pequeño Pequeña Dueño Dueña Niño Niña También Además Según Después Está Más Sí Número Teléfono Dirección Ningún
  Perdió Comió Tomó Mejoró Empeoró Evolucionó Indicó Recetó Colocó Retiró Realizó Aplicó Vacunó Bañó Baño
  Pulgas Garrapatas Parásitos Antiparasitario Antibiótico Antibióticos Antiinflamatorio Analgésico Corticoide
  Amoxicilina Cefalexina Enrofloxacina Metronidazol Meloxicam Prednisolona Dexametasona Tramadol Ivermectina
  Praziquantel Furosemida Enalapril Insulina Fenobarbital Omeprazol Ranitidina Ketamina Propofol Dipirona
  NexGard Bravecto Simparica Credelio Frontline Advocate Advantage Advantix Revolution Stronghold Milbemax Drontal
  Comfortis Seresto Scalibor Apoquel Cytopoint Rimadyl Previcox Onsior Convenia Synulox Baytril Nobivac Vanguard
  Recombitek Felocell Purevax Eurican Canigen Basken Total Full Endogard Panacur
  Labrador Golden Caniche Bulldog Francés Inglés Ovejero Alemán Pastor Belga Dóberman Rottweiler Bóxer Pitbull Beagle
  Chihuahua Yorkshire Maltés Schnauzer Siamés Persa Mestizo Mestiza Salchicha Pequinés Dálmata Galgo
  Muñoz Núñez Peña Ibáñez Gómez González Rodríguez Fernández López Martínez García Pérez Sánchez Ramírez Álvarez Giménez
  Jiménez Gutiérrez Domínguez Vázquez Vásquez Hernández Díaz Suárez Benítez Méndez Cáceres Román Acuña Ordóñez Castaño
  Muiño Patiño Treviño Zúñiga Saldaño Avendaño Quiñones Marañón Nuñez Yáñez José María Andrés Nicolás Martín Sofía Lucía
  Agustín Joaquín Tomás Matías Sebastián Adrián Julián Hernán Germán Román Ramón Raúl Iñaki Begoña Inés Mónica
  Verónica Héctor Óscar César Ángel Ángela Iván Rocío Belén Víctor Simón Damián Fabián Cristián Gastón Estefanía
  Córdoba Tucumán Neuquén Paraná Río Martínez Constitución Belgrano Güemes Perón`;

const wordsOf = (text) => String(text ?? "").match(WORD) ?? [];

/** word without accents or case -> the spellings seen, the file's own first. */
function dictionary(texts) {
  const known = new Map();
  const learn = (text, weight) => {
    for (const word of wordsOf(text)) {
      if (word.length < 3 || word.includes(LOST) || !/\p{L}/u.test(word)) continue;
      const key = normalize(word);
      const spellings = known.get(key) ?? known.set(key, new Map()).get(key);
      spellings.set(word, (spellings.get(word) ?? 0) + weight);
    }
  };
  learn(COMMON, 0.5);
  for (const vaccine of VACCINES) learn(vaccine.es, 0.5);
  for (const species of SPECIES) learn(labelFor("species", species), 0.5);
  for (const text of texts) learn(text, 1);
  return known;
}

const isUpper = (text) => text === text.toUpperCase() && text !== text.toLowerCase();

/** The one word that fits a broken one, or null: two that fit are not a suggestion. */
function mendWord(word, known) {
  const letters = word.replaceAll(LOST, "");
  if (letters.length < 2 || !/\p{L}/u.test(letters)) return null;
  // One mark is one lost letter. Several in a row can be one that took more than one byte.
  const pattern = new RegExp(
    `^${word
      .toLowerCase()
      .split(/(�+)/)
      .map((piece) => (piece.startsWith(LOST) ? `\\S{1,${piece.length}}` : piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
      .join("")}$`,
    "u",
  );
  const found = new Map();
  for (const [key, spellings] of known) {
    for (const [spelling, times] of spellings) {
      if (!pattern.test(spelling.toLowerCase())) continue;
      const best = found.get(key);
      if (!best || times > best.times) found.set(key, { spelling, times });
    }
  }
  if (found.size !== 1) return null;
  const [{ spelling }] = [...found.values()];
  if (isUpper(letters) && letters.length > 1) return spelling.toUpperCase();
  return /^\p{Ll}/u.test(word) ? spelling.replace(/^\p{Lu}/u, (first) => first.toLowerCase()) : spelling;
}

/** A text with its lost letters put back, or null when any of its words has no single answer. */
export function mendText(text, known) {
  let sure = true;
  const mended = String(text).replace(WORD, (word) => {
    if (!word.includes(LOST)) return word;
    const whole = mendWord(word, known);
    if (!whole) sure = false;
    return whole ?? word;
  });
  return sure && !mended.includes(LOST) ? mended : null;
}

// A person with only a name is settled by giving any of these; every other doubt, by its own cell.
const CONTACT = ["client.doc_number", "client.phone", "client.email"];
// The same wrong date on two rows is two mistakes; the same misspelt vaccine is one.
const OWN_ROW = /(_date|_on|\.date|\.time)$/;

// Where else the value of a field can be: a name in two columns, or one list that mixes everything.
const ALSO = {
  "client.name": ["client.first_name", "client.last_name"],
  "treatment.name": ["record.detail", "record.type"],
  "treatment.kind": ["record.type", "treatment.name"],
  "treatment.given_on": ["record.date"],
  "visit.visit_date": ["record.date"],
  "appointment.date": ["record.date"],
};

/** The day we understood in the cell of a field. */
const dayOf = (field, parsed) => {
  const [part, name] = field.split(".");
  return (part === "record" ? eventDay(parsed) : parsed?.[part]?.[name]) ?? null;
};

/**
 * The rows with one kind of doubt, joined when a single answer is enough for all of them.
 * `rows` are { id, row_number, sheet, client, patient, raw, parsed, issues, fixes }; `texts` every cell of the file, read only
 * when letters were lost.
 */
export function groupDoubts(code, rows, mapping, texts = () => []) {
  const cellsOf = (code, field, row) => {
    const cell = (one) => {
      const header = Object.keys(mapping).find((name) => mapping[name] === one);
      return header ? [{ header, written: row.fixes?.[header] ?? row.raw?.[header] ?? "" }] : [];
    };
    if (code === "client_name_only") return CONTACT.flatMap(cell);
    const own = cell(field);
    if (own.length > 0) return own;
    const others = (ALSO[field] ?? []).flatMap(cell);
    return field === "client.name" ? others : others.filter((one) => one.written).concat(others).slice(0, 1);
  };
  const known = code === "text_damaged" ? dictionary(texts()) : null;
  const groups = new Map();
  for (const row of rows) {
    for (const issue of row.issues ?? []) {
      if (issue.code !== code) continue;
      const cells = cellsOf(code, issue.field, row);
      // One answer for many rows only when they say the same thing in the same column. An empty cell says nothing, and
      // two people with one name are two.
      const written = cells.length === 1 ? cells[0].written : null;
      const key = !written || OWN_ROW.test(issue.field) ? `${row.id}|${issue.field}` : `${cells[0].header}|${written}`;
      const group = groups.get(key);
      if (group) {
        if (!group.ids.includes(row.id)) group.ids.push(row.id);
        continue;
      }
      let suggestion = null;
      if (code === "text_damaged" && written) suggestion = mendText(written, known);
      if (code === "vaccine_key_suggested") suggestion = VACCINES.find(({ key }) => key === row.suggested_vaccine)?.es ?? null;
      groups.set(key, {
        ids: [row.id],
        row: row.row_number,
        sheet: row.sheet ?? null,
        client: row.client ?? null,
        patient: row.patient ?? null,
        written: issue.value ?? null,
        read: code === "date_ambiguous" ? dayOf(issue.field, row.parsed) : null,
        cells,
        suggestion: suggestion && suggestion !== written ? suggestion : null,
      });
    }
  }
  return [...groups.values()];
}
