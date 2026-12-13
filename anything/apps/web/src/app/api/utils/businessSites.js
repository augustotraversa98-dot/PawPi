// PawPi Sites: serve each business's website, server-rendered, at /sitio/<slug>.
//
//   GET /sitio/<slug>            the site as HTML (Spanish; ?lang=en for English). Accept: text/markdown → markdown.
//   GET /sitio/<slug>/index.md   the same content as markdown, for AI agents
//   GET /sitio/<slug>/llms.txt   an llms.txt map of the site
//   GET /sitio/<slug>/data.json  the same facts as JSON (lib/sites/agentData.js), for agents and the public directory
//
// Only a PUBLISHED provider with a LIVE site (provider_sites, 0173) answers; anything else falls through to the next
// handler (the app's own 404). The read runs with no identity in scope, so RLS shows nothing private. Only GET/HEAD on
// these exact paths are looked at. Registered in __create/index.ts next to agentDiscovery(). Later phases route a
// subdomain or a business's own domain to the same renderer.
import { SITE_URL, appStoreUrl } from "@/lib/brand/tokens";
import { loadPublicSite } from "@/lib/sites/load";
import { renderSiteHtml, renderSiteLlmsTxt, renderSiteMarkdown } from "@/lib/sites/render";
import { siteToAgentJson } from "@/lib/sites/agentData";
import { loadOpenSlots } from "@/lib/sites/openSlots";
import { trackSiteRequest } from "@/lib/telemetry/siteTraffic";

const SITE_PATH = /^\/sitio\/([a-z0-9][a-z0-9-]{0,79})(\/index\.md|\/llms\.txt|\/data\.json|\/adoptar\/([1-9][0-9]{0,9}))?\/?$/;

function prefersMarkdown(accept) {
  return typeof accept === "string" && /text\/markdown/i.test(accept) && !/text\/html/i.test(accept);
}

export function matchSitePath(path) {
  const match = SITE_PATH.exec(path);
  if (!match) return null;
  if (match[3]) return { slug: match[1], kind: "pet", petId: Number(match[3]) };
  return { slug: match[1], kind:
      match[2] === "/index.md" ? "markdown" : match[2] === "/llms.txt" ? "llms" : match[2] === "/data.json" ? "json" : "html",
  };
}

export function businessSites({ load = loadPublicSite, slots = loadOpenSlots, origin = SITE_URL, track = trackSiteRequest } = {}) {
  return async (c, next) => {
    const method = c.req.method;
    if (method !== "GET" && method !== "HEAD") return next();
    const route = matchSitePath(c.req.path);
    if (!route) return next();

    let model;
    try {
      model = await load(route.slug);
    } catch (error) {
      console.error("[businessSites] load failed:", error?.message);
      return next();
    }
    if (!model) return next();

    const url = `${origin}/sitio/${route.slug}`;
    const params = new URL(c.req.url).searchParams;
    const lang = params.get("lang") === "en" ? "en" : "es";
    // Short shared cache: edits show within a minute, and a burst of visits does not hit the database each time.
    const cache = { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" };
    // Server-side analytics (lib/telemetry/siteTraffic.js): people's visits and AI agent fetches. Never blocks the page.
    const count = (format) => track(c.req.raw, { format, slug: route.slug, providerId: model.provider?.id ?? null });

    // Free appointments of the next 7 days (the data record and the page's "Your visit" card); a failure leaves them
    // out (null) rather than failing the page.
    const loadSlots = async () => {
      try {
        return (await slots([{ id: model.provider.id, time_zone: model.provider.time_zone }])).get(Number(model.provider.id)) ?? null;
      } catch (error) {
        console.error("[businessSites] open slots failed:", error?.message);
        return null;
      }
    };

    if (route.kind === "json") {
      const openSlots = await loadSlots();
      count("json");
      return c.body(JSON.stringify(siteToAgentJson(model, url, { openSlots })), 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        ...cache,
      });
    }
    if (route.kind === "llms") {
      count("llms");
      return c.body(renderSiteLlmsTxt(model, url), 200, { "Content-Type": "text/plain; charset=utf-8", ...cache });
    }
    if (route.kind === "pet") {
      const html = renderSiteHtml(model, { lang, url, bookUrl: appStoreUrl(lang), petId: route.petId });
      if (!html) return next();
      count("pet");
      return c.body(html, 200, { "Content-Type": "text/html; charset=utf-8", ...cache });
    }
    if (route.kind === "markdown" || prefersMarkdown(c.req.header("accept"))) {
      const markdown = renderSiteMarkdown(model, { lang, url });
      count("markdown");
      return c.body(markdown, 200, {
        "Content-Type": "text/markdown; charset=utf-8",
        "x-markdown-tokens": String(Math.ceil(markdown.length / 4)),
        Vary: "Accept",
        ...cache,
      });
    }
    // Shop search (?q=) and adoption filter (?f=) are applied on the server: the page ships no client script.
    const html = renderSiteHtml(model, {
      lang,
      url,
      bookUrl: appStoreUrl(lang),
      openSlots: await loadSlots(),
      query: (params.get("q") ?? "").slice(0, 60),
      petFilter: params.get("f") ?? "all",
      category: params.get("c") ?? null,
    });
    count("html");
    return c.body(html, 200, {
      "Content-Type": "text/html; charset=utf-8",
      Vary: "Accept",
      Link: `<${url}/index.md>; rel="alternate"; type="text/markdown", <${url}/data.json>; rel="alternate"; type="application/json", <${url}/llms.txt>; rel="describedby"; type="text/plain"`,
      ...cache,
    });
  };
}
