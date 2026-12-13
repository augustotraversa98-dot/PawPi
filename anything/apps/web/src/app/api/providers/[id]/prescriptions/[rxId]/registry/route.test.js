import { it, expect, vi, beforeEach, afterEach } from "vitest";

// POST/GET /api/providers/[id]/prescriptions/[rxId]/registry — the SIGTRAZAVET hand-off (0209).

import { POST, GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => {
  const fn = vi.fn();
  fn.json = (v) => ({ __json: v });
  return { default: fn };
});
vi.mock("@/app/api/utils/providerAuth", () => {
  class ProviderAuthError extends Error {
    constructor(m) { super(m); this.status = 403; }
  }
  return {
    requireProviderCapability: vi.fn(),
    requireProviderRole: vi.fn(),
    ALL_PROVIDER_ROLES: ["owner"],
    ProviderAuthError,
  };
});

const PARAMS = { params: { id: "10", rxId: "1" } };
const RX = {
  id: 1, provider_id: 10, owner_user_id: 3, pet_id: 5, status: "active",
  rx_uid: "11111111-1111-4111-8111-111111111111", rve_type: "companion", issued_at: "2026-12-13T12:00:00Z",
  prescriber_license_number: "MP 1234", prescriber_license_jurisdiction: "Buenos Aires", prescriber_cuit: "20123456786",
  owner_doc_type: "dni", owner_doc_number: "30123456", drug_name: "Amoxicilina",
  product_presentation: "Comprimidos x 10", quantity: "1", dose: "1", frequency: "c/12 h", duration: "7 d",
  route: "oral", product_gtin: "7790001000019",
};
const PET = [{ name: "Luna", species: "dog" }];
const req = (body) =>
  new Request("http://localhost/api/providers/10/prescriptions/1/registry", {
    method: "POST", body: JSON.stringify(body ?? { action: "submit" }),
  });
const text = () => sql.mock.calls.map((c) => c[0].join(" ")).join(" | ");

beforeEach(() => {
  sql.mockReset();
  sql.json = (v) => ({ __json: v });
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.mockResolvedValue({ user: { id: 42 } });
});
afterEach(() => vi.unstubAllEnvs());

it("flag off → 409 registry_off, nothing written", async () => {
  sql.mockResolvedValueOnce([{ id: 7 }]);
  const res = await POST(req(), PARAMS);
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe("registry_off");
  expect(text()).not.toContain("prescription_registry_submissions");
});

it("mock mode: submits, stores the MOCK- code", async () => {
  vi.stubEnv("SIGTRAZAVET_MODE", "mock");
  sql
    .mockResolvedValueOnce([{ id: 7 }]) // resolveUserId
    .mockResolvedValueOnce([RX]) // prescription
    .mockResolvedValueOnce(PET) // pet
    .mockResolvedValueOnce([{ name: "Vet Sur" }]) // provider
    .mockResolvedValueOnce([]) // no submission yet
    .mockResolvedValueOnce([{ id: 99 }]) // insert
    .mockImplementationOnce((strings, ...values) => [{ id: 99, status: values[0], external_id: values[1] }]); // record
  const res = await POST(req(), PARAMS);
  expect(res.status).toBe(200);
  const { submission } = await res.json();
  expect(submission.status).toBe("accepted");
  expect(submission.external_id).toMatch(/^MOCK-/);
  expect(text()).toContain("INSERT INTO prescription_registry_submissions");
});

it("missing fields → 422 with the list, nothing inserted", async () => {
  vi.stubEnv("SIGTRAZAVET_MODE", "mock");
  sql
    .mockResolvedValueOnce([{ id: 7 }])
    .mockResolvedValueOnce([{ ...RX, owner_doc_number: null }])
    .mockResolvedValueOnce(PET)
    .mockResolvedValueOnce([{ name: "Vet Sur" }])
    .mockResolvedValueOnce([]);
  const res = await POST(req(), PARAMS);
  expect(res.status).toBe(422);
  expect((await res.json()).missing).toEqual(["owner_doc_number"]);
  expect(text()).not.toContain("INSERT INTO prescription_registry_submissions");
});

it("already accepted → returns it, no second send", async () => {
  vi.stubEnv("SIGTRAZAVET_MODE", "mock");
  sql
    .mockResolvedValueOnce([{ id: 7 }])
    .mockResolvedValueOnce([RX])
    .mockResolvedValueOnce(PET)
    .mockResolvedValueOnce([{ name: "Vet Sur" }])
    .mockResolvedValueOnce([{ id: 99, status: "accepted", external_id: "MOCK-1" }]);
  const res = await POST(req(), PARAMS);
  expect((await res.json()).alreadySent).toBe(true);
  expect(text()).not.toContain("INSERT INTO");
});

it("live mode → 501 registry_not_implemented, the attempt is logged as error", async () => {
  vi.stubEnv("SIGTRAZAVET_MODE", "live");
  sql
    .mockResolvedValueOnce([{ id: 7 }])
    .mockResolvedValueOnce([RX])
    .mockResolvedValueOnce(PET)
    .mockResolvedValueOnce([{ name: "Vet Sur" }])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: 99 }])
    .mockResolvedValueOnce([{ id: 99, status: "error" }]);
  const res = await POST(req(), PARAMS);
  expect(res.status).toBe(501);
  expect((await res.json()).code).toBe("registry_not_implemented");
});

it("GET reports mode and what is missing", async () => {
  sql
    .mockResolvedValueOnce([{ id: 7 }])
    .mockResolvedValueOnce([{ ...RX, route: null }])
    .mockResolvedValueOnce(PET)
    .mockResolvedValueOnce([{ name: "Vet Sur" }]);
  const res = await GET(new Request("http://localhost/x"), PARAMS);
  expect(await res.json()).toEqual({ mode: "off", submission: null, missing: ["route"] });
});
