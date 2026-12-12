import { describe, it, expect, vi, beforeEach } from "vitest";

// Vet Voice visit summaries (0202). Proves: only staff of a VET business; a booked patient's pet and owner come from
// THIS business's booking (never the body); Claude is asked only after the rate limit and its failure still saves the
// draft; a walk-in can be emailed with the PawPi invitation, a PawPi owner's address never reaches the business; only a
// linked visit can be put on a pet's record; the live token is a long session; the owner reads shared summaries only.

import { GET as LIST, POST as CREATE } from "./route";
import { POST as STREAM } from "./stream/route";
import { POST as SHARE } from "./[summaryId]/share/route";
import { POST as EMAIL } from "./[summaryId]/email/route";
import { PATCH } from "./[summaryId]/route";
import { GET as OWNER_GET } from "../../../vet-record/visit-summaries/route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { requireProviderRole, requireProviderCapability } from "@/app/api/utils/providerAuth";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { sendEmail } from "@/app/api/utils/email";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { mintStreamingToken, streamingConfig } from "@/app/api/utils/smartEntry/streaming";
import { summarizeVisit } from "@/app/api/utils/visitSummaries";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn(async () => 7) }));
vi.mock("@/app/api/utils/providerAuth", () => {
  class ProviderAuthError extends Error {
    constructor(m) {
      super(m);
      this.name = "ProviderAuthError";
      this.status = 403;
    }
  }
  return {
    requireProviderRole: vi.fn(),
    requireProviderCapability: vi.fn(),
    ProviderAuthError,
    ALL_PROVIDER_ROLES: ["owner", "admin", "staff", "vet"],
  };
});
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/app/api/utils/enrichment/config", () => ({ anthropicConfig: vi.fn() }));
vi.mock("@/app/api/utils/email", () => ({ sendEmail: vi.fn(), redactEmail: (e) => `${String(e)[0]}***` }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn() }));
vi.mock("@/app/api/utils/smartEntry/streaming", async (orig) => {
  const real = await orig();
  return { ...real, streamingConfig: vi.fn(), mintStreamingToken: vi.fn() };
});
vi.mock("@/app/api/utils/visitSummaries", async (orig) => {
  const real = await orig();
  return { ...real, summarizeVisit: vi.fn() };
});

const P = { params: { id: "100" } };
const PS = { params: { id: "100", summaryId: "5" } };
const req = (body, method = "POST") =>
  new Request("http://localhost/x", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const SUMMARY = { reason: "Tos", findings: "", diagnosis: "", treatment: "Jarabe", next_steps: "" };
let db;
const row = (over = {}) => ({
  id: 5,
  provider_id: 100,
  visit_date: "2026-12-12",
  pet_id: null,
  owner_user_id: null,
  client_name: "Ana",
  client_email: "ana@example.com",
  pet_name: "Toby",
  transcript: "hola",
  language: "es",
  summary: SUMMARY,
  status: "draft",
  ...over,
});

// A tiny fake database: answers by what the query reads.
function fakeSql(strings, ...values) {
  const q = strings.join("?");
  db.queries.push({ q, values });
  if (/FROM providers WHERE id/.test(q)) return Promise.resolve([{ time_zone: "America/Argentina/Buenos_Aires", name: "Clínica Sur" }]);
  if (/FROM vet_appointments va\s+LEFT JOIN pets/.test(q) && /va.id =/.test(q)) return Promise.resolve(db.booking ? [db.booking] : []);
  if (/FROM vet_appointments va/.test(q)) return Promise.resolve(db.today ?? []);
  if (/FROM provider_calendar_entries/.test(q)) return Promise.resolve([]);
  if (/INSERT INTO vet_visit_summaries/.test(q)) return Promise.resolve([{ id: 5 }]);
  if (/FROM user_profiles WHERE id/.test(q)) return Promise.resolve([{ email: "owner@example.com", full_name: "Ana Pérez" }]);
  if (/UPDATE vet_visit_summaries/.test(q)) return Promise.resolve([{ id: 5 }]);
  if (/FROM vet_visit_summaries s/.test(q)) return Promise.resolve(db.rows ?? [db.row]);
  return Promise.resolve([]);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = { queries: [], row: row(), booking: null };
  sql.mockImplementation(fakeSql);
  auth.mockResolvedValue({ user: { id: "u" } });
  requireProviderRole.mockResolvedValue({ role: "vet" });
  requireProviderCapability.mockResolvedValue(undefined);
  enforceRateLimit.mockResolvedValue(null);
  anthropicConfig.mockReturnValue({ apiKey: "k" });
  streamingConfig.mockReturnValue({ apiKey: "k", region: "eu", model: "m", domain: "veterinary-v1" });
  mintStreamingToken.mockResolvedValue("tok");
  summarizeVisit.mockResolvedValue({ summary: SUMMARY, degraded: false });
  sendEmail.mockResolvedValue({ sent: true, id: "e1" });
});

describe("who may use it", () => {
  it("401 signed out, 403 for a business without the vet capability", async () => {
    auth.mockResolvedValueOnce(null);
    expect((await LIST(new Request("http://localhost/x"), P)).status).toBe(401);
    const { ProviderAuthError } = await import("@/app/api/utils/providerAuth");
    requireProviderCapability.mockRejectedValueOnce(new ProviderAuthError("no vet"));
    expect((await CREATE(req({ transcript: "hola" }), P)).status).toBe(403);
    expect(summarizeVisit).not.toHaveBeenCalled();
  });
});

