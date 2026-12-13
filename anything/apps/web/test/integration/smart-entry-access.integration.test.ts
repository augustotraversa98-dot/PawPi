// POST /api/smart-entry/parse against the real router and real Postgres as pawpi_app: who gets a proposal, who gets 403,
// and that parsing WRITES NOTHING about any pet. The model is a stubbed fetch (no network, no real key).

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inject } from "vitest";
import type { Sql } from "postgres";
import { clearOfRateLimitEdge, makeTestSql, resetDb, seedOwnerWithPet, seedUser, seedPetCaregiver } from "./db";

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const OWNER = { authUserId: 1, profileId: 1, username: "owner", fullName: "Olivia", petId: 1, petName: "Rex" };
const FAMILY = { authUserId: 2, profileId: 2, username: "family", fullName: "Fran" };
const CARER = { authUserId: 3, profileId: 3, username: "carer", fullName: "Cris" };
const OUTSIDER = { authUserId: 4, profileId: 4, username: "outsider", fullName: "Otto", petId: 2, petName: "Duke" };

const WRITABLE = [
  "pet_vaccinations", "pet_medications", "pet_preventive_treatments", "vet_appointments", "health_weight_logs",
  "health_food_logs", "health_walk_logs", "health_poo_logs", "health_pee_logs", "health_vomit_logs",
  "health_wellness_logs", "routines", "pet_allergies", "pet_conditions", "vet_notes",
];

let raw: Sql;
let api: any;
let model: ReturnType<typeof vi.fn>;
const realFetch = globalThis.fetch;
const as = (u: { authUserId: number } | null) => { authState.session = u ? { user: { id: u.authUserId } } : null; };
const parse = (petId: number) =>
  api.request("/smart-entry/parse", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ petId, text: "rabies vaccine today", locale: "en", timezone: "UTC", today: new Date().toISOString().slice(0, 10) }),
  });
const counts = async () => {
  const out: Record<string, number> = {};
  for (const table of WRITABLE) out[table] = Number((await raw`select count(*) as n from ${raw(table)}`)[0].n);
  return out;
};

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject("TEST_DATABASE_URL"));
  url.username = "pawpi_app";
  url.password = "pawpi_app";
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = "disable";
  ({ api } = (await import("../../__create/route-builder")) as any);
});
afterAll(async () => { await raw.end(); });
afterEach(async () => {
  await resetDb(raw);
  authState.session = null;
  vi.unstubAllEnvs();
  globalThis.fetch = realFetch;
});

beforeEach(async () => {
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "*");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  model = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      stop_reason: "tool_use",
      content: [{
        type: "tool_use",
        name: "propose_records",
        input: { items: [{ type: "vaccination", source_quote: "rabies vaccine today", confidence: "high", fields: [{ key: "name", value: "rabies" }, { key: "date_given", value: new Date().toISOString().slice(0, 10) }], question: "", question_field: "" }] },
      }],
    }),
  }));
  globalThis.fetch = model as any;
  await seedOwnerWithPet(raw, OWNER);
  await seedOwnerWithPet(raw, OUTSIDER);
  await raw`update pets set species = 'dog', birthday = '2020-01-01' where id = ${OWNER.petId}`;
  for (const u of [FAMILY, CARER]) await seedUser(raw, u);
  await seedPetCaregiver(raw, { id: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId, granteeUserId: FAMILY.profileId, role: "family" });
  await seedPetCaregiver(raw, { id: 2, petId: OWNER.petId, ownerUserId: OWNER.profileId, granteeUserId: CARER.profileId, role: "caregiver" });
});

