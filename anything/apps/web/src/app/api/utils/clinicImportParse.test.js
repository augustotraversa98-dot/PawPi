import { describe, it, expect, vi, beforeEach } from "vitest";

// Reading a vet's export. Two things matter most here: a file we cannot read must come back as a code the panel can
// show (never a thrown 500 in the middle of a 3,000-row import), and a signed URL must only ever be issued for a key
// that belongs to the business doing the importing.

vi.mock("@/app/api/utils/mediaAccess", () => ({
  parsePrivateMediaKey: vi.fn(),
  createSignedMediaUrl: vi.fn(),
}));

vi.mock("@/app/api/utils/enrichment/isolatedSheet", () => ({
  readSheetIsolated: vi.fn(),
}));

const { parsePrivateMediaKey, createSignedMediaUrl } = await import("@/app/api/utils/mediaAccess");
const { readSheetIsolated } = await import("@/app/api/utils/enrichment/isolatedSheet");
const {
  declaredInflatedBytes,
  detectImportKind,
  findHeaderRow,
  isPasswordProtected,
  looksLikeDataRow,
  parseImportFile,
  readImportBytes,
  repairMojibake,
  sniffKind,
  PARSE_LIMITS,
} = await import("./clinicImportParse");

const utf8 = (text) => new TextEncoder().encode(text);

/** A minimal zip whose central directory DECLARES `uncompressed` bytes for one entry. Nothing in it is compressed. */
function zipDeclaring(uncompressed) {
  const name = "xl/worksheets/sheet1.xml";
  const central = new Uint8Array(46 + name.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint32(24, uncompressed >>> 0, true);
  cv.setUint16(28, name.length, true);
  central.set([...name].map((c) => c.charCodeAt(0)), 46);

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true); // entries on this disk
  ev.setUint16(10, 1, true); // entries in total
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, 0, true); // the directory starts at byte 0

  const out = new Uint8Array(central.length + eocd.length);
  out.set(central, 0);
  out.set(eocd, central.length);
  return out;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("detectImportKind", () => {
  it("reads the extension first", () => {
    expect(detectImportKind({ filename: "clientes.CSV" })).toBe("csv");
    expect(detectImportKind({ filename: "historia.xlsx" })).toBe("xlsx");
    expect(detectImportKind({ filename: "viejo.xls" })).toBe("xlsx");
    expect(detectImportKind({ filename: "ficha.pdf" })).toBe("pdf");
    expect(detectImportKind({ filename: "foto.HEIC" })).toBe("image");
    expect(detectImportKind({ filename: "carnet.jpeg" })).toBe("image");
  });

  it("falls back to the mime type when the name says nothing", () => {
    expect(detectImportKind({ filename: "export", mimeType: "text/csv" })).toBe("csv");
    expect(detectImportKind({
      filename: "export",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })).toBe("xlsx");
    expect(detectImportKind({ filename: "export", mimeType: "image/png" })).toBe("image");
  });

  it("says unknown rather than guessing", () => {
    expect(detectImportKind({ filename: "notas.txt" })).toBe("unknown");
    expect(detectImportKind({})).toBe("unknown");
  });
});

describe("readImportBytes", () => {
  it("refuses a key that belongs to another business, before any URL is signed", async () => {
    parsePrivateMediaKey.mockReturnValue({ providerId: 99, folder: "imports" });
    expect(await readImportBytes("providers/99/imports/x.csv", 7)).toBeNull();
    expect(createSignedMediaUrl).not.toHaveBeenCalled();
  });

  it("refuses a pet key, which is not a business file at all", async () => {
    parsePrivateMediaKey.mockReturnValue({ petId: 4 });
    expect(await readImportBytes("pets/4/x.csv", 7)).toBeNull();
    expect(createSignedMediaUrl).not.toHaveBeenCalled();
  });

  it("refuses a key it cannot parse", async () => {
    parsePrivateMediaKey.mockReturnValue(null);
    expect(await readImportBytes("../../etc/passwd", 7)).toBeNull();
    expect(createSignedMediaUrl).not.toHaveBeenCalled();
  });

  it("reads the business's own file", async () => {
    parsePrivateMediaKey.mockReturnValue({ providerId: 7, folder: "imports" });
    createSignedMediaUrl.mockResolvedValue("https://signed.example/x");
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ "content-length": "4" }),
      arrayBuffer: async () => utf8("a,b\n").buffer,
    });
    const bytes = await readImportBytes("providers/7/imports/x.csv", 7);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(createSignedMediaUrl).toHaveBeenCalledWith("providers/7/imports/x.csv", 60);
  });

  it("gives up on a file the store will not hand over", async () => {
    parsePrivateMediaKey.mockReturnValue({ providerId: 7, folder: "imports" });
    createSignedMediaUrl.mockResolvedValue("https://signed.example/x");
    global.fetch = vi.fn().mockResolvedValue({ ok: false, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) });
    expect(await readImportBytes("providers/7/imports/x.csv", 7)).toBeNull();
  });

  it("refuses a file bigger than the upload cap even if it got past the uploader", async () => {
    parsePrivateMediaKey.mockReturnValue({ providerId: 7, folder: "imports" });
    createSignedMediaUrl.mockResolvedValue("https://signed.example/x");
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ "content-length": String(PARSE_LIMITS.maxBytes + 1) }),
      arrayBuffer: async () => new ArrayBuffer(8),
    });
    expect(await readImportBytes("providers/7/imports/x.csv", 7)).toBeNull();
  });

  it("refuses an empty object", async () => {
    parsePrivateMediaKey.mockReturnValue({ providerId: 7, folder: "imports" });
    createSignedMediaUrl.mockResolvedValue("https://signed.example/x");
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers(),
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    expect(await readImportBytes("providers/7/imports/x.csv", 7)).toBeNull();
  });
});

