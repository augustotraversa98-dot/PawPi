import { describe, it, expect } from "vitest";
import { deflateSync } from "node:zlib";
import { checkFileBytes, inspectPdf } from "./fileSafety";

const bytes = (s) => new Uint8Array(Buffer.from(s, "latin1"));
const pdf = (body) => bytes(`%PDF-1.7\n${body}\n%%EOF`);
const flateStream = (dict, content) => {
  const data = deflateSync(Buffer.from(content, "latin1")).toString("latin1");
  return `1 0 obj\n<< ${dict} /Filter /FlateDecode /Length ${data.length} >>\nstream\n${data}\nendstream\nendobj`;
};

describe("checkFileBytes", () => {
  it("accepts a plain PDF, a JPEG and a PNG", () => {
    expect(checkFileBytes(pdf("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj"), "application/pdf")).toBeNull();
    expect(checkFileBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]), "image/jpeg")).toBeNull();
    expect(checkFileBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]), "image/png")).toBeNull();
  });

  it("refuses a file that is not the type it claims", () => {
    expect(checkFileBytes(bytes("MZ\x90\x00 program"), "image/jpeg")).toMatchObject({ status: 400, code: "file_type" });
    expect(checkFileBytes(bytes("<html><script>"), "application/pdf")).toMatchObject({ code: "file_type" });
    expect(checkFileBytes(new Uint8Array(0), "image/png")).toMatchObject({ code: "file_type" });
  });

  it("does not byte-check CSV or spreadsheets", () => {
    expect(checkFileBytes(bytes("a,b\n1,2"), "text/csv")).toBeNull();
  });

  it("refuses a PDF with a script, a launch action or an attached file", () => {
    for (const body of [
      "1 0 obj << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj",
      "1 0 obj << /S /Launch /F (cmd.exe) >> endobj",
      "1 0 obj << /Names << /EmbeddedFiles 2 0 R >> >> endobj",
      "1 0 obj << /S /SubmitForm /F (https://x.test) >> endobj",
      "1 0 obj << /AcroForm << /XFA 3 0 R >> >> endobj",
    ]) {
      expect(checkFileBytes(pdf(body), "application/pdf")).toMatchObject({ status: 422, code: "pdf_active_content" });
    }
  });

  it("sees through #xx-escaped names", () => {
    expect(inspectPdf(pdf("1 0 obj << /S /J#61vaScript /J#53 (x) >> endobj"))).toEqual({ code: "pdf_active_content" });
  });

  it("finds a script hidden in a compressed object stream", () => {
    const body = flateStream("/Type /ObjStm /N 1 /First 4", "5 0 << /S /JavaScript /JS (x) >>");
    expect(inspectPdf(pdf(body))).toEqual({ code: "pdf_active_content" });
  });

  it("accepts compressed page content without actions", () => {
    const body = flateStream("", "BT /F1 12 Tf 72 712 Td (Rabies vaccine 2026-03-03) Tj ET");
    expect(inspectPdf(pdf(body))).toBeNull();
  });

  it("does not mistake longer names for active ones", () => {
    expect(inspectPdf(pdf("1 0 obj << /JSans 1 /BaseFont /JSX-Regular >> endobj"))).toBeNull();
  });

  it("refuses a locked PDF and an object stream it cannot unpack", () => {
    expect(inspectPdf(pdf("trailer << /Encrypt 9 0 R >>"))).toEqual({ code: "pdf_locked" });
    const lzw = "1 0 obj\n<< /Type /ObjStm /Filter /LZWDecode >>\nstream\nxxxx\nendstream\nendobj";
    expect(inspectPdf(pdf(lzw))).toEqual({ code: "pdf_unreadable" });
  });
});
