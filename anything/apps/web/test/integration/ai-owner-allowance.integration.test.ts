// The shared AI allowance of a pet's OWNER (utils/aiPayer.js), on the real tables acting AS pawpi_app through the real
// request context: invited family members draw from the owner's allowance, so extra accounts add nothing; a stranger
// naming someone else's pet is never charged to that owner (and charges them nothing).

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inject } from "vitest";
import type { Sql } from "postgres";
import { makeTestSql, resetDb, seedOwnerWithPet, seedUser, seedPetCaregiver } from "./db";

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const OWNER = { authUserId: 1, profileId: 1, username: "owner", petId: 1, petName: "Rex" };
const FAM1 = { authUserId: 2, profileId: 2, username: "fam1" };
const FAM2 = { authUserId: 3, profileId: 3, username: "fam2" };
const STRANGER = { authUserId: 4, profileId: 4, username: "stranger", petId: 4, petName: "Coco" };

let raw: Sql;
let appSql: any;
let charge: (caller: { authUserId: number; profileId: number }, petIds?: number[]) => Promise<Response | null>;
let RATE_LIMITS: any;
let savedLimit: number;

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject("TEST_DATABASE_URL"));
  url.username = "pawpi_app";
  url.password = "pawpi_app";
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = "disable";
  appSql = (await import("@/app/api/utils/sql")).default;
  ({ RATE_LIMITS } = await import("@/app/api/utils/rateLimit"));
  const { withRequestContext } = await import("@/app/api/utils/requestContext");
  const { enforceAiOwnerLimit } = await import("@/app/api/utils/aiPayer");
  const wrapped = withRequestContext(async (request: Request, { callerId, petIds }: any) =>
    enforceAiOwnerLimit("smart_entry_answer", request, callerId, petIds),
  );
  charge = (caller, petIds = []) => {
    authState.session = { user: { id: caller.authUserId }, expires: "9999999999" };
    return wrapped(new Request("http://localhost/api/smart-entry/answer", { method: "POST" }), {
      callerId: caller.profileId,
      petIds,
    });
  };
  savedLimit = RATE_LIMITS.smart_entry_answer_owner_daily.limit;
  RATE_LIMITS.smart_entry_answer_owner_daily.limit = 3;
});

afterAll(async () => {
  RATE_LIMITS.smart_entry_answer_owner_daily.limit = savedLimit;
  await appSql.end?.();
  await raw.end();
});

beforeEach(async () => {
  await seedOwnerWithPet(raw, OWNER);
  await seedUser(raw, FAM1);
  await seedUser(raw, FAM2);
  await seedOwnerWithPet(raw, STRANGER);
  await seedPetCaregiver(raw, { id: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId, granteeUserId: FAM1.profileId });
  await seedPetCaregiver(raw, { id: 2, petId: OWNER.petId, ownerUserId: OWNER.profileId, granteeUserId: FAM2.profileId });
});

afterEach(async () => {
  await resetDb(raw);
});

const hits = async (subject: string) =>
  (await raw`select coalesce(sum(hits), 0)::int as n from rate_limit_hits
             where bucket = 'smart_entry_answer_owner_daily' and subject = ${subject}`)[0].n;

describe("shared owner allowance", () => {
  it("the owner and two invited members share ONE allowance: the 4th call of the family is refused", async () => {
    expect(await charge(OWNER, [OWNER.petId])).toBeNull();
    expect(await charge(FAM1, [OWNER.petId])).toBeNull();
    expect(await charge(FAM2)).toBeNull(); // no pet named: an invited member with no dog of their own → the owner pays
    const refused = await charge(FAM1, [OWNER.petId]);
    expect(refused?.status).toBe(429);
    expect(await hits(`owner:${OWNER.profileId}`)).toBeGreaterThanOrEqual(3);
  });

  it("a stranger naming the owner's pet is charged to themselves, never to the owner", async () => {
    expect(await charge(STRANGER, [OWNER.petId])).toBeNull();
    expect(await hits(`owner:${OWNER.profileId}`)).toBe(0);
    expect(await hits(`owner:${STRANGER.profileId}`)).toBe(1);
  });

  it("a revoked member no longer draws from the owner", async () => {
    await raw`update pet_caregivers set status = 'revoked' where id = 1`;
    expect(await charge(FAM1, [OWNER.petId])).toBeNull();
    expect(await hits(`owner:${OWNER.profileId}`)).toBe(0);
    expect(await hits(`owner:${FAM1.profileId}`)).toBe(1);
  });
});
