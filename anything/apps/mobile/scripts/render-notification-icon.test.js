// Guards assets/images/notification-icon.png, rendered from pawpi-brand-kit/logo/pawpi-paws-cream.svg by
// scripts/render-notification-icon.js (npm run icon:notification, macOS). Brand rules: one flat approved colour,
// transparent background, the mark's clear space (25% of its 64px width = 16px) on every side.
const path = require("node:path");
const { readPng } = require("./render-notification-icon");

const ICON = path.join(__dirname, "..", "assets/images/notification-icon.png");

describe("Android notification icon", () => {
  const { w, h, px } = readPng(ICON);
  const visible = [];
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] > 0) visible.push({ x: (i / 4) % w, y: Math.floor(i / 4 / w), rgb: [px[i], px[i + 1], px[i + 2]] });
  }

  it("is 96x96 RGBA", () => {
    expect([w, h]).toEqual([96, 96]);
  });

  it("uses one flat colour: cream #FFF7EF on transparent", () => {
    expect(visible.length).toBeGreaterThan(500);
    expect(new Set(visible.map((p) => p.rgb.join(",")))).toEqual(new Set(["255,247,239"]));
    for (const corner of [0, (w - 1) * 4, (h - 1) * w * 4, (w * h - 1) * 4]) expect(px[corner + 3]).toBe(0);
  });

  it("keeps at least 16px clear space on every side", () => {
    const xs = visible.map((p) => p.x);
    const ys = visible.map((p) => p.y);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(16);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(16);
    expect(w - 1 - Math.max(...xs)).toBeGreaterThanOrEqual(16);
    expect(h - 1 - Math.max(...ys)).toBeGreaterThanOrEqual(16);
  });
});
