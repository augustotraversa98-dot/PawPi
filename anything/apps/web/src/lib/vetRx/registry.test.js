import { describe, it, expect } from "vitest";
import {
  registryMode,
  getRegistryClient,
  createMockSigtrazavetClient,
  createLiveSigtrazavetClient,
  RegistryNotAvailableError,
} from "./registry";

describe("SIGTRAZAVET_MODE flag", () => {
  it("off unless set; unknown values are off", () => {
    expect(registryMode({})).toBe("off");
    expect(registryMode({ SIGTRAZAVET_MODE: "yes" })).toBe("off");
    expect(getRegistryClient({})).toBeNull();
  });
  it("mock is refused in production unless explicitly allowed", () => {
    expect(registryMode({ SIGTRAZAVET_MODE: "mock", NODE_ENV: "production" })).toBe("off");
    expect(registryMode({ SIGTRAZAVET_MODE: "mock", NODE_ENV: "production", SIGTRAZAVET_ALLOW_MOCK_IN_PROD: "1" })).toBe("mock");
    expect(registryMode({ SIGTRAZAVET_MODE: " Mock " })).toBe("mock");
  });
  it("live returns the client that is not implemented yet", async () => {
    const c = getRegistryClient({ SIGTRAZAVET_MODE: "live" });
    expect(c.mode).toBe("live");
    await expect(c.submit({}, { idempotencyKey: "k" })).rejects.toBeInstanceOf(RegistryNotAvailableError);
    await expect(createLiveSigtrazavetClient().cancel("x")).rejects.toMatchObject({ code: "registry_not_implemented" });
  });
});

describe("mock client", () => {
  const payload = {
    type: "companion",
    prescriber: { cuit: "20123456786" },
    owner: { docNumber: "30123456" },
    items: [{ name: "Amoxicilina", gtin: "7790001000019" }],
  };
  it("accepts with a stable MOCK- code and is idempotent on the key", async () => {
    const c = createMockSigtrazavetClient();
    const a = await c.submit(payload, { idempotencyKey: "uid-1" });
    const b = await c.submit(payload, { idempotencyKey: "uid-1" });
    expect(a.status).toBe("accepted");
    expect(a.externalId).toMatch(/^MOCK-[0-9A-Z]+$/);
    expect(b.externalId).toBe(a.externalId);
    const other = await createMockSigtrazavetClient().submit(payload, { idempotencyKey: "uid-1" });
    expect(other.externalId).toBe(a.externalId);
  });
  it("rejects a payload without a product identifier or owner ID", async () => {
    const c = createMockSigtrazavetClient();
    const r = await c.submit({ ...payload, owner: {}, items: [{ name: "X" }] }, { idempotencyKey: "uid-2" });
    expect(r.status).toBe("rejected");
    expect(r.errorMessage).toContain("owner.docNumber");
  });
  it("cancels", async () => {
    const c = createMockSigtrazavetClient();
    const { externalId } = await c.submit(payload, { idempotencyKey: "uid-3" });
    expect((await c.cancel(externalId)).status).toBe("cancelled");
    expect((await c.getStatus(externalId)).status).toBe("cancelled");
  });
});