describe("parseImportFile", () => {
  it("reads a CSV into rows keyed by the file's own headers", async () => {
    const result = await parseImportFile({
      filename: "clientes.csv",
      bytes: utf8("Nombre,DNI,Mascota\nFlorencia Gómez,30111222,Mango\nJuan Pérez,27999888,Lola\n"),
    });
    expect(result.error).toBeUndefined();
    expect(result.kind).toBe("csv");
    expect(result.headers).toEqual(["Nombre", "DNI", "Mascota"]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].Nombre).toBe("Florencia Gómez");
  });

  it("strips the byte-order mark Excel leaves at the front, which would otherwise rename the first column", async () => {
    const result = await parseImportFile({ filename: "c.csv", bytes: utf8("﻿Nombre,DNI\nAna,1\n") });
    expect(result.headers[0]).toBe("Nombre");
  });

  it("works out a semicolon-separated export without being told", async () => {
    const result = await parseImportFile({ filename: "c.csv", bytes: utf8("Nombre;DNI\nAna;1\n") });
    expect(result.headers).toEqual(["Nombre", "DNI"]);
    expect(result.rows[0].DNI).toBe("1");
  });

  it("reads a spreadsheet through the isolated worker, never in the server's own realm", async () => {
    // The real helper resolves { sheets: [{ name, rows }] } with rows of cells, not the array itself — mocking the
    // array hid a bug that made every .xlsx import answer "no rows".
    readSheetIsolated.mockResolvedValue({
      sheets: [
        {
          name: "Consultas",
          rows: [
            ["Mascota", "Vacuna"],
            ["Mango", "Antirrábica"],
            ["Lola", "Quíntuple"],
          ],
        },
      ],
    });
    const result = await parseImportFile({ filename: "historia.xlsx", bytes: utf8("PK...") });
    expect(readSheetIsolated).toHaveBeenCalled();
    expect(readSheetIsolated.mock.calls[0][1]).toMatchObject({ matrix: true });
    expect(result.kind).toBe("xlsx");
    expect(result.headers).toEqual(["Mascota", "Vacuna"]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[1]).toMatchObject({ Mascota: "Lola", Vacuna: "Quíntuple" });
  });

  it("reads every sheet of the workbook, so Clientes / Consultas / Vacunas are not silently dropped", async () => {
    // A clinic that splits its export across three sheets used to have the last two ignored without a word.
    readSheetIsolated.mockResolvedValue({
      sheets: [
        { name: "Clientes", rows: [["Nombre", "DNI"], ["Ana Pérez", "20123456"]] },
        { name: "Consultas", rows: [["Mascota", "Fecha"], ["Mango", "03/02/2026"], ["Lola", "04/02/2026"]] },
        { name: "Vacunas", rows: [["Mascota", "Vacuna"], ["Mango", "Antirrábica"]] },
      ],
    });
    const result = await parseImportFile({ filename: "historia.xlsx", bytes: utf8("PK...") });
    expect(result.rows).toHaveLength(4);
    expect(result.headers).toEqual(["Nombre", "DNI", "Mascota", "Fecha", "Vacuna"]);
  });

  it("finds the header row under a title, which is how half the real exports arrive", async () => {
    // Row 1 is the clinic's name, row 2 the date range, row 3 blank, row 4 the actual headers.
    readSheetIsolated.mockResolvedValue({
      sheets: [
        {
          name: "Hoja1",
          rows: [
            ["VETERINARIA SAN ROQUE", null, null],
            ["Listado de consultas 01/01/2026 - 14/12/2026", null, null],
            [null, null, null],
            ["Nombre", "Mascota", "Fecha"],
            ["Ana Pérez", "Mango", "03/02/2026"],
          ],
        },
      ],
    });
    const result = await parseImportFile({ filename: "historia.xlsx", bytes: utf8("PK...") });
    expect(result.headers).toEqual(["Nombre", "Mascota", "Fecha"]);
    expect(result.rows).toHaveLength(1);
  });

  it("reads what the BYTES say the file is, whatever the clinic called it", () => {
    expect(sniffKind(utf8("%PDF-1.7"))).toBe("pdf");
    expect(sniffKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image");
    expect(sniffKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe("image");
    expect(sniffKind(utf8("GIF89a"))).toBe("image");
    expect(sniffKind(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe("zip");
    expect(sniffKind(utf8("Nombre,DNI"))).toBeNull();
    expect(sniffKind(new Uint8Array(2))).toBeNull();
  });

  it("refuses a PDF or a photo that was renamed .xlsx or .csv, instead of inventing rows", async () => {
    // Both used to parse into dozens of empty rows, which reads to a vet as "PawPi lost my data".
    const renamedPdf = await parseImportFile({ filename: "historia.xlsx", bytes: utf8("%PDF-1.7 ...") });
    expect(renamedPdf.error).toBe("kind_not_supported_yet");
    expect(readSheetIsolated).not.toHaveBeenCalled();
    const renamedJpeg = await parseImportFile({ filename: "carnet.csv", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]) });
    expect(renamedJpeg.error).toBe("kind_not_supported_yet");
  });

  it("will not read a zip export as if it were a CSV", async () => {
    const result = await parseImportFile({ filename: "export.csv", bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]) });
    expect(result.error).toBe("kind_unknown");
  });

  it("says a workbook is password-protected rather than just unreadable", async () => {
    // A compound file (D0 CF 11 E0) holding an "EncryptedPackage" stream, the stream name in UTF-16LE.
    const name = [..."EncryptedPackage"].flatMap((c) => [c.charCodeAt(0), 0]);
    const locked = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(500).fill(0), ...name]);
    expect(isPasswordProtected(locked)).toBe(true);
    expect(isPasswordProtected(utf8("PK\u0003\u0004 an ordinary workbook"))).toBe(false);
    const result = await parseImportFile({ filename: "historia.xlsx", bytes: locked });
    expect(result.error).toBe("file_locked");
    expect(readSheetIsolated).not.toHaveBeenCalled();
  });

  it("says so when it recognises not one column, instead of showing rows of nothing", async () => {
    const result = await parseImportFile({ filename: "ventas.csv", bytes: utf8("Factura,Importe,IVA\n0001,1200,21\n") });
    expect(result.error).toBe("no_columns_recognised");
    // The headers come back, so the panel can say WHICH columns it could not place.
    expect(result.headers).toEqual(["Factura", "Importe", "IVA"]);
  });

  it("refuses a file exported with no header row, instead of reading a patient as the column names", async () => {
    // A real rotos/ case: the first record became the headers, so "Bordetella" was mapped as a phone column and 24
    // records were imported as nonsense under confident-looking field names.
    const noHeaders = "Ezequiel Toledo,99506145,etoledo71@example.com,Bianca,Perro,Bordetella,24/08/2014\nAna Ruiz,20111222,ana@example.com,Mango,Perro,Quíntuple,25/09/2015\n";
    const result = await parseImportFile({ filename: "sin_encabezados.csv", bytes: utf8(noHeaders) });
    expect(result.error).toBe("no_headers");
  });

  it("knows a row of values from a row of column names", () => {
    expect(looksLikeDataRow(["Ezequiel Toledo", "99506145", "etoledo71@example.com", "24/08/2014"])).toBe(true);
    expect(looksLikeDataRow(["Nombre", "DNI", "Email", "Fecha de nacimiento"])).toBe(false);
    expect(looksLikeDataRow(["Mascota", "Vacuna"])).toBe(false);
    // One date among a dozen labels is a column called "2026", not a data row.
    expect(looksLikeDataRow(["Nombre", "Mascota", "Vacuna", "Lote", "Observaciones", "01/2026"])).toBe(false);
    expect(looksLikeDataRow([])).toBe(false);
  });

  it("scores candidate header rows and ignores titles and sentences above them", () => {
    expect(findHeaderRow([["Nombre", "Mascota"], ["Ana", "Mango"]])).toBe(0);
    expect(
      findHeaderRow([
        ["VETERINARIA SAN ROQUE", null],
        ["Listado al 14/12/2026", null],
        ["Nombre", "Mascota", "Fecha"],
        ["Ana", "Mango", "03/02/2026"],
      ]),
    ).toBe(2);
    // A row of prose is data, not a header row, however many cells it fills.
    expect(
      findHeaderRow([
        [`El paciente ${"x".repeat(130)}`, "otra celda"],
        ["Nombre", "Mascota"],
      ]),
    ).toBe(1);
    // Nothing recognisable anywhere: fall back to the first row rather than guessing.
    expect(findHeaderRow([["a", "b"], ["c", "d"]])).toBe(0);
    expect(findHeaderRow([])).toBe(0);
  });

  it("tells the panel a PDF or a photo is not read yet, instead of failing", async () => {
    expect((await parseImportFile({ filename: "ficha.pdf", bytes: utf8("%PDF") })).error).toBe("kind_not_supported_yet");
    expect((await parseImportFile({ filename: "carnet.jpg", bytes: utf8("x") })).error).toBe("kind_not_supported_yet");
  });

  it("names every other failure with a code the panel can show", async () => {
    expect((await parseImportFile({ filename: "notas.txt", bytes: utf8("x") })).error).toBe("kind_unknown");
    expect((await parseImportFile({ filename: "c.csv", bytes: new Uint8Array(0) })).error).toBe("file_unreadable");
    expect((await parseImportFile({ filename: "c.csv", bytes: utf8("Nombre,DNI\n") })).error).toBe("file_empty");
  });

  it("answers no rows when the sheet reader hands back a shape it does not expect", async () => {
    // Belt and braces for the bug above: an array, or anything but { sheets }, must not read as a full sheet.
    readSheetIsolated.mockResolvedValue([{ Mascota: "Mango" }]);
    expect((await parseImportFile({ filename: "x.xlsx", bytes: utf8("PK") })).error).toBe("file_empty");
  });

  it("strips a NUL byte, which Postgres refuses inside jsonb and would 500 the whole import", async () => {
    const result = await parseImportFile({ filename: "c.csv", bytes: utf8("Nombre,Obs\nAna,wi\u0000th a nul\n") });
    expect(result.error).toBeUndefined();
    expect(result.rows[0].Obs).toBe("with a nul");
    expect(JSON.stringify(result.rows[0])).not.toContain("\\u0000");
  });

  it("refuses to carry a __proto__ column into a row object", async () => {
    const result = await parseImportFile({ filename: "c.csv", bytes: utf8("Nombre,__proto__\nAna,x\n") });
    expect(result.headers).toEqual(["Nombre"]);
    expect(Object.keys(result.rows[0])).toEqual(["Nombre"]);
    expect({}.x).toBeUndefined();
  });

  it("repairs accents the clinic's own system mangled years ago, so two spellings are one person", () => {
    // These bytes are valid UTF-8: the mangling is IN the file, from a system that wrote UTF-8 and read it back as
    // 1252. "Elena RoldÃ¡n" and "Elena Roldán" are the same woman, and unrepaired they import as two clients.
    expect(repairMojibake("Elena RoldÃ¡n")).toBe("Elena Roldán");
    expect(repairMojibake("RaÃºl IbÃ¡Ã±ez")).toBe("Raúl Ibáñez");
    expect(repairMojibake("Ã‘andÃº")).toBe("Ñandú");
    expect(repairMojibake("100 Â°C")).toBe("100 °C");
    // Text that is already right, or that is not mangled UTF-8 underneath, is left exactly as the vet wrote it.
    expect(repairMojibake("Elena Roldán")).toBe("Elena Roldán");
    expect(repairMojibake("Muñoz")).toBe("Muñoz");
    expect(repairMojibake("ÃLVAREZ")).toBe("ÃLVAREZ");
    expect(repairMojibake(null)).toBeNull();
  });

  it("repairs them in the stored row too, not only on the way in", async () => {
    const result = await parseImportFile({ filename: "c.csv", bytes: utf8("Nombre,Mascota\nElena RoldÃ¡n,Mango\n") });
    expect(result.rows[0].Nombre).toBe("Elena Roldán");
  });

  it("reads a Windows-1252 export rather than turning Muñoz into Mu?oz", async () => {
    // What an older Excel on Windows writes: one byte per character, 0xF1 for ñ.
    const latin1 = new Uint8Array([
      ...[..."Nombre,Mascota\n"].map((c) => c.charCodeAt(0)),
      ...[..."Mu"].map((c) => c.charCodeAt(0)),
      0xf1,
      ...[..."oz,Luna\n"].map((c) => c.charCodeAt(0)),
    ]);
    const result = await parseImportFile({ filename: "c.csv", bytes: latin1 });
    expect(result.rows[0].Nombre).toBe("Muñoz");
  });

  it("still reads a proper UTF-8 export as UTF-8", async () => {
    const result = await parseImportFile({ filename: "c.csv", bytes: utf8("Nombre,Mascota\nMuñoz,Luna\n") });
    expect(result.rows[0].Nombre).toBe("Muñoz");
  });

  it("does not fall back to Windows-1252 just because a UTF-8 file contains a replacement character", async () => {
    // The old sniff looked for U+FFFD in the decoded text. A clinic whose own data already holds one (their previous
    // system mangled it years ago) had the WHOLE file re-read as 1252, turning every ñ and á into mojibake.
    const result = await parseImportFile({
      filename: "c.csv",
      bytes: utf8("Nombre,Obs\nMuñoz,dato roto \ufffd de su sistema anterior\n"),
    });
    expect(result.rows[0].Nombre).toBe("Muñoz");
    expect(result.rows[0].Obs).toContain("\ufffd");
  });

  it("reads a UTF-16 export, which is what some Windows systems write by default", async () => {
    const text = "Nombre,Mascota\nMuñoz,Luna\n";
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes[0] = 0xff;
    bytes[1] = 0xfe;
    for (let i = 0; i < text.length; i += 1) {
      bytes[2 + i * 2] = text.charCodeAt(i) & 0xff;
      bytes[2 + i * 2 + 1] = text.charCodeAt(i) >> 8;
    }
    const result = await parseImportFile({ filename: "c.csv", bytes });
    expect(result.headers).toEqual(["Nombre", "Mascota"]);
    expect(result.rows[0].Nombre).toBe("Muñoz");
  });

  it("refuses a spreadsheet that says it unpacks to hundreds of megabytes", async () => {
    const bomb = zipDeclaring(PARSE_LIMITS.maxInflatedBytes + 1);
    const result = await parseImportFile({ filename: "bomb.xlsx", bytes: bomb });
    expect(result.error).toBe("file_too_big_unpacked");
    // Refused BEFORE a parser is given the bytes: the worker's memory ceiling is the net, not the plan.
    expect(readSheetIsolated).not.toHaveBeenCalled();
  });

  it("lets an ordinary spreadsheet through", async () => {
    readSheetIsolated.mockResolvedValue({
      sheets: [{ name: "Hoja1", rows: [["Nombre", "Mascota"], ["Ana", "Mango"]] }],
    });
    const ordinary = zipDeclaring(2 * 1024 * 1024);
    const result = await parseImportFile({ filename: "ok.xlsx", bytes: ordinary });
    expect(result.error).toBeUndefined();
    expect(result.rows).toHaveLength(1);
  });

  it("does not pretend to know the size of something that is not a zip", async () => {
    expect(declaredInflatedBytes(utf8("not a zip at all"))).toBeNull();
  });

  it("does not throw when the parser itself blows up on a crafted file", async () => {
    readSheetIsolated.mockRejectedValue(new Error("worker died"));
    const result = await parseImportFile({ filename: "evil.xlsx", bytes: utf8("PK...") });
    expect(result.error).toBe("file_unreadable");
    expect(result.rows).toEqual([]);
  });

  it("caps the rows and says so, so one huge export cannot fill the table", async () => {
    readSheetIsolated.mockResolvedValue({
      sheets: [
        {
          name: "Hoja1",
          rows: [
            ["Nombre", "Mascota"],
            ...Array.from({ length: PARSE_LIMITS.maxRows + 5 }, (_, i) => [`Dueño ${i}`, `Pet ${i}`]),
          ],
        },
      ],
    });
    const result = await parseImportFile({ filename: "big.xlsx", bytes: utf8("PK...") });
    expect(result.rows).toHaveLength(PARSE_LIMITS.maxRows);
    expect(result.truncated).toBe(true);
  });
});
