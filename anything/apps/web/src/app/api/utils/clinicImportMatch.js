// Who is who in a vet's import: the one place that decides whether a row is about a person or an animal we already have.
// Pure and in memory. The preview uses it on the file alone, the commit on the file plus the clinic's own records, so
// the number the vet is promised is the number that gets written.
//
// THE RULE: joining two different people, or two different animals, mixes medical histories and is worse than having
// one twice. So a match needs evidence, any contradiction between the two refuses it, and two equally good answers are
// an error for a person to settle (`AMBIGUOUS`), never a choice made here.

export const AMBIGUOUS = Symbol("ambiguous");

export const normalize = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** "20-30111222-3" (CUIT/CUIL of a person), "30.111.222" and "30111222" are the same person's document. */
export function docKey(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 11 && /^2[0347]/.test(digits)) return digits.slice(2, 10).replace(/^0+/, "");
  return digits.length >= 7 ? digits.replace(/^0+/, "") : null;
}

/** "+54 9 11 5555-1234", "011 15 5555-1234" and "11 5555 1234" are one phone. */
export function phoneKey(value) {
  // Two phones in one cell ("11 5555-1234 / 4555-1234"): the first is the one.
  const parts = String(value ?? "").split(/[/;,|]| y | o /).map((part) => part.replace(/\D/g, ""));
  let digits = (parts.find((part) => part.length >= 8) ?? "").replace(/^00/, "");
  if (digits.length < 8) return null;
  if (digits.length >= 12 && digits.startsWith("54")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("9")) digits = digits.slice(1);
  digits = digits.replace(/^0/, "");
  // The old mobile "15" between the area code (2 to 4 digits) and the number: 11 15 5555 1234.
  if (digits.length === 12) digits = digits.replace(/^(11|[2-3]\d{2,3})15/, "$1");
  // "15-5555-1234": a Buenos Aires mobile without its area code.
  if (digits.length === 10 && digits.startsWith("15")) digits = `11${digits.slice(2)}`;
  return digits;
}

const TITLES = new Set(["flia", "familia", "fam", "sr", "sra", "srta", "dr", "dra", "don", "dona", "de", "del", "la", "los", "y"]);
const words = (name) => normalize(name).split(" ").filter((word) => word.length > 1 && !TITLES.has(word));

/** "González, María", "GONZALEZ MARIA" and "Flia. González" can be one person; "Juan Pérez" and "Ana Pérez" cannot. */
export function namesAgree(a, b) {
  const [small, big] = [words(a), words(b)].sort((x, y) => x.length - y.length);
  return small.length > 0 && small.every((word) => big.includes(word));
}

const ref = (value) => normalize(value) || null;
const chip = (value) => String(value ?? "").replace(/\s/g, "").toLowerCase() || null;
const day = (value) => (value ? (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10) : null);
const clash = (a, b) => Boolean(a && b && a !== b);
const only = (found) => (found.length > 1 ? AMBIGUOUS : found[0]?.id ?? null);

/**
 * Of two animals of one person with the same name, the one that was alive on the day of the row.
 *
 * A clinic that had Coco until 2023 and has Coco since is the commonest namesake there is, and a person should not be
 * asked about it row by row: a visit after the first Coco died is the second one's, a visit before the second was born
 * is the first one's. It only ever settles a doubt — when the day leaves none or both of them possible, the entries
 * come back untouched and the vet is still the one who answers.
 */
const onThatDay = (entries, when) => {
  if (!when || entries.length < 2) return entries;
  const alive = entries.filter((entry) => !(entry.died && entry.died < when) && !(entry.born && entry.born > when));
  return alive.length === 1 ? alive : entries;
};

const push = (map, key, entry) => {
  if (!key) return;
  if (map.has(key)) map.get(key).push(entry);
  else map.set(key, [entry]);
};

export class ImportIndex {
  constructor() {
    this.clients = { ref: new Map(), doc: new Map(), email: new Map(), phone: new Map(), name: new Map(), words: new Map() };
    this.patients = { chip: new Map(), ref: new Map(), client: new Map() };
    this.log = []; // how to take back each thing added, last first
    this.entries = []; // what was added since the last write
    this.ids = new Set(); // every client
  }

  // A batch that the database refuses is rolled back there; `undoTo(mark)` forgets its people and animals here too.
  mark() {
    return this.log.length;
  }

  undoTo(mark) {
    while (this.log.length > mark) this.log.pop()();
    this.entries = this.entries.filter((entry) => !entry.gone);
  }

