// 0176 — who added, edited and removed each part of a pet's clinical history, through the REAL routes on real Postgres
// as pawpi_app (RLS on). Also the in-place edit routes (PATCH) for allergies, conditions, surgeries, lab results and the
// owner's own notes, and the family fix of the Vet record counts.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inject } from "vitest";
import postgres from "postgres";
import type { Sql } from "postgres";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { makeTestSql, resetDb, seedOwnerWithPet, seedUser, seedPetCaregiver, seedProvider, MIGRATIONS_DIR } from "./db";

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const OWNER = { authUserId: 1, profileId: 1, username: "owner_a", fullName: "Ana Owner", petId: 1, petName: "Rex" };
const EDITOR = { authUserId: 2, profileId: 2, username: "editor_e", fullName: "Eli Family" };
const VIEWER = { authUserId: 3, profileId: 3, username: "viewer_v" };
const OUT = { authUserId: 4, profileId: 4, username: "out_o" };

let raw: Sql;
let api: any;
let appUrl: string;

const sessionFor = (authUserId: number) => ({ user: { id: authUserId } });
function apiReq(path: string, method = "GET", body?: unknown) {
  return api.request(path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}
const changes = async () => {
  const res = await apiReq(`/vet-record/changes?petId=${OWNER.petId}`);
  expect(res.status).toBe(200);
  return (await res.json()).changes as any[];
};

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject("TEST_DATABASE_URL"));
  url.username = "pawpi_app";
  url.password = "pawpi_app";
  appUrl = url.toString();
  process.env.DATABASE_URL = appUrl;
  process.env.DATABASE_SSL = "disable";
  ({ api } = (await import("../../__create/route-builder")) as any);
});
afterAll(async () => { await raw.end(); });
afterEach(async () => { await resetDb(raw); authState.session = null; });

beforeEach(async () => {
  await seedOwnerWithPet(raw, OWNER);
  await raw`update user_profiles set full_name = ${OWNER.fullName} where id = ${OWNER.profileId}`;
  await seedUser(raw, EDITOR);
  await raw`update user_profiles set full_name = ${EDITOR.fullName} where id = ${EDITOR.profileId}`;
  await seedUser(raw, VIEWER);
  await seedUser(raw, OUT);
  await seedPetCaregiver(raw, {
    id: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId,
    granteeUserId: EDITOR.profileId, role: "family", status: "active",
  });
  await seedPetCaregiver(raw, {
    id: 2, petId: OWNER.petId, ownerUserId: OWNER.profileId,
    granteeUserId: VIEWER.profileId, role: "caregiver", status: "active",
  });
  authState.session = sessionFor(OWNER.authUserId);
});

