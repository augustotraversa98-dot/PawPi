// 0188 — a vet changes a treatment it sent; the owner sees old against new and only accepts or declines it. Through the
// REAL routes on real Postgres as pawpi_app (RLS on): a waiting treatment changes in place (the owner still answers the
// whole treatment), an accepted one waits for the owner's answer and only then moves the routine, a newer change replaces
// the waiting one, access ending withdraws it, nobody else can change or answer it, and verify_0188.sql reads all PASS.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inject } from "vitest";
import type { Sql } from "postgres";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { restoreLatestNotificationTypes } from "./migrate";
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
  // Earlier files on the shared cluster re-run older migrations (0147, 0148, 0161, …) that each rewrite the notification
  // type list without 0177's care_plan_* types. Put 0177's list (the latest) back, straight from the migration.
  const m0177 = await readFile(path.resolve(MIGRATIONS_DIR, "0177_vet_care_plans.sql"), "utf8");
  await raw.unsafe(m0177.slice(m0177.indexOf("alter table notifications drop constraint if exists notifications_type_check")));
  // …and then the newest list, so this file does not drop the types added after 0177 for the files that run next.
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


const sendOne = async (body: any = AMOX) => {
  as(VET);
  return (await (await send(body)).json()).plan;
};
const edit = (planId: number, body: any, provider = PROVIDER) =>
  req(`/providers/${provider}/care-plans/${planId}`, "PATCH", { action: "update", ...AMOX, ...body });
const acceptPlan = async (planId: number) => {
  as(OWNER);
  const today = new Date().toISOString().slice(0, 10);
  return (await (await req(`/care-plans/${planId}`, "POST", { action: "accept", today })).json()).routine;
};