  put(map, key, entry) {
    if (!key) return;
    push(map, key, entry);
    this.log.push(() => {
      const list = map.get(key);
      list.splice(list.indexOf(entry), 1);
      if (list.length === 0) map.delete(key);
    });
  }

  /** Ids given while planning become the real ones once written. */
  rename(real) {
    for (const entry of this.entries) {
      entry.id = real.get(entry.id) ?? entry.id;
      if (real.has(entry.clientId)) {
        const list = this.patients.client.get(`${entry.clientId}|${entry.name}`) ?? [];
        this.patients.client.delete(`${entry.clientId}|${entry.name}`);
        for (const one of list) {
          one.clientId = real.get(one.clientId) ?? one.clientId;
          push(this.patients.client, `${one.clientId}|${one.name}`, one);
        }
      }
    }
    // What is written stays written: there is nothing before this point to go back to.
    this.entries = [];
    this.log = [];
  }

  /** `sameFile`: this row's own file brought the person, which is what lets a bare name join them. */
  addClient(id, client, { sameFile = true } = {}) {
    const entry = {
      id,
      name: client.name,
      ref: ref(client.external_ref),
      doc: docKey(client.doc_number),
      email: client.email ? String(client.email).trim().toLowerCase() : null,
      phone: phoneKey(client.phone),
    };
    this.ids.add(id);
    this.keep(entry);
    for (const key of ["ref", "doc", "email", "phone"]) this.put(this.clients[key], entry[key], entry);
    this.put(this.clients.words, words(client.name).sort().join(" "), entry);
    if (sameFile && isNameOnly(client)) this.put(this.clients.name, normalize(client.name), entry);
  }

  keep(entry) {
    this.entries.push(entry);
    this.log.push(() => (entry.gone = true));
  }

  /** A row that knows a person by the document and also says their email: the next row may only have the email. */
  learnClient(id, client) {
    const doc = docKey(client?.doc_number);
    const email = client?.email ? String(client.email).trim().toLowerCase() : null;
    const known = [this.clients.doc.get(doc), this.clients.email.get(email), this.clients.phone.get(phoneKey(client?.phone)),
      this.clients.ref.get(ref(client?.external_ref))];
    const entry = known.flat().find((one) => one?.id === id);
    if (!entry) return;
    for (const [key, value] of [["doc", doc], ["email", email], ["phone", phoneKey(client.phone)], ["ref", ref(client.external_ref)]]) {
      if (entry[key] || !value) continue;
      entry[key] = value;
      this.log.push(() => (entry[key] = null));
      this.put(this.clients[key], value, entry);
    }
  }

  addPatient(id, clientId, patient) {
    const entry = {
      id,
      clientId: clientId ?? null,
      name: normalize(patient.name),
      ref: ref(patient.external_ref),
      chip: chip(patient.microchip_id),
      species: patient.species_key ?? null,
      born: day(patient.birth_date),
      died: day(patient.deceased_on),
    };
    this.keep(entry);
    this.put(this.patients.chip, entry.chip, entry);
    this.put(this.patients.ref, entry.ref, entry);
    this.put(this.patients.client, `${entry.clientId ?? "none"}|${entry.name}`, entry);
  }

  hasClient(id) {
    return this.ids.has(id);
  }

  /** Of these people, the only one with an animal like this: what tells a father from a son on one phone. */
  ownerAmong(entries, patient) {
    const found = entries.filter((entry) => ![null, AMBIGUOUS].includes(this.findPatient(entry.id, patient)));
    return found.length === 1 ? found[0].id : null;
  }

  /** The people a row could mean, when its own words do not settle which. */
  namesakes(client) {
    const doc = docKey(client.doc_number);
    const phone = this.clients.phone.get(phoneKey(client.phone)) ?? [];
    const email = this.clients.email.get(client.email ? String(client.email).trim().toLowerCase() : null) ?? [];
    const same = isNameOnly(client) ? this.clients.words.get(words(client.name).sort().join(" ")) ?? [] : [];
    return [...new Set([...phone, ...email, ...same])].filter((e) => !clash(e.doc, doc) && namesAgree(e.name, client.name));
  }

  /** The id of the person a row names, null when they are new, or AMBIGUOUS. */
  findClient(client) {
    return only(this.clientsLike(client));
  }

