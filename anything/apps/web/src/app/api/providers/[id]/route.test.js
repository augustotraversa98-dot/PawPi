import { describe, it, expect, vi, beforeEach } from 'vitest';

// GET/PATCH /api/providers/[id] — read one (any active staff) and profile update
// (owner|admin). auth(), `sql`, and the providerAuth chokepoint are mocked at the
// module boundary. requireProviderRole is the authorization gate: a rejection
// stands in for "not authorized" (no membership, wrong role, or — for a
// cross-provider call — staff of a different provider).

import { GET, PATCH } from './route';
import { auth } from '@/auth';
import sql from '@/app/api/utils/sql';
import { requireProviderRole } from '@/app/api/utils/providerAuth';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/app/api/utils/sql', () => {
  const fn = vi.fn();
  fn.unsafe = vi.fn();
  return { default: fn };
});
vi.mock('@/app/api/utils/providerAuth', () => ({
  requireProviderRole: vi.fn(),
  ALL_PROVIDER_ROLES: ['owner', 'admin', 'staff', 'vet'],
}));

const SESSION = { user: { id: 42 }, expires: '9999999999' };
const PROFILE_ROW = { id: 7, auth_user_id: 42 };
const PARAMS = { params: { id: '100' } };

const forbidden = () => Object.assign(new Error('Not authorized for this provider'), { status: 403 });

const patchReq = (body) =>
  new Request('http://localhost/api/providers/100', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('GET /api/providers/[id]', () => {
  it('anonymous → 401', async () => {
    auth.mockResolvedValue(undefined);
    const res = await GET(new Request('http://localhost/api/providers/100'), PARAMS);
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it('non-staff → 403', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]); // profile lookup
    requireProviderRole.mockRejectedValue(forbidden());

    const res = await GET(new Request('http://localhost/api/providers/100'), PARAMS);

    expect(res.status).toBe(403);
    // Membership was checked with the read-all role set.
    expect(requireProviderRole).toHaveBeenCalledWith('100', 7, ['owner', 'admin', 'staff', 'vet']);
  });

  it('active staff → returns the provider, its staff list, and its capabilities[]', async () => {
    auth.mockResolvedValue(SESSION);
    const PROVIDER = { id: 100, name: 'Happy Paws', status: 'draft' };
    const STAFF = [{ id: 1, role: 'owner', status: 'active' }];
    sql
      .mockResolvedValueOnce([PROFILE_ROW]) // profile lookup
      .mockResolvedValueOnce([PROVIDER]) // provider row
      .mockResolvedValueOnce(STAFF) // staff list
      .mockResolvedValueOnce([{ capability: 'shop' }, { capability: 'vet' }]); // capabilities
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });

    const res = await GET(new Request('http://localhost/api/providers/100'), PARAMS);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      provider: PROVIDER,
      staff: STAFF,
      capabilities: ['shop', 'vet'],
    });
  });

  it('the provider row query aggregates avg_rating + review_count (storefront preview header, 2b)', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW]) // profile lookup
      .mockResolvedValueOnce([{ id: 100 }]) // provider row
      .mockResolvedValueOnce([]) // staff
      .mockResolvedValueOnce([]); // capabilities
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });

    await GET(new Request('http://localhost/api/providers/100'), PARAMS);

    // Second query is the provider-row lookup; it now carries the rating aggregate.
    const providerQuery = sql.mock.calls[1][0].join(' ');
    expect(providerQuery).toContain('avg_rating');
    expect(providerQuery).toContain('review_count');
    expect(providerQuery).toContain('provider_reviews');
  });

  // PERF regression guard: the provider row, the staff list and the capabilities are independent
  // reads and must be ISSUED TOGETHER, so they ride one network flight to a database in another
  // region instead of three sequential ones. If any of them is awaited before the next is issued,
  // only one query is ever in flight here and this test times out rather than passing quietly.
  it('issues the provider, staff and capability reads together, not one after the other', async () => {
    auth.mockResolvedValue(SESSION);
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });
    const answer = [];
    sql.mockImplementationOnce(() => Promise.resolve([PROFILE_ROW])); // profile lookup
    sql.mockImplementation(() => new Promise((resolve) => answer.push(resolve)));

    const pending = GET(new Request('http://localhost/api/providers/100'), PARAMS);
    await vi.waitFor(() => expect(answer).toHaveLength(3)); // all three in flight, none answered yet
    answer[0]([{ id: 100 }]); // provider row
    answer[1]([]); // staff
    answer[2]([]); // capabilities

    const res = await pending;
    expect(res.status).toBe(200);
    sql.mockReset();
  });
});

