// Migration 0218 — the General Check's eight areas into the anonymous pet insights, proven on real Postgres.
//
// Tats (2026-12-17) asked for the shape of question "when do small dog owners start to see the dogs' teeth falling out".
// PawPi already records it area by area; 0218 is what carries it into the aggregates. What these tests hold:
//
//  - share_area_changed is the share of the pets whose owner LOOKED at that area, not of every pet.
//  - the cells carry breed, age band and size band, so the question can be asked of small dogs of a breed at an age.
//  - the k floor of 10 DISTINCT OWNERS applies to the new cells too, and an opt-out takes an owner out of the next refresh.
//  - the owner's OWN WORDS never enter: a check that fills only the free-text columns contributes nothing, and an
//    invented area or finding is dropped rather than counted.
//  - verify_0218.sql reads PASS on every row.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { Sql } from 'postgres';
import { makeTestSql, resetDb } from './db';
import { MIGRATIONS_DIR } from './migrate';

let raw: Sql;

beforeAll(() => { raw = makeTestSql(); });
afterAll(async () => { await raw.end(); });
afterEach(async () => { await resetDb(raw); });

const MONTH = '2026-11-01';
const IN_MONTH = '2026-11-15T12:00:00Z';

const AREAS = ['eyes', 'ears', 'teeth', 'skin', 'paws', 'face', 'mood', 'energy'] as const;

/** One general check per owner: `areas` is the coded jsonb the app writes. */
function areasJson(changed: string[], findings: string[] = []) {
  const out: Record<string, unknown> = {};
  for (const area of AREAS) {
    const isChanged = changed.includes(area);
    out[area] = { status: isChanged ? 'changed' : 'usual', changes: isChanged ? findings : [], notes: '', photos: [] };
  }
  return out;
}

/**
 * n owners, each with one dog of `breed` weighing `kg`, who logged ONE general check in MONTH.
 * `changed` names the areas marked changed; `findings` the coded findings attached to them.
 */
async function seedChecks(
  n: number,
  opts: { breed?: string; kg?: number; birthday?: string; changed?: string[]; findings?: string[]; areas?: Record<string, unknown> } = {},
) {
  const { breed = 'Poodle', kg = 8, birthday = '2018-03-01', changed = ['teeth'], findings = ['bad_smell'], areas } = opts;
  for (let i = 1; i <= n; i++) {
    await raw`insert into auth_users (id, name, email) values (${i}, ${'u' + i}, ${'u' + i + '@example.com'})`;
    await raw`insert into user_profiles (id, auth_user_id, username, onboarding_completed)
              values (${i}, ${i}, ${'u' + i}, true)`;
    await raw`insert into pets (id, owner_user_id, name, species, breed, birthday)
              values (${i}, ${i}, ${'Pet' + i}, 'dog', ${breed}, ${birthday})`;
    await raw`insert into health_weight_logs (pet_id, owner_user_id, logged_at, weight, weight_unit)
              values (${i}, ${i}, ${IN_MONTH}, ${kg}, 'kg')`;
    await raw`insert into health_general_checks (pet_id, owner_user_id, logged_at, areas)
              values (${i}, ${i}, ${IN_MONTH}, ${raw.json((areas ?? areasJson(changed, findings)) as never)})`;
  }
}

const refresh = async () => (await raw`select app_refresh_insights(${MONTH}::date) as n`)[0].n as number;
const cell = async (dims: object, metric: string) =>
  (await raw`select value::float8 as v, sample_pets, sample_owners from insights_aggregates
             where dataset = 'pet_health' and period_month = ${MONTH}
               and dims = ${raw.json(dims as never)} and metric = ${metric}`)[0];
const areaCells = async () =>
  (await raw`select count(*)::int as n from insights_aggregates
             where period_month = ${MONTH} and (dims ? 'area' or dims ? 'finding')`)[0].n as number;

describe('0218 the checked areas become cells', () => {
  it('answers the question it was built for: small dogs of a breed, at an age, with a changed mouth', async () => {
    await seedChecks(12, { breed: 'Poodle', kg: 8, birthday: '2018-03-01' });
    await refresh();

    // 8 kg is the "small" band; born 2018 is the 8_10 band at this month.
    expect((await cell({ species: 'dog', size_band: 'small', area: 'teeth' }, 'share_area_changed')).v).toBe(1);
    const byBreedAndAge = await cell({ species: 'dog', breed: 'poodle', age_band: '8_10', area: 'teeth' }, 'share_area_changed');
    expect(byBreedAndAge.v).toBe(1);
    expect(byBreedAndAge.sample_owners).toBe(12);

    // An area the same owners looked at and found usual reads 0, not missing.
    expect((await cell({ species: 'dog', area: 'eyes' }, 'share_area_changed')).v).toBe(0);

    // And the finding itself, so "a changed mouth" can be read as "bad smell".
    expect((await cell({ species: 'dog', finding: 'bad_smell' }, 'pets_with_finding')).v).toBe(12);
  });

  it('the share is of the pets whose owner LOOKED at that area, not of every pet', async () => {
    // Ten owners check the teeth; six of them find a change.
    for (let i = 1; i <= 10; i++) {
      await raw`insert into auth_users (id, name, email) values (${i}, ${'u' + i}, ${'u' + i + '@example.com'})`;
      await raw`insert into user_profiles (id, auth_user_id, username, onboarding_completed) values (${i}, ${i}, ${'u' + i}, true)`;
      await raw`insert into pets (id, owner_user_id, name, species, breed, birthday)
                values (${i}, ${i}, ${'Pet' + i}, 'dog', 'Poodle', '2018-03-01')`;
      await raw`insert into health_general_checks (pet_id, owner_user_id, logged_at, areas)
                values (${i}, ${i}, ${IN_MONTH}, ${raw.json({ teeth: { status: i <= 6 ? 'changed' : 'usual', changes: [] } } as never)})`;
    }
    await refresh();
    const c = await cell({ species: 'dog', area: 'teeth' }, 'share_area_changed');
    expect(c.v).toBeCloseTo(0.6, 4);
    expect(c.sample_pets).toBe(10);
  });
});

