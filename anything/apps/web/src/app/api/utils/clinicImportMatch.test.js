import { describe, expect, it } from "vitest";
import { AMBIGUOUS, ImportIndex, docKey, eventDay, namesAgree, optionsFor, phoneKey, whoIs } from "./clinicImportMatch";

const withClients = (...clients) => {
  const index = new ImportIndex();
  clients.forEach((client, i) => index.addClient(i + 1, client));
  return index;
};
const withPatients = (...patients) => {
  const index = new ImportIndex();
  patients.forEach(([clientId, patient], i) => index.addPatient(i + 1, clientId, patient));
  return index;
};

describe("one person written in different ways", () => {
  it("is found by the document, with dots or as a CUIT, even when the name is misspelt", () => {
    const index = withClients({ name: "María González", doc_number: "30.111.222" });
    for (const [name, doc_number] of [["GONZALEZ MARIA", "30111222"], ["Maria Gonzales", "27-30111222-4"], ["Flia. González", "30111222"]]) {
      expect(index.findClient({ name, doc_number })).toBe(1);
    }
    expect(docKey("12")).toBeNull();
  });

  it("is found by a phone in any of its forms, when the name agrees", () => {
    const forms = ["11 5555-1234", "+54 9 11 5555 1234", "011 15 5555-1234", "1155551234", "54 11 5555-1234"];
    expect(new Set(forms.map(phoneKey))).toEqual(new Set(["1155551234"]));
    expect(withClients({ name: "Ana Ruiz", phone: forms[0] }).findClient({ name: "Ruiz, Ana", phone: forms[1] })).toBe(1);
  });
});

describe("two people who share something", () => {
  it("stay two: a household phone, a couple's mailbox, a document typed on the wrong person", () => {
    expect(withClients({ name: "Juan Pérez", phone: "1155551234" }).findClient({ name: "Ana Pérez", phone: "1155551234" })).toBeNull();
    expect(withClients({ name: "Juan Pérez", email: "casa@example.com" }).findClient({ name: "Ana Ruiz", email: "casa@example.com" })).toBeNull();
    expect(withClients({ name: "Juan Pérez", doc_number: "30111222" }).findClient({ name: "Ana Ruiz", doc_number: "30111222" })).toBeNull();
  });

  it("stay two when father and son share name and phone but not the document", () => {
    const father = { name: "Juan Pérez", phone: "1155551234", doc_number: "10111222" };
    expect(withClients(father).findClient({ ...father, doc_number: "40111222" })).toBeNull();
  });

  it("stay two when all there is is a name, unless one file says it on two rows", () => {
    const index = new ImportIndex();
    index.addClient(1, { name: "María González" }, { sameFile: false });
    expect(index.findClient({ name: "María González" })).toBeNull();
    index.addClient(2, { name: "María González" });
    expect(index.findClient({ name: "maría gonzález" })).toBe(2);
  });

  it("are never chosen between", () => {
    const phone = "1155551234";
    const index = withClients({ name: "Juan Pérez", phone, doc_number: "10111222" }, { name: "Juan Pérez", phone, doc_number: "40111222" });
    expect(index.findClient({ name: "Juan Pérez", phone })).toBe(AMBIGUOUS);
    expect(namesAgree("", "")).toBe(false);
  });
});

describe("when only the animal can tell", () => {
  it("picks the father or the son by the pet, and the person with no details by name and pet", () => {
    const phone = "1155553380";
    const index = withClients({ name: "Jorge Pereyra", phone, doc_number: "10111222" }, { name: "Jorge Pereyra", phone, doc_number: "40111222" });
    index.addClient(3, { name: "María González" }, { sameFile: false });
    index.addPatient(11, 1, { name: "Rocky" });
    index.addPatient(12, 2, { name: "Thor" });
    index.addPatient(13, 3, { name: "Negro" });
    expect(whoIs(index, { name: "Jorge Pereyra", phone }, { name: "Thor" })).toEqual({ client: 2, patient: 12 });
    expect(whoIs(index, { name: "Jorge Pereyra", phone }, { name: "Luna" }).client).toBe(AMBIGUOUS);
    expect(whoIs(index, { name: "María González" }, { name: "Negro" })).toEqual({ client: 3, patient: 13 });
    expect(whoIs(index, { name: "María González" }, { name: "Luna" })).toEqual({ client: null, patient: null });
  });

  it("finds a rescued animal again only when the file says it has nobody", () => {
    const index = withPatients([null, { name: "Chispita" }], [4, { name: "Luna" }]);
    expect(whoIs(index, null, { name: "Chispita", no_owner: true }).patient).toBe(1);
    expect(whoIs(index, null, { name: "Luna", no_owner: true }).patient).toBeNull();
    expect(whoIs(index, null, { name: "Chispita" }).patient).toBeNull();
  });
});

