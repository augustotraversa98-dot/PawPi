// 0177 — treatment reminders a vet sends and the owner accepts, through the REAL routes on real Postgres as pawpi_app
// (RLS on): who may send (active staff + vet capability + ACTIVE access), nothing reminds until the owner or family
// accepts (then it is an ordinary medication routine), access ending withdraws what is waiting but never an accepted
// routine, and verify_0177.sql reads all PASS.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inject } from "vitest";
import type { Sql } from "postgres";
import { readFile } from "node:fs/promises";
import { restoreLatestNotificationTypes } from "./migrate";
import path from "node:path";
import {
  makeTestSql, resetDb, seedOwnerWithPet, seedUser, seedPetCaregiver, seedProviderWithStaff, seedCapability, seedGrant,
  MIGRATIONS_DIR,
} from "./db";

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const OWNER = { authUserId: 1, profileId: 1, username: "owner_a", fullName: "Ana Owner", petId: 1, petName: "Rex" };
const FAMILY = { authUserId: 2, profileId: 2, username: "family_f", fullName: "Eli Family" };
const SITTER = { authUserId: 3, profileId: 3, username: "sitter_s" };
const VET = { authUserId: 4, profileId: 4, username: "vet_v", fullName: "Dra. Vega" };
const OTHER_VET = { authUserId: 5, profileId: 5, username: "vet_o" };
const PROVIDER = 10;
const OTHER_PROVIDER = 11;

let raw: Sql;
let api: any;

const as = (u: { authUserId: number }) => { authState.session = { user: { id: u.authUserId } }; };
function req(p: string, method = "GET", body?: unknown) {
  return api.request(p, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}
const AMOX = { title: "Amoxicillin", dose: "250 mg", everyHours: 12, firstTime: "08:00", durationDays: 7, instructions: "With food" };
const send = (body: any = AMOX, provider = PROVIDER) => req(`/providers/${provider}/pets/${OWNER.petId}/care-plans`, "POST", body);

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject("TEST_DATABASE_URL"));
  url.username = "pawpi_app";
  url.password = "pawpi_app";
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = "disable";
  ({ api } = (await import("../../__create/route-builder")) as any);
  // Earlier files may have re-applied an older migration that rewrote the notification type list.
  await restoreLatestNotificationTypes(raw);
});
afterAll(async () => { await raw.end(); });
afterEach(async () => { await resetDb(raw); authState.session = null; });

beforeEach(async () => {
  await seedOwnerWithPet(raw, OWNER);
  await raw`update user_profiles set full_name = ${OWNER.fullName} where id = ${OWNER.profileId}`;
  await seedUser(raw, FAMILY);
  await seedUser(raw, SITTER);
  await seedUser(raw, VET);
  await raw`update user_profiles set full_name = ${VET.fullName} where id = ${VET.profileId}`;
  await seedUser(raw, OTHER_VET);
  await seedPetCaregiver(raw, { id: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId, granteeUserId: FAMILY.profileId, role: "family", status: "active" });
  await seedPetCaregiver(raw, { id: 2, petId: OWNER.petId, ownerUserId: OWNER.profileId, granteeUserId: SITTER.profileId, role: "caregiver", status: "active" });
  await seedProviderWithStaff(raw, { providerId: PROVIDER, ownerUserProfileId: VET.profileId, staffUserProfileId: VET.profileId, slug: "clinica-norte", providerStatus: "published" });
  await seedCapability(raw, { providerId: PROVIDER, capability: "vet" });
  await seedGrant(raw, { petId: OWNER.petId, ownerUserId: OWNER.profileId, providerId: PROVIDER });
  await seedProviderWithStaff(raw, { providerId: OTHER_PROVIDER, ownerUserProfileId: OTHER_VET.profileId, staffUserProfileId: OTHER_VET.profileId, slug: "otra", providerStatus: "published" });
  await seedCapability(raw, { providerId: OTHER_PROVIDER, capability: "vet" });
});

