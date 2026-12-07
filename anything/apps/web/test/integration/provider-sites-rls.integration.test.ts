// RLS — provider_sites (PawPi Sites, migration 0173), proven on the REAL table acting AS pawpi_app.
//   SELECT — active staff of the provider (draft or live) OR, with NO identity in scope, a LIVE site of a
//            PUBLISHED provider (the public /sitio/<slug> page).
//   INSERT/UPDATE/DELETE — owner|admin of the provider only.
// Plus the table's own checks (status, theme, WhatsApp shape) and one row per provider.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MIGRATIONS_DIR, makeTestSql, resetDb, seedUser, seedProvider, seedStaff } from './db';

const OWNER = { authUserId: 10, profileId: 10, username: 'site_owner' };
const STAFF = { authUserId: 11, profileId: 11, username: 'site_staff' };
const OUTSIDER = { authUserId: 12, profileId: 12, username: 'site_outsider' };
const P1 = 1;

let raw: Sql;
let app: Sql;

function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx);
  });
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
  await seedUser(raw, OWNER);
  await seedUser(raw, STAFF);
  await seedUser(raw, OUTSIDER);
  await seedProvider(raw, { providerId: P1, ownerUserProfileId: OWNER.profileId, slug: 'northside', status: 'published' });
  await seedStaff(raw, { providerId: P1, userProfileId: OWNER.profileId, role: 'owner' });
  await seedStaff(raw, { providerId: P1, userProfileId: STAFF.profileId, role: 'staff' });
});

const upsert = (tx: Sql, status = 'draft') => tx`
  insert into provider_sites (provider_id, status, theme) values (${P1}, ${status}, 'calido')
  on conflict (provider_id) do update set status = excluded.status
  returning id, status
`;

describe('provider_sites writes', () => {
  it('the owner can create and update the site', async () => {
    const rows = await asApp(OWNER.profileId, (tx) => upsert(tx));
    expect(rows[0].status).toBe('draft');
    const live = await asApp(OWNER.profileId, (tx) => upsert(tx, 'live'));
    expect(live[0].status).toBe('live');
  });

  it('plain staff and outsiders cannot write', async () => {
    await expect(asApp(STAFF.profileId, (tx) => upsert(tx))).rejects.toThrow(/row-level security/);
    await expect(asApp(OUTSIDER.profileId, (tx) => upsert(tx))).rejects.toThrow(/row-level security/);
    await expect(asApp(null, (tx) => upsert(tx))).rejects.toThrow(/row-level security/);
  });
});

describe('provider_sites reads', () => {
  it('staff see a draft; the public and outsiders do not', async () => {
    await raw`insert into provider_sites (provider_id, status) values (${P1}, 'draft')`;
    expect(await asApp(STAFF.profileId, (tx) => tx`select id from provider_sites`)).toHaveLength(1);
    expect(await asApp(OUTSIDER.profileId, (tx) => tx`select id from provider_sites`)).toHaveLength(0);
    expect(await asApp(null, (tx) => tx`select id from provider_sites`)).toHaveLength(0);
  });

  it('a live site of a published provider is public (no identity)', async () => {
    await raw`insert into provider_sites (provider_id, status) values (${P1}, 'live')`;
    const rows = await asApp(
      null,
      (tx) => tx`
        select p.slug, s.status from providers p join provider_sites s on s.provider_id = p.id
        where p.slug = 'northside' and p.status = 'published' and s.status = 'live'
      `,
    );
    expect(rows).toEqual([{ slug: 'northside', status: 'live' }]);
  });

  it('a live site of a DRAFT provider stays hidden', async () => {
    await raw`update providers set status = 'draft' where id = ${P1}`;
    await raw`insert into provider_sites (provider_id, status) values (${P1}, 'live')`;
    expect(await asApp(null, (tx) => tx`select id from provider_sites`)).toHaveLength(0);
  });
});

describe('provider_sites checks', () => {
  it('rejects an unknown theme, a bad WhatsApp and a second row', async () => {
    await expect(raw`insert into provider_sites (provider_id, theme) values (${P1}, 'neon')`).rejects.toThrow();
    await expect(raw`insert into provider_sites (provider_id, whatsapp) values (${P1}, 'abc')`).rejects.toThrow();
    await raw`insert into provider_sites (provider_id, whatsapp) values (${P1}, '+5491112345678')`;
    await expect(raw`insert into provider_sites (provider_id) values (${P1})`).rejects.toThrow();
  });
});

