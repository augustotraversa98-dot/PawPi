// email/layout — the ONE branded layout every PawPi email is rendered through.
//
// renderBrandedEmail({ lang, preheader, kicker, heading, blocks, footer }) → { html, text }
//
// Why hand-rolled and not react-email / MJML: the email seam (./index.js) is a dependency-free fetch to
// Resend, every template here is a pure function that tests can call, and the layout below is the
// small set of table patterns those tools would compile to anyway. No build step, no runtime renderer.
//
// What it guarantees, so a template never has to think about it:
//   • Gmail / Outlook / Apple Mail: table layout, every style inline, a 600px column that goes full
//     width on phones, a bulletproof button (cell background, so Outlook paints it), Arial in Outlook.
//   • Dark mode: `color-scheme: light dark` plus explicit dark colours (Apple Mail, iOS Mail and
//     Outlook.com honour them; Gmail's own inversion keeps contrast because nothing relies on an image).
//   • Brand kit: the coral paw mark is the verbatim brand SVG rasterised (public/email), the "PawPi"
//     wordmark is live Nunito ExtraBold text beside it, colours come from lib/brand/tokens.js.
//   • Every string is HTML-escaped and every link must be http(s): callers pass plain text only.
//   • A plain-text twin built from the same blocks, so the text part never drifts from the HTML.
//
// Blocks (an array, rendered in order; falsy entries are skipped so callers can write `cond && {...}`):
//   { p: "text" }                         paragraph (newlines kept)
//   { title: "text" }                     small heading
//   { section: { title, body } }          small heading + paragraph
//   { list: ["a", "b"] }                  bulleted list (coral dots)
//   { rows: [["Label", "Value"], ...] }   a details card
//   { code: "ABC-123", label? }           a big code to type, on a sand chip
//   { button: { label, url } }            the call to action
//   { card: { title, body, button? } }    a sand panel (e.g. an invitation inside another email)
//   { note: "text" }                      small muted text
//   { divider: true }                     a hairline

import { BRAND, SITE_URL, SUPPORT_EMAIL, MAILING_ADDRESS } from "@/lib/brand/tokens";

export const EMAIL_MARK_URL = `${SITE_URL}/email/pawpi-mark-coral.png`;

// Dark-mode palette: the brand's warm brown as the page, cream text, muted-cream secondary text.
const DARK = { page: "#2B1A13", card: BRAND.brown, text: BRAND.cream, muted: "#D9C4B6", border: "#5A4034", chip: "#4A3027" };

const FONT = "'Nunito', 'Helvetica Neue', Helvetica, Arial, sans-serif";
const MONO = "'JetBrains Mono', SFMono-Regular, Menlo, Consolas, monospace";

const FOOTER_COPY = {
  es: {
    tagline: "PawPi, la vida de tu mascota en un solo lugar.",
    help: "¿Dudas? Escribinos a",
    unsubscribe: "Dejar de recibir estos emails",
    signoff: "El equipo de PawPi",
  },
  en: {
    tagline: "PawPi, your pet's whole life in one place.",
    help: "Questions? Write to",
    unsubscribe: "Stop these emails",
    signoff: "The PawPi team",
  },
};

export const emailLang = (lang) => (lang === "en" ? "en" : "es");

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Only http(s) links reach an href; anything else (javascript:, data:, junk) becomes null. */
export function safeUrl(url) {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(trimmed) ? trimmed : null;
}

// Escape, then keep the writer's line breaks.
const textHtml = (s) => escapeHtml(s).replace(/\r?\n/g, "<br>");

const P_STYLE = `margin:0 0 16px;font-family:${FONT};font-size:16px;line-height:1.55;color:${BRAND.brown}`;

function buttonHtml({ label, url }, { align = "left" } = {}) {
  const href = safeUrl(url);
  if (!href || !label) return "";
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${align}" style="margin:8px 0 20px">` +
    `<tr><td class="pp-btn" bgcolor="${BRAND.coral}" style="border-radius:999px;background:${BRAND.coral}">` +
    `<a href="${escapeHtml(href)}" target="_blank" class="pp-btn-a" ` +
    `style="display:inline-block;padding:14px 28px;border:1px solid ${BRAND.coral};border-radius:999px;` +
    `font-family:${FONT};font-size:16px;font-weight:800;line-height:20px;color:${BRAND.white};text-decoration:none">` +
    `${escapeHtml(label)}</a></td></tr></table>` +
    `<div style="clear:both;line-height:0;font-size:0">&nbsp;</div>`
  );
}