describe("sending", () => {
  it("a vet with active access sends; the owner and family are told, the sitter sees nothing", async () => {
    as(VET);
    const res = await send();
    expect(res.status).toBe(201);
    const { plan } = await res.json();
    expect(plan).toMatchObject({ status: "waiting", times: ["08:00", "20:00"], durationDays: 7, sentByName: VET.fullName, title: "Amoxicillin" });

    const notes = await raw`select recipient_user_id as r, type, body from notifications where type = 'care_plan_sent' order by recipient_user_id`;
    expect(notes.map((n) => n.r)).toEqual([OWNER.profileId, FAMILY.profileId]);
    expect(notes[0].body).toContain("clinica-norte te mandó un tratamiento para Rex: Amoxicillin (250 mg)");

    as(OWNER);
    const mine = await (await req("/care-plans")).json();
    expect(mine.plans.map((p: any) => [p.id, p.status, p.petName, p.providerName])).toEqual([[plan.id, "waiting", "Rex", "clinica-norte"]]);
    as(FAMILY);
    expect((await (await req("/care-plans")).json()).plans).toHaveLength(1);
    as(SITTER);
    expect((await (await req("/care-plans")).json()).plans).toHaveLength(0);
    // The vet also owns no dogs here, but even as a person their business's plans never show as "theirs".
    as(VET);
    expect((await (await req("/care-plans")).json()).plans).toHaveLength(0);
    const listed = await (await req(`/providers/${PROVIDER}/pets/${OWNER.petId}/care-plans`)).json();
    expect(listed.canSend).toBe(true);
    expect(listed.plans).toHaveLength(1);
  });

  it("no access, revoked access, or no vet capability: refused", async () => {
    as(OTHER_VET);
    expect((await send(AMOX, OTHER_PROVIDER)).status).toBe(403);
    const view = await (await req(`/providers/${OTHER_PROVIDER}/pets/${OWNER.petId}/care-plans`)).json();
    expect(view).toMatchObject({ canSend: false, plans: [] });

    await raw`update care_access_grants set status = 'revoked' where provider_id = ${PROVIDER}`;
    as(VET);
    expect((await send()).status).toBe(403);

    await raw`update care_access_grants set status = 'active' where provider_id = ${PROVIDER}`;
    await raw`delete from provider_capabilities where provider_id = ${PROVIDER}`;
    expect((await send()).status).toBe(403);
    expect((await raw`select count(*)::int as n from vet_care_plans`)[0].n).toBe(0);
  });

  it("bad schedules and names are refused", async () => {
    as(VET);
    expect((await send({ ...AMOX, everyHours: 5 })).status).toBe(400);
    expect((await send({ ...AMOX, title: "  " })).status).toBe(400);
    expect((await send({ ...AMOX, durationDays: 400 })).status).toBe(400);
  });

  it("the app role cannot write plans directly", async () => {
    as(VET);
    await send();
    // pawpi_app has no INSERT/UPDATE on the table: only the functions change it.
      await expect(raw.begin(async (tx) => {
        await tx`set local role pawpi_app`;
        await tx`update vet_care_plans set status = 'accepted'`;
    })).rejects.toThrow(/permission denied/);
  });
});

