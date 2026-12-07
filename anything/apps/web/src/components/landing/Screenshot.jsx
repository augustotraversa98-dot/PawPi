import { BRAND } from "@/lib/brand/tokens";

// One app screenshot on a public page. Phone screens that are raw simulator captures get an iPhone-style
// frame drawn in CSS (dark bezel, side buttons, soft shadow) so they match the homepage store screenshots,
// whose frame is baked into the image (`framed: true`, never framed twice). The Dynamic Island is already
// part of the capture. Business-panel (iPad) screens stay flat: a hairline border and soft shadow.
//
// Everything scales with the image (percentages of its own size), so the frame is responsive and costs no
// extra bytes or requests. Intrinsic width/height reserve the space, so there is no layout shift.

// The homepage frame colour (sampled from the store screenshots): a warm near-black.
const BEZEL = "#1C1611";
// Bezel thickness, as a share of the screen width (≈ an iPhone 15's bezel).
const BEZEL_RATIO = 0.032;
// The screen's corner radius, as a share of its width (55pt on a 393pt-wide iPhone screen).
const SCREEN_RADIUS_RATIO = 0.14;

const panelFrame = { borderRadius: 16, border: `1px solid ${BRAND.border}`, boxShadow: "0 8px 24px rgba(59, 36, 27, 0.08)" };

export default function Screenshot({ shot, alt, maxWidth, eager = false }) {
  const img = {
    src: shot.src,
    alt,
    width: shot.width,
    height: shot.height,
    loading: eager ? "eager" : "lazy",
    decoding: eager ? "auto" : "async",
  };

  if (shot.kind === "panel" || shot.framed) {
    return (
      <img
        {...img}
        style={{
          display: "block",
          width: "100%",
          maxWidth,
          height: "auto",
          margin: "0 auto",
          ...(shot.kind === "panel" ? panelFrame : null),
        }}
      />
    );
  }

  // Geometry in units of the screen width (1). Percent radii keep the curve true at every size:
  // horizontal % is of the box's width, vertical % of its height.
  const screenH = shot.height / shot.width;
  const outerW = 1 + 2 * BEZEL_RATIO;
  const outerH = screenH + 2 * BEZEL_RATIO;
  const outerR = SCREEN_RADIUS_RATIO + BEZEL_RATIO;
  const pct = (n) => `${(n * 100).toFixed(2)}%`;

  // Side buttons, positioned as a share of the frame's height (action button + volume on the left,
  // side button on the right), just outside the bezel.
  const button = (side, top, height) => ({
    position: "absolute",
    [side]: "-0.9%",
    top: pct(top),
    height: pct(height),
    width: "1.4%",
    background: BEZEL,
    borderRadius: 2,
  });

  return (
    <div style={{ width: "100%", maxWidth, margin: "0 auto" }}>
      <div
        style={{
          position: "relative",
          background: BEZEL,
          padding: pct(BEZEL_RATIO / outerW),
          borderRadius: `${pct(outerR / outerW)} / ${pct(outerR / outerH)}`,
          boxShadow:
            "inset 0 0 0 1.5px rgba(255, 255, 255, 0.10), 0 1px 2px rgba(59, 36, 27, 0.18), 0 18px 40px rgba(59, 36, 27, 0.18)",
        }}
      >
        <span aria-hidden="true" style={button("left", 0.16, 0.045)} />
        <span aria-hidden="true" style={button("left", 0.235, 0.075)} />
        <span aria-hidden="true" style={button("left", 0.325, 0.075)} />
        <span aria-hidden="true" style={button("right", 0.26, 0.11)} />
        <img
          {...img}
          style={{
            display: "block",
            width: "100%",
            height: "auto",
            borderRadius: `${pct(SCREEN_RADIUS_RATIO)} / ${pct(SCREEN_RADIUS_RATIO / screenH)}`,
            background: BEZEL,
          }}
        />
      </div>
    </div>
  );
}