describe("GET list", () => {
  it("says what is switched on and lists today's patients", async () => {
    db.today = [{ appointment_id: 11, pet_id: 9, pet_name: "Luna", owner_name: "Ana", start_at: "2026-12-12T13:30:00Z", summary_id: null }];
    db.rows = [];
    const res = await LIST(new Request("http://localhost/x"), P);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ live: true, summarize: true, summaries: [] });
    expect(body.today[0]).toMatchObject({ kind: "booking", appointment_id: 11, pet_name: "Luna", time: "10:30" });
  });
});

describe("POST create", () => {
  it("a booked patient: pet and owner come from this business's booking, not the body", async () => {
    db.booking = { id: 11, pet_id: 9, owner_user_id: 3, pet_name: "Luna", pet_species: "dog" };
    db.row = row({ pet_id: 9, owner_user_id: 3, appointment_id: 11, client_name: null, client_email: null, linked_pet_name: "Luna" });
    const res = await CREATE(req({ transcript: "tos hace tres días", appointment_id: 11, pet_id: 666, owner_user_id: 1 }), P);
    expect(res.status).toBe(201);
    const insert = db.queries.find((x) => /INSERT INTO vet_visit_summaries/.test(x.q));
    expect(insert.values).toContain(9);
    expect(insert.values).toContain(3);
    expect(insert.values).not.toContain(666);
    expect(summarizeVisit).toHaveBeenCalledWith(expect.objectContaining({ petName: "Luna", language: "es" }));
    expect((await res.json()).summary).toMatchObject({ linked: true, pet_name: "Luna" });
  });

  it("refuses another business's booking", async () => {
    db.booking = null;
    expect((await CREATE(req({ transcript: "x", appointment_id: 12 }), P)).status).toBe(404);
  });

  it("over the limit or Claude failing: the draft is still saved, marked degraded", async () => {
    enforceRateLimit.mockResolvedValueOnce(new Response(null, { status: 429 }));
    const res = await CREATE(req({ transcript: "hola", pet_name: "Toby" }), P);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ degraded: true, reason: "rate_limited" });
    expect(summarizeVisit).not.toHaveBeenCalled();
  });

  it("a walk-in with a bad email is refused before anything is paid for", async () => {
    expect((await CREATE(req({ transcript: "x", client_email: "ana@" }), P)).status).toBe(400);
    expect(summarizeVisit).not.toHaveBeenCalled();
  });
});

describe("PATCH", () => {
  it("keeps the sections not sent and saves a walk-in's details", async () => {
    const res = await PATCH(req({ summary: { diagnosis: "Traqueobronquitis" }, client_email: "nuevo@example.com" }, "PATCH"), PS);
    expect(res.status).toBe(200);
    const update = db.queries.find((x) => /UPDATE vet_visit_summaries SET/.test(x.q));
    expect(JSON.parse(update.values[0])).toMatchObject({ reason: "Tos", diagnosis: "Traqueobronquitis" });
    expect(update.values).toContain("nuevo@example.com");
  });
});

describe("share to the pet's record", () => {
  it("409 for a walk-in", async () => {
    const res = await SHARE(req({}), PS);
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("not_linked");
  });
  it("shares a linked visit", async () => {
    db.row = row({ pet_id: 9, owner_user_id: 3 });
    expect((await SHARE(req({}), PS)).status).toBe(200);
    expect(db.queries.some((x) => /SET shared_at = COALESCE/.test(x.q))).toBe(true);
  });
});

describe("email", () => {
  it("a walk-in: to the typed address, with the PawPi invitation", async () => {
    const res = await EMAIL(req({}), PS);
    expect(res.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "ana@example.com" }));
    expect(sendEmail.mock.calls[0][0].text).toContain("Descargá PawPi");
    expect((await res.json()).to).toBe("ana@example.com");
  });
  it("a PawPi owner: their account email, redacted for the business, no invitation", async () => {
    db.row = row({ pet_id: 9, owner_user_id: 3, client_email: null });
    const res = await EMAIL(req({}), PS);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "owner@example.com" }));
    expect(sendEmail.mock.calls[0][0].text).not.toContain("Descargá PawPi");
    expect((await res.json()).to).toBe("o***");
  });
  it("no address → 400; an empty summary → 400", async () => {
    db.row = row({ client_email: null });
    expect((await EMAIL(req({}), PS)).status).toBe(400);
    db.row = row({ summary: {} });
    expect((await EMAIL(req({}), PS)).status).toBe(400);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("stream", () => {
  it("mints an hour-long session behind the visit buckets", async () => {
    const res = await STREAM(req({ language: "es", keyterms: "Luna,Toby" }), P);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.maxSeconds).toBe(3600);
    expect(body.url).toContain("domain=veterinary-v1");
    expect(mintStreamingToken).toHaveBeenCalledWith(expect.anything(), { maxSessionSeconds: 3600 });
    expect(enforceRateLimit.mock.calls.map((c) => c[0])).toEqual(["visit_record", "visit_record_daily", "visit_record_all_daily"]);
  });
  it("503 when live recording is not set up", async () => {
    streamingConfig.mockReturnValueOnce(null);
    expect((await STREAM(req({}), P)).status).toBe(503);
  });
});

describe("owner read", () => {
  it("reads only shared summaries of their pet, without the transcript", async () => {
    resolvePetLogOwner.mockResolvedValue({ ownerUserId: 3, isOwner: true });
    db.rows = [{ id: 5, pet_id: 9, visit_date: "2026-12-12", summary: SUMMARY, shared_at: "t", provider_name: "Clínica Sur", transcript: "x" }];
    const res = await OWNER_GET(new Request("http://localhost/api/vet-record/visit-summaries?petId=9"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summaries[0]).toMatchObject({ clinic_name: "Clínica Sur", visit_date: "2026-12-12" });
    expect(body.summaries[0].transcript).toBeUndefined();
    expect(db.queries.at(-1).q).toMatch(/shared_at IS NOT NULL/);
  });
});
