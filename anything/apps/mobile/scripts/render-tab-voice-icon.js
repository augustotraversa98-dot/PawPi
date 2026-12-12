#!/usr/bin/env node
// Renders the iPhone tab-bar icon of the centre Voz tab (assets/images/tab-voice.png, @2x, @3x) straight from the approved
// brand artwork pawpi-brand-kit/logo/pawpi-paws-cream.svg. No redraw, no retrace: Chromium rasterises the SVG as it is.
//
//   npm run icon:tab-voice          (needs Playwright with Chromium)
//
// Why it is brand-safe (pawpi-brand-kit/BRAND-GUIDELINES.md):
//   - The mark is 24pt wide, the guideline's size for a tab bar, scaled proportionally (height = 0.947 x width) and
//     centred on a 26pt transparent square. Nothing is rotated, mirrored, skewed or re-spaced.
//   - Every pixel is set to ONE flat colour, cream #FFF7EF, keeping only the rendered alpha. iOS draws tab icons as
//     templates (alpha only) and tints them itself: coral #FF6F61 when the tab is selected.
// The script refuses to run if the SVG ever contains a colour other than #FFF7EF.

const fs = require("node:fs");
const path = require("node:path");
const { readPng, writePng } = require("./render-notification-icon");

const MOBILE = path.resolve(__dirname, "..");
const SVG = path.resolve(MOBILE, "../../../pawpi-brand-kit/logo/pawpi-paws-cream.svg");
const CANVAS_PT = 26;
const MARK_PT = 24;
const CREAM = [0xff, 0xf7, 0xef];
const SCALES = [1, 2, 3];
const outFile = (scale) => path.join(MOBILE, `assets/images/tab-voice${scale === 1 ? "" : `@${scale}x`}.png`);

async function main() {
  const svg = fs.readFileSync(SVG, "utf8");
  const colours = new Set((svg.match(/#[0-9A-Fa-f]{6}/g) || []).map((c) => c.toUpperCase()));
  if ([...colours].some((c) => c !== "#FFF7EF")) throw new Error(`unexpected colour in ${SVG}: ${[...colours]}`);

  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  try {
    for (const scale of SCALES) {
      const page = await browser.newPage({ viewport: { width: CANVAS_PT, height: CANVAS_PT }, deviceScaleFactor: scale });
      const markH = MARK_PT * 0.947;
      const html = `<html><body style="margin:0;background:transparent">
        <img src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}"
             style="position:absolute;left:${(CANVAS_PT - MARK_PT) / 2}px;top:${(CANVAS_PT - markH) / 2}px;width:${MARK_PT}px;height:${markH}px">
      </body></html>`;
      await page.setContent(html);
      const file = outFile(scale);
      await page.screenshot({ path: file, omitBackground: true });
      await page.close();
      // One flat approved colour: keep the alpha, paint every pixel cream.
      const png = readPng(file);
      for (let i = 0; i < png.px.length; i += 4) {
        png.px[i] = CREAM[0];
        png.px[i + 1] = CREAM[1];
        png.px[i + 2] = CREAM[2];
      }
      writePng(file, png);
      console.log(`wrote ${path.relative(MOBILE, file)} (${png.w}x${png.h})`);
    }
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { CANVAS_PT, MARK_PT, SCALES, outFile };
