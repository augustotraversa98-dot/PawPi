// PawPi Sites directory pages (lib/sites/hubs.js): GET/HEAD /sitios, /sitios/<tipo>, and the same with ".md" for
// agents and LLM crawlers. Spanish by default, ?lang=en for English. /sitios.json (agentDirectory.js) is a different
// exact path and never reaches the hub branch. Unknown segments go to the next handler (404). A database error answers
// 503 so crawlers retry instead of indexing an empty page. Each 200 is tracked server-side with the slugs shown.
// Registered in __create/index.ts next to agentDirectory().
import { SITE_URL } from "@/lib/brand/tokens";
import { HUB_TYPES, hubSites, listHubSites, renderHubHtml, renderHubMarkdown } from "@/lib/sites/hubs";
import { trackSiteRequest } from "@/lib/telemetry/siteTraffic";

const HUB_PATH = /^\/sitios(?:\/([a-z-]+))?(\.md)?\/?$/;

export function hubPaths() {
  return ["/sitios", ...Object.keys(HUB_TYPES).map((seg) => `/sitios/${seg}`)];
}

export function siteHubs({ list = listHubSites, origin = SITE_URL, track = trackSiteRequest } = {}) {
  return async (c, next) => {
    const method = c.req.method;
    if (method !== "GET" && method !== "HEAD") return next();
    const m = HUB_PATH.exec(c.req.path);
    if (!m) return next();
    const segment = m[1] ?? null;
    if (segment && !Object.hasOwn(HUB_TYPES, segment)) return next();
    const markdown = Boolean(m[2]);
    const lang = c.req.query("lang") === "en" ? "en" : "es";
    let sites;
    try {
      sites = await list();
    } catch (error) {
      console.error("[siteHubs] list failed:", error?.message);
      return c.text("Service unavailable", 503, { "Retry-After": "300" });
    }
    track(c.req.raw, { format: markdown ? "hub_md" : "hub", resultSlugs: hubSites(sites, segment).map((s) => s.slug) });
    const headers = { "Cache-Control": "public, max-age=600", "Content-Language": lang === "en" ? "en" : "es-AR" };
    if (markdown) {
      return c.body(renderHubMarkdown(sites, { segment, lang, origin }), 200, { ...headers, "Content-Type": "text/markdown; charset=utf-8" });
    }
    return c.body(renderHubHtml(sites, { segment, lang, origin }), 200, { ...headers, "Content-Type": "text/html; charset=utf-8" });
  };
}
