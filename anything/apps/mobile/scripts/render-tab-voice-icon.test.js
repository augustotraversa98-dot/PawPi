// Guards assets/images/tab-voice(@2x,@3x).png, rendered from pawpi-brand-kit/logo/pawpi-paws-cream.svg by
// scripts/render-tab-voice-icon.js (npm run icon:tab-voice). Brand rules: one flat approved colour on transparent, the
// mark 24pt wide (the guideline's tab-bar size), proportional, centred.
const fs = require("node:fs");
const { readPng } = require("./render-notification-icon");
const { CANVAS_PT, MARK_PT, SCALES, outFile } = require("./render-tab-voice-icon");

describe.each(SCALES)("iPhone Voz tab icon @%dx", (scale) => {
  const { w, h, px } = readPng(outFile(scale));
  const visible = [];
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] > 0) visible.push({ x: (i / 4) % w, y: Math.floor(i / 4 / w), rgb: [px[i], px[i + 1], px[i + 2]] });
  }
  const xs = visible.map((p) => p.x);
  const ys = visible.map((p) => p.y);

  it("is a transparent square of the right size", () => {
    expect([w, h]).toEqual([CANVAS_PT * scale, CANVAS_PT * scale]);
    for (const corner of [0, (w - 1) * 4, (h - 1) * w * 4, (w * h - 1) * 4]) expect(px[corner + 3]).toBe(0);
  });

  it("uses one flat colour: cream #FFF7EF", () => {
    expect(new Set(visible.map((p) => p.rgb.join(",")))).toEqual(new Set(["255,247,239"]));
  });

  it("holds the mark about 24pt wide and centred (never stretched)", () => {
    const markW = Math.max(...xs) - Math.min(...xs) + 1;
    expect(markW).toBeGreaterThan(MARK_PT * scale * 0.8);
    expect(markW).toBeLessThanOrEqual(MARK_PT * scale);
    const left = Math.min(...xs);
    const right = w - 1 - Math.max(...xs);
    expect(Math.abs(left - right)).toBeLessThanOrEqual(2 * scale);
  });
});

test("the three files exist for iOS to pick by screen density", () => {
  for (const scale of SCALES) expect(fs.existsSync(outFile(scale))).toBe(true);
});