describe('PATCH /api/providers/[id] — profile fields only', () => {
  it('non-owner/admin → 403', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    requireProviderRole.mockRejectedValue(forbidden());

    const res = await PATCH(patchReq({ name: 'New' }), PARAMS);

    expect(res.status).toBe(403);
    // Mutations require owner|admin (the default role set).
    expect(requireProviderRole).toHaveBeenCalledWith('100', 7);
  });

  it('owner → updates profile fields', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]); // profile lookup
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });
    sql.unsafe.mockResolvedValueOnce([{ id: 100, name: 'New Name', bio: 'hi' }]);

    const res = await PATCH(patchReq({ name: 'New Name', bio: 'hi' }), PARAMS);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ provider: { id: 100, name: 'New Name', bio: 'hi' } });

    const [updateQuery, values] = sql.unsafe.mock.calls[0];
    expect(updateQuery).toContain('UPDATE providers');
    expect(updateQuery).toContain('name =');
    expect(updateQuery).toContain('updated_at = NOW()');
    expect(values).toEqual(['New Name', 'hi', '100']);
  });

  it('updates the optional business links via the profile whitelist (ticket 2.20)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]); // profile lookup
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });
    sql.unsafe.mockResolvedValueOnce([
      { id: 100, website_url: 'https://hp.example', instagram_url: 'https://ig.example/hp' },
    ]);

    const res = await PATCH(
      patchReq({
        website_url: 'https://hp.example',
        instagram_url: 'https://ig.example/hp',
      }),
      PARAMS,
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.provider.website_url).toBe('https://hp.example');

    const [updateQuery, values] = sql.unsafe.mock.calls[0];
    expect(updateQuery).toContain('website_url =');
    expect(updateQuery).toContain('instagram_url =');
    expect(values).toEqual(['https://hp.example', 'https://ig.example/hp', '100']);
  });

  it('updates cover_image_url via the profile whitelist (ticket 2.22)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]); // profile lookup
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });
    sql.unsafe.mockResolvedValueOnce([
      { id: 100, cover_image_url: 'https://x/cover.png' },
    ]);

    const res = await PATCH(
      patchReq({ cover_image_url: 'https://x/cover.png' }),
      PARAMS,
    );

    expect(res.status).toBe(200);
    const [updateQuery, values] = sql.unsafe.mock.calls[0];
    expect(updateQuery).toContain('cover_image_url =');
    expect(values).toEqual(['https://x/cover.png', '100']);
  });

  it('owner persists auto_confirm_bookings via the whitelist (0079)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]); // profile lookup
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });
    sql.unsafe.mockResolvedValueOnce([{ id: 100, auto_confirm_bookings: true }]);

    const res = await PATCH(patchReq({ auto_confirm_bookings: true }), PARAMS);

    expect(res.status).toBe(200);
    expect((await res.json()).provider.auto_confirm_bookings).toBe(true);
    const [updateQuery, values] = sql.unsafe.mock.calls[0];
    expect(updateQuery).toContain('auto_confirm_bookings =');
    expect(values).toEqual([true, '100']);
  });

  it('owner can turn auto_confirm_bookings OFF — false is persisted, not dropped (0079)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });
    sql.unsafe.mockResolvedValueOnce([{ id: 100, auto_confirm_bookings: false }]);

    const res = await PATCH(patchReq({ auto_confirm_bookings: false }), PARAMS);

    expect(res.status).toBe(200);
    const [, values] = sql.unsafe.mock.calls[0];
    expect(values).toEqual([false, '100']);
  });

  it('rejects a non-boolean auto_confirm_bookings → 400, no write (0079)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });

    const res = await PATCH(patchReq({ auto_confirm_bookings: 'yes' }), PARAMS);

    expect(res.status).toBe(400);
    expect(sql.unsafe).not.toHaveBeenCalled();
  });

  it('non-owner/admin cannot set auto_confirm_bookings → 403 (0079)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    requireProviderRole.mockRejectedValue(forbidden());

    const res = await PATCH(patchReq({ auto_confirm_bookings: true }), PARAMS);

    expect(res.status).toBe(403);
    expect(sql.unsafe).not.toHaveBeenCalled();
  });

  it('owner persists a valid IANA time_zone via the whitelist (0076)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]); // profile lookup
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });
    sql.unsafe.mockResolvedValueOnce([
      { id: 100, time_zone: 'America/Argentina/Buenos_Aires' },
    ]);

    const res = await PATCH(
      patchReq({ time_zone: 'America/Argentina/Buenos_Aires' }),
      PARAMS,
    );

    expect(res.status).toBe(200);
    expect((await res.json()).provider.time_zone).toBe(
      'America/Argentina/Buenos_Aires',
    );
    const [updateQuery, values] = sql.unsafe.mock.calls[0];
    expect(updateQuery).toContain('time_zone =');
    expect(values).toEqual(['America/Argentina/Buenos_Aires', '100']);
  });

  it('rejects an invalid time_zone → 400, no write (0076)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });

    const res = await PATCH(patchReq({ time_zone: 'Mars/Olympus_Mons' }), PARAMS);

    expect(res.status).toBe(400);
    expect(sql.unsafe).not.toHaveBeenCalled();
  });

  it('non-owner/admin cannot set time_zone → 403 (0076)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    requireProviderRole.mockRejectedValue(forbidden());

    const res = await PATCH(
      patchReq({ time_zone: 'America/Argentina/Buenos_Aires' }),
      PARAMS,
    );

    expect(res.status).toBe(403);
    expect(sql.unsafe).not.toHaveBeenCalled();
  });

  it('cannot change owner_user_profile_id or status via the profile path', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });
    sql.unsafe.mockResolvedValueOnce([{ id: 100, name: 'New' }]);

    // Body smuggles owner_user_profile_id and status alongside a real field.
    const res = await PATCH(
      patchReq({ name: 'New', status: 'published', owner_user_profile_id: 999 }),
      PARAMS,
    );

    expect(res.status).toBe(200);
    const [updateQuery, values] = sql.unsafe.mock.calls[0];
    expect(updateQuery).not.toContain('status =');
    expect(updateQuery).not.toContain('owner_user_profile_id =');
    expect(values).not.toContain('published');
    expect(values).not.toContain(999);
    // Only the whitelisted field + the WHERE id were bound.
    expect(values).toEqual(['New', '100']);
  });

  it('a status-only PATCH has nothing to update → 400 (status never flips here)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });

    const res = await PATCH(patchReq({ status: 'published' }), PARAMS);

    expect(res.status).toBe(400);
    expect(sql.unsafe).not.toHaveBeenCalled();
  });

  it('rejects a slug already used by another provider → 409', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW]) // profile lookup
      .mockResolvedValueOnce([{ id: 200 }]); // slug clash on a different provider
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });

    const res = await PATCH(patchReq({ slug: 'taken' }), PARAMS);

    expect(res.status).toBe(409);
    expect(sql.unsafe).not.toHaveBeenCalled();
  });

  it('cross-provider isolation: staff of A patching B → 403', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    // Caller is staff of provider A, but the path id is provider B → no membership.
    requireProviderRole.mockRejectedValue(forbidden());

    const res = await PATCH(patchReq({ name: 'Hijack' }), PARAMS);

    expect(res.status).toBe(403);
    expect(sql.unsafe).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/providers/[id] — donation_info (0206)', () => {
  const owner = () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    requireProviderRole.mockResolvedValue({ id: 1, role: 'owner' });
  };

  it('saves the trimmed transfer details', async () => {
    owner();
    sql.unsafe.mockResolvedValueOnce([{ id: 100, donation_info: 'alias refugio.patitas' }]);
    const res = await PATCH(patchReq({ donation_info: '  alias refugio.patitas  ' }), PARAMS);
    expect(res.status).toBe(200);
    const [updateQuery, values] = sql.unsafe.mock.calls[0];
    expect(updateQuery).toContain('donation_info =');
    expect(values).toEqual(['alias refugio.patitas', '100']);
  });

  it('a blank value clears it (stored NULL, so the app hides it)', async () => {
    owner();
    sql.unsafe.mockResolvedValueOnce([{ id: 100, donation_info: null }]);
    await PATCH(patchReq({ donation_info: '   ' }), PARAMS);
    expect(sql.unsafe.mock.calls[0][1]).toEqual([null, '100']);
  });

  it('over 300 characters → 400, nothing written', async () => {
    owner();
    const res = await PATCH(patchReq({ donation_info: 'x'.repeat(301) }), PARAMS);
    expect(res.status).toBe(400);
    expect(sql.unsafe).not.toHaveBeenCalled();
  });

  it('a non-text value → 400', async () => {
    owner();
    const res = await PATCH(patchReq({ donation_info: 42 }), PARAMS);
    expect(res.status).toBe(400);
  });

  it('before 0206 is applied (undefined column) → 409 not_available_yet, not a 500', async () => {
    owner();
    sql.unsafe.mockRejectedValueOnce(Object.assign(new Error('column "donation_info" does not exist'), { code: '42703' }));
    const res = await PATCH(patchReq({ donation_info: 'CBU 123' }), PARAMS);
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('not_available_yet');
  });
});