describe("POST /smart-entry/parse", () => {
  it("the owner and a family member get a proposal, and nothing is written", async () => {
    const before = await counts();
    for (const u of [OWNER, FAMILY]) {
      as(u);
      const res = await parse(OWNER.petId);
      expect(res.status, u.username).toBe(200);
      const out = await res.json();
      expect(out.applied).toBe(false);
      expect(out.items.map((i: any) => i.type)).toEqual(["vaccination", "reminder"]);
    }
    expect(model).toHaveBeenCalledTimes(2);
    expect(await counts()).toEqual(before);
  });

  it("a caregiver (read only here), an outsider and an unknown pet are refused before the model", async () => {
    as(CARER);
    expect((await parse(OWNER.petId)).status).toBe(403);
    as(OUTSIDER);
    expect((await parse(OWNER.petId)).status).toBe(403);
    as(OWNER);
    expect((await parse(OUTSIDER.petId)).status).toBe(403);
    expect((await parse(99999)).status).toBe(403);
    as(null);
    expect((await parse(OWNER.petId)).status).toBe(401);
    expect(model).not.toHaveBeenCalled();
  });

  // The counter uses a fixed 10-minute window: a burst that crosses an edge starts counting again at 1, so the 21st
  // call answers 200 and the test fails for the clock, not for the code (seen on main on 2026-12-13).
  it("the real rate limit stops the model after 20 calls in the window", async () => {
    await clearOfRateLimitEdge(raw);
    as(OWNER);
    for (let i = 0; i < 20; i += 1) expect((await parse(OWNER.petId)).status).toBe(200);
    expect((await parse(OWNER.petId)).status).toBe(429);
    expect(model).toHaveBeenCalledTimes(20);
  }, 30_000);

  it("with an allowlist of user_profiles ids, only those accounts get in", async () => {
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", `${OWNER.profileId}`);
    as(FAMILY);
    expect(await (await api.request("/smart-entry/status")).json()).toMatchObject({ enabled: false });
    const refused = await parse(OWNER.petId);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "Quick add isn't available for this account" });
    expect(model).not.toHaveBeenCalled();
    as(OWNER);
    expect(await (await api.request("/smart-entry/status")).json()).toMatchObject({ enabled: true });
    expect((await parse(OWNER.petId)).status).toBe(200);
    expect(model).toHaveBeenCalledTimes(1);
  });

  it("with the switch on and no allowlist: nobody, no model call", async () => {
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "");
    as(OWNER);
    expect(await (await api.request("/smart-entry/status")).json()).toMatchObject({ enabled: false });
    expect((await parse(OWNER.petId)).status).toBe(403);
    expect(model).not.toHaveBeenCalled();
  });

  it("with the switch off: 404 { disabled: true } on both routes, no model call", async () => {
    vi.stubEnv("SMART_ENTRY_ENABLED", "");
    as(OWNER);
    const res = await parse(OWNER.petId);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ disabled: true });
    expect((await api.request("/smart-entry/status")).status).toBe(404);
    expect(model).not.toHaveBeenCalled();
  });
});

describe("POST /smart-entry/transcribe (dormant proxy)", () => {
  // A one-second WAV: 8000 bytes of silence, PCM mono 8 kHz 8-bit (8000 bytes per second).
  const wav = () => {
    const header = Buffer.alloc(44);
    header.write("RIFF", 0);
    header.writeUInt32LE(36 + 8000, 4);
    header.write("WAVEfmt ", 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20); // PCM
    header.writeUInt16LE(1, 22); // mono
    header.writeUInt32LE(8000, 24); // sample rate
    header.writeUInt32LE(8000, 28); // byte rate
    header.writeUInt16LE(1, 32); // block align
    header.writeUInt16LE(8, 34); // bits per sample
    header.write("data", 36);
    header.writeUInt32LE(8000, 40);
    return Buffer.concat([header, Buffer.alloc(8000)]);
  };
  const send = () => {
    const form = new FormData();
    form.append("audio", new Blob([wav()]), "a.wav");
    return api.request("/smart-entry/transcribe", { method: "POST", body: form });
  };

  it("is 503 without the key, 401 signed out, and passes a real multipart upload to the stubbed provider", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    as(OWNER);
    expect((await send()).status).toBe(503);

    vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
    as(null);
    expect((await send()).status).toBe(401);

    const provider = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ text: "hello", audio_duration_secs: 1 }) }));
    globalThis.fetch = provider as any;
    as(OWNER);
    const res = await send();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "hello" });
    expect(provider).toHaveBeenCalledTimes(1);

    vi.stubEnv("SMART_ENTRY_ENABLED", "");
    expect((await send()).status).toBe(404);
    expect(provider).toHaveBeenCalledTimes(1);
  });
});