// The statements the route and the public loader issue (src/app/api/providers/[id]/site/route.js,
// src/lib/sites/load.js), run AS pawpi_app on the real schema: parameter types, columns and RLS all hold.
describe('route + loader statements', () => {
  const routeUpsert = (tx: Sql, values: Record<string, string | null>) => {
    const has = (k: string) => k in values;
    const v = { theme: null, tagline: null, about: null, whatsapp: null, status: null, ...values };
    return tx`
      INSERT INTO provider_sites (provider_id, theme, tagline, about, whatsapp, status, published_at)
      VALUES (
        ${P1}, ${v.theme ?? 'calido'}, ${v.tagline}, ${v.about}, ${v.whatsapp}, ${v.status ?? 'draft'},
        CASE WHEN ${v.status}::text = 'live' THEN now() END
      )
      ON CONFLICT (provider_id) DO UPDATE SET
        theme = CASE WHEN ${has('theme')}::boolean THEN EXCLUDED.theme ELSE provider_sites.theme END,
        tagline = CASE WHEN ${has('tagline')}::boolean THEN EXCLUDED.tagline ELSE provider_sites.tagline END,
        about = CASE WHEN ${has('about')}::boolean THEN EXCLUDED.about ELSE provider_sites.about END,
        whatsapp = CASE WHEN ${has('whatsapp')}::boolean THEN EXCLUDED.whatsapp ELSE provider_sites.whatsapp END,
        status = CASE WHEN ${has('status')}::boolean THEN EXCLUDED.status ELSE provider_sites.status END,
        published_at = CASE
          WHEN ${has('status')}::boolean AND EXCLUDED.status = 'live' AND provider_sites.status <> 'live' THEN now()
          ELSE provider_sites.published_at
        END,
        updated_at = now()
    `;
  };

  it('partial upserts change only the keys sent, and going live stamps published_at', async () => {
    await asApp(OWNER.profileId, (tx) => routeUpsert(tx, { tagline: 'Hola' }));
    await asApp(OWNER.profileId, (tx) => routeUpsert(tx, { theme: 'clinico' }));
    let [row] = await raw`select theme, tagline, status, published_at from provider_sites`;
    expect(row).toMatchObject({ theme: 'clinico', tagline: 'Hola', status: 'draft', published_at: null });
    await asApp(OWNER.profileId, (tx) => routeUpsert(tx, { status: 'live' }));
    [row] = await raw`select theme, tagline, status, published_at from provider_sites`;
    expect(row.status).toBe('live');
    expect(row.tagline).toBe('Hola');
    expect(row.published_at).not.toBeNull();
  });

  it('the public loader reads a live site with no identity', async () => {
    await raw`insert into provider_sites (provider_id, status, tagline) values (${P1}, 'live', 'Hola')`;
    await raw`insert into provider_services (provider_id, name, price_cents) values (${P1}, 'Consulta', 2500000)`;
    const rows = await asApp(
      null,
      (tx) => tx`
        SELECT
          p.id, p.slug, p.name,
          (SELECT ROUND(AVG(r.rating)::numeric, 1) FROM provider_reviews r WHERE r.provider_id = p.id AND r.hidden_at IS NULL) AS avg_rating,
          (SELECT COUNT(*)::int FROM provider_reviews r WHERE r.provider_id = p.id AND r.hidden_at IS NULL) AS review_count,
          s.status AS site_status, s.theme, s.tagline, s.about, s.whatsapp
        FROM providers p
        JOIN provider_sites s ON s.provider_id = p.id
        WHERE p.slug = 'northside' AND p.status = 'published' AND s.status = 'live'
      `,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ slug: 'northside', tagline: 'Hola', review_count: 0 });
    const content = await asApp(null, async (tx) => [
      await tx`SELECT name, address, lat, lng, hours_json, phone FROM provider_locations WHERE provider_id = ${P1}`,
      await tx`SELECT id, name, description, duration_min, price_cents FROM provider_services
               WHERE provider_id = ${P1} AND active = true ORDER BY is_featured DESC, sort_order ASC, created_at ASC LIMIT 60`,
      await tx`SELECT id, name, description, image_urls[1] AS image_url, price_cents, currency FROM shop_products
               WHERE provider_id = ${P1} AND active = true AND is_rx = false ORDER BY is_featured DESC, sort_order ASC, created_at ASC LIMIT 24`,
      await tx`SELECT rating, body, created_at FROM provider_reviews
               WHERE provider_id = ${P1} AND hidden_at IS NULL AND body IS NOT NULL AND body <> '' ORDER BY created_at DESC LIMIT 6`,
    ]);
    expect(content[1]).toHaveLength(1);
  });
});

describe('verify_0173.sql', () => {
  it('reads PASS on every row', async () => {
    const rows = await raw.unsafe(readFileSync(join(MIGRATIONS_DIR, '..', 'verify_0173.sql'), 'utf8'));
    expect(rows.length).toBe(5);
    for (const row of rows) expect(row.status, row.check_name).toBe('PASS');
  });
});
