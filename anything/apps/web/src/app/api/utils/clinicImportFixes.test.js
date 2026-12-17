import { expect, it } from "vitest";
import { groupDoubts } from "./clinicImportFixes";

const X = "\uFFFD";
const row = (id, raw, issues, more = {}) => ({ id, row_number: id + 1, raw, issues, ...more });
const damaged = (field, value) => [{ field, code: "text_damaged", value }];

it("proposes the word a lost letter left, from the file itself or from what clinics write, and only when one fits", () => {
  const mapping = { Motivo: "visit.reason", Producto: "treatment.name", Nombre: "client.name" };
  const propose = (field, header, value, texts = []) =>
    groupDoubts("text_damaged", [row(1, { [header]: value }, damaged(field, value))], mapping, () => [...texts, value])[0].suggestion;
  expect(propose("visit.reason", "Motivo", `Extracci${X}n de muela`)).toBe("Extracción de muela");
  expect(propose("visit.reason", "Motivo", `EXTRACCI${X}N`)).toBe("EXTRACCIÓN");
  expect(propose("treatment.name", "Producto", `Ne${X}Gard`)).toBe("NexGard");
  expect(propose("client.name", "Nombre", `Pe${X}a`)).toBe("Peña");
  expect(propose("client.name", "Nombre", `Pe${X}a`, ["Ana Pera"])).toBeNull();
  expect(propose("client.name", "Nombre", `Zubi${X}a`)).toBeNull();
  expect(propose("client.name", "Nombre", `Zubi${X}a`, ["Luis Zubiña"])).toBe("Zubiña");
  // One word we are sure of and one we are not is not an answer.
  expect(propose("visit.reason", "Motivo", `Extracci${X}n de Qw${X}z`)).toBeNull();
});

it("asks once for what many rows say the same way, and row by row for dates", () => {
  const vaccine = [{ field: "treatment.name", code: "vaccine_key_suggested", value: "antirravica" }];
  const rows = [1, 2].map((id) => row(id, { Vacuna: "antirravica" }, vaccine, { suggested_vaccine: "rabies", client: "Ana" }));
  expect(groupDoubts("vaccine_key_suggested", rows, { Vacuna: "treatment.name" })).toEqual([
    expect.objectContaining({ ids: [1, 2], suggestion: "Antirrábica", cells: [{ header: "Vacuna", written: "antirravica" }] }),
  ]);
  const dates = [1, 2].map((id) => row(id, { Fecha: "31/02" }, [{ field: "visit.visit_date", code: "date_unreadable" }]));
  expect(groupDoubts("date_unreadable", dates, { Fecha: "visit.visit_date" }).map((g) => g.ids)).toEqual([[1], [2]]);
});

it("offers every way to settle a person with only a name, and finds a date in a file that has one list", () => {
  const mapping = { DNI: "client.doc_number", Mail: "client.email", Cliente: "client.name", Fecha: "record.date" };
  const nameOnly = [{ field: "client.name", code: "client_name_only" }];
  const people = [1, 2].map((id) => row(id, { Cliente: "Ana", Mail: "" }, nameOnly));
  const [person] = groupDoubts("client_name_only", people, mapping);
  expect(person.cells).toEqual([{ header: "DNI", written: "" }, { header: "Mail", written: "" }]);
  // Two people without a phone do not get one phone between them.
  expect(groupDoubts("client_name_only", people, { Mail: "client.email" }).map((g) => g.ids)).toEqual([[1], [2]]);
  const [date] = groupDoubts("visit_date_missing", [row(1, { Fecha: "ayer" }, [{ field: "visit.visit_date", code: "visit_date_missing" }])], mapping);
  expect(date).toMatchObject({ cells: [{ header: "Fecha", written: "ayer" }] });
  const [read] = groupDoubts("date_ambiguous", [row(1, { Fecha: "3/4/19" }, [{ field: "record.date", code: "date_ambiguous" }], { parsed: { visit: { visit_date: "2019-04-03" } } })], mapping);
  expect(read.read).toBe("2019-04-03");
});
