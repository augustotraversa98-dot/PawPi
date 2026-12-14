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
// What the worker answers: each sheet as rows of cells.
const sheet = (...all) =>
  readSheetIsolated.mockResolvedValue({ rows: [], sheets: all.map((rows, i) => ({ name: `Hoja ${i + 1}`, rows })) });

const { readSheetIsolated } = await import("@/app/api/utils/enrichment/isolatedSheet");
const { declaredInflatedBytes, detectImportKind, parseImportFile, readImportBytes, repairAccents, PARSE_LIMITS } =
  await import("./clinicImportParse");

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
    sheet([["Mascota", "Vacuna", "Lote"], ["Mango", "Antirrábica"], ["Lola", "Quíntuple", "A1"]]);
    const result = await parseImportFile({ filename: "historia.xlsx", bytes: utf8("PK...") });
    expect(readSheetIsolated).toHaveBeenCalled();
    expect(result.kind).toBe("xlsx");
    expect(result.headers).toEqual(["Mascota", "Vacuna", "Lote"]);
    expect(result.rows).toHaveLength(2);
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
    // Belt and braces for the bug above: an array, or anything but { rows }, must not read as a full sheet.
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

  it("refuses a spreadsheet that says it unpacks to hundreds of megabytes", async () => {
    const bomb = zipDeclaring(PARSE_LIMITS.maxInflatedBytes + 1);
    const result = await parseImportFile({ filename: "bomb.xlsx", bytes: bomb });
    expect(result.error).toBe("file_too_big_unpacked");
    // Refused BEFORE a parser is given the bytes: the worker's memory ceiling is the net, not the plan.
    expect(readSheetIsolated).not.toHaveBeenCalled();
  });

  it("lets an ordinary spreadsheet through", async () => {
    sheet([["Mascota"], ["Mango"]]);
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

  it("refuses a file over the limit instead of importing half a clinic", async () => {
    sheet([["Mascota"], ...Array.from({ length: PARSE_LIMITS.maxRows + 5 }, (_, i) => [`Pet ${i}`])]);
    expect(await parseImportFile({ filename: "big.xlsx", bytes: utf8("PK...") })).toMatchObject({ error: "too_many_rows", rows: [] });
  });

  it("finds the headings under a title, and keeps each row's own line in the sheet", async () => {
    sheet([["VETERINARIA X"], ["Exportado 14/12/2026"], [], ["Fecha", "Cliente", "Paciente"], [45432, "Ana", "Mango"], [], [45433, "Beto", "Lola"]]);
    const result = await parseImportFile({ filename: "x.xlsx", bytes: utf8("PK...") });
    expect(result.headers).toEqual(["Fecha", "Cliente", "Paciente"]);
    expect(result.rows.map((r) => r.Cliente)).toEqual(["Ana", "Beto"]);
    expect(result.lines).toEqual([5, 7]);
  });

  it("says so when there are no headings, and never takes the first person for them", async () => {
    const result = await parseImportFile({ filename: "c.csv", bytes: utf8("Ana Ruiz,30111222,Mango\nBeto Sosa,27999888,Lola\n") });
    expect(result.error).toBe("no_headers");
  });

  it("reads every sheet, and tells two columns called Fecha apart", async () => {
    sheet([["Portada"], ["Exportado en 2026"]], [["Dueño", "Fecha"], ["Ana", "1/2/2024"]], [["Dueño", "Fecha", "Vacuna"], ["Ana", "3/2/2024", "Rabia"]]);
    const result = await parseImportFile({ filename: "x.xlsx", bytes: utf8("PK...") });
    expect(result.headers).toEqual(["Hoja", "Dueño", "Fecha (Hoja 2)", "Fecha (Hoja 3)", "Vacuna"]);
    expect(result.rows).toHaveLength(2);
    expect(new Set(result.lines).size).toBe(2);
  });

  it("says what a damaged, disguised or locked file is", async () => {
    const pdf = { filename: "informe.xlsx", bytes: utf8("%PDF-1.4") };
    const photo = { filename: "clientes.csv", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) };
    expect((await parseImportFile(pdf)).error).toBe("file_not_what_it_says");
    expect((await parseImportFile(photo)).error).toBe("file_not_what_it_says");
    readSheetIsolated.mockRejectedValue(new Error("spreadsheet parse failed (password)"));
    expect((await parseImportFile({ filename: "x.xlsx", bytes: utf8("PK") })).error).toBe("file_has_password");
  });

  it("reads Excel's Unicode text, and repairs accents another program broke", async () => {
    const text = "\uFEFFNombre,Mascota\nMuñoz,Luna\n";
    const utf16 = new Uint8Array([...text].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]));
    expect((await parseImportFile({ filename: "c.csv", bytes: utf16 })).rows[0].Nombre).toBe("Muñoz");
    expect(repairAccents("Elena RoldÃ¡n")).toBe("Elena Roldán");
    expect(repairAccents("RaÃºl IbÃ¡Ã±ez")).toBe("Raúl Ibáñez");
    expect(repairAccents("Ã‘andÃº")).toBe("Ñandú");
    expect(repairAccents("100 Â°C")).toBe("100 °C");
    expect(repairAccents("ÃLVAREZ")).toBe("ÃLVAREZ");
    for (const fine of ["Ângela", "Muñoz", "São João", "😺 ok"]) expect(repairAccents(fine)).toBe(fine);
    // One cell that was already broken must not break the accents of the rest.
    const odd = await parseImportFile({ filename: "c.csv", bytes: utf8("Nombre,Obs\nMuñoz,Ne\uFFFDGard\n") });
    expect(odd.rows[0].Nombre).toBe("Muñoz");
  });

  it("reads old Windows text the same on every Node version, which decode it differently", async () => {
    const Real = globalThis.TextDecoder;
    // The versions that decode "windows-1252" as Latin-1.
    vi.stubGlobal("TextDecoder", class {
      constructor(label, options) {
        this.decode = label === "windows-1252" ? (b) => String.fromCharCode(...b) : (b) => new Real(label, options).decode(b);
      }
    });
    const bytes = Uint8Array.from([..."Nombre,Mascota\nMu", 0xf1, ..."oz ", 0x80, ",Mango\n"].flatMap((c) => (typeof c === "number" ? [c] : [...c].map((x) => x.charCodeAt(0)))));
    const { rows } = await parseImportFile({ filename: "c.csv", bytes });
    vi.unstubAllGlobals();
    expect(rows[0].Nombre).toBe("Muñoz €");
  });
});
