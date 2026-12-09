// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { handleMcpRequest, MCP_TOOLS } from "./mcp.js";

const deps = (over = {}) => ({
  search: vi.fn().mockResolvedValue({ results: [{ slug: "northside-vet", name: "Northside" }] }),
  get: vi.fn().mockResolvedValue({ slug: "northside-vet", name: "Northside" }),
  ...over,
});
const call = (method, params, id = 1) => ({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });

describe("MCP server", () => {
  it("initializes with the client's protocol version when supported, else the latest", async () => {
    const a = await handleMcpRequest(call("initialize", { protocolVersion: "2025-03-26", capabilities: {} }), deps());
    expect(a.result.protocolVersion).toBe("2025-03-26");
    expect(a.result.capabilities).toEqual({ tools: { listChanged: false } });
    expect(a.result.serverInfo.name).toBe("pawpi-businesses");
    const b = await handleMcpRequest(call("initialize", { protocolVersion: "1999-01-01" }), deps());
    expect(b.result.protocolVersion).toBe("2025-06-18");
  });

  it("answers notifications with nothing", async () => {
    expect(await handleMcpRequest({ jsonrpc: "2.0", method: "notifications/initialized" }, deps())).toBeNull();
  });

  it("lists two read-only tools", async () => {
    const res = await handleMcpRequest(call("tools/list"), deps());
    expect(res.result.tools.map((t) => t.name)).toEqual(["search_pet_businesses", "get_pet_business"]);
    for (const tool of MCP_TOOLS) expect(tool.annotations.readOnlyHint).toBe(true);
  });

  it("maps search arguments and returns text + structured content", async () => {
    const d = deps();
    const res = await handleMcpRequest(
      call("tools/call", { name: "search_pet_businesses", arguments: { query: "alimento", in_stock_only: true, lat: -34.6, lng: -58.4 } }),
      d,
    );
    expect(d.search).toHaveBeenCalledWith({ q: "alimento", type: undefined, lat: -34.6, lng: -58.4, radius_km: undefined, in_stock: true, limit: undefined });
    expect(res.result.structuredContent).toEqual({ results: [{ slug: "northside-vet", name: "Northside" }], count: 1 });
    expect(JSON.parse(res.result.content[0].text)).toEqual(res.result.structuredContent);
  });

  it("reports bad input and unknown slugs as tool errors", async () => {
    const bad = await handleMcpRequest(
      call("tools/call", { name: "search_pet_businesses", arguments: { type: ["zoo"] } }),
      deps({ search: vi.fn().mockResolvedValue({ error: "type must be one of: vet" }) }),
    );
    expect(bad.result.isError).toBe(true);
    const missing = await handleMcpRequest(
      call("tools/call", { name: "get_pet_business", arguments: { slug: "nope" } }),
      deps({ get: vi.fn().mockResolvedValue(null) }),
    );
    expect(missing.result.isError).toBe(true);
  });

  it("turns a failing lookup into a tool error, not a crash", async () => {
    const res = await handleMcpRequest(
      call("tools/call", { name: "get_pet_business", arguments: { slug: "x" } }),
      deps({ get: vi.fn().mockRejectedValue(new Error("db down")) }),
    );
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0].text).not.toContain("db down");
  });

  it("rejects unknown tools, unknown methods and malformed messages", async () => {
    expect((await handleMcpRequest(call("tools/call", { name: "delete_all" }), deps())).error.code).toBe(-32602);
    expect((await handleMcpRequest(call("sampling/createMessage"), deps())).error.code).toBe(-32601);
    expect((await handleMcpRequest({ id: 1, method: "ping" }, deps())).error.code).toBe(-32600);
  });

  it("handles a batch", async () => {
    const res = await handleMcpRequest([call("ping", null, 1), { jsonrpc: "2.0", method: "notifications/initialized" }, call("tools/list", null, 2)], deps());
    expect(res.map((r) => r.id)).toEqual([1, 2]);
  });
});