describe("add, edit, remove: each lands in the change history with who did it", () => {
  it("owner adds, family edits, owner removes an allergy", async () => {
    const created = await apiReq("/vet-record/allergies", "POST", { petId: OWNER.petId, allergen: "Chicken", severity: "Mild" });
    expect(created.status).toBe(200);
    const { allergy } = await created.json();
    expect(allergy.updated_by_user_id).toBeNull();

    authState.session = sessionFor(EDITOR.authUserId);
    const edited = await apiReq("/vet-record/allergies", "PATCH", { id: allergy.id, severity: "Severe", reaction: "Itching" });
    expect(edited.status).toBe(200);
    const body = await edited.json();
    expect(body.allergy.severity).toBe("Severe");
    expect(body.allergy.allergen).toBe("Chicken"); // left out → kept
    expect(body.allergy.updated_by_user_id).toBe(EDITOR.profileId);
    expect(body.allergy.created_by_user_id).toBe(OWNER.profileId); // who added it never changes

    const list = await (await apiReq(`/vet-record/allergies?petId=${OWNER.petId}`)).json();
    expect(list.allergies[0].updated_by_name).toBe(EDITOR.fullName);
    expect(list.allergies[0].created_by_name).toBe(OWNER.fullName);

    authState.session = sessionFor(OWNER.authUserId);
    expect((await apiReq(`/vet-record/allergies?id=${allergy.id}`, "DELETE")).status).toBe(200);

    const log = await changes();
    expect(log.map((c) => [c.action, c.actorKind, c.recordType, c.recordLabel])).toEqual([
      ["removed", "owner", "allergy", "Chicken"],
      ["edited", "family", "allergy", "Chicken"],
      ["added", "owner", "allergy", "Chicken"],
    ]);
    expect(log[1].changedFields).toEqual(["reaction", "severity"]);
    expect(log[1].actorName).toBe(EDITOR.fullName);
    expect(log[0].byMe).toBe(true);
    expect(log[1].byMe).toBe(false);
  });

  it("an edit that changes nothing is not logged and keeps who edited last", async () => {
    const { condition } = await (await apiReq("/vet-record/conditions", "POST", {
      petId: OWNER.petId, condition: "Arthritis", status: "active",
    })).json();
    const same = await apiReq("/vet-record/conditions", "PATCH", { id: condition.id, condition: "Arthritis", status: "active" });
    expect(same.status).toBe(200);
    expect((await same.json()).condition.updated_by_user_id).toBeNull();
    expect((await changes()).map((c) => c.action)).toEqual(["added"]);
  });

  it("surgery, lab result and the owner's note can be corrected in place", async () => {
    const { surgery } = await (await apiReq("/vet-record/surgeries", "POST", {
      petId: OWNER.petId, procedure: "Spay", surgeryDate: "2026-01-02",
    })).json();
    const s = await apiReq("/vet-record/surgeries", "PATCH", { id: surgery.id, surgeryDate: "2026-01-03", clinic: "Norte" });
    expect(s.status).toBe(200);
    expect((await s.json()).surgery.clinic).toBe("Norte");

    const { labResult } = await (await apiReq("/vet-record/lab-results", "POST", {
      petId: OWNER.petId, testName: "CBC", testDate: "2026-02-01",
    })).json();
    const l = await apiReq("/vet-record/lab-results", "PATCH", { id: labResult.id, results: "Normal" });
    expect(l.status).toBe(200);

    const { note } = await (await apiReq("/vet-record/notes", "POST", {
      petId: OWNER.petId, noteDate: "2026-02-02", note: "Limping",
    })).json();
    const n = await apiReq("/vet-record/notes", "PATCH", { id: note.id, note: "Limping, left leg" });
    expect(n.status).toBe(200);
    expect((await n.json()).note.note).toBe("Limping, left leg");

    const log = await changes();
    expect(log.filter((c) => c.action === "edited").map((c) => [c.recordType, c.changedFields])).toEqual([
      ["vet_note", ["note"]],
      ["lab_result", ["results"]],
      ["surgery", ["clinic", "surgery_date"]],
    ]);
  });

  it("bad edits answer 400 and change nothing", async () => {
    const { surgery } = await (await apiReq("/vet-record/surgeries", "POST", {
      petId: OWNER.petId, procedure: "Spay", surgeryDate: "2026-01-02",
    })).json();
    expect((await apiReq("/vet-record/surgeries", "PATCH", { id: surgery.id, procedure: "  " })).status).toBe(400);
    expect((await apiReq("/vet-record/surgeries", "PATCH", { id: surgery.id, surgeryDate: null })).status).toBe(400);
    expect((await apiReq("/vet-record/surgeries", "PATCH", { id: surgery.id, surgeryDate: "yesterday" })).status).toBe(400);
    expect((await apiReq("/vet-record/surgeries", "PATCH", { procedure: "x" })).status).toBe(400);
    expect((await changes()).map((c) => c.action)).toEqual(["added"]);
  });

  it("a medication removed (soft delete) reads as removed", async () => {
    const res = await apiReq("/health/medications", "POST", { petId: OWNER.petId, name: "Amoxicillin" });
    expect(res.status).toBeLessThan(300);
    const { medication } = await res.json();
    expect((await apiReq(`/health/medications?id=${medication.id}`, "DELETE")).status).toBeLessThan(300);
    const log = await changes();
    expect(log.map((c) => [c.action, c.recordType, c.recordLabel])).toEqual([
      ["removed", "medication", "Amoxicillin"],
      ["added", "medication", "Amoxicillin"],
    ]);
  });
});

