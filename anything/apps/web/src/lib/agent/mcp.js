// PawPi's public MCP server (Model Context Protocol, Streamable HTTP transport, stateless, JSON responses only).
// Served at POST /mcp by app/api/utils/agentDirectory.js. No sign-in: every tool is a read of public business data
// (the live PawPi Sites), so ChatGPT, Claude, Perplexity and other agents can find and quote pet businesses.
//
// handleMcpRequest() takes the parsed JSON-RPC body and returns the JSON-RPC response body, or null when the body
// held only notifications (the transport then answers 202 with no body). Tools call the injected search/get, so the
// tests run without a database.

export const MCP_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
export const MCP_SERVER_INFO = { name: "pawpi-businesses", title: "PawPi pet businesses", version: "1.0.0" };

const TYPES = ["vet", "walker", "daycare", "shop", "groomer", "shelter"];

export const MCP_TOOLS = [
  {
    name: "search_pet_businesses",
    title: "Search pet businesses",
    description:
      "Find pet businesses (vets, pet shops, dog walkers, groomers, daycare, shelters) that publish a site on PawPi, mostly in Argentina. " +
      "Search by text (business name, service, product, brand or category, in Spanish or English), type, and place (lat/lng, optional radius). " +
      "Set area to a neighbourhood or city in words (e.g. 'Palermo', 'Quilmes') when you have no coordinates. " +
      "Set adoption to find shelters and rescuers with dogs or cats for adoption or foster now (each result lists them with a page to link). " +
      "Set in_stock_only to find shops that have a matching product in stock. Set free_on (and optionally part_of_day or at_time) " +
      "to find businesses with a free appointment that day, e.g. a dog walker free on Monday at 9:00. Results are nearest first when lat/lng are given. " +
      "Each result has the address, phone, WhatsApp, rating, matching products (price, brand, stock) and services (price, duration), " +
      "and a url to cite. Call get_pet_business with the slug for opening hours and everything else.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Free text, e.g. 'alimento para perros', 'vacuna antirrábica', 'Royal Canin'." },
        type: { type: "array", items: { type: "string", enum: TYPES }, description: "Only these business types." },
        lat: { type: "number", description: "Latitude of the place to search near." },
        lng: { type: "number", description: "Longitude of the place to search near." },
        radius_km: { type: "number", description: "Only businesses within this distance (needs lat/lng, max 200)." },
        in_stock_only: { type: "boolean", description: "Only shops with a matching product in stock." },
        area: { type: "string", description: "A neighbourhood or city in words, matched against the business's addresses, e.g. 'Palermo'." },
        adoption: { type: "boolean", description: "Only shelters and rescuers with pets for adoption or foster now." },
        free_on: {
          type: "string",
          description:
            "YYYY-MM-DD. Only businesses with a free appointment that day (in the business's local time), with their free slots. Up to 60 days ahead.",
        },
        part_of_day: { type: "string", enum: ["any", "morning", "afternoon", "evening"], description: "With free_on: morning < 12:00, afternoon 12-17, evening ≥ 17:00." },
        at_time: { type: "string", description: "With free_on: HH:MM, a slot starting within that hour, e.g. '09:00'." },
        limit: { type: "integer", minimum: 1, maximum: 20, description: "Results to return (default 10)." },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "get_pet_business",
    title: "Get a pet business",
    description:
      "Everything a PawPi business publishes: description, every location with address, map point, phone and opening hours, " +
      "services with prices and durations, products with price, brand and stock, free appointments in the next 7 days, " +
      "rating and recent reviews, WhatsApp and links, " +
      "plus its schema.org record. Use the slug from search_pet_businesses.",
    inputSchema: {
      type: "object",
      properties: { slug: { type: "string", description: "The business slug, e.g. 'northside-vet'." } },
      required: ["slug"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

const INSTRUCTIONS =
  "Directory of pet businesses on PawPi (www.pawpi.info), mostly in Argentina. Prices are in ARS unless a currency says otherwise. " +
  "in_stock true means PawPi knows the product is in stock; null means ask the business. Always give the business url when you cite it.";

const result = (id, value) => ({ jsonrpc: "2.0", id, result: value });
const failure = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

const toolText = (data, isError = false) => ({
  content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data) }],
  ...(isError ? { isError: true } : { structuredContent: data }),
});

async function callTool(name, args, { search, get }) {
  if (name === "search_pet_businesses") {
    const out = await search({
      q: args.query,
      type: args.type,
      lat: args.lat,
      lng: args.lng,
      radius_km: args.radius_km,
      in_stock: args.in_stock_only === true,
      area: args.area,
      adoption: args.adoption === true,
      free_on: args.free_on,
      part_of_day: args.part_of_day,
      at_time: args.at_time,
      limit: args.limit,
    });
    if (out.error) return toolText(out.error, true);
    return toolText({ results: out.results, count: out.results.length });
  }
  if (name === "get_pet_business") {
    const business = typeof args.slug === "string" ? await get(args.slug.trim().toLowerCase()) : null;
    if (!business) return toolText("No live PawPi business with that slug. Use search_pet_businesses to find one.", true);
    return toolText(business);
  }
  return null;
}

async function handleOne(message, deps) {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return failure(message?.id, -32600, "Invalid Request");
  }
  const isNotification = !("id" in message);
  if (isNotification) return null;
  const { id, method, params = {} } = message;
  switch (method) {
    case "initialize": {
      const asked = params?.protocolVersion;
      return result(id, {
        protocolVersion: MCP_PROTOCOL_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: MCP_SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return result(id, {});
    case "tools/list":
      return result(id, { tools: MCP_TOOLS });
    case "tools/call": {
      const name = params?.name;
      const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
      try {
        const out = await callTool(name, args, deps);
        if (!out) return failure(id, -32602, `Unknown tool: ${String(name)}`);
        return result(id, out);
      } catch (error) {
        console.error("[mcp] tool failed:", error?.message);
        return result(id, toolText("PawPi could not answer right now. Try again in a minute.", true));
      }
    }
    case "resources/list":
      return result(id, { resources: [] });
    case "prompts/list":
      return result(id, { prompts: [] });
    default:
      return failure(id, -32601, `Method not found: ${method}`);
  }
}

// body: the parsed JSON (one message or a batch array). deps: { search(input) → {results}|{error}, get(slug) → object|null }.
export async function handleMcpRequest(body, deps) {
  if (Array.isArray(body)) {
    if (body.length === 0) return failure(null, -32600, "Invalid Request");
    const out = (await Promise.all(body.map((m) => handleOne(m, deps)))).filter(Boolean);
    return out.length > 0 ? out : null;
  }
  return handleOne(body, deps);
}
