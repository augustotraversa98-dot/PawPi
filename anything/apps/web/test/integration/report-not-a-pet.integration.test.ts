// Migration 0185 — "This isn't a pet" report reason + community auto-hide, proven AS pawpi_app.
//   • 'not_a_pet' is a valid content_reports.reason (old reasons still pass, junk still fails).
//   • 3 DISTINCT reporters (author excluded) with an OPEN not_a_pet report hide the post
//     (hidden_at + auto_hidden_at); 2 do not; other reasons never auto-hide.
//   • A moderator's Dismiss on an auto-hidden post restores it and dismisses the sibling reports.
//   • A moderator's Remove keeps it hidden for good (a later Dismiss of another report can't restore it).
//   • A post a moderator hid directly is never restored by a Dismiss.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb, seedOwnerWithPet, seedPost } from './db';

const AUTHOR = { authUserId: 1, profileId: 1, username: 'author', petId: 1, petName: 'Rex' };
const R1 = { authUserId: 2, profileId: 2, username: 'r1', petId: 2, petName: 'Bella' };
const R2 = { authUserId: 3, profileId: 3, username: 'r2', petId: 3, petName: 'Coco' };
const R3 = { authUserId: 4, profileId: 4, username: 'r3', petId: 4, petName: 'Duke' };
const ADMIN = { authUserId: 5, profileId: 5, username: 'admin', petId: 5, petName: 'Max' };
const POST_ID = 10;

let raw: Sql;
let app: Sql;

function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx);
  });
}

async function report(userId: number, reason: string, targetId = POST_ID): Promise<number> {
  const rows = await asApp(userId, (tx) => tx`
    insert into content_reports (reporter_user_id, target_type, target_id, reason)
    values (${userId}, 'post', ${targetId}, ${reason})
    returning id
  `);
  return rows[0].id;
}

async function post(): Promise<{ hidden_at: Date | null; auto_hidden_at: Date | null }> {
  const rows = await raw`select hidden_at, auto_hidden_at from posts where id = ${POST_ID}`;
  return rows[0] as any;
}

async function statuses(): Promise<string[]> {
  const rows = await raw`select status from content_reports where target_id = ${POST_ID} order by id`;
  return rows.map((r: any) => r.status);
}

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  app = postgres({
    host: url.hostname,
    port: Number(url.port),
    database: url.pathname.replace(/^\//, ''),
    username: 'pawpi_app',
    password: 'pawpi_app',
    max: 1,
    onnotice: () => {},
  });
});

afterAll(async () => {
  await app.end();
  await raw.end();
});

afterEach(async () => {
  await resetDb(raw);
});

beforeEach(async () => {
  for (const u of [AUTHOR, R1, R2, R3, ADMIN]) await seedOwnerWithPet(raw, u);
  await raw`update user_profiles set role = 'admin' where id = ${ADMIN.profileId}`;
  await seedPost(raw, { postId: POST_ID, userId: AUTHOR.profileId, petId: AUTHOR.petId });
});

describe('0185 — not_a_pet reason', () => {
  it('accepts not_a_pet and the old reasons; still rejects an unknown reason', async () => {
    await report(R1.profileId, 'not_a_pet');
    await report(R2.profileId, 'spam');
    await expect(report(R3.profileId, 'not_a_dog')).rejects.toThrow(/content_reports_reason_check/);
  });
});

describe('0185 — community auto-hide', () => {
  it('two distinct reporters do not hide the post; the third does', async () => {
    await report(R1.profileId, 'not_a_pet');
    await report(R2.profileId, 'not_a_pet');
    expect((await post()).hidden_at).toBeNull();
    await report(R3.profileId, 'not_a_pet');
    const p = await post();
    expect(p.hidden_at).not.toBeNull();
    expect(p.auto_hidden_at).not.toBeNull();
    expect(await statuses()).toEqual(['open', 'open', 'open']); // still in the moderation queue
  });

  it('the same reporter three times counts once', async () => {
    await report(R1.profileId, 'not_a_pet');
    await report(R1.profileId, 'not_a_pet');
    await report(R1.profileId, 'not_a_pet');
    expect((await post()).hidden_at).toBeNull();
  });

  it("the author's own report does not count", async () => {
    await report(AUTHOR.profileId, 'not_a_pet');
    await report(R1.profileId, 'not_a_pet');
    await report(R2.profileId, 'not_a_pet');
    expect((await post()).hidden_at).toBeNull();
  });

  it('other reasons never auto-hide', async () => {
    await report(R1.profileId, 'spam');
    await report(R2.profileId, 'spam');
    await report(R3.profileId, 'other');
    expect((await post()).hidden_at).toBeNull();
  });

  it('a hidden post disappears from the public feed query', async () => {
    for (const u of [R1, R2, R3]) await report(u.profileId, 'not_a_pet');
    const visible = await asApp(R1.profileId, (tx) => tx`
      select id from posts where id = ${POST_ID} and hidden_at is null
    `);
    expect(visible).toHaveLength(0);
  });
});

describe('0185 — moderator decisions', () => {
  it('Dismiss restores an auto-hidden post and dismisses its other not_a_pet reports', async () => {
    const first = await report(R1.profileId, 'not_a_pet');
    await report(R2.profileId, 'not_a_pet');
    await report(R3.profileId, 'not_a_pet');
    await asApp(ADMIN.profileId, (tx) => tx`select app_admin_action_report(${first}, 'dismiss', false)`);
    const p = await post();
    expect(p.hidden_at).toBeNull();
    expect(p.auto_hidden_at).toBeNull();
    expect(await statuses()).toEqual(['dismissed', 'dismissed', 'dismissed']);
  });

  it('Remove keeps it hidden; a later Dismiss of another report does not restore it', async () => {
    const first = await report(R1.profileId, 'not_a_pet');
    await report(R2.profileId, 'not_a_pet');
    await report(R3.profileId, 'not_a_pet');
    await asApp(ADMIN.profileId, (tx) => tx`select app_admin_action_report(${first}, 'remove', false)`);
    let p = await post();
    expect(p.hidden_at).not.toBeNull();
    expect(p.auto_hidden_at).toBeNull();
    expect(await statuses()).toEqual(['actioned', 'actioned', 'actioned']);

    const late = await report(ADMIN.profileId, 'spam');
    await asApp(ADMIN.profileId, (tx) => tx`select app_admin_action_report(${late}, 'dismiss', false)`);
    p = await post();
    expect(p.hidden_at).not.toBeNull();
  });

  it('Dismiss never restores a post a moderator hid directly', async () => {
    const r = await report(R1.profileId, 'not_a_pet');
    await asApp(ADMIN.profileId, (tx) => tx`select app_moderate_hide('post', ${POST_ID})`);
    await raw`update content_reports set status = 'open' where id = ${r}`;
    await asApp(ADMIN.profileId, (tx) => tx`select app_admin_action_report(${r}, 'dismiss', false)`);
    expect((await post()).hidden_at).not.toBeNull();
  });

  it('a non-admin still cannot change report status directly (no UPDATE policy)', async () => {
    const r = await report(R1.profileId, 'not_a_pet');
    const updated = await asApp(R1.profileId, (tx) => tx`
      update content_reports set status = 'dismissed' where id = ${r} returning id
    `);
    expect(updated).toHaveLength(0);
  });
});
