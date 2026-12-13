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
const { declaredInflatedBytes, detectImportKind, parseImportFile, readImportBytes, PARSE_LIMITS } =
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
    // The real helper resolves { rows }, not the array itself — mocking the array hid a bug that made every .xlsx
    // import answer "no rows".
    readSheetIsolated.mockResolvedValue({
      rows: [
        { Mascota: "Mango", Vacuna: "Antirrábica" },
        { Mascota: "Lola", Vacuna: "Quíntuple", Lote: "A1" },
      ],
    });
    const result = await parseImportFile({ filename: "historia.xlsx", bytes: utf8("PK...") });
    expect(readSheetIsolated).toHaveBeenCalled();
    expect(result.kind).toBe("xlsx");
    // The headers are the union of the keys, in first-seen order: a vet's sheet leaves cells empty in row one.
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
    readSheetIsolated.mockResolvedValue({ rows: [{ Mascota: "Mango" }] });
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
      rows: Array.from({ length: PARSE_LIMITS.maxRows + 5 }, (_, i) => ({ Mascota: `Pet ${i}` })),
    });
    const result = await parseImportFile({ filename: "big.xlsx", bytes: utf8("PK...") });
    expect(result.rows).toHaveLength(PARSE_LIMITS.maxRows);
    expect(result.truncated).toBe(true);
  });
});