  clientsLike(client) {
    const key = ref(client?.external_ref);
    // Visits exported with only a number: the number is all there is.
    if (!client?.name) return (key && this.clients.ref.get(key)) || [];
    const doc = docKey(client.doc_number);
    const email = client.email ? String(client.email).trim().toLowerCase() : null;
    const same = (entry) => !clash(entry.doc, doc);
    const byDoc = doc ? this.clients.doc.get(doc) ?? [] : [];
    // A misspelt name keeps its document ("Gonzales", "González"); two names with no word in common are a typing error
    // in the number, and two people.
    const docAgrees = byDoc.filter((entry) => words(entry.name).some((word) => words(client.name).includes(word)));
    if (docAgrees.length > 0) return docAgrees.slice(0, 1);
    for (const list of [
      key && this.clients.ref.get(key),
      email && this.clients.email.get(email),
      this.clients.phone.get(phoneKey(client.phone)),
    ]) {
      // A couple shares a mailbox, a household a phone, and a father and son a name too: the name has to agree and
      // the documents must not say otherwise.
      const found = (list || []).filter((entry) => same(entry) && namesAgree(entry.name, client.name));
      if (found.length > 0) return found;
    }
    return (isNameOnly(client) && this.clients.name.get(normalize(client.name))) || [];
  }

  /** The id of the animal a row names, null when it is new, or AMBIGUOUS. */
  findPatient(clientId, patient, when = null) {
    return only(this.patientsLike(clientId, patient, when));
  }

  patientsLike(clientId, patient, when = null) {
    const key = ref(patient?.external_ref);
    if (!patient?.name) return (key && this.patients.ref.get(key)) || [];
    const name = normalize(patient.name);
    const mine = {
      ref: key,
      chip: chip(patient.microchip_id),
      species: patient.species_key ?? null,
      born: day(patient.birth_date),
    };
    const fits = (entry) =>
      !clash(entry.ref, mine.ref) &&
      !clash(entry.chip, mine.chip) &&
      !clash(entry.species, mine.species) &&
      !clash(entry.born, mine.born);
    // A chip or a number typed on two animals is a mistake old systems are full of: the name has to agree as well.
    for (const list of [mine.chip && this.patients.chip.get(mine.chip), mine.ref && this.patients.ref.get(mine.ref)]) {
      const found = (list || []).filter((entry) => entry.name === name && fits(entry));
      if (found.length > 0) return found;
    }
    // Without its person there is no safe match by name: "Luna" belongs to dozens of people.
    // An animal the file says has NO person (a rescue) is the exception: it can only be another one without.
    if (clientId === null || clientId === undefined) {
      return patient.no_owner ? onThatDay((this.patients.client.get(`none|${name}`) ?? []).filter(fits), when) : [];
    }
    return onThatDay((this.patients.client.get(`${clientId}|${name}`) ?? []).filter(fits), when);
  }
}

/**
 * How much a row says about who the person is. Rows that say most go first: one with the document AND the email is what
 * shows that a row with only the document and another with only the email are the same person.
 */
export const evidence = (client) =>
  [ref(client?.external_ref), docKey(client?.doc_number), client?.email, phoneKey(client?.phone)].filter(Boolean).length;

/** The day a row is about: what tells one namesake from another when the clinic had both. */
export const whenOf = (parsed) =>
  day(parsed?.visit?.visit_date ?? parsed?.treatment?.given_on ?? parsed?.appointment?.date ?? null);

/** A person with a name and nothing that identifies them: rows of ONE file are joined on it, and the vet is told. */
export function isNameOnly(client) {
  return Boolean(
    client?.name && !ref(client.external_ref) && !docKey(client.doc_number) && !client.email && !phoneKey(client.phone),
  );
}

/** Who a row is about: { client, patient }, each an id, null when new, or AMBIGUOUS. The preview and the commit both ask here. */
export function whoIs(index, client, patient, when = null) {
  let clientId = index.findClient(client);
  if (client?.name && patient?.name && (clientId === AMBIGUOUS || (clientId === null && isNameOnly(client)))) {
    clientId = index.ownerAmong(index.namesakes(client), patient) ?? clientId;
  }
  if (clientId === AMBIGUOUS) return { client: AMBIGUOUS, patient: null };
  return { client: clientId, patient: patient ? index.findPatient(clientId, patient, when) : null };
}

/** What a person can choose between for a row that fitted two: ids of patients, or of clients when the person is the doubt. */
export function optionsFor(index, client, patient, when = null) {
  const who = whoIs(index, client, patient, when);
  if (who.client === AMBIGUOUS) return { clients: index.namesakes(client).map((entry) => entry.id), patients: [] };
  if (who.patient === AMBIGUOUS) return { clients: [], patients: index.patientsLike(who.client, patient, when).map((entry) => entry.id) };
  return { clients: [], patients: [] };
}
