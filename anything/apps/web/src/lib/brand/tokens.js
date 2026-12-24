// PawPi brand tokens — the single source for the public marketing/legal surface
// (homepage + /privacy /terms /eula /support). Mirrors pawpi-brand-kit/BRAND-GUIDELINES.md
// §4 Colour. Kept as a leaf module (no React/auth imports) so any page can pull it.
//
// Rules the palette encodes (enforce in components):
//   • cream page background, warm-brown text.
//   • coral is for BUTTONS / primary actions ONLY.
//   • links = underlined warm brown — coral text is ~2.5:1 and fails WCAG AA.
export const BRAND = {
  coral: "#FF6F61", // primary actions, buttons, expressive mark
  brown: "#3B241B", // default mark, all body + heading text
  cream: "#FFF7EF", // page background, reversed mark
  card: "#FFFCF8", // raised surfaces
  sand: "#F8EBDD", // quiet fills, eyebrow chips
  peach: "#FFD9B3", // accents, highlights
  muted: "#7A6254", // secondary text, captions, mono eyebrow
  border: "#F0E0D0", // hairlines + card borders
  white: "#FFFFFF",
};

export const FONT_SANS =
  '"Nunito", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
export const FONT_MONO =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

// The one published public contact (see src/constants/legal.js in mobile and
// docs/legal/*). support@pawpi.info is a verified working alias that lands in the
// augusto@pawpi.info inbox — WEB2 unifies every surface on this single address.
export const SUPPORT_EMAIL = "support@pawpi.info";

// The registered business address (same one published in Terms/Privacy/child-safety, see
// src/content/legal/*). CAN-SPAM requires a valid physical postal address in every commercial
// email; renderBrandedEmail (email/layout.js) prints this in the footer of every email it sends.
export const MAILING_ADDRESS = "Tanquetats 2022, Calle Torrente 18 26, 46014 Valencia, Spain";

// The live App Store listing (Argentine storefront). Single source of truth: never hardcode this URL
// anywhere else — call appStoreUrl(lang).
export const APP_STORE_ID = "6785949610";
export function appStoreUrl(lang) {
  const locale = lang === "en" ? "en-GB" : "es";
  return `https://apps.apple.com/ar/app/pawpi/id${APP_STORE_ID}?l=${locale}`;
}

// The words printed on Apple's badge artwork (public/badges); used as its alt text and wherever the
// download link is written out as text.
export const APP_STORE_BADGE_LABELS = {
  es: "Descárgalo en el App Store",
  en: "Download on the App Store",
};

// Content width shared by the public header, page sections and footer, so their left edges line up.
export const PAGE_MAX_WIDTH = 1040;

// Canonical public origin (Railway custom domain). The apex pawpi.info carries MX
// (email) so it can't point at Railway; www.pawpi.info is the canonical web host.
// The brand Google Fonts (Nunito + JetBrains Mono) are injected client-side by
// useBrandFonts() (src/lib/legal/head.js) since this app doesn't wire route `links`.
export const SITE_URL = "https://www.pawpi.info";