function blockHtml(block) {
  if (!block) return "";
  if (block.p != null) return `<p class="pp-text" style="${P_STYLE}">${textHtml(block.p)}</p>`;
  if (block.title != null) {
    return `<p class="pp-text" style="margin:20px 0 8px;font-family:${FONT};font-size:17px;font-weight:800;line-height:1.3;color:${BRAND.brown}">${escapeHtml(block.title)}</p>`;
  }
  if (block.section) {
    const { title, body } = block.section;
    return (
      `<p class="pp-text" style="margin:20px 0 4px;font-family:${FONT};font-size:17px;font-weight:800;line-height:1.3;color:${BRAND.brown}">${escapeHtml(title)}</p>` +
      `<p class="pp-text" style="${P_STYLE}">${textHtml(body)}</p>`
    );
  }
  if (block.list) {
    const items = block.list.filter(Boolean);
    if (!items.length) return "";
    return (
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 16px">` +
      items
        .map(
          (item) =>
            `<tr><td valign="top" width="22" style="padding:9px 0 0"><div style="width:8px;height:8px;border-radius:4px;background:${BRAND.coral};font-size:0;line-height:0">&nbsp;</div></td>` +
            `<td class="pp-text" style="padding:0 0 8px;font-family:${FONT};font-size:16px;line-height:1.55;color:${BRAND.brown}">${textHtml(item)}</td></tr>`,
        )
        .join("") +
      `</table>`
    );
  }
  if (block.rows) {
    const rows = block.rows.filter((r) => r && r[1] != null && String(r[1]).trim() !== "");
    if (!rows.length) return "";
    return (
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="pp-chip" bgcolor="${BRAND.sand}" style="margin:0 0 20px;background:${BRAND.sand};border-radius:14px">` +
      `<tr><td style="padding:14px 18px">` +
      rows
        .map(
          ([label, value]) =>
            `<p class="pp-muted" style="margin:6px 0 0;font-family:${MONO};font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:${BRAND.muted}">${escapeHtml(label)}</p>` +
            `<p class="pp-text" style="margin:2px 0 6px;font-family:${FONT};font-size:16px;font-weight:700;line-height:1.4;color:${BRAND.brown}">${textHtml(value)}</p>`,
        )
        .join("") +
      `</td></tr></table>`
    );
  }
  if (block.code != null) {
    return (
      (block.label
        ? `<p class="pp-muted" style="margin:0 0 6px;font-family:${FONT};font-size:14px;line-height:1.4;color:${BRAND.muted}">${escapeHtml(block.label)}</p>`
        : "") +
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px"><tr>` +
      `<td class="pp-chip" bgcolor="${BRAND.sand}" style="background:${BRAND.sand};border-radius:14px;padding:14px 22px">` +
      `<span class="pp-text" style="font-family:${MONO};font-size:28px;font-weight:700;letter-spacing:0.16em;color:${BRAND.brown}">${escapeHtml(block.code)}</span>` +
      `</td></tr></table>`
    );
  }
  if (block.button) return buttonHtml(block.button);
  if (block.card) {
    const { title, body, button } = block.card;
    return (
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="pp-chip" bgcolor="${BRAND.sand}" style="margin:8px 0 20px;background:${BRAND.sand};border-radius:14px">` +
      `<tr><td style="padding:20px 22px 6px">` +
      (title
        ? `<p class="pp-text" style="margin:0 0 6px;font-family:${FONT};font-size:18px;font-weight:800;line-height:1.3;color:${BRAND.brown}">${escapeHtml(title)}</p>`
        : "") +
      (body ? `<p class="pp-text" style="margin:0 0 12px;font-family:${FONT};font-size:15px;line-height:1.55;color:${BRAND.brown}">${textHtml(body)}</p>` : "") +
      (button ? buttonHtml(button) : "") +
      `</td></tr></table>`
    );
  }
  if (block.note != null) {
    return `<p class="pp-muted" style="margin:0 0 12px;font-family:${FONT};font-size:14px;line-height:1.5;color:${BRAND.muted}">${textHtml(block.note)}</p>`;
  }
  if (block.divider) {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px"><tr><td class="pp-rule" style="border-top:1px solid ${BRAND.border};font-size:0;line-height:0">&nbsp;</td></tr></table>`;
  }
  return "";
}

function blockText(block) {
  if (!block) return null;
  if (block.p != null) return String(block.p);
  if (block.title != null) return String(block.title).toUpperCase();
  if (block.section) return `${String(block.section.title).toUpperCase()}\n${block.section.body}`;
  if (block.list) return block.list.filter(Boolean).map((i) => `• ${i}`).join("\n") || null;
  if (block.rows) {
    const rows = block.rows.filter((r) => r && r[1] != null && String(r[1]).trim() !== "");
    return rows.length ? rows.map(([l, v]) => `${l}: ${v}`).join("\n") : null;
  }
  if (block.code != null) return `${block.label ? `${block.label}\n` : ""}${block.code}`;
  if (block.button) {
    const href = safeUrl(block.button.url);
    return href ? `${block.button.label}: ${href}` : null;
  }
  if (block.card) {
    const { title, body, button } = block.card;
    const href = button ? safeUrl(button.url) : null;
    return [title, body, href ? `${button.label}: ${href}` : null].filter(Boolean).join("\n");
  }
  if (block.note != null) return String(block.note);
  if (block.divider) return "—";
  return null;
}

/**
 * Render a branded PawPi email.
 *
 * @param {{
 *   lang?: 'es'|'en',
 *   preheader?: string,          inbox preview line (hidden in the body)
 *   kicker?: string,             small line above the heading, e.g. the clinic's name
 *   heading?: string,            the hero line
 *   blocks?: Array<object>,      see the list at the top of this file
 *   signoff?: string|false,      defaults to "The PawPi team"; false hides it (e.g. a clinic's own email)
 *   footer?: { reason?: string, unsubscribeUrl?: string },
 * }} opts
 * @returns {{ html: string, text: string }}
 */
export function renderBrandedEmail({ lang = "es", preheader = "", kicker = "", heading = "", blocks = [], signoff, footer = {} } = {}) {
  const L = emailLang(lang);
  const F = FOOTER_COPY[L];
  const sign = signoff === false ? null : signoff || F.signoff;
  const unsubscribeUrl = safeUrl(footer.unsubscribeUrl);
  const list = blocks.filter(Boolean);

  const body = list.map(blockHtml).join("");

  const html = `<!DOCTYPE html>
<html lang="${L}" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(heading || "PawPi")}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><style>*{font-family:Arial,sans-serif!important}</style><![endif]-->
<style>
/* Self-hosted (SITE_URL/fonts), never Google's servers: opening the email makes no request to Google. */
@font-face{font-family:'Nunito';font-style:normal;font-weight:400 800;font-display:swap;src:url('${SITE_URL}/fonts/nunito-latin-wght-normal.woff2') format('woff2')}
@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:500;font-display:swap;src:url('${SITE_URL}/fonts/jetbrains-mono-latin-500-normal.woff2') format('woff2')}
@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:700;font-display:swap;src:url('${SITE_URL}/fonts/jetbrains-mono-latin-700-normal.woff2') format('woff2')}
:root{color-scheme:light dark;supported-color-schemes:light dark}
body{margin:0!important;padding:0!important;width:100%!important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
table,td{mso-table-lspace:0pt;mso-table-rspace:0pt}
img{border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic}
a{color:${BRAND.brown}}
@media (max-width:620px){.pp-wrap{width:100%!important}.pp-pad{padding-left:22px!important;padding-right:22px!important}.pp-h1{font-size:26px!important}}
@media (prefers-color-scheme:dark){
.pp-page{background:${DARK.page}!important}
.pp-card{background:${DARK.card}!important;border-color:${DARK.border}!important}
.pp-text,.pp-word{color:${DARK.text}!important}
.pp-muted{color:${DARK.muted}!important}
.pp-chip{background:${DARK.chip}!important}
.pp-rule{border-color:${DARK.border}!important}
.pp-link{color:${DARK.text}!important}
}
[data-ogsc] .pp-page{background:${DARK.page}!important}
[data-ogsc] .pp-card{background:${DARK.card}!important;border-color:${DARK.border}!important}
[data-ogsc] .pp-text,[data-ogsc] .pp-word{color:${DARK.text}!important}
[data-ogsc] .pp-muted{color:${DARK.muted}!important}
[data-ogsc] .pp-chip{background:${DARK.chip}!important}
[data-ogsc] .pp-link{color:${DARK.text}!important}
</style>
</head>
<body class="pp-page" style="margin:0;padding:0;background:${BRAND.cream}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${BRAND.cream};opacity:0">${escapeHtml(preheader)}${"&#8199;&#65279;&#847; ".repeat(30)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="pp-page" bgcolor="${BRAND.cream}" style="background:${BRAND.cream}">
<tr><td align="center" style="padding:28px 12px 36px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="pp-wrap" style="width:600px;max-width:600px">
<tr><td class="pp-pad" style="padding:4px 32px 22px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle" style="padding:0 14px 0 0"><img src="${EMAIL_MARK_URL}" width="40" height="38" alt="" style="display:block;width:40px;height:38px"></td>
<td valign="middle" class="pp-word" style="font-family:${FONT};font-size:30px;font-weight:800;letter-spacing:-0.02em;line-height:1;color:${BRAND.brown}">PawPi</td>
</tr></table>
</td></tr>
<tr><td class="pp-card pp-pad" bgcolor="${BRAND.card}" style="background:${BRAND.card};border:1px solid ${BRAND.border};border-radius:20px;padding:32px 36px 20px">
${kicker ? `<p class="pp-muted" style="margin:0 0 10px;font-family:${MONO};font-size:12px;letter-spacing:0.16em;text-transform:uppercase;color:${BRAND.muted}">${escapeHtml(kicker)}</p>` : ""}
${heading ? `<h1 class="pp-text pp-h1" style="margin:0 0 18px;font-family:${FONT};font-size:30px;font-weight:800;letter-spacing:-0.02em;line-height:1.2;color:${BRAND.brown}">${escapeHtml(heading)}</h1>` : ""}
${body}
${sign ? `<p class="pp-text" style="margin:8px 0 12px;font-family:${FONT};font-size:16px;line-height:1.55;color:${BRAND.brown}">${escapeHtml(sign)}</p>` : ""}
</td></tr>
<tr><td class="pp-pad" style="padding:22px 36px 0;font-family:${FONT};font-size:13px;line-height:1.6;color:${BRAND.muted}">
<p class="pp-muted" style="margin:0 0 6px;color:${BRAND.muted}">${escapeHtml(F.tagline)}</p>
<p class="pp-muted" style="margin:0 0 6px;color:${BRAND.muted}">${escapeHtml(F.help)} <a class="pp-link" href="mailto:${SUPPORT_EMAIL}" style="color:${BRAND.brown};text-decoration:underline">${SUPPORT_EMAIL}</a></p>
${footer.reason ? `<p class="pp-muted" style="margin:0 0 6px;color:${BRAND.muted}">${escapeHtml(footer.reason)}</p>` : ""}
${unsubscribeUrl ? `<p style="margin:0 0 6px"><a class="pp-link" href="${escapeHtml(unsubscribeUrl)}" style="color:${BRAND.brown};text-decoration:underline">${escapeHtml(F.unsubscribe)}</a></p>` : ""}
<p class="pp-muted" style="margin:0 0 6px;color:${BRAND.muted}">${escapeHtml(MAILING_ADDRESS)}</p>
<p class="pp-muted" style="margin:0;color:${BRAND.muted}"><a class="pp-link" href="${SITE_URL}" style="color:${BRAND.brown};text-decoration:underline">pawpi.info</a></p>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;

  const textParts = [
    kicker || null,
    heading || null,
    ...list.map(blockText),
    sign || null,
  ].filter((part) => part != null && part !== "");
  const footerText = [
    "—",
    F.tagline,
    `${F.help} ${SUPPORT_EMAIL}`,
    footer.reason || null,
    unsubscribeUrl ? `${F.unsubscribe}: ${unsubscribeUrl}` : null,
    MAILING_ADDRESS,
  ].filter(Boolean);
  const text = [...textParts, footerText.join("\n")].join("\n\n");

  return { html, text };
}

/**
 * Drop the 🐾 emoji from copy that goes into the branded HTML: the brand kit forbids the emoji standing in for the
 * paw mark, and the real mark already heads every email. Plain-text parts keep the copy as written.
 */
export function withoutPaws(s) {
  return String(s ?? "").replace(/\s*🐾\s*/gu, " ").replace(/ +([.,!?])/g, "$1").trim();
}

/** List-Unsubscribe headers (RFC 8058 one-click) for a marketing-type email, or {} without a URL. */
export function unsubscribeHeaders(url) {
  const href = safeUrl(url);
  return href ? { "List-Unsubscribe": `<${href}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {};
}
