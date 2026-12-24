import { describe, it, expect } from "vitest";
import { canStripExif, stripExif } from "./stripExif";

describe("canStripExif", () => {
  it("only applies to jpeg and png (the formats exif-be-gone understands)", () => {
    expect(canStripExif("image/jpeg")).toBe(true);
    expect(canStripExif("image/png")).toBe(true);
    expect(canStripExif("image/webp")).toBe(false);
    expect(canStripExif("image/heic")).toBe(false);
    expect(canStripExif("application/pdf")).toBe(false);
  });
});

describe("stripExif", () => {
  it("removes an EXIF (APP1) segment, carrying a GPS tag, from a JPEG", async () => {
    // Minimal JPEG: SOI, an APP1 segment holding "Exif\0\0" + a marker we can search for (standing in for
    // a GPS tag), then EOI.
    const marker = Buffer.from("GPS_MARKER_LAT_LONG");
    const exifPayload = Buffer.concat([Buffer.from("Exif\0\0"), marker]);
    const app1Length = Buffer.alloc(2);
    app1Length.writeUInt16BE(exifPayload.length + 2);
    const jpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8]), // SOI
      Buffer.from([0xff, 0xe1]), // APP1 marker
      app1Length,
      exifPayload,
      Buffer.from([0xff, 0xd9]), // EOI
    ]);
    expect(jpeg.includes(marker)).toBe(true);

    const stripped = await stripExif(jpeg);

    expect(stripped.includes(marker)).toBe(false);
    // Still a well-formed JPEG (SOI at the start).
    expect(stripped[0]).toBe(0xff);
    expect(stripped[1]).toBe(0xd8);
  });

  it("never throws, even on bytes that aren't a real image", async () => {
    await expect(stripExif(Buffer.from("not an image"))).resolves.toBeInstanceOf(Buffer);
  });
});
