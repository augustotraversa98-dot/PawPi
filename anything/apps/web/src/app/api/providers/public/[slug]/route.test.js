import { describe, it, expect, vi, beforeEach } from 'vitest';

// GET /api/providers/public/[slug] — a single PUBLISHED provider's public profile
// (ticket 5). Any logged-in user; returns public business fields + locations +
// ACTIVE services only. Never staff, never owner identity, never pet data. A draft
// slug → 404. auth() and `sql` are mocked at the module boundary; there is no
// requireProviderRole/resolveUserId (unscoped public read).

import { GET } from './route';
import { auth } from '@/auth';
import sql from '@/app/api/utils/sql';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn(), getActiveTx: () => null }));

const SESSION = { user: { id: 42 }, expires: '9999999999' };
const PARAMS = { params: { slug: 'happy-paws' } };

// The route reads everything in ONE statement: the provider row + one json column per list.
const ROW = (cols = {}) => [{
  provider: null, locations: [], services: [], capabilities: [], products: [], posts: [],
  stats: null, walk_packages: [], reviews: [], ...cols,
}];
const PUBLISHED = { provider: { id: 100, slug: 'happy-paws' } };
const queryText = () => sql.mock.calls[0][0].join(' ');

const allQueryText = () =>
  sql.mock.calls.map((c) => (c?.[0] ?? []).join(' ')).join(' ');