describe("answering", () => {
  const sendOne = async (body: any = AMOX) => {
    as(VET);
    return (await (await send(body)).json()).plan;
  };

  it("accept creates the medication routine with the course dates; the vet is told", async () => {
    const plan = await sendOne();
    as(OWNER);
    // The vet's plan starts on the server's (UTC) day; the owner accepts that same day. A fixed date here broke the
    // test from the day after it was written (the plan then started later than the "today" sent).
    const today = new Date().toISOString().slice(0, 10);
    const lastDay = new Date(`${today}T00:00:00Z`);
    lastDay.setUTCDate(lastDay.getUTCDate() + 6); // a 7-day course
    const res = await req(`/care-plans/${plan.id}`, "POST", { action: "accept", today });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.plan.status).toBe("accepted");
    expect(body.plan.respondedByName).toBe(OWNER.fullName);
    const r = body.routine;
    expect(r).toMatchObject({ routine_type: "medication", times: ["08:00", "20:00"], frequency: "twice_daily", notification_enabled: true, is_active: true });
    expect(r.medication_details).toMatchObject({
      medicationName: "Amoxicillin", dose: "250 mg", prescribedBy: "clinica-norte", instructions: "With food",
      startDate: today, endDate: lastDay.toISOString().slice(0, 10), carePlanId: plan.id,
    });
    const told = await raw`select recipient_user_id as r, body from notifications where type = 'care_plan_answered'`;
    expect(told.map((n) => n.r)).toEqual([VET.profileId]);
    expect(told[0].body).toBe("Ana Owner aceptó el tratamiento de Rex: Amoxicillin.");

    // Still running → listed for the "notifications off" warning.
    const mine = await (await req("/care-plans")).json();
    expect(mine.plans.map((p: any) => [p.status, p.running])).toEqual([["accepted", true]]);

    // Answering twice is refused, and leaves no second routine.
    const again = await req(`/care-plans/${plan.id}`, "POST", { action: "accept" });
    expect(again.status).toBe(409);
    expect((await raw`select count(*)::int as n from routines where routine_type = 'medication'`)[0].n).toBe(1);
  });

  it("family accepts with a new first time; the schedule moves with it", async () => {
    const plan = await sendOne();
    as(FAMILY);
    const res = await req(`/care-plans/${plan.id}`, "POST", { action: "accept", firstTime: "09:30" });
    expect(res.status).toBe(200);
    const { routine } = await res.json();
    expect(routine.times).toEqual(["09:30", "21:30"]);
    expect(routine.owner_user_id).toBe(OWNER.profileId); // anchored to the pet's owner like every routine
  });

  it("decline keeps the reason; the sitter and outsiders cannot answer", async () => {
    const plan = await sendOne();
    as(SITTER);
    expect((await req(`/care-plans/${plan.id}`, "POST", { action: "decline" })).status).toBe(404);
    as(OTHER_VET);
    expect((await req(`/care-plans/${plan.id}`, "POST", { action: "accept" })).status).toBe(404);
    expect((await raw`select count(*)::int as n from routines`)[0].n).toBe(0);
    as(OWNER);
    const res = await req(`/care-plans/${plan.id}`, "POST", { action: "decline", reason: "already_giving" });
    expect(res.status).toBe(200);
    expect((await res.json()).plan).toMatchObject({ status: "declined", declineReason: "already_giving" });
    as(VET);
    const listed = await (await req(`/providers/${PROVIDER}/pets/${OWNER.petId}/care-plans`)).json();
    expect(listed.plans[0]).toMatchObject({ status: "declined", declineReason: "already_giving" });
  });

  it("access ends: waiting plans are withdrawn, an accepted routine stays", async () => {
    const accepted = await sendOne();
    as(OWNER);
    await req(`/care-plans/${accepted.id}`, "POST", { action: "accept" });
    const waiting = await sendOne({ ...AMOX, title: "Ear drops" });

    await raw`update care_access_grants set status = 'revoked' where provider_id = ${PROVIDER}`;
    const rows = await raw`select id, status, routine_id from vet_care_plans order by id`;
    expect(rows.map((r) => r.status)).toEqual(["accepted", "withdrawn"]);
    expect((await raw`select count(*)::int as n from routines where deleted_at is null`)[0].n).toBe(1);

    as(OWNER);
    const late = await req(`/care-plans/${waiting.id}`, "POST", { action: "accept" });
    expect(late.status).toBe(409);
    expect((await raw`select count(*)::int as n from routines`)[0].n).toBe(1);
  });

  it("expired after 7 days: refused, status recorded, no routine left", async () => {
    const plan = await sendOne();
    await raw`update vet_care_plans set expires_at = now() - interval '1 minute' where id = ${plan.id}`;
    as(OWNER);
    const res = await req(`/care-plans/${plan.id}`, "POST", { action: "accept" });
    expect(res.status).toBe(410);
    expect((await res.json()).code).toBe("expired");
    expect((await raw`select status from vet_care_plans where id = ${plan.id}`)[0].status).toBe("expired");
    expect((await raw`select count(*)::int as n from routines`)[0].n).toBe(0);
  });

  it("the vet withdraws a waiting plan, not an answered one", async () => {
    const plan = await sendOne();
    as(VET);
    expect((await req(`/providers/${PROVIDER}/care-plans/${plan.id}`, "PATCH", { action: "withdraw" })).status).toBe(200);
    expect((await req(`/providers/${PROVIDER}/care-plans/${plan.id}`, "PATCH", { action: "withdraw" })).status).toBe(409);
    as(OTHER_VET);
    expect((await req(`/providers/${OTHER_PROVIDER}/care-plans/${plan.id}`, "PATCH", { action: "withdraw" })).status).toBe(404);
  });
});

describe("supabase/verify_0177.sql", () => {
  it("reads PASS on every row (7)", async () => {
    const file = path.resolve(MIGRATIONS_DIR, "..", "verify_0177.sql");
    const rows = await raw.unsafe(await readFile(file, "utf8"));
    expect(rows.length).toBe(7);
    for (const r of rows) expect(`${r.ord} ${r.check_name}: ${r.status} (${r.detail})`).toMatch(/: PASS \(/);
  });
});
