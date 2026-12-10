import { describe, it, expect } from "vitest";

// Upload type/size gate (#3). Blocks active-markup content-types (stored-XSS) and oversized files,
// while allowing every type the app legitimately uploads (images, PDF, CSV/XLSX).

import {
  validateUpload,
  resolveUploadType,
  MAX_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
  ALLOWED_UPLOAD_MIME,
  maxBytesFor,
} from "./uploadValidation";

describe("validateUpload", () => {
  it("accepts each legitimately-uploaded type", () => {
    for (const mime of ALLOWED_UPLOAD_MIME) {
      const r = validateUpload({ mimeType: mime, filename: "x", size: 100 });
      expect(r.ok, mime).toBe(true);
    }
  });

  it("returns { url, mimeType }-ready image type + ext for a normal photo", () => {
    expect(validateUpload({ mimeType: "image/png", filename: "photo.png", size: 10 })).toEqual({
      ok: true,
      mime: "image/png",
      ext: "png",
    });
  });

  it("rejects active-markup content types (stored-XSS vectors)", () => {
    for (const bad of ["text/html", "image/svg+xml", "application/xhtml+xml", "text/xml", "application/javascript"]) {
      const r = validateUpload({ mimeType: bad, filename: "x.bin", size: 10 });
      expect(r.ok, bad).toBe(false);
      expect(r.status).toBe(400);
    }
  });

  it("rejects a .html filename even with a spoofed image content-type mismatch", () => {
    // image/png IS allowed and wins — but the stored ext comes from the validated mime, not the name.
    expect(validateUpload({ mimeType: "image/png", filename: "evil.html", size: 10 })).toMatchObject({
      ok: true,
      ext: "png",
    });
    // An octet-stream .html gets no valid type → rejected.
    expect(validateUpload({ mimeType: "application/octet-stream", filename: "evil.html", size: 10 })).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it("recovers a valid type from the extension when the client sends octet-stream", () => {
    expect(resolveUploadType({ mimeType: "application/octet-stream", filename: "scan.pdf" })).toEqual({
      mime: "application/pdf",
      ext: "pdf",
    });
    expect(resolveUploadType({ mimeType: "", filename: "list.xlsx" })).toEqual({
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ext: "xlsx",
    });
  });

  it("rejects a file larger than the cap", () => {
    expect(validateUpload({ mimeType: "image/png", filename: "big.png", size: MAX_UPLOAD_BYTES + 1 })).toEqual({
      ok: false,
      status: 413,
      error: "File too large",
    });
  });

  it("allows a file exactly at the cap", () => {
    expect(validateUpload({ mimeType: "image/png", filename: "x.png", size: MAX_UPLOAD_BYTES }).ok).toBe(true);
  });
});

describe("validateUpload — daily video moments", () => {
  it("refuses video unless the caller allows it (private bucket stays image/document only)", () => {
    expect(validateUpload({ mimeType: "video/mp4", filename: "a.mp4", size: 10 })).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it("accepts mp4 and mov when allowed, with the validated ext", () => {
    expect(validateUpload({ mimeType: "video/mp4", filename: "a.mp4", size: 10, allowVideo: true })).toEqual({
      ok: true,
      mime: "video/mp4",
      ext: "mp4",
      isVideo: true,
    });
    expect(validateUpload({ mimeType: "video/quicktime", filename: "a.mov", size: 10, allowVideo: true })).toEqual({
      ok: true,
      mime: "video/quicktime",
      ext: "mov",
      isVideo: true,
    });
  });

  it("recovers a video type from the extension", () => {
    expect(resolveUploadType({ mimeType: "application/octet-stream", filename: "x.MOV", allowVideo: true })).toEqual({
      mime: "video/quicktime",
      ext: "mov",
      isVideo: true,
    });
    expect(resolveUploadType({ mimeType: "", filename: "x.m4v", allowVideo: true })).toMatchObject({ mime: "video/mp4" });
  });

  it("gives video its own, larger cap (30 s of 720p) and keeps it under the 50 MB body limit", () => {
    expect(MAX_VIDEO_UPLOAD_BYTES).toBeGreaterThan(MAX_UPLOAD_BYTES);
    expect(MAX_VIDEO_UPLOAD_BYTES).toBeLessThan(50 * 1024 * 1024);
    const atVideoCap = { mimeType: "video/mp4", filename: "a.mp4", allowVideo: true };
    expect(validateUpload({ ...atVideoCap, size: MAX_UPLOAD_BYTES + 1 }).ok).toBe(true);
    expect(validateUpload({ ...atVideoCap, size: MAX_VIDEO_UPLOAD_BYTES }).ok).toBe(true);
    expect(validateUpload({ ...atVideoCap, size: MAX_VIDEO_UPLOAD_BYTES + 1 })).toEqual({
      ok: false,
      status: 413,
      error: "File too large",
    });
    // An image still gets the 25 MB cap even when video is allowed.
    expect(validateUpload({ mimeType: "image/png", filename: "a.png", size: MAX_UPLOAD_BYTES + 1, allowVideo: true }).ok).toBe(false);
    expect(maxBytesFor({ isVideo: true })).toBe(MAX_VIDEO_UPLOAD_BYTES);
    expect(maxBytesFor({})).toBe(MAX_UPLOAD_BYTES);
  });
});
