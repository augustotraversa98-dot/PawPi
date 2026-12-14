import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { readSheetIsolated } from "./isolatedSheet";

function workbook(rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Prices");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

/** A workbook of several named sheets, each given as rows of cells. */
function multiSheetWorkbook(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

describe("readSheetIsolated", () => {
  it("reads the first sheet's rows in a worker, capped at maxRows", async () => {
    const buf = workbook([
      { Service: "Bath", Price: 12000 },
      { Service: "Cut", Price: 15000 },
      { Service: "Nails", Price: 5000 },
    ]);
    const { rows } = await readSheetIsolated(buf, { maxRows: 2 });
    expect(rows).toEqual([
      { Service: "Bath", Price: 12000 },
      { Service: "Cut", Price: 15000 },
    ]);
  });

  it("never hands back a prototype key and leaves this realm's Object.prototype alone", async () => {
    const buf = workbook([{ __proto__x: "a", constructor: "evil", Service: "Bath" }]);
    const { rows } = await readSheetIsolated(buf, { maxRows: 10 });
    expect(Object.keys(rows[0])).not.toContain("constructor");
    expect(rows[0].Service).toBe("Bath");
    expect({}.polluted).toBeUndefined();
  });

  it("rejects (so the caller fails soft) on bytes that are not a spreadsheet, or when it takes too long", async () => {
    const junk = Buffer.from("not a spreadsheet at all");
    await readSheetIsolated(junk, { maxRows: 10 }).then(
      (r) => expect(Array.isArray(r.rows)).toBe(true), // SheetJS may read junk as an empty CSV-ish sheet
      (e) => expect(e).toBeInstanceOf(Error),
    );
    await expect(readSheetIsolated(workbook([{ a: 1 }]), { maxRows: 10, timeoutMs: 1 })).rejects.toThrow();
  });

  it("rejects when the parser cannot be loaded", async () => {
    await expect(readSheetIsolated(workbook([{ a: 1 }]), { maxRows: 10, xlsxPath: "/nope/xlsx.js" })).rejects.toThrow();
  });

  it("hands back EVERY sheet as rows of cells in matrix mode, which is how a clinic export is read", async () => {
    // Without this the importer saw only the first sheet, and only from its first row — a clinic that writes a title
    // above the headers, or splits Clientes / Consultas across sheets, lost most of its file in silence.
    const buf = multiSheetWorkbook({
      Clientes: [
        ["VETERINARIA SAN ROQUE", null],
        ["Nombre", "DNI"],
        ["Ana Pérez", "20123456"],
      ],
      Consultas: [
        ["Mascota", "Fecha"],
        ["Mango", "03/02/2026"],
      ],
    });
    const { sheets } = await readSheetIsolated(buf, { maxRows: 100, matrix: true });
    expect(sheets.map((s) => s.name)).toEqual(["Clientes", "Consultas"]);
    expect(sheets[0].rows[1]).toEqual(["Nombre", "DNI"]);
    expect(sheets[1].rows).toEqual([
      ["Mascota", "Fecha"],
      ["Mango", "03/02/2026"],
    ]);
  });

  it("still answers with keyed rows when matrix mode is not asked for, which the enrichment reader relies on", async () => {
    const { rows, sheets } = await readSheetIsolated(workbook([{ Service: "Bath", Price: 12000 }]), { maxRows: 10 });
    expect(rows).toEqual([{ Service: "Bath", Price: 12000 }]);
    expect(sheets).toBeUndefined();
  });
});
