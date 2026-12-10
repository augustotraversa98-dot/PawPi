// Validation of a PATCH to /api/providers/[id]/site. Leaf module: relative imports only.
import { SITE_THEMES } from "./render.js";
import { normalizeHex } from "./brand.js";

// Validation: returns { values } or { error }. Only the keys present are changed.
export function readSitePatch(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Invalid body" };
  const values = {};
  if (body.theme !== undefined) {
    if (!SITE_THEMES.includes(body.theme)) return { error: "Unknown theme" };
    values.theme = body.theme;
  }
  for (const [key, max] of [["tagline", 140], ["about", 2000]]) {
    if (body[key] === undefined) continue;
    if (body[key] === null || body[key] === "") {
      values[key] = null;
      continue;
    }
    if (typeof body[key] !== "string") return { error: `${key} must be text` };
    const text = body[key].trim();
    if (text.length > max) return { error: `${key} is too long (max ${max} characters)` };
    values[key] = text || null;
  }
  if (body.whatsapp !== undefined) {
    if (body.whatsapp === null || body.whatsapp === "") values.whatsapp = null;
    else {
      const cleaned = String(body.whatsapp).replace(/[\s().-]/g, "");
      if (!/^\+?[0-9]{8,15}$/.test(cleaned)) return { error: "Invalid WhatsApp number" };
      values.whatsapp = cleaned;
    }
  }
  if (body.brand_color !== undefined) {
    if (body.brand_color === null || body.brand_color === "") values.brand_color = null;
    else {
      const hex = normalizeHex(body.brand_color);
      if (!hex) return { error: "Invalid colour" };
      values.brand_color = hex;
    }
  }
  if (body.status !== undefined) {
    if (!["draft", "live"].includes(body.status)) return { error: "Unknown status" };
    values.status = body.status;
  }
  if (Object.keys(values).length === 0) return { error: "Nothing to update" };
  return { values };
}

