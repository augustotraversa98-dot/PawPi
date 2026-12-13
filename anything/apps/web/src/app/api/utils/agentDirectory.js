// PawPi's public, read-only business directory for AI agents (ChatGPT, Claude, Perplexity and the like):
//
//   GET  /sitios.json     search the live business sites (lib/sites/search.js), JSON
//   GET  /openapi.json    the OpenAPI 3.1 description (lib/agent/openapi.js)
//   POST /mcp             the same search + one business's record as MCP tools (lib/agent/mcp.js)
//
// One business's full record is /sitio/<slug>/data.json, served by businessSites.js next to its HTML.
// Not under /api/ on purpose: robots.txt keeps crawlers out of /api/, and these are meant to be found.
// Only these exact paths are looked at; everything else goes to the next handler. CORS is open (public data, no
// cookies read). Registered in __create/index.ts next to businessSites().
import { SITE_URL } from "@/lib/brand/tokens";
import { OPENAPI } from "@/lib/agent/openapi";
import { handleMcpRequest } from "@/lib/agent/mcp";
import { loadPublicSite, SITE_SLUG_RE } from "@/lib/sites/load";
import { parseSearchParams, searchLiveSites } from "@/lib/sites/search";
import { loadOpenSlots } from "@/lib/sites/openSlots";
import { searchResultToAgentJson, siteToAgentJson } from "@/lib/sites/agentData";
import { slugsIn, trackSiteRequest } from "@/lib/telemetry/siteTraffic";

export const DIRECTORY_PATH = "/sitios.json";
export const OPENAPI_PATH = "/openapi.json";
export const MCP_PATH = "/mcp";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};
const MAX_MCP_BODY = 64 * 1024;

const json = (c, body, status = 200, headers = {}) =>
  c.body(JSON.stringify(body), status, { "Content-Type": "application/json; charset=utf-8", ...CORS, ...headers });

export function makeDirectory({ search = searchLiveSites, load = loadPublicSite, slots = loadOpenSlots, origin = SITE_URL } = {}) {
  return {
    async search(input) {
      const { params, error } = parseSearchParams(input);
      if (error) return { error };
      let rows = await search(params);
      if (params.freeOn) {
        // Keep only businesses with a free appointment that day (in the business's own zone), up to the limit.
        const open = await slots(rows, { dates: [params.freeOn], part: params.part, atMinute: params.atMinute });
        rows = rows
          .map((row) => ({ ...row, free: open.get(Number(row.id)) }))
          .filter((row) => row.free?.slots.length > 0)
          .slice(0, params.limit);
      }
      return { results: rows.map((row) => searchResultToAgentJson(row, origin)) };
    },
    async get(slug) {
      if (!SITE_SLUG_RE.test(slug)) return null;
      const model = await load(slug);
      if (!model) return null;
      const open = await slots([{ id: model.provider.id, time_zone: model.provider.time_zone }]);
      return siteToAgentJson(model, `${origin}/sitio/${slug}`, { openSlots: open.get(Number(model.provider.id)) ?? null });
    },
  };
}

export function agentDirectory(deps = {}) {
  const directory = makeDirectory(deps);
  const track = deps.track ?? trackSiteRequest;
  return async (c, next) => {
    const path = c.req.path;
    const method = c.req.method;
    if (path !== DIRECTORY_PATH && path !== OPENAPI_PATH && path !== MCP_PATH) return next();

    if (method === "OPTIONS") return c.body(null, 204, { ...CORS, "Access-Control-Max-Age": "86400" });

    if (path === OPENAPI_PATH) {
      if (method !== "GET" && method !== "HEAD") return next();
      track(c.req.raw, { format: "openapi" });
      return json(c, OPENAPI, 200, { "Cache-Control": "public, max-age=3600" });
    }

    if (path === DIRECTORY_PATH) {
      if (method !== "GET" && method !== "HEAD") return next();
      const query = Object.fromEntries(new URL(c.req.url).searchParams);
      let out;
      try {
        out = await directory.search(query);
      } catch (error) {
        console.error("[agentDirectory] search failed:", error?.message);
        return json(c, { error: "Service unavailable" }, 503, { "Retry-After": "60" });
      }
      if (out.error) return json(c, { error: out.error }, 400);
      track(c.req.raw, { format: "directory", resultSlugs: slugsIn(out) });
      return json(c, { count: out.results.length, results: out.results }, 200, {
        "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
      });
    }

    // /mcp — Streamable HTTP, stateless: POST only, JSON responses, no server-sent stream.
    if (method !== "POST") {
      return json(c, { jsonrpc: "2.0", id: null, error: { code: -32000, message: "Use POST" } }, 405, { Allow: "POST, OPTIONS" });
    }
    const text = await c.req.text();
    if (text.length > MAX_MCP_BODY) {
      return json(c, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, 413);
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json(c, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
    }
    const response = await handleMcpRequest(body, directory);
    // Analytics: which MCP methods and tools agents use (lib/telemetry/siteTraffic.js). Arguments are never sent.
    const call = Array.isArray(body) ? body[0] : body;
    track(c.req.raw, {
      format: "mcp",
      mcpMethod: typeof call?.method === "string" ? call.method : null,
      mcpTool: call?.method === "tools/call" && typeof call?.params?.name === "string" ? call.params.name : null,
      resultSlugs: call?.method === "tools/call" ? slugsIn((Array.isArray(response) ? response[0] : response)?.result?.structuredContent) : null,
    });
    if (response === null) return c.body(null, 202, CORS);
    return json(c, response);
  };
}
