// 0180 — the change history shows each edit from what to what, can be searched and filtered, and an edit can be
// reverted; vaccines are edited in place from Historia clínica; a visit is reviewed once, then that review is updated.
// Through the REAL routes on real Postgres as pawpi_app (RLS on).

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inject } from "vitest";
import type { Sql } from "postgres";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { makeTestSql, resetDb, seedOwnerWithPet, seedUser, seedPetCaregiver, seedProvider, MIGRATIONS_DIR } from "./db";

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const OWNER = { authUserId: 1, profileId: 1, username: "owner_a", fullName: "Ana Owner", petId: 1, petName: "Mango" };
const EDITOR = { authUserId: 2, profileId: 2, username: "editor_e", fullName: "Eli Family" };
const OUT = { authUserId: 4, profileId: 4, username: "out_o" };

let raw: Sql;
let api: any;

const sessionFor = (authUserId: number) => ({ user: { id: authUserId } });
function apiReq(path: string, method = "GET", body?: unknown) {
  return api.request(path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}
const changes = async (qs = "") => {
  const res = await apiReq(`/vet-record/changes?petId=${OWNER.petId}${qs}`);
  expect(res.status).toBe(200);
  return (await res.json()).changes as any[];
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
afterEach(async () => { await resetDb(raw); authState.session = null; });

beforeEach(async () => {
  await seedOwnerWithPet(raw, OWNER);
  await seedUser(raw, EDITOR);
  await seedUser(raw, OUT);
  await seedPetCaregiver(raw, {
    id: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId,
    granteeUserId: EDITOR.profileId, role: "family", status: "active",
  });
  authState.session = sessionFor(OWNER.authUserId);
});

async function newLab() {
  const res = await apiReq("/vet-record/lab-results", "POST", {
    petId: OWNER.petId, testName: "Análisis de sangre", testDate: "2026-11-02", orderedBy: "Dra. Reyes",
  });
  expect(res.status).toBe(200);
  return (await res.json()).labResult;
}

describe("an edit shows what changed, from what to what", () => {
  it("ordered by: Dra. Reyes → Dra. Reyes Maria", async () => {
    const lab = await newLab();
    expect((await apiReq("/vet-record/lab-results", "PATCH", { id: lab.id, orderedBy: "Dra. Reyes Maria" })).status).toBe(200);
    const [edit] = await changes();
    expect(edit.action).toBe("edited");
    expect(edit.changedFields).toEqual(["ordered_by"]);
    expect(edit.changedValues).toEqual({ ordered_by: { old: "Dra. Reyes", new: "Dra. Reyes Maria" } });
    expect(edit.revertable).toBe(true);
  });

  it("adds and removals carry no values and cannot be reverted", async () => {
    await newLab();
    const [added] = await changes();
    expect(added.action).toBe("added");
    expect(added.changedValues).toBeNull();
    expect(added.revertable).toBe(false);
  });

  it("a very long value is named but not copied, and that edit cannot be reverted", async () => {
    const lab = await newLab();
    await apiReq("/vet-record/lab-results", "PATCH", { id: lab.id, results: "x".repeat(2500) });
    const [edit] = await changes();
    expect(edit.changedValues).toEqual({ results: { omitted: true } });
    expect(edit.revertable).toBe(false);
  });
});

describe("revert", () => {
  it("puts the old value back, and the revert is itself in the history", async () => {
    const lab = await newLab();
    await apiReq("/vet-record/lab-results", "PATCH", { id: lab.id, orderedBy: "Dra. Reyes Maria", testDate: "2026-11-03" });
    const [edit] = await changes();

    authState.session = sessionFor(EDITOR.authUserId); // family can revert what they could edit
    const res = await apiReq("/vet-record/changes/revert", "POST", { changeId: edit.id });
    expect(res.status).toBe(200);

    const [row] = await raw`select ordered_by, test_date::text as test_date from pet_lab_results where id = ${lab.id}`;
    expect(row).toEqual({ ordered_by: "Dra. Reyes", test_date: "2026-11-02" });
    const log = await changes();
    expect(log[0]).toMatchObject({ action: "edited", actorKind: "family" });
    expect(log[0].changedValues.ordered_by).toEqual({ old: "Dra. Reyes Maria", new: "Dra. Reyes" });
  });

  it("refuses, changing nothing, when the entry was edited again since", async () => {
    const lab = await newLab();
    await apiReq("/vet-record/lab-results", "PATCH", { id: lab.id, orderedBy: "Dra. Reyes Maria" });
    const [first] = await changes();
    await apiReq("/vet-record/lab-results", "PATCH", { id: lab.id, orderedBy: "Dr. Gómez" });
    const res = await apiReq("/vet-record/changes/revert", "POST", { changeId: first.id });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("changed_since");
    const [row] = await raw`select ordered_by from pet_lab_results where id = ${lab.id}`;
    expect(row.ordered_by).toBe("Dr. Gómez");
  });

  it("someone outside the family cannot revert", async () => {
    const lab = await newLab();
    await apiReq("/vet-record/lab-results", "PATCH", { id: lab.id, orderedBy: "Dra. Reyes Maria" });
    const [edit] = await changes();
    authState.session = sessionFor(OUT.authUserId);
    const res = await apiReq("/vet-record/changes/revert", "POST", { changeId: edit.id });
    expect([403, 404]).toContain(res.status);
    const [row] = await raw`select ordered_by from pet_lab_results where id = ${lab.id}`;
    expect(row.ordered_by).toBe("Dra. Reyes Maria");
  });

  it("a removal is not reverted from here", async () => {
    const lab = await newLab();
    await apiReq(`/vet-record/lab-results?id=${lab.id}`, "DELETE");
    const [removed] = await changes();
    const res = await apiReq("/vet-record/changes/revert", "POST", { changeId: removed.id });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("not_revertable");
  });
});

describe("search and filters", () => {
  it("narrows to one kind of record, one kind of change, or words", async () => {
    const lab = await newLab();
    await apiReq("/vet-record/lab-results", "PATCH", { id: lab.id, orderedBy: "Dra. Reyes Maria" });
    await apiReq("/vet-record/allergies", "POST", { petId: OWNER.petId, allergen: "Pollo" });

    expect((await changes()).length).toBe(3);
    expect((await changes("&type=allergy")).map((c) => c.recordLabel)).toEqual(["Pollo"]);
    expect((await changes("&action=edited")).length).toBe(1);
    expect((await changes("&q=maria")).map((c) => c.action)).toEqual(["edited"]); // found in what the edit changed
    expect((await changes("&q=pollo")).map((c) => c.recordType)).toEqual(["allergy"]); // found in the entry's name
    expect((await changes("&q=100%25")).length).toBe(0); // % is a letter, not a wildcard
    expect((await apiReq(`/vet-record/changes?petId=${OWNER.petId}&type=nope`)).status).toBe(400);
  });
});

describe("vaccines are corrected in place", () => {
  it("owner edits name, dates and lot; the history shows each change", async () => {
    const created = await apiReq("/pet-vaccinations", "POST", { petId: OWNER.petId, name: "Rabia", dateGiven: "2026-01-10" });
    expect(created.status).toBe(201);
    const { vaccination } = await created.json();
    const res = await apiReq("/pet-vaccinations", "PATCH", {
      id: vaccination.id, name: "Antirrábica", dateGiven: "2026-01-11", expiresOn: "2027-01-11", lot: "L-42",
    });
    expect(res.status).toBe(200);
    const v = (await res.json()).vaccination;
    expect(v.name).toBe("Antirrábica");
    expect(v.lot).toBe("L-42");
    const [edit] = await changes("&type=vaccination");
    expect(edit.changedValues.name).toEqual({ old: "Rabia", new: "Antirrábica" });
    expect(edit.revertable).toBe(true);
  });

  it("a vaccine a vet added stays the vet's, but its reminder can still be switched", async () => {
    await seedProvider(raw, { providerId: 50, ownerUserProfileId: OUT.profileId, slug: "clinic", status: "published" });
    const [vax] = await raw`
      insert into pet_vaccinations (pet_id, owner_user_id, name, date_given, added_by_provider_id)
      values (${OWNER.petId}, ${OWNER.profileId}, 'Rabia', '2026-01-10', 50) returning id
    `;
    const res = await apiReq("/pet-vaccinations", "PATCH", { id: vax.id, name: "Otra" });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("vet_entry");
    expect((await apiReq("/pet-vaccinations", "PATCH", { id: vax.id, reminderEnabled: true })).status).toBe(200);
  });
});

describe("one review per visit, shown and updated", () => {
  const VISIT = 900;
  const OTHER_VISIT = 901;
  beforeEach(async () => {
    await seedProvider(raw, { providerId: 60, ownerUserProfileId: OUT.profileId, slug: "vet-norte", status: "published" });
    for (const [id, date] of [[VISIT, "2026-10-01"], [OTHER_VISIT, "2026-11-01"]] as const) {
      await raw`
        insert into vet_appointments (id, pet_id, owner_user_id, provider_id, title, appointment_date, appointment_time, status, source)
        values (${id}, ${OWNER.petId}, ${OWNER.profileId}, 60, 'Control', ${date}, '10:00', 'completed', 'owner')
      `;
    }
  });

  it("a second review of the same visit is refused with the first; updating it changes it in place", async () => {
    const mine0 = await (await apiReq(`/providers/60/reviews?appointmentId=${OTHER_VISIT}`)).json();
    expect(mine0.review).toBeNull();

    const first = await apiReq("/providers/60/reviews", "POST", { rating: 4, body: "Muy bien", appointment_id: OTHER_VISIT });
    expect(first.status).toBe(201);
    const { review } = await first.json();
    expect(review.appointment_id).toBe(OTHER_VISIT); // the visit that was tapped, not the oldest one

    const again = await apiReq("/providers/60/reviews", "POST", { rating: 1, appointment_id: OTHER_VISIT });
    expect(again.status).toBe(409);
    const body = await again.json();
    expect(body.code).toBe("already_reviewed");
    expect(body.review).toMatchObject({ id: review.id, rating: 4, body: "Muy bien" });

    const mine = await (await apiReq(`/providers/60/reviews?appointmentId=${OTHER_VISIT}`)).json();
    expect(mine.review).toMatchObject({ id: review.id, rating: 4 });

    const upd = await apiReq("/providers/60/reviews", "PATCH", { review_id: review.id, rating: 5, body: "Excelente" });
    expect(upd.status).toBe(200);
    const rows = await raw`select rating, body from provider_reviews where provider_id = 60`;
    expect(rows).toEqual([{ rating: 5, body: "Excelente" }]);
  });

  it("only the author can update a review", async () => {
    const { review } = await (await apiReq("/providers/60/reviews", "POST", { rating: 4, appointment_id: VISIT })).json();
    authState.session = sessionFor(EDITOR.authUserId);
    const res = await apiReq("/providers/60/reviews", "PATCH", { review_id: review.id, rating: 1 });
    expect(res.status).toBe(404);
    const [row] = await raw`select rating from provider_reviews where id = ${review.id}`;
    expect(row.rating).toBe(4);
  });
});

describe("supabase/verify_0180.sql", () => {
  it("reads PASS on every row (6)", async () => {
    const file = path.resolve(MIGRATIONS_DIR, "..", "verify_0180.sql");
    const rows = await raw.unsafe(await readFile(file, "utf8"));
    expect(rows.length).toBe(6);
    for (const r of rows) expect(`${r.ord} ${r.check_name}: ${r.status} (${r.detail})`).toMatch(/: PASS \(/);
  });
});