describe("animals", () => {
  it("are found by their person and name, whatever the capitals and accents", () => {
    expect(withPatients([1, { name: "Mora" }]).findPatient(1, { name: " MÓRA " })).toBe(1);
    expect(withPatients([1, { name: "Luna" }]).findPatient(2, { name: "Luna" })).toBeNull();
    expect(withPatients([null, { name: "Luna" }]).findPatient(null, { name: "Luna" })).toBeNull();
  });

  it("with one name and one owner are two when anything says so, and a question when nothing does", () => {
    const index = withPatients([1, { name: "Luna", species_key: "dog" }], [1, { name: "Luna", species_key: "cat" }]);
    expect(index.findPatient(1, { name: "Luna", species_key: "cat" })).toBe(2);
    expect(index.findPatient(1, { name: "Luna" })).toBe(AMBIGUOUS);
    const coco = withPatients([1, { name: "Coco", birth_date: "2010-01-01" }]);
    expect(coco.findPatient(1, { name: "Coco", birth_date: "2022-05-05" })).toBeNull();
  });

  it("with one microchip and two names are two: the chip was typed on the wrong one", () => {
    const index = withPatients([1, { name: "Toby", microchip_id: "999000000000001" }]);
    expect(index.findPatient(2, { name: "Simba", microchip_id: "999000000000001" })).toBeNull();
    // The same pet under a new owner keeps its chip and its name.
    expect(index.findPatient(2, { name: "Toby", microchip_id: "999 000 000 000 001" })).toBe(1);
  });

  it("are found by the old system's number alone, unless two have it", () => {
    const index = withPatients([1, { name: "Toby", external_ref: "77" }]);
    expect(index.findPatient(null, { name: null, external_ref: "77" })).toBe(1);
    index.addPatient(2, 5, { name: "Simba", external_ref: "77" });
    expect(index.findPatient(null, { name: null, external_ref: "77" })).toBe(AMBIGUOUS);
  });
});

describe("a batch the database refused", () => {
  it("leaves nothing behind, and a written one is known by its real ids", () => {
    const index = withClients({ name: "Ana Ruiz", doc_number: "30111222" });
    const mark = index.mark();
    index.addClient(-1, { name: "Beto Sosa", doc_number: "27999888" });
    index.addPatient(-2, -1, { name: "Rocky" });
    index.undoTo(mark);
    expect(index.findClient({ name: "Beto Sosa", doc_number: "27999888" })).toBeNull();
    index.addClient(-3, { name: "Beto Sosa", doc_number: "27999888" });
    index.addPatient(-4, -3, { name: "Rocky" });
    index.rename(new Map([[-3, 50], [-4, 60]]));
    expect(index.findClient({ name: "Beto Sosa", doc_number: "27999888" })).toBe(50);
    expect(index.findPatient(50, { name: "Rocky" })).toBe(60);
  });
});

it("tells two pets of one name apart by the day, and asks when the day does not", () => {
  const index = new ImportIndex();
  const hugo = { name: "Hugo Medina", doc_number: "30111222" };
  index.addClient(1, hugo);
  index.addPatient(10, 1, { name: "Coco", species_key: "dog", birth_date: "2009-03-20", deceased_on: "2023-01-01" });
  index.addPatient(11, 1, { name: "Coco", species_key: "dog", birth_date: "2022-06-20" });
  const on = (day) => whoIs(index, hugo, { name: "Coco" }, day).patient;
  expect(on("2015-05-05")).toBe(10); // the young one was not born
  expect(on("2024-05-05")).toBe(11); // the old one had died
  expect(on("2022-12-05")).toBe(AMBIGUOUS); // both alive
  expect(on("2023-04-05")).toBe(AMBIGUOUS); // "died in 2023" is kept as its first day
  expect(on("2001-01-01")).toBe(AMBIGUOUS); // neither: the date is wrong, not the pet
  expect(on(null)).toBe(AMBIGUOUS);
  expect(optionsFor(index, hugo, { name: "Coco" }, "2024-05-05")).toEqual({ clients: [], patients: [10, 11], likely: 11 });
  expect(optionsFor(index, hugo, { name: "Coco" }, null).likely).toBeNull();
});

describe("two pets of one person with the same name", () => {
  // Hugo Medina had Coco until March 2023 and has had another Coco since: the commonest namesake a clinic has.
  const twoCocos = () => {
    const index = new ImportIndex();
    index.addPatient(1, 7, { name: "Coco", birth_date: "2009-03-02", deceased_on: "2023-03-14" });
    index.addPatient(2, 7, { name: "Coco", birth_date: "2023-06-20" });
    return index;
  };
  const coco = { name: "Coco" };

  it("is a doubt for a person when the row says no date", () => {
    expect(twoCocos().findPatient(7, coco)).toBe(AMBIGUOUS);
  });

  it("is the one that was alive that day", () => {
    expect(twoCocos().findPatient(7, coco, "2026-11-02")).toBe(2);
    expect(twoCocos().findPatient(7, coco, "2015-08-30")).toBe(1);
  });

  it("asks when the day fits both, or neither", () => {
    // Between the death of one and the birth of the other, and before both: the date settles nothing.
    expect(twoCocos().findPatient(7, coco, "2023-04-01")).toBe(AMBIGUOUS);
    expect(twoCocos().findPatient(7, coco, "2008-01-01")).toBe(AMBIGUOUS);
  });

  it("still matches the only pet of that name, dead or not", () => {
    const index = new ImportIndex();
    index.addPatient(1, 7, { name: "Coco", deceased_on: "2023-03-14" });
    expect(index.findPatient(7, coco, "2026-11-02")).toBe(1);
  });

  it("reaches the same answer through whoIs, by the day of the visit", () => {
    const index = twoCocos();
    index.addClient(7, { name: "Hugo Medina", doc_number: "30.111.222" });
    const client = { name: "Hugo Medina", doc_number: "30111222" };
    expect(whoIs(index, client, coco, eventDay({ visit: { visit_date: "2026-11-02" } })).patient).toBe(2);
    expect(whoIs(index, client, coco, eventDay({ treatment: { given_on: "2015-08-30" } })).patient).toBe(1);
    expect(whoIs(index, client, coco, eventDay({})).patient).toBe(AMBIGUOUS);
  });
});
