import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { requireProviderRole, ProviderAuthError } from "@/app/api/utils/providerAuth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { draftHasContent, proposeBusinessDraft } from "@/app/api/utils/enrichment/businessDraft";
import { fetchPublicPage, findInfoLinks, pageToText, PublicFetchError } from "@/app/api/utils/enrichment/publicFetch";
import { extractBrandColor } from "@/lib/sites/brand";

// POST /api/providers/[id]/enrich/onboarding — "Set up my business for me": a PROPOSED profile from
//   { source: "website", url }              the business's own public website (home page + up to 2 same-site pages
//                                           that look like prices / services / hours / contact), or
//   { source: "speech" | "text", text }     what the owner said (already transcribed by .../enrich/transcribe) or typed.
//   → { draft: { name, description, phone, email, address, instagram_url, facebook_url, currency, hours[], services[],
//       products[], tagline, brand_color, site_theme }, found: boolean, degraded: boolean, pages?: string[], applied: false }
//   tagline / brand_color / site_theme draft the business's own PawPi Site (/sitio/<slug>). For a website, brand_color is
//   read from the site's own HTML (theme-color, then its most used non-neutral colour), with no extra model call.
//
// CONFIRM-FIRST: this route WRITES NOTHING. The business reviews every row and applies it through the existing
// owner-identity routes (profile PATCH, locations, availability, services, shop products), so RLS + validation apply.
//
// Safety:
//   • owner|admin of THIS business only (the same gate as the routes the draft is applied through).
//   • Website fetches go through publicFetch: public internet addresses only (checked at connect time, so no DNS
//     rebinding), http/https on 80/443, redirects re-checked, 12 s and 1.5 MB caps, HTML/text only.
//   • Page text and speech are DATA to the model (see businessDraft): an injected instruction can only produce wrong words
//     in a draft the owner reads before saving.
//   • Rate limited per account (10 / 10 min, 40 / day) plus one shared daily bucket, all checked BEFORE any fetch or model
//     call. Neither the text, the page, nor the draft is logged or stored.
//   • Dormant: no ANTHROPIC_API_KEY → 503 "not set up yet".
// Errors: 400 bad body · 401 · 403 · 404 · 422 { code: "website_unreachable" | "website_blocked" } · 429 · 503.

const MAX_TEXT_CHARS = 20000;
const MAX_URL_CHARS = 2048;
const EXTRA_PAGES = 2;
const SOURCES = new Set(["website", "speech", "text"]);

const refuse = (status, code, error) => Response.json({ error, code }, { status });

// Sign-in, role, key and rate limits — in one short request transaction that ends BEFORE the slow fetch + model call.
const prepare = withRequestContext(async (request, { params }) => {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const userId = await resolveUserId(session.user.id);
  if (userId === null) return Response.json({ error: "User profile not found" }, { status: 404 });
  try {
    await requireProviderRole(params.id, userId);
  } catch (e) {
    if (e instanceof ProviderAuthError || e?.status === 403 || e?.status === 404) {
      return Response.json({ error: e.message }, { status: e.status ?? 403 });
    }
    throw e;
  }
  if (!anthropicConfig()) return refuse(503, "not_configured", "Business import isn't set up yet");
  const limited =
    (await enforceRateLimit("business_import", request, { userId })) ||
    (await enforceRateLimit("business_import_daily", request, { userId })) ||
    (await enforceRateLimit("business_import_all_daily", request, { subject: "business-import:all" }));
  if (limited) return limited;
  return { userId };
});

// The home page plus a couple of same-site pages that look like they carry prices / hours, as one block of text.
async function readWebsite(url, fetchPage) {
  const home = await fetchPage(url);
  const parts = [`[page] ${home.url}`, pageToText(home.html, { maxChars: 30000 }).text];
  const pages = [home.url];
  for (const link of findInfoLinks(home.html, home.url, { max: EXTRA_PAGES })) {
    try {
      const page = await fetchPage(link);
      parts.push(`[page] ${page.url}`, pageToText(page.html, { maxChars: 15000 }).text);
      pages.push(page.url);
    } catch {
      // a sub-page that fails is just skipped
    }
  }
  return { text: parts.join("\n\n"), pages, finalUrl: home.url, brandColor: extractBrandColor(home.html) };
}

async function POST(request, ctx) {
  const started = Date.now();
  const log = (outcome, facts = {}) =>
    console.log(`[business-import] ${JSON.stringify({ outcome, ...facts, ms: Date.now() - started })}`);
  try {
    const body = await request.json().catch(() => null);
    const source = body?.source;
    const locale = body?.locale === "en" ? "en" : "es";
    if (!SOURCES.has(source)) return refuse(400, "bad_source", "source must be website, speech or text");
    if (source === "website") {
      if (typeof body.url !== "string" || !body.url.trim() || body.url.length > MAX_URL_CHARS) {
        return refuse(400, "url_required", "A website address is required");
      }
    } else if (typeof body.text !== "string" || !body.text.trim() || body.text.length > MAX_TEXT_CHARS) {
      return refuse(400, "text_required", "Tell us about your business first");
    }

    const prepared = await prepare(request, ctx);
    if (prepared instanceof Response) {
      log(`refused_${prepared.status}`, { source });
      return prepared;
    }

    let input;
    let pages;
    let siteColour = null;
    if (source === "website") {
      try {
        const site = await readWebsite(body.url, fetchPublicPage);
        input = { text: site.text, kind: "website", url: site.finalUrl, locale };
        pages = site.pages;
        siteColour = site.brandColor;
      } catch (e) {
        const code = e instanceof PublicFetchError ? e.code : "fetch_failed";
        const blocked = ["ip_literal", "private_address", "host", "port", "protocol", "credentials", "invalid_url"].includes(code);
        log("website_failed", { source, code });
        return refuse(
          422,
          blocked ? "website_blocked" : "website_unreachable",
          blocked ? "That address can't be read. Use your public website address." : "We couldn't open that website.",
        );
      }
    } else {
      input = { text: body.text, kind: source, locale };
    }

    const { draft: proposed, degraded, reason } = await proposeBusinessDraft(input);
    // The colour the website itself uses wins over a colour the model read in the text.
    const draft = siteColour ? { ...proposed, brand_color: siteColour } : proposed;
    const found = draftHasContent(draft);
    log(degraded ? `degraded_${reason}` : found ? "ok" : "empty", {
      source,
      services: draft.services.length,
      products: draft.products.length,
      hours: draft.hours.length,
    });
    return Response.json({ draft, found, degraded, ...(pages ? { pages } : {}), applied: false });
  } catch (e) {
    console.error(`[business-import] failed (${e?.name || "Error"})`);
    return Response.json({ error: "Failed to read your business details" }, { status: 500 });
  }
}

export { POST };