describe('0218 the floor and the opt-out hold for the new cells', () => {
  it('nine owners write nothing at all; the tenth brings the cells back', async () => {
    await seedChecks(9);
    await refresh();
    expect(await areaCells()).toBe(0);

    await seedChecks(0); // no-op, keeps the helper honest
    const i = 10;
    await raw`insert into auth_users (id, name, email) values (${i}, ${'u' + i}, ${'u' + i + '@example.com'})`;
    await raw`insert into user_profiles (id, auth_user_id, username, onboarding_completed) values (${i}, ${i}, ${'u' + i}, true)`;
    await raw`insert into pets (id, owner_user_id, name, species, breed, birthday)
              values (${i}, ${i}, ${'Pet' + i}, 'dog', 'Poodle', '2018-03-01')`;
    await raw`insert into health_general_checks (pet_id, owner_user_id, logged_at, areas)
              values (${i}, ${i}, ${IN_MONTH}, ${raw.json(areasJson(['teeth'], ['bad_smell']) as never)})`;
    await refresh();
    expect((await cell({ species: 'dog', area: 'teeth' }, 'share_area_changed')).sample_owners).toBe(10);
  });

  it('an owner who opted out drops out of the next refresh, taking the cell below the floor with them', async () => {
    await seedChecks(10);
    await refresh();
    expect(await areaCells()).toBeGreaterThan(0);

    await raw`insert into insights_consents (owner_user_id, opted_in, consent_version, source)
              values (1, false, '2026-12-17', 'settings')`;
    await refresh();
    expect(await areaCells()).toBe(0);
  });
});

describe('0218 the owner\'s own words never enter', () => {
  it('a check that fills only the free-text columns contributes nothing', async () => {
    // Ten owners, each with a check carrying ONLY the per-area text columns, in two languages.
    for (let i = 1; i <= 10; i++) {
      await raw`insert into auth_users (id, name, email) values (${i}, ${'u' + i}, ${'u' + i + '@example.com'})`;
      await raw`insert into user_profiles (id, auth_user_id, username, onboarding_completed) values (${i}, ${i}, ${'u' + i}, true)`;
      await raw`insert into pets (id, owner_user_id, name, species, breed, birthday)
                values (${i}, ${i}, ${'Pet' + i}, 'dog', 'Poodle', '2018-03-01')`;
      await raw`insert into health_general_checks (pet_id, owner_user_id, logged_at, teeth_status, energy, mood, notes)
                values (${i}, ${i}, ${IN_MONTH}, 'se le cae un diente', 'alta', 'juguetón', 'free text the owner typed')`;
    }
    await refresh();
    expect(await areaCells()).toBe(0);
    const anyText = await raw`select count(*)::int as n from insights_aggregates
                              where dims::text ilike '%diente%' or dims::text ilike '%alta%'
                                 or dims::text ilike '%jugue%' or dims::text ilike '%free text%'`;
    expect(anyText[0].n).toBe(0);
  });

  it('an area or a finding PawPi does not define is dropped, never counted', async () => {
    await seedChecks(11, {
      areas: {
        teeth: { status: 'changed', changes: ['bad_smell', 'made_up_finding', "'; drop table pets; --"] },
        invented_area: { status: 'changed', changes: ['redness'] },
      },
    });
    await refresh();
    const areas = await raw`select distinct dims->>'area' as area from insights_aggregates
                            where period_month = ${MONTH} and metric = 'share_area_changed'`;
    expect(areas.map((r) => r.area)).toEqual(['teeth']);
    const findings = await raw`select distinct dims->>'finding' as finding from insights_aggregates
                               where period_month = ${MONTH} and metric = 'pets_with_finding'`;
    expect(findings.map((r) => r.finding)).toEqual(['bad_smell']);
    // The pets table is still there, which the previous assertion would not have caught on its own.
    expect((await raw`select count(*)::int as n from pets`)[0].n).toBe(11);
  });
});

describe('0218 verify script', () => {
  it('verify_0218.sql reads PASS on every row', async () => {
    const sqlText = readFileSync(join(MIGRATIONS_DIR, '..', 'verify_0218.sql'), 'utf8');
    const rows = (await raw.unsafe(sqlText)) as unknown as Array<{ ord: number; check_name: string; status: string }>;
    expect(rows.length).toBeGreaterThanOrEqual(7);
    expect(rows.filter((r) => r.status !== 'PASS').map((r) => `${r.ord} ${r.check_name}`)).toEqual([]);
  });
});
