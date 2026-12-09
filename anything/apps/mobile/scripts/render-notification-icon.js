#!/usr/bin/env node
// Renders the Android notification small icon (assets/images/notification-icon.png) straight from the approved brand
// artwork pawpi-brand-kit/logo/pawpi-paws-cream.svg. No redraw, no retrace: the SVG's paths are rasterised as they are.
//
//   npm run icon:notification          (macOS only: uses the built-in `sips`, which renders SVG on macOS 15+)
//
// What it does, and why each step is brand-safe (pawpi-brand-kit/BRAND-GUIDELINES.md, pawpi-logo-rules.json):
//   1. Copies the SVG and only multiplies its width/height attributes by 8 (viewBox and artwork untouched) so `sips`
//      rasterises it sharply. Proportional scale only: nothing is rotated, mirrored, skewed or re-spaced.
//   2. `sips -Z 64` scales the whole mark proportionally to 64px wide, then pads it to a 96x96 transparent canvas,
//      centred. Clear space: X = 25% of the mark width = 16px; 96 = 16 + 64 + 16 (and >= 16px top/bottom).
//   3. Sets every pixel to ONE flat colour, cream #FFF7EF (approved palette), keeping only the rendered alpha. Android
//      draws small icons from the alpha channel alone and tints them itself, so this looks the same as white while
//      staying inside the approved palette.
// The script refuses to run if the SVG ever contains a colour other than #FFF7EF.

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const MOBILE = path.resolve(__dirname, "..");
const SVG = path.resolve(MOBILE, "../../../pawpi-brand-kit/logo/pawpi-paws-cream.svg");
const OUT = path.join(MOBILE, "assets/images/notification-icon.png");
const CANVAS = 96;
const MARK_WIDTH = 64; // clear space 16px = 25% of 64 on each side
const RENDER_SCALE = 8;
const CREAM = [0xff, 0xf7, 0xef];

// ── minimal PNG (8-bit RGBA, non-interlaced) read/write with node:zlib ────────────────────────────────────────────
function readPng(file) {
  const d = fs.readFileSync(file);
  let i = 8;
  let w = 0;
  let h = 0;
  const idat = [];
  while (i < d.length) {
    const len = d.readUInt32BE(i);
    const type = d.toString("ascii", i + 4, i + 8);
    const data = d.subarray(i + 8, i + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) throw new Error("expected 8-bit RGBA, non-interlaced PNG");
    } else if (type === "IDAT") idat.push(data);
    i += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * 4;
  const px = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0, o = 0; y < h; y += 1) {
    const filter = raw[o];
    o += 1;
    const line = Buffer.from(raw.subarray(o, o + stride));
    o += stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= 4 ? line[x - 4] : 0;
      const b = prev[x];
      const c = x >= 4 ? prev[x - 4] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[x] = (line[x] + add) & 255;
    }
    line.copy(px, y * stride);
    prev = line;
  }
  return { w, h, px };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function writePng(file, { w, h, px }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit, RGBA, deflate, no filter method, non-interlaced
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y += 1) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); // filter byte 0
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  fs.writeFileSync(file, png);
}

// ── render ──────────────────────────────────────────────────────────────────────────────────────────────────────────
function main() {
  if (process.platform !== "darwin") throw new Error("macOS only (uses the built-in `sips` to rasterise the SVG)");
  const svg = fs.readFileSync(SVG, "utf8");
  const colours = new Set((svg.match(/#[0-9a-fA-F]{6}\b/g) || []).map((c) => c.toUpperCase()));
  if (colours.size !== 1 || !colours.has("#FFF7EF")) throw new Error(`unexpected colours in the SVG: ${[...colours]}`);
  const m = svg.match(/<svg\b[^>]*\bwidth="(\d+(?:\.\d+)?)"[^>]*\bheight="(\d+(?:\.\d+)?)"/);
  if (!m) throw new Error("the SVG root needs numeric width/height attributes");
  const [w0, h0] = [Number(m[1]), Number(m[2])];
  const scaled = svg.replace(
    `width="${m[1]}" height="${m[2]}"`,
    `width="${w0 * RENDER_SCALE}" height="${h0 * RENDER_SCALE}"`,
  );
  if (scaled === svg) throw new Error("could not scale the SVG width/height");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pawpi-notif-"));
  try {
    const big = path.join(tmp, "mark.svg");
    const png = path.join(tmp, "mark.png");
    fs.writeFileSync(big, scaled);
    execFileSync("sips", ["-s", "format", "png", big, "--out", png], { stdio: "ignore" });
    execFileSync("sips", ["-Z", String(MARK_WIDTH), png], { stdio: "ignore" });
    execFileSync("sips", ["--padToHeightWidth", String(CANVAS), String(CANVAS), png], { stdio: "ignore" });

    const img = readPng(png);
    if (img.w !== CANVAS || img.h !== CANVAS) throw new Error(`expected ${CANVAS}x${CANVAS}, got ${img.w}x${img.h}`);
    for (let i = 0; i < img.px.length; i += 4) {
      const alpha = img.px[i + 3];
      if (alpha === 0) img.px.set([0, 0, 0, 0], i);
      else img.px.set(CREAM, i); // one flat colour; the rendered alpha is kept as-is
    }
    writePng(OUT, img);
    const visible = img.px.filter((_, i) => i % 4 === 3 && img.px[i] > 0).length;
    console.log(`wrote ${path.relative(MOBILE, OUT)}: ${CANVAS}x${CANVAS}, one colour #FFF7EF, ${visible} visible px`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) main();
module.exports = { readPng, writePng };