describe("a waiting treatment", () => {
  it("changes in place; the owner sees what changed and still answers the whole treatment", async () => {
    const plan = await sendOne();
    as(VET);
    const res = await edit(plan.id, { dose: "500 mg", instructions: "With food, after the walk" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("updated");
    expect(body.plan).toMatchObject({ status: "waiting", dose: "500 mg", instructions: "With food, after the walk" });
    expect(body.plan.changes).toHaveLength(1);
    expect(body.plan.changes[0]).toMatchObject({
      status: "applied",
      changedByName: VET.fullName,
      values: { dose: { old: "250 mg", new: "500 mg" }, instructions: { old: "With food", new: "With food, after the walk" } },
    });
    expect(body.plan.pendingChange).toBeNull();

    as(OWNER);
    const mine = await (await req("/care-plans")).json();
    expect(mine.plans[0]).toMatchObject({ dose: "500 mg", pendingChange: null });
    expect(mine.plans[0].changes[0].values.dose).toEqual({ old: "250 mg", new: "500 mg" });
  });

  it("saving the same values changes nothing", async () => {
    const plan = await sendOne();
    as(VET);
    const res = await edit(plan.id, {});
    expect((await res.json()).status).toBe("unchanged");
    expect((await raw`select count(*)::int as n from vet_care_plan_changes`)[0].n).toBe(0);
  });
});

describe("an accepted treatment", () => {
  it("the change waits for the owner; accepting moves the plan and the routine", async () => {
    const plan = await sendOne();
    const routine = await acceptPlan(plan.id);
    as(VET);
    const res = await edit(plan.id, { dose: "500 mg", everyHours: 8, durationDays: 10, title: "Amoxicilina" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("proposed");
    // Nothing changes until the owner answers.
    expect(body.plan).toMatchObject({ dose: "250 mg", times: ["08:00", "20:00"], durationDays: 7 });
    expect(body.plan.pendingChange.values).toEqual({
      title: { old: "Amoxicillin", new: "Amoxicilina" },
      dose: { old: "250 mg", new: "500 mg" },
      times: { old: ["08:00", "20:00"], new: ["00:00", "08:00", "16:00"] },
      duration_days: { old: 7, new: 10 },
    });
    const [still] = await raw`select description, times from routines where id = ${routine.id}`;
    expect(still).toMatchObject({ description: "250 mg", times: ["08:00", "20:00"] });

    // The owner and family are told.
    const told = await raw`select recipient_user_id as r, body from notifications
                           where type = 'care_plan_sent' and body like '%cambió%' order by recipient_user_id`;
    expect(told.map((n) => n.r)).toEqual([OWNER.profileId, FAMILY.profileId]);
    expect(told[0].body).toBe("clinica-norte cambió el tratamiento de Rex: Amoxicillin. Revisá el cambio para aceptarlo o rechazarlo.");

    // Listed for the owner on Today, with the change waiting.
    as(OWNER);
    const mine = await (await req("/care-plans")).json();
    expect(mine.plans.find((p: any) => p.id === plan.id).pendingChange.id).toBe(body.plan.pendingChange.id);

    const ans = await req(`/care-plans/${plan.id}`, "POST", { action: "accept_change", changeId: body.plan.pendingChange.id });
    expect(ans.status).toBe(200);
    const after = await ans.json();
    expect(after.plan).toMatchObject({ title: "Amoxicilina", dose: "500 mg", times: ["00:00", "08:00", "16:00"], durationDays: 10, pendingChange: null });
    expect(after.plan.changes[0]).toMatchObject({ status: "accepted", respondedByName: OWNER.fullName });
    expect(after.routine).toMatchObject({ title: "Amoxicilina", description: "500 mg", times: ["00:00", "08:00", "16:00"], frequency: "daily" });
    const start = routine.medication_details.startDate;
    const end = new Date(`${start}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 9);
    expect(after.routine.medication_details).toMatchObject({
      medicationName: "Amoxicilina", dose: "500 mg", instructions: "With food", startDate: start,
      endDate: end.toISOString().slice(0, 10), carePlanId: plan.id, prescribedBy: "clinica-norte",
    });
    const vetTold = await raw`select recipient_user_id as r, body from notifications where type = 'care_plan_answered' and body like '%cambio%'`;
    expect(vetTold).toEqual([{ r: VET.profileId, body: "Ana Owner aceptó tu cambio en el tratamiento de Rex: Amoxicilina." }]);

    // Answering twice is refused.
    const again = await req(`/care-plans/${plan.id}`, "POST", { action: "decline_change", changeId: body.plan.pendingChange.id });
    expect(again.status).toBe(409);
  });

  it("declining keeps the treatment as it was; the vet sees the answer", async () => {
    const plan = await sendOne();
    const routine = await acceptPlan(plan.id);
    as(VET);
    const { plan: p } = await (await edit(plan.id, { dose: "1 g" })).json();
    as(FAMILY);
    const res = await req(`/care-plans/${plan.id}`, "POST", { action: "decline_change", changeId: p.pendingChange.id });
    expect(res.status).toBe(200);
    expect((await res.json()).plan).toMatchObject({ dose: "250 mg", pendingChange: null });
    expect((await raw`select description from routines where id = ${routine.id}`)[0].description).toBe("250 mg");
    as(VET);
    const list = await (await req(`/providers/${PROVIDER}/pets/${OWNER.petId}/care-plans`)).json();
    expect(list.plans[0].changes[0]).toMatchObject({ status: "declined", respondedByName: FAMILY.fullName, values: { dose: { old: "250 mg", new: "1 g" } } });
  });

  it("a newer change replaces the waiting one", async () => {
    const plan = await sendOne();
    await acceptPlan(plan.id);
    as(VET);
    const first = (await (await edit(plan.id, { dose: "500 mg" })).json()).plan.pendingChange;
    const second = (await (await edit(plan.id, { dose: "750 mg" })).json()).plan.pendingChange;
    expect(second.id).not.toBe(first.id);
    expect(second.values.dose).toEqual({ old: "250 mg", new: "750 mg" });
    const rows = await raw`select status from vet_care_plan_changes order by id`;
    expect(rows.map((r) => r.status)).toEqual(["superseded", "waiting"]);
    as(OWNER);
    expect((await req(`/care-plans/${plan.id}`, "POST", { action: "accept_change", changeId: first.id })).status).toBe(409);
  });

  it("access ends: the waiting change is withdrawn and cannot be accepted", async () => {
    const plan = await sendOne();
    await acceptPlan(plan.id);
    as(VET);
    const change = (await (await edit(plan.id, { dose: "500 mg" })).json()).plan.pendingChange;
    await raw`update care_access_grants set status = 'revoked' where provider_id = ${PROVIDER}`;
    expect((await raw`select status from vet_care_plan_changes`)[0].status).toBe("withdrawn");
    as(OWNER);
    expect((await req(`/care-plans/${plan.id}`, "POST", { action: "accept_change", changeId: change.id })).status).toBe(409);
    as(VET);
    expect((await edit(plan.id, { dose: "1 g" })).status).toBe(403);
  });
});

describe("who may change or answer", () => {
  it("another business, the sitter and the vet itself cannot; declined or withdrawn treatments cannot change", async () => {
    const plan = await sendOne();
    as(OTHER_VET);
    expect((await edit(plan.id, { dose: "1 g" }, OTHER_PROVIDER)).status).toBe(404);
    expect((await edit(plan.id, { dose: "1 g" })).status).toBe(404);

    await acceptPlan(plan.id);
    as(VET);
    const change = (await (await edit(plan.id, { dose: "500 mg" })).json()).plan.pendingChange;
    for (const who of [SITTER, VET, OTHER_VET]) {
      as(who);
      expect((await req(`/care-plans/${plan.id}`, "POST", { action: "accept_change", changeId: change.id })).status).toBe(404);
    }

    const other = await sendOne();
    as(OWNER);
    await req(`/care-plans/${other.id}`, "POST", { action: "decline", reason: "other" });
    as(VET);
    expect((await edit(other.id, { dose: "1 g" })).status).toBe(409);
  });

  it("the app role cannot write changes directly", async () => {
    await expect(raw.begin(async (tx) => {
      await tx`set local role pawpi_app`;
      await tx`insert into vet_care_plan_changes (plan_id, pet_id, provider_id, changed_values, status) values (1, 1, 1, '{}', 'waiting')`;
    })).rejects.toThrow(/permission denied/);
  });
});

describe("supabase/verify_0188.sql", () => {
  it("reads PASS on every row (7)", async () => {
    const file = path.resolve(MIGRATIONS_DIR, "..", "verify_0188.sql");
    const rows = await raw.unsafe(await readFile(file, "utf8"));
    expect(rows.length).toBe(7);
    for (const r of rows) expect(`${r.ord} ${r.check_name}: ${r.status} (${r.detail})`).toMatch(/: PASS \(/);
  });
});

describe("supabase/verify_0188.sql before 0188 is applied", () => {
  it("reads FAIL rows (never an error), so the migration workflow knows to apply it", async () => {
    const file = path.resolve(MIGRATIONS_DIR, "..", "verify_0188.sql");
    const ROLLBACK = new Error("rollback");
    let rows: any[] = [];
    await raw
      .begin(async (tx) => {
        await tx.unsafe("drop table vet_care_plan_changes cascade");
        rows = await tx.unsafe(await readFile(file, "utf8"));
        throw ROLLBACK;
      })
      .catch((e) => {
        if (e !== ROLLBACK) throw e;
      });
    expect(rows.length).toBe(7);
    expect(rows.find((r) => r.ord === 1).status).toBe("FAIL");
    expect(rows.find((r) => r.ord === 3)).toMatchObject({ status: "FAIL", detail: "(missing)" });
  });
});