describe("who may edit and read", () => {
  it("a caregiver and an outsider can neither edit nor read the history", async () => {
    const { allergy } = await (await apiReq("/vet-record/allergies", "POST", { petId: OWNER.petId, allergen: "Beef" })).json();
    for (const who of [VIEWER, OUT]) {
      authState.session = sessionFor(who.authUserId);
      const patch = await apiReq("/vet-record/allergies", "PATCH", { id: allergy.id, allergen: "Pork" });
      expect([403, 404]).toContain(patch.status);
      expect((await apiReq(`/vet-record/changes?petId=${OWNER.petId}`)).status).toBe(403);
    }
    authState.session = sessionFor(OWNER.authUserId);
    const list = await (await apiReq(`/vet-record/allergies?petId=${OWNER.petId}`)).json();
    expect(list.allergies[0].allergen).toBe("Beef");
  });

  it("an entry a vet added stays the vet's: 409 vet_entry for the owner", async () => {
    await seedProvider(raw, { providerId: 50, ownerUserProfileId: OUT.profileId, slug: "clinic", status: "published" });
    const [lab] = await raw`
      insert into pet_lab_results (pet_id, owner_user_id, test_name, test_date, added_by_provider_id)
      values (${OWNER.petId}, ${OWNER.profileId}, 'X-ray', '2026-03-01', 50) returning id
    `;
    const res = await apiReq("/vet-record/lab-results", "PATCH", { id: lab.id, results: "Changed" });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("vet_entry");
    const log = await changes();
    expect(log[0]).toMatchObject({ action: "added", actorKind: "vet", providerName: "clinic" });
  });

  it("a clinic's older note (only the clinic's name on it) stays the clinic's", async () => {
    const [n] = await raw`
      insert into vet_notes (pet_id, owner_user_id, vet_name, note_date, note)
      values (${OWNER.petId}, ${OWNER.profileId}, 'Clínica Norte', '2026-03-01', 'Recheck') returning id
    `;
    const res = await apiReq("/vet-record/notes", "PATCH", { id: n.id, note: "Changed" });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("vet_entry");
  });

  it("the app role cannot write the history directly", async () => {
    const app = postgres(appUrl, { max: 1, onnotice: () => {} });
    try {
      await expect(app`
        insert into pet_record_changes (pet_id, record_type, record_id, action, actor_kind)
        values (${OWNER.petId}, 'allergy', 1, 'added', 'owner')
      `).rejects.toThrow();
      await expect(app`delete from pet_record_changes`).rejects.toThrow();
    } finally {
      await app.end();
    }
  });

  it("a family member now gets the Vet record counts (was 404)", async () => {
    await apiReq("/vet-record/allergies", "POST", { petId: OWNER.petId, allergen: "Beef" });
    await apiReq("/health/medications", "POST", { petId: OWNER.petId, name: "Amoxicillin" });
    authState.session = sessionFor(EDITOR.authUserId);
    const res = await apiReq(`/vet-record/summary?petId=${OWNER.petId}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.allergiesCount).toBe(1);
    expect(body.medicationsCount).toBe(1);
    authState.session = sessionFor(VIEWER.authUserId);
    expect((await apiReq(`/vet-record/summary?petId=${OWNER.petId}`)).status).toBe(403);
  });
});

describe("deleting the pet", () => {
  it("still works, and its history goes with it", async () => {
    await apiReq("/vet-record/allergies", "POST", { petId: OWNER.petId, allergen: "Beef" });
    await apiReq("/health/medications", "POST", { petId: OWNER.petId, name: "Amoxicillin" });
    await raw`delete from pets where id = ${OWNER.petId}`;
    const [{ n }] = await raw`select count(*)::int as n from pet_record_changes`;
    expect(n).toBe(0);
  });

  it("deleting the author's account keeps the entry as a former member", async () => {
    authState.session = sessionFor(EDITOR.authUserId);
    await apiReq("/vet-record/allergies", "POST", { petId: OWNER.petId, allergen: "Beef" });
    authState.session = sessionFor(OWNER.authUserId);
    const { allergy } = await (await apiReq("/vet-record/allergies", "POST", { petId: OWNER.petId, allergen: "Corn" })).json();
    authState.session = sessionFor(EDITOR.authUserId);
    expect((await apiReq("/vet-record/allergies", "PATCH", { id: allergy.id, severity: "Mild" })).status).toBe(200);
    await raw`delete from pet_caregivers where grantee_user_id = ${EDITOR.profileId}`;
    await raw`delete from user_profiles where id = ${EDITOR.profileId}`;
    authState.session = sessionFor(OWNER.authUserId);
    const log = await changes();
    expect(log.map((c) => [c.action, c.actorKind, c.actorGone])).toEqual([
      ["edited", "family", true],
      ["added", "owner", false],
      ["added", "family", true],
    ]);
    // The foreign key cleared who edited it (the trigger does not put the deleted account back).
    const [row] = await raw`select updated_by_user_id from pet_allergies where id = ${allergy.id}`;
    expect(row.updated_by_user_id).toBeNull();
  });
});

describe("supabase/verify_0176.sql", () => {
  it("reads PASS on every row (8), with records written through the app", async () => {
    await apiReq("/vet-record/allergies", "POST", { petId: OWNER.petId, allergen: "Beef" });
    await apiReq("/health/medications", "POST", { petId: OWNER.petId, name: "Amoxicillin" });
    const file = path.resolve(MIGRATIONS_DIR, "..", "verify_0176.sql");
    const rows = await raw.unsafe(await readFile(file, "utf8"));
    expect(rows.length).toBe(8);
    for (const r of rows) expect(`${r.ord} ${r.check_name}: ${r.status} (${r.detail})`).toMatch(/: PASS \(/);
  });
});