const req = () => new Request('http://localhost/api/providers/public/happy-paws');

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('GET /api/providers/public/[slug]', () => {
  it('anonymous → 401, no query', async () => {
    auth.mockResolvedValue(undefined);
    const res = await GET(req(), PARAMS);
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it('a draft/unpublished slug → 404 (only published rows match)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce(ROW()); // the provider CTE matched nothing → provider column NULL

    const res = await GET(req(), PARAMS);

    expect(res.status).toBe(404);
    const [strings, ...values] = sql.mock.calls[0];
    expect(strings.join(' ')).toContain("status = 'published'");
    expect(values).toContain('happy-paws');
    // Every list is keyed on that one published-provider CTE, so a draft slug matches nothing anywhere.
    expect(strings.join(' ')).toContain('WITH prov AS');
    expect(strings.join(' ').match(/\(SELECT id FROM prov\)/g).length).toBeGreaterThanOrEqual(8);
  });

  it('no row at all → 404', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([]);
    const res = await GET(req(), PARAMS);
    expect(res.status).toBe(404);
  });

  it('published provider → public fields + locations + ACTIVE services + items + posts', async () => {
    auth.mockResolvedValue(SESSION);
    const PROVIDER = {
      id: 100,
      slug: 'happy-paws',
      name: 'Happy Paws',
      provider_type: 'vet',
      bio: 'We care',
      logo_url: null,
      cover_image_url: 'https://x/cover.png',
    };
    const LOCATIONS = [{ id: 5, name: 'Main', address: '1 St' }];
    const SERVICES = [{ id: 9, name: 'Checkup', active: true }];
    const PRODUCTS = [{ id: 3, name: 'Kibble', price_cents: 5000 }];
    const POSTS = [{ id: 7, body: 'Hello', image_urls: [], created_at: '2026-12-01T10:00:00+00:00' }];
    const REVIEWS = [{ id: 4, rating: 5, body: 'Great', created_at: '2026-12-02T10:00:00+00:00' }];
    const withOrd = (rows) => rows.map((r, i) => ({ ...r, _ord: i + 1 }));
    sql.mockResolvedValueOnce(ROW({
      provider: PROVIDER,
      locations: withOrd(LOCATIONS),
      services: withOrd(SERVICES),
      capabilities: ['shop', 'vet'],
      products: withOrd(PRODUCTS),
      posts: withOrd(POSTS),
      stats: { posts_count: 1, paws_count: 2, barks_count: 3 },
      walk_packages: withOrd([{ id: 1, walks_count: 10, price_cents: 9000, currency: 'ARS' }]),
      reviews: withOrd(REVIEWS),
    }));

    const res = await GET(req(), PARAMS);

    expect(res.status).toBe(200);
    // The internal _ord column never leaks; timestamps come back in the same ISO shape a plain row gives.
    expect(await res.json()).toEqual({
      provider: PROVIDER,
      locations: LOCATIONS,
      services: SERVICES,
      capabilities: ['shop', 'vet'],
      products: PRODUCTS,
      walk_packages: [{ id: 1, walks_count: 10, price_cents: 9000, currency: 'ARS' }],
      reviews: [{ ...REVIEWS[0], created_at: '2026-12-02T10:00:00.000Z' }],
      posts: [{ ...POSTS[0], created_at: '2026-12-01T10:00:00.000Z', comment_count: 0 }],
      stats: { postsCount: 1, pawsCount: 2, barksCount: 3, followersCount: 0 },
    });

    // Services are scoped to the published provider and active=true only.
    const text = queryText();
    expect(text).toContain('FROM provider_services');
    expect(text).toContain('WHERE provider_id = (SELECT id FROM prov) AND active = true');
    expect(sql.mock.calls[0].slice(1)).toContain('happy-paws');
  });

  it('ticket 2.22: posts are paginated, filter hidden_at, and expose author_user_id for Block (Guideline 1.2)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce(ROW(PUBLISHED));

    await GET(
      new Request(
        'http://localhost/api/providers/public/happy-paws?postsLimit=5&postsOffset=10',
      ),
      PARAMS,
    );

    const [, ...values] = sql.mock.calls[0];
    const text = queryText();
    expect(text).toContain('provider_posts');
    expect(text).toContain('LIMIT');
    expect(text).toContain('OFFSET');
    expect(text).toContain('pp.hidden_at IS NULL');
    expect(text).toContain('author_user_id');
    expect(text).toContain('is_own');
    expect(values).toContain(5); // bound limit
    expect(values).toContain(10); // bound offset
  });

  it('response carries NO staff list and NO owner_user_profile_id', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce(ROW({ provider: { id: 100, slug: 'happy-paws', name: 'Happy Paws' } }));

    const res = await GET(req(), PARAMS);
    const body = await res.json();

    expect(body).not.toHaveProperty('staff');
    expect(body.provider).not.toHaveProperty('owner_user_profile_id');
    const text = allQueryText();
    expect(text).not.toContain('provider_staff');
    expect(text).not.toContain('owner_user_profile_id');
  });

  it('never queries care_access_grants (structural)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce(ROW(PUBLISHED));

    await GET(req(), PARAMS);

    expect(allQueryText()).not.toContain('care_access');
  });

  it('Phase 2a: services + products order featured-first and project the merchandising columns; provider projects storefront_section_order', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce(ROW(PUBLISHED));

    await GET(req(), PARAMS);

    const text = queryText();
    expect(text).toContain('storefront_section_order');
    // Services: featured-first ordering + is_featured/sort_order in the projection.
    expect(text).toContain('row_number() OVER (ORDER BY is_featured DESC, sort_order ASC, created_at ASC)');
    // Products: featured-first ordering + the discount/sort/featured projection.
    expect(text).toContain('row_number() OVER (ORDER BY is_featured DESC, sort_order ASC, created_at DESC, id DESC)');
    expect(text).toContain('is_featured');
    expect(text).toContain('sort_order');
    expect(text).toContain('compare_at_cents');
    // Each list keeps that order through the aggregate.
    expect(text).toContain('jsonb_agg(x ORDER BY x._ord)');
  });

  it('ticket 2.93: returns social stats { postsCount, pawsCount, barksCount, followersCount } from one aggregate read', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce(ROW({
      ...PUBLISHED,
      stats: { posts_count: 4, paws_count: 0, barks_count: 7, followers_count: 9 },
    }));

    const res = await GET(req(), PARAMS);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.stats).toEqual({ postsCount: 4, pawsCount: 0, barksCount: 7, followersCount: 9 });

    const text = queryText();
    expect(text).toContain('provider_post_paws');
    expect(text).toContain('provider_post_comments');
    expect(text).toContain('provider_follows');
    expect(text).toContain('hidden_at IS NULL');
  });

  it('a published provider with nothing else → empty lists and zero stats', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce(ROW(PUBLISHED));
    const body = await (await GET(req(), PARAMS)).json();
    expect(body).toEqual({
      provider: PUBLISHED.provider,
      locations: [], services: [], capabilities: [], products: [], walk_packages: [], reviews: [], posts: [],
      stats: { postsCount: 0, pawsCount: 0, barksCount: 0, followersCount: 0 },
    });
  });

  it('PERF: the whole page is ONE statement (no savepoints, no to_regclass probes)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce(ROW(PUBLISHED));
    const res = await GET(req(), PARAMS);
    expect(res.status).toBe(200);
    expect(sql).toHaveBeenCalledTimes(1);
    expect(allQueryText()).not.toContain('to_regclass');
    expect(allQueryText()).not.toContain('SAVEPOINT');
  });

  it('first page of reviews hides moderated + blocked reviewers (same rules as /reviews)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce(ROW(PUBLISHED));
    await GET(req(), PARAMS);
    const text = queryText();
    expect(text).toContain('provider_reviews');
    expect(text).toContain('r.hidden_at IS NULL');
    expect(text).toContain('app_user_is_blocked(current_app_user_id(), r.owner_user_id)');
    expect(sql.mock.calls[0].slice(1)).toContain(20); // REVIEWS_PAGE
  });

  it('ticket 2.2: the provider lookup aggregates avg_rating + review_count', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce(ROW(PUBLISHED));

    await GET(req(), PARAMS);

    const text = queryText();
    expect(text).toContain('avg_rating');
    expect(text).toContain('review_count');
    expect(text).toContain('provider_reviews');
  });
});
